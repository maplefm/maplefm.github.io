"""tools/jobstart.py: the late-job backstop's lists, and the retry of a weekly check whose source was down."""
import datetime, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import jobstart as J
fails = 0
def ok(what, cond, detail=""):
    global fails
    print(("ok   " if cond else "FAIL ") + what + ("" if cond else "  " + str(detail)[:300]))
    fails += 0 if cond else 1
T = lambda s: datetime.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
NOW = T("2026-12-25T17:00:00Z")
def run(at, status="completed", concl="success"): return {"createdAt": at, "status": status, "conclusion": concl, "event": "workflow_dispatch"}
down = {"verified": False, "parts": {"game": {"checked": True, "since": None}, "wiki": {"checked": False, "since": T("2026-12-23T12:00:00Z")}}}
good = {"verified": True, "parts": {"game": {"checked": True}, "wiki": {"checked": True, "since": None}}}

ok("a part unchecked since Dec 23, last try a day ago: start again", J.retry_plan(down, True, [run("2026-12-24T17:00:00Z")], NOW)[0] == "start")
ok("everything checked: nothing to retry", J.retry_plan(good, True, [run("2026-12-24T17:00:00Z")], NOW)[0] == "wait")
ok("tried 2 hours ago: wait (at most once every 6 hours)", J.retry_plan(down, True, [run("2026-12-25T15:00:00Z")], NOW) == ("wait", "tried less than 6 hours ago"))
ok("a run already going: no second one", J.retry_plan(down, True, [run("2026-12-25T01:00:00Z", "in_progress", None)], NOW)[1] == "a run is already going")
old = {"verified": False, "parts": {"wiki": {"checked": False, "since": T("2026-12-10T00:00:00Z")}}}
ok("unchecked for more than 7 days: left to the weekly run", J.retry_plan(old, True, [], NOW)[0] == "wait")
ok("status file unreadable: starts nothing, even with an unchecked part in hand", J.retry_plan(down, False, [], NOW)[0] == "wait")
ok("status file not there yet: starts nothing", J.retry_plan({}, True, [], NOW)[0] == "wait")
ok("unchecked with no 'since' time: starts nothing (no guessing)", J.retry_plan({"verified": False, "parts": {"wiki": {"checked": False}}}, True, [], NOW)[0] == "wait")
ok("no earlier run at all, part unchecked: start", J.retry_plan(down, True, [], NOW)[0] == "start")
ok("a wrong fact (checked, verified False because of a difference) is not retried", J.retry_plan({"verified": False, "parts": {"wiki": {"checked": True}}, "diff": [1]}, True, [], NOW)[0] == "wait")

two = {"verified": False, "parts": {"wiki": {"checked": False, "since": T("2026-12-14T00:00:00Z")}, "game": {"checked": False, "since": T("2026-12-24T00:00:00Z")}}}
ok("two parts unchecked: the 7 days count from the first miss, so an 11-day-old miss ends the retries", J.retry_plan(two, True, [], NOW)[0] == "wait")
ok("no 'verified' field at all is not taken as a failed check", J.retry_plan({"parts": down["parts"]}, True, [], NOW)[0] == "wait")
ok("a part whose state is not written down is not taken as unchecked", J.retry_plan({"verified": False, "parts": {"wiki": {"since": T("2026-12-24T00:00:00Z")}}}, True, [], NOW)[0] == "wait")

# the pump's call reaches the retry: main() with a made-up GitHub, dry
calls = []
J.slot_status = lambda repo, path: ((down, True) if path == "data/factcheck.json" else ({}, True))
J.slot_runs = lambda repo, wf: []
J.runs_since = lambda repo, wf, since: True
J.SLOT.plan = lambda *a, **k: ("wait", "done")
real_run = J.subprocess.run
J.subprocess.run = lambda *a, **k: calls.append(a[0])
import io, contextlib
buf = io.StringIO(); sys.argv = ["jobstart.py", "o/r"]
# the same clock as the cases above: with the real one this failed from Dec 30 on, seven days after the made-up miss
real_time = J.time
J.time = type("Clock", (), {"time": staticmethod(lambda: NOW), "sleep": staticmethod(lambda s: None)})
try:
    with contextlib.redirect_stdout(buf): J.main()
finally: J.time = real_time
J.subprocess.run = real_run
ok("the pump's call starts the fact check again when its wiki part is unchecked", any(c[:3] == ["gh", "workflow", "run"] and "factcheck.yml" in c for c in calls), (calls, buf.getvalue()))

# a lasting failure is reported by the watchdog, not by the starter (Dec 26 2026, owner's answer: "report persistent
# failure"): the weekly fact check fails there while any part is unchecked, and both daily jobs are watched for a stop
import ast
wsrc = open(os.path.join(ROOT, "tools", "watchdog.py")).read()
fn = next(n for n in ast.parse(wsrc).body if isinstance(n, ast.FunctionDef) and n.name == "factcheck_parts")
g = {"json": __import__("json"), "time": __import__("time")}
g["ask"] = lambda get, url, parse: (parse(get(url)), 200, 1, None)
exec(compile(ast.Module(body=[fn], type_ignores=[]), "watchdog.py", "exec"), g)
import json as _j
r = g["factcheck_parts"](lambda u: _j.dumps({"parts": {"wiki": {"name": "Wiki facts", "checked": False, "since": T("2026-12-23T12:00:00Z"), "why": "could not be reached"}}}))
ok("the watchdog reports a part the fact check couldn't check, with since when", r is not None and r[0] is False and "since Dec 23" in r[1], r)
r = g["factcheck_parts"](lambda u: _j.dumps({"parts": {"wiki": {"name": "Wiki facts", "checked": True}}}))
ok("and passes once the part is checked again", r is not None and r[0] is True, r)
ok("the watchdog raises the fact check's result as a check of its own", 'check("Weekly fact check", *_fp)' in wsrc)
for wf in ("world.yml", "speedwatch.yml"):
    m = re.search(r'"%s":\s*(\d+)' % re.escape(wf), wsrc)
    ok("the watchdog reports %s as stopped or failing after at most 34 hours" % wf, m is not None and int(m.group(1)) <= 34, m and m.group(0))

every = dict(J.EVERY)
ok("the daily world update is started when GitHub skipped it for 30 hours", every.get("world.yml") == 30)
ok("so is the daily page speed check", every.get("speedwatch.yml") == 30)
ok("the retry list holds only the weekly fact check", J.RETRY == [("factcheck.yml", "data/factcheck.json")])
src = open(os.path.join(ROOT, "tools", "jobstart.py")).read()
ok("a retry passes no inputs", src.count('"-f"') == 1)
for wf, *_ in list(J.JOBS) + list(J.EVERY) + [(w,) for w, _ in J.RETRY]:
    ok("%s exists and can be started by hand" % wf, os.path.isfile(os.path.join(ROOT, ".github/workflows", wf)) and "workflow_dispatch" in open(os.path.join(ROOT, ".github/workflows", wf)).read())
print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
