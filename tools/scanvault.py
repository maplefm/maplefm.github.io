"""Keep every listing the scanners send, for good (owner's OK, Dec 7 2026).

The board only carries the part of a busy scanner's day it needs (tools/inbox.py trim_day) and the Worker drops posts
after 15 days. This saves each finished UTC day whole, every scanner and both worlds, to Cloudflare R2:

  archive/scans/<day>.jsonl.gz   first line: {"day","rows","sold"}; then one listing a line, as tools/inbox.py keeps it,
                                 plus "h" (the scanner's tag) and "src"
  archive/scans/index.json       day -> rows, sold, bytes, sha1, at

  python3 tools/scanvault.py ARCHIVE_DIR      (ARCHIVE_DIR: the private archive checkout, for pinned keys and blocks)

1. Reads every post with after=1, not 0: a pull from 0 tells the Worker a pump pass has started.
2. A day is written when it is new or has more rows than the stored copy (late uploads), never with fewer: the oldest
   day's posts are already partly gone.
3. Each file is read back and its rows counted before the index lists it. Any failure exits 1, so the watchdog says so.

Sightings (Cycle 6, OFF unless the job sets SCANVAULT_SIGHTINGS=1): the copy above is what tools/inbox.py keeps, one row
per listing identity, so a same-day relist at the same price overwrites a sale and rows clean_row rejects are gone.
With the switch on, each finished day is also saved as every DISTINCT row exactly as the watcher sent it:

  archive/sightings/<day>.jsonl.gz.enc  encrypted (AES-256-GCM; key = HMAC-SHA256(INBOX_KEY, "clubfm-sightings-v1"), an
                                     existing secret, no new credential; file = "CFMS1" + 12-byte nonce + ciphertext,
                                     associated data = the day). Inside, gzip; first line {"day","sightings","sold","rejected","posts"}; then one line per distinct
                                     row: {"h": scanner hash, "src", "arr": server arrival, "v", "ver", "r": the row as
                                     sent, "bad": why clean_row rejects it (only when it does)}
  archive/sightings/index.json       day -> sightings, sold, rejected, bytes, sha1, at

and a completeness check runs: a recent day missing from the vault, or holding fewer rows than the pump counted as sent,
is reported, and a missing day the Worker is about to delete fails the run (the watchdog then says so). Scanner names,
signing keys and post signatures are not stored. Rows keep what the watcher sent (seller and shop text included), as the
existing vault does; it is private storage.
"""
import gzip, hashlib, hmac, json, os, re, sys, time, datetime, urllib.error, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import inbox, statefile

API = "https://api.maplefm.gg"
PRE = "archive/scans/"
PRE_SIGHT = "archive/sightings/"
KEEP_WORKER_DAYS = 15          # the Worker deletes posts older than this (worker/src/index.js, at each pull)


def call(method, path, data=None, headers=None):
    h = {"Authorization": "Bearer " + os.environ.get("INBOX_PULL_KEY", ""), "User-Agent": "clubfm-scanvault"}
    h.update(headers or {})
    with urllib.request.urlopen(urllib.request.Request(API + path, data=data, method=method, headers=h), timeout=180) as r: return r.read()


def get_file(key):
    try: return call("GET", "/store/" + urllib.parse.quote(key))
    except urllib.error.HTTPError as e:
        if e.code == 404: return None
        raise                                   # an index that can't be read must never look like an empty one


def put_file(key, body):
    call("PUT", "/store/" + urllib.parse.quote(key), body, {"X-Sha1": hashlib.sha1(body).hexdigest(), "Content-Length": str(len(body)), "Content-Type": "application/octet-stream"})


def pull(after):
    for k in range(4):
        try: return json.loads(call("GET", "/inbox/pull?after=%d" % (after or 1)))
        except Exception:
            if k == 3: raise
            time.sleep(5)


def days_of(rows, known, block):
    """Every listing in the posts, uncut, by UTC day. known: the live state, for each scanner's pinned key."""
    inbox.MAX_ROWS_DOC = inbox.HARD_ROWS_DOC = 10 ** 8
    inbox.KEEP_DAYS = 16
    keys = {h: dict({k: me[k] for k in ("nm", "key") if me.get(k)}, h=1, docs={}) for h, me in (known.get("ids") or {}).items()}
    for me in keys.values(): me.setdefault("nm", "")
    st = inbox.merge({"slots0_cleaned": 1, "ids": keys}, rows, block)
    out = {}
    for h, me in st["ids"].items():
        for key, doc in me["docs"].items():
            day, src = key.split("|", 1)
            for k in sorted(doc["rows"]): out.setdefault(day, []).append(dict(doc["rows"][k], h=h[:4], src=src))
    return out


def pack(day, rows):
    dump = lambda o: json.dumps(o, separators=(",", ":"), ensure_ascii=False, sort_keys=True)
    head = {"day": day, "rows": len(rows), "sold": sum(bool(r.get("so")) for r in rows)}
    return head, gzip.compress(("\n".join([dump(head)] + [dump(r) for r in rows]) + "\n").encode("utf-8"), 9, mtime=0)


def save(days, get=get_file, put=put_file, today=None):
    today = today or datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    raw = get(PRE + "index.json"); index = json.loads(raw) if raw else {}
    for day in sorted(days):
        if day >= today or len(days[day]) <= (index.get(day) or {}).get("rows", 0): continue
        head, body = pack(day, days[day]); key = PRE + day + ".jsonl.gz"
        put(key, body)
        back = get(key)
        if back != body or gzip.decompress(back).count(b"\n") != head["rows"] + 1: raise SystemExit("scan vault: %s did not read back whole" % day)
        index[day] = {"rows": head["rows"], "sold": head["sold"], "bytes": len(body), "sha1": hashlib.sha1(body).hexdigest(), "at": int(time.time())}
        put(PRE + "index.json", json.dumps(index, separators=(",", ":"), sort_keys=True).encode())
        print("saved %s: %d listings, %d sold, %.1f MB" % (day, head["rows"], head["sold"], len(body) / 1e6), flush=True)
    return index


def sightings_of(rows, block, now=None):
    """every distinct row the watchers sent, by UTC day, as sent (the pump's own version fixes are not applied)"""
    now = now or int(time.time())
    fix1, fix2 = inbox.simple1_fix, inbox.slots_fix
    inbox.simple1_fix = lambda docs: 0; inbox.slots_fix = lambda docs: None
    try: got = inbox.payloads(rows, block, now)
    finally: inbox.simple1_fix, inbox.slots_fix = fix1, fix2
    out, seen, posts = {}, set(), {}
    for sid, nm, v, docs, reg, ver, arr in got:
        h = inbox.hid(sid)
        for d in docs if isinstance(docs, list) else []:
            if not isinstance(d, dict) or d.get("src") not in ("watcher-shop", "watcher-chat"): continue
            day = str(d.get("at", ""))[:10]
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day): continue
            posts[day] = posts.get(day, 0) + 1
            for r in d.get("rows") or []:
                if not isinstance(r, dict): continue
                k = (day, h, d["src"], json.dumps(r, sort_keys=True, ensure_ascii=False))
                if k in seen: continue
                seen.add(k)
                rec = {"h": h, "src": d["src"], "arr": arr, "v": v, "ver": ver, "r": r}
                if not inbox.clean_row(dict(r), now): rec["bad"] = inbox.why_bad(r)
                out.setdefault(day, []).append(rec)
    return out, posts


MAGIC = b"CFMS1"


def _key():
    k = os.environ.get("INBOX_KEY") or ""
    if not k: raise SystemExit("scan vault: sightings are encrypted with a key derived from INBOX_KEY, which is not set")
    return hmac.new(k.encode(), b"clubfm-sightings-v1", hashlib.sha256).digest()


def seal(day, body):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM      # never falls back to writing plain text
    nonce = os.urandom(12)
    return MAGIC + nonce + AESGCM(_key()).encrypt(nonce, body, day.encode())


def unseal(day, blob):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if not blob or blob[:5] != MAGIC: raise ValueError("not a sealed sightings file")
    return AESGCM(_key()).decrypt(blob[5:17], blob[17:], day.encode())


def save_sightings(days, posts, get=get_file, put=put_file, today=None):
    """the same rules as save(): only finished days, never replaced by a smaller copy, read back before it is listed"""
    today = today or datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    raw = get(PRE_SIGHT + "index.json"); index = json.loads(raw) if raw else {}
    dump = lambda o: json.dumps(o, separators=(",", ":"), ensure_ascii=False, sort_keys=True)
    for day in sorted(days):
        recs = sorted(days[day], key=lambda x: (x["arr"] or 0, x["h"], dump(x["r"])))
        if day >= today or len(recs) <= (index.get(day) or {}).get("sightings", 0): continue
        head = {"day": day, "sightings": len(recs), "sold": sum(bool(x["r"].get("so")) for x in recs),
                "rejected": sum("bad" in x for x in recs), "posts": posts.get(day, 0)}
        plain = gzip.compress(("\n".join([dump(head)] + [dump(x) for x in recs]) + "\n").encode("utf-8"), 9, mtime=0)
        body = seal(day, plain)
        key = PRE_SIGHT + day + ".jsonl.gz.enc"
        put(key, body)
        back = get(key)
        try: ok = back == body and gzip.decompress(unseal(day, back)).count(b"\n") == head["sightings"] + 1
        except Exception: ok = False
        if not ok: raise SystemExit("scan vault: sightings for %s did not read back whole" % day)
        index[day] = dict({k: head[k] for k in ("sightings", "sold", "rejected", "posts")}, bytes=len(body), sha1=hashlib.sha1(body).hexdigest(),
                          plain_sha1=hashlib.sha1(plain).hexdigest(), at=int(time.time()))
        put(PRE_SIGHT + "index.json", json.dumps(index, separators=(",", ":"), sort_keys=True).encode())
        print("saved sightings %s: %d rows as sent, %d sold, %d rejected by the pump, %.1f MB" % (day, head["sightings"], head["sold"], head["rejected"], len(body) / 1e6), flush=True)
    return index


def completeness(index, state, today=None, keep=KEEP_WORKER_DAYS):
    """which recent days are missing or thinner than what the pump counted. Counts only."""
    today = datetime.date.fromisoformat(today or datetime.datetime.now(datetime.timezone.utc).date().isoformat())
    sent = {}
    for me in (state.get("ids") or {}).values():
        for key, doc in (me.get("docs") or {}).items():
            n = max(len(doc.get("rows") or {}), ((me.get("trim") or {}).get(key) or {}).get("sent", 0))
            sent[key[:10]] = sent.get(key[:10], 0) + n
    rep = {"missing": [], "thin": [], "expiring": []}
    for back in range(1, keep):
        day = (today - datetime.timedelta(days=back)).isoformat()
        have = (index.get(day) or {}).get("rows")
        if have is None:
            if sent.get(day): rep["missing"].append(day)
            if sent.get(day) and back >= keep - 3: rep["expiring"].append(day)
        elif sent.get(day) and have < 0.98 * sent[day]:
            rep["thin"].append([day, have, sent[day]])
    return rep


def main():
    arch = os.path.join(sys.argv[1], "data")
    rows = inbox.fetch_worker_rows(pull)
    if inbox.PULL.get("capped") or not rows: raise SystemExit("scan vault: the pull was not whole: %s" % inbox.PULL)
    block = set(json.load(open(os.path.join(arch, "inbox_block.json"))))
    state = statefile.load(os.path.join(arch, "inbox_state.json"))
    idx = save(days_of(rows, state, block))
    print("scan vault: %d days, %d listings, %.1f MB in all" % (len(idx), sum(d["rows"] for d in idx.values()), sum(d["bytes"] for d in idx.values()) / 1e6))
    if os.environ.get("SCANVAULT_SIGHTINGS") == "1":
        sdays, posts = sightings_of(rows, block)
        sidx = save_sightings(sdays, posts)
        print("sightings: %d days, %d rows as sent, %.1f MB in all" % (len(sidx), sum(d["sightings"] for d in sidx.values()), sum(d["bytes"] for d in sidx.values()) / 1e6))
        rep = completeness(idx, state)
        print("completeness: %d recent days missing, %d thinner than the pump counted, %d about to expire unsaved" % (len(rep["missing"]), len(rep["thin"]), len(rep["expiring"])))
        for day, have, want in rep["thin"]: print("  thin %s: %d of %d rows" % (day, have, want))
        for day in rep["missing"]: print("  missing %s" % day)
        if rep["expiring"]: raise SystemExit("scan vault: %d day(s) not saved and about to leave the Worker: %s" % (len(rep["expiring"]), ", ".join(rep["expiring"])))


if __name__ == "__main__":
    main()
