"""Watchdog job checks: a cancelled or skipped run never ran to the end, so it is not taken as a job's latest result.
A waiting start that a newer one replaces ends "cancelled"; taken as the latest run it hid a failure just before it
until the next success.

Runs the real section 4 code (4 and 4b) from tools/watchdog.py against made-up GitHub answers. Offline.
Run: python3 tests/watchdog-cancelled.py
Fault runs: WATCHDOG=<a copy where with_result() returns every run> must FAIL cases 1, 3, 4b and 4c; a copy whose
NOT_A_RESULT leaves out "skipped" must FAIL 4b and 4c."""
import calendar, os, sys, time
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails += 1

src = open(os.environ.get("WATCHDOG", os.path.join(ROOT, "tools", "watchdog.py")), encoding="utf-8").read()
head = src[:src.index("checks, repairs = [], []")]                                    # imports, helpers, constants
sec4 = src[src.index("# 4. Workflows"):src.index("    # 4c.")]                         # sections 4 and 4b, as shipped
NOW = time.time()
iso = lambda ago_min: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(NOW - ago_min * 60))

def run_(i, name, concl, ago, status="completed", event="push", attempt=1):
    return {"id": i, "name": name, "conclusion": concl, "status": status, "event": event, "run_attempt": attempt,
            "created_at": iso(ago), "updated_at": iso(ago - 5)}

def watchdog(all_runs, per_wf):
    calls = []
    def gh(path, method="GET", body=None):
        calls.append((method, path))
        if path.startswith("/actions/runs?"): return 200, {"workflow_runs": all_runs}
        if "/rerun-failed-jobs" in path: return 201, {}
        for wf, rr in per_wf.items():
            if f"/workflows/{wf}/runs" in path: return 200, {"workflow_runs": rr}
        return 404, {}
    ns = {"__name__": "wd_test"}
    exec(compile(head, "watchdog.py", "exec"), ns)
    ns.update(TOKEN="x", NOW=NOW, gh=gh, checks=[], repairs=[])
    exec(compile("def check(name, ok, detail='', ms=None, fix=None):\n    checks.append({'name': name, 'ok': bool(ok), 'detail': detail})\n    return ok\n", "check", "exec"), ns)
    exec(compile(sec4, "watchdog.py", "exec"), ns)
    return {c["name"]: c for c in ns["checks"]}, ns["repairs"], calls

# 1. Smoke on main: a failure 40 minutes ago, then a run cancelled 10 minutes ago (the morning of Dec 26)
runs = [run_(2, "Smoke", "cancelled", 10), run_(1, "Smoke", "failure", 40)]
c, rep, calls = watchdog(runs, {})
ok("1. a failure just before a cancelled run is still seen", not c["Scheduled jobs"]["ok"] and "Smoke" in c["Scheduled jobs"]["detail"], c["Scheduled jobs"])
ok("   and gets its one re-run", ("POST", "/actions/runs/1/rerun-failed-jobs") in calls, calls)

# 2. a cancelled run after a success: nothing is wrong
c, rep, calls = watchdog([run_(2, "Smoke", "cancelled", 10), run_(1, "Smoke", "success", 40)], {})
ok("2. a cancelled run after a success is not a failure", c["Scheduled jobs"]["ok"], c["Scheduled jobs"])
ok("   and nothing is re-run", not any(m == "POST" for m, _ in calls), calls)

# 3. one job, one by one (4b): its last finished run was cancelled, the one before it failed
wf = {"world.yml": [run_(12, "World", "cancelled", 20, event="schedule"), run_(11, "World", "failure", 300, event="schedule"),
                    run_(10, "World", "success", 1500, event="schedule")]}
c, rep, calls = watchdog([], wf)
ok("3. 'Jobs still failing' looks past a cancelled run to the failure before it", not c["Jobs still failing"]["ok"] and "World" in c["Jobs still failing"]["detail"], c["Jobs still failing"])

# 4. skipped counts the same as cancelled
wf = {"world.yml": [run_(12, "World", "skipped", 20, event="schedule"), run_(10, "World", "success", 300, event="schedule")]}
c, rep, calls = watchdog([], wf)
ok("4. a skipped run after a success is not a failure", c["Jobs still failing"]["ok"], c["Jobs still failing"])

# 4b. a skipped run after a failure: the failure is still seen, in both checks
c, rep, calls = watchdog([run_(2, "Smoke", "skipped", 10), run_(1, "Smoke", "failure", 40)], {})
ok("4b. a failure just before a skipped run is still seen", not c["Scheduled jobs"]["ok"] and "Smoke" in c["Scheduled jobs"]["detail"], c["Scheduled jobs"])
wf = {"world.yml": [run_(12, "World", "skipped", 20, event="schedule"), run_(11, "World", "failure", 300, event="schedule")]}
c, rep, calls = watchdog([], wf)
ok("4c. 'Jobs still failing' looks past a skipped run to the failure before it", not c["Jobs still failing"]["ok"] and "World" in c["Jobs still failing"]["detail"], c["Jobs still failing"])

# 5. unchanged: the latest real result decides, and a success after a failure clears it
c, rep, calls = watchdog([run_(3, "Smoke", "success", 5), run_(2, "Smoke", "cancelled", 10), run_(1, "Smoke", "failure", 40)], {})
ok("5. a success after the failure clears it, cancelled run between or not", c["Scheduled jobs"]["ok"], c["Scheduled jobs"])

# 6. unchanged: a run still going is the latest, as before (it is on its way to a result)
c, rep, calls = watchdog([run_(2, "Smoke", None, 5, status="in_progress"), run_(1, "Smoke", "failure", 40)], {})
ok("6. a run still going stays the latest, as before", c["Scheduled jobs"]["ok"], c["Scheduled jobs"])

# 7. a job whose only recent runs were cancelled, and whose last success is too old, is still late
wf = {"world.yml": [run_(12, "World", "cancelled", 20, event="schedule"), run_(10, "World", "success", 60 * 40, event="schedule")]}
c, rep, calls = watchdog([], wf)
ok("7. cancelled runs never count as a success for 'Jobs on schedule'", not c["Jobs on schedule"]["ok"] and "World" in c["Jobs on schedule"]["detail"], c["Jobs on schedule"])

print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
