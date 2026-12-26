"""When the pump rebuilds Zenith's prices. They count Zenith's own scans and the stream reads placed in Zenith, so a change
in either rebuilds them on the next pass; a missing scan file rebuilds nothing and leaves the prices as they are; a build
that failed is tried again. Runs the pump's own two lines from .github/workflows/pump.yml, pass by pass, with a stand-in
for the build. Then the watchdog's own check: Zenith prices left behind are told in private. No network, made-up data.
  python3 tests/zenith-rebuild.py       PUMP_YML=<file> checks another copy   (exit 1 on a failure, 3 if it crashed)"""
import ast, json, os, re, shutil, subprocess, sys, tempfile, time, traceback
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = 0
def ok(name, cond, note=""):
    global fails
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(note)[:300])); fails += 0 if cond else 1

def lines():
    y = open(os.environ.get("PUMP_YML") or os.path.join(ROOT, ".github/workflows/pump.yml"), encoding="utf-8").read()
    key = re.findall(r"^ *(zsig=.*)$", y, re.M); run = re.findall(r'^ *(if \[ -n "\$zsig" \].*)$', y, re.M)
    assert len(key) == len(run) == 1 and "SNAP_WORLD=zenith" in run[0] and "$T/snapshot.py" in run[0], "the pump's Zenith lines moved"
    return key[0] + "\n" + run[0]

# the build's stand-in: writes what it read into the price file and notes the pass; can fail, hang up, or see a file change
BUILD = '''import json, os, sys
n = open("pass").read().strip(); todo = json.load(open("todo.json")).get(n, {})
if os.environ.get("SNAP_WORLD") != "zenith": sys.exit(9)
read = {f: open("data/" + f).read() for f in ("inbox-zenith.json", "streams.json", "streams-vods.json") if os.path.exists("data/" + f)}
for f, v in todo.get("during", {}).items(): open("data/" + f, "w").write(v)
open("builds", "a").write(n + ("F" if todo.get("fail") else "") + " ")
if todo.get("fail"): sys.exit(todo["fail"])
open(sys.argv[3], "w").write(json.dumps(read))
'''
def passes(steps, todo=None, count=20, flags="set -e"):   # set -e: how GitHub starts the step
    """steps: {pass: {file: content, or None to take it away}} before that pass. Returns (builds, the price file after each pass)"""
    t = tempfile.mkdtemp()
    try:
        os.makedirs(t + "/data"); os.makedirs(t + "/T")
        open(t + "/T/snapshot.py", "w").write(BUILD); json.dump({str(k): v for k, v in (todo or {}).items()}, open(t + "/todo.json", "w"))
        open(t + "/data/summary-zenith.json", "w").write("before"); open(t + "/builds", "w").close()
        sh = [flags, "git() { :; }", "T=$PWD/T", 'lastz=""']
        for n in range(1, count + 1):
            for f, v in steps.get(n, {}).items():
                sh.append("rm -f data/" + f if v is None else "printf %%s '%s' > data/%s" % (v, f))
            sh += ["n=%d; echo $n > pass" % n, lines(), "cp data/summary-zenith.json price.%d" % n]
        sh.append("echo done")
        r = subprocess.run(["bash", "-c", "\n".join(sh)], cwd=t, capture_output=True, text=True, timeout=60)
        stopped = [] if r.stdout.strip().endswith("done") else ["THE LOOP STOPPED"]        # no more passes: no prices at all
        price = lambda f: open(f).read() if os.path.exists(f) else "no pass"
        return open(t + "/builds").read().split() + stopped, [price(t + "/price.%d" % n) for n in range(1, count + 1)]
    finally: shutil.rmtree(t, ignore_errors=True)

try:
    START = {"inbox-zenith.json": "[a]", "streams.json": "[s0]", "streams-vods.json": "[v0]"}
    b, p = passes({1: START})
    ok("nothing new: built once at the start and on the 15th pass only", b == ["1", "15"], b)
    b, p = passes({1: START, 4: {"streams.json": "[s0,z1]"}, 9: {"streams-vods.json": "[v0,z2]"}})
    ok("the scan feed is silent but its file is there: a stream read rebuilds on that same pass", b == ["1", "4", "9", "15"], b)
    ok("... and the new read is in the prices", "z1" in p[3] and "z1" not in p[2] and "z2" in p[8], p[3])
    b, p = passes({1: START, 5: {"inbox-zenith.json": "[a,b]"}})
    ok("a new scan rebuilds as before", b == ["1", "5", "15"], b)
    b, p = passes({1: START, 5: {"inbox-zenith.json": "[a,b]", "streams.json": "[s0,z1]"}})
    ok("both in one pass: one build, with both", b == ["1", "5", "15"] and "a,b" in p[4] and "z1" in p[4], (b, p[4]))
    b, p = passes({1: START, 5: {"streams.json": "[s0,z1]"}}, {5: {"during": {"streams.json": "[s0,z1,z2]"}}})
    ok("a read that lands while the prices are being built is in the next pass's build, not lost", b == ["1", "5", "6", "15"] and "z2" not in p[4] and "z2" in p[5], (b, p[5]))
    for code, what in ((1, "fails"), (124, "runs out of time")):
        b, p = passes({1: START, 4: {"streams.json": "[s0,z1]"}}, {4: {"fail": code}, 5: {"fail": code}})
        ok("a build that %s twice is tried again on each pass until it works" % what, b == ["1", "4F", "5F", "6", "15"], b)
        ok("... the prices stay as they were until then", p[3] == p[4] == p[2] and "z1" in p[5], p[3])
    b, p = passes({1: {k: v for k, v in START.items() if k != "inbox-zenith.json"}, 5: {"streams.json": "[s0,z1]"}})
    ok("no scan file at all: nothing is built, not on a stream read and not on the 15th pass", b == [], b)
    ok("... and the prices on file are left exactly as they are", set(p) == {"before"}, set(p))
    b, p = passes({1: START, 6: {"inbox-zenith.json": None}, 8: {"streams.json": "[s0,z1]"}, 17: {"inbox-zenith.json": "[a]"}})
    ok("the scan file goes missing: no build until it is back, then at once", b == ["1", "17"], b)
    ok("... the last good prices stay up meanwhile", len(set(p[:16])) == 1 and "z1" in p[16], p[16])
    b, p = passes({1: {"inbox-zenith.json": "[a]"}, 6: {"streams.json": "[z1]"}})
    ok("stream files not there yet: the loop goes on, and the first one rebuilds", b == ["1", "6", "15"], b)

    # Zenith prices that stopped are told: the watchdog's own check, with the two public files handed to it
    src = open(os.path.join(ROOT, "tools/watchdog.py"), encoding="utf-8").read()
    fn = next(x for x in ast.parse(src).body if isinstance(x, ast.FunctionDef) and x.name == "price_data")
    now = 1_800_000_000
    def told(windia, zenith, pumping=True):
        def ask(get, url, read, wait=None):
            age = zenith if "zenith" in url else windia
            return read(json.dumps({"rows": [0] * 500, "at": (now - age * 60) * 1000})), 200, 1, 1
        env = {"ask": ask, "json": json, "time": time}; exec(compile(ast.Module([fn], []), "watchdog", "exec"), env)
        return env["price_data"](None, now, pumping)
    r = told(5, 61); ok("Zenith prices over an hour old while Windia's are new: the watchdog's price check fails and names Zenith", r[0] is False and "Zenith prices are 61 min old" in r[1], r)
    r = told(5, 40); ok("... 40 minutes is no alarm", r[0] is True, r)
except Exception:
    traceback.print_exc(); print("CRASHED"); sys.exit(3)
print("all passed" if not fails else "%d failed" % fails)
sys.exit(1 if fails else 0)
