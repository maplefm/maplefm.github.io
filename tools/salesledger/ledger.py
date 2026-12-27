"""Durable sales ledger (Cycle 6, K23). Offline and inactive: nothing calls it yet.

Why: the working store (archive data/inbox.json) is a 15-day operational copy that tools/inbox.py cuts to size
(trim_day), so most observed sales leave it within hours. Prices need the sales; the operational copy doesn't.
This keeps every observed sale apart from the listings, once, forever, in small files.

What is stored is the EVIDENCE, not a running verdict (finding H, Dec 2026): every distinct sighting of a listing
(sold or open, with the scanner's observation time) is written once. Sale events are derived from the sorted
sightings whenever the ledger is read, so the answer depends only on which sightings exist, never on the order or the
pass in which they arrived, and never on the cache.

Layout (one folder per world; no file is ever rewritten and none grows without bound):
  <root>/<world>/<YYYY-MM>/<YYYY-MM-DD>/<pass>.jsonl  a still-open day: one small segment per pump pass holding only
                                                      that pass's new sightings; a segment is never edited after its pass
  <root>/<world>/<YYYY-MM>/<YYYY-MM-DD>.jsonl.gz      the day once closed (2 days later): its segments' records, open
                                                      sightings thinned (below), compressed, never edited again
  <root>/<world>/index.json                           per day: records, bytes, sha256, sightings (integrity, range reads)
  <root>/<world>/state.sqlite                         a cache of recent sightings (which ones are already written; the
                                                      pass's counts). Not committed. Nothing read() returns depends on
                                                      it: a lost or stale cache can only cause a sighting to be written
                                                      twice, which reading ignores. rebuild_state() remakes it.

One line per record:
  {"r":"obs", "id":listing hash, "w","i","p","q","u","x","sk":seller hash,["k":side],
   "s":[[t, scanner hash], ...], "o":[t, ...], ["late":[closed days]]}
        sightings of one listing: "s" seen sold, "o" seen open, t = the scanner's observation time (unix seconds).
        Listing fields come with every record that has sold sightings; a record with only open sightings has just "id".
        A sighting whose day is already closed is written to the current open day with "late" naming the closed day;
        read() applies it like any other (a late sighting is never dropped).
  {"r":"retract","e":event id, "why":...}       a correction: the event is ignored from then on

What is one sale (owner rule of Nov 28 2026 for resent sales, extended for finding H):
- The listing key is world, seller, item, price, bundle size, side, slot order in the shop (_o) and the exact stats.
- Take a listing's sold sightings in observation-time order. A sold sighting starts a new sale when
    it is the first one                                                       basis "first"
    an open sighting lies strictly between the previous sold sighting and it  basis "relist" (sold, listed again, sold)
    it comes more than 24 h after the previous sold sighting, with no open    basis "gap>24h": AMBIGUOUS, may be the
      sighting between                                                         same uncollected sale seen again
  otherwise it is the same sale seen again (a sold slot stays until its owner collects the mesos; scanners resend it).
- Two identical items sold side by side in one shop differ by _o and stay apart.
- A sale seen over more than 24 h end to end (every gap under 24 h) is kept once and marked "span_over_24h".
- Counting (as thread 07's recovered events): best = all events; min = events whose basis is not "gap>24h".
- The event id is a hash of the listing key and the sale's first sold sighting time, so the same evidence always gives
  the same ids. An earlier sighting arriving later can move a sale's first sighting and with it its id: the sale is
  the same one, and the read result is what any arrival order would give.
- Repeats (the same post read twice, two scanners reporting the same sighting with the same scanner hash) add nothing:
  sightings are a set.

Where the evidence ends (all never inflate volume: they can only merge, or mark as ambiguous, what was two sales):
- An open sighting is evidence only while it is stored. When a day closes, the open sightings of a listing between two
  of that day's sold sightings (or before the first, after the last) are reduced to the first and last of each such
  run. That is exact for any one sold sighting arriving after the close; two sold sightings of the same listing that
  both land inside one run after the close can miss a relist seen only by the dropped middle sightings.
- Scanner clocks are trusted: an open sighting stamped between two sold ones is a relist even if the scanner's clock
  was off.

A "sale" is a scanner seeing a sold marker: an observation, not a confirmed transaction. Seller and source are
salted hashes (the salt is a deployment secret, never in the repo); no names, shop titles or rooms are stored.
"""
import bisect, datetime, gzip, hashlib, json, os, sqlite3, sys, tempfile, time

SCHEMA = "salesledger/2"
STATE_VERSION = 2          # state.sqlite layout; an older cache is emptied (it is only a cache)
CHAIN_GAP = 86400          # resend window (tools/inbox.py, owner approved Nov 28 2026)
CLOSE_AFTER_DAYS = 2       # a day file is compressed and frozen this long after it ends
STATE_KEEP = 16 * 86400    # remember sold sightings this long (which are written; the pass's counts)
OPEN_KEEP = 3 * 86400      # remember open sightings this long in the cache (the day files keep them)


def _h(salt, *parts):
    return hashlib.sha256(("|".join(map(str, (salt,) + parts))).encode()).hexdigest()[:16]


def _ki(h):
    """a 16-hex hash as a signed 64-bit integer (the cache's key; half the size of the text)"""
    return int(h, 16) - (1 << 63) if h else 0


def event_id(key, first):
    """a sale's id: its listing and its first sold sighting. The same evidence always gives the same id."""
    return hashlib.sha256(("e|%s|%d" % (key, first)).encode()).hexdigest()[:16]


_NORM = []


def _norm(s):
    """the same seller rule as the pricing engine and the site (tools/equipprice/engine.py norm_seller)"""
    if not _NORM:
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "equipprice"))
        from engine import norm_seller
        _NORM.append(norm_seller)
    return _NORM[0](s)


def _stats(x):
    return {k: v for k, v in sorted((x or {}).items()) if not k.startswith("_")} if isinstance(x, dict) else None


def _day(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d")


def _next_day(day):
    return (datetime.date.fromisoformat(day) + datetime.timedelta(days=1)).isoformat()


def _atomic_write(path, data, mode="w"):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path))
    with os.fdopen(fd, mode) as f: f.write(data)
    os.replace(tmp, path)


def _line(rec):
    return json.dumps(rec, separators=(",", ":"), sort_keys=True) + "\n"


def derive(sold, opens=()):
    """a listing's sale events from its sightings: sold = iterable of (t, scanner), opens = iterable of t.
    A pure function of the two sets (finding H): the order they were learnt in cannot matter."""
    at = {}
    for t, src in sold: at.setdefault(t, set()).add(src)
    opens = sorted(set(opens))
    out, cur, prev = [], None, None
    for t in sorted(at):
        if cur is None: basis = "first"
        else:
            j = bisect.bisect_right(opens, prev)
            if j < len(opens) and opens[j] < t: basis = "relist"           # seen open again in between
            elif t - prev > CHAIN_GAP: basis = "gap>24h"                  # quiet too long: ambiguous
            else: basis = None                                            # the same sale, seen again
        if basis:
            cur = {"first": t, "last": t, "n": 0, "src": set(), "basis": basis}; out.append(cur)
        cur["last"] = t; cur["n"] += len(at[t]); cur["src"] |= at[t]
        prev = t
    return out


def _run_ends(opens, sold):
    """the open sightings a closed day keeps: the first and last of each run of open sightings with no sold sighting
    between them. For any one sold sighting added later, "is there an open sighting between it and its neighbour"
    has the same answer with these as with all of them."""
    keep, start = [], None
    for i, o in enumerate(opens):
        if start is None: start = o
        nxt = opens[i + 1] if i + 1 < len(opens) else None
        j = bisect.bisect_left(sold, o)
        if nxt is None or (j < len(sold) and sold[j] <= nxt):           # a sold sighting at or after o, by the next open
            keep.append(start)
            if o != start: keep.append(o)
            start = None
    return keep


class Ledger:
    def __init__(self, root, world, salt, pass_id=None, keep=STATE_KEEP):
        if not salt: raise ValueError("a salt is required (deployment secret)")
        self.root, self.world, self.salt = root, world, salt
        self.dir = os.path.join(root, world)
        # this pass's segment name: sorts by time, unique per pass (two passes never share a file)
        self.pass_id = pass_id or "%d-%s" % (time.time(), os.urandom(3).hex())
        self.db = _state_db(self.dir)
        self.keep = keep         # 16 days when posts are re-read (backfill); the pump hook feeds only new posts: 3 days
        self._new = {}           # listing -> this pass's new sightings {"a": listing fields, "s": {(t, src)}, "o": {t}}
        self._extra = []         # (day, record): retractions
        self._closed_c = {}
        self.stats = {"sightings": 0, "opens": 0, "repeats": 0, "new": 0, "revised": 0, "same_sale": 0, "relisted": 0,
                      "after_gap": 0, "late": 0, "skipped": 0}

    # ---- identity
    def key(self, r):
        sk = _norm(r.get("s"))
        return _h(self.salt, "k", self.world, sk, r.get("i"), r.get("p"), r.get("q", 1), r.get("k", ""), r.get("_o", 0),
                  json.dumps(_stats(r.get("x")), sort_keys=True)), sk

    # ---- files
    def _path(self, day, gz=False):
        return os.path.join(self.dir, day[:7], day + ".jsonl.gz") if gz else os.path.join(self.dir, day[:7], day)

    def _closed(self, day):
        if day not in self._closed_c: self._closed_c[day] = os.path.exists(self._path(day, True))
        return self._closed_c[day]

    def _target(self, t, now):
        """the day file a sighting goes to: its own day while that is open; else (late) the first open day from now on"""
        day = _day(t)
        if not self._closed(day): return day, None
        d = max(_day(now), day)
        while self._closed(d): d = _next_day(d)
        return d, day

    # ---- ingest
    def see(self, r, now):
        """one cleaned row from the pump (tools/inbox.py clean_row output). Every sighting, sold or open, is evidence;
        it is recorded once (its observation time t, not its arrival, is what counts). Returns the listing key."""
        t = r.get("t")
        if not isinstance(t, int) or isinstance(t, bool) or t > now + 300 or not r.get("i"):
            self.stats["skipped"] += 1; return None
        k, sk = self.key(r)
        if r.get("so"):
            self.stats["sightings"] += 1
            src = _h(self.salt, "src", r["src"]) if r.get("src") else None
            if not self.db.execute("INSERT OR IGNORE INTO sold VALUES (?,?,?)", (_ki(k), t, _ki(src))).rowcount:
                self.stats["repeats"] += 1; return k              # already written: a re-read is not another sighting
            b = self._new.setdefault(k, {"a": None, "s": set(), "o": set()})
            if b["a"] is None:
                b["a"] = {"w": self.world, "i": r["i"], "p": r.get("p"), "q": r.get("q", 1), "x": _stats(r.get("x")),
                          "u": (r.get("p") or 0) / (r.get("q") or 1), "sk": _h(self.salt, "s", sk) if sk else None}
                if r.get("k"): b["a"]["k"] = r["k"]
            b["s"].add((t, src))
        else:
            # an open sighting matters whenever a sold sighting of the same listing lies on each side of it, whichever
            # arrives first, so every one is kept (finding H: one dropped because no sale was known yet merged two sales)
            self.stats["opens"] += 1
            if not self.db.execute("INSERT OR IGNORE INTO opens VALUES (?,?)", (_ki(k), t)).rowcount:
                self.stats["repeats"] += 1; return k
            self._new.setdefault(k, {"a": None, "s": set(), "o": set()})["o"].add(t)
        return k

    def retract(self, e, why, now):
        self._extra.append((self._target(now, now)[0], {"r": "retract", "e": e, "why": str(why)[:200]}))

    def finish(self, now, freeze=True):
        """end of a pass: write the pass's new sightings, count what they changed, forget old cache rows, freeze old
        days. The day files are written before the cache is committed: a crash in between can only make the next
        pass write a sighting again, which reading ignores."""
        self._tally()
        self._write(now)
        self.db.execute("DELETE FROM sold WHERE t < ?", (now - self.keep,))
        self.db.execute("DELETE FROM opens WHERE t < ?", (now - min(OPEN_KEEP, self.keep),))
        self.db.commit()
        if freeze: self._freeze(now)

    def _tally(self):
        """the pass's counts (log only; read() never uses them): sales that appeared, and sales whose evidence a new
        sighting changed (an earlier sighting moved its start, or a relist split it)"""
        for k, b in self._new.items():
            ki = _ki(k)
            S = self.db.execute("SELECT t, src FROM sold WHERE k = ?", (ki,)).fetchall()
            if not S: continue
            O = [t for (t,) in self.db.execute("SELECT t FROM opens WHERE k = ?", (ki,))]
            news = {(t, _ki(src)) for t, src in b["s"]}
            after = derive(S, O)
            before = {e["first"] for e in derive([x for x in S if x not in news], [t for t in O if t not in b["o"]])}
            for e in after:
                if e["first"] in before:
                    self.stats["same_sale"] += sum(1 for t, _ in news if e["first"] <= t <= e["last"])
                else:
                    self.stats["new"] += 1
                    if e["basis"] == "relist": self.stats["relisted"] += 1
                    if e["basis"] == "gap>24h": self.stats["after_gap"] += 1
            self.stats["revised"] += len(before - {e["first"] for e in after})

    def _write(self, now):
        out = {}
        for k in sorted(self._new):
            b, per = self._new[k], {}
            for kind, items in (("s", b["s"]), ("o", b["o"])):
                for it in items:
                    day, late = self._target(it[0] if kind == "s" else it, now)
                    g = per.setdefault(day, {"s": [], "o": [], "late": set()})
                    g[kind].append(list(it) if kind == "s" else it)
                    if late: g["late"].add(late); self.stats["late"] += 1
            for day, g in per.items():
                rec = {"r": "obs", "id": k}
                if g["s"]: rec.update(b["a"]); rec["s"] = sorted(g["s"], key=lambda x: (x[0], x[1] or ""))
                if g["o"]: rec["o"] = sorted(g["o"])
                if g["late"]: rec["late"] = sorted(g["late"])
                out.setdefault(day, []).append(rec)
        for day, rec in self._extra: out.setdefault(day, []).append(rec)
        for day in sorted(out):
            p = os.path.join(self._path(day), self.pass_id + ".jsonl"); os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "a") as f: f.write("".join(_line(r) for r in out[day]))
        self._new, self._extra = {}, []

    def _freeze(self, now):
        idx_p = os.path.join(self.dir, "index.json")
        idx = {}
        if os.path.exists(idx_p):
            with open(idx_p) as f: idx = json.load(f)
        if idx.get("schema") != SCHEMA: idx = {"schema": SCHEMA, "world": self.world, "days": {}}
        cut = _day(now - CLOSE_AFTER_DAYS * 86400)
        for day in _days(self.dir):
            ddir = self._path(day)
            if not os.path.isdir(ddir): continue           # closed days are files; open days are folders
            segs = sorted(f for f in os.listdir(ddir) if f.endswith(".jsonl"))
            if day < cut:
                paths, gzp = [os.path.join(ddir, f) for f in segs], self._path(day, True)
                if os.path.exists(gzp):
                    # a closed file and segments both: a crash after writing the file (then the file already holds
                    # exactly these segments), or else something wrote to a closed day; never lose those sightings
                    sink = _Sink(); _compact(paths, sink)
                    h = hashlib.sha256()
                    with gzip.open(gzp, "rb") as f:
                        for b in iter(lambda: f.read(1 << 20), b""): h.update(b)
                    if h.hexdigest() != sink.h.hexdigest(): continue   # left as they are: read() reads them after the file
                else:
                    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(gzp))
                    with os.fdopen(fd, "wb") as f:
                        sink = _Sink(f); info = _compact(paths, sink); sink.close()
                        f.flush(); os.fsync(f.fileno())     # on disk before its segments are removed
                    os.replace(tmp, gzp)
                    idx["days"][day] = dict(info, closed=True, records=sink.records, bytes=sink.bytes, gz_bytes=os.path.getsize(gzp),
                                            sha256=sink.h.hexdigest(), segments=None)
                for f in segs: os.remove(os.path.join(ddir, f))
                os.rmdir(ddir)
                self._closed_c.pop(day, None)
            else:
                # an open day: each segment is hashed once (segments never change), so a pass reads only its own
                seg = (idx["days"].get(day) or {}).get("seg") or {}
                for f in segs:                             # (a size change: this pass's own segment, appended twice)
                    if f not in seg or seg[f]["bytes"] != os.path.getsize(os.path.join(ddir, f)):
                        with open(os.path.join(ddir, f), "rb") as fh: b = fh.read()
                        n = _count(b.decode().splitlines())
                        seg[f] = {"records": b.count(b"\n"), "bytes": len(b), "sha256": hashlib.sha256(b).hexdigest(), **n}
                seg = {f: seg[f] for f in segs}
                idx["days"][day] = {"segments": len(segs), "seg": seg,
                                    **{x: sum(s[x] for s in seg.values()) for x in ("records", "bytes", "sold", "opens")}}
        _atomic_write(idx_p, json.dumps(idx, indent=0, sort_keys=True))


def _count(lines):
    n = {"sold": 0, "opens": 0}
    for line in lines:
        rec = json.loads(line)
        n["sold"] += len(rec.get("s", ())); n["opens"] += len(rec.get("o", ()))
    return n


class _Sink:
    """where a closing day's records go: counted, hashed and (with a file) gzipped in 1 MB blocks, never held whole"""
    def __init__(self, f=None):
        self.h, self.bytes, self.records, self.buf, self.n = hashlib.sha256(), 0, 0, [], 0
        self.gz = gzip.GzipFile(filename="", fileobj=f, mode="wb", compresslevel=6, mtime=0) if f else None

    def write(self, line):
        self.buf.append(line); self.n += len(line); self.records += 1
        if self.n > 1 << 20: self.flush()

    def flush(self):
        b = "".join(self.buf).encode(); self.buf, self.n = [], 0
        self.h.update(b); self.bytes += len(b)
        if self.gz: self.gz.write(b)

    def close(self):
        self.flush()
        if self.gz: self.gz.close()


def _compact(paths, sink):
    """a day's segments as frozen, line by line into sink: records with sold sightings as written (their open
    sightings thinned like the rest); the open sightings of records that have only those merged into one record per
    listing; every listing's open sightings reduced to the ends of their runs (see _run_ends); late records and
    retractions as written, last. Open-only lines are read by their fixed shape (this module writes them, keys
    sorted: {"id":<16 hex>,"o":[...],"r":"obs"}); anything else is parsed as JSON."""
    with_o, rest, opens, sold = [], [], {}, {}
    info = {"sold": 0, "opens": 0, "opens_dropped": 0}
    for p in paths:
        with open(p) as f:
            for line in f:
                if line[23:30] == '","o":[' and line.endswith('],"r":"obs"}\n') and line.startswith('{"id":"'):
                    k = int(line[7:23], 16)          # most listings have one open sighting a day: kept as a bare int
                    for x in line[30:-13].split(","):
                        v, cur = int(x), opens.get(k)
                        if cur is None: opens[k] = v
                        elif isinstance(cur, int): opens[k] = cur if cur == v else [cur, v]
                        else: cur.append(v)
                    continue
                rec = json.loads(line)
                if rec.get("r") != "obs" or rec.get("late"):
                    rest.append(line); info["sold"] += len(rec.get("s", ())); info["opens"] += len(rec.get("o", ()))
                    continue
                k = int(rec["id"], 16)
                if rec.get("s"):
                    info["sold"] += len(rec["s"])
                    sold.setdefault(k, set()).update(t for t, _ in rec["s"])
                    if rec.get("o"): with_o.append(rec)
                    else: sink.write(line)
                if rec.get("o"):
                    cur = opens.get(k)
                    opens[k] = (cur if isinstance(cur, list) else [] if cur is None else [cur]) + rec["o"]
    for x in with_o:                         # their open sightings first, then the rest of each listing's
        k = int(x["id"], 16); kk = _kept(opens, sold, k, info)
        o = sorted(t for t in set(x["o"]) if t in kk)
        opens[k] = kk - set(o)
        if o: x["o"] = o
        else: del x["o"]
        sink.write(_line(x))
    for k in sorted(opens):
        o = opens[k]
        if isinstance(o, int):                       # one open sighting that day: nothing to thin
            info["opens"] += 1; sink.write('{"id":"%016x","o":[%d],"r":"obs"}\n' % (k, o)); continue
        kk = _kept(opens, sold, k, info)
        if kk: sink.write('{"id":"%016x","o":[%s],"r":"obs"}\n' % (k, ",".join(map(str, sorted(kk)))))
    for line in rest: sink.write(line)
    sink.flush()
    return info


def _kept(opens, sold, k, info):
    """a listing's open sightings that a closing day keeps (computed once: afterwards opens[k] holds a set)"""
    o = opens[k]
    if isinstance(o, set): return o
    o = [o] if isinstance(o, int) else sorted(set(o))
    kept = set(_run_ends(o, sorted(sold.get(k, ()))))
    info["opens"] += len(kept); info["opens_dropped"] += len(o) - len(kept)
    opens[k] = kept
    return kept


def _days(wdir):
    """every day in a world's store, closed (file) or open (folder of segments), in order"""
    out = set()
    for month in sorted(os.listdir(wdir)) if os.path.isdir(wdir) else []:
        md = os.path.join(wdir, month)
        if not os.path.isdir(md): continue
        for fn in os.listdir(md):
            if fn.endswith(".jsonl.gz") or os.path.isdir(os.path.join(md, fn)): out.add(fn.split(".")[0])
    return sorted(out)


def _day_lines(wdir, day, before=None):
    """a day's records: the closed file, then any open segments (in pass order). before: only passes started by then (a
    segment is named after its pass's start; a closed file holds passes of two days ago at the latest)"""
    md = os.path.join(wdir, day[:7])
    gz = os.path.join(md, day + ".jsonl.gz")
    if os.path.exists(gz):
        with gzip.open(gz, "rt") as f: yield from f
    dd = os.path.join(md, day)
    if os.path.isdir(dd):
        for fn in sorted(os.listdir(dd)):
            if fn.endswith(".jsonl"):
                if before and not (fn.split("-")[0].isdigit() and int(fn.split("-")[0]) <= before): continue
                with open(os.path.join(dd, fn)) as f: yield from f


def _state_db(wdir):
    os.makedirs(wdir, exist_ok=True)
    db = sqlite3.connect(os.path.join(wdir, "state.sqlite"))
    if db.execute("PRAGMA user_version").fetchone()[0] != STATE_VERSION:
        for (n,) in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall():
            db.execute('DROP TABLE IF EXISTS "%s"' % n)          # an older cache: start empty (rebuild_state refills it)
        db.executescript("""
            CREATE TABLE sold(k INTEGER, t INTEGER, src INTEGER, PRIMARY KEY(k, t, src)) WITHOUT ROWID;
            CREATE INDEX sold_t ON sold(t);
            CREATE TABLE opens(k INTEGER, t INTEGER, PRIMARY KEY(k, t)) WITHOUT ROWID;
            CREATE INDEX opens_t ON opens(t);
            PRAGMA user_version = %d;""" % STATE_VERSION)
        db.commit()
    return db


def rebuild_state(root, world, now, keep=STATE_KEEP):
    """remake the cache from the day files alone (lost cache, new runner, suspected corruption). Every sighting the
    cache held is in the day files, so the rebuilt cache knows the same; and since read() derives everything from the
    day files, the ledger's answer is the same with or without the cache."""
    d = os.path.join(root, world)
    p = os.path.join(d, "state.sqlite")
    if os.path.exists(p): os.remove(p)
    db = _state_db(d)
    lo_s, lo_o = now - keep, now - min(OPEN_KEEP, keep)
    first = _day(lo_s)                       # a sighting is in its own day's file or, late, in a later one
    for day in _days(d):
        if day < first: continue
        for line in _day_lines(d, day):
            rec = json.loads(line)
            if rec.get("r") != "obs": continue
            k = _ki(rec["id"])
            db.executemany("INSERT OR IGNORE INTO sold VALUES (?,?,?)", ((k, t, _ki(s)) for t, s in rec.get("s", ()) if t >= lo_s))
            db.executemany("INSERT OR IGNORE INTO opens VALUES (?,?)", ((k, t) for t in rec.get("o", ()) if t >= lo_o))
    db.commit(); db.close()


def read(root, world, since=None, until=None, count="best", from_day=None, before=None):
    """sale events of a world whose first sold sighting is between two times, derived from every sighting in the day
    files (late ones included) with retractions applied, as rows the pricing engine reads:
    {i, p, q, so, t (last sold sighting), fs (first sold sighting), s (seller hash), x, e, n, basis, span_over_24h,
    scanners}. count="min" leaves out the ambiguous events (basis "gap>24h"); "best" keeps them.
    from_day ("YYYY-MM-DD") opens only that day's files and later ones, so a short window stays quick as the store grows;
    a sale first seen before it then looks first seen on it, so ask for a day or two more than the window needs.
    before (unix seconds) leaves out what reached the pump later than that, whatever time the scanner put on it."""
    d = os.path.join(root, world)
    if not os.path.isdir(d): return []
    fields, sold, opens, gone = {}, {}, {}, set()
    for day in _days(d):
        if from_day and day < from_day: continue
        for line in _day_lines(d, day, before):
            rec = json.loads(line)
            r = rec.get("r")
            if r == "obs":
                k = rec["id"]
                if rec.get("s"):
                    if k not in fields: fields[k] = {f: rec.get(f) for f in ("i", "p", "q", "x", "sk")}
                    sold.setdefault(k, set()).update((t, s) for t, s in rec["s"])
                if rec.get("o"): opens.setdefault(k, set()).update(rec["o"])
            elif r == "retract": gone.add(rec["e"])
    out = []
    for k, S in sold.items():
        f = fields[k]
        for ev in derive(S, opens.get(k, ())):
            e = event_id(k, ev["first"])
            if e in gone or count == "min" and ev["basis"] == "gap>24h": continue
            if since and ev["first"] < since or until and ev["first"] > until: continue
            out.append({"i": f["i"], "p": f["p"], "q": f["q"], "so": True, "t": ev["last"], "fs": ev["first"], "s": f["sk"],
                        "x": f["x"], "e": e, "n": ev["n"], "basis": ev["basis"], "span_over_24h": ev["last"] - ev["first"] > CHAIN_GAP,
                        "scanners": len(ev["src"] - {None})})
    return sorted(out, key=lambda r: (r["fs"], r["e"]))


def counts(events):
    """best and min sale counts of read() rows (thread 07's rule: min leaves out basis "gap>24h")"""
    return {"best": len(events), "min": sum(1 for e in events if e.get("basis") != "gap>24h")}
