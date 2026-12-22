"""The market job's longest check (saved things) runs alongside the rest (Dec 22 2026), and still count exactly as before.

1. Every command the market job ran before still runs, the same number of times, with the same pack (FIXTURE=market-a).
2. The side steps are real: the start step's own script and the two result steps' scripts, run here under GitHub's own
   shell (bash -eo pipefail) with a stand-in "node", pass when everything passes and FAIL when any one command fails,
   A failure is reported, never waited out.
3. Nothing runs after a draft's stop: the result steps run only when the start step itself succeeded.
"""
import os, re, subprocess, sys, tempfile
import yaml
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
wf = yaml.safe_load(open(sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, ".github/workflows/smoke.yml"), encoding="utf-8"))
fails = 0
def ok(name, good, x=""):
    global fails; fails += not good; print(("ok   " if good else "FAIL ") + name, "| %s" % (x,) if x != "" else "")

# what the market job ran on Dec 22 2026 (main ee780ee02e), blocking steps, in order
BEFORE = """node tests/advsearch-ux.cjs chromium
node tests/price-by-stat-ux.cjs chromium desktop
node tests/price-by-stat-ux.cjs chromium phone
node tests/deals-box-still.cjs desktop
node tests/deals-box-still.cjs phone
node tests/patch-items.cjs
node tests/links-worker.mjs
node tests/link-landing-ux.cjs chromium desktop
node tests/link-landing-ux.cjs chromium phone
node tests/protected-links-page.cjs desktop
node tests/protected-links-page.cjs phone
node tests/frontdoor-ux.cjs chromium phone
node tests/frontdoor-ux.cjs chromium desktop
node tests/header-cls.cjs
node tests/market-variants.cjs
node tests/equip-copies.cjs
node tests/equip-no-cap.cjs
node --experimental-sqlite tests/my-items-data.mjs
node --experimental-sqlite tests/settings-save.mjs
node tests/equip-b1.cjs
node tests/cheapest-now-shared.cjs
node tests/fixture-selftest.cjs
node tests/fixture-site-files.cjs
node tests/privacy.cjs verify
node tests/privacy-selftest.cjs""".split("\n")
steps = wf["jobs"]["market"]["steps"]
CMD = re.compile(r"node (?:--experimental-sqlite )?tests/[\w./-]+(?: [\w-]+)*")
blocking = [s for s in steps if not s.get("continue-on-error")]
now = [c.strip() for s in blocking for c in CMD.findall(s.get("run", "")) if not s.get("if", "").startswith("github.event_name == 'pull_request'")]
ok("every blocking market command still runs, as often as before", sorted(now) == sorted(BEFORE),
   {"missing": sorted(set(BEFORE) - set(now)), "added": sorted(set(now) - set(BEFORE))})
side = next((s for s in steps if s.get("id") == "side"), {})
ok("the side checks use the same recorded pack", (side.get("env") or {}).get("FIXTURE") == "market-a", side.get("env"))
res = [s for s in steps if "steps.side.outcome == 'success'" in str(s.get("if", ""))]
ok("one result step, named as the check was", [s["name"].split(",")[0] for s in res] == ["Saved things reach the account"], [s.get("name") for s in res])
ok("they run only when the start step succeeded (not on a draft's stop), and are never non-blocking",
   all(s.get("if") == "${{ !cancelled() && steps.side.outcome == 'success' }}" and not s.get("continue-on-error") for s in res))
idx = {id(s): n for n, s in enumerate(steps)}
ok("the start step comes before every other test, the result steps after all of them",
   res and side and idx[id(side)] < min(n for n, s in enumerate(steps) if CMD.search(s.get("run", "")) and s is not side) and min(idx[id(s)] for s in res) > max(n for n, s in enumerate(steps) if CMD.search(s.get("run", "")) and s is not side))

class R: pass
def run(script, d, env):
    try: return subprocess.run(["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", script], cwd=d, env=env, capture_output=True, text=True, timeout=40)
    except subprocess.TimeoutExpired:       # a result that never comes counts as a failure here, not as a crash of this test
        r = R(); r.returncode, r.stdout = 124, "no result within 40 s"; return r
def case(fail_on, hang=False, wait=None):
    with tempfile.TemporaryDirectory() as t:
        b = os.path.join(t, "bin"); os.makedirs(b)
        with open(os.path.join(b, "node"), "w") as f:      # stand-in: prints its arguments, fails when told to
            f.write('#!/bin/sh\necho "node $*" >> "$RUNNER_TEMP/ran"\nsleep 0.2\n%scase "$*" in *"%s"*) echo "planted failure"; exit 3;; esac\nexit 0\n' % ("sleep 600\n" if hang else "", fail_on or "@@never@@"))
        os.chmod(os.path.join(b, "node"), 0o755)
        env = dict(os.environ, PATH=b + ":" + os.environ["PATH"], RUNNER_TEMP=t)
        if wait: env["SIDE_WAIT_S"] = str(wait)
        rs = run(side["run"], root, env)
        outs = [run(s["run"], root, env) for s in res]
        ran = open(os.path.join(t, "ran")).read().splitlines() if os.path.exists(os.path.join(t, "ran")) else []
        return rs.returncode, [o.returncode for o in outs], ran, [o.stdout for o in outs]
side_cmds = CMD.findall(side.get("run", ""))
ok("only the saved-things check runs alongside", [c.strip() for c in side_cmds] == ["node --experimental-sqlite tests/settings-save.mjs"], side_cmds)
rc, outs, ran, logs = case(None)
ok("all pass: the start step and the result step pass, and the side command ran", rc == 0 and outs == [0] and len(ran) == 1, (rc, outs, ran))
rc, outs, ran, logs = case("settings-save.mjs")
ok("planted failure in the saved-things check: its result step fails at once with the check's own exit code, the log is shown",
   rc == 0 and outs == [3] and "planted failure" in logs[0], (rc, outs))
rc, outs, ran, logs = case(None, hang=True, wait=3)     # thread 02, Dec 22: the "never finished" path
ok("a side check that never finishes fails its step within the limit (here 3 s), with its log, never waits forever or passes",
   rc == 0 and outs == [1] and "did not finish" in logs[0], (rc, outs, logs))
print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
