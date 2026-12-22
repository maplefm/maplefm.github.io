"""Planted faults for tests/held-public.py (Dec 22 2026): each is put into a copy of the site, the real check runs on the
copy, and it has to fail on the line that names the problem. A copy that can't build a board doesn't count as caught.
Run: python3 tests/held-public-faults.py"""
import os, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAULTS = [
    ("the hold judges an equip by its item's price only, as before Dec 22", "assets/board.js", "if (r && l.u < r.typ * HOLD_CUT) return 2;", "",
     "FAIL snap.json: nothing a held listing carries"),
    ("the 10 minutes run from the scan, not the post", "assets/board.js", "if (!PUMP_BUILD) return l.t + HOLD;", "return l.t + HOLD;",
     "FAIL nine minutes after the post, nothing of them is on the public board"),
    ("the price command reads the members' board", "tools/vault.py", "    if jp is j: return j\n", "    return j\n",
     "FAIL and none of them is a held listing's price or seller"),
    ("the hold forgets the price the pump settled on", "assets/board.js", "Math.max(it.typ || 0, it.typHead || 0) * HOLD_CUT", "Math.min(it.typ || 0, it.typHead || it.typ || 0) * HOLD_CUT",
     "FAIL and none of them is a held listing's price or seller"),
    ("the deals list waits out the hold too, so members get equipment deals late", "assets/board.js", "var pool = PUMP_BUILD ? ", "var pool = false ? ",
     "FAIL control: the members' deals list has the equipment deals at once"),
    ("seeing a listing again restarts its wait", "tools/snapshot.py", "json.dumps(first()))", '"{}")',
     "FAIL seen again: public 15 minutes after the first scan"),
    ("the first scans go into the public prices", "tools/vault.py", '    pub["public"] = True\n', '    pub["public"] = True; pub["held"] = {}\n',
     "FAIL no public file carries the first scans"),
    ("the job's log says how many are held", "tools/snapshot.py", '"built" if held is not None and held >= 0', '"built %s" % held if held is not None and held >= 0',
     "FAIL the job's public log never says how many"),
]
def plant(f):
    name, path, a, b, want = f
    d = tempfile.mkdtemp()
    try:
        for x in ("assets", "tools", "data", "worker"): shutil.copytree(os.path.join(root, x), os.path.join(d, x), ignore=shutil.ignore_patterns("node_modules"))
        shutil.copy(os.path.join(root, "index.html"), d)
        p = os.path.join(d, path); s = open(p, encoding="utf-8").read()
        if s.count(a) != 1: return name, False, "the fault could not be planted (%d places)" % s.count(a)
        open(p, "w", encoding="utf-8").write(s.replace(a, b))
        shutil.copy(os.path.join(d, "assets/board.js"), os.path.join(d, "assets/board.min.js"))      # the page loads the built file
        r = subprocess.run([sys.executable, os.path.join(root, "tests/held-public.py"), d], capture_output=True, text=True, timeout=600)
        return name, want in r.stdout and " passed, " in r.stdout, r.stdout[-600:] + r.stderr[-300:]
    finally: shutil.rmtree(d, ignore_errors=True)
fails = 0
with ThreadPoolExecutor(2) as ex:
    for name, ok, x in ex.map(plant, FAULTS):
        print(("ok   caught: " if ok else "FAIL missed: ") + name + ("" if ok else " | " + x)); fails += 0 if ok else 1
sys.exit(1 if fails else 0)
