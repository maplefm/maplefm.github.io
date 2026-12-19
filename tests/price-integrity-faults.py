"""Planted faults for tools/priceintegrity.py (thread 03, Cycle 4; Cycle 5: copies tools/equipintegrity.py beside it): each mutant must make tests/price-integrity.py fail (exit 1, no crash). Run: python3 tests/price-integrity-faults.py"""
import os, shutil, subprocess, sys, tempfile
REPO = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = open(os.path.join(REPO, "tools/priceintegrity.py")).read()
M = [
 ("bargains held too", '            if why:\n                lows.append', '            why = why or "low"\n            if why:\n                lows.append'),
 ("no stale check", 'STALE_MIN = 45 ', 'STALE_MIN = 10 ** 9 '),
 ("board's own marks ignored", 'and not r.get("check") and not (r.get("v2") or {}).get("odd")', ''),
 ("equips judged on the plain typical", 'or it.get("cat") in EQUIP: continue', ': continue'),
 ("log names the held items", 'print("price integrity: %s, %d checks, %d for review" % (out["status"], len(R.checks), len(R.quarantine)))', 'print("price integrity: %s %s" % (out["status"], [q["item"] for q in R.quarantine]), [w for w, _ in []])'),
 ("history flags today", 'first < d < last - DAY * 1000', 'd in new'),
 ("world check off", 'if both else "ok", both', 'if False else "ok", both'),
 ("duplicates counted from one sender", 'if len(v) > 1)', 'if len(v) > 0)'),
 ("thin items held like priced ones", 'if r.get("conf") == "lead": thin.append(i); continue', 'pass'),
 ("placeholder asks not checked", 'if (len(d) >= 8 and len(set(d)) == 1) or t >= BIG:', 'if False:'),
 ("placeholder test too wide (any repeated digits)", 'if (len(d) >= 8 and len(set(d)) == 1) or t >= BIG:', 'if len(set(d)) == 1 or t >= BIG:'),
 ("impossible range not checked", 'if num(lo) and num(hi) and not (lo <= t * 1.0001 and t <= hi * 1.0001): bad.append(r.get("item"))', 'pass'),
]
res = []
for name, a, b in M:
    assert a in SRC, name
    d = tempfile.mkdtemp(); os.makedirs(d + "/tools"); os.makedirs(d + "/tests")
    open(d + "/tools/priceintegrity.py", "w").write(SRC.replace(a, b, 1)); shutil.copy(os.path.join(REPO, "tools/equipintegrity.py"), d + "/tools/")
    shutil.copy(os.path.join(REPO, "tests/price-integrity.py"), d + "/tests/")
    r = subprocess.run([sys.executable, d + "/tests/price-integrity.py"], capture_output=True, text=True)
    crash = "Traceback" in r.stderr + r.stdout
    caught = r.returncode == 1 and not crash and "FAIL" in r.stdout
    res.append(caught)
    print(("caught " if caught else "MISSED ") + name + ("" if caught else " | exit %d crash %s" % (r.returncode, crash)) + (" | " + [l for l in r.stdout.splitlines() if l.startswith("FAIL")][0][:110] if caught else ""))
print("%d of %d planted faults caught" % (sum(res), len(res)))
sys.exit(0 if all(res) else 1)
