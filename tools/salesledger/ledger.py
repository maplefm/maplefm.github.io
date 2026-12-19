"""Durable sales ledger (Cycle 6, K23). Offline and inactive: nothing calls it yet.

Why: the working store (archive data/inbox.json) is a 15-day operational copy that tools/inbox.py cuts to size
(trim_day), so most observed sales leave it within hours. Prices need the sales; the operational copy doesn't.
This keeps every observed sale apart from the listings, once, forever, in small files.

Layout (one folder per world; no file is ever rewritten and none grows without bound):
  <root>/<world>/<YYYY-MM>/<YYYY-MM-DD>/<pass>.jsonl  a still-open day: one small segment per pump pass holding only
                                                      that pass's new records; a segment is never edited after its pass
  <root>/<world>/<YYYY-MM>/<YYYY-MM-DD>.jsonl.gz      the day once closed (2 days later): its segments joined in order,
                                                      compressed, never edited again
  <root>/<world>/index.json                           per day: events, bytes, sha256 (integrity, quick range reads)
  <root>/<world>/state.sqlite                         working memory (open chains, recent open sightings): SQLite, so
                                                      a pass reads and writes only the keys it touches. A cache: not
                                                      committed; rebuild_state() remakes it from the day files
Each commit of the store therefore adds only the pass's new records (a few KB), never a re-copy of a growing file.

One line per record:
  {"r":"sale", "e":id, "id":sale-key hash, "w","i","p","q","u","x", "sk":seller hash, "src":source hash,
   "ss":first seen sold, "t":sighting}
  {"r":"close","e":id, "ls":last seen sold, "n":sightings}       written when a chain ends (no sighting for 24 h)
  {"r":"retract","e":id, "why":...}                               a correction: the event is ignored from then on

What is one sale (owner rule of Nov 28 2026 for resent sales, extended):
- The sale key is world, seller, item, price, bundle size, side, slot order in the shop (_o) and the exact stats.
- Sightings of the same key belong to one sale while each comes within 24 h of the previous one (a sold slot stays
  until its owner collects the mesos, and scanners resend it).
- A new sale starts when the key is seen again more than 24 h later, OR when the same key was seen OPEN (relisted)
  after the last sold sighting: two genuine sales by the same seller at the same price with the same stats stay apart.
- Two identical items sold side by side in one shop differ by _o and stay apart.
- Where the evidence can't tell (a chain longer than 24 h end to end), the sale is kept once and marked
  "span_over_24h" so a reader can see the uncertainty.
- Re-reading the same posts (the pump rereads 15 days every pass) adds nothing: event ids are deterministic and
  each day file's ids are checked before writing.

A "sale" is a scanner seeing a sold marker: an observation, not a confirmed transaction. Seller and source are
salted hashes (the salt is a deployment secret, never in the repo); no names, shop titles or rooms are stored.
"""
import datetime, gzip, hashlib, json, os, sqlite3, sys, tempfile, time

SCHEMA = "salesledger/1"
CHAIN_GAP = 86400          # resend window (tools/inbox.py, owner approved Nov 28 2026)
CLOSE_AFTER_DAYS = 2       # a day file is compressed and frozen this long after it ends
STATE_KEEP = 16 * 86400    # remember chains this long: the pump rereads 15 days of posts
OPEN_KEEP = 3 * 86400      # open sightings only matter inside a chain's 24 h window; keep a margin, not 16 days


def _h(salt, *parts):
    return hashlib.sha256(("|".join(map(str, (salt,) + parts))).encode()).hexdigest()[:16]


def _norm(s):
    """the same seller rule as the pricing engine and the site (tools/equipprice/engine.py norm_seller)"""
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "equipprice"))
    from engine import norm_seller
    return norm_seller(s)


def _stats(x):
    return {k: v for k, v in sorted((x or {}).items()) if not k.startswith("_")} if isinstance(x, dict) else None


def _day(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d")


def _atomic_write(path, data, mode="w"):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path))
    with os.fdopen(fd, mode) as f: f.write(data)
    os.replace(tmp, path)


class Ledger:
    def __init__(self, root, world, salt, pass_id=None, keep=STATE_KEEP):
        if not salt: raise ValueError("a salt is required (deployment secret)")
        self.root, self.world, self.salt = root, world, salt
        self.dir = os.path.join(root, world)
        # this pass's segment name: sorts by time, unique per pass (two passes never share a file)
        self.pass_id = pass_id or "%d-%s" % (time.time(), os.urandom(3).hex())
        self.db = _state_db(self.dir)
        self.keep = keep         # 16 days when posts are re-read (backfill); the pump hook feeds only new posts: 3 days
        self._ids = {}          # day -> ids already written (loaded lazily)
        self.stats = {"sightings": 0, "new": 0, "same_sale": 0, "relisted": 0, "after_gap": 0, "skipped": 0, "closed": 0}

    # ---- identity
    def key(self, r):
        sk = _norm(r.get("s"))
        return _h(self.salt, "k", self.world, sk, r.get("i"), r.get("p"), r.get("q", 1), r.get("k", ""), r.get("_o", 0),
                  json.dumps(_stats(r.get("x")), sort_keys=True)), sk

    # ---- files
    def _path(self, day, gz=False):
        return os.path.join(self.dir, day[:7], day + ".jsonl.gz") if gz else os.path.join(self.dir, day[:7], day)

    def _known(self, day, rec):
        """already written? Checked in the working memory (fast), which a day's segments back up: a day not yet in
        the memory (new runner, rebuilt cache) is read from its files once."""
        if day not in self._ids:
            if not self.db.execute("SELECT 1 FROM days WHERE day = ?", (day,)).fetchone():
                for line in _day_lines(self.dir, day):
                    try: x = json.loads(line); self.db.execute("INSERT OR IGNORE INTO ids VALUES (?,?,?)", (day, x.get("r"), x.get("e")))
                    except ValueError: pass
                self.db.execute("INSERT OR IGNORE INTO days VALUES (?)", (day,))
            self._ids[day] = True
        return self.db.execute("SELECT 1 FROM ids WHERE day = ? AND r = ? AND e = ?", (day, rec["r"], rec["e"])).fetchone() is not None

    def _append(self, day, rec):
        if self._known(day, rec): return False
        if os.path.exists(self._path(day, True)):
            raise RuntimeError(f"{day} is closed; a late record goes to the day it is written ({rec['r']} {rec['e']})")
        p = os.path.join(self._path(day), self.pass_id + ".jsonl"); os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "a") as f: f.write(json.dumps(rec, separators=(",", ":"), sort_keys=True) + "\n")
        self.db.execute("INSERT OR IGNORE INTO ids VALUES (?,?,?)", (day, rec["r"], rec["e"]))
        return True

    # ---- ingest
    def see(self, r, now):
        """one cleaned row from the pump (tools/inbox.py clean_row output plus fs/ss). Sold rows become sales;
        open rows are remembered only as 'seen open' times, to tell a relisted copy from a resend."""
        t = r.get("t")
        if not isinstance(t, int) or isinstance(t, bool) or t > now + 300 or not r.get("i"):
            self.stats["skipped"] += 1; return None
        k, sk = self.key(r)
        if not r.get("so"):
            # an open sighting only matters after a sale of the same key (it marks a relist); before any sale it says
            # nothing, so it is not kept (this keeps the working memory to the size of the sales, not the listings)
            ch = self._chain(k)
            if ch and t > ch["last"]: self.db.execute("INSERT OR IGNORE INTO opens(k, t) VALUES (?, ?)", (k, t))
            return None
        self.stats["sightings"] += 1
        ch = self._chain(k)
        if ch and ch["first"] - CHAIN_GAP <= t <= ch["last"] + CHAIN_GAP:
            relist = self.db.execute("SELECT 1 FROM opens WHERE k = ? AND t > ? AND t < ? LIMIT 1", (k, ch["last"], t)).fetchone()
            if not relist:
                if t > ch["last"]: ch["last"] = t
                ts = ch["ts"]
                if t not in ts:                         # a re-read of the same post is not another sighting
                    ts.append(t); ts.sort(); del ts[:-64]; ch["n"] += 1
                self._put(k, ch)
                self.stats["same_sale"] += 1
                return ch["e"]
            self.stats["relisted"] += 1
        elif ch:
            self.stats["after_gap"] += 1
        if ch: self._close(k, ch)
        ss = r.get("ss") if isinstance(r.get("ss"), int) and r.get("ss") <= t + 300 else t
        e = _h(self.salt, "e", k, ss)
        day = _day(ss)
        rec = {"r": "sale", "e": e, "id": k, "w": self.world, "i": r["i"], "p": r.get("p"), "q": r.get("q", 1), "x": _stats(r.get("x")),
               "u": (r.get("p") or 0) / (r.get("q") or 1), "sk": _h(self.salt, "s", sk) if sk else None,
               "src": _h(self.salt, "src", r.get("src")) if r.get("src") else None, "ss": ss, "t": t, "fs": r.get("fs")}
        if r.get("k"): rec["k"] = r["k"]
        try:
            if self._append(day, rec): self.stats["new"] += 1
        except RuntimeError:                       # first seen sold on a day already closed: only a backfill run out of
            self.stats["late"] = self.stats.get("late", 0) + 1     # time order does this; counted, never written
            return None
        self._put(k, {"e": e, "first": t, "last": t, "n": 1, "day": day, "ts": [t], "closed": 0})
        return e

    def _chain(self, k):
        row = self.db.execute("SELECT e, first, last, n, day, ts, closed FROM chains WHERE k = ?", (k,)).fetchone()
        return dict(zip(("e", "first", "last", "n", "day", "ts", "closed"), row[:5] + (json.loads(row[5]), row[6]))) if row else None

    def _put(self, k, ch):
        self.db.execute("INSERT OR REPLACE INTO chains(k, e, first, last, n, day, ts, closed) VALUES (?,?,?,?,?,?,?,?)",
                        (k, ch["e"], ch["first"], ch["last"], ch["n"], ch["day"], json.dumps(ch["ts"]), ch.get("closed", 0)))

    def _close(self, k, ch):
        rec = {"r": "close", "e": ch["e"], "ls": ch["last"], "n": ch["n"]}
        if ch["last"] - ch["first"] > CHAIN_GAP: rec["span_over_24h"] = True
        day = ch["day"]
        if os.path.exists(self._path(day, True)): day = _day(ch["last"])   # the sale's day is frozen: note it later
        try:
            if self._append(day, rec): self.stats["closed"] += 1
        except RuntimeError:
            pass

    def retract(self, e, why, now):
        self._append(_day(now), {"r": "retract", "e": e, "why": str(why)[:200]})

    def finish(self, now, freeze=True):
        """end of a pass: close chains quiet for 24 h, forget what can no longer recur, freeze old days, save state"""
        for (k,) in self.db.execute("SELECT k FROM chains WHERE closed = 0 AND last < ?", (now - CHAIN_GAP,)).fetchall():
            ch = self._chain(k); self._close(k, ch); ch["closed"] = 1; self._put(k, ch)
        self.db.execute("DELETE FROM chains WHERE last < ?", (now - self.keep,))
        self.db.execute("DELETE FROM opens WHERE t < ?", (now - OPEN_KEEP,))
        self.db.commit()                                 # one transaction per pass: a crash before this loses only
        if freeze: self._freeze(now)                     # this pass's state, and the day files' ids make the re-run safe
                                                         # (a backfill from old snapshots freezes once, at its end)

    def _freeze(self, now):
        idx_p = os.path.join(self.dir, "index.json")
        idx = json.load(open(idx_p)) if os.path.exists(idx_p) else {"schema": SCHEMA, "world": self.world, "days": {}}
        cut = _day(now - CLOSE_AFTER_DAYS * 86400)
        for month in sorted(os.listdir(self.dir)) if os.path.isdir(self.dir) else []:
            mdir = os.path.join(self.dir, month)
            if not os.path.isdir(mdir): continue
            for day in sorted(os.listdir(mdir)):
                ddir = os.path.join(mdir, day)
                if not os.path.isdir(ddir): continue           # closed days are files; open days are folders
                segs = sorted(f for f in os.listdir(ddir) if f.endswith(".jsonl"))
                raw = b"".join(open(os.path.join(ddir, f), "rb").read() for f in segs)
                entry = {"events": raw.count(b'"r":"sale"'), "records": raw.count(b"\n"), "bytes": len(raw),
                         "sha256": hashlib.sha256(raw).hexdigest(), "segments": len(segs)}
                if day < cut:
                    gz = gzip.compress(raw, mtime=0)
                    _atomic_write(self._path(day, True), gz, "wb")
                    for f in segs: os.remove(os.path.join(ddir, f))
                    os.rmdir(ddir)
                    entry.update(closed=True, gz_bytes=len(gz), segments=None)
                    self._ids.pop(day, None)
                    self.db.execute("DELETE FROM ids WHERE day = ?", (day,)); self.db.execute("DELETE FROM days WHERE day = ?", (day,))
                    self.db.commit()
                idx["days"][day] = entry
        _atomic_write(idx_p, json.dumps(idx, indent=0, sort_keys=True))


def _days(wdir):
    """every day in a world's store, closed (file) or open (folder of segments), in order"""
    out = set()
    for month in sorted(os.listdir(wdir)) if os.path.isdir(wdir) else []:
        md = os.path.join(wdir, month)
        if not os.path.isdir(md): continue
        for fn in os.listdir(md):
            if fn.endswith(".jsonl.gz") or os.path.isdir(os.path.join(md, fn)): out.add(fn.split(".")[0])
    return sorted(out)


def _day_lines(wdir, day):
    """a day's records: the closed file, then any open segments (in pass order)"""
    md = os.path.join(wdir, day[:7])
    gz = os.path.join(md, day + ".jsonl.gz")
    if os.path.exists(gz):
        with gzip.open(gz, "rt") as f: yield from f
    dd = os.path.join(md, day)
    if os.path.isdir(dd):
        for fn in sorted(os.listdir(dd)):
            if fn.endswith(".jsonl"):
                with open(os.path.join(dd, fn)) as f: yield from f


def _state_db(wdir):
    os.makedirs(wdir, exist_ok=True)
    db = sqlite3.connect(os.path.join(wdir, "state.sqlite"))
    db.executescript("""
        CREATE TABLE IF NOT EXISTS chains(k TEXT PRIMARY KEY, e TEXT, first INT, last INT, n INT, day TEXT, ts TEXT, closed INT);
        CREATE INDEX IF NOT EXISTS chains_last ON chains(closed, last);
        CREATE TABLE IF NOT EXISTS opens(k TEXT, t INT, PRIMARY KEY(k, t)) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS opens_t ON opens(t);
        CREATE TABLE IF NOT EXISTS ids(day TEXT, r TEXT, e TEXT, PRIMARY KEY(day, r, e)) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS days(day TEXT PRIMARY KEY);""")
    return db


def rebuild_state(root, world, now, keep=STATE_KEEP):
    """remake the working memory from the day files alone (lost cache, new runner, suspected corruption). Open
    sightings are not stored in day files, so a relist inside a chain's window can be missed right after a rebuild:
    the sale is then counted once instead of twice (never the other way round)."""
    d = os.path.join(root, world)
    p = os.path.join(d, "state.sqlite")
    if os.path.exists(p): os.remove(p)
    chains, closes = {}, {}
    for day in _days(d):
        if day < _day(now - keep - CHAIN_GAP): continue
        for line in _day_lines(d, day):
            rec = json.loads(line)
            if rec["r"] == "sale" and rec.get("id"):
                old = chains.get(rec["id"])
                if old is None or rec["t"] > old["first"]:
                    chains[rec["id"]] = {"e": rec["e"], "first": rec["t"], "last": rec["t"], "n": 1, "day": _day(rec["ss"]), "ts": [rec["t"]], "closed": 0}
            elif rec["r"] == "close": closes[rec["e"]] = rec
    db = _state_db(d)
    for k, ch in chains.items():
        c = closes.get(ch["e"])
        if c:
            ch["last"] = max(ch["last"], c.get("ls", ch["last"])); ch["n"] = c.get("n", 1); ch["ts"] = [ch["first"], ch["last"]]
            if ch["last"] + CHAIN_GAP < now: ch["closed"] = 1
        if ch["last"] + keep >= now:
            db.execute("INSERT INTO chains VALUES (?,?,?,?,?,?,?,?)", (k, ch["e"], ch["first"], ch["last"], ch["n"], ch["day"], json.dumps(ch["ts"]), ch["closed"]))
    db.commit(); db.close()


def read(root, world, since=None, until=None):
    """sale events of a world between two times (first seen sold), with close and retract records applied, as rows
    the pricing engine reads: {i, p, q, so, t, fs, s (seller hash), x}"""
    d = os.path.join(root, world)
    if not os.path.isdir(d): return []
    lo = _day(since) if since else "0000"; hi = _day(until) if until else "9999"
    sales, closes, gone = {}, {}, set()
    for day in _days(d):
        for line in _day_lines(d, day):
            rec = json.loads(line)
            if rec["r"] == "sale" and lo <= day <= hi: sales[rec["e"]] = rec
            elif rec["r"] == "close": closes[rec["e"]] = rec
            elif rec["r"] == "retract": gone.add(rec["e"])
    # chains still open (seen sold in the last 24 h) have no close record yet: their latest sighting is in the state
    sp = os.path.join(d, "state.sqlite")
    if os.path.exists(sp):
        db = sqlite3.connect(sp)
        for e, first, last, n in db.execute("SELECT e, first, last, n FROM chains"):
            if e not in closes or n > closes[e].get("n", 0):
                closes[e] = {"ls": last, "n": n, "span_over_24h": last - first > CHAIN_GAP}
        db.close()
    out = []
    for e, s in sales.items():
        if e in gone: continue
        if since and s["ss"] < since or until and s["ss"] > until: continue
        c = closes.get(e, {})
        out.append({"i": s["i"], "p": s["p"], "q": s["q"], "so": True, "t": c.get("ls", s["t"]), "fs": s.get("fs") or s["ss"],
                    "s": s["sk"], "x": s["x"], "e": e, "n": c.get("n", 1), "span_over_24h": bool(c.get("span_over_24h"))})
    return sorted(out, key=lambda r: (r["fs"], r["e"]))
