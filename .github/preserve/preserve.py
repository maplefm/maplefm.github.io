"""One-time preservation copy of the Worker's raw inbox posts (owner-approved Dec 19 2026).

Reads every post the Worker still holds (it keeps 15 days), oldest first, with the pump's existing read key. It never
calls the pull with after=0, so it triggers none of that call's side effects (the fast-lane mark and the 15-day delete).
Each UTC day is stored exactly as received ([time, message, id] per line), gzip-compressed, then encrypted
(AES-256-GCM, key derived from the existing INBOX_KEY secret; no new credential). Files and a manifest go to the private
archive, branch claude/project-thread-h1hksf (an orphan branch: the pump clones only "live"). Oldest day is pushed first.

The public job log prints counts, dates and fingerprints only: never a post, a name or an id.
"""
import os, sys, json, time, gzip, hashlib, hmac, urllib.request, datetime, collections, subprocess, shutil

URL = "https://api.maplefm.gg/inbox/pull"
PULL = os.environ.get("INBOX_PULL_KEY") or ""
KSRC = os.environ.get("INBOX_KEY") or ""
TOKEN = os.environ.get("ARCHIVE_TOKEN") or ""
BRANCH = "claude/project-thread-h1hksf"
REMOTE = os.environ.get("ARCHIVE_URL") or "https://x-access-token:%s@github.com/maplefm/clubfm-archive.git" % TOKEN
WORK = "/tmp/preserve"
CHUNK = 45 * 1000 * 1000
MAGIC = b"CFMP1"
utc = datetime.timezone.utc


def key():
    return hmac.new(KSRC.encode(), b"clubfm-raw-posts-preserve-v1", hashlib.sha256).digest()


def fetch(after):
    for i in range(5):
        try:
            req = urllib.request.Request(URL + "?after=%d" % after, headers={"User-Agent": "maplefm-preserve", "Authorization": "Bearer " + PULL})
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r)
        except Exception as e:
            print("page after", after, "try", i + 1, "failed:", type(e).__name__); time.sleep(5 * (i + 1))
    raise RuntimeError("pull failed")


def pull():
    """Every post, ascending id; per UTC day appended to an uncompressed JSONL working file (runner disk only)."""
    os.makedirs(WORK + "/plain", exist_ok=True)
    after, pages, n, files = 1, 0, 0, {}
    ids = []
    while pages < 1000:
        j = fetch(after); pages += 1
        rows = j.get("rows") or []
        for x in rows:
            day = str(x[0])[:10]
            f = files.get(day) or open(WORK + "/plain/" + day + ".jsonl", "a", encoding="utf-8")
            files[day] = f
            f.write(json.dumps(x, separators=(",", ":"), ensure_ascii=False) + "\n")
            ids.append(int(x[2])); n += 1
        if len(rows) < 2000: break
        after = int(j.get("last") or after)
        time.sleep(0.3)
    for f in files.values(): f.close()
    print("pages read:", pages, "posts:", n, "complete:", pages < 1000)
    return sorted(files), ids, pages < 1000


def summarize(path, inbox):
    """Counts only, using the pump's own reader (tools/inbox.py payloads) on the stored lines."""
    rows = [json.loads(l) for l in open(path, encoding="utf-8")]
    now = int(time.time())
    got = inbox.payloads([[r[0], r[1]] for r in rows], set(), now)
    c = collections.Counter(); hours = collections.Counter(); phours = collections.Counter(); sold_ids = set()
    for sid, nm, v, docs, reg, ver, arr in got:
        for d in docs[:20]:
            if not isinstance(d, dict): continue
            for r in (d.get("rows") or []):
                if not isinstance(r, dict): continue
                c["rows"] += 1
                w = r.get("w") or "Windia"; c["rows_" + str(w)[:10]] += 1
                if r.get("so") is True:
                    c["sold_rows"] += 1; c["sold_" + str(w)[:10]] += 1
                    sold_ids.add(json.dumps([hashlib.sha256(str(sid).encode()).hexdigest()[:8], r.get("s"), r.get("i"), r.get("p"), r.get("q", 1), r.get("k", ""), r.get("_o", 0), w, r.get("x")], sort_keys=True))
                if isinstance(r.get("x"), dict): c["rows_with_stats"] += 1
                if (r.get("q") or 1) > 1: c["rows_quantity_over_1"] += 1
            c["docs_" + str(d.get("src"))[:16]] += 1
    for r in rows:                                     # per post: hour received, and whether it came in by the partner's endpoint
        h = str(r[0])[:13]; hours[h] += 1
        try: simple = str((json.loads(r[1]) or {}).get("ver") or "").startswith("simple.")
        except Exception: simple = False
        if simple: phours[h] += 1; c["posts_partner_endpoint"] += 1
        else: c["posts_other"] += 1
    c["posts"] = len(rows); c["uploads_complete"] = len(got); c["distinct_sold_listings"] = len(sold_ids)
    c["drops"] = sum(inbox.DROPS.values()); inbox.DROPS.clear()
    return dict(c), hours, phours


def enc_day(day, inbox):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    src = WORK + "/plain/" + day + ".jsonl"
    raw = open(src, "rb").read()
    lines = raw.count(b"\n")
    ids = [json.loads(l)[2] for l in raw.splitlines()]
    gz = gzip.compress(raw, 9, mtime=0)
    out, parts = [], [gz[i:i + CHUNK] for i in range(0, len(gz), CHUNK)] or [b""]
    for k, part in enumerate(parts):
        nonce = os.urandom(12)
        ct = MAGIC + nonce + AESGCM(key()).encrypt(nonce, part, (day + ":" + str(k)).encode())
        name = "raw-posts/%s.part%02d.jsonl.gz.enc" % (day, k)
        open(WORK + "/repo/" + name, "wb").write(ct)
        out.append({"file": name, "bytes": len(ct), "sha256_cipher": hashlib.sha256(ct).hexdigest(), "sha256_gz_part": hashlib.sha256(part).hexdigest()})
    counts, hours, phours = summarize(src, inbox)
    return {"day": day, "posts": lines, "first_id": min(ids), "last_id": max(ids), "sha256_plain": hashlib.sha256(raw).hexdigest(),
            "bytes_plain": len(raw), "bytes_gz": len(gz), "parts": out, "counts": counts,
            "hours_with_posts": len(hours), "hours_with_partner_posts": len(phours),
            "hours_without_partner_posts": sorted(h for h in hours if h not in phours)}, hours, phours


def git(*a, check=True):
    return subprocess.run(["git", "-C", WORK + "/repo"] + list(a), check=check, capture_output=True)


def push():
    for i in range(5):
        r = git("push", "-q", "origin", "HEAD:" + BRANCH, check=False)
        if r.returncode == 0: return
        print("push try", i + 1, "failed"); time.sleep(5 * 2 ** i)
    raise RuntimeError("push failed")


def main():
    if not (PULL and KSRC and TOKEN):
        print("a required secret is missing: nothing pulled, nothing stored"); sys.exit(1)
    sys.path.insert(0, os.environ.get("TOOLS", "tools")); import inbox
    days, ids, complete = pull()
    ids.sort()
    dup = len(ids) - len(set(ids)); gaps = sum(1 for a, b in zip(ids, ids[1:]) if b - a > 1)
    os.makedirs(WORK + "/repo/raw-posts", exist_ok=True)
    git("init", "-q"); git("checkout", "-q", "--orphan", BRANCH)
    git("config", "user.name", "maplefm"); git("config", "user.email", "maplefm@users.noreply.github.com")
    git("remote", "add", "origin", REMOTE)
    man = {"what": "Worker raw inbox posts, one-time preservation copy (owner approved Dec 19 2026)",
           "made_at": datetime.datetime.now(utc).isoformat(timespec="seconds"), "encryption": "AES-256-GCM; key = HMAC-SHA256(INBOX_KEY, 'clubfm-raw-posts-preserve-v1'); file = 'CFMP1' + 12-byte nonce + ciphertext; associated data = '<day>:<part>'",
           "line_format": "[post time ISO, post message (the scanner's upload exactly as stored by the Worker), post id]",
           "pull_complete": complete, "posts": len(ids), "duplicate_ids": dup, "id_gaps": gaps,
           "first_id": ids[0] if ids else None, "last_id": ids[-1] if ids else None, "days": []}
    for day in days:                                   # oldest first; each day committed and pushed on its own
        rec, hours, phours = enc_day(day, inbox)
        man["days"].append(rec)
        json.dump(man, open(WORK + "/repo/raw-posts/MANIFEST.json", "w"), indent=1)
        git("add", "-A"); git("commit", "-q", "-m", "Preserve raw inbox posts " + day)
        push()
        c = rec["counts"]
        print(day, "posts", rec["posts"], "rows", c.get("rows", 0), "sold rows", c.get("sold_rows", 0), "distinct sold", c.get("distinct_sold_listings", 0),
              "Zenith rows", c.get("rows_Zenith", 0), "bytes", sum(p["bytes"] for p in rec["parts"]), "hours with partner posts", rec["hours_with_partner_posts"], "pushed")
    tot = collections.Counter()
    for d in man["days"]:
        for k, v in d["counts"].items(): tot[k] += v
    man["totals"] = dict(tot); man["bytes_stored"] = sum(p["bytes"] for d in man["days"] for p in d["parts"])
    json.dump(man, open(WORK + "/repo/raw-posts/MANIFEST.json", "w"), indent=1)
    git("add", "-A"); git("commit", "-q", "-m", "Preservation manifest totals"); push()
    print("TOTAL posts", len(ids), "duplicate ids", dup, "id gaps", gaps, "days", len(days), "range", days[0] if days else "-", "to", days[-1] if days else "-",
          "rows", tot.get("rows", 0), "sold rows", tot.get("sold_rows", 0), "distinct sold (per day)", tot.get("distinct_sold_listings", 0), "bytes stored", man["bytes_stored"])


if __name__ == "__main__":
    try: main()
    except SystemExit: raise
    except Exception as e:
        print("stopped:", type(e).__name__); sys.exit(1)
