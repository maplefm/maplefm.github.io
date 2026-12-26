"""Keep every stream observation for good (Development Cycle 8, section 5; design by thread 03).

The stream reader on the rented server publishes its whole 14-day window to the private archive as data/streams.json
(and, until Nov 16, data/streams-vods.json) every few minutes. Rows older than 14 days drop out of the file, so until
now the archive's git history was the only copy of about 90% of stream observations. This saves every distinct stream
row, as the reader published it, to Cloudflare R2, in the same versioned, encrypted store the inbox sightings use:

  archive/streams/<day>.v<N>-<hash>.jsonl.gz.enc   AES-256-GCM, key = HMAC-SHA256(INBOX_KEY, "clubfm-stream-sightings-v1")
                                   (an existing secret, no new credential); file = "CFMT1" + nonce + ciphertext,
                                   associated data = the day. Inside, gzip: first line {"day","sightings","sold",
                                   "rejected","posts"}; then one line per distinct row:
                                   {"h": the channel, "src": "stream-shop" | "stream-chat" | ..., "arr": time of the
                                    first publish (commit) that carried it, "up": that commit's sha (the upload id),
                                    "at": the reader's post time, "r": the row exactly as published,
                                    "bad": "incomplete" (no seller, item or price; kept, never used)}
  archive/streams/index.json       day -> the current copy, every older copy, and what the store check found
                                   (tools/scanvault.py _sight_day: never overwritten, never deleted, never shrunk)
  archive/streams/state.json       {"schema", "through": {"sha", "t"} (the last publish saved), "commits",
                                    "days": {day: [first, last] publish times that carried the day's rows}, "at"}

  python3 tools/streamvault.py ARCHIVE_GIT_DIR [--max-commits N]   save the publishes not yet saved (oldest first)
  python3 tools/streamvault.py --check                             read every stored copy back (counts only)

Raw, verified and inferred are separate layers. This file is the raw layer: the rows exactly as published, one line per
distinct row. A row that reappears unchanged in later publishes is the same line (the 14-day window repeats almost
every row in every publish); a row whose sold flag or read count changed is a new line, so its history is kept.
records() derives thread 03's listing record from it at read time (one per channel, src, UTC day, seller, item, price,
qty: first and last publish, first sold publish, the largest copy count n, reads as metadata). A repeated sighting is
never a second sale: a record is sold once, and n > 1 means "up to n identical copies". World placement (finding M)
is a reading of the raw rows, never stored in them, so a later reclassification can place them again.

Rules:
1. Only publishes from before today (UTC) are read, so every saved day is one the reader has moved past. A row
   published later for an older day (a late publish) is added in a NEW copy of that day; the old copy stays.
2. The checkpoint (state.json "through") moves only after every day the run touched is written and read back whole.
   A run cut off anywhere is repeated from the same publish next time; repeating it changes nothing (rows are
   matched by content).
3. Every run checks every stored copy against the store's listing (one call). A day whose copy is missing or unreadable
   is rebuilt from git history (the publishes listed for it in state.json) in the same run, and reported as a
   problem (exit 1) until it is.
4. If the archive's history no longer contains the checkpoint (rewritten or pruned), the run stops and says so: it
   never silently starts over or skips.
Counts only in the log: no seller, item or channel names.
"""
import gzip, hashlib, importlib.util, json, os, re, subprocess, sys, time, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
PRE = "archive/streams/"
PATHS = ("data/streams.json", "data/streams-vods.json")
SCHEMA = "stream-vault/1"
BRANCH = "live"
FETCH_BATCH = 200


def store_module():
    """the inbox sightings store (tools/scanvault.py), loaded a second time with its own prefix, file magic and key
    label, so the streams copy is kept by exactly the code that keeps the inbox copy, and the two never mix"""
    spec = importlib.util.spec_from_file_location("_streamstore", os.path.join(HERE, "scanvault.py"))
    m = importlib.util.module_from_spec(spec)
    sys.path.insert(0, HERE)
    spec.loader.exec_module(m)
    m.PRE_SIGHT = PRE
    m.MAGIC = b"CFMT1"
    m.KEY_LABEL = b"clubfm-stream-sightings-v1"
    m.VKEY = re.compile(r"^" + re.escape(PRE) + r"(\d{4}-\d{2}-\d{2})(?:\.v(\d+)-[0-9a-f]{10})?\.jsonl\.gz\.enc$")
    return m


S = store_module()
PROBLEMS = S.PROBLEMS


def _problem(layer, day, what):
    """the store's problem lines, labelled as the streams copy (its own code says "sightings")"""
    S.PROBLEMS_RAW(("streams" if layer == "sightings" else layer), day, what)


S.PROBLEMS_RAW, S.problem = S.problem, _problem


def day_of(t):
    return datetime.datetime.fromtimestamp(int(t), datetime.timezone.utc).date().isoformat()


def utc_midnight(day):
    return int(datetime.datetime.fromisoformat(day).replace(tzinfo=datetime.timezone.utc).timestamp())


# ---------------------------------------------------------------- the archive's git history (the source)

def git(gitdir, *args, inp=None):
    return subprocess.run(["git", "-C", gitdir] + list(args), input=inp, capture_output=True, check=True).stdout


def publishes(gitdir, after=None, before=None, since=None, until=None):
    """every publish of the stream files, oldest first: [(sha, time, {path: blob})]. after: a sha (exclusive);
    before: a time (exclusive); since/until: times, inclusive, for a rebuild. Raises Gone when after is not in history."""
    rng = [BRANCH]
    if after:
        try:
            git(gitdir, "merge-base", "--is-ancestor", after, BRANCH)
            rng = ["%s..%s" % (after, BRANCH)]
        except subprocess.CalledProcessError:
            # a new archive period (tools/archsplit.py): its seed copies the old repository's last state. When this
            # copy already reached that state, carry on from the seed (left out: it is a copy, not a publish)
            try:
                oid = git(gitdir, "rev-parse", "%s:data/lineage.json" % BRANCH).decode().strip()
                fetch_blobs(gitdir, [oid])                  # a partial clone holds no file contents until asked
                ln = json.loads(git(gitdir, "cat-file", "blob", oid))
            except (subprocess.CalledProcessError, ValueError): ln = None
            if not ln or (ln.get("previous") or {}).get("head") != after: raise Gone(after)
            roots = git(gitdir, "rev-list", "--max-parents=0", BRANCH).decode().split()
            if len(roots) != 1: raise Gone(after)
            rng = ["%s..%s" % (roots[0], BRANCH)]
    extra = []
    if since is not None: extra.append("--since=@%d" % since)
    if until is not None: extra.append("--until=@%d" % until)
    out = git(gitdir, "log", "--reverse", "--no-abbrev", "--raw", "--format=C %H %ct", *extra, *rng, "--", *PATHS).decode()
    res, cur = [], None
    for line in out.splitlines():
        if line.startswith("C "):
            _, sha, ct = line.split()
            cur = (sha, int(ct), {}); res.append(cur)
        elif line.startswith(":") and cur:
            meta, path = line.split("\t", 1)
            new = meta.split()[3]
            if path in PATHS and set(new) != {"0"}: cur[2][path] = new
    res = [p for p in res if p[2]]
    if before is not None: res = [p for p in res if p[1] < before]
    return res


class Gone(Exception):
    """the checkpoint is no longer in the archive's history"""


def fetch_blobs(gitdir, oids):
    """a partial clone has no file contents: fetch the ones missing, in batches"""
    oids = sorted(set(oids))
    if not oids: return
    # what is already here, without touching the remote (asking git about a missing object in a partial clone would
    # fetch it alone, or fail): the local object list, blobs only
    have = set(git(gitdir, "cat-file", "--batch-all-objects", "--batch-check=%(objecttype) %(objectname)").decode().split("\n"))
    missing = [o for o in oids if "blob " + o not in have]
    for i in range(0, len(missing), FETCH_BATCH):
        part = missing[i:i + FETCH_BATCH]
        for k in range(4):
            try:
                git(gitdir, "-c", "fetch.negotiationAlgorithm=noop", "fetch", "-q", "origin", "--no-tags", "--no-write-fetch-head", "--filter=blob:none", *part)
                break
            except subprocess.CalledProcessError:
                if k == 3: raise
                time.sleep(5 * (k + 1))


class Blobs:
    """file contents by object name, read one at a time through a single git cat-file --batch (a chunk of publishes
    is gigabytes of JSON when held at once)"""
    def __init__(self, gitdir):
        self.p = subprocess.Popen(["git", "-C", gitdir, "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)

    def __getitem__(self, oid):
        self.p.stdin.write((oid + "\n").encode()); self.p.stdin.flush()
        head = self.p.stdout.readline().split()
        if len(head) < 3: raise RuntimeError("git cat-file: %s" % head)
        body = self.p.stdout.read(int(head[2])); self.p.stdout.read(1)
        return body

    def close(self):
        self.p.stdin.close(); self.p.wait()


def read_rows(gitdir, pubs, want_day=None):
    """rows_of over the publishes' contents, read from git one file at a time"""
    b = Blobs(gitdir)
    try: return rows_of(pubs, b, want_day)
    finally: b.close()


def rows_of(pubs, blobs, want_day=None):
    """(days, posts): days = {day: [record]} of the distinct rows these publishes carry, first publish first;
    posts = {day: publishes that carried the day}. A post unchanged since the publish before is skipped whole (most of
    the window repeats every time), so the cost is the rows that changed."""
    days, posts, seen_post, seen_row = {}, {}, set(), set()
    dump = lambda o: json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    for sha, ct, files in pubs:
        touched = set()
        for path, oid in sorted(files.items()):
            try: doc = json.loads(blobs[oid])
            except Exception:
                S.problem("streams", day_of(ct), "a publish could not be read (%s)" % path.rsplit("/", 1)[-1]); continue
            for post in doc if isinstance(doc, list) else []:
                if not isinstance(post, dict): continue
                pk = hashlib.sha1(dump(post).encode()).digest()
                if pk in seen_post: continue
                seen_post.add(pk)
                src, by, at = post.get("src"), post.get("by"), post.get("at")
                for r in post.get("rows") or []:
                    if not isinstance(r, dict): continue
                    t = r.get("t")
                    day = day_of(t) if isinstance(t, (int, float)) and 1.5e9 < t <= ct + 3600 else day_of(ct)
                    if want_day and day != want_day: continue
                    ident = hashlib.sha1(dump([by, src, r]).encode()).digest()
                    touched.add(day)
                    if ident in seen_row: continue
                    seen_row.add(ident)
                    x = {"h": by, "src": src, "arr": ct, "up": sha, "at": at, "r": r}
                    if not (r.get("s") and r.get("i") and isinstance(r.get("p"), (int, float))): x["bad"] = "incomplete"
                    days.setdefault(day, []).append(x)
        for d in touched: posts[d] = posts.get(d, 0) + 1
    return days, posts


# ---------------------------------------------------------------- state

def load_state(get):
    raw = get(PRE + "state.json")
    if not raw: return {"schema": SCHEMA, "through": None, "commits": 0, "days": {}}
    st = json.loads(raw)                     # an unreadable checkpoint stops the run (never read as "start over")
    if st.get("schema") != SCHEMA: raise SystemExit("stream vault: state.json has schema %r, expected %s" % (st.get("schema"), SCHEMA))
    return st


def save_state(put, get, st):
    body = json.dumps(st, separators=(",", ":"), sort_keys=True).encode()
    put(PRE + "state.json", body)
    if get(PRE + "state.json") != body: raise RuntimeError("state.json did not read back as written")


# ---------------------------------------------------------------- one run

def run(gitdir, get, put, ls, now=None, max_commits=None, sample=S.SAMPLE):
    """save the publishes not yet saved; returns a summary dict (counts only)"""
    PROBLEMS.clear()
    now = int(now or time.time())
    today = day_of(now)
    st = load_state(get)
    after = (st.get("through") or {}).get("sha")
    try: pubs = publishes(gitdir, after=after, before=utc_midnight(today))
    except Gone:
        S.problem("streams", "checkpoint", "the last saved publish is no longer in the archive's history; nothing was read")
        return {"publishes": 0, "stopped": "checkpoint not in history"}
    left = 0
    if max_commits and len(pubs) > max_commits: left, pubs = len(pubs) - max_commits, pubs[:max_commits]
    fetch_blobs(gitdir, [o for _, _, f in pubs for o in f.values()])
    days, posts = read_rows(gitdir, pubs)
    spans = st.setdefault("days", {})
    for d in days:
        first = min(x["arr"] for x in days[d]); last = max(x["arr"] for x in days[d])
        a, b = spans.get(d) or [first, last]
        spans[d] = [min(a, first), max(b, last)]
    index = S.save_sightings(days, posts, get=get, put=put, today=today, ls=ls, sample=sample)
    # A day the store found missing, cut short, changed or unreadable, or left with no current copy, is rebuilt from git
    # history in the same run (the publishes state.json lists for it). The store's problem lines stay: this run exits 1.
    hurt = {p[1] for p in PROBLEMS if p[0] == "streams" and re.match(r"\d{4}-\d{2}-\d{2}$", str(p[1]))}
    rebuilt = []
    for d in sorted(spans):
        if d >= today or ((index.get(d) or {}).get("sha1") and d not in hurt): continue
        a, b = spans[d]
        rp = publishes(gitdir, since=a, until=b + 1)
        fetch_blobs(gitdir, [o for _, _, f in rp for o in f.values()])
        rd, rposts = read_rows(gitdir, rp, want_day=d)
        if not rd.get(d): continue
        print("stream vault %s: rebuilt from git history (%d publishes, %d rows)" % (d, len(rp), len(rd[d])), flush=True)
        index = S.save_sightings({d: rd[d]}, rposts, get=get, put=put, today=today, ls=ls, sample=0)
        rebuilt.append(d)
    failed_days = {p[1] for p in PROBLEMS if p[0] == "streams" and p[2].startswith(("a new copy was not saved", "the store and its index still disagree"))}
    whole = not failed_days and all((index.get(d) or {}).get("sha1") for d in days)
    if pubs and whole:
        st["through"] = {"sha": pubs[-1][0], "t": pubs[-1][1]}
        st["commits"] = st.get("commits", 0) + len(pubs)
        st["at"] = now
        st["schema"] = SCHEMA
        save_state(put, get, st)
    elif pubs:
        S.problem("streams", "checkpoint", "not moved: %d day(s) were not saved whole; the same publishes are read next run" % len(failed_days or days))
    return {"publishes": len(pubs), "left": left, "days": len(days), "rows": sum(len(v) for v in days.values()),
            "rebuilt": len(rebuilt), "checkpoint_moved": bool(pubs and whole), "stored_days": sum(1 for e in index.values() if e.get("sha1"))}


# ---------------------------------------------------------------- reading it back

def records(recs):
    """thread 03's listing record, derived from a day's raw rows: one per (channel, src, day, seller lower-case, item,
    price, qty). first/last: first and last publish that carried a version of it; sold: the first publish with the sold
    flag; n: the largest copy count read (an upper bound, never a count of sales); reads: metadata only."""
    out = {}
    for x in sorted(recs, key=lambda x: x.get("arr") or 0):
        r = x.get("r") or {}
        if "bad" in x: continue
        k = (x.get("h"), x.get("src"), day_of(r["t"]) if isinstance(r.get("t"), (int, float)) else None,
             str(r.get("s") or "").lower(), r.get("i"), r.get("p"), r.get("q") or 1)
        e = out.get(k)
        if e is None:
            e = out[k] = {"first": [x["arr"], x.get("up")], "last": [x["arr"], x.get("up")], "sold": None, "n": 1, "reads": 0, "row": r}
        e["last"] = max(e["last"], [x["arr"], x.get("up")])
        if r.get("so") and e["sold"] is None: e["sold"] = [x["arr"], x.get("up")]
        try: e["n"] = max(e["n"], int(r.get("n") or 1))
        except (TypeError, ValueError): pass
        try: e["reads"] = max(e["reads"], int(r.get("c") or 0))
        except (TypeError, ValueError): pass
    return out


def check(get, ls):
    """read every stored copy back, trusting neither the index nor the writer (counts only)"""
    out, probs = S.restore_sightings(get=get, ls=ls)
    st = None
    try: st = load_state(get)
    except Exception: probs.append(("state", "unreadable"))
    if st:
        for d in st.get("days") or {}:
            if d not in out: probs.append((d, "publishes carried this day but nothing is stored for it"))
    return out, probs


def main():
    args = sys.argv[1:]
    if args[:1] == ["--check"]:
        out, probs = check(S.get_file, S.list_files)
        for d in sorted(out):
            v = out[d]; print("%s: %d copies (%d unreadable), %d rows, %d sold, %d incomplete" % (d, v["copies"], v["unreadable"], v["rows"], v["sold"], v["rejected"]))
        for d, what in probs: print("  problem %s: %s" % (d, what))
        print("stream vault restore check: %d days, %d rows, %d problem(s)" % (len(out), sum(v["rows"] for v in out.values()), len(probs)))
        raise SystemExit(1 if probs else 0)
    gitdir, mx = args[0], None
    if "--max-commits" in args: mx = int(args[args.index("--max-commits") + 1])
    t0 = time.time()
    res = run(gitdir, S.get_file, S.put_file, S.list_files, max_commits=mx)
    print("stream vault: %(publishes)d publishes read (%(left)d left for the next run), %(rows)d new or changed rows on %(days)d days, "
          "%(rebuilt)d day(s) rebuilt from history, %(stored_days)d days stored, checkpoint moved: %(checkpoint_moved)s" % dict({"left": 0, "rows": 0, "days": 0, "rebuilt": 0, "stored_days": 0, "checkpoint_moved": False}, **res))
    print("stream vault: %d problem(s), %.0f s" % (len(PROBLEMS), time.time() - t0), flush=True)
    if PROBLEMS: raise SystemExit("stream vault: %d problem(s); see the lines above" % len(PROBLEMS))


if __name__ == "__main__":
    main()
