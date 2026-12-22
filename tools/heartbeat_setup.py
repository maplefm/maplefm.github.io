"""Makes and tries the outside monitor's checks (Healthchecks.io), so nobody has to type 11 of them in by hand.

  python3 tools/heartbeat_setup.py setup     makes every check in tools/heartbeat.py CHECKS with its times and e-mails
                                             switched on. Safe to run again: it updates, never doubles
  python3 tools/heartbeat_setup.py test      on the check "clubfm-test" only: a failure, the all-clear, then silence and the
                                             all-clear. Four e-mails. Says what the monitor recorded for each, then rests it
  python3 tools/heartbeat_setup.py status    each check's state. Exit 1 when one is missing, never heard from, or down

HC_API_KEY (the monitoring project's API key) is needed for this file only, and can be deleted afterwards: the signals use
HC_PING_KEY. Neither key is printed. Exits 1 on any problem, with the reason."""
import json, os, re, sys, time, urllib.error, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import heartbeat as H

API, TEST = "https://healthchecks.io/api/v3", "test"


def ask(key, path, body=None, api=API):
    req = urllib.request.Request(api + path, data=None if body is None else json.dumps(body).encode(), headers={"X-Api-Key": key, "Content-Type": "application/json", "User-Agent": "clubfm-heartbeat"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r: return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        why = {401: "the monitor does not accept HC_API_KEY (it must be the full API key, not the read-only one)", 403: "the free plan's number of checks is used up"}
        raise SystemExit("BAD: " + why.get(e.code, "the monitor answered %d" % e.code))
    except Exception as e: raise SystemExit("BAD: the monitor could not be reached (%s)" % type(e).__name__)


def make(key, name, timeout, grace, desc, **kw):
    return ask(key, "/checks/", {"name": "clubfm-" + name, "slug": "clubfm-" + name, "desc": desc, "timeout": timeout, "grace": grace, "channels": "*", "unique": ["name"]}, **kw)


def ours(key, **kw): return {c["name"][7:]: c for c in ask(key, "/checks/", **kw)["checks"] if str(c.get("name")).startswith("clubfm-")}


def setup(key, say=print, **kw):
    kinds = [c.get("kind") for c in ask(key, "/channels/", **kw)["channels"]]
    if "email" not in kinds: raise SystemExit("BAD: no e-mail address is set up in the monitor. Add one under Integrations, then run this again")
    for name, (timeout, grace, desc) in H.CHECKS.items(): make(key, name, timeout, grace, desc, **kw)
    have = ours(key, **kw)
    for name, (timeout, grace, _) in H.CHECKS.items():
        c = have.get(name) or {}
        if (c.get("timeout"), c.get("grace"), c.get("slug")) != (timeout, grace, "clubfm-" + name) or not c.get("channels"): raise SystemExit("BAD: the check %s was not made as asked" % name)
    say("ok: %d checks made, each with e-mail on" % len(H.CHECKS))


def test(key, ping, say=print, sleep=time.sleep, host=H.HOST, **kw):
    def until(want, tries):
        for _ in range(tries):
            if ours(key, **kw)[TEST]["status"] == want: return True
            sleep(20)
        return False
    def step(what, good, want, tries=6):
        if good is not None and H.send({TEST: (good, "alarm test, nothing is wrong")}, ping, host=host, say=lambda *_: None, sleep=sleep)[TEST] != "sent":
            raise SystemExit("BAD: the monitor did not take the test signal. Is HC_PING_KEY this project's ping key?")
        if not until(want, tries): raise SystemExit("BAD: %s: the monitor does not say %s" % (what, want))
        say("ok: " + what)
    c = make(key, TEST, 60, 60, "Alarm test only", **kw)
    rest = "/checks/%s/pause" % re.search(r"[0-9a-f-]{36}", c["ping_url"]).group(0)
    try:
        step("a first good signal arrives", True, "up")
        step("a failure is noticed", False, "down")
        step("the all-clear is noticed", True, "up")
        step("silence is noticed, with nothing sent", None, "down", 18)
        step("the all-clear after silence is noticed", True, "up")
    finally: ask(key, rest, {}, **kw)
    say("The owner should now have four e-mails about clubfm-test: down, up, down, up. Only the owner can confirm that they arrived")


def status(key, say=print, **kw):
    have, bad = ours(key, **kw), 0
    for name in H.CHECKS:
        st = have[name]["status"] if name in have else "missing"
        bad += st not in ("up", "grace"); say("%-16s %s" % (name, {"new": "never heard from yet"}.get(st, st)))
    if bad: raise SystemExit("%d of %d need a look" % (bad, len(H.CHECKS)))


if __name__ == "__main__":
    what, key, ping = (sys.argv + [""])[1], os.environ.get("HC_API_KEY", "").strip(), os.environ.get("HC_PING_KEY", "").strip()
    if not key: raise SystemExit("HC_API_KEY is not set")
    if what == "setup": setup(key)
    elif what == "test": test(key, ping)
    elif what == "status": status(key)
    else: raise SystemExit(__doc__)
