"""The public repository carries no person-linked pay data (data step of the payout privacy work, Dec 18 2026).
If this fails, someone has put pay data back on the public site: do not merge, and never undo the data step by
reverting it. Run: python3 tests/pay-public-data.py"""
import json, os, subprocess, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import payconfig
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:200]))
    if not c: fails += 1
pay = json.load(open(os.path.join(ROOT, "data", "pay.json"), encoding="utf-8"))
ok("public pay.json has no person keys", not [k for k in payconfig.PERSON_KEYS if k in pay], [k for k in payconfig.PERSON_KEYS if k in pay])
ok("public pay.json has no rollover hold list", "hold" not in (pay.get("rollover") or {}))
tracked = subprocess.run(["git", "ls-files", "data/payouts.json", "data/pay-people.json", "data/health-detail.json"], cwd=ROOT, capture_output=True, text=True).stdout.split()
ok("no payout record or private pay file is tracked", not tracked, tracked)
print("all passed" if not fails else "%d failed" % fails); sys.exit(1 if fails else 0)
