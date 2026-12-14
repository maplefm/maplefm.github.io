"""Game file availability monitor (Dec 14 2026). Read only.

Asks maplestory.io, the one permitted game data source, two things: which Classic World (region MCW) data versions it
lists, and whether the things the newest patch added (tools/gamepatch.json: its new equipment, monsters and maps) can
be found in the newest version yet. It records every check, keeps the last answer it could trust, and writes one
internal event when something meaningful changes. It never applies game data, never posts anywhere and never decides
anything: the daily builds pick a new version up by themselves, and a person decides the rest.

  python3 tools/gamefiles.py STATE.json [--patch tools/gamepatch.json] [--dry-run] [--force] [--show]

  --dry-run   do the check and print what would be recorded; write nothing
  --force     check even if this two hour slot already has a finished check
  --show      print the saved state for the owner (times in Eastern) and exit

GAMEFILES_SHADOW=1 (the default) marks every event "shadow": recorded, never sent anywhere. Nothing in this file sends
anything in either mode; the flag is what a later notifier must respect.

Exit codes: 0 checked (changed or not) or skipped as a duplicate, 3 the source could not be read, 4 bad arguments.
"""
import os, re, sys, json, time, hashlib, datetime, urllib.request, urllib.parse, urllib.error

API = "https://maplestory.io/api"
UA = {"User-Agent": "maplefm.gg game file monitor (+https://maplefm.gg)"}
SLOT_HOURS = 2            # one check per two hour slot, whatever starts it
TIMEOUT = 20              # seconds per request
TRIES = 3                 # per request, with a growing wait
MAX_REQUESTS = 40         # hard ceiling per run
FAIL_STREAK = 3           # unreadable checks in a row before an event says so
KEEP_RUNS, KEEP_EVENTS, KEEP_KEYS = 60, 50, 200
CONTROL = ("item", "Pan Lid")   # exists in every Classic World data set: proves the search itself works
SCHEMA = 1


class Unavailable(Exception):
    """The source did not give an answer that can be trusted (down, slow, malformed or empty)."""
    def __init__(self, category, detail=""):
        super().__init__(f"{category}: {detail}")
        self.category = category


def utc(t=None):
    return datetime.datetime.fromtimestamp(time.time() if t is None else t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def eastern(iso):
    """An owner-facing time. Eastern, worked out without a time zone database (not always installed on runners)."""
    try: t = datetime.datetime.strptime(iso, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc)
    except Exception: return str(iso)
    y = t.year
    def nth_sunday(month, n):
        d = datetime.datetime(y, month, 1, tzinfo=datetime.timezone.utc)
        return d + datetime.timedelta(days=(6 - d.weekday()) % 7 + 7 * (n - 1))
    dst = nth_sunday(3, 2).replace(hour=7) <= t < nth_sunday(11, 1).replace(hour=6)
    loc = t + datetime.timedelta(hours=-4 if dst else -5)
    return loc.strftime("%b %-d, %-I:%M %p") + " Eastern"


def slot_of(t=None):
    t = time.time() if t is None else t
    d = datetime.datetime.fromtimestamp(t, datetime.timezone.utc)
    return d.strftime("%Y-%m-%dT") + "%02d" % (d.hour - d.hour % SLOT_HOURS)


class Http:
    """Bounded, counted requests. 404 and an empty list are answers; a timeout, a 5xx or bad JSON is not."""
    def __init__(self, sleep=time.sleep):
        self.n = 0; self.retries = 0; self.sleep = sleep

    def get(self, url):
        last = None
        for i in range(TRIES):
            if self.n >= MAX_REQUESTS: raise Unavailable("request_limit", "too many requests in one run")
            self.n += 1
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=TIMEOUT) as r:
                    raw = r.read(4_000_000)
                try: return json.loads(raw.decode("utf-8"))
                except Exception: raise Unavailable("malformed", "not JSON")
            except Unavailable: raise
            except urllib.error.HTTPError as e:
                if e.code == 404: return None
                last = Unavailable("http_%d" % e.code, url.split("?")[0])
                if e.code < 500 and e.code != 429: raise last
            except Exception as e:
                last = Unavailable("timeout" if "timed out" in str(e).lower() else "network", type(e).__name__)
            if i < TRIES - 1:
                self.retries += 1; self.sleep(2 + 3 * i)
        raise last


def _num(v):
    return tuple(int(x) for x in v.split("."))


def read_versions(http):
    listing = http.get(API + "/wz")
    if not isinstance(listing, list) or not listing: raise Unavailable("empty" if listing in ([], None) else "malformed", "version list")
    if not all(isinstance(x, dict) for x in listing): raise Unavailable("malformed", "version list entries")
    if not any("region" in x and "mapleVersionId" in x for x in listing): raise Unavailable("malformed", "version list fields")
    vs = {str(x.get("mapleVersionId") or "") for x in listing if x.get("region") == "MCW" and x.get("isReady") is not False}
    vs = sorted({v for v in vs if re.fullmatch(r"\d+(\.\d+)*", v)}, key=_num)   # test server sets (CBT2) are not versions
    if not vs: raise Unavailable("empty", "no Classic World version listed")
    return vs


def find(http, kind, name, ver):
    """True or False when the source answered, raising Unavailable when it did not."""
    got = http.get(f"{API}/MCW/{ver}/{kind}?searchFor={urllib.parse.quote(name)}&count=20")
    if got is None: return False
    if not isinstance(got, list) or not all(isinstance(x, dict) for x in got): raise Unavailable("malformed", f"{kind} search")
    want = name.strip().lower()
    return any(str(x.get("name") or "").strip().lower() == want for x in got)


def probes_from(patch_path):
    """What to look for, from the newest patch in the patch record: never a list typed in here."""
    try: g = json.load(open(patch_path, encoding="utf-8"))
    except Exception as e: raise Unavailable("patch_record", type(e).__name__)
    ps = [p for p in (g.get("patches") or []) if isinstance(p, dict) and re.fullmatch(r"\d+(\.\d+)*", str(p.get("version") or ""))]
    if not ps: raise Unavailable("patch_record", "no patch listed")
    p = max(ps, key=lambda p: _num(str(p["version"])))
    out = []
    for nm in (p.get("equipment") or {}): out.append(("item", str(nm)))
    for nm in (p.get("mobs_new") or {}): out.append(("mob", str(nm)))
    for nm in (p.get("maps_new") or []): out.append(("map", str(nm)))
    return str(p["version"]), out[:25]


def observe(http, patch_path):
    """One reading of the source. Raises Unavailable when nothing can be trusted; otherwise the versions are always
    known, and each probe is True, False or None (None = that one request failed, so it stays unknown)."""
    versions = read_versions(http)
    newest = versions[-1]
    patch, probes = probes_from(patch_path)
    if not find(http, CONTROL[0], CONTROL[1], newest):
        raise Unavailable("empty", "the search finds nothing at all, even a known item")
    res, errs = {}, []
    for kind, name in probes:
        key = f"{kind}:{name}"
        try: res[key] = find(http, kind, name, newest)
        except Unavailable as e:
            res[key] = None; errs.append(e.category)
            if e.category == "request_limit": break
    for kind, name in probes: res.setdefault(f"{kind}:{name}", None)
    return {"versions": versions, "newest": newest, "patch": patch, "probes": res}, errs


def diff(old, new):
    """Meaningful changes between the last trusted answer and this one. Unknown (None) probes change nothing."""
    ch = []
    ov, nv = set(old.get("versions") or []), set(new.get("versions") or [])
    for v in sorted(nv - ov, key=_num): ch.append(("version_added", v))
    for v in sorted(ov - nv, key=_num): ch.append(("version_removed", v))
    same_target = old.get("newest") == new.get("newest") and old.get("patch") == new.get("patch")
    op = old.get("probes") or {}
    for k, v in sorted((new.get("probes") or {}).items()):
        if v is None or k not in op: continue          # unknown now, or a probe the patch record just added: no event
        was = op.get(k)
        if was is None: continue
        if v and not was: ch.append(("probe_available", k))
        elif was and not v and same_target: ch.append(("probe_lost", k))
    return ch


def merged(old, new):
    """The new trusted answer: this reading, with any probe it could not read kept from the last one."""
    out = dict(new); pr = dict(new.get("probes") or {})
    for k, v in pr.items():
        if v is None: pr[k] = (old.get("probes") or {}).get(k) if old.get("newest") == new.get("newest") else None
    out["probes"] = pr
    return out


def fresh_state():
    return {"schema": SCHEMA, "rev": 0, "baseline_at": None, "last_good": None, "fails": 0, "fail_since": None,
            "events": [], "event_keys": [], "runs": []}


def load_state(path):
    """(state, note). A missing file is a first run. A file that cannot be read or is not ours is set aside, never
    trusted and never silently overwritten."""
    if not os.path.exists(path): return fresh_state(), "missing"
    try:
        st = json.load(open(path, encoding="utf-8"))
        if not isinstance(st, dict) or st.get("schema") != SCHEMA or not isinstance(st.get("runs"), list) \
           or not isinstance(st.get("events"), list) or not isinstance(st.get("event_keys"), list): raise ValueError("shape")
        lg = st.get("last_good")
        if lg is not None and not (isinstance(lg, dict) and isinstance(lg.get("obs"), dict) and isinstance(lg["obs"].get("versions"), list)): raise ValueError("last_good")
        return st, "ok"
    except Exception:
        return fresh_state(), "corrupt"


def save_state(path, st):
    tmp = path + ".tmp%d" % os.getpid()
    with open(tmp, "w", encoding="utf-8") as f: json.dump(st, f, indent=1, sort_keys=True)
    os.replace(tmp, path)


class Lock:
    """One check at a time against one state file on one machine. Across machines the workflow's concurrency group
    does the same job; this covers two processes that share a checkout."""
    def __init__(self, path):
        import tempfile
        # beside nothing that gets committed, and never deleted: removing a lock file while others wait on it
        # would hand each of them a different file to lock
        self.path = os.path.join(tempfile.gettempdir(), "gamefiles-%s.lock" % hashlib.sha256(os.path.abspath(path).encode()).hexdigest()[:16])
        self.f = None
    def __enter__(self):
        import fcntl
        self.f = open(self.path, "a"); fcntl.flock(self.f, fcntl.LOCK_EX); return self
    def __exit__(self, *a):
        import fcntl
        try: fcntl.flock(self.f, fcntl.LOCK_UN); self.f.close()
        except Exception: pass


def event(st, kind, detail, at, basis, shadow):
    """Adds one internal event unless the same change from the same starting point was already recorded."""
    key = hashlib.sha256(json.dumps([kind, detail, basis], sort_keys=True).encode()).hexdigest()[:16]
    if key in st["event_keys"]: return None
    ev = {"key": key, "at": at, "kind": kind, "detail": detail, "shadow": bool(shadow), "sent": False}
    st["events"] = (st["events"] + [ev])[-KEEP_EVENTS:]
    st["event_keys"] = (st["event_keys"] + [key])[-KEEP_KEYS:]
    return ev


def run(state_path, patch_path, http=None, now=None, dry=False, force=False, shadow=True, out=print):
    """One check. Returns (exit code, run record)."""
    http = http or Http()
    t0 = time.time() if now is None else now
    slot = slot_of(t0)
    with Lock(state_path):
        st, note = load_state(state_path)
        if note == "corrupt" and not dry:
            try: os.replace(state_path, state_path + ".corrupt")     # kept for a person to look at
            except Exception: pass
        done = [r for r in st["runs"] if r.get("slot") == slot and r.get("status") in ("succeeded", "changed")]
        attempt = 1 + sum(1 for r in st["runs"] if r.get("slot") == slot)
        rec = {"job": "gamefiles", "slot": slot, "run_id": f"gamefiles:{slot}:{attempt}", "attempt": attempt, "started": utc(t0),
               "intended": "read the Classic World version list and the newest patch's probes from maplestory.io",
               "commit": (os.environ.get("GITHUB_SHA") or "")[:12], "shadow": bool(shadow)}
        if done and not force:
            rec.update(status="skipped", verified="this slot already has a finished check", finished=utc(t0), duration_ms=0,
                       error=None, retries=0, intervention=False, evidence={"first": done[0].get("run_id")})
            out("gamefiles: skipped, slot %s already checked" % slot)
            return 0, rec                                        # nothing is written: a duplicate start leaves no trace to commit
        code, new_events = 0, []
        try:
            obs, errs = observe(http, patch_path)
            at = utc(t0)
            prev = st.get("last_good")
            if note == "corrupt":
                ev = event(st, "state_reset", "the saved state could not be read and was set aside; starting a new baseline", at, at, shadow)
                if ev: new_events.append(ev)
            if not prev:
                st["baseline_at"] = at; changes = []            # a first reading is a baseline, never news
                st["last_good"] = {"at": at, "obs": merged({}, obs)}
            else:
                changes = diff(prev["obs"], obs)
                for kind, what in changes:
                    ev = event(st, kind, what, at, prev["at"], shadow)
                    if ev: new_events.append(ev)
                st["last_good"] = {"at": at, "obs": merged(prev["obs"], obs)}
            if st.get("fails", 0) >= FAIL_STREAK:
                ev = event(st, "source_recovered", f"readable again after {st['fails']} failed checks", at, st.get("fail_since"), shadow)
                if ev: new_events.append(ev)
            st["fails"] = 0; st["fail_since"] = None
            unknown = sorted(k for k, v in obs["probes"].items() if v is None)
            found = sorted(k for k, v in st["last_good"]["obs"]["probes"].items() if v)
            rec.update(status="changed" if changes else "succeeded",
                       verified=("partial: %d of %d probes could not be read" % (len(unknown), len(obs["probes"]))) if unknown else "version list and every probe read",
                       partial=bool(unknown), error=(sorted(set(errs))[0] if errs else None),
                       evidence={"versions": obs["versions"], "newest": obs["newest"], "patch": obs["patch"], "probes": len(obs["probes"]),
                                 "found": found, "unknown": unknown, "changes": [list(c) for c in changes], "requests": http.n},
                       intervention=bool(changes))
        except Unavailable as e:
            st["fails"] = st.get("fails", 0) + 1
            st["fail_since"] = st.get("fail_since") or utc(t0)
            if st["fails"] == FAIL_STREAK:
                ev = event(st, "source_unreachable", f"{FAIL_STREAK} checks in a row could not read maplestory.io ({e.category})", utc(t0), st["fail_since"], shadow)
                if ev: new_events.append(ev)
            rec.update(status="failed", verified="could not check: the last trusted answer is kept as it was", partial=False,
                       error=e.category, evidence={"requests": http.n, "fails_in_a_row": st["fails"]},
                       intervention=st["fails"] >= FAIL_STREAK)
            code = 3
        t1 = time.time() if now is None else now
        rec.update(finished=utc(t1), duration_ms=int((t1 - t0) * 1000), retries=http.retries, events=[e["key"] for e in new_events])
        st["runs"] = (st["runs"] + [rec])[-KEEP_RUNS:]
        st["rev"] = int(st.get("rev") or 0) + 1
        st["updated"] = rec["finished"]
        out("gamefiles: %s · %s · %d event(s)%s" % (rec["status"], rec["verified"], len(new_events), " · DRY RUN, nothing written" if dry else ""))
        for e in new_events: out("  event %s: %s %s%s" % (e["key"], e["kind"], e["detail"], " (shadow, not sent)" if e["shadow"] else ""))
        if not dry: save_state(state_path, st)
        return code, rec


def show(state_path, out=print):
    st, note = load_state(state_path)
    if note != "ok": out("No readable state yet (%s)." % note); return
    lg = st.get("last_good") or {}
    obs = lg.get("obs") or {}
    out("Game files, as last read %s" % eastern(lg.get("at") or ""))
    out("1. Versions listed: %s. Newest: %s." % (", ".join(obs.get("versions") or []) or "none", obs.get("newest")))
    pr = obs.get("probes") or {}
    out("2. From patch %s: %d of %d new things can be found." % (obs.get("patch"), sum(1 for v in pr.values() if v), len(pr)))
    out("3. Checks that could not read the source in a row: %d." % st.get("fails", 0))
    for e in st["events"][-5:]: out("   %s: %s %s%s" % (eastern(e["at"]), e["kind"], e["detail"], " (shadow)" if e.get("shadow") else ""))


if __name__ == "__main__":
    a = [x for x in sys.argv[1:] if not x.startswith("--")]
    flags = {x for x in sys.argv[1:] if x.startswith("--")}
    patch = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gamepatch.json")
    if "--patch" in flags:
        try: patch = a.pop(1)
        except Exception: print(__doc__); sys.exit(4)
    if len(a) != 1 or flags - {"--patch", "--dry-run", "--force", "--show"}: print(__doc__); sys.exit(4)
    if "--show" in flags: show(a[0]); sys.exit(0)
    code, _ = run(a[0], patch, dry="--dry-run" in flags, force="--force" in flags,
                  shadow=os.environ.get("GAMEFILES_SHADOW", "1") != "0")
    sys.exit(code)
