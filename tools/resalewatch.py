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

  archive/resale/pred/<World>/<stamp>-<sha10>.json.gz.enc    one sealed prediction file per world per UTC day: the run
                                                             that CLAIMS the day first writes it, any other run writes
                                                             nothing. Claims are Git refs in the private archive
                                                             (refs/resale-claims/live/...), which GitHub never lets two
                                                             runs create (see GitHubClaims)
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
Duplicate sightings: the ledger merges every sighting of one listing (re-reads, several scanners, late passes, both
sides of midnight) into one sale. One known limit of count "best" (thread 07's rule): a sold marker seen again more
than 24 hours later with no sighting between becomes a second event ("gap>24h"); count "min" would leave it out.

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
import argparse, datetime, gzip, hashlib, importlib.util, json, os, re, statistics, subprocess, sys, tempfile, time
import urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
CONFIG = os.path.join(HERE, "resalewatch.json")
PRE = "archive/resale/"
WORLDS = (("Windia", "data/summary-public.json"), ("Zenith", "data/summary-zenith-public.json"))
NAME = re.compile(r"^(?:.*/)?(\d{4}-\d{2}-\d{2}T\d{6}Z)-([0-9a-f]{10})\.json\.gz\.enc$")
SCHEMA_PRED, SCHEMA_SCORE, SCHEMA_REPORT = "resale-pred/1", "resale-score/1", "resale-report/1"
SCHEMA_DEALS, SCHEMA_DEAL_SCORE = "resale-deals/1", "resale-deal-score/1"
import resaledeals as RD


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
    def __init__(self, local=None, claims=None):
        self.v = _vault_module()
        if local: b = LocalStore(local); self._get, self._put, self._ls = b.get, b.put, b.ls
        else: self._get, self._put, self._ls = self.v.get_file, self.v.put_file, self.v.list_files
        self.claims = claims or (LocalClaims(os.path.join(local, "_claims")) if local else GitHubClaims())

    def ls(self, prefix): return self._ls(PRE + prefix)

    def read(self, key):
        blob = self._get(key)
        if blob is None: return None
        return json.loads(gzip.decompress(self.v.unseal(key, blob)))

    def write_once(self, key, doc, listing=None):
        listing = self._ls(key) if listing is None else listing
        if key in listing: raise FileExistsError(key)
        self._put(key, self.v.seal(key, gzip.compress(_canon(doc), mtime=0)))

    def put_claimed(self, key, doc):
        """write the file a claim names. Only the run holding the claim ever writes this name, so a cut-short write may
        be written again (the same bytes) by that run."""
        self._put(key, self.v.seal(key, gzip.compress(_canon(doc), mtime=0)))


# ---------------------------------------------------------------- claims: the storage boundary for "one record"
# R2 through the Worker's /store route has no write-if-absent (a PUT always writes). So each authoritative record is
# CLAIMED first in a store that refuses a second writer, and only the run whose claim succeeded writes the file:
#   pred/<World>/<day>, deals/<World>/<day>          the sealed prediction / deals file of that world and UTC day
#   score/<World>/<day>, deal-score/<World>/<day>    its one score
# A claim record is {"key": the R2 file name, "sha256": its content hash}. Readers count only the file a claim names
# (it must exist, read back and hash to the claimed value); any other file is never counted and is flagged.
def cname(kind, world, day): return "%s/%s/%s" % (kind, world, day)


class LocalClaims:
    """claims in a folder (tests, offline trials). os.link refuses a name that exists, atomically, as GitHub refuses a
    ref that exists."""
    def __init__(self, root): self.root = root
    def scope(self, sub): self.root = os.path.join(self.root, sub)
    def _p(self, name): return os.path.join(self.root, *name.split("/"))
    def claim(self, name, rec):
        p = self._p(name); os.makedirs(os.path.dirname(p), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(p))
        with os.fdopen(fd, "wb") as f: f.write(_canon(rec))
        try: os.link(tmp, p); return True
        except FileExistsError: return self.get(name) == json.loads(_canon(rec))
        finally: os.unlink(tmp)
    def get(self, name):
        try:
            with open(self._p(name), "rb") as f: return json.loads(f.read())
        except FileNotFoundError: return None
    def days(self, kind, world):
        d = os.path.join(self.root, kind, world)
        return {n for n in os.listdir(d) if not n.startswith("tmp")} if os.path.isdir(d) else set()


class GitHubClaims:
    """claims as Git refs in the private archive repository (refs/resale-claims/live/<kind>/<World>/<day>), through the
    GitHub REST API with the job's existing ARCHIVE_TOKEN (nothing new: the same token already clones and pushes that
    repository). GitHub refuses to create a ref that already exists (422 "Reference already exists"), so two runs can
    never both claim one world and day. A claim is a parentless commit object that reuses the live branch's tree (no
    file data is added) and whose message is the claim record. These refs are not branches or tags: a clone, pull or
    push of the archive never sees them. The repository is named by its id, so a rename (yearly split, R5) keeps it."""
    API = "https://api.github.com/repositories/1409445613"          # maplefm/clubfm-archive
    def __init__(self, token=None, ns="refs/resale-claims/live/"):
        self.token = token or os.environ.get("ARCHIVE_TOKEN")
        if not self.token: raise RuntimeError("ARCHIVE_TOKEN is not set: claims cannot be made or read")
        self.ns, self.cache, self.listed, self.tree = ns, {}, {}, None
    def scope(self, sub): self.ns = "refs/resale-claims/%s/" % sub
    def _api(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        for attempt in range(4):
            req = urllib.request.Request(self.API + path, data=data, method=method, headers={
                "Authorization": "Bearer " + self.token, "Accept": "application/vnd.github+json",
                "User-Agent": "clubfm-resalewatch", "Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=30) as r: return r.status, json.loads(r.read().decode() or "null")
            except urllib.error.HTTPError as e:
                if e.code >= 500 and attempt < 3: time.sleep(3 * (attempt + 1)); continue
                try: return e.code, json.loads(e.read().decode() or "null")
                except ValueError: return e.code, None
            except (urllib.error.URLError, OSError):
                if attempt < 3: time.sleep(3 * (attempt + 1)); continue
                raise
    def claim(self, name, rec):
        """True when this run holds the claim (also when a retried request had in fact already made it), False when
        another run holds it; anything else raises"""
        if self.tree is None:
            s, r = self._api("GET", "/git/ref/heads/live")
            if s != 200: raise RuntimeError("archive live branch unreadable (%s)" % s)
            s, c = self._api("GET", "/git/commits/" + r["object"]["sha"])
            if s != 200: raise RuntimeError("archive head commit unreadable (%s)" % s)
            self.tree = c["tree"]["sha"]
        s, c = self._api("POST", "/git/commits", {"message": _canon(rec).decode(), "tree": self.tree, "parents": []})
        if s != 201: raise RuntimeError("claim record not written (%s)" % s)
        s, r = self._api("POST", "/git/refs", {"ref": self.ns + name, "sha": c["sha"]})
        if s == 201:
            self.cache[name] = json.loads(_canon(rec)); self.listed.pop(self.ns + name.rsplit("/", 1)[0] + "/", None); return True
        if s == 422 and "already exists" in str((r or {}).get("message", "")):
            self.cache.pop(name, None)
            return self.get(name) == json.loads(_canon(rec))
        raise RuntimeError("claim refused (%s %s)" % (s, str((r or {}).get("message", ""))[:80]))
    def _list(self, kind, world):
        pre = "%s%s/%s/" % (self.ns, kind, world)
        if pre not in self.listed:
            out, page = {}, 1
            while True:
                s, r = self._api("GET", "/git/matching-refs/%s?per_page=100&page=%d" % (pre[5:], page))
                if s != 200 or not isinstance(r, list): raise RuntimeError("claims unreadable (%s)" % s)
                for x in r: out[x["ref"][len(pre):]] = x["object"]["sha"]
                if len(r) < 100: break
                page += 1
            self.listed[pre] = out
        return self.listed[pre]
    def days(self, kind, world): return set(self._list(kind, world))
    def get(self, name):
        if name in self.cache: return self.cache[name]
        kind, world, day = name.split("/")
        sha = self._list(kind, world).get(day)
        if sha is None:          # not in the listing read earlier: ask once more (another run may have claimed it since)
            s, r = self._api("GET", "/git/ref/" + (self.ns + name)[5:])
            if s == 404: return None
            if s != 200 or not isinstance(r, dict): raise RuntimeError("claim unreadable (%s)" % s)
            sha = r["object"]["sha"]
        s, c = self._api("GET", "/git/commits/" + sha)
        if s != 200: raise RuntimeError("claim record unreadable (%s)" % s)
        self.cache[name] = json.loads(c["message"].strip())
        return self.cache[name]


def _canon(doc): return json.dumps(doc, sort_keys=True, separators=(",", ":")).encode()
def _sha(doc): return hashlib.sha256(_canon(doc)).hexdigest()
def _stamp(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H%M%SZ")
def _from_stamp(s): return int(datetime.datetime.strptime(s, "%Y-%m-%dT%H%M%SZ").replace(tzinfo=datetime.timezone.utc).timestamp())
def _day(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d")


SNAME = re.compile(r"^(?:.*/)?(\d{4}-\d{2}-\d{2}T\d{6}Z)-([0-9a-f]{10})\.([0-9a-f]{10})\.json\.gz\.enc$")
RNAME = re.compile(r"^(?:.*/)?report/(\d{4}-\d{2}-\d{2})\.([0-9a-f]{10})\.json\.gz\.enc$")
SCHEMAS = {"pred": "resale-pred/1", "deals": "resale-deals/1"}
CODE_FILES = ("resalewatch.py", "resaledeals.py")


def code_sha():
    """sha256 of the two files that compute predictions, outcomes and scores (sealed with every file, so the final
    evaluation can show its window ran on one version of the code)"""
    h = hashlib.sha256()
    for f in CODE_FILES:
        with open(os.path.join(HERE, f), "rb") as fh: h.update(f.encode() + b"\0" + fh.read() + b"\0")
    return h.hexdigest()


# ---------------------------------------------------------------- one authoritative file per world and day
# 1. Before a run writes a sealed file (or a score) it CLAIMS that world and day (see claims above). The claim store
#    refuses a second claim, so overlapping or repeated runs can never both write: the loser writes nothing.
# 2. Readers count only the file a claim names, and only if it exists, reads back, matches its name and hashes to the
#    claimed value. A file no claim names (a writer that bypassed the claim) is never counted and is flagged
#    "unclaimed-file"; a claimed file that is missing or changed makes the day invalid (flagged, never scored).
# 3. Every run is also in the workflow's concurrency group "scanvault", and names are content-addressed, so even a
#    file nobody claimed can never be written over.
# A day before the latest claimed day can never be claimed later, so a day is final before it is chained to or scored.
def by_day(listing, kind):
    """{day: [keys in (time, hash) order]} for one world's files of a kind"""
    out = {}
    for k in listing:
        m = NAME.match(k)
        if m: out.setdefault(m.group(1)[:10], []).append(k)
    for v in out.values(): v.sort(key=lambda k: NAME.match(k).group(1, 2))
    return out


def valid(store, key, kind, world, docs=None):
    """(doc, None) or (None, why) for one sealed file: it reads back, its content hash matches its name, and it is the
    world, kind, time and day its name says"""
    if docs is not None and key in docs: return docs[key], None
    m = NAME.match(key)
    try: d = store.read(key)
    except Exception as e: return None, "does not open (%s)" % type(e).__name__
    if d is None: return None, "missing"
    if _sha(d)[:10] != m.group(2): return None, "content does not match the name"
    if d.get("schema") != SCHEMAS[kind] or d.get("world") != world: return None, "not a %s file of %s" % (kind, world)
    if kind == "pred" and _stamp(d.get("at") or 0) != m.group(1): return None, "time does not match the name"
    if kind == "deals" and d.get("day") != m.group(1)[:10]: return None, "day does not match the name"
    if docs is not None: docs[key] = d
    return d, None


def authority(store, kind, world, day, keys, docs=None):
    """{"key", "doc", "claimed", "dups": [other files of the day], "invalid": [(key, why)], "unclaimed": [keys]} for one
    world's UTC day of a kind: the authoritative file is the one its claim names, if it is whole"""
    out = {"key": None, "doc": None, "claimed": False, "dups": [], "invalid": [], "unclaimed": []}
    rec = store.claims.get(cname(kind, world, day))
    ck = rec.get("key") if isinstance(rec, dict) else None
    for k in keys:
        if k == ck: continue
        d, why = valid(store, k, kind, world, docs)
        if why: out["invalid"].append((k, why))
        elif rec is not None: out["dups"].append(k)
        else: out["unclaimed"].append(k)
    if rec is None: return out
    out["claimed"] = True
    if ck not in keys: out["invalid"].append((ck, "the claimed file is missing from this world's files of the day")); return out
    d, why = valid(store, ck, kind, world, docs)
    if not why and _sha(d) != rec.get("sha256"): why = "the claimed file is not what was claimed"
    if why: out["invalid"].append((ck, why))
    else: out["key"], out["doc"] = ck, d
    return out


def all_days(store, kind, world, days):
    """every day with a file or a claim"""
    return sorted(set(days) | store.claims.days(kind, world))


def last_authoritative(store, kind, world, days, before, docs=None):
    """(key, doc) of the latest authoritative file of a day before `before`, or (None, None)"""
    for day in reversed([d for d in all_days(store, kind, world, days) if d < before]):
        a = authority(store, kind, world, day, days.get(day, []), docs)
        if a["key"]: return a["key"], a["doc"]
    return None, None


def write_verified(store, key, doc, listing=None):
    """write once, then read it back: a write the store did not keep whole is an error, never a sealed file"""
    store.write_once(key, doc, listing)
    if store.read(key) != json.loads(_canon(doc)): raise RuntimeError("a written file does not read back the same")
    return key


def claim_and_write(store, name, key, doc):
    """claim name for key, then write key and read it back (up to 3 writes of the same bytes). Returns key, or None when
    another run holds the claim (nothing is written). A write that never reads back whole raises: the claim then names
    a broken file, which readers flag and never count."""
    if not store.claims.claim(name, {"key": key, "sha256": _sha(doc)}): return None
    want = json.loads(_canon(doc))
    for _ in range(3):
        store.put_claimed(key, doc)
        try:
            if store.read(key) == want: return key
        except Exception: pass
    raise RuntimeError("a written file does not read back the same")


def scores_of(listing):
    """{(stamp, sha10) of the scored file: [score keys in hash order]}"""
    out = {}
    for k in listing:
        m = SNAME.match(k)
        if m: out.setdefault(m.group(1, 2), []).append(k)
    for v in out.values(): v.sort()
    return out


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


def seal(store, world, summary, at, source, cfg, listing=None, liq=None):
    """write one sealed prediction file for a world; returns its key, or None when the world already has an
    authoritative file that UTC day (a second run that night, sequential or overlapping, adds nothing to the report)"""
    if summary.get("world") not in (None, world): raise ValueError("summary is for %s, not %s" % (summary.get("world"), world))
    listing = store.ls("pred/%s/" % world) if listing is None else listing
    days, today, docs = by_day(listing, "pred"), _day(at), {}
    if store.claims.get(cname("pred", world, today)) is not None: return None
    later = [d for d in all_days(store, "pred", world, days) if d > today]
    if later: raise ValueError("a sealed file of a later day exists: %s %s" % (world, max(later)))
    prev_key, prev_doc = last_authoritative(store, "pred", world, days, today, docs)
    rows = []
    for r in summary.get("rows") or []:
        if not r.get("item"): continue
        pred, why = {}, {}
        for m in cfg["methods"]:
            R, w = predict(r, m)
            if R is None: why[m["id"]] = w
            else: pred[m["id"]] = R
        rows.append({"i": r["item"], "c": r.get("cat"), "k": r.get("kind"), "b": r.get("basis"), "eq": bool(r.get("equip")),
                     "typ": r.get("typ"), "sn": r.get("salesN"), "rk": r.get("rk"), "p": pred, "why": why,
                     "lq": None if liq is None else liq.get(r["item"], 0)})
    sat = summary.get("at")
    sat = sat / 1000 if isinstance(sat, (int, float)) and sat > 1e11 else sat
    doc = {"schema": SCHEMA_PRED, "world": world, "at": int(at), "gv": game_version(at), "config": cfg, "code": code_sha(),
           "source": dict(source, summary_at=sat, age_h=round((at - sat) / 3600, 2) if sat else None),
           "prev": {"key": prev_key, "sha256": _sha(prev_doc)} if prev_doc is not None else None, "rows": rows}
    key = "%spred/%s/%s-%s.json.gz.enc" % (PRE, world, _stamp(at), _sha(doc)[:10])
    return claim_and_write(store, cname("pred", world, today), key, doc)


# ---------------------------------------------------------------- deals (tools/resaledeals.py)
def seal_deals(store, world, day, deals, source, cfg, now):
    """one sealed file of a UTC day's deals for a world: archive/resale/deals/<World>/<day>T000000Z-<sha10>. Returns its
    key, or None when that day already has an authoritative file. A day before the latest sealed one is refused."""
    listing = store.ls("deals/%s/" % world)
    days, docs = by_day(listing, "deals"), {}
    if store.claims.get(cname("deals", world, day)) is not None: return None
    later = [d for d in all_days(store, "deals", world, days) if d > day]
    if later: raise ValueError("deals of a later day are already sealed: %s %s" % (world, max(later)))
    prev_key, prev_doc = last_authoritative(store, "deals", world, days, day, docs)
    doc = {"schema": SCHEMA_DEALS, "world": world, "day": day, "sealed_at": int(now), "config": cfg, "code": code_sha(),
           "gv": game_version(RD._t(day)), "source": source,
           "prev": {"key": prev_key, "sha256": _sha(prev_doc)} if prev_doc is not None else None, "deals": deals}
    key = "%sdeals/%s/%s-%s.json.gz.enc" % (PRE, world, _stamp(RD._t(day)), _sha(doc)[:10])
    return claim_and_write(store, cname("deals", world, day), key, doc)


class Vault:
    """the scan vault's sightings days (read only), as compact per-day listings, one day in memory at a time.
    days: day -> records or None (tests); without it, the inbox sightings copy in R2 through tools/scanvault.py."""
    def __init__(self, cats, days=None):
        self.cats, self.days, self.cache, self.key = cats, days, {}, RD.seller_key()
        if days is None:
            import scanvault as SV
            self.SV = SV
            raw = SV.get_file(SV.PRE_SIGHT + "index.json")
            self.index = json.loads(raw) if raw else {}

    def has(self, day):
        if self.days is not None: return self.days.get(day) is not None
        return bool(self.SV._current(day, self.index.get(day)))

    def listings(self, day):
        """{world: {identity: entry}} of one day, or None when the vault holds no current copy of it"""
        if day not in self.cache:
            if not self.has(day): return None
            if self.days is not None: recs = self.days[day]
            else:
                cur = self.SV._current(day, self.index.get(day))
                _, recs, _ = self.SV.open_sightings(day, self.SV.get_file(cur["key"]), cur)
            self.cache[day] = RD.day_listings(day, recs, self.cats, self.key)
            if len(self.cache) > 8: self.cache.pop(next(iter(self.cache)))
        return self.cache[day]

    def world(self, world, days):
        got = [(d, self.listings(d)) for d in days]
        if any(L is None for _, L in got): return None
        return RD.merge([(d, L.get(world, {})) for d, L in got])


def deals_to_seal(store, world, today, cfg):
    """the UTC days (oldest first) whose deals may be sealed tonight: the last catch_up_days finished days after the
    latest sealed one"""
    last = max(store.claims.days("deals", world), default="")
    out = []
    for j in range(cfg["deals"]["catch_up_days"], 0, -1):
        d = RD._nx(today, -j)
        if d > last: out.append(d)
    return out


def score_deals(store, vault, now):
    """score each day's authoritative deals file once its 72 hours have passed and its vault days are all saved"""
    st = {"scored": 0, "pending": 0, "missing": 0}
    for world, _ in WORLDS:
        days = by_day(store.ls("deals/%s/" % world), "deals")
        for day in sorted(days):
            if store.claims.get(cname("deal-score", world, day)) is not None: continue      # a day is scored once
            a = authority(store, "deals", world, day, days[day])
            if not a["key"]: continue                    # no valid file: the report flags it, nothing is scored
            key, doc = a["key"], a["doc"]; C = doc["config"]
            m = NAME.match(key)
            end = RD._t(day) + RD.DAY + C["deals"]["after_h"] * 3600
            if now < end + C["grace_h"] * 3600: st["pending"] += 1; continue
            vdays = [RD._nx(day, j) for j in range(0, (end - RD._t(day) + RD.DAY - 1) // RD.DAY)]
            missing = [d for d in vdays if not vault.has(d)]
            if missing:
                if now < end + C["max_wait_days"] * 86400: st["pending"] += 1; continue
                sdoc = {"schema": SCHEMA_DEAL_SCORE, "deals": key, "deals_sha256": _sha(doc), "world": world, "status": "missing",
                        "why": "scan vault has no copy of " + ", ".join(missing), "at": int(now), "rows": None}
                st["missing"] += 1
            else:
                for d in doc["deals"]:          # R is a formula of inputs sealed with it: recompute, never trust
                    for mid, R in d["R"].items():
                        if RD.resale(mid, d) != R: raise ValueError("a sealed deal's resale price does not follow from its inputs: " + key)
                L = vault.world(world, vdays)
                if L is None: st["pending"] += 1; continue      # a vault day went away between the two reads: next night
                S = RD.sales_of(L)
                rows = [dict(RD.score_deal(d, S.get(d["i"].lower(), ()), C["deals"]), i=d["i"]) for d in doc["deals"]]
                sdoc = {"schema": SCHEMA_DEAL_SCORE, "deals": key, "deals_sha256": _sha(doc), "world": world, "status": "scored",
                        "at": int(now), "rows": rows}
                st["scored"] += 1
            if not claim_and_write(store, cname("deal-score", world, day), "%sdeal-score/%s/%s-%s.%s.json.gz.enc"
                                   % (PRE, world, m.group(1), m.group(2), _sha(sdoc)[:10]), sdoc):
                st[sdoc["status"] if sdoc["status"] == "missing" else "scored"] -= 1       # another run scored it
    return st


# ---------------------------------------------------------------- excluded days (patch, outage)
def excluded_days(ledger_root, world, cfg):
    """{day: "patch" | "outage"} for a world: game patch dates, and days whose ledger sold sightings fell under
    outage_ratio x the median of the previous outage_lookback days that have any"""
    E = cfg["excluded_days"]; out = {}
    try:
        with open(os.path.join(HERE, "gamepatch.json")) as f:
            for p in json.load(f)["patches"]:
                if p.get("date"): out[p["date"]] = "patch"
    except (OSError, ValueError, KeyError): pass
    try:
        with open(os.path.join(ledger_root, world, "index.json")) as f: days = json.load(f).get("days") or {}
    except (OSError, ValueError, TypeError): days = {}
    sold = {d: (e or {}).get("sold") or 0 for d, e in days.items()}
    ds = sorted(sold)
    for i, d in enumerate(ds):
        prev = [sold[x] for x in ds[max(0, i - E["outage_lookback"]):i] if sold[x] > 0]
        if len(prev) >= E["outage_min_days"] and sold[d] < E["outage_ratio"] * statistics.median(prev): out.setdefault(d, "outage")
    return out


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
    """score each day's authoritative prediction file once its window has closed. Returns {"scored", "pending", "missing"}."""
    if read_events is None:
        from salesledger import ledger
        read_events = lambda world, since, until: ledger.read(ledger_root, world, since=since, until=until, count="best")
    st = {"scored": 0, "pending": 0, "missing": 0, "q_unread": 0}
    for world, _ in WORLDS:
        days = by_day(store.ls("pred/%s/" % world), "pred")
        thru = ledger_through(ledger_root, world)
        cache = None
        for day in sorted(days):
            if store.claims.get(cname("score", world, day)) is not None: continue     # a day is scored once
            a = authority(store, "pred", world, day, days[day])
            if not a["key"]: continue                    # no valid file: the report flags it, nothing is scored
            key, doc = a["key"], a["doc"]
            m = NAME.match(key)
            cfg = doc["config"]
            end = doc["at"] + max(cfg["horizons_h"]) * 3600
            if now < end + cfg["grace_h"] * 3600: st["pending"] += 1; continue
            gap = "ledger off" if thru is None else "ledger processed only up to %s" % _stamp(thru) if thru < end + cfg["grace_h"] * 3600 \
                else ledger_days(ledger_root, world, doc["at"], end)
            if gap:
                if now < end + cfg["max_wait_days"] * 86400: st["pending"] += 1; continue
                sdoc = {"schema": SCHEMA_SCORE, "pred": key, "pred_sha256": _sha(doc), "world": world, "status": "missing",
                        "why": gap, "at": int(now), "rows": None}
                st["missing"] += 1
            else:
                if cache is None or cache[0] > doc["at"] or cache[1] < end:
                    lo = doc["at"]; hi = max(end, int(now))
                    cache = (lo, hi, read_events(world, lo, hi))
                rows, qu = score_rows(doc, cache[2])
                sdoc = {"schema": SCHEMA_SCORE, "pred": key, "pred_sha256": _sha(doc), "world": world, "status": "scored",
                        "at": int(now), "outcomes_through": thru, "q_unread": qu, "rows": rows}
                st["scored"] += 1; st["q_unread"] += qu
            if not claim_and_write(store, cname("score", world, day), "%sscore/%s/%s-%s.%s.json.gz.enc"
                                   % (PRE, world, m.group(1), m.group(2), _sha(sdoc)[:10]), sdoc):
                st[sdoc["status"] if sdoc["status"] == "missing" else "scored"] -= 1       # another run scored it
                if sdoc["status"] == "scored": st["q_unread"] -= sdoc["q_unread"]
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


def _history(store, kind, world, now, span, flags, label):
    """the authoritative file of each recent day of one world's sealed files of a kind, with every integrity problem
    flagged: files that do not read back or match their name, extra files for a day, broken chain links.
    Returns (all days -> keys, {recent day: (key, doc)})."""
    days = by_day(store.ls("%s/%s/" % (kind, world)), kind)
    every = all_days(store, kind, world, days)
    recent = [d for d in every if d >= _day(now - span)]
    docs, auth = {}, {}
    for d in recent:
        a = authority(store, kind, world, d, days.get(d, []), docs)
        for k, why in a["invalid"]: flags.append(("invalid-file", world, "%s %s" % (label, d), why))
        if a["dups"]:
            differ = a["doc"] is not None and any(docs[k].get("config") != a["doc"].get("config") or docs[k].get("code") != a["doc"].get("code") for k in a["dups"])
            flags.append(("duplicate-run", world, "%s %s" % (label, d), "%d more file(s) for this day beside the claimed one; never counted%s"
                          % (len(a["dups"]), "; their settings or code differ" if differ else "")))
        if a["unclaimed"]:
            flags.append(("unclaimed-file", world, "%s %s" % (label, d), "%d file(s) no claim names (written around the claim); never counted"
                          % len(a["unclaimed"])))
        if a["key"]: auth[d] = (a["key"], a["doc"])
    if recent:
        pk, pd = last_authoritative(store, kind, world, days, recent[0], docs)
        for d in recent:
            if d not in auth: continue
            k, doc = auth[d]
            if doc.get("prev") != ({"key": pk, "sha256": _sha(pd)} if pd is not None else None):
                flags.append(("chain", world, "%s %s" % (label, d), "the chain link does not match the file before it"))
            pk, pd = k, doc
    return {d: days.get(d, []) for d in every}, auth


def _scored(store, kind, world, auth, flags, label):
    """{day: score doc} for the authoritative files in auth: the one score its claim names (any other score of the file
    flagged "duplicate-score" and never counted; a score no claim names flagged and never counted)"""
    link, shaf = ("pred", "pred_sha256") if kind == "score" else ("deals", "deals_sha256")
    groups = scores_of(store.ls("%s/%s/" % (kind, world)))
    out = {}
    for d, (k, doc) in auth.items():
        ks = groups.get(NAME.match(k).group(1, 2)) or []
        rec = store.claims.get(cname(kind, world, d))
        sub = "%s %s score" % (label, d)
        if rec is None:
            if ks: flags.append(("unclaimed-file", world, sub, "%d score(s) no claim names; never counted" % len(ks)))
            continue
        sk = rec.get("key")
        others = [x for x in ks if x != sk]
        if others: flags.append(("duplicate-score", world, "%s %s" % (label, d), "%d more score(s) of one file; only the claimed one counts" % len(others)))
        if sk not in ks: flags.append(("invalid-file", world, sub, "the claimed score is missing")); continue
        try: s_ = store.read(sk)
        except Exception: s_ = None
        if s_ is None or _sha(s_)[:10] != SNAME.match(sk).group(3) or _sha(s_) != rec.get("sha256") or s_.get(link) != k or s_.get(shaf) != _sha(doc):
            flags.append(("invalid-file", world, sub, "a score that does not read back or does not match its file")); continue
        out[d] = s_
    return out


def final_evaluation(F, world, now, ddays_all, dauth, dres, excl):
    """thread 07's pre-registered final evaluation for one world: the window's status every night, the result once
    score_after has passed. Never pooled across worlds; outage and patch days apart; unscoreable days counted."""
    days = [RD._nx(F["sealed_from"], j) for j in range((datetime.date.fromisoformat(F["sealed_to"]) - datetime.date.fromisoformat(F["sealed_from"])).days + 1)]
    out = {"id": F["id"], "window": [F["sealed_from"], F["sealed_to"]], "score_after": F["score_after"]}
    sealed = [d for d in days if d in dauth]
    keyset = lambda doc: (json.dumps(doc["config"].get("final_eval"), sort_keys=True), json.dumps(doc["config"].get("deals"), sort_keys=True), doc.get("code"))
    sets = {keyset(dauth[d][1]) for d in sealed}
    out.update(days_sealed=len(sealed), days_not_sealed=len([d for d in days if d not in dauth and d < _day(now)]),
               same_settings_and_code=len(sets) <= 1)
    if len(sets) > 1:
        out["status"] = "window ended: the settings or code changed inside it (see amendment 1 point 3)"; return out
    if now < int(datetime.datetime.fromisoformat(F["score_after"].replace("Z", "+00:00")).timestamp()):
        out["status"] = "open"; return out
    groups = {"headline": [d for d in days if d in dres and d not in excl],
              "outage days": [d for d in days if d in dres and excl.get(d) == "outage"],
              "patch days": [d for d in days if d in dres and excl.get(d) == "patch"]}
    out["days_not_scoreable"] = len([d for d in sealed if d not in dres])
    spec = dict(F, min_coverage=F["min_coverage"][world])
    out["results"] = {}
    for g, ds in groups.items():
        per = [r["m"] for d in ds for r in dres[d]]
        res = RD.final_eval(per, spec, F["bootstrap_seed"]) if per else {"deals": 0, "result": "no days"}
        res["methods"] = {m: RD.summarize([x[m] for x in per if m in x]) for m in F["methods"]}
        res["days"] = len(ds)
        out["results"][g] = res
    out["status"] = "scored: " + out["results"]["headline"]["result"]
    return out


def _liq(v, edges):
    if v is None: return "not recorded"
    return "0" if v < edges[0] else _nband(v, edges)


def build_report(store, now, cfg, prev=None, ledger_root=None):
    """the night's report from the last window+baseline days of sealed files and scores. Returns (report, new_flags).
    A flag is (kind, world, subject, detail): one incident is one subject, so a changing number never re-alerts."""
    D = cfg["drift"]; O = cfg["overestimate"]; B = cfg["bands"]; DL = cfg["deals"]
    span = (D["window_days"] + D["baseline_days"]) * 86400
    today = _day(now)
    rep = {"schema": SCHEMA_REPORT, "day": today, "at": int(now), "config_version": cfg["version"], "worlds": {}, "flags": [], "notes": []}
    flags = []
    for world, _ in WORLDS:
        excl = excluded_days(ledger_root, world, cfg) if ledger_root else excluded_days("", world, cfg)
        days_all, auth = _history(store, "pred", world, now, span, flags, "predictions")
        sc = _scored(store, "score", world, auth, flags, "predictions")
        W = {"sealed_days": len([d for d in days_all]), "scored_files": 0, "missing_files": 0, "q_unread": 0, "excluded_days": {},
             "methods": {}, "paired_with_production": {}, "slices": {}, "game_versions": {}, "equipment_stat": {}, "deals": {}}
        if days_all:      # an authoritative file every day since the first seal
            first = min(days_all)
            d0 = max(datetime.date.fromisoformat(first), datetime.date.fromisoformat(today) - datetime.timedelta(days=D["window_days"]))
            for j in range((datetime.date.fromisoformat(today) - d0).days):
                day = (d0 + datetime.timedelta(days=j)).isoformat()
                if day not in auth: flags.append(("not-sealed", world, day, ""))
        per, paired, daily_slice = {}, {}, {}
        for day in sorted(sc):
            s = sc[day]; d = auth[day][1]
            if s["status"] == "missing":
                W["missing_files"] += 1
                flags.append(("unscored", world, "predictions " + day, s.get("why") or "")); continue
            W["scored_files"] += 1; W["q_unread"] += s.get("q_unread") or 0
            H = d["config"]["horizons_h"]
            rows = {r["i"]: r for r in d["rows"]}
            W["game_versions"][str(d.get("gv"))] = W["game_versions"].get(str(d.get("gv")), 0) + 1
            for res in s["rows"]:
                r = rows.get(res["i"])
                if r is None: continue
                sl = {"category": r["c"] or "unknown", "price": _pband(r["typ"], B["price"]), "salesN": _nband(r["sn"], B["salesN"]),
                      "liquidity (sales in the 24 h before)": _liq(r.get("lq"), B["liquidity"]),
                      "equipment": "equipment" if r["eq"] else "other", "basis": r["b"] or "unknown", "game version": str(d.get("gv"))}
                pop = (r["b"] in D["basis"]) and (D.get("equip", True) or not r["eq"])
                for mid, o in res["m"].items():
                    per.setdefault(mid, []).append((day, sl, pop, o))
                    if o["ratio%d" % H[0]] is not None:
                        for name, v in sl.items():
                            daily_slice.setdefault((mid, name, v), {}).setdefault(day, []).append(o["ratio%d" % H[0]])
                    if "prod-fast-5" in res["m"] and mid != "prod-fast-5":
                        paired.setdefault(mid, []).append((day, o, res["m"]["prod-fast-5"]))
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
        # "last N days" = the N most recent scored days that are not patch or outage days (listed apart, never drift)
        alldays = sorted({d for xs in per.values() for d, _, _, _ in xs})
        for d in alldays:
            if d in excl: W["excluded_days"][d] = excl[d]
        days = [d for d in alldays if d not in excl]
        lastdays = set(days[-D["window_days"]:]); priordays = set(days[:-D["window_days"]])
        W["last_days"] = sorted(lastdays)
        for g, e in W["equipment_stat"].items():
            rs = e.pop("ratios"); e["median_sale_to_production_resale"] = round(statistics.median(rs), 4) if rs else None
        hb = "hit_%dh_of_all" % D["metric_h"]
        for mid, xs in per.items():
            last = [o for d, _, _, o in xs if d in lastdays]; prior = [o for d, _, _, o in xs if d in priordays]
            W["methods"][mid] = {"last_%dd" % D["window_days"]: _summ(last, H), "prior": _summ(prior, H)}
            for name in xs[0][1] if xs else ():
                g = {}
                for d, sl, _, o in xs:
                    if d in lastdays: g.setdefault(sl[name], []).append(o)
                W["slices"].setdefault(name, {})[mid] = {k: _summ(v, H) for k, v in sorted(g.items())}
            # thread 07's item-day measure: every deal-eligible non-equipment item-day, no later sale = a miss
            cur = _summ([o for d, _, pop, o in xs if pop and d in lastdays], H)
            pr = _summ([o for d, _, pop, o in xs if pop and d in priordays], H)
            W["methods"][mid]["deal_eligible_last_%dd" % D["window_days"]], W["methods"][mid]["deal_eligible_prior"] = cur, pr
            lim = (D.get("alert_below") or {}).get(world, {}).get(mid)
            if lim is not None and cur["item_days"] >= D["min_item_days"] and cur[hb] is not None and cur[hb] < lim:
                flags.append(("drift", world, "%s %s" % (mid, hb), "%.1f%% (alert below %.1f%%, baseline %s)" % (
                    cur[hb] * 100, lim * 100, (D.get("baseline") or {}).get(world, {}).get(mid))))
            if pr["item_days"] >= D["min_item_days"] and cur["item_days"] >= D["min_item_days"] \
                    and cur[hb] is not None and pr[hb] is not None and cur[hb] < pr[hb] - D["decline_margin"]:
                flags.append(("decline", world, "%s %s" % (mid, hb), "%.1f%% vs %.1f%% the %d days before" % (cur[hb] * 100, pr[hb] * 100, D["baseline_days"])))
        for mid, xs in paired.items():
            last = [(o, p) for d, o, p in xs if d in lastdays]
            W["paired_with_production"][mid] = {"item_days": len(last), "candidate": _summ([o for o, _ in last], H), "production": _summ([p for _, p in last], H)}
        for (mid, name, v), byday in daily_slice.items():
            bad = [d for d in days[-O["of_days"]:] if len(byday.get(d, ())) >= O["min_item_days"] and statistics.median(byday[d]) < O["ratio_below"]]
            if len(bad) >= O["days"]:
                flags.append(("overestimate", world, "%s %s=%s" % (mid, name, v), "median sale under %.2f x resale price on %d of the last %d days" % (O["ratio_below"], len(bad), O["of_days"])))
        # deals (thread 07's section 8): the last 7 scored deal days that are not patch or outage days
        ddays_all, dauth = _history(store, "deals", world, now, span, flags, "deals")
        if ddays_all:     # an authoritative deals file for every finished day since the first, once the catch-up has passed
            d = max(min(ddays_all), RD._nx(today, -(DL["window_days"] + DL["catch_up_days"])))
            while d < RD._nx(today, -DL["catch_up_days"]):
                if d not in dauth: flags.append(("not-sealed", world, "deals " + d, ""))
                d = RD._nx(d, 1)
        dres = {}
        for day, s in _scored(store, "deal-score", world, dauth, flags, "deals").items():
            if s["status"] == "missing":
                flags.append(("unscored", world, "deals " + day, s.get("why") or "")); continue
            dres[day] = s["rows"]
        ddays = [d for d in sorted(dres) if d not in excl]
        for d in sorted(dres):
            if d in excl: W["excluded_days"][d] = excl[d]
        dlast = ddays[-DL["window_days"]:]
        summ = {}
        for mid in {k for d in dlast for r in dres[d] for k in r["m"]}:
            summ[mid] = RD.summarize([r["m"][mid] for d in dlast for r in dres[d] if mid in r["m"]])
        A = DL["alert"][world]
        W["deals"] = {"days": dlast, "methods": summ, "baseline": DL["baseline"].get(world), "alert": A}
        enough = {mid: s_["deals"] >= A["min_deals"] for mid, s_ in summ.items()}
        W["deals"]["status"] = {mid: ("checked" if ok_ else "not enough data (%d of %d deals)" % (summ[mid]["deals"], A["min_deals"])) for mid, ok_ in enough.items()}
        for key, text in RD.alerts(world, {m_: v for m_, v in summ.items() if m_ in DL["alert_methods"]}, DL):
            flags.append(("deals", world, "%s %s" % (text.split(" ")[0], key), text))
        if cfg.get("final_eval"): W["final_eval"] = final_evaluation(cfg["final_eval"], world, now, ddays_all, dauth, dres, excl)
        rep["worlds"][world] = W
    # one incident, one alert: carry first-seen dates from the previous report (keyed without the changing numbers)
    before = {(f["kind"], f["world"], f["what"]): f for f in (prev or {}).get("flags", []) if "what" in f}
    new, seen = [], set()
    for k, w, subj, detail in sorted(flags):
        if (k, w, subj) in seen: continue
        seen.add((k, w, subj))
        f = before.get((k, w, subj))
        if f: rep["flags"].append(dict(f, detail=detail, last_seen=today))
        else:
            f = {"kind": k, "world": w, "what": subj, "detail": detail, "first_seen": today, "last_seen": today}
            rep["flags"].append(f); new.append(f)
    return rep, new


def last_report(store, now):
    """the newest report of an earlier day (several the same day: the one written last, by its own time)"""
    ks = [k for k in store.ls("report/") if RNAME.match(k) and RNAME.match(k).group(1) < _day(now)]
    if not ks: return None
    day = max(RNAME.match(k).group(1) for k in ks)
    reps = []
    for k in ks:
        if RNAME.match(k).group(1) != day: continue
        try: r = store.read(k)
        except Exception: continue
        if r is not None and _sha(r)[:10] == RNAME.match(k).group(2): reps.append(r)
    return max(reps, key=lambda r: (r.get("at") or 0, _sha(r))) if reps else None


def write_report(store, rep):
    """report/<day>.<sha10>: content-named, so a second run the same day (or an overlapping one) adds a file and never
    writes over one"""
    key = "%sreport/%s.%s.json.gz.enc" % (PRE, rep["day"], _sha(rep)[:10])
    listing = store.ls("report/")
    if key in listing: return key
    return write_verified(store, key, rep, listing)


def check(store):
    """read every stored file and claim back: names, one claimed whole file per world and day, chains, one claimed score
    per authoritative file, nothing unclaimed. Returns (files read, problems)."""
    problems, n = [], 0
    for world, _ in WORLDS:
        for kind, skind, link in (("pred", "score", "pred"), ("deals", "deal-score", "deals")):
            days = by_day(store.ls("%s/%s/" % (kind, world)), kind)
            docs, auth, pk, pd = {}, {}, None, None
            for d in all_days(store, kind, world, days):
                a = authority(store, kind, world, d, days.get(d, []), docs); n += len(days.get(d, []))
                problems += ["invalid %s %s %s: %s" % (kind, world, d, why) for _, why in a["invalid"]]
                if a["dups"]: problems.append("duplicate %s %s %s: %d extra" % (kind, world, d, len(a["dups"])))
                if a["unclaimed"]: problems.append("unclaimed %s %s %s: %d file(s)" % (kind, world, d, len(a["unclaimed"])))
                if not a["key"]: continue
                if a["doc"].get("prev") != ({"key": pk, "sha256": _sha(pd)} if pd is not None else None):
                    problems.append("chain %s %s %s" % (kind, world, d))
                auth[NAME.match(a["key"]).group(1, 2)] = (d, a["key"], a["doc"]); pk, pd = a["key"], a["doc"]
            groups = scores_of(store.ls("%s/%s/" % (skind, world)))
            for (stamp, sha), ks in groups.items():
                n += len(ks)
                f = auth.get((stamp, sha))
                if f is None: problems.append("%s of a missing, changed or non-authoritative file %s %s" % (skind, world, stamp[:10])); continue
                rec = store.claims.get(cname(skind, world, f[0]))
                if rec is None: problems.append("unclaimed %s %s %s" % (skind, world, f[0])); continue
                if len(ks) > 1: problems.append("duplicate %s %s %s" % (skind, world, f[0]))
                sk = rec.get("key")
                try: s_ = store.read(sk) if sk in ks else None
                except Exception: s_ = None
                if s_ is None or _sha(s_)[:10] != SNAME.match(sk).group(3) or _sha(s_) != rec.get("sha256"):
                    problems.append("invalid %s %s %s" % (skind, world, f[0]))
                elif s_.get(link) != f[1] or s_.get(link + "_sha256") != _sha(f[2]):
                    problems.append("%s of a missing, changed or non-authoritative file %s %s" % (skind, world, f[0]))
            for d in store.claims.days(skind, world):
                if not any(v[0] == d for v in auth.values()): problems.append("%s claim without its file %s %s" % (skind, world, d))
                elif not groups.get(NAME.match(next(v[1] for v in auth.values() if v[0] == d)).group(1, 2)):
                    problems.append("%s claim without its file %s %s" % (skind, world, d))
    return n, problems


# ---------------------------------------------------------------- command line
def _print_counts(rep):
    """counts and rates only: no item, seller or price ever reaches the log"""
    for w, W in rep["worlds"].items():
        print("  %s: sealed %d, scored %d, missing %d" % (w, W["sealed_days"], W["scored_files"], W["missing_files"]))
        for mid, M in W["methods"].items():
            c = M["last_7d"] if "last_7d" in M else next(iter(M.values()))
            e = M.get("deal_eligible_last_7d") or {}
            print("    %-12s item-days %6d  hit72(all) %s  deal-eligible hit72 %s (%s)  overestimated24 %s" % (
                mid, c["item_days"], c.get("hit_72h_of_all"), e.get("hit_72h_of_all"), e.get("item_days"), c.get("overestimated_24h")))
    for f in rep["flags"]:
        print("  flag %s %s (since %s)" % (f["kind"], f["world"], f["first_seen"]))


def liquidity(ledger_root, world, now, read_events=None):
    """{item: true sales in the 24 h before now} from the ledger, for the liquidity slice (thread 07: slices only)"""
    if read_events is None:
        if ledger_through(ledger_root, world) is None: return None
        from salesledger import ledger
        read_events = lambda w, a, b: ledger.read(ledger_root, w, since=a, until=b, count="best")
    out = {}
    for e in read_events(world, now - 86400, now):
        if e.get("i"): out[e["i"]] = out.get(e["i"], 0) + 1
    return out


def summary_before(archive, rel, t):
    """(commit, rows) of the summary file as published before unix time t, from the archive's git history"""
    sha = subprocess.run(["git", "-C", archive, "log", "-1", "--format=%H", "--before=@%d" % int(t), "HEAD", "--", rel],
                         capture_output=True, text=True, check=True).stdout.strip()
    if not sha: raise ValueError("no %s before %s in the archive history" % (rel, _stamp(t)))
    body = subprocess.run(["git", "-C", archive, "show", "%s:%s" % (sha, rel)], capture_output=True, check=True).stdout
    return sha, json.loads(body).get("rows") or []


def true_sales_counter(ledger_root, world, lo, hi, read_events=None):
    """true24(item, t0): sales ledger sales of the item in the 24 hours before t0, or None when the ledger is off or has
    not processed that time"""
    thru = ledger_through(ledger_root, world) if ledger_root else None
    if read_events is None:
        if thru is None: return lambda i, t0: None
        from salesledger import ledger
        read_events = lambda w, a, b: ledger.read(ledger_root, w, since=a, until=b, count="best")
    ev = {}
    for e in read_events(world, lo - 86400, hi):
        t = e.get("fs") or e.get("t")
        if e.get("i") and t: ev.setdefault(e["i"].lower(), []).append(t)
    return lambda i, t0: None if thru is not None and thru < t0 else sum(1 for t in ev.get(i.lower(), ()) if t0 - 86400 < t <= t0)


def seal_deal_days(store, vault, now, cfg, before, true24_for=None):
    """seal each world's finished deal days not yet sealed (oldest first; stops at the first day the vault lacks, so a
    late vault day is sealed the next night instead of being skipped; only a day about to leave the catch-up window is
    passed over, and the report flags it as not sealed). before(world, t) -> (commit, summary rows)."""
    out = []
    for world, _ in WORLDS:
        todo = deals_to_seal(store, world, _day(now), cfg)
        for n, day in enumerate(todo):
            prev = RD._nx(day, -1)
            L = vault.world(world, [prev, day])
            if L is None:
                if n == 0 and len(todo) == cfg["deals"]["catch_up_days"]:   # about to leave the catch-up window: the
                    out.append((world, day, "the scan vault never held it: left unsealed (flagged)")); continue   # report flags it
                out.append((world, day, "waiting for the scan vault")); break
            commit, rows = before(world, RD._t(day))
            t24 = true24_for(world, RD._t(day), RD._t(day) + RD.DAY) if true24_for else None
            deals = RD.find_deals(world, day, rows, L, cfg["deals"], t24)
            k = seal_deals(store, world, day, deals, {"vault_days": [prev, day], "summary_commit": commit}, cfg, now)
            out.append((world, day, "%d deals sealed" % len(deals) if k else "already sealed"))
    return out


def rehearse(store, tag, now, fail=False):
    """synthetic records through the real store, under archive/resale-rehearsal/<tag>/ (never read by the nightly job,
    whose files are all under archive/resale/): overlapping seals of both worlds, a rerun, a second day, scoring,
    deals, a report and a full read-back. Counts only in the log. Returns 0 when every expectation holds; 1 when one
    does not, or when fail=True (a deliberate failure, to show it reaches the QA outcome watch)."""
    global PRE
    import threading, tempfile
    tag = re.sub(r"[^A-Za-z0-9_-]", "", tag)[:40]
    PRE = "archive/resale-rehearsal/%s/" % tag
    store.claims.scope("rehearsal/" + tag)          # claims of a rehearsal live apart from the nightly job's
    cfg = load_config()
    rows = [{"item": "Rehearsal item %d" % i, "cat": "Use", "kind": "sale", "basis": "24h", "typ": 1000 + i, "salesN": 50} for i in range(12)]
    summ = lambda w, t: {"at": t * 1000 - 60000, "world": w, "rows": rows}
    bad = []
    def expect(cond, what):
        print(("  ok    " if cond else "  FAIL  ") + what, flush=True)
        if not cond: bad.append(what)
    t0 = now - now % 86400 + 3600           # 01:00 UTC today
    # 1. two overlapping runs per world: both list the store before either writes
    gate = threading.Barrier(4); real_ls = store.ls
    def ls_then_wait(prefix):
        out = real_ls(prefix)
        if prefix.startswith("pred/") and threading.current_thread().name.startswith("seal"):
            try: gate.wait(timeout=60)
            except threading.BrokenBarrierError: pass
        return out
    store.ls = ls_then_wait
    errs = []
    def run(w, dt):
        try: seal(store, w, summ(w, t0), t0 + dt, {"file": "rehearsal"}, cfg)
        except Exception as e: errs.append(type(e).__name__)
    ts = [threading.Thread(target=run, args=(w, dt), name="seal-%s-%d" % (w, dt)) for w in ("Windia", "Zenith") for dt in (0, 1)]
    [t.start() for t in ts]; [t.join() for t in ts]
    store.ls = real_ls
    expect(not errs, "overlapping seals ran without errors (%d errors)" % len(errs))
    for w, _ in WORLDS:
        days = by_day(store.ls("pred/%s/" % w), "pred")
        a = authority(store, "pred", w, _day(t0), days.get(_day(t0), []))
        expect(len(days.get(_day(t0), [])) == 1 and a["key"] and a["claimed"] and not a["dups"] and not a["invalid"],
               "%s: two overlapping runs left %d file in R2 and one claim: the second writer was refused" % (w, len(days.get(_day(t0), []))))
        expect(seal(store, w, summ(w, t0 + 60), t0 + 60, {"file": "rehearsal"}, cfg) is None, "%s: a later run the same day writes nothing" % w)
        k2 = seal(store, w, summ(w, t0 + 86400), t0 + 86400, {"file": "rehearsal"}, cfg)
        expect(bool(k2) and (store.read(k2)["prev"] or {}).get("key") == a["key"], "%s: the next day chains to the authoritative file" % w)
        # a writer that goes around the claim (a planted extra file for the first day): never counted, always flagged
        extra = {"schema": SCHEMA_PRED, "world": w, "at": t0 + 30, "rows": [], "planted": True}
        store.write_once("%spred/%s/%s-%s.json.gz.enc" % (PRE, w, _stamp(t0 + 30), _sha(extra)[:10]), extra)
    # 2. scoring with a synthetic ledger: every item sells at its typical an hour after the seal
    led = tempfile.mkdtemp(prefix="resale-rehearsal-")
    end = t0 + 86400 + 4 * 86400
    with open(os.path.join(led, "checkpoint.json"), "w") as f: json.dump({"t": end, "state": {w: "%d-x" % end for w, _ in WORLDS}}, f)
    for w, _ in WORLDS:
        os.makedirs(os.path.join(led, w)); days = {}
        for j in range(-1, 7):
            d = _day(t0 + j * 86400); days[d] = {"closed": True, "records": 1, "sold": 1}
            os.makedirs(os.path.join(led, w, d[:7]), exist_ok=True); open(os.path.join(led, w, d[:7], d + ".jsonl.gz"), "wb").close()
        with open(os.path.join(led, w, "index.json"), "w") as f: json.dump({"days": days}, f)
    evs = [{"i": r["item"], "p": r["typ"], "q": 1, "fs": t + 3600, "t": t + 3600, "e": "%s-%d" % (r["item"], t)} for r in rows for t in (t0, t0 + 86400)]
    st = score(store, led, end, lambda w, lo, hi: evs)
    expect(st["scored"] == 4 and st["missing"] == 0, "scored 4 authoritative files (2 days x 2 worlds), the extra files never")
    expect(score(store, led, end + 60, lambda w, lo, hi: evs)["scored"] == 0, "a second scoring pass scores nothing again")
    # 3. deals: one synthetic deal day per world, scored from a synthetic vault
    dday = _day(t0)
    V = {RD._nx(dday, j): [] for j in range(-1, 4)}
    V[dday] = [{"r": {"s": "rehearsal seller %d" % n, "i": rows[0]["item"], "p": 1000, "t": t0 + 600 * n, "so": 1}} for n in range(4)] + \
              [{"r": {"s": "rehearsal dealer", "i": rows[0]["item"], "p": 500, "t": t0 + 5000, "w": w}} for w in ("Windia", "Zenith")]
    V[RD._nx(dday, 1)] = [{"r": {"s": "rehearsal buyer", "i": rows[0]["item"], "p": 990, "t": t0 + 86400 + 100, "so": 1, "w": w}} for w in ("Windia", "Zenith")]
    vault = Vault({r["item"].lower(): r["cat"] for r in rows}, V)
    sealed = seal_deal_days(store, vault, t0 + 86400 + 16 * 3600, dict(cfg, deals=dict(cfg["deals"], catch_up_days=1)), lambda w, t: ("rehearsal", rows))
    expect(len([x for x in sealed if "deals sealed" in x[2]]) == 2, "deal days sealed for both worlds")
    sd = score_deals(store, vault, t0 + 86400 + 72 * 3600 + 3 * 3600 + 86400)
    expect(sd["scored"] == 2, "deal days scored for both worlds")
    # 4. the report and a full read-back of everything in R2
    rep, new = build_report(store, end + 120, cfg, None, led)
    k = write_report(store, rep)
    expect(store.read(k) == json.loads(_canon(rep)), "the report reads back from R2")
    expect(sum(1 for f in rep["flags"] if f["kind"] == "duplicate-run") == 2 and not [f for f in rep["flags"] if f["kind"] in ("unclaimed-file", "duplicate-score", "invalid-file", "chain")],
           "the report flags the two planted files (one per world) beside the claimed ones, and no other file problem")
    n, probs = check(store)
    expect(n > 0 and len(probs) == 2 and all(p.startswith("duplicate pred") for p in probs),
           "read back %d files and their claims: the only problems are the two planted files" % n)
    print("rehearsal files under %s: %d" % (PRE, len(store.ls(""))), flush=True)
    if fail: print("deliberate failure requested: exit 1, so the QA outcome watch should list this job", flush=True)
    return 1 if bad or fail else 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("cmd", choices=("seal", "score", "report", "check", "run", "rehearse"))
    ap.add_argument("archive", nargs="?")
    ap.add_argument("--local", help="a folder instead of Cloudflare R2 (tests, offline trials)")
    ap.add_argument("--now", type=int, help="pretend time (unix seconds), offline trials only")
    ap.add_argument("--config", default=CONFIG)
    ap.add_argument("--tag", default="local", help="rehearse: a name for this rehearsal's folder (the workflow passes its run id)")
    ap.add_argument("--fail", action="store_true", help="rehearse: exit 1 at the end on purpose (shows the failure reaches the QA watch)")
    ap.add_argument("--vault-local", help="with --local: a folder of <day>.jsonl scan-vault records instead of the real vault")
    a = ap.parse_args(argv)
    if a.now and not a.local: ap.error("--now is for offline trials (--local) only")
    if a.vault_local and not a.local: ap.error("--vault-local is for offline trials (--local) only")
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

    ledger_root = os.path.join(a.archive, "data", "ledger") if a.archive else None

    def do_seal():
        commit = os.popen("git -C '%s' rev-parse HEAD 2>/dev/null" % a.archive).read().strip() or None
        for world, rel in WORLDS:
            with open(os.path.join(a.archive, rel)) as f: summ = json.load(f)
            liq = liquidity(ledger_root, world, now)
            k = seal(store, world, summ, now, {"file": rel, "archive_commit": commit}, cfg, liq=liq)
            print(("sealed %s: %d rows" % (world, len(summ.get("rows") or []))) if k else "%s: already sealed today, nothing written" % world)

    def do_score():
        st = score(store, ledger_root, now)
        print("scored %(scored)d, pending %(pending)d, missing %(missing)d" % st)

    vault = []

    def get_vault():
        if not vault:
            with open(os.path.join(a.archive, WORLDS[0][1])) as f: rows = json.load(f).get("rows") or []
            cats = {r["item"].lower(): r.get("cat") for r in rows if isinstance(r, dict) and r.get("item")}
            days = None
            if a.vault_local:
                days = {}
                for fn in os.listdir(a.vault_local):
                    if fn.endswith(".jsonl"):
                        with open(os.path.join(a.vault_local, fn)) as f: days[fn[:-6]] = [json.loads(x) for x in f if x.strip()]
            vault.append(Vault(cats, days))
        return vault[0]

    def do_deals():
        rel = dict(WORLDS)
        for world, day, what in seal_deal_days(store, get_vault(), now, cfg, lambda w, t: summary_before(a.archive, rel[w], t),
                                               lambda w, lo, hi: true_sales_counter(ledger_root, w, lo, hi)):
            print("deals %s %s: %s" % (world, day, what))

    def do_deal_scores():
        st = score_deals(store, get_vault(), now)
        print("deals scored %(scored)d, pending %(pending)d, missing %(missing)d" % st)

    def do_report():
        rep, new = build_report(store, now, cfg, last_report(store, now), ledger_root)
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
    deals_on = not a.local or a.vault_local       # offline trials without a vault folder leave the deal stages out
    if a.local and not a.vault_local and a.cmd in ("seal", "score", "run"): print("deals: no vault folder given (offline trial), left out")
    if a.cmd in ("seal", "run") and deals_on: stage("deals", do_deals)
    if a.cmd in ("score", "run") and deals_on: stage("deal scores", do_deal_scores)
    if a.cmd in ("report", "run"): stage("report", do_report)
    if a.cmd == "check": stage("check", do_check)
    if a.cmd == "rehearse": stage("rehearse", lambda: rehearse(store, a.tag, now, a.fail))
    return code


if __name__ == "__main__":
    sys.exit(main())
