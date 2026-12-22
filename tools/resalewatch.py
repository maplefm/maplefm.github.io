"""Resale prediction accuracy monitor (Development Cycle 8, owner section 7; measures and thresholds by thread 07).

Every resale price the site shows ("sell fast", Mega Deals profit) is a prediction: "you can resell this at R". This
job writes those predictions down BEFORE anyone can know how they turn out, then scores them against the sales that
happened afterwards, and reports and flags only. It never changes a published price, a method or this file's config.

  python3 tools/resalewatch.py seal ARCHIVE_DIR [--local DIR]     record tonight's predictions, every method, both worlds
  python3 tools/resalewatch.py score ARCHIVE_DIR [--local DIR]    score sealed predictions whose window has closed
  python3 tools/resalewatch.py report [--local DIR]               accuracy, coverage, drift and overestimate flags
  python3 tools/resalewatch.py check [--local DIR]                read every stored file back, verify names and chain
  python3 tools/resalewatch.py run ARCHIVE_DIR [--local DIR]      seal, score, report (the nightly job)

ARCHIVE_DIR is a checkout of the private archive (live) with data/summary-public.json, data/summary-zenith-public.json
and data/ledger/. Without --local the files go to Cloudflare R2 through the scan vault's store (tools/scanvault.py,
the existing INBOX_KEY / INBOX_PULL_KEY secrets, no new credential), encrypted (AES-256-GCM, key = HMAC-SHA256(INBOX_KEY,
"clubfm-resale-v1")):

  archive/resale/pred/<World>/<stamp>-<sha10>.json.gz.enc    one sealed prediction file per world per UTC day (a second
                                                             run that day seals nothing)
  archive/resale/score/<World>/<stamp>-<sha10>.json.gz.enc   its scores, written once, when its window has closed
  archive/resale/report/<YYYY-MM-DD>.json.gz.enc             the night's report (counts and rates only)

Sealing. A prediction file holds, for every row of the published summary (the public one, what visitors see), the
published typical and what each method in tools/resalewatch.json predicts, plus a full copy of that config, the archive
commit it was read from and the game version. Its name carries the first 10 hex of the SHA-256 of its content, and the
content carries the SHA-256 and name of the previous file for that world (a hash chain). Changing, removing or
back-dating a sealed file after the fact breaks the name or the chain, and check/report say so. A file is never
written over: an existing name is refused. Changing the config changes only predictions sealed after it.

Scoring. Outcomes are the sales ledger's sale events (tools/salesledger, count "best": scanner-observed sold markers,
not confirmed trades, every seller) whose first sold sighting is after the seal time and within 24 or 72 hours, per
unit as the published typical is (price / quantity, Stars per stack as the board does). A file is scored only when the
ledger has processed every pass up to the window's end plus a grace period AND every UTC day of the window is in that
world's ledger (indexed with sold sightings, files on disk); until then it is pending. If the ledger is
still behind max_wait_days after the window closed, the file is scored as "missing" with the reason, counted and
flagged, never silently dropped and never counted as unsold.

Measures (thread 07, 09-RESALE-ASSUMPTION.md), per item-day and method with a resale price R:
  hit24, hit72   a sale at or above R within 24 / 72 hours (no sale = 0)
  share24        of the 24-hour sales, the share at or above R
  ratio24/72     median sale / R. Under 1: the resale price was too high (profit overestimated); over 1: too low.
  err24          R - median 24-hour sale, in mesos per unit (positive = overestimated profit by that much)
Report: per world (never mixed) and method, last 7 days, the 28 before, and per slice (category, price band, salesN
band, equipment, price basis, game version), plus each candidate paired with production on the same item-days.

Flags (report only; the job step fails only when a NEW flag opens, so one incident is one alert; open flags stay listed
with first and last seen dates):
  drift          a method's 72-hour hit rate over the last 7 sealed days is margin under its baseline (needs N item-days).
                 Population (thread 07's): every deal-eligible item-day, published basis 24h or 3d; no later sale = a miss
  decline        the same, against the method's own 28 days before
  overestimate   a slice's median sale / R under 0.95 on 3 of the last 7 days (each day with 100+ item-days)
  unscored       a sealed file whose outcomes could not be read in time
  not-sealed     a day since the first seal with no sealed file for a world
  chain          a sealed file whose name or chain link does not match its content
Exit codes: 0 ok (pending is ok), 1 a new flag, 2 something could not be done (store or inputs unreadable).
"""
import argparse, datetime, gzip, hashlib, importlib.util, json, os, re, statistics, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
CONFIG = os.path.join(HERE, "resalewatch.json")
PRE = "archive/resale/"
WORLDS = (("Windia", "data/summary-public.json"), ("Zenith", "data/summary-zenith-public.json"))
NAME = re.compile(r"^(?:.*/)?(\d{4}-\d{2}-\d{2}T\d{6}Z)-([0-9a-f]{10})\.json\.gz\.enc$")
SCHEMA_PRED, SCHEMA_SCORE, SCHEMA_REPORT = "resale-pred/1", "resale-score/1", "resale-report/1"


# ---------------------------------------------------------------- store
class LocalStore:
    """a folder standing in for R2 (tests and offline trials). Same calls as the real store: get, put, ls."""
    def __init__(self, root): self.root = root
    def _p(self, key): return os.path.join(self.root, key)
    def get(self, key):
        p = self._p(key)
        if not os.path.exists(p): return None
        with open(p, "rb") as f: return f.read()
    def put(self, key, body):
        p = self._p(key)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f: f.write(body)
    def ls(self, prefix):
        out = {}
        for d, _, fs in os.walk(self.root):
            for fn in fs:
                k = os.path.relpath(os.path.join(d, fn), self.root).replace(os.sep, "/")
                if k.startswith(prefix):
                    with open(os.path.join(d, fn), "rb") as f: b = f.read()
                    out[k] = {"sha1": hashlib.sha1(b).hexdigest(), "size": len(b)}
        return out


def _vault_module():
    """tools/scanvault.py loaded a second time with this job's own magic and key label (as tools/streamvault.py does),
    for its R2 calls and its AES-GCM sealing. Nothing in the inbox or streams copies is touched."""
    spec = importlib.util.spec_from_file_location("_resalestore", os.path.join(HERE, "scanvault.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    m.MAGIC, m.KEY_LABEL = b"CFMR1", b"clubfm-resale-v1"
    return m


class Store:
    """encrypted, write-once files under archive/resale/. aad = the file's own name, so a file moved to another name
    does not open."""
    def __init__(self, local=None):
        self.v = _vault_module()
        if local: b = LocalStore(local); self._get, self._put, self._ls = b.get, b.put, b.ls
        else: self._get, self._put, self._ls = self.v.get_file, self.v.put_file, self.v.list_files

    def ls(self, prefix): return self._ls(PRE + prefix)

    def read(self, key):
        blob = self._get(key)
        if blob is None: return None
        return json.loads(gzip.decompress(self.v.unseal(key, blob)))

    def write_once(self, key, doc, listing=None):
        listing = self._ls(key) if listing is None else listing
        if key in listing: raise FileExistsError(key)
        self._put(key, self.v.seal(key, gzip.compress(_canon(doc), mtime=0)))


def _canon(doc): return json.dumps(doc, sort_keys=True, separators=(",", ":")).encode()
def _sha(doc): return hashlib.sha256(_canon(doc)).hexdigest()
def _stamp(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H%M%SZ")
def _from_stamp(s): return int(datetime.datetime.strptime(s, "%Y-%m-%dT%H%M%SZ").replace(tzinfo=datetime.timezone.utc).timestamp())
def _day(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d")


def load_config(path=CONFIG):
    with open(path) as f: return json.load(f)


# ---------------------------------------------------------------- predictions
def predict(row, m):
    """(R, None) or (None, why). R is per unit, as the published typical is."""
    typ = row.get("typ")
    if row.get("kind") != "sale": return None, "ask-priced"
    if not isinstance(typ, (int, float)) or typ != typ or typ <= 0: return None, "no typical"
    keep = m["keep"]
    if "liquid" in m:
        L = m["liquid"]
        liquid = (L.get("equip", True) or not row.get("equip")) and (row.get("salesN") or 0) >= L["salesN_min"] and typ < L["typ_max"]
        keep = m["keep"] if liquid else m["keep_other"]
    return round(typ * keep, 2), None


def game_version(at):
    try:
        with open(os.path.join(HERE, "gamepatch.json")) as f: ps = json.load(f)["patches"]
    except (OSError, ValueError, KeyError): return None
    day, v = _day(at), None
    for p in sorted(ps, key=lambda p: p.get("date") or ""):
        if (p.get("date") or "9") <= day: v = p.get("version")
    return v


def seal(store, world, summary, at, source, cfg, listing=None):
    """write one sealed prediction file for a world; returns its key, or None when the world is already sealed that UTC day"""
    if summary.get("world") not in (None, world): raise ValueError("summary is for %s, not %s" % (summary.get("world"), world))
    listing = store.ls("pred/%s/" % world) if listing is None else listing
    prev = sorted(listing, key=lambda k: NAME.match(k).group(1) if NAME.match(k) else "")
    prev_key = prev[-1] if prev else None
    if prev_key and NAME.match(prev_key).group(1)[:10] == _day(at): return None     # once per world per UTC day: a second run that night (a manual dispatch, a re-run) seals nothing, so no item-day counts twice
    if prev_key and NAME.match(prev_key).group(1) >= _stamp(at): raise ValueError("a sealed file at or after this time exists: " + prev_key)
    prev_doc = store.read(prev_key) if prev_key else None
    rows = []
    for r in summary.get("rows") or []:
        if not r.get("item"): continue
        pred, why = {}, {}
        for m in cfg["methods"]:
            R, w = predict(r, m)
            if R is None: why[m["id"]] = w
            else: pred[m["id"]] = R
        rows.append({"i": r["item"], "c": r.get("cat"), "k": r.get("kind"), "b": r.get("basis"), "eq": bool(r.get("equip")),
                     "typ": r.get("typ"), "sn": r.get("salesN"), "rk": r.get("rk"), "p": pred, "why": why})
    sat = summary.get("at")
    sat = sat / 1000 if isinstance(sat, (int, float)) and sat > 1e11 else sat
    doc = {"schema": SCHEMA_PRED, "world": world, "at": int(at), "gv": game_version(at), "config": cfg,
           "source": dict(source, summary_at=sat, age_h=round((at - sat) / 3600, 2) if sat else None),
           "prev": {"key": prev_key, "sha256": _sha(prev_doc)} if prev_doc is not None else None, "rows": rows}
    key = "%spred/%s/%s-%s.json.gz.enc" % (PRE, world, _stamp(at), _sha(doc)[:10])
    store.write_once(key, doc)
    return key


# ---------------------------------------------------------------- scoring
def unit(sale, cat):
    q = sale.get("q")
    if cat == "Stars": return float(sale["p"]), False
    if not q: return float(sale["p"]), True          # quantity not read: counted, priced as one
    return sale["p"] / q, False


def score_rows(doc, events):
    """per item-day results for one sealed file. events = ledger sale rows of that world (any range)."""
    at, H = doc["at"], doc["config"]["horizons_h"]
    end = at + max(H) * 3600
    by = {}
    for e in events:
        if at < e["fs"] <= end: by.setdefault(e["i"], []).append(e)
    out, q_unread = [], 0
    for r in doc["rows"]:
        if not r["p"]: continue
        sales = sorted(by.get(r["i"], ()), key=lambda e: (e["fs"], e.get("e", "")))
        us = []
        for e in sales:
            u, unread = unit(e, r["c"])
            q_unread += unread
            us.append((e["fs"], u, e.get("x")))
        win = {h: [u for t, u, _ in us if t <= at + h * 3600] for h in H}
        res = {"i": r["i"], "n": {str(h): len(win[h]) for h in H}, "m": {}}
        for mid, R in r["p"].items():
            o = {}
            for h in H:
                w = win[h]
                o["hit%d" % h] = int(any(u >= R for u in w))
                o["ratio%d" % h] = round(statistics.median(w) / R, 4) if w else None
            w = win[H[0]]
            o["share%d" % H[0]] = round(sum(u >= R for u in w) / len(w), 4) if w else None
            o["err%d" % H[0]] = round(R - statistics.median(w), 2) if w else None
            res["m"][mid] = o
        if r["eq"] and r.get("rk"):
            st = {}
            for t, u, x in us:
                if t > at + H[0] * 3600: continue
                v = (x or {}).get(r["rk"]) if isinstance(x, dict) else None
                st.setdefault("?" if v is None else str(v), []).append(u)
            res["stat"] = {k: [len(v), statistics.median(v)] for k, v in st.items()}
        out.append(res)
    return out, q_unread


def ledger_through(ledger_root, world):
    """the time the ledger has processed every pass up to, for a world (checkpoint.json), or None"""
    try:
        with open(os.path.join(ledger_root, "checkpoint.json")) as f: cp = json.load(f)
        if os.path.exists(os.path.join(ledger_root, "OFF")): return None
        return int(str((cp.get("state") or {}).get(world) or cp.get("t") or "").split("-")[0])
    except (OSError, ValueError): return None


def ledger_days(ledger_root, world, lo, hi):
    """None when every UTC day touching (lo, hi] is in the world's ledger: listed in its index with sold sightings AND its
    file (closed day) or segments (open day) on disk. Else why not. The checkpoint alone is not enough: a checkpoint
    past the window with a world's days absent or empty would read as "nothing sold" (thread 02 review, Dec 22)."""
    try:
        with open(os.path.join(ledger_root, world, "index.json")) as f: days = json.load(f).get("days") or {}
    except (OSError, ValueError): return "no ledger index for " + world
    d, last = datetime.date.fromisoformat(_day(lo)), datetime.date.fromisoformat(_day(hi))
    while d <= last:
        day = d.isoformat(); e = days.get(day) or {}
        if not (e.get("sold") or 0) > 0: return "ledger has no sold sightings for %s %s" % (world, day)
        md = os.path.join(ledger_root, world, day[:7])
        seg = os.path.join(md, day)
        if not (os.path.exists(os.path.join(md, day + ".jsonl.gz")) or (os.path.isdir(seg) and any(fn.endswith(".jsonl") for fn in os.listdir(seg)))):
            return "ledger files missing for %s %s" % (world, day)
        d += datetime.timedelta(days=1)
    return None


def score(store, ledger_root, now, read_events=None):
    """score every sealed file whose window has closed. Returns {"scored", "pending", "missing", "errors"}."""
    if read_events is None:
        from salesledger import ledger
        read_events = lambda world, since, until: ledger.read(ledger_root, world, since=since, until=until, count="best")
    st = {"scored": 0, "pending": 0, "missing": 0, "q_unread": 0}
    for world, _ in WORLDS:
        preds = store.ls("pred/%s/" % world)
        scores = store.ls("score/%s/" % world)
        done = {NAME.match(k).group(1, 2) for k in scores if NAME.match(k)}
        thru = ledger_through(ledger_root, world)
        cache = None
        for key in sorted(preds):
            m = NAME.match(key)
            if not m or m.group(1, 2) in done: continue
            doc = store.read(key)
            cfg = doc["config"]
            end = doc["at"] + max(cfg["horizons_h"]) * 3600
            if now < end + cfg["grace_h"] * 3600: st["pending"] += 1; continue
            skey = "%sscore/%s/%s-%s.json.gz.enc" % (PRE, world, m.group(1), m.group(2))
            gap = "ledger off" if thru is None else "ledger processed only up to %s" % _stamp(thru) if thru < end + cfg["grace_h"] * 3600 \
                else ledger_days(ledger_root, world, doc["at"], end)
            if gap:
                if now < end + cfg["max_wait_days"] * 86400: st["pending"] += 1; continue
                store.write_once(skey, {"schema": SCHEMA_SCORE, "pred": key, "pred_sha256": _sha(doc), "world": world, "status": "missing",
                                        "why": gap, "at": int(now), "rows": None}, scores)
                st["missing"] += 1; continue
            if cache is None or cache[0] > doc["at"] or cache[1] < end:
                lo = doc["at"]; hi = max(end, int(now))
                cache = (lo, hi, read_events(world, lo, hi))
            rows, qu = score_rows(doc, cache[2])
            store.write_once(skey, {"schema": SCHEMA_SCORE, "pred": key, "pred_sha256": _sha(doc), "world": world, "status": "scored",
                                    "at": int(now), "outcomes_through": thru, "q_unread": qu, "rows": rows}, scores)
            st["scored"] += 1; st["q_unread"] += qu
    return st


# ---------------------------------------------------------------- report
def _band(v, edges, fmt):
    if v is None: return "unknown"
    for i, e in enumerate(edges):
        if v < e: return fmt(None if i == 0 else edges[i - 1], e)
    return fmt(edges[-1], None)


def _money(v):
    return "%dM" % (v // 1000000) if v >= 1000000 else "%dK" % (v // 1000) if v >= 1000 else str(v)


def _pband(v, edges):
    return _band(v, edges, lambda a, b: ("<" + _money(b)) if a is None else (_money(a) + "+") if b is None else _money(a) + "-" + _money(b))


def _nband(v, edges):
    return _band(v, edges, lambda a, b: ("<%d" % b) if a is None else ("%d+" % a) if b is None else "%d-%d" % (a, b - 1))


def _summ(xs, H):
    """rates over item-day results of one method"""
    h0, h1 = H[0], H[-1]
    sold = [x for x in xs if x["ratio%d" % h1] is not None]
    r0 = [x["ratio%d" % h0] for x in xs if x["ratio%d" % h0] is not None]
    o = {"item_days": len(xs), "with_sale_%dh" % h1: len(sold),
         "hit_%dh_of_all" % h0: _rate(sum(x["hit%d" % h0] for x in xs), len(xs)),
         "hit_%dh_of_all" % h1: _rate(sum(x["hit%d" % h1] for x in xs), len(xs)),
         "hit_%dh_of_sold" % h1: _rate(sum(x["hit%d" % h1] for x in sold), len(sold)),
         "median_ratio_%dh" % h0: round(statistics.median(r0), 4) if r0 else None,
         "overestimated_%dh" % h0: _rate(sum(r < 1 for r in r0), len(r0)),
         "underestimated_%dh" % h0: _rate(sum(r > 1 for r in r0), len(r0)),
         "within_10pct_%dh" % h0: _rate(sum(abs(r - 1) <= 0.10 for r in r0), len(r0)),
         "within_25pct_%dh" % h0: _rate(sum(abs(r - 1) <= 0.25 for r in r0), len(r0))}
    return o


def _rate(a, n): return round(a / n, 4) if n else None


def build_report(store, now, cfg, prev=None):
    """the night's report from the last window+baseline days of sealed files and scores. Returns (report, new_flags)."""
    D = cfg["drift"]; O = cfg["overestimate"]; B = cfg["bands"]
    span = (D["window_days"] + D["baseline_days"]) * 86400
    today = _day(now)
    rep = {"schema": SCHEMA_REPORT, "day": today, "at": int(now), "config_version": cfg["version"], "worlds": {}, "flags": []}
    flags = []
    for world, _ in WORLDS:
        preds, scores = store.ls("pred/%s/" % world), store.ls("score/%s/" % world)
        W = {"sealed_files": len(preds), "scored_files": 0, "missing_files": 0, "pending_files": 0, "q_unread": 0,
             "methods": {}, "paired_with_production": {}, "slices": {}, "game_versions": {}, "equipment_stat": {}}
        # chain and names (every sealed file name; content read for the recent ones)
        keys = sorted(k for k in preds if NAME.match(k))
        recent = [k for k in keys if _from_stamp(NAME.match(k).group(1)) >= now - span]
        docs = {}
        for i, k in enumerate(keys):
            if k not in recent and (i + 1 >= len(keys) or keys[i + 1] not in recent): continue
            d = store.read(k)
            docs[k] = d
            if _sha(d)[:10] != NAME.match(k).group(2): flags.append(("chain", world, "content does not match the name of " + k))
        for i, k in enumerate(keys):
            if k not in docs or i == 0: continue
            want = docs.get(keys[i - 1])
            got = docs[k].get("prev") or {}
            if want is not None and (got.get("key") != keys[i - 1] or got.get("sha256") != _sha(want)):
                flags.append(("chain", world, "the chain link of %s does not match the file before it" % k))
        # sealed every day since the first seal
        if keys:
            first = _day(_from_stamp(NAME.match(keys[0]).group(1)))
            have = {_day(_from_stamp(NAME.match(k).group(1))) for k in keys}
            d0 = max(datetime.date.fromisoformat(first), datetime.date.fromisoformat(today) - datetime.timedelta(days=D["window_days"]))
            for j in range((datetime.date.fromisoformat(today) - d0).days):
                day = (d0 + datetime.timedelta(days=j)).isoformat()
                if day not in have: flags.append(("not-sealed", world, day))
        # scores
        per = {}          # method -> list of (seal day, slice keys, result)
        paired = {}
        daily_slice = {}  # (method, slice) -> day -> ratios
        for sk in sorted(scores):
            m = NAME.match(sk)
            if not m or _from_stamp(m.group(1)) < now - span: continue
            s = store.read(sk)
            pk = s["pred"]
            if s["status"] == "missing":
                W["missing_files"] += 1
                flags.append(("unscored", world, "%s: %s" % (m.group(1), s.get("why")))); continue
            W["scored_files"] += 1; W["q_unread"] += s.get("q_unread") or 0
            d = docs.get(pk) or store.read(pk)
            if d is None or _sha(d) != s["pred_sha256"]:
                flags.append(("chain", world, "the sealed file scored as %s is missing or changed" % m.group(1))); continue
            H = d["config"]["horizons_h"]
            day = _day(d["at"])
            last = day          # which days count as "last" is settled once every score is read
            rows = {r["i"]: r for r in d["rows"]}
            W["game_versions"].setdefault(str(d.get("gv")), 0)
            W["game_versions"][str(d.get("gv"))] += 1
            for res in s["rows"]:
                r = rows.get(res["i"])
                if r is None: continue
                sl = {"category": r["c"] or "unknown", "price": _pband(r["typ"], B["price"]), "salesN": _nband(r["sn"], B["salesN"]),
                      "equipment": "equipment" if r["eq"] else "other", "basis": r["b"] or "unknown", "game version": str(d.get("gv"))}
                for mid, o in res["m"].items():
                    per.setdefault(mid, []).append((day, last, sl, o))
                    if o["ratio%d" % H[0]] is not None:
                        for name, v in sl.items():
                            daily_slice.setdefault((mid, name, v), {}).setdefault(day, []).append(o["ratio%d" % H[0]])
                    if mid in res["m"] and "prod-fast-5" in res["m"] and mid != "prod-fast-5":
                        paired.setdefault(mid, []).append((last, o, res["m"]["prod-fast-5"]))
                if res.get("stat"):
                    known = {int(k): v for k, v in res["stat"].items() if k != "?" and k.lstrip("-").isdigit()}
                    mode = max(known.items(), key=lambda kv: (kv[1][0], -kv[0]))[0] if known else None
                    R = r["p"].get("prod-fast-5")
                    for k, (n, med) in res["stat"].items():
                        g = "stat unread" if k == "?" or mode is None else "below the most sold" if int(k) < mode else "the most sold" if int(k) == mode else "above the most sold"
                        e = W["equipment_stat"].setdefault(g, {"sales": 0, "ratios": []})
                        e["sales"] += n
                        if R: e["ratios"].append(med / R)
        H = cfg["horizons_h"]
        # "last N days" = the N most recent sealed days that have scores (scores trail the seal by the 72-hour window)
        days = sorted({d for xs in per.values() for d, _, _, _ in xs})
        lastdays = set(days[-D["window_days"]:])
        per = {mid: [(d, d in lastdays, sl, o) for d, _, sl, o in xs] for mid, xs in per.items()}
        paired = {mid: [(l in lastdays, o, p) for l, o, p in xs] for mid, xs in paired.items()}
        W["last_days"] = sorted(lastdays)
        for g, e in W["equipment_stat"].items():
            rs = e.pop("ratios"); e["median_sale_to_production_resale"] = round(statistics.median(rs), 4) if rs else None
        for mid, xs in per.items():
            last = [o for _, l, _, o in xs if l]; prior = [o for _, l, _, o in xs if not l]
            W["methods"][mid] = {"last_%dd" % D["window_days"]: _summ(last, H), "prior": _summ(prior, H)}
            for name in ("category", "price", "salesN", "equipment", "basis", "game version"):
                g = {}
                for _, l, sl, o in xs:
                    if l: g.setdefault(sl[name], []).append(o)
                W["slices"].setdefault(name, {})[mid] = {k: _summ(v, H) for k, v in sorted(g.items())}
            # drift against the baseline, and decline against its own prior days, on thread 07's population: every
            # deal-eligible item-day (published basis in drift.basis), an item-day with no later sale counting as a miss
            hb = "hit_%dh_of_all" % H[-1]
            pop = set(D["basis"])
            cur = _summ([o for _, l, sl, o in xs if l and sl["basis"] in pop], H)
            pr = _summ([o for _, l, sl, o in xs if not l and sl["basis"] in pop], H)
            W["methods"][mid]["deal_eligible_last_%dd" % D["window_days"]], W["methods"][mid]["deal_eligible_prior"] = cur, pr
            base = (D.get("baseline_72h_hit") or {}).get(world, {}).get(mid)
            if base is not None and cur["item_days"] >= D["min_item_days"] and cur[hb] is not None and cur[hb] < base - D["margin"]:
                flags.append(("drift", world, "%s %s %.1f%% vs baseline %.1f%%" % (mid, hb, cur[hb] * 100, base * 100)))
            if pr["item_days"] >= D["min_item_days"] and cur["item_days"] >= D["min_item_days"] \
                    and cur[hb] is not None and pr[hb] is not None and cur[hb] < pr[hb] - D["margin"]:
                flags.append(("decline", world, "%s %s %.1f%% vs %.1f%% the %d days before" % (mid, hb, cur[hb] * 100, pr[hb] * 100, D["baseline_days"])))
        for mid, xs in paired.items():
            last = [(o, p) for l, o, p in xs if l]
            W["paired_with_production"][mid] = {"item_days": len(last), "candidate": _summ([o for o, _ in last], H), "production": _summ([p for _, p in last], H)}
        # overestimate: a slice whose median sale / R is under the line on enough recent days
        for (mid, name, v), byday in daily_slice.items():
            bad = [d for d in days[-O["of_days"]:] if len(byday.get(d, ())) >= O["min_item_days"] and statistics.median(byday[d]) < O["ratio_below"]]
            if len(bad) >= O["days"]:
                flags.append(("overestimate", world, "%s %s=%s: median sale under %.2f x resale price on %d days" % (mid, name, v, O["ratio_below"], len(bad))))
        rep["worlds"][world] = W
    # one incident, one alert: carry first-seen dates from the previous report
    before = {(f["kind"], f["world"], f["what"]): f for f in (prev or {}).get("flags", [])}
    new = []
    for k, w, what in sorted(set(flags)):
        f = before.get((k, w, what))
        if f: rep["flags"].append(dict(f, last_seen=today))
        else:
            f = {"kind": k, "world": w, "what": what, "first_seen": today, "last_seen": today}
            rep["flags"].append(f); new.append(f)
    return rep, new


def last_report(store, now):
    ks = sorted(k for k in store.ls("report/") if k.endswith(".json.gz.enc") and k.split("/")[-1][:10] < _day(now))
    return store.read(ks[-1]) if ks else None


def write_report(store, rep):
    key = "%sreport/%s.json.gz.enc" % (PRE, rep["day"])
    listing = store.ls("report/")
    if key in listing:      # a second run the same day keeps both
        n = 2
        while "%sreport/%s.%d.json.gz.enc" % (PRE, rep["day"], n) in listing: n += 1
        key = "%sreport/%s.%d.json.gz.enc" % (PRE, rep["day"], n)
    store.write_once(key, rep, listing)
    return key


def check(store):
    """read every stored file back: names, chain, scores pointing at unchanged sealed files. Returns problems."""
    problems, n = [], 0
    for world, _ in WORLDS:
        keys = sorted(k for k in store.ls("pred/%s/" % world) if NAME.match(k))
        prev = None
        for k in keys:
            d = store.read(k); n += 1
            if _sha(d)[:10] != NAME.match(k).group(2): problems.append("name " + k)
            want = {"key": prev[0], "sha256": _sha(prev[1])} if prev else None
            if d.get("prev") != want: problems.append("chain " + k)
            prev = (k, d)
        for k in sorted(store.ls("score/%s/" % world)):
            s = store.read(k); n += 1
            p = store.read(s["pred"])
            if p is None or _sha(p) != s["pred_sha256"]: problems.append("score of a missing or changed file " + k)
    return n, problems


# ---------------------------------------------------------------- command line
def _print_counts(rep):
    """counts and rates only: no item, seller or price ever reaches the log"""
    for w, W in rep["worlds"].items():
        print("  %s: sealed %d, scored %d, missing %d" % (w, W["sealed_files"], W["scored_files"], W["missing_files"]))
        for mid, M in W["methods"].items():
            c = M["last_7d"] if "last_7d" in M else next(iter(M.values()))
            e = M.get("deal_eligible_last_7d") or {}
            print("    %-12s item-days %6d  hit72(all) %s  deal-eligible hit72 %s (%s)  overestimated24 %s" % (
                mid, c["item_days"], c.get("hit_72h_of_all"), e.get("hit_72h_of_all"), e.get("item_days"), c.get("overestimated_24h")))
    for f in rep["flags"]:
        print("  flag %s %s (since %s)" % (f["kind"], f["world"], f["first_seen"]))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("cmd", choices=("seal", "score", "report", "check", "run"))
    ap.add_argument("archive", nargs="?")
    ap.add_argument("--local", help="a folder instead of Cloudflare R2 (tests, offline trials)")
    ap.add_argument("--now", type=int, help="pretend time (unix seconds), offline trials only")
    ap.add_argument("--config", default=CONFIG)
    a = ap.parse_args(argv)
    if a.now and not a.local: ap.error("--now is for offline trials (--local) only")
    now = a.now or int(time.time())
    cfg = load_config(a.config)
    try: store = Store(a.local)
    except Exception as e:
        print("resalewatch could not start: %s" % type(e).__name__); return 2
    code = 0

    def stage(name, fn):
        """each stage runs on its own: a failed seal never stops scoring and reporting older files"""
        nonlocal code
        try: r = fn()
        except Exception as e:      # store, key or inputs unreadable: never reported as a clean run
            print("%s could not finish: %s %s" % (name, type(e).__name__, str(e)[:160])); code = 2; return
        if r: code = max(code, r)

    def do_seal():
        commit = os.popen("git -C '%s' rev-parse HEAD 2>/dev/null" % a.archive).read().strip() or None
        for world, rel in WORLDS:
            with open(os.path.join(a.archive, rel)) as f: summ = json.load(f)
            k = seal(store, world, summ, now, {"file": rel, "archive_commit": commit}, cfg)
            print(("sealed %s: %d rows" % (world, len(summ.get("rows") or []))) if k else "%s: already sealed today, nothing written" % world)

    def do_score():
        st = score(store, os.path.join(a.archive, "data", "ledger"), now)
        print("scored %(scored)d, pending %(pending)d, missing %(missing)d" % st)

    def do_report():
        rep, new = build_report(store, now, cfg, last_report(store, now))
        write_report(store, rep)
        _print_counts(rep)
        if new: print("new flags: %d (report only: nothing was changed)" % len(new)); return 1

    def do_check():
        n, probs = check(store)
        print("read back %d files, %d problems" % (n, len(probs)))
        for p in probs: print("  problem", p.split(" ")[0])
        return 1 if probs else 0

    if a.cmd in ("seal", "score", "run") and not a.archive: ap.error("%s needs ARCHIVE_DIR" % a.cmd)
    if a.cmd in ("seal", "run"): stage("seal", do_seal)
    if a.cmd in ("score", "run"): stage("score", do_score)
    if a.cmd in ("report", "run"): stage("report", do_report)
    if a.cmd == "check": stage("check", do_check)
    return code


if __name__ == "__main__":
    sys.exit(main())
