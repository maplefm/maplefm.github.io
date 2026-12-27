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
    # Dec 26 2026: the item pages job waits 60 minutes for its checks. In main's line, behind twelve runs of main, they never started
    ok(j + ": the item pages refresh doesn't wait behind the runs of main", g.startswith(j + "-slot-${{ startsWith(github.ref_name, 'item-pages-') && 'pages' || "))
    ok(j + ": skipped only for the weekly planted-fault run, as before", jobs.get(j, {}).get("if") == "github.event.schedule != '43 8 * * 0'")
ok("no other job may fail without blocking than before", sorted(j for j in jobs if jobs[j].get("continue-on-error")) == ["live-market", "qa-faults"])
# Dec 26 2026: the item pages job (itempages.yml) waits for these tests. Its wait must outlast the slowest of them, its own limit all its rounds
ip = open(sys.argv[2] if len(sys.argv) > 2 else os.path.join(root, ".github/workflows/itempages.yml"), encoding="utf-8").read(); num = lambda p: int((re.search(p, ip) or [0, 0])[1])
wait, rounds, limit = num(r"--wait-min (\d+)"), num(r"--rounds (\d+)"), (yaml.safe_load(ip)["jobs"].get("merge") or {}).get("timeout-minutes", 0)
longest = max(jobs[j].get("timeout-minutes", 360) for j in TESTS)
ok("item pages: the wait outlasts the longest test's own limit by 10 minutes", wait >= longest + 10, "%d min, %d" % (wait, longest))
ok("item pages: the job's limit outlasts every round, 5 minutes each to bring the branch up to date included", rounds > 0 and limit >= rounds * (wait + 5) + 10, "%s min, %d rounds" % (limit, rounds))
ok("item pages: its branch has the name the lane looks for", re.search(r"\bb=\"?item-pages-", ip) is not None)
print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
