"""Outside heartbeat (Dec 14 2026). Inactive until a secret is set: it then pings a dead man's switch.

A ping says "this work was done and checked", never "this work started". Each check has its own secret, named
HC_<CHECK>, holding that check's ping address. With no secret the check is INACTIVE: it sends nothing, says so, and
is never reported as healthy. A failed or slow ping never fails the job it belongs to.

  python3 tools/heartbeat.py CHECK --verify watchdog|platform|prices|vault [--dir DATA_DIR] [--require-saved] [--published DIR]
  python3 tools/heartbeat.py CHECK --start            (optional start signal for a long job)

Checks and what must be true before a success is sent
  watchdog   the status file was written within the last 20 minutes
  platform   the status file is that fresh AND says everything critical is fine (otherwise the failure signal goes)
  prices     the price file is under 30 minutes old and has rows
  vault      the backup's status file names yesterday or today, with rows and a checksum

Three more rules, added Dec 15 2026:
  no replay     the backup's status file must have been written by this run (under 30 minutes ago), so a file left
                over from an earlier day can never be signalled again as today's success
  no overtaking with --published DIR (a copy of the same file as the site now publishes it), a success is sent only
                when that copy is no newer than what this job holds. A job that was delayed and finishes after a later
                run has reported sends nothing: it cannot clear a problem the later run raised
  fail closed   if the published copy cannot be read, a success is withheld; a failure signal is still sent

Which secret each job hands this script (corrected Dec 16 2026: the job files passed only the four old names, so a
repository holding just the shared key monitored nothing). Every step that runs this script now receives HC_PING_KEY
and its own HC_<CHECK>. A check's own secret, when set, wins over the shared key; that is the intended override, for
moving one check to its own address. The pump takes both out of its long step's environment at once and hands them
back only on the line that runs this script.

One secret instead of four (Stage 6, Dec 16 2026). If a check's own HC_<CHECK> secret is not set but HC_PING_KEY is (the
monitoring project's ping key), the check is pinged by name on the same host: /<key>/clubfm-<check>?create=1. The
provider creates a check the first time it is pinged by a name it has not seen, so the owner pastes one value, once.
A check created that way starts with the provider's default schedule (one day, one hour's grace); the owner sets the
real one in the provider's dashboard (see the commissioning plan).

Trying the alarm without touching the real checks:
  python3 tools/heartbeat.py --selftest ok|fail|silent
    ok      one success to the test check clubfm-test-ok
    fail    one failure signal to clubfm-test-fail          (the owner should receive an alert, then run ok-fail to clear)
    silent  ONE success to clubfm-test-silent, then nothing (set its schedule to 1 minute: the alert arrives by itself)
  The test checks have their own names. This command cannot send to, pause, or remove a production check, and no
  production secret is ever unset to test silence.

Exit code is always 0 unless the arguments are wrong: monitoring must not break what it watches.
The ping address is never printed, logged or written anywhere.
"""
import os, re, sys, json, time, uuid, urllib.request, urllib.error

TIMEOUT, TRIES = 5, 2
HOSTS = ("hc-ping.com",)            # the only host a ping may go to, unless a test names another
STATES = ("sent", "inactive", "misconfigured", "undelivered", "withheld")


def _address(check, env, hosts):
    """(url or None, state). Never returns or raises the address itself in an error."""
    name = "HC_" + re.sub(r"[^A-Z0-9]", "_", check.upper())
    url = (env.get(name) or "").strip()
    if not url:
        key = (env.get("HC_PING_KEY") or "").strip()
        if not key: return None, "inactive"
        if not re.fullmatch(r"[A-Za-z0-9_-]{16,64}", key): return None, "misconfigured"
        slug = "clubfm-" + re.sub(r"[^a-z0-9]+", "-", check.lower()).strip("-")
        base = next((h for h in hosts if h.startswith("127.0.0.1:")), None)            # tests only
        return ("http://" + base if base else "https://" + HOSTS[0]) + "/" + key + "/" + slug, "ok-by-name"
    m = re.fullmatch(r"https://([a-z0-9.-]+)(/[A-Za-z0-9/_-]{8,200})", url)
    test = re.fullmatch(r"http://127\.0\.0\.1:\d+(/[A-Za-z0-9/_-]{8,200})", url) if "127.0.0.1" in hosts else None
    if not (test or (m and m.group(1) in hosts)): return None, "misconfigured"
    return url.rstrip("/"), "ok"


def ping(check, signal="success", note="", env=None, hosts=HOSTS, rid=None, out=print, opener=urllib.request.urlopen, sleep=time.sleep):
    """Sends one signal for one check. Returns a state from STATES. Never raises."""
    env = os.environ if env is None else env
    try:
        url, st = _address(check, env, hosts)
        by_name = st == "ok-by-name"
        if by_name: st = "ok"
        if st != "ok":
            out(f"heartbeat {check}: {st.upper()}" + (" (no secret set: nothing is being watched from outside)" if st == "inactive" else " (the secret is not a valid ping address)"))
            return st
        q = (["create=1"] if by_name else []) + (["rid=" + rid] if rid else [])
        full = url + {"success": "", "start": "/start", "fail": "/fail"}[signal] + ("?" + "&".join(q) if q else "")
        body = str(note or "")[:900].encode("utf-8", "replace")
        for i in range(TRIES):
            try:
                with opener(urllib.request.Request(full, data=body, method="POST", headers={"User-Agent": "maplefm.gg heartbeat"}), timeout=TIMEOUT) as r:
                    if 200 <= getattr(r, "status", 200) < 300:
                        out(f"heartbeat {check}: sent {signal}"); return "sent"
            except urllib.error.HTTPError as e:
                if e.code in (400, 404, 409):
                    out(f"heartbeat {check}: MISCONFIGURED (the monitor answered {e.code}: wrong or deleted check)"); return "misconfigured"
            except Exception:
                pass
            if i < TRIES - 1: sleep(1)
        out(f"heartbeat {check}: UNDELIVERED ({signal} could not be sent; the job carries on)"); return "undelivered"
    except Exception as e:                                  # belt and braces: nothing here may break the caller
        out(f"heartbeat {check}: UNDELIVERED ({type(e).__name__})"); return "undelivered"


def _load(d, name):
    return json.load(open(os.path.join(d, name), encoding="utf-8"))


def _ts(v):
    if isinstance(v, (int, float)): return v / 1000 if v > 1e11 else float(v)
    return None


EVIDENCE = {"watchdog": "watchdog.json", "platform": "watchdog.json", "prices": "summary-public.json", "vault": "vault.json"}

def _stamp(kind, d):
    """When this copy of the evidence was made, as something two copies can be compared by. None if unreadable."""
    try:
        j = _load(d, EVIDENCE[kind])
        if kind == "vault": return (str(j.get("day") or ""), str(j.get("sha") or "")) if j.get("day") else None
        t = _ts(j.get("at")); return None if t is None else (t,)
    except Exception: return None

def overtaken(kind, d, published):
    """'no', 'yes' (the published copy is newer than this job's) or 'unknown' (one of them cannot be read)."""
    mine, pub = _stamp(kind, d), _stamp(kind, published)
    if mine is None or pub is None: return "unknown"
    return "yes" if pub[0] > mine[0] else "no"


def verify(kind, d, now=None, wall=None):
    """(verdict, note). verdict is 'ok', 'bad' (checked, and it is not fine) or 'unknown' (could not check).
    Only 'ok' may send a success. 'bad' sends the failure signal. 'unknown' sends nothing: silence is the alarm."""
    now = time.time() if now is None else now
    try:
        if kind in ("watchdog", "platform"):
            w = _load(d, "watchdog.json"); at = _ts(w.get("at"))
            if at is None: return "unknown", "no time in the status file"
            age = (now - at) / 60
            if age > 20 or age < -5: return ("unknown" if kind == "platform" else "bad"), f"status file is {age:.0f} minutes old"
            if kind == "watchdog": return "ok", f"status file written {age:.0f} minutes ago, {len(w.get('checks') or [])} checks"
            bad = [c.get("name") for c in (w.get("checks") or []) if not c.get("ok")]
            if w.get("ok") is True and not bad: return "ok", "all checks green"
            return "bad", "failing: " + ", ".join(str(x) for x in bad[:6]) if bad else "the status file says not ok"
        if kind == "prices":
            s = _load(d, "summary-public.json"); at = _ts(s.get("at")); rows = len(s.get("rows") or [])
            if at is None: return "unknown", "no time in the price file"
            age = (now - at) / 60
            if rows < 1: return "bad", "the price file has no rows"
            return ("ok", f"{rows} rows, {age:.0f} minutes old") if -5 <= age <= 30 else ("bad", f"prices are {age:.0f} minutes old")
        if kind == "vault":
            v = _load(d, "vault.json"); day = str(v.get("day") or "")
            written = (wall if wall is not None else time.time()) - os.path.getmtime(os.path.join(d, "vault.json"))
            if written > 1800 or written < -300: return "unknown", "the status file was not written by this run"
            # Stage 4: yesterday or today, as the description above has always said. Two days ago was accepted too, so a
            # night on which nothing was saved could still report success the next morning.
            okdays = {time.strftime("%Y-%m-%d", time.gmtime(now - 86400 * i)) for i in (0, 1)}
            if day not in okdays: return "bad", f"newest saved day is {day or 'missing'}"
            if not (isinstance(v.get("rows"), int) and v["rows"] > 0 and re.fullmatch(r"[0-9a-f]{40,64}", str(v.get("sha") or ""))): return "bad", "saved day has no rows or no checksum"
            return "ok", f"{day}: {v['rows']} rows"
    except FileNotFoundError: return "unknown", "the file to check does not exist"
    except Exception as e: return "unknown", type(e).__name__
    return "unknown", "no such check"


def report(check, kind, d, saved=True, now=None, published=None, wall=None, **kw):
    """Verify, then signal. Returns (verdict, ping state). A result that was not saved is never a success."""
    verdict, note = verify(kind, d, now, wall)
    out = kw.get("out", print)
    if verdict == "ok" and published is not None:
        o = overtaken(kind, d, published)
        if o != "no":
            out(f"heartbeat {check}: WITHHELD (" + ("a later run has already reported; this older result says nothing about now" if o == "yes" else "could not confirm that no later run has reported") + "). No signal sent")
            _, st = _address(check, os.environ if kw.get("env") is None else kw["env"], kw.get("hosts", HOSTS))
            return "overtaken" if o == "yes" else "unknown", ("inactive" if st == "inactive" else "withheld")
    if verdict == "ok" and not saved: verdict, note = "bad", "the work was done but its result could not be saved"
    if verdict == "ok": return verdict, ping(check, "success", note, **kw)
    if verdict == "bad": return verdict, ping(check, "fail", note, **kw)
    out(f"heartbeat {check}: WITHHELD (could not verify: {note}). No signal sent, so the outside monitor will notice the silence")
    _, st = _address(check, os.environ if kw.get("env") is None else kw["env"], kw.get("hosts", HOSTS))
    return verdict, ("inactive" if st == "inactive" else "withheld")


TEST_CHECKS = {"ok": ("test-ok", "success"), "fail": ("test-fail", "fail"), "ok-fail": ("test-fail", "success"), "silent": ("test-silent", "success")}
def selftest(which, **kw):
    """One signal to a TEST check. The name always starts with test-, so a production check cannot be reached from here."""
    if which not in TEST_CHECKS: return "misconfigured"
    check, signal = TEST_CHECKS[which]
    assert check.startswith("test-")
    return ping(check, signal, "alarm test: " + which, **kw)


def main(a, **kw):
    """The command line. Returns the exit code: 0 always, 4 only when the arguments are wrong. kw is for tests (a test
    host, a no-wait sleep); the job files never pass any."""
    if a[:1] == ["--selftest"] and len(a) == 2 and a[1] in TEST_CHECKS: selftest(a[1], **kw); return 0
    if not a or a[0].startswith("--"): print(__doc__); return 4
    d = a[a.index("--dir") + 1] if "--dir" in a else "data"
    if "--start" in a: ping(a[0], "start", **kw); return 0
    if "--verify" not in a: print(__doc__); return 4
    kind = a[a.index("--verify") + 1]
    if kind not in ("watchdog", "platform", "prices", "vault"): print(__doc__); return 4
    saved = os.environ.get("RESULT_SAVED", "1") == "1" if "--require-saved" in a else True
    report(a[0], kind, d, saved=saved, published=(a[a.index("--published") + 1] if "--published" in a else None), **kw)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
