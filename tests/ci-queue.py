"""The tests must not hold up the live site's jobs, and saving places must not weaken a test (Dec 22 2026).

GitHub runs 20 jobs of ours at a time and has no priorities. That night the tests took all 20 and the price job waited 19
minutes to start. smoke.yml now stops the tests of a pull request's older push and lets 3 of each job run at once."""
import os, re, sys
import yaml
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
wf = yaml.safe_load(open(sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, ".github/workflows/smoke.yml"), encoding="utf-8"))
fails = 0
def ok(name, good, x=""):
    global fails; fails += not good; print(("ok   " if good else "FAIL ") + name, "| %s" % (x,) if x != "" else "")

DRAFT = "github.event_name == 'pull_request' && github.event.pull_request.draft"
on = wf.get("on", wf.get(True)) or {}
ok("a draft's tests run when it is marked ready for review", sorted((on.get("pull_request") or {}).get("types") or []) == ["opened", "ready_for_review", "reopened", "synchronize"], on.get("pull_request"))
TESTS = ("smoke", "market", "stability", "live-market"); top, jobs = wf.get("concurrency") or {}, wf["jobs"]
ok("runs share a line only with runs of the same pull request", top.get("group") == "smoke-${{ github.event.pull_request.number || github.run_id }}", top.get("group"))
ok("only a pull request's older run is ever stopped, never main, the clock or a run by hand", top.get("cancel-in-progress") == "${{ github.event_name == 'pull_request' }}", top.get("cancel-in-progress"))
ok("all four test jobs are still there", all(j in jobs for j in TESTS))
NUM = re.compile(r"endsWith\(github\.event\.pull_request\.number, '(\d)'\)")
for j in TESTS:
    c = jobs.get(j, {}).get("concurrency") or {}; g = c.get("group", "")
    ok(j + ": waits in line, none is dropped or stopped", c.get("queue") == "max" and not c.get("cancel-in-progress"), {k: v for k, v in c.items() if k != "group"})
    parts = re.split(r"&& '([a-z])' \|\| ", g); first, second = set(NUM.findall(parts[0])), set(NUM.findall(parts[2])) if len(parts) == 5 else set()
    ok(j + ": three places, each pull request in exactly one, and none shared with another job", g.startswith(j + "-slot-${{ ") and g.endswith("'c' }}") and [*parts[1::2]] == ["a", "b"]
       and "github.event_name != 'pull_request'" in parts[0] and first and second and not first & second and len(first | second) < 10, "%s %s" % (sorted(first), sorted(second)))
    want_if = "github.event.schedule != '43 8 * * 0'" + (" && !(%s)" % DRAFT if j == "live-market" else "")
    ok(j + ": skipped only for the weekly planted-fault run" + (" and on drafts (report only)" if j == "live-market" else ", as before"), jobs.get(j, {}).get("if") == want_if, jobs.get(j, {}).get("if"))
    ok(j + ": a draft waits in no place of its own", g.startswith(j + "-slot-${{ %s && format('draft-{0}', github.run_id) || " % DRAFT), g[:140])
    if j != "live-market":
        first = (jobs.get(j, {}).get("steps") or [{}])[0]
        ok(j + ": on a draft the first step fails, so the check reads failed (not tested), never skipped or passed",
           first.get("if") == DRAFT and "exit 1" in first.get("run", "") and not first.get("continue-on-error") and not any("always()" in str(x.get("if", "")) or "failure()" in str(x.get("if", "")) for x in jobs[j]["steps"]), first)
for j in ("smoke", "market", "stability"):   # thread 02, Dec 22: a job that waits on another is skipped (= passed) when that one fails
    ok(j + ": waits on no other job, and only its Report only steps may fail without failing it", not jobs.get(j, {}).get("needs")
       and all(str(st.get("name", "")).startswith("Report only") for st in jobs.get(j, {}).get("steps") or [] if st.get("continue-on-error")),
       [st.get("name") for st in jobs.get(j, {}).get("steps") or [] if st.get("continue-on-error") and not str(st.get("name", "")).startswith("Report only")] or jobs.get(j, {}).get("needs"))
ok("no other job may fail without blocking than before", sorted(j for j in jobs if jobs[j].get("continue-on-error")) == ["live-market", "qa-faults"])
print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
