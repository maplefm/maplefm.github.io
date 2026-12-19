"""Durable sales ledger (Cycle 6, K23). Offline and inactive: nothing calls it yet.

Why: the working store (archive data/inbox.json) is a 15-day operational copy that tools/inbox.py cuts to size
(trim_day), so most observed sales leave it within hours. Prices need the sales; the operational copy doesn't.
This keeps every observed sale apart from the listings, once, forever, in small files.

Layout (one folder per world; nothing ever grows without bound):
  <root>/<world>/<YYYY-MM>/<YYYY-MM-DD>.jsonl      the day's sale events, by the day each sale was first seen sold;
                                                   only new lines are ever added
  <root>/<world>/<YYYY-MM>/<YYYY-MM-DD>.jsonl.gz   the same day once closed (2 days later): compressed, never edited
  <root>/<world>/index.json                        per day: events, bytes, sha256 (integrity, quick range reads)
  <root>/<world>/state.json                        open sale chains and recent open sightings (rebuildable)

One line per record:
  {"r":"sale", "e":id, "w","i","p","q","u","x", "sk":seller hash, "src":source hash, "ss":first seen sold, "t":sighting}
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
import datetime, gzip, hashlib, json, os, tempfile

SCHEMA = "salesledger/1"
CHAIN_GAP = 86400          # resend window (tools/inbox.py, owner approved Nov 28 2026)
CLOSE_AFTER_DAYS = 2       # a day file is compressed and frozen this long after it ends
STATE_KEEP = 16 * 86400    # remember chains this long: the pump rereads 15 days of posts


def _h(salt, *parts):
    return hashlib.sha256(("|".join(map(str, (salt,) + parts))).encode()).hexdigest()[:16]


def _norm(s):
    return " ".join(s.split()).casefold() if isinstance(s, str) and s.strip() else None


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
    def __init__(self, root, world, salt):
        if not salt: raise ValueError("a salt is required (deployment secret)")
        self.root, self.world, self.salt = root, world, salt
        self.dir = os.path.join(root, world)
        sp = os.path.join(self.dir, "state.json")
        self.state = json.load(open(sp)) if os.path.exists(sp) else {"schema": SCHEMA, "chains": {}, "opens": {}}
        self._ids = {}          # day -> ids already written (loaded lazily)
        self.stats = {"sightings": 0, "new": 0, "same_sale": 0, "relisted": 0, "after_gap": 0, "skipped": 0, "closed": 0}

    # ---- identity
    def key(self, r):
        sk = _norm(r.get("s"))
        return _h(self.salt, "k", self.world, sk, r.get("i"), r.get("p"), r.get("q", 1), r.get("k", ""), r.get("_o", 0),
                  json.dumps(_stats(r.get("x")), sort_keys=True)), sk

    # ---- files
    def _path(self, day, gz=False):
        return os.path.join(self.dir, day[:7], day + ".jsonl" + (".gz" if gz else ""))

    def _load_ids(self, day):
        if day not in self._ids:
            ids = set()
            for gz in (False, True):
                p = self._path(day, gz)
                if os.path.exists(p):
                    with (gzip.open(p, "rt") if gz else open(p)) as f:
                        for line in f:
                            try: ids.add((json.loads(line).get("r"), json.loads(line).get("e")))
                            except ValueError: pass
            self._ids[day] = ids
        return self._ids[day]

    def _append(self, day, rec):
        ids = self._load_ids(day)
        if (rec["r"], rec["e"]) in ids: return False
        if os.path.exists(self._path(day, True)):
            raise RuntimeError(f"{day} is closed; a late record goes to the day it is written ({rec['r']} {rec['e']})")
        p = self._path(day); os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "a") as f: f.write(json.dumps(rec, separators=(",", ":"), sort_keys=True) + "\n")
        ids.add((rec["r"], rec["e"]))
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
            o = self.state["opens"].setdefault(k, [])
            if t not in o: o.append(t); o.sort(); del o[:-8]
            return None
        self.stats["sightings"] += 1
        ch = self.state["chains"].get(k)
        if ch and ch["first"] - CHAIN_GAP <= t <= ch["last"] + CHAIN_GAP:
            relist = any(ch["last"] < o < t for o in self.state["opens"].get(k, []))
            if not relist:
                if t > ch["last"]: ch["last"] = t
                ts = ch.setdefault("ts", [ch["first"]])
                if t not in ts:                         # a re-read of the same post is not another sighting
                    ts.append(t); ts.sort(); del ts[:-64]; ch["n"] += 1
                self.stats["same_sale"] += 1
                return ch["e"]
            self.stats["relisted"] += 1
        elif ch:
            self.stats["after_gap"] += 1
        if ch: self._close(k, ch)
        ss = r.get("ss") if isinstance(r.get("ss"), int) and r.get("ss") <= t + 300 else t
        e = _h(self.salt, "e", k, ss)
        day = _day(ss)
        rec = {"r": "sale", "e": e, "w": self.world, "i": r["i"], "p": r.get("p"), "q": r.get("q", 1), "x": _stats(r.get("x")),
               "u": (r.get("p") or 0) / (r.get("q") or 1), "sk": _h(self.salt, "s", sk) if sk else None,
               "src": _h(self.salt, "src", r.get("src")) if r.get("src") else None, "ss": ss, "t": t, "fs": r.get("fs")}
        if r.get("k"): rec["k"] = r["k"]
        if self._append(day, rec): self.stats["new"] += 1
        self.state["chains"][k] = {"e": e, "first": t, "last": t, "n": 1, "day": day, "ts": [t]}
        return e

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

    def finish(self, now):
        """end of a pass: close chains quiet for 24 h, forget what can no longer recur, freeze old days, save state"""
        for k, ch in list(self.state["chains"].items()):
            if ch["last"] + CHAIN_GAP < now and not ch.get("closed"):
                self._close(k, ch); ch["closed"] = 1
            if ch["last"] + STATE_KEEP < now: del self.state["chains"][k]
        for k in [k for k, o in self.state["opens"].items() if not o or o[-1] + STATE_KEEP < now]: del self.state["opens"][k]
        self._freeze(now)
        _atomic_write(os.path.join(self.dir, "state.json"), json.dumps(self.state, separators=(",", ":"), sort_keys=True))

    def _freeze(self, now):
        idx_p = os.path.join(self.dir, "index.json")
        idx = json.load(open(idx_p)) if os.path.exists(idx_p) else {"schema": SCHEMA, "world": self.world, "days": {}}
        cut = _day(now - CLOSE_AFTER_DAYS * 86400)
        for month in sorted(os.listdir(self.dir)) if os.path.isdir(self.dir) else []:
            mdir = os.path.join(self.dir, month)
            if not os.path.isdir(mdir): continue
            for fn in sorted(os.listdir(mdir)):
                if not fn.endswith(".jsonl"): continue
                day = fn[:-6]; p = os.path.join(mdir, fn)
                raw = open(p, "rb").read()
                entry = {"events": raw.count(b'"r":"sale"'), "records": raw.count(b"\n"), "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
                if day < cut:
                    gz = gzip.compress(raw, mtime=0)
                    _atomic_write(p + ".gz", gz, "wb"); os.remove(p)
                    entry.update(closed=True, gz_bytes=len(gz))
                idx["days"][day] = entry
        _atomic_write(idx_p, json.dumps(idx, indent=0, sort_keys=True))


def read(root, world, since=None, until=None):
    """sale events of a world between two times (first seen sold), with close and retract records applied, as rows
    the pricing engine reads: {i, p, q, so, t, fs, s (seller hash), x}"""
    d = os.path.join(root, world)
    if not os.path.isdir(d): return []
    lo = _day(since) if since else "0000"; hi = _day(until) if until else "9999"
    sales, closes, gone = {}, {}, set()
    for month in sorted(os.listdir(d)):
        md = os.path.join(d, month)
        if not os.path.isdir(md): continue
        for fn in sorted(os.listdir(md)):
            day = fn.split(".")[0]
            if not (fn.endswith(".jsonl") or fn.endswith(".jsonl.gz")): continue
            with (gzip.open(os.path.join(md, fn), "rt") if fn.endswith(".gz") else open(os.path.join(md, fn))) as f:
                for line in f:
                    rec = json.loads(line)
                    if rec["r"] == "sale" and lo <= day <= hi: sales[rec["e"]] = rec
                    elif rec["r"] == "close": closes[rec["e"]] = rec
                    elif rec["r"] == "retract": gone.add(rec["e"])
    # chains still open (seen sold in the last 24 h) have no close record yet: their latest sighting is in state.json
    sp = os.path.join(d, "state.json")
    if os.path.exists(sp):
        for ch in json.load(open(sp)).get("chains", {}).values():
            if ch["e"] not in closes or ch["n"] > closes[ch["e"]].get("n", 0):
                closes[ch["e"]] = {"ls": ch["last"], "n": ch["n"], "span_over_24h": ch["last"] - ch["first"] > CHAIN_GAP}
    out = []
    for e, s in sales.items():
        if e in gone: continue
        if since and s["ss"] < since or until and s["ss"] > until: continue
        c = closes.get(e, {})
        out.append({"i": s["i"], "p": s["p"], "q": s["q"], "so": True, "t": c.get("ls", s["t"]), "fs": s.get("fs") or s["ss"],
                    "s": s["sk"], "x": s["x"], "e": e, "n": c.get("n", 1), "span_over_24h": bool(c.get("span_over_24h"))})
    return sorted(out, key=lambda r: (r["fs"], r["e"]))
