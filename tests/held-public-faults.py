"""Planted faults for tests/held-public.py (Dec 22 2026): each is put into a copy of the site, the real check runs on the
copy, and it has to fail on the line that names the problem. A copy that can't build a board doesn't count as caught.
Run: python3 tests/held-public-faults.py"""
import os, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
B = "assets/board.js"
FAULTS = [
    # the one found on Dec 22 2026: judged again from scratch at every look, so a price that moved let a posted deal out
    ("a posted deal is let go when it no longer looks like one", B, "  var s = seen ? seen[0] : 0;\n", "  var s = seen ? seen[0] : 0; if (!bits) return 0;\n",
     "FAIL Windia: posted, then the typical price fell: it no longer looks like a deal", "FAIL Zenith: posted, then the typical price fell: it no longer looks like a deal"),
    ("the hold judges an equip by its item's price only, as before Dec 22", B, "})) by(l[0], B_LINE);", "})) by(0, B_LINE);",
     "FAIL seen again: still held 14 minutes after the first scan"),
    ("the 10 minutes run from the first scan, not the post", B, "return post.sent <= open ? post.sent + HOLD_S : open;", "return start + HOLD_S;",
     "FAIL nine minutes after the post, nothing of them is on the public board"),
    ("a post Discord never clearly answered counts as not posted", B, "maybe = post ? post.maybe : 0;", "maybe = 0;",
     "FAIL Windia: Discord gave no clear answer 8 minutes ago", "FAIL Zenith: Discord gave no clear answer 8 minutes ago"),
    ("the price command reads the members' board", "tools/vault.py", "    if jp is j: return j\n", "    return j\n",
     "FAIL and none of them is a held listing's price or seller"),
    ("the hold forgets the price the pump settled on", B, "typ: Math.max(it.typ || 0, it.typHead || 0), hl", "typ: it.typHead || it.typ || 0, hl",
     "FAIL and none of them is a held listing's price or seller"),
    ("the deals list waits out the hold too, so members get equipment deals late", B, "var pool = PUMP_BUILD ? ", "var pool = false ? ",
     "FAIL control: the members' deals list has the equipment deals at once"),
    ("seeing a listing again restarts its wait", B, "HNOTES = PUMPH.held || {}", "HNOTES = {}",
     "FAIL seen again: public 15 minutes after the first scan"),
    ("the server isn't told that older scans saw a held listing too", B, "HOLDOLD[r.s0 || r.s] = 1;", "",
     "FAIL Windia: the server takes a held listing out of the uploads of earlier hours too", "FAIL Zenith: the server takes a held listing out of the uploads of earlier hours too"),
    ("one copy sold gives away the one still held", B, "(!r.so || t > young)", "!r.so",
     "FAIL Windia: one copy sold, the same seller still has another at that price"),
    ("Zenith is judged by Windia's record of posts", "tools/snapshot.py", '("_zenith" if ALT else "")', '""',
     "FAIL Zenith: the same, 11 minutes after its post: public"),
    ("the protections go into the public prices", "tools/vault.py", '    pub["public"] = True\n', '    pub["public"] = True; pub["held"] = {}\n',
     "FAIL no public file carries the protections"),
    ("the job's log says how many are held", "tools/snapshot.py", '"built" if held is not None and held >= 0', '"built %s" % held if held is not None and held >= 0',
     "FAIL the job's public log never says how many"),
]
ONLY = os.environ.get("ONLY", "")       # every change runs the one the owner's rule is about; all of them run weekly (smoke.yml, qa-faults)
def plant(f):
    name, path, a, b, *want = f
    d = tempfile.mkdtemp()
    try:
        for x in ("assets", "tools", "data", "worker"): shutil.copytree(os.path.join(root, x), os.path.join(d, x), ignore=shutil.ignore_patterns("node_modules"))
        shutil.copy(os.path.join(root, "index.html"), d)
        p = os.path.join(d, path); s = open(p, encoding="utf-8").read()
        if s.count(a) != 1: return name, False, "the fault could not be planted (%d places)" % s.count(a)
        open(p, "w", encoding="utf-8").write(s.replace(a, b))
        shutil.copy(os.path.join(d, "assets/board.js"), os.path.join(d, "assets/board.min.js"))      # the page loads the built file
        r = subprocess.run([sys.executable, os.path.join(root, "tests/held-public.py"), d], capture_output=True, text=True, timeout=600)
        return name, all(w in r.stdout for w in want) and " passed, " in r.stdout, "\n".join(l[:160] for l in r.stdout.splitlines() if not l.startswith("ok"))[-1800:] + r.stderr[-300:]
    finally: shutil.rmtree(d, ignore_errors=True)
fails = 0
with ThreadPoolExecutor(2) as ex:
    for name, ok, x in ex.map(plant, [f for f in FAULTS if ONLY in f[0]]):
        print(("ok   caught: " if ok else "FAIL missed: ") + name + ("" if ok else " | " + x)); fails += 0 if ok else 1
if not any(ONLY in f[0] for f in FAULTS): print("FAIL no such fault:", ONLY); fails = 1
sys.exit(1 if fails else 0)
