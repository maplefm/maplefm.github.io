"""The pump's price-integrity step (Cycle 5): runs the exact shell block from .github/workflows/pump.yml under `bash -e`
(as GitHub Actions does) in a throwaway folder with made-up boards and scans, and rehearses the rollback.

1. on: both worlds' reports and Zenith's next-day accuracy files are written, the step exits 0, its log is counts only;
2. rollback: with tools/priceintegrity.py gone from main the step does nothing and exits 0 (a running pump job picks
   this up at its next pass, because it re-reads main's tools every pass);
3. a crashing checker or missing inputs never stop the pump loop;
4. the reports never reach the public branch: the public copy list in pump.yml names no integrity or accuracy file.
Run: python3 tests/integrity-wiring.py"""
import json, os, re, shutil, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:500]))
    if not c: fails += 1

yml = open(os.path.join(ROOT, ".github", "workflows", "pump.yml")).read()
m = re.search(r"\n( +)if \[ \$\(\( n % 15 \)\) -eq 0 \] && \[ -f \$T/priceintegrity\.py \]; then\n.*?\n\1fi\n", yml, re.S)
ok("pump.yml has the guarded integrity step", m is not None)
block = "\n".join(l[len(m.group(1)):] for l in m.group(0).strip("\n").splitlines()) if m else ""
ok("the step is report-only: no Discord, no outbox, no public folder, no push", block and not re.search(r"discord|outbox|\$PUB|git push|git commit", block, re.I))

NOW = 1_800_000_000_000
def board(world, at): return {"world": world, "at": at, "rows": [
    {"item": "Glimmer Shard", "typ": 1000, "lo": 900, "hi": 1100, "kind": "sale", "cat": "Etc", "salesN": 9, "n": 9, "daily": [[NOW // 86400000 * 86400000 - 86400000, 1000]],
     "v2": {"sf": 1000}},
    {"item": "Test Gauntlets", "typ": 2000, "lo": 1800, "hi": 2200, "kind": "sale", "cat": "Equips", "equip": True, "salesN": 9, "n": 9, "daily": [],
     "lad": [["ATT", [["Clean", "sold", 1800, 2200, 2000, 9, 2, 1], ["+4 ATT or more", "sold", 9e5, 1.1e6, 1e6, 3, 0, 0]]]]}]}
def scans(): return [{"who": "made-up sender", "rows": [{"s": "Shop%d" % k, "i": "Test Gauntlets", "p": 2000, "q": 1, "t": NOW / 1000 - 600, "so": True,
                                                       "x": {"WDEF": 3, "SLOTS": 5, "UP": 0}} for k in range(5)]}]

def stage(with_tool=True, crash=False, inputs=True):
    d = tempfile.mkdtemp(); T = os.path.join(d, "main", "tools"); shutil.copytree(os.path.join(ROOT, "tools"), T)
    if not with_tool: os.remove(os.path.join(T, "priceintegrity.py"))
    if crash: open(os.path.join(T, "priceintegrity.py"), "w").write("raise SystemExit('boom')\n")
    A = os.path.join(d, "arch"); os.makedirs(os.path.join(A, "data"))
    if inputs:
        for name, obj in (("summary.json", board("Windia", NOW - 60000)), ("summary-public.json", board("Windia", NOW - 60000)),
                          ("summary-zenith.json", board("Zenith", NOW - 60000)), ("summary-zenith-public.json", board("Zenith", NOW - 60000)),
                          ("inbox.json", scans()), ("inbox-zenith.json", scans()), ("itemdb.json", {"items": [["Test Gauntlets", 1, 10, 0, 0, 7, 1, {"WDEF": 3, "SLOTS": 5}]]})):
            json.dump(obj, open(os.path.join(A, "data", name), "w"))
    subprocess.run(["git", "init", "-q"], cwd=A); return d, T, A

def run(d, T, A, n=0):
    env = dict(os.environ, T=T, n=str(n), TMPDIR=d)
    script = "set -e\ncd %s\nn=%d\nT=%s\n%s\necho LOOP-CONTINUES\n" % (A, n, T, block.replace("/tmp/integ-prev", os.path.join(d, "integ-prev")))
    return subprocess.run(["bash", "-e", "-c", script], capture_output=True, text=True, env=env, timeout=300)

d, T, A = stage()
r = run(d, T, A)
files = sorted(os.listdir(os.path.join(A, "data")))
ok("on: exit 0 and the loop continues", r.returncode == 0 and "LOOP-CONTINUES" in r.stdout, (r.returncode, r.stderr[-400:]))
ok("on: both worlds' reports written", "integrity-windia.json" in files and "integrity-zenith.json" in files, files)
ok("on: Zenith next-day accuracy files written beside Windia's", "pricev2-log-zenith.json" in files and "pricev2-report-zenith.json" in files, files)
rep = json.load(open(os.path.join(A, "data", "integrity-windia.json")))
ok("on: the report has the equipment checks", "equip_variants_collapsed" in rep["checks"] and "equip_grade_hides_values" in rep["checks"])
ok("on: the job log is counts only (no item, shop or sender)", not re.search(r"Gauntlets|Glimmer|Shop\d|made-up sender", r.stdout + r.stderr), r.stdout)
ok("on: last board kept for the next comparison", os.path.exists(os.path.join(d, "integ-prev-windia.json")) and os.path.exists(os.path.join(d, "integ-prev-zenith.json")))
r = run(d, T, A, n=1)
ok("off-cycle pass (n not a multiple of 15): nothing runs", r.returncode == 0 and "price integrity" not in r.stdout)
r = run(d, T, A, n=15)
rep2 = json.load(open(os.path.join(A, "data", "integrity-windia.json")))
ok("second run compares with the previous board (update-to-update checks present)", "equip_variant_vanished" in rep2["checks"] and "missing_items" in rep2["checks"])

d, T, A = stage(with_tool=False)
r = run(d, T, A)
files = os.listdir(os.path.join(A, "data"))
ok("rollback: tool removed from main, the step is skipped, exit 0, the loop continues", r.returncode == 0 and "LOOP-CONTINUES" in r.stdout and not any("integrity" in f or "zenith.json" in f and "pricev2" in f for f in files), files)

d, T, A = stage(crash=True)
r = run(d, T, A)
ok("a crashing checker: exit 0, the loop continues, no report", r.returncode == 0 and "LOOP-CONTINUES" in r.stdout and "integrity-windia.json" not in os.listdir(os.path.join(A, "data")), (r.returncode, r.stderr[-300:]))
d, T, A = stage(inputs=False)
r = run(d, T, A)
ok("missing inputs: exit 0, the loop continues", r.returncode == 0 and "LOOP-CONTINUES" in r.stdout, (r.returncode, r.stderr[-300:]))

pub = re.search(r"for f in (hunt[^;]*); do \[ -f /tmp/arch/data/\$f\.json \]", yml)
ok("the public copy list names no integrity or accuracy file", pub and not re.search(r"integrity|pricev2|accuracy", pub.group(1)), pub and pub.group(1))
ok("nothing else in pump.yml copies or adds an integrity file to the public branch", not re.search(r"(cp|add)[^\n]*integrity", yml))

print("%d failed" % fails if fails else "all passed")
sys.exit(1 if fails else 0)
