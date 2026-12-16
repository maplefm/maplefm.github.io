"""Accounts store backup and restore (Dec 14 2026). NOT ACTIVATED: nothing here reads or writes a production store.

This is the library and its rules. It works against two small interfaces, a key-value store and a place to keep
backups, and the tests drive it with in-memory stand-ins and made-up data. Connecting it to the real namespace and a
real bucket is a separate, approved step: see `activate()` at the bottom, which refuses.

What a backup is
  backups/<id>/part-00001.jsonl.gz ...   records, one JSON object per line, sorted by key, at most PART records each
  backups/<id>/manifest.json             written last; without it the export never happened
  LATEST.json                            names the newest backup that verified and looked normal; moved last of all

What it guarantees, and what it does not
  A listing of a live key-value store is not a snapshot. Keys can be added, changed or removed while it is read.
  So: every key that existed for the whole export window is in the backup, with a value read at some moment inside
  that window. Keys that came or went during the window are counted in the manifest. Two records that depend on
  each other may be a few seconds apart. Relationship checks at restore time exist for exactly that reason.

Rules that cannot be switched off
  1. restore() verifies the whole backup itself before it writes anything. A backup that fails any check causes zero
     writes. The caller cannot skip this.
  2. restore() works from the bytes it verified, held in memory. A backup that changes afterwards changes nothing.
  3. Short-lived security state is never exported and never restored: one-time codes, counters, cooldown flags.
  4. A record whose expiry has passed, or is about to, is never written back.
  5. Nothing is ever deleted from the target. Extra keys there are reported for a person.
"""
import io, os, re, json, gzip, time, base64, hashlib, calendar

FORMAT, VERSION = "clubfm-kv-backup", 2          # 2 (Stage 4): every field required, a "source" field, strict types
PART = 1000                  # records per part file
PAGE = 1000                  # the store's own maximum page size
EXPIRY_MARGIN = 300          # seconds: a record expiring this soon is treated as already gone
SUSPICIOUS_DROP = 0.10       # a durable family shrinking by more than this holds LATEST where it is
TRIES = 3

# ---- key families -------------------------------------------------------------------------------------------------
# class: what it is.  export: copied into a backup.  restore: written back by default.
# Built from the server's own code (every prefix it reads or writes), not from the live store, which was not opened.
DURABLE, SECRET, EPHEMERAL, DERIVED, UNKNOWN = "durable", "security", "ephemeral", "derived", "unknown"
FAMILIES = {
    # membership and account records
    "acct:": ("account", DURABLE), "char:": ("account", DURABLE),
    # scanner ownership. fm-inbox: ties a scanner's upload key to its owner: durable, and private
    "watcher:": ("scanner_ownership", DURABLE), "fm-inbox:": ("scanner_ownership", DURABLE),
    # Earn configuration and balances carried between weeks
    "earn:": ("earn", DURABLE), "ref:": ("earn", DURABLE), "refseen:": ("earn", DURABLE), "crewdays:": ("earn", DURABLE),
    "crewhold:": ("earn", DURABLE), "carry:": ("earn", DURABLE), "rollusd:": ("earn", DURABLE), "nxlock:": ("earn", DURABLE),
    "fmclaim:": ("earn", DURABLE), "fmusual:": ("earn", DURABLE),
    # watchlists and preferences
    "alerts:": ("watchlist", DURABLE), "settings:": ("preferences", DURABLE),
    # administrative settings
    "worlds:": ("admin", DURABLE), "twitch:": ("admin", DURABLE), "inbox:": ("admin", DURABLE), "ctl:": ("admin", DURABLE),
    "bot:": ("admin", DURABLE), "kofi:": ("admin", DURABLE), "kofi-log:": ("admin", DURABLE), "kofi-tx:": ("admin", DURABLE),
    "kofi-welcomed:": ("admin", DURABLE), "kofiweek:": ("admin", DURABLE), "kofi-rolewatch:": ("admin", DURABLE),
    "feed:": ("admin", DURABLE), "reddit:": ("admin", DURABLE),
    # durable business state
    "qrep:": ("business_state", DURABLE), "tb:": ("business_state", DURABLE), "mk:": ("business_state", DURABLE),
    "buyer:": ("business_state", DURABLE), "gone:": ("business_state", DURABLE), "zout:": ("business_state", DURABLE),
    "wd:": ("business_state", DURABLE), "sdm:": ("business_state", DURABLE), "weekly:": ("business_state", DURABLE),
    "stataudit:": ("business_state", DURABLE),
    # one-time codes and anything else that authenticates for a short while: never exported
    "code:": ("one_time_code", SECRET),
    # short-lived counters, cooldowns, dedupe marks and locks: never exported
    **{p: ("flag", EPHEMERAL) for p in (
        "wrongcnt:", "wrongdm:", "misscnt:", "qrepcnt:", "qrepdm:", "mkdm:", "mkc:", "alertdm:", "alertday:", "dm:", "dm-day:",
        "sdm-day:", "kofi-hour:", "tbseen:", "tbmin:", "tbuse:", "ghsched:", "hit:", "stats_sent:", "stats_blank:", "clubroles2",
        "morning:", "score:", "digest:", "dealfeed:", "rdraft:", "miss:", "wrong:", "tipimg:", "mshot:", "partnermkt:", "ip:")},
    # rebuilt by the server from other data: never exported
    **{p: ("derived", DERIVED) for p in ("snap:", "zfast:", "stats", "popular", "acctcount", "speed:", "data:", "build:", "quests:", "stream:")},
}
_PREFIXES = sorted(FAMILIES, key=len, reverse=True)


def family(key):
    """(prefix, purpose, class) for a key. A key that matches nothing is ("?", "unknown", UNKNOWN)."""
    for p in _PREFIXES:
        if key == p or key.startswith(p): return p, FAMILIES[p][0], FAMILIES[p][1]
    return "?", "unknown", UNKNOWN


# Stage 4 (Dec 15 2026): a key in a family this table does not name is NOT copied. Its value is never read. Stage 3
# copied such keys "so nothing is lost"; that collected member data nobody had looked at, and being sealed does not
# make collecting it right. Now an unknown key is counted (a count only, no name and no value), the run says so, and
# the monitor reports coverage as incomplete until a person adds the family to the table above as durable or not.
# A key whose name says sign-in or secret material is counted separately, so a leak of that kind stands out.
_STRONG = re.compile(r"sess(ion)?s?(?![a-z])|token|secret|\botp\b|nonce|csrf|passw(or)?d|cookie|auth|login|signin|credential", re.I)
_WHOLE = re.compile(r"(^|[:_\-.])(tok|code|codes|pw|key|keys|apikey|otp|pin)([:_\-.]|$)", re.I)
def looks_sensitive(key):
    fam = key.split(":", 1)[0] if ":" in key else key
    return bool(_STRONG.search(fam) or _WHOLE.search(fam))
def exported(cls): return cls == DURABLE                 # only families a person has classified as durable are ever read
def restorable(cls): return cls == DURABLE


MANIFEST_FIELDS = {"format", "version", "id", "status", "started", "finished", "records", "parts", "content_sha256", "families", "excluded",
                   "unknown_keys", "window", "consistency", "previous", "suspicious", "source"}
WINDOW_FIELDS = {"added", "removed", "changed", "vanished", "lapsed", "list_pages"}
PART_FIELDS = {"name", "records", "bytes", "sha256"}
CONSISTENCY = "not a point-in-time snapshot: see window"
EXCLUDED_KEYS = {SECRET, EPHEMERAL, DERIVED, UNKNOWN, "unknown_sensitive_name"}


class BackupInvalid(Exception):
    """The backup cannot be trusted. reason is one short word; nothing has been written when this is raised."""
    def __init__(self, reason, detail=""):
        super().__init__(f"{reason}: {detail}" if detail else reason); self.reason = reason


class ExportFailed(Exception):
    def __init__(self, reason, detail=""):
        super().__init__(f"{reason}: {detail}" if detail else reason); self.reason = reason


def _retry(fn, what, sleep=time.sleep):
    last = None
    for i in range(TRIES):
        try: return fn()
        except BackupInvalid: raise
        except Exception as e:
            last = e
            if i < TRIES - 1: sleep(0.5 * (i + 1))
    raise ExportFailed(what, type(last).__name__)


def _line(rec): return json.dumps(rec, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
def _sha(b): return hashlib.sha256(b).hexdigest()
def _now_iso(t): return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))


def _record(key, value, exp, meta):
    if isinstance(value, str): value = value.encode("utf-8")
    return {"k": key, "v": base64.b64encode(value).decode("ascii"), "exp": exp, "meta": meta}


def _list_all(store, sleep):
    """Every key the store lists, following the cursor until the store says the listing is complete. An empty page
    is not the end. Returns {name: (expiration or None, metadata or None)}."""
    out, cursor, pages = {}, None, 0
    while True:
        keys, cursor, complete = _retry(lambda c=cursor: store.list(c, PAGE), "list", sleep)
        pages += 1
        for e in keys: out[e["name"]] = (e.get("expiration"), e.get("metadata"))
        if complete: return out, pages
        if pages > 100000: raise ExportFailed("list", "the listing never completed")


def export(store, dest, now=None, backup_id=None, sleep=time.sleep, dry=False, source=None, checks=None, publish=None):
    """One export. Returns the manifest (and writes nothing when dry). Raises ExportFailed and leaves LATEST alone
    when anything goes wrong; a half-written backup has no manifest and is never used.

    Stage 6: `publish`, when given, is the only thing that moves LATEST. It is handed the pointer's bytes and must either
    store them or raise ExportFailed. The production side passes one that writes only if the pointer is still the one it
    read at the start (tools/kvbackup_cf.py); without it this function writes the pointer unconditionally, which is right
    for one process on its own bucket and not for two runs that can overlap. A destination that has `put_new` is asked
    to create every backup object with it, so an object that already exists is never written over."""
    t0 = time.time() if now is None else now
    bid = backup_id or time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(t0))
    base = f"backups/{bid}/"
    if not dry and dest.get(base + "manifest.json") is not None: raise ExportFailed("exists", bid)
    first, pages = _list_all(store, sleep)
    counts, excluded, recs, vanished = {}, {}, {}, 0
    for key in sorted(first):
        pre, purpose, cls = family(key)
        if not exported(cls):
            c = "unknown_sensitive_name" if cls == UNKNOWN and looks_sensitive(key) else cls
            excluded[c] = excluded.get(c, 0) + 1; continue          # counted; the value is never read
        val = _retry(lambda k=key: store.get(k), "get", sleep)
        if val is None: vanished += 1; continue          # expired or deleted between the listing and the read
        recs[key] = _record(key, val, first[key][0], first[key][1])
    # a second listing: what came, went or changed while the first pass was running
    second, _ = _list_all(store, sleep)
    added = [k for k in second if k not in first and exported(family(k)[2])]
    removed = [k for k in recs if k not in second]
    changed = [k for k in recs if k in second and (second[k][0], second[k][1]) != (first[k][0], first[k][1])]
    for key in sorted(added):
        val = _retry(lambda k=key: store.get(k), "get", sleep)
        if val is not None: recs[key] = _record(key, val, second[key][0], second[key][1])
    for key in changed:                                   # take the newer expiry and metadata, and the value that goes with them
        val = _retry(lambda k=key: store.get(k), "get", sleep)
        if val is not None: recs[key] = _record(key, val, second[key][0], second[key][1])
    for key in removed: recs.pop(key, None)               # gone by the end of the window: not part of this backup
    t1 = time.time() if now is None else now
    # Stage 3: a record the store still lists although its expiry has already passed (the store's listing can trail by a
    # moment) is treated as gone. Before this, one such record made the whole export fail its own verification.
    lapsed = [k for k, r in recs.items() if isinstance(r["exp"], int) and r["exp"] <= t1]
    for key in lapsed: recs.pop(key, None)
    keys = sorted(recs)
    for k in keys:
        pre, purpose, cls = family(k); counts[pre] = counts.get(pre, 0) + 1
    whole, parts, blobs = hashlib.sha256(), [], []
    for i in range(0, max(len(keys), 1), PART):
        chunk = keys[i:i + PART]
        text = "".join(_line(recs[k]) + "\n" for k in chunk)
        for k in chunk: whole.update((_line(recs[k]) + "\n").encode())
        buf = io.BytesIO()
        with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as g: g.write(text.encode())
        name = "part-%05d.jsonl.gz" % (len(parts) + 1)
        parts.append({"name": name, "records": len(chunk), "bytes": len(buf.getvalue()), "sha256": _sha(buf.getvalue())})
        blobs.append((name, buf.getvalue()))
    prev = latest(dest)
    man = {"format": FORMAT, "version": VERSION, "id": bid, "status": "complete", "started": _now_iso(t0), "finished": _now_iso(t1),
           "records": len(keys), "parts": parts, "content_sha256": whole.hexdigest(), "families": counts, "excluded": excluded,
           "unknown_keys": excluded.get(UNKNOWN, 0) + excluded.get("unknown_sensitive_name", 0),
           "window": {"added": len(added), "removed": len(removed), "changed": len(changed), "vanished": vanished, "lapsed": len(lapsed), "list_pages": pages},
           "consistency": CONSISTENCY, "previous": (prev or {}).get("id"), "source": source}
    man["suspicious"] = suspicious(prev, man) + [str(x)[:300] for x in (checks(man) if checks else [])]
    if dry: return man
    put = getattr(dest, "put_new", None) or dest.put
    for name, blob in blobs:
        _retry(lambda n=name, b=blob: put(base + n, b), "save_part", sleep)
    body = json.dumps(man, sort_keys=True, indent=1).encode()
    _retry(lambda: put(base + "manifest.json", body), "save_manifest", sleep)
    # verify what was actually stored, by reading it back, before anything points at it
    try: load_verified(dest, bid)
    except BackupInvalid as e: raise ExportFailed("verify_after_write", e.reason)
    if man["suspicious"]:
        return man                                         # kept, but LATEST stays on the last normal one until a person looks
    ptr = json.dumps({"id": bid, "manifest_sha256": _sha(body), "records": len(keys), "finished": man["finished"]}, sort_keys=True).encode()
    if publish is not None:
        publish(ptr)                                       # raises ExportFailed("superseded" | "publish", ...) when it does not store it
        return man
    try: _retry(lambda: dest.put("LATEST.json", ptr), "publish", sleep)
    except ExportFailed: raise ExportFailed("publish", "the backup is saved and verified but LATEST still names the one before")
    return man


def suspicious(prev, man):
    """Reasons this export looks wrong next to the last good one. Empty list = normal."""
    if not prev: return []
    out = []
    pf, nf = prev.get("families") or {}, man.get("families") or {}
    for pre, n in pf.items():
        if pre == "?" or family(pre)[2] != DURABLE: continue
        now_n = nf.get(pre, 0)
        # Stage 4: a family that existed and is gone is always a reason, however small it was. Below 5 a percentage means
        # nothing, so small families are judged on disappearing, not on shrinking.
        if now_n == 0: out.append(f"{pre} had {n} and now has none")
        elif n >= 5 and now_n < n * (1 - SUSPICIOUS_DROP): out.append(f"{pre} fell from {n} to {now_n}")
    if prev.get("records", 0) > 0 and man["records"] == 0: out.append(f"records fell from {prev['records']} to none")
    elif prev.get("records", 0) >= 20 and man["records"] < prev["records"] * (1 - SUSPICIOUS_DROP):
        out.append(f"records fell from {prev['records']} to {man['records']}")
    if prev.get("source") != man.get("source"): out.append("the source is not the one the last backup came from")
    return out


def latest(dest):
    """The manifest LATEST points at, or None. Never raises: a broken pointer is the same as no pointer."""
    try:
        p = json.loads(dest.get("LATEST.json").decode())
        raw = dest.get(f"backups/{p['id']}/manifest.json")
        if _sha(raw) != p["manifest_sha256"]: return None
        return json.loads(raw.decode())
    except Exception: return None


_ID = re.compile(r"^[0-9A-Za-z_.-]{1,64}$")
_HEX64 = re.compile(r"^[0-9a-f]{64}$")
_TIME = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")

def _count(x): return type(x) is int and x >= 0            # an int and nothing that merely equals one: True is not 1 here

def _when(x):
    if type(x) is not str or not _TIME.match(x): return None
    try: return calendar.timegm(time.strptime(x, "%Y-%m-%dT%H:%M:%SZ"))
    except Exception: return None

def check_manifest(man, backup_id, now=None):
    """Every field this version writes must be there, of exactly the right type, and agree with the others.
    Returns (started, finished) as times. Raises BackupInvalid. Reads nothing and writes nothing."""
    bad = lambda why: BackupInvalid("manifest_invalid", why)
    if type(man) is not dict: raise bad("not an object")
    if type(man.get("format")) is not str or man["format"] != FORMAT: raise bad("format")
    v = man.get("version")
    if type(v) is not int: raise bad("version is not a whole number")
    if v != VERSION: raise BackupInvalid("version_unsupported", str(v))
    if type(man.get("status")) is not str or man["status"] != "complete": raise BackupInvalid("incomplete", str(man.get("status"))[:20])
    missing = sorted(MANIFEST_FIELDS - set(man)); extra = sorted(set(man) - MANIFEST_FIELDS)
    if missing: raise bad("missing field: " + missing[0])
    if extra: raise bad("unknown field")
    if type(man["id"]) is not str or not _ID.match(man["id"]) or man["id"] != backup_id: raise bad("id")
    started, finished = _when(man["started"]), _when(man["finished"])
    if started is None: raise bad("started")
    if finished is None: raise bad("finished")
    if finished < started: raise bad("finished before started")
    if finished - started > 6 * 3600: raise bad("took longer than a backup can")
    if now is not None and started > now + 600: raise bad("started in the future")
    if not _count(man["records"]): raise bad("records")
    if type(man["content_sha256"]) is not str or not _HEX64.match(man["content_sha256"]): raise bad("content_sha256")
    parts = man["parts"]
    if type(parts) is not list or not parts or len(parts) > 100000: raise bad("parts")
    total = 0
    for i, p in enumerate(parts):
        if type(p) is not dict or set(p) != PART_FIELDS or p["name"] != "part-%05d.jsonl.gz" % (i + 1) or not _count(p["records"]) or not _count(p["bytes"]) \
           or type(p["sha256"]) is not str or not _HEX64.match(p["sha256"]) or p["records"] > PART:
            raise bad("part entry")
        total += p["records"]
    if total != man["records"]: raise bad("parts do not add up to records")
    if len(parts) != max(1, -(-man["records"] // PART)): raise bad("wrong number of parts for the record count")
    fam = man["families"]
    if type(fam) is not dict or any(type(k) is not str or not _count(n) or n == 0 for k, n in fam.items()): raise bad("families")
    if any(k not in FAMILIES for k in fam): raise bad("families names a family this version does not know")
    if any(FAMILIES[k][1] != DURABLE for k in fam): raise bad("families counts records that are never exported")
    if sum(fam.values()) != man["records"]: raise bad("families do not add up to records")
    ex = man["excluded"]
    if type(ex) is not dict or any(k not in EXCLUDED_KEYS or not _count(n) for k, n in ex.items()): raise bad("excluded")
    if not _count(man["unknown_keys"]) or man["unknown_keys"] != ex.get(UNKNOWN, 0) + ex.get("unknown_sensitive_name", 0): raise bad("unknown_keys")
    w = man["window"]
    if type(w) is not dict or set(w) != WINDOW_FIELDS or any(not _count(x) for x in w.values()): raise bad("window")
    if man["consistency"] != CONSISTENCY: raise bad("consistency")
    if man["previous"] is not None and (type(man["previous"]) is not str or not _ID.match(man["previous"]) or man["previous"] == man["id"]): raise bad("previous")
    if type(man["suspicious"]) is not list or any(type(x) is not str or len(x) > 300 for x in man["suspicious"]) or len(man["suspicious"]) > 100: raise bad("suspicious")
    src = man["source"]
    if src is not None and (type(src) is not dict or set(src) != {"account", "namespace"} or any(type(x) is not str or not re.match(r"^[0-9a-f]{16}$", x) for x in src.values())): raise bad("source")
    return started, finished

def load_verified(dest, backup_id, now=None):
    """Reads a whole backup into memory and checks every part of it. Returns (manifest, records). Raises
    BackupInvalid, having touched nothing, if any check fails. This is the only way records leave a backup."""
    if not isinstance(backup_id, str) or not _ID.match(backup_id): raise BackupInvalid("bad_id")
    base = f"backups/{backup_id}/"
    raw = dest.get(base + "manifest.json")
    if raw is None: raise BackupInvalid("manifest_missing")
    try: man = json.loads(raw.decode("utf-8"))
    except Exception: raise BackupInvalid("manifest_invalid", "not JSON")
    started, finished = check_manifest(man, backup_id, now)
    parts = man["parts"]
    whole, recs, seen, last = hashlib.sha256(), [], set(), None
    for i, p in enumerate(parts):
        blob = dest.get(base + p["name"])
        if blob is None: raise BackupInvalid("part_missing", p["name"])
        if len(blob) != p["bytes"]: raise BackupInvalid("size", p["name"])
        if _sha(blob) != p["sha256"]: raise BackupInvalid("checksum", p["name"])
        try: text = gzip.decompress(blob).decode("utf-8")
        except Exception: raise BackupInvalid("truncated", p["name"])
        lines = text.split("\n")
        if lines and lines[-1] == "": lines.pop()
        else: raise BackupInvalid("truncated", p["name"] + " does not end cleanly")
        if len(lines) != p["records"]: raise BackupInvalid("count", p["name"])
        for ln in lines:
            try: r = json.loads(ln)
            except Exception: raise BackupInvalid("record_invalid", "not JSON")
            if not isinstance(r, dict) or set(r) != {"k", "v", "exp", "meta"} or not isinstance(r["k"], str) or not r["k"] or not isinstance(r["v"], str):
                raise BackupInvalid("record_invalid", "schema")
            if len(r["k"].encode("utf-8")) > 512: raise BackupInvalid("record_invalid", "key too long")
            try: base64.b64decode(r["v"], validate=True)
            except Exception: raise BackupInvalid("record_invalid", "value encoding")
            e = r["exp"]
            if e is not None and (isinstance(e, bool) or not isinstance(e, int) or e <= 0 or e < started - 60 or e > started + 20 * 366 * 86400):
                raise BackupInvalid("expiration_invalid", r["k"][:20])
            if r["meta"] is not None and (not isinstance(r["meta"], (dict, list, str, int, float)) or len(json.dumps(r["meta"])) > 1024):
                raise BackupInvalid("record_invalid", "metadata")
            if r["k"] in seen: raise BackupInvalid("duplicate_key", r["k"][:20])
            if last is not None and r["k"] < last: raise BackupInvalid("record_invalid", "not sorted")
            if _line(r) != ln: raise BackupInvalid("record_invalid", "not canonical")
            seen.add(r["k"]); last = r["k"]; whole.update((ln + "\n").encode()); recs.append(r)
    if len(recs) != man["records"]: raise BackupInvalid("count", "total")
    if whole.hexdigest() != man["content_sha256"]: raise BackupInvalid("checksum", "content")
    # what the manifest says about the content must be what the content is, not just add up on its own
    actual = {}
    for r in recs:
        pre, _, cls = family(r["k"])
        if not exported(cls): raise BackupInvalid("record_invalid", "a record of a kind that is never exported")
        actual[pre] = actual.get(pre, 0) + 1
    if actual != man["families"]: raise BackupInvalid("manifest_invalid", "families do not match the records")
    return man, recs


def _same(cur, r):
    """Is the target's record exactly what the backup holds: value, expiry and metadata."""
    if cur is None: return False, "missing"
    val, exp, meta = cur
    if isinstance(val, str): val = val.encode("utf-8")
    if base64.b64encode(val).decode("ascii") != r["v"]: return False, "value"
    if exp != r["exp"]: return False, "expiration"
    if meta != r["meta"]: return False, "metadata"
    return True, "same"


def restore(dest, backup_id, target, now=None, apply=False, families=None, limit=None, sleep=time.sleep):
    """Compares a verified backup with a target store and, only if apply=True, writes what differs.

    Returns a report. Always verifies first: an invalid backup raises BackupInvalid before the target is read for
    writing, and the report of a refused restore is never produced. `limit` stops after that many writes (used to
    rehearse an interrupted restore); run it again and it finishes."""
    now = time.time() if now is None else now
    man, recs = load_verified(dest, backup_id, now)          # raises: zero writes on any invalid backup
    rep = {"backup": backup_id, "applied": bool(apply), "inspected": 0, "written": 0, "same": 0, "would_write": 0,
           "skipped_expired": 0, "skipped_expiring": 0, "skipped_family": 0, "manual": [], "why": {"missing": 0, "value": 0, "expiration": 0, "metadata": 0},
           "target_only": 0, "interrupted": False, "relationships": None}
    in_backup = set()
    for r in recs:
        rep["inspected"] += 1; in_backup.add(r["k"])
        pre, purpose, cls = family(r["k"])
        if families is not None and pre not in families: rep["skipped_family"] += 1; continue
        if not restorable(cls): rep["skipped_family"] += 1; continue          # cannot happen in a verified backup; kept as a second lock
        if r["exp"] is not None:
            if r["exp"] <= now: rep["skipped_expired"] += 1; continue            # it was meant to lapse; it stays gone
            if r["exp"] <= now + EXPIRY_MARGIN: rep["skipped_expiring"] += 1; continue
        cur = _retry(lambda k=r["k"]: target.get_full(k), "target_get", sleep)
        ok, why = _same(cur, r)
        if ok: rep["same"] += 1; continue
        rep["why"][why] += 1
        if not apply: rep["would_write"] += 1; continue
        if limit is not None and rep["written"] >= limit: rep["interrupted"] = True; break
        _retry(lambda r=r: target.put(r["k"], base64.b64decode(r["v"]), r["exp"], r["meta"]), "target_put", sleep)
        rep["written"] += 1
    # keys the target has in durable families that the backup does not: never deleted, only counted
    tkeys, _ = _list_all(target, sleep)
    rep["target_only"] = sum(1 for k in tkeys if k not in in_backup and family(k)[2] == DURABLE)
    if rep["target_only"]: rep["manual"].append({"count": rep["target_only"], "why": "the target has durable keys this backup does not: newer than the backup, or deleted on purpose. Nothing was removed"})
    rep["manual_count"] = len(rep["manual"])
    rep["relationships"] = relationships(target, sleep) if apply and not rep["interrupted"] else None
    return rep


def relationships(store, sleep=time.sleep):
    """Counts links that point at nothing. A matching record count does not prove a restore worked; this does more.
    watcher:<id> must name an account that exists, and every scanner an account lists must have its watcher record."""
    keys, _ = _list_all(store, sleep)
    accts = {k[5:] for k in keys if k.startswith("acct:")}
    orphans = missing = 0
    for k in keys:
        if not k.startswith("watcher:"): continue
        try: owner = json.loads(store.get(k)).get("owner")
        except Exception: owner = None
        if owner not in accts: orphans += 1
    for a in accts:
        try: ws = json.loads(store.get("acct:" + a)).get("watchers") or []
        except Exception: ws = []
        missing += sum(1 for w in ws if ("watcher:" + str(w)) not in keys)
    return {"accounts": len(accts), "scanner_links_without_account": orphans, "account_scanners_without_link": missing}


def prune(dest, keep_daily=30, keep_monthly=12):
    """Removes old backups by the retention policy. Never removes the one LATEST names, nor the newest valid one,
    nor an incomplete folder younger than a day (it may still be being written)."""
    ptr = None
    try: ptr = json.loads(dest.get("LATEST.json").decode())["id"]
    except Exception: pass
    # Stage 3: pruning deletes, so it first proves there is a good backup to fall back on. If the published backup
    # cannot be verified right now, nothing at all is removed.
    if not ptr: return []
    try: load_verified(dest, ptr)
    except BackupInvalid: return []
    ids = sorted({n.split("/")[1] for n in dest.list("backups/") if n.count("/") >= 2})
    complete = [i for i in ids if dest.get(f"backups/{i}/manifest.json") is not None]
    keep = set(complete[-keep_daily:]) | ({ptr} if ptr else set())
    months = {}
    for i in complete: months[i[:6]] = i                   # the last backup of each month
    keep |= set(sorted(months.values())[-keep_monthly:])
    removed = []
    for i in ids:
        if i in keep: continue
        if i not in complete and i >= time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(time.time() - 86400)): continue
        for n in dest.list(f"backups/{i}/"): dest.delete(n)
        removed.append(i)
    return removed


def coverage(man, baseline):
    """Does this backup hold what an approved baseline says the store must hold. Returns (state, reasons).
    state is "verified", "incomplete" or "unverified" (no baseline has been approved). Never guesses a number."""
    if baseline is None: return "unverified", ["no baseline has been approved"]
    why = []
    if type(baseline) is not dict or set(baseline) != {"source", "min_records", "families", "approved"}: return "incomplete", ["the baseline is not in the approved form"]
    if type(baseline["approved"]) is not str or not baseline["approved"].strip(): why.append("the baseline has not been approved by a person")
    if baseline["source"] != man.get("source") or man.get("source") is None: why.append("the source is not the approved one")
    if not _count(baseline["min_records"]) or baseline["min_records"] < 1: why.append("the baseline has no minimum record count")
    elif man["records"] < baseline["min_records"]: why.append("fewer records than the approved minimum")
    fam = baseline["families"] if type(baseline["families"]) is dict else {}
    if not fam: why.append("the baseline names no family")
    for pre, least in fam.items():
        if pre not in FAMILIES or FAMILIES[pre][1] != DURABLE or not _count(least) or least < 1: why.append("the baseline names a family or a minimum that is not valid")
        elif man["families"].get(pre, 0) < least: why.append(f"{pre} is below its approved minimum")
    if man["unknown_keys"]: why.append(f"{man['unknown_keys']} keys in families nobody has classified were not copied")
    return ("incomplete" if why else "verified"), why


def freshness(dest, now=None, max_age_h=30, baseline=None, production=False, allow_empty=False):
    """For monitoring. Five separate answers, and "ok" only when every one that applies is good:
         integrity   the published backup verifies end to end
         fresh       it is under max_age_h old
         source      it came from the approved store ("match", "mismatch", or "unknown" with no baseline)
         coverage    "verified", "incomplete", or "unverified" when no baseline has been approved
         restore     "not rehearsed": this function cannot know, and never says ready
       A production backup is never ok without an approved baseline. An empty backup is never ok unless the caller
       says an empty store is expected."""
    now = time.time() if now is None else now
    out = {"ok": False, "integrity": False, "fresh": False, "source": "unknown", "coverage": "unverified", "restore": "not rehearsed"}
    man = latest(dest)
    if not man: out["why"] = "no published backup"; return out
    try: man, recs = load_verified(dest, man.get("id") if isinstance(man, dict) else None)
    except BackupInvalid as e: out["why"] = "the published backup does not verify: " + e.reason; return out
    out["integrity"] = True
    age = (now - _when(man["finished"])) / 3600
    out.update({"fresh": 0 <= age <= max_age_h or (-0.2 < age < 0), "age_h": round(age, 1), "id": man["id"], "records": man["records"]})
    state, reasons = coverage(man, baseline)
    out["coverage"] = state; out["unclassified_keys"] = man["unknown_keys"]
    if baseline is not None: out["source"] = "match" if isinstance(baseline, dict) and baseline.get("source") == man.get("source") and man.get("source") is not None else "mismatch"
    why = []
    if not out["fresh"]: why.append("stale")
    if man["records"] == 0 and not allow_empty: why.append("the backup is empty")
    if production and state != "verified": why.append("coverage " + state + ": " + reasons[0])
    if not production and baseline is not None and state != "verified": why.append("coverage " + state + ": " + reasons[0])
    out["ok"] = not why
    out["why"] = "fresh" + (" and verified" if state == "verified" else ", coverage unverified") if not why else "; ".join(why)
    return out


def activate():
    """Connecting this to the production namespace and a real bucket is not done and not allowed from here."""
    raise SystemExit("kvbackup: not activated. No production store is configured, by design. See the review package.")


if __name__ == "__main__":
    activate()
