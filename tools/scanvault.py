"""Keep every listing the scanners send, for good (owner's OK, Dec 7 2026).

The board only carries the part of a busy scanner's day it needs (tools/inbox.py trim_day) and the Worker drops posts
after 15 days. This saves each finished UTC day whole, every scanner and both worlds, to Cloudflare R2:

  archive/scans/<day>.jsonl.gz   first line: {"day","rows","sold"}; then one listing a line, as tools/inbox.py keeps it,
                                 plus "h" (the scanner's tag) and "src"
  archive/scans/index.json       day -> rows, sold, bytes, sha1, at

  python3 tools/scanvault.py ARCHIVE_DIR      (ARCHIVE_DIR: the private archive checkout, for pinned keys and blocks)
  python3 tools/scanvault.py --check-sightings   (reads every stored sightings copy back and prints counts; exit 1 on a problem)

1. Reads every post with after=1, not 0: a pull from 0 tells the Worker a pump pass has started.
2. A day is written when it is new or has more rows than the stored copy (late uploads), never with fewer: the oldest
   day's posts are already partly gone.
3. Each file is read back and its rows counted before the index lists it. Any failure exits 1, so the watchdog says so.
4. Every run lists the store (one call, nothing downloaded) and checks each indexed day's file is there with the size
   and hash it was written with. A missing file is saved again from the Worker's copy; missing or changed, the run
   exits 1. (A same-count change to a day is not caught here; the sightings below are where every row is kept.)

Sightings (Cycle 6, OFF unless the job sets SCANVAULT_SIGHTINGS=1): the copy above is what tools/inbox.py keeps, one row
per listing identity, so a same-day relist at the same price overwrites a sale and rows clean_row rejects are gone.
With the switch on, each finished day is also saved as every DISTINCT row exactly as the watcher sent it:

  archive/sightings/<day>.v<N>-<hash>.jsonl.gz.enc   encrypted (AES-256-GCM; key = HMAC-SHA256(INBOX_KEY,
                                     "clubfm-sightings-v1"), an existing secret, no new credential; file = "CFMS1" +
                                     12-byte nonce + ciphertext, associated data = the day). Inside, gzip; first line
                                     {"day","sightings","sold","rejected","posts"}; then one line per distinct row:
                                     {"h": scanner hash, "src", "arr": server arrival, "v", "ver", "r": the row as sent,
                                     "bad": why clean_row rejects it (only when it does)}
  archive/sightings/index.json       day -> the current copy (key, sightings, sold, rejected, posts, bytes, sha1,
                                     plain_sha1, ids_sha1, at), "old" (every earlier copy, kept), "covers" (the earlier
                                     copies the current one holds whole), "lost"/"bad" (copies found missing or
                                     unreadable), "checked" (last full re-read)

and a completeness check runs on each layer (the scans index and the sightings index): a recent day missing from it,
or holding fewer rows than the pump counted as sent, is reported, and a missing day the Worker is about to delete fails
the run (the watchdog then says so). Scanner names, signing keys and post signatures are not stored. Rows keep what the watcher sent (seller and shop text included), as the
existing vault does; it is private storage.

Finding I (Dec 19 2026): a day was skipped when its row count was not above the stored count, so a corrected row
(unsold -> sold) or a deleted file went unnoticed. Now (save_sightings, _sight_day):
  - a copy is never overwritten or deleted; a new copy gets a new name and holds every row of the copy before it plus
    whatever the source adds (rows are compared by content, never by count), so a partial source changes nothing;
  - every run lists the store (one call) and checks every indexed copy is there with its size and hash; the source's
    rows are hashed and compared with the stored copy's (ids_sha1), and only a day that differs is downloaded;
  - SAMPLE days, longest unchecked first, and every copy just written are downloaded, decrypted, unzipped, parsed and
    matched against the index;
  - a copy the index doesn't list (a run cut off, or two runs racing on index.json) is read and listed again; the
    index is re-read before it is written and after, and a day the store and index disagree on is passed over again;
  - anything missing, cut short, changed, unreadable or not saved is a "problem": one counts-only line each, and
    main() exits 1. restore_sightings / --check-sightings reads every copy back independently and counts it.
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


def list_files(prefix):
    """key -> {sha1, size} of every stored object under prefix: one cheap call, nothing downloaded"""
    return json.loads(call("GET", "/store?prefix=" + urllib.parse.quote(prefix)))["files"]


PROBLEMS = []         # (layer, day, what): anything not preserved as it should be this run; main() exits 1 when there are any
STATS = {}


def problem(layer, day, what):
    if (layer, day, what) in PROBLEMS: return
    PROBLEMS.append((layer, day, what))
    print("  problem %s %s: %s" % (layer, day, what), flush=True)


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
    keys = {h: dict({k: me[k] for k in ("nm", "key", "tag") if me.get(k)}, h=1, docs={}) for h, me in (known.get("ids") or {}).items()}
    for me in keys.values(): me.setdefault("nm", "")
    st = inbox.merge({"slots0_cleaned": 1, "ids": keys}, rows, block)
    out = {}
    for h, me in st["ids"].items():
        for key, doc in me["docs"].items():
            day, src = key.split("|", 1)
            for k in sorted(doc["rows"]): out.setdefault(day, []).append(dict(doc["rows"][k], h=me.get("tag") or h[:4], src=src))
    return out


def pack(day, rows):
    dump = lambda o: json.dumps(o, separators=(",", ":"), ensure_ascii=False, sort_keys=True)
    head = {"day": day, "rows": len(rows), "sold": sum(bool(r.get("so")) for r in rows)}
    return head, gzip.compress(("\n".join([dump(head)] + [dump(r) for r in rows]) + "\n").encode("utf-8"), 9, mtime=0)


def save(days, get=get_file, put=put_file, today=None, ls=list_files):
    today = today or datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    raw = get(PRE + "index.json"); index = json.loads(raw) if raw else {}
    files, gone = ls(PRE), set()
    for day, e in sorted(index.items()):        # every listed day is still in the store as written (one listing, no download)
        f = files.get(PRE + day + ".jsonl.gz")
        if f and f.get("size") == e.get("bytes") and (not f.get("sha1") or f["sha1"] == e.get("sha1")): continue
        problem("scans", day, "stored file " + ("missing" if not f else "changed size or hash, left as it is"))
        if not f: gone.add(day)                 # gone: the Worker's copy is saved again, even if smaller than it was
    for day in sorted(days):
        if day >= today or (day not in gone and len(days[day]) <= (index.get(day) or {}).get("rows", 0)): continue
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
    for sid, nm, v, docs, reg, ver, arr, *_ in got:      # *_: the upload id inbox.py adds for the sales ledger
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
KEY_LABEL = b"clubfm-sightings-v1"     # tools/streamvault.py runs this same store with its own prefix, magic and label


def _key():
    k = os.environ.get("INBOX_KEY") or ""
    if not k: raise SystemExit("scan vault: sightings are encrypted with a key derived from INBOX_KEY, which is not set")
    return hmac.new(k.encode(), KEY_LABEL, hashlib.sha256).digest()


def seal(day, body):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM      # never falls back to writing plain text
    nonce = os.urandom(12)
    return MAGIC + nonce + AESGCM(_key()).encrypt(nonce, body, day.encode())


def unseal(day, blob):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if not blob or blob[:5] != MAGIC: raise ValueError("not a sealed sightings file")
    return AESGCM(_key()).decrypt(blob[5:17], blob[17:], day.encode())


SAMPLE = 3            # finished days whose stored copies are all downloaded and checked whole each run, longest unchecked first
TRIES = 3             # passes over days the store or its index changed under the run (another run writing, an upload lost)
VKEY = re.compile(r"^" + re.escape(PRE_SIGHT) + r"(\d{4}-\d{2}-\d{2})(?:\.v(\d+)-[0-9a-f]{10})?\.jsonl\.gz\.enc$")
_dump = lambda o: json.dumps(o, separators=(",", ":"), ensure_ascii=False, sort_keys=True)


class Bad(Exception):
    """a stored sightings copy that is missing, cut short, changed or unreadable"""


def _day_of(key):
    m = VKEY.match(key)
    return m.group(1) if m else None


def _vnum(key):
    m = VKEY.match(key)
    return int(m.group(2) or 1) if m else 0


def _ident(x):
    """a sighting is the same sighting when the scanner, the kind of post and the row as sent all match"""
    return _dump([x.get("h"), x.get("src"), x.get("r")])


def _ids_sha1(recs):
    return hashlib.sha1("\n".join(sorted({_ident(x) for x in recs})).encode("utf-8")).hexdigest()


def _pack_sightings(day, recs, nposts):
    recs = sorted(recs, key=lambda x: (x.get("arr") or 0, x.get("h") or "", _dump(x.get("r"))))
    head = {"day": day, "sightings": len(recs), "sold": sum(bool(x["r"].get("so")) for x in recs),
            "rejected": sum("bad" in x for x in recs), "posts": nposts}
    return head, gzip.compress(("\n".join([_dump(head)] + [_dump(x) for x in recs]) + "\n").encode("utf-8"), 9, mtime=0)


def _ventry(key, head, plain, blob, recs, now):
    return dict({k: head.get(k, 0) for k in ("sightings", "sold", "rejected", "posts")}, key=key, bytes=len(blob),
                sha1=hashlib.sha1(blob).hexdigest(), plain_sha1=hashlib.sha1(plain).hexdigest(), ids_sha1=_ids_sha1(recs), at=now)


def open_sightings(day, blob, want=None):
    """(header, records, plain) of one stored copy, or Bad. want: its index entry, whose hashes and counts must match"""
    if blob is None: raise Bad("missing")
    if want and (len(blob) != want.get("bytes") or hashlib.sha1(blob).hexdigest() != want.get("sha1")):
        raise Bad("cut short" if len(blob) < (want.get("bytes") or 0) else "changed")
    try: plain = unseal(day, blob)
    except Exception: raise Bad("cannot be decrypted")
    if want and want.get("plain_sha1") and hashlib.sha1(plain).hexdigest() != want["plain_sha1"]: raise Bad("holds other content")
    try:
        lines = gzip.decompress(plain).decode("utf-8").split("\n")
        head, recs = json.loads(lines[0]), [json.loads(x) for x in lines[1:-1]]
        whole = lines[-1] == "" and head.get("day") == day and head.get("sightings") == len(recs) and all(isinstance(x.get("r"), dict) for x in recs)
    except Exception: whole = False
    if not whole: raise Bad("not whole")
    if head.get("sold") != sum(bool(x["r"].get("so")) for x in recs) or head.get("rejected") != sum("bad" in x for x in recs): raise Bad("counts do not add up")
    if want and any(want.get(k) != head.get(k) for k in ("sightings", "sold", "rejected")): raise Bad("differs from the index")
    return head, recs, plain


def _current(day, e):
    """the version an index entry names as current (None when it has none); old/covers/lost/bad/checked are the day's history"""
    if not (e or {}).get("sha1"): return None
    cur = {k: v for k, v in e.items() if k not in ("old", "covers", "lost", "bad", "checked")}
    cur.setdefault("key", PRE_SIGHT + day + ".jsonl.gz.enc")        # a copy written before versions had their own names
    return cur


def _listed_ok(v, files):
    f = files.get(v["key"])
    if not f: return "missing"
    if f.get("size") != v.get("bytes") or (f.get("sha1") and f["sha1"] != v.get("sha1")): return "changed size or hash"
    return None


def _sight_day(day, src, nposts, e, files, get, put, now, force=False):
    """One finished day (files: the store's listing of its copies): (its index entry as it should now be, what
    happened). Never overwrites or deletes a stored copy: a new copy gets a new name, holds every record of the copies
    before it, and is read back whole before the index lists it. A record count says nothing about content, so the
    decision is made on the records themselves."""
    e = e or {}
    cur = _current(day, e)
    old, lost, bad = [dict(v) for v in e.get("old") or []], list(e.get("lost") or []), list(e.get("bad") or [])
    covers = set(e.get("covers") or [])
    known = {v["key"] for v in ([cur] if cur else []) + old + lost + bad}
    orphans = sorted(k for k in files if _day_of(k) == day and k not in known)

    def lose(v, why):
        lost.append({"key": v["key"], "sha1": v.get("sha1"), "sightings": v.get("sightings"), "why": why, "at": now})
        problem("sightings", day, "stored copy %s %s" % (v["key"].rsplit("/", 1)[-1], why))

    # the cheap check, every listed day on every run: one listing, nothing downloaded
    salvage = []
    for v in ([cur] if cur else []) + list(old):
        why = _listed_ok(v, files)
        if not why: continue
        lose(v, why)
        if why != "missing": salvage.append(v["key"])     # still there but not as written: its rows are kept if it reads
        if v is cur: cur = None
        else: old.remove(v)
    uncovered = [v for v in old if v["key"] not in covers]
    if cur and not (orphans or uncovered or salvage or force) and (not src or _ids_sha1(src) == cur.get("ids_sha1")):
        return _entry(cur, old, covers, lost, bad, e.get("checked", 0)), "unchanged"
    have, ids_of, cur_ids = {}, {}, set()
    def add(recs):
        for x in recs: have.setdefault(_ident(x), x)
    if cur:
        try:
            head, recs, _ = open_sightings(day, get(cur["key"]), cur)
            add(recs); cur_ids = set(have); nposts = max(nposts, head.get("posts") or 0)
        except Bad as b: lose(cur, str(b)); salvage.append(cur["key"]); cur = None
    for v in list(old if (force or not cur) else uncovered):       # with no good current copy, every older one counts
        try: head, recs, _ = open_sightings(day, get(v["key"]), v)
        except Bad as b: lose(v, str(b)); salvage.append(v["key"]); old.remove(v); continue
        ids_of[v["key"]] = {_ident(x) for x in recs}; add(recs); nposts = max(nposts, head.get("posts") or 0)
    for k in orphans:               # a copy the index never listed: a run cut off, or one whose index update was lost
        try:
            blob = get(k); head, recs, plain = open_sightings(day, blob)
        except Bad as b:
            bad.append({"key": k, "why": str(b), "at": now}); problem("sightings", day, "unlisted copy %s %s" % (k.rsplit("/", 1)[-1], b)); continue
        old.append(_ventry(k, head, plain, blob, recs, now)); ids_of[k] = {_ident(x) for x in recs}; add(recs)
        nposts = max(nposts, head.get("posts") or 0)
        print("  sightings %s: an unlisted copy was found whole and is listed again (%d rows)" % (day, len(recs)), flush=True)
    for k in salvage:               # a copy not as the index says: whatever of it still reads whole is kept
        try: _, recs, _ = open_sightings(day, get(k))
        except Bad: continue
        add(recs)
    add(src)
    checked = now if force else e.get("checked", 0)
    if cur and set(have) <= cur_ids:            # nothing new: a smaller or equal source never replaces a stored copy
        what = "kept" if src and _ids_sha1(src) != cur.get("ids_sha1") else "unchanged"
    elif not have:
        what = "empty"
    else:
        best = [v for v in old if ids_of.get(v["key"]) == set(have)]
        if best:                                # a stored copy already holds everything: it becomes current, no upload
            if cur: old.append(cur)
            cur = best[-1]; old.remove(cur); cur_ids = set(have); what = "restored"
        else:
            head, plain = _pack_sightings(day, list(have.values()), nposts)
            body = seal(day, plain)
            key = "%s%s.v%d-%s.jsonl.gz.enc" % (PRE_SIGHT, day, 1 + max([_vnum(k) for k in known | set(orphans)] or [0]), hashlib.sha1(body).hexdigest()[:10])
            nv = _ventry(key, head, plain, body, list(have.values()), now)
            try:
                put(key, body)
                open_sightings(day, get(key), nv)       # the copy just written, downloaded and checked whole
            except Exception as x:
                problem("sightings", day, "a new copy was not saved whole (%s)" % (x if isinstance(x, Bad) else type(x).__name__))
                what = "failed"
            else:
                if cur: old.append(cur)
                cur, cur_ids, checked, what = nv, set(have), now, "written"
                print("saved sightings %s: %d rows as sent, %d sold, %d rejected by the pump, %.1f MB" % (day, head["sightings"], head["sold"], head["rejected"], len(body) / 1e6), flush=True)
    if what == "written": covers = {v["key"] for v in old}
    elif cur: covers |= {k for k, ids in ids_of.items() if ids <= cur_ids}
    return _entry(cur, old, covers, lost, bad, checked), what


def _entry(cur, old, covers, lost, bad, checked):
    e = dict(cur or {})
    if old: e["old"] = old
    if covers & {v["key"] for v in old}: e["covers"] = sorted(covers & {v["key"] for v in old})
    if lost: e["lost"] = lost
    if bad: e["bad"] = bad
    if checked: e["checked"] = checked
    return e


def _settled(day, e, files, need_cur):
    """the store and the index agree on the day: every listed copy is there as written, none is unlisted, the current
    copy holds every older one"""
    e = e or {}
    cur = _current(day, e)
    vs = ([cur] if cur else []) + list(e.get("old") or [])
    known = {v["key"] for v in vs + list(e.get("lost") or []) + list(e.get("bad") or [])}
    if need_cur and not cur: return False
    if any(_day_of(k) == day and k not in known for k in files): return False
    if any(_listed_ok(v, files) for v in vs): return False
    return all(v["key"] in set(e.get("covers") or []) for v in e.get("old") or [])


def _sight_index(get, put):
    """the sightings index; one that can't be parsed is kept aside under its own name and rebuilt from the stored copies"""
    raw = get(PRE_SIGHT + "index.json")
    if not raw: return {}
    try:
        ix = json.loads(raw)
        if isinstance(ix, dict) and all(isinstance(v, dict) for v in ix.values()): return ix
    except Exception: pass
    keep = PRE_SIGHT + "index.bad-%s.json" % hashlib.sha1(raw).hexdigest()[:10]
    put(keep, raw)
    problem("sightings", "index", "the index could not be read; kept aside and rebuilt from the stored copies")
    return {}


def _merge(ours, theirs, day):
    """another run changed the day while this one worked: keep every copy either knows of (the next pass merges them)"""
    known = {v["key"] for v in ([_current(day, ours)] if _current(day, ours) else []) + list(ours.get("old") or []) + list(ours.get("lost") or []) + list(ours.get("bad") or [])}
    out = dict(ours)
    tc = _current(day, theirs)
    for k in ("old", "lost", "bad"):
        extra = [v for v in ([tc] if k == "old" and tc else []) + list(theirs.get(k) or []) if v["key"] not in known]
        if extra: out[k] = list(out.get(k) or []) + extra; known |= {v["key"] for v in extra}
    if theirs.get("checked", 0) > out.get("checked", 0): out["checked"] = theirs["checked"]
    return out


def probe_listing(get, prefix=None):
    """A listing for a store that has none (a caller passing only get and put): every copy the index names is fetched
    and measured. Costs a download per copy, so the nightly job uses the Worker's listing; copies the index doesn't name
    can't be found this way."""
    def ls(pfx):
        raw = get(PRE_SIGHT + "index.json")
        try: index = json.loads(raw) if raw else {}
        except Exception: index = {}
        keys = set()
        for day, e in index.items():
            if not isinstance(e, dict): continue
            for v in [e] + list(e.get("old") or []):
                if isinstance(v, dict): keys.add(v.get("key") or PRE_SIGHT + day + ".jsonl.gz.enc")
        out = {}
        for k in sorted(keys):
            b = get(k)
            if b is not None: out[k] = {"size": len(b), "sha1": hashlib.sha1(b).hexdigest()}
        return out
    return ls


def save_sightings(days, posts, get=get_file, put=put_file, today=None, ls=None, sample=SAMPLE):
    """Every finished day: new records are added in a new copy, old copies are kept, and the store is checked against
    the index on every run (see _sight_day). Problems are listed in PROBLEMS; main() exits 1 when there are any."""
    today = today or datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    now = int(time.time())
    if ls is None: ls = list_files if get is get_file else probe_listing(get)
    index = _sight_index(get, put)
    def byday(fs):                              # the listing, split by day once (a day's copies all carry its date)
        out = {}
        for k, f in fs.items(): out.setdefault(_day_of(k), {})[k] = f
        return out
    alldays = lambda ix, fs: sorted(d for d in (set(days) | set(ix) | set(fs)) - {None, "index"} if d < today)
    files = byday(ls(PRE_SIGHT))
    reread = set(sorted((d for d in index if d < today and index[d].get("sha1")), key=lambda d: (index[d].get("checked", 0), d))[:sample])
    todo, st, failed = alldays(index, files), {}, set()
    for n in range(TRIES):
        new = {}
        for day in todo:
            ne, what = _sight_day(day, days.get(day) or [], posts.get(day, 0), index.get(day), files.get(day, {}), get, put, now, force=n == 0 and day in reread)
            if n == 0 or what == "written": st[what] = st.get(what, 0) + 1
            if what == "failed": failed.add(day)          # reported; the next run picks up whatever it left
            if ne != (index.get(day) or {}): new[day] = (index.get(day), ne)
        if new:                                 # read the index again just before writing it: keep what another run added
            fresh = _sight_index(get, put)
            for day, (base, ne) in new.items():
                fresh[day] = ne if (fresh.get(day) or None) == (base or None) else _merge(ne, fresh.get(day) or {}, day)
            put(PRE_SIGHT + "index.json", json.dumps(fresh, separators=(",", ":"), sort_keys=True).encode())
        index, files = _sight_index(get, put), byday(ls(PRE_SIGHT))      # what the store and its index hold now
        todo = [d for d in alldays(index, files) if d not in failed and not _settled(d, index.get(d), files.get(d, {}), bool(days.get(d)))]
        if not todo: break
    for d in todo: problem("sightings", d, "the store and its index still disagree after %d passes" % TRIES)
    STATS.clear(); STATS.update(st, reread=len(reread))
    print("sightings check: %d days stored, %d written, %d unchanged, %d kept (nothing new in the source), %d restored, %d fully re-read, %d failed" % (
        sum(1 for e in index.values() if e.get("sha1")), st.get("written", 0), st.get("unchanged", 0), st.get("kept", 0), st.get("restored", 0), len(reread), st.get("failed", 0)), flush=True)
    return index


def restore_sightings(get=get_file, ls=None):
    """An independent read of the whole sightings store: downloads every stored copy, decrypts, unzips and parses it,
    and counts what is there, trusting neither the index nor the writer. One day in memory at a time.
    Returns ({day: {copies, unreadable, rows, sold, rejected}}, [(day, problem)])."""
    if ls is None: ls = list_files if get is get_file else probe_listing(get)
    files, raw = ls(PRE_SIGHT), get(PRE_SIGHT + "index.json")
    try: index = json.loads(raw) if raw else {}
    except Exception: index = None
    keys = {}
    for k in files:
        m = VKEY.match(k)
        if m: keys.setdefault(m.group(1), []).append(k)
    out, probs = {}, []
    if index is None: probs.append(("index", "unreadable")); index = {}
    for day in sorted(set(keys) | {d for d, e in index.items() if e.get("sha1")}):
        allids, sold, rej, by, bad = set(), set(), set(), {}, 0
        for key in sorted(keys.get(day, [])):
            try:
                blob = get(key)
                lines = gzip.decompress(unseal(day, blob)).decode("utf-8").split("\n")
                head = json.loads(lines[0]); recs = [json.loads(x) for x in lines[1:-1]]
                if lines[-1] != "" or head.get("day") != day or head.get("sightings") != len(recs): raise ValueError("not whole")
            except Exception:
                bad += 1; probs.append((day, "copy %s unreadable" % key.rsplit("/", 1)[-1])); continue
            ids = set()
            for x in recs:
                i = json.dumps([x.get("h"), x.get("src"), x.get("r")], sort_keys=True); ids.add(i)
                if (x.get("r") or {}).get("so"): sold.add(i)
                if "bad" in x: rej.add(i)
            allids |= ids; by[key] = (ids, hashlib.sha1(blob).hexdigest(), head)
        out[day] = {"copies": len(keys.get(day, [])), "unreadable": bad, "rows": len(allids), "sold": len(sold), "rejected": len(rej)}
        e = index.get(day) or {}
        if not e.get("sha1"): probs.append((day, "stored but no current copy in the index")); continue
        got = by.get(e.get("key") or PRE_SIGHT + day + ".jsonl.gz.enc")
        if not got: probs.append((day, "the index's current copy is not readable in the store")); continue
        ids, sha, head = got
        if sha != e["sha1"] or any(head.get(k) != e.get(k) for k in ("sightings", "sold", "rejected")): probs.append((day, "the index does not match its current copy"))
        if ids != allids: probs.append((day, "the current copy lacks %d row(s) another copy holds" % len(allids - ids)))
    return out, probs


def completeness(index, state, today=None, keep=KEEP_WORKER_DAYS, field="rows"):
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
        have = (index.get(day) or {}).get(field)
        if have is None:
            if sent.get(day): rep["missing"].append(day)
            if sent.get(day) and back >= keep - 3: rep["expiring"].append(day)
        elif sent.get(day) and have < 0.98 * sent[day]:
            rep["thin"].append([day, have, sent[day]])
    return rep


def main():
    if sys.argv[1:2] == ["--check-sightings"]: return check_main()
    PROBLEMS.clear()
    arch = os.path.join(sys.argv[1], "data")
    rows = inbox.fetch_worker_rows(pull)
    if inbox.PULL.get("capped") or not rows: raise SystemExit("scan vault: the pull was not whole: %s" % inbox.PULL)
    block = set(json.load(open(os.path.join(arch, "inbox_block.json"))))
    state = statefile.load(os.path.join(arch, "inbox_state.json"))
    idx = save(days_of(rows, state, block))
    print("scan vault: %d days, %d listings, %.1f MB in all" % (len(idx), sum(d["rows"] for d in idx.values()), sum(d["bytes"] for d in idx.values()) / 1e6))
    expiring = []
    if os.environ.get("SCANVAULT_SIGHTINGS") == "1":
        sdays, posts = sightings_of(rows, block)
        sidx = save_sightings(sdays, posts)
        print("sightings: %d days, %d rows as sent, %.1f MB in all" % (len(sidx), sum(d.get("sightings", 0) for d in sidx.values()), sum(d.get("bytes", 0) for d in sidx.values()) / 1e6))
        for name, ix, field in (("scans", idx, "rows"), ("sightings", sidx, "sightings")):     # each layer against what the pump counted
            rep = completeness(ix, state, field=field)
            print("completeness (%s): %d recent days missing, %d thinner than the pump counted, %d about to expire unsaved" % (name, len(rep["missing"]), len(rep["thin"]), len(rep["expiring"])))
            for day, have, want in rep["thin"]: print("  thin %s: %d of %d rows" % (day, have, want))
            for day in rep["missing"]:
                print("  missing %s" % day)
                if name == "sightings": problem("sightings", day, "not saved, though the pump counted rows for it")
            expiring += [name + " " + d for d in rep["expiring"]]
    print("preservation: %d problem(s) this run" % len(PROBLEMS), flush=True)
    if expiring: raise SystemExit("scan vault: %d day(s) not saved and about to leave the Worker: %s" % (len(expiring), ", ".join(expiring)))
    if PROBLEMS: raise SystemExit("scan vault: %d preservation problem(s); see the lines above" % len(PROBLEMS))
    if os.environ.get("GITHUB_OUTPUT") and idx: open(os.environ["GITHUB_OUTPUT"], "a").write("newest=%s\n" % max(idx))    # for the outside monitor


def check_main():
    """python3 tools/scanvault.py --check-sightings: reads every stored sightings copy back and prints counts only"""
    out, probs = restore_sightings()
    for day in sorted(out):
        d = out[day]; print("%s: %d copies (%d unreadable), %d rows, %d sold, %d rejected" % (day, d["copies"], d["unreadable"], d["rows"], d["sold"], d["rejected"]))
    for day, what in probs: print("  problem %s: %s" % (day, what))
    print("sightings restore check: %d days, %d rows, %d problem(s)" % (len(out), sum(d["rows"] for d in out.values()), len(probs)))
    if probs: raise SystemExit(1)


if __name__ == "__main__":
    main()
