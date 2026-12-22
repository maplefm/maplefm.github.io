"""Watchdog "Ledger vs backup" (Finding L, Development Cycle 8): the scan vault's comparison job is continue-on-error,
so the watchdog reads that job itself. A disagreement, a comparison not done, a missing, skipped or cancelled job and
an unanswered GitHub are never reported as a pass. Runs the real ledger_vs_backup() from tools/watchdog.py against a
fake GitHub API. Offline.  Run: python3 tests/watchdog-ledger-compare.py
Fault run: WATCHDOG=<planted copy> must FAIL (e.g. a planted copy that reads the run's conclusion instead of the job's)."""
import os, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
src = open(os.environ.get("WATCHDOG", os.path.join(ROOT, "tools", "watchdog.py")), encoding="utf-8").read()
ns = {}
exec(compile(src[:src.index("checks, repairs = [], []")], "watchdog-head", "exec"), ns)
f = ns["ledger_vs_backup"]
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails += 1

RUN = {"id": 7, "status": "completed", "conclusion": "success", "event": "schedule", "created_at": "2026-12-22T09:30:00Z"}
def api(run=RUN, jobs=None, runs_status=200, jobs_status=200, before=()):
    """before: (run, jobs) pairs listed ahead of run, newest first (e.g. rehearsals or a working branch's runs)."""
    def gh(path, method="GET", body=None):
        if path.startswith("/actions/workflows/scanvault.yml/runs"):
            return runs_status, {"workflow_runs": [b[0] for b in before] + ([run] if run else [])}
        for b in before:
            if path.startswith("/actions/runs/%d/jobs" % b[0]["id"]): return jobs_status, {"jobs": b[1]}
        if path.startswith("/actions/runs/%d/jobs" % RUN["id"]): return jobs_status, {"jobs": jobs or []}
        return 404, {}
    return gh
SAVE = {"name": "save", "conclusion": "success", "steps": []}
def cmp_job(concl, failed=()):
    steps = [{"name": "Compare the sales ledger with the sightings copy (counts only)", "conclusion": "success"},
             {"name": "Ledger and backup disagree", "conclusion": "failure" if "disagree" in failed else "skipped"},
             {"name": "Comparison not done", "conclusion": "failure" if "not done" in failed else "skipped"}]
    return {"name": "Ledger vs backup", "conclusion": concl, "steps": steps}

r = f(api(jobs=[SAVE, cmp_job("success")])); ok("agree is a pass", r[0] is True and "agree" in r[1], r)
r = f(api(jobs=[SAVE, cmp_job("failure", ["disagree"])])); ok("disagreement is a failure, named", r[0] is False and "Ledger and backup disagree" in r[1], r)
r = f(api(jobs=[SAVE, cmp_job("failure", ["not done"])])); ok("comparison not done is a failure, named", r[0] is False and "Comparison not done" in r[1], r)
# the run is green (continue-on-error) while the comparison failed: the run's colour must not be read
r = f(api(run=dict(RUN, conclusion="success"), jobs=[SAVE, cmp_job("failure", ["disagree"])])); ok("a green run with a failed comparison is a failure", r[0] is False, r)
for c in ("skipped", "cancelled", "timed_out", None):
    r = f(api(jobs=[SAVE, cmp_job(c)])); ok(f"a comparison job {c} is not a pass", r[0] is False, r)
r = f(api(jobs=[SAVE])); ok("a run without the comparison job is a failure", r[0] is False and "did not compare" in r[1], r)
r = f(api(run=dict(RUN, created_at="2026-12-20T09:30:00Z"), jobs=[SAVE])); ok("a run from before the job existed is not an alert", r[0] is True and "predates" in r[1], r)
r = f(api(run=None)); ok("no finished run is a failure", r[0] is False, r)
r = f(api(runs_status=502)); ok("GitHub not answering is not a pass (no previous result)", r[0] is False, r)
r = f(api(jobs_status=0), last={"name": "Ledger vs backup", "ok": False, "detail": "Ledger and backup disagree"})
ok("GitHub not answering keeps the last known failure", r[0] is False and "last known" in r[1], r)
r = f(api(runs_status=502), last={"name": "Ledger vs backup", "ok": True, "detail": "agree"})
ok("GitHub not answering keeps the last known pass, marked", r[0] is True and "last known" in r[1], r)
# Dec 22 2026: a resale rehearsal (save skipped on purpose) or a working branch's run is not the backup: read the run before it
REH = dict(RUN, id=8, event="workflow_dispatch", created_at="2026-12-22T10:00:00Z")
SKIPPED = [dict(SAVE, conclusion="skipped"), cmp_job("skipped")]
r = f(api(jobs=[SAVE, cmp_job("success")], before=[(REH, SKIPPED)])); ok("a rehearsal run on main is passed over", r[0] is True and "agree" in r[1], r)
r = f(api(jobs=[SAVE, cmp_job("failure", ["disagree"])], before=[(REH, SKIPPED)])); ok("passing over a rehearsal still finds a disagreement", r[0] is False and "disagree" in r[1], r)
BR = dict(RUN, id=9, event="workflow_dispatch", head_branch="claude/resale-monitor", created_at="2026-12-22T11:00:00Z")
r = f(api(jobs=[SAVE, cmp_job("success")], before=[(BR, SKIPPED)])); ok("a working branch's run is not read", r[0] is True and "agree" in r[1], r)
r = f(api(run=None, before=[(REH, SKIPPED)])); ok("only rehearsals is not a pass", r[0] is False, r)
r = f(api(jobs=[dict(SAVE, conclusion="failure"), cmp_job("skipped")])); ok("a failed save that skipped the comparison is still not a pass", r[0] is False, r)
print("watchdog ledger vs backup: %d failure(s)" % fails)
sys.exit(1 if fails else 0)
