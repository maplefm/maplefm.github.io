"""Watchdog "Visitors' browsers" check (Cycle 8, finding N): confirmed crashes (phone, desktop) keep the two-visitor
alert; unconfirmed ones ("<dev>-unconfirmed": another tab found a visit that died, which may be a tab closed while the
page was busy) are always shown and alert at three; script errors keep the three-visitor rule.

Runs the real check code from tools/watchdog.py (section 2d) with the beacon answer stood in. Offline.
    python3 tests/watchdog-visitors.py            WATCHDOG=<planted copy> runs it against another watchdog.py"""
import json, os, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
src = open(os.environ.get("WATCHDOG", os.path.join(ROOT, "tools", "watchdog.py")), encoding="utf-8").read()
block = src[src.index("# 2d. Real visitors"):src.index("# 2e.")]
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails += 1

def run(answer):
    checks = []
    ns = {"json": json, "get": lambda url: (200, json.dumps(answer), 12),
          "check": lambda name, good, detail="", ms=None, fix=None: checks.append({"name": name, "ok": bool(good), "detail": detail})}
    exec(compile(block, "watchdog.py", "exec"), ns)
    return [c for c in checks if c["name"] == "Visitors' browsers"][0]

def beacons(crash=None, errs=None):
    return {"m": 15, "boot": {"desktop": 9, "phone": 3}, "crash": crash or {}, "jserr": {}, "errs": errs or []}

c = run(beacons())
ok("1. no crashes: green", c["ok"] and "0 crashed" in c["detail"], c)
c = run(beacons({"desktop": 2}))
ok("2. two confirmed desktop crashes: red (the Dec 20 rule kept)", not c["ok"] and "2 crashed" in c["detail"], c)
c = run(beacons({"phone": 1, "desktop": 1}))
ok("3. one phone and one desktop confirmed crash: red", not c["ok"], c)
c = run(beacons({"desktop": 1}))
ok("4. one confirmed crash: green, and named", c["ok"] and "1 crashed (1 desktop)" in c["detail"], c)
c = run(beacons({"desktop-unconfirmed": 1}))
ok("5. one unconfirmed (finding N: a tab closed while busy): green, shown, not counted as crashed", c["ok"] and "0 crashed" in c["detail"] and "1 unconfirmed" in c["detail"], c)
c = run(beacons({"desktop-unconfirmed": 2}))
ok("6. two unconfirmed: green, shown", c["ok"] and "2 unconfirmed" in c["detail"], c)
c = run(beacons({"desktop-unconfirmed": 2, "phone-unconfirmed": 1}))
ok("7. three unconfirmed: red (a pattern is never missed)", not c["ok"] and "3 unconfirmed" in c["detail"], c)
c = run(beacons({"desktop": 2, "desktop-unconfirmed": 1}))
ok("8. confirmed crashes alert whatever the unconfirmed count", not c["ok"] and "2 crashed" in c["detail"] and "1 unconfirmed" in c["detail"], c)
c = run(beacons(errs=[{"dev": "desktop", "msg": "TypeError: x", "n": 3, "u": 3}]))
ok("9. script error on three visitors: red (unchanged)", not c["ok"] and "script error on 3" in c["detail"], c)
print("FAIL %d" % fails if fails else "all watchdog visitor checks pass")
sys.exit(1 if fails else 0)
