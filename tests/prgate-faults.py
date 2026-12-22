"""Planted faults for tools/prgate.py: each changes one line, then tests/prgate.py must fail (a crash is not a catch).
Run: python3 tests/prgate-faults.py"""
import os, shutil, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = open(os.path.join(ROOT, "tools", "prgate.py")).read()
FAULTS = [
    ("a failed check is ignored",
     'bad = {n: r.get("conclusion") for n, r in got.items() if r.get("status") == "completed" and r.get("conclusion") != "success"}',
     'bad = {}'),
    ("check runs from any app count",
     'if r.get("name") not in names or (r.get("app") or {}).get("id") != ACTIONS_APP: continue',
     'if r.get("name") not in names: continue'),
    ("old runs from before the dispatch count",
     'if (r.get("started_at") or "") < since: continue',
     'pass'),
    ("merges as soon as the checks that exist are done, missing ones included",
     'if len(got) == len(names) and all(r.get("status") == "completed" for r in got.values()):',
     'if all(r.get("status") == "completed" for r in got.values()):'),
    ("merges without naming the head it checked",
     'st, m = gh.call("PUT", "pulls/%d/merge" % pr, {"merge_method": method, "sha": head})',
     'st, m = gh.call("PUT", "pulls/%d/merge" % pr, {"merge_method": method})'),
    ("an out-of-date branch is checked as it is",
     'if cmp.get("ahead_by", 0) > 0:',
     'if False:'),
    ("a dry run merges",
     'if dry: say("dry run: would merge PR %d at %s" % (pr, head[:10])); return 0',
     'if dry: say("dry run: would merge PR %d at %s" % (pr, head[:10]))'),
    ("a timeout merges anyway",
     'say("timed out after %d min waiting for the checks on %s. Nothing merged." % (wait_s // 60, head[:10])); return 2',
     'break'),
    ("a cancelled check is read as passed",
     '        if bad: continue',
     '        pass'),
    ("a failure next to a cancellation is retried instead of stopping",
     'if bad and set(bad.values()) == {"cancelled"}:',
     'if bad and "cancelled" in bad.values():'),
    ("a refused merge is read as merged",
     'if st == 200 and (m or {}).get("merged"):',
     'if True:'),
]
base = subprocess.run([sys.executable, os.path.join(ROOT, "tests", "prgate.py")], capture_output=True, text=True)
if base.returncode != 0: print("the unchanged tool must pass first"); print(base.stdout[-2000:]); sys.exit(2)
caught = 0
for name, old, new in FAULTS:
    if SRC.count(old) != 1: print("%s: line not found once" % name); sys.exit(2)
    d = tempfile.mkdtemp(prefix="prgate-fault-")
    os.makedirs(os.path.join(d, "tools")); os.makedirs(os.path.join(d, "tests"))
    open(os.path.join(d, "tools", "prgate.py"), "w").write(SRC.replace(old, new))
    shutil.copy(os.path.join(ROOT, "tests", "prgate.py"), os.path.join(d, "tests", "prgate.py"))
    r = subprocess.run([sys.executable, os.path.join(d, "tests", "prgate.py")], capture_output=True, text=True)
    crashed = "Traceback" in r.stdout + r.stderr
    hit = r.returncode != 0 and not crashed and "FAIL" in r.stdout
    caught += hit
    print("%-75s %s" % (name, "caught" if hit else "CRASHED" if crashed else "MISSED"))
    shutil.rmtree(d)
print("planted faults caught for the right reason: %d of %d" % (caught, len(FAULTS)))
sys.exit(0 if caught == len(FAULTS) else 1)
