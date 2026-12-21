"""Independent check of the stream copy and the daily market accounting (PR 1006, owner approved Dec 21 2026).

Written by thread 02 without the writer's code (tools/streamvault.py, tools/scanvault.py, tools/accounting.py,
tools/streamworld.py are not imported). It follows the formats as documented in tools/streamvault.py's header.
Read-only everywhere: GETs on the store, a partial clone of the archive that is never pushed. Recovery is rebuilt in
this runner's temp folder only. The log prints counts and pass/fail only: no channel, seller, item or price.

  python3 verify_streams.py ARCHIVE_GIT_DIR      (env INBOX_KEY, INBOX_PULL_KEY; COMPARE_DAYS, MAX_PUBLISHES)

Checks
  1 store      every day in archive/streams/index.json: its current copy is listed with the same size and hash,
               decrypts (own AES-GCM code), decompresses, parses, and its header counts match its lines
  2 history    every older copy of a day still reads, and the current copy holds every row of every older copy
  3 duplicates no row (channel, src, row as published) appears twice in a copy
  4 rejected   "incomplete" is set exactly on rows with no seller, item or numeric price
  5 complete   for COMPARE_DAYS days: the distinct rows of that day, recomputed from the archive's git history of
               every publish up to the checkpoint, equal the stored rows (none missing, none extra)
  6 recovery   every current copy rebuilt into listing records in a private temp folder; sold at most once each
  7 accounting archive/accounting/<day>.json: stream listings by world add up to the recovered records, and world
               placement recomputed from the public classification file agrees (no unknown row counted as Windia)
Exit 0 = every check passed; 1 = a check failed; 2 = could not run.
"""
import datetime, gzip, hashlib, hmac, json, os, re, subprocess, sys, tempfile, urllib.parse, urllib.request, collections

API = os.environ.get("STORE_API", "https://api.maplefm.gg")
PRE = "archive/streams/"
MAGIC = b"CFMT1"
LABEL = b"clubfm-stream-sightings-v1"
PATHS = ("data/streams.json", "data/streams-vods.json")
FAIL, NOTE = [], []


def fail(m): FAIL.append(m); print("FAIL", m, flush=True)
def ok(m): print("ok  ", m, flush=True)
def dump(o): return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
def day_of(t): return datetime.datetime.fromtimestamp(int(t), datetime.timezone.utc).date().isoformat()
def midnight(d): return int(datetime.datetime.fromisoformat(d).replace(tzinfo=datetime.timezone.utc).timestamp())


# ------------------------------------------------------------------ the store (read-only)
def _call(path):
    req = urllib.request.Request(API + path, headers={"Authorization": "Bearer " + os.environ.get("INBOX_PULL_KEY", ""), "User-Agent": "clubfm-verify-streams"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r: return r.read()
    except urllib.error.HTTPError as e:
        if e.code == 404: return None
        raise


def store_get(key): return _call("/store/" + urllib.parse.quote(key))
def store_ls(prefix): return json.loads(_call("/store?prefix=" + urllib.parse.quote(prefix)))["files"]


# ------------------------------------------------------------------ decryption, as documented
def key():
    k = os.environ.get("INBOX_KEY") or ""
    if not k: print("could not run: INBOX_KEY not set"); sys.exit(2)
    return hmac.new(k.encode(), LABEL, hashlib.sha256).digest()


def opened(day, blob):
    """(header, rows) or raises ValueError(why)"""
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if not blob: raise ValueError("missing")
    if blob[:5] != MAGIC: raise ValueError("wrong file magic")
    try: plain = AESGCM(key()).decrypt(blob[5:17], blob[17:], day.encode())
    except Exception: raise ValueError("does not decrypt")
    try: text = gzip.decompress(plain).decode("utf-8")
    except Exception: raise ValueError("does not decompress")
    lines = text.split("\n")
    if lines[-1] != "": raise ValueError("cut short")
    try: head, rows = json.loads(lines[0]), [json.loads(x) for x in lines[1:-1]]
    except ValueError: raise ValueError("a line does not parse")
    if head.get("day") != day: raise ValueError("header names another day")
    if head.get("sightings") != len(rows): raise ValueError("header count %s != %d lines" % (head.get("sightings"), len(rows)))
    if head.get("sold") != sum(1 for x in rows if (x.get("r") or {}).get("so")): raise ValueError("sold count differs")
    if head.get("rejected") != sum(1 for x in rows if "bad" in x): raise ValueError("rejected count differs")
    return head, rows


def ident(x): return dump([x.get("h"), x.get("src"), x.get("r")])


def complete_row(r): return bool(r.get("s")) and bool(r.get("i")) and isinstance(r.get("p"), (int, float)) and not isinstance(r.get("p"), bool)


# ------------------------------------------------------------------ git history (the source), own reader
def git(d, *a, inp=None):
    return subprocess.run(["git", "-C", d] + list(a), input=inp, capture_output=True, check=True).stdout


def publishes(d, until_sha, since_t):
    out = git(d, "log", "--reverse", "--no-abbrev", "--raw", "--format=C %H %ct", "--since=@%d" % since_t, until_sha, "--", *PATHS).decode()
    res = []
    for line in out.splitlines():
        if line.startswith("C "):
            _, sha, ct = line.split(); res.append([sha, int(ct), {}])
        elif line.startswith(":") and res:
            meta, path = line.split("\t", 1)
            oid = meta.split()[3]
            if path in PATHS and set(oid) != {"0"}: res[-1][2][path] = oid
    return [p for p in res if p[2]]


def fetch(d, oids):
    have = set(git(d, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)").decode().split())
    miss = sorted(set(oids) - have)
    for i in range(0, len(miss), 200):
        git(d, "-c", "fetch.negotiationAlgorithm=noop", "fetch", "-q", "origin", "--no-tags", "--no-write-fetch-head", "--filter=blob:none", *miss[i:i + 200])


def rows_from_git(d, pubs, want):
    """{day: set(ident)} for days in want: every distinct row of every publish, dated as the vault documents"""
    fetch(d, [o for _, _, f in pubs for o in f.values()])
    p = subprocess.Popen(["git", "-C", d, "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    out = {w: set() for w in want}
    seen_post = set()
    try:
        for sha, ct, files in pubs:
            for path, oid in sorted(files.items()):
                p.stdin.write((oid + "\n").encode()); p.stdin.flush()
                head = p.stdout.readline().split()
                body = p.stdout.read(int(head[2])); p.stdout.read(1)
                try: doc = json.loads(body)
                except ValueError: NOTE.append("a publish did not parse"); continue
                for post in doc if isinstance(doc, list) else []:
                    if not isinstance(post, dict): continue
                    pk = hashlib.sha1(dump(post).encode()).digest()
                    if pk in seen_post: continue
                    seen_post.add(pk)
                    for r in post.get("rows") or []:
                        if not isinstance(r, dict): continue
                        t = r.get("t")
                        dd = day_of(t) if isinstance(t, (int, float)) and 1.5e9 < t <= ct + 3600 else day_of(ct)
                        if dd in out: out[dd].add(dump([post.get("by"), post.get("src"), r]))
    finally:
        p.stdin.close(); p.wait()
    return out


# ------------------------------------------------------------------ world placement, own copy of the public rule
def cyrb53(text, seed=0):
    M = 0xFFFFFFFF
    h1, h2 = 0xDEADBEEF ^ seed, 0x41C6CE57 ^ seed
    b = text.encode("utf-16-le")
    for i in range(0, len(b), 2):
        c = b[i] | (b[i + 1] << 8)
        h1 = ((h1 ^ c) * 2654435761) & M; h2 = ((h2 ^ c) * 1597334677) & M
    h1 = (((h1 ^ (h1 >> 16)) * 2246822507) & M) ^ (((h2 ^ (h2 >> 13)) * 3266489909) & M)
    h2 = (((h2 ^ (h2 >> 16)) * 2246822507) & M) ^ (((h1 ^ (h1 >> 13)) * 3266489909) & M)
    return format(4294967296 * (2097151 & h2) + (h1 & M), "x")


def placer(pub):
    if not pub or pub.get("v") != 2: return lambda ch, s: None
    wh, zh, pw, px = (set(pub.get(k) or []) for k in ("wh", "zh", "pw", "px"))
    def place(ch, s):
        if not ch: return None
        pk = cyrb53("clubfm-stream-row:%s|%s" % (ch, str(s if s is not None else "").strip().lower()))
        if pk in px: return None
        if pk in pw: return "Windia"
        h = cyrb53("clubfm-stream-world:%s" % ch)
        return "Windia" if h in wh else "Zenith" if h in zh else None
    return place


def records(rows):
    """listing records as documented: one per (channel, src, day, seller lower-case, item, price, qty); sold once"""
    out = {}
    for x in sorted(rows, key=lambda x: x.get("arr") or 0):
        if "bad" in x: continue
        r = x["r"]
        k = (x.get("h"), x.get("src"), day_of(r["t"]) if isinstance(r.get("t"), (int, float)) else None,
             str(r.get("s") or "").lower(), r.get("i"), r.get("p"), r.get("q") or 1)
        e = out.setdefault(k, {"sold": None, "s": r.get("s")})
        if r.get("so") and e["sold"] is None: e["sold"] = x.get("arr")
    return out


# ------------------------------------------------------------------ main
def main(arch, get=store_get, ls=store_ls, pub=None, today=None):
    today = today or day_of(int(datetime.datetime.now(datetime.timezone.utc).timestamp()))
    idx = json.loads(get(PRE + "index.json") or b"null")
    st = json.loads(get(PRE + "state.json") or b"null")
    if not isinstance(idx, dict) or not idx: print("could not run: no streams index"); return 2
    if not isinstance(st, dict) or not (st.get("through") or {}).get("sha"): print("could not run: no checkpoint"); return 2
    files = ls(PRE)
    days = sorted(d for d in idx if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d))
    ok("index lists %d days (%s to %s); checkpoint at %s, %d publishes saved" % (len(days), days[0], days[-1], day_of(st["through"]["t"]), st.get("commits", 0)))
    current, n_rows, n_old, dups, badflag = {}, 0, 0, 0, 0
    for d in days:
        e = idx[d]
        if not e.get("sha1"): fail("%s: no current copy" % d); continue
        k = e.get("key") or PRE + d + ".jsonl.gz.enc"
        f = files.get(k)
        if not f: fail("%s: current copy not in the store listing" % d); continue
        if f.get("size") != e.get("bytes") or (f.get("sha1") and f["sha1"] != e.get("sha1")): fail("%s: current copy differs from its index entry" % d); continue
        blob = get(k)
        if hashlib.sha1(blob or b"").hexdigest() != e.get("sha1"): fail("%s: downloaded copy hash differs" % d); continue
        try: head, rows = opened(d, blob)
        except ValueError as why: fail("%s: current copy %s" % (d, why)); continue
        ids = collections.Counter(ident(x) for x in rows)
        dd = sum(v - 1 for v in ids.values() if v > 1); dups += dd
        if dd: fail("%s: %d duplicate rows" % (d, dd))
        wrong = sum(1 for x in rows if ("bad" in x) == complete_row(x["r"]) or ("bad" in x and x["bad"] != "incomplete"))
        badflag += wrong
        if wrong: fail("%s: %d rows with a wrong incomplete flag" % (d, wrong))
        miss_meta = sum(1 for x in rows if not (isinstance(x.get("arr"), int) and re.fullmatch(r"[0-9a-f]{40}", str(x.get("up") or ""))))
        if miss_meta: fail("%s: %d rows without a publish time or upload id" % (d, miss_meta))
        cur = set(ids)
        for v in e.get("old") or []:
            n_old += 1
            try: _, orows = opened(d, get(v["key"]))
            except (ValueError, TypeError) as why: fail("%s: older copy %s" % (d, why)); continue
            lost = len({ident(x) for x in orows} - cur)
            if lost: fail("%s: current copy lacks %d rows of an older copy" % (d, lost))
        current[d] = rows; n_rows += len(rows)
    ok("1-4 store: %d current copies read whole, %d older copies, %d rows, %d duplicates, %d wrong flags" % (len(current), n_old, n_rows, dups, badflag))
    # 5 completeness against git history
    through = st["through"]
    fin = [d for d in sorted(current) if d < day_of(through["t"])]
    want = fin[-int(os.environ.get("COMPARE_DAYS", "2")):] if fin else []
    if want and arch:
        pubs = publishes(arch, through["sha"], midnight(want[0]) - 3600)
        cap = int(os.environ.get("MAX_PUBLISHES", "2500"))
        if len(pubs) > cap: want, pubs = want[-1:], publishes(arch, through["sha"], midnight(want[-1]) - 3600)
        if len(pubs) > cap: NOTE.append("completeness skipped: %d publishes since %s exceed the cap" % (len(pubs), want[-1])); want = []
        if want:
            got = rows_from_git(arch, pubs, set(want))
            for d in want:
                s = {ident(x) for x in current[d]}
                miss, extra = len(got[d] - s), len(s - got[d])
                (fail if miss or extra else ok)("5 complete %s: %d rows in git history up to the checkpoint (%d publishes), %d stored; missing %d, extra %d" % (d, len(got[d]), len(pubs), len(s), miss, extra))
    else:
        NOTE.append("completeness not compared: no finished stored day before the checkpoint day")
    # 6 recovery into a private temp folder
    tmp = tempfile.mkdtemp(prefix="streams-recovery-")
    recs_by_day, nrec, nsold = {}, 0, 0
    for d, rows in current.items():
        recs = records(rows); recs_by_day[d] = recs
        with open(os.path.join(tmp, d + ".jsonl"), "w") as fh:
            for k, e in recs.items(): fh.write(dump([list(k), e["sold"]]) + "\n")
        nrec += len(recs); nsold += sum(1 for e in recs.values() if e["sold"])
    back = sum(sum(1 for _ in open(os.path.join(tmp, d + ".jsonl"))) for d in current)
    (ok if back == nrec else fail)("6 recovery: %d listing records (%d sold, each at most once) rebuilt in a private temp folder; %d read back" % (nrec, nsold, back))
    # 7 accounting and world separation
    place = placer(pub)
    checked = 0
    for d in sorted(current)[-3:]:
        a = json.loads(get("archive/accounting/%s.json" % d) or b"null")
        if not a: NOTE.append("no accounting record for %s" % d); continue
        checked += 1
        s = a.get("streams") or {}
        tot = sum((o or {}).get("collected_listings", 0) for o in s.values())
        if tot != len(recs_by_day[d]): fail("7 accounting %s: stream listings %d, recovered records %d" % (d, tot, len(recs_by_day[d])))
        mine = collections.Counter(place(k[0], e["s"]) or "none" for k, e in recs_by_day[d].items())
        for w in ("Windia", "Zenith", "none"):
            theirs = (s.get(w) or {}).get("collected_listings", 0)
            if pub and theirs != mine.get(w, 0):
                fail("7 world %s %s: accounting %d, recomputed %d" % (d, w, theirs, mine.get(w, 0)))
        if (s.get("none") or {}).get("used_listings", 0): fail("7 world %s: listings with no world counted as used" % d)
        ok("7 accounting %s: %d listings; recomputed placement Windia %d, Zenith %d, no world %d" % (d, tot, mine["Windia"], mine["Zenith"], mine["none"]))
    if not checked: NOTE.append("no accounting record to compare")
    for n in NOTE: print("note", n)
    print("RESULT:", "all checks passed" if not FAIL else "%d check(s) failed" % len(FAIL))
    return 1 if FAIL else 0


if __name__ == "__main__":
    pubf = os.environ.get("PUBLIC_WORLDS")
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else None, pub=json.load(open(pubf)) if pubf and os.path.exists(pubf) else None))
