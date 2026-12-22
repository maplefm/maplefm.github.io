"""Planted faults for the backup's second home: each breaks one safety rule of tools/backupoutside.py (or of the server's read
rule) in a scratch copy, and tests/backup-outside.mjs must FAIL on a check (a crash doesn't count).  Run: python3 tests/backup-outside-faults.py"""
import os, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
J, S = "tools/backupoutside.py", "worker/src/index.js"
F = [("runs while switched off", J, 'if os.environ.get("ACCOUNTS_OUTSIDE_ON") != "1":', "if False:"),
     ("a damaged part is stored", J, 'if len(b) != p["bytes"] or hashlib.sha256(b).hexdigest() != p["sha256"]:', "if False:"),
     ("stores into a public repository", J, 'repo.get("private") is not True', "False"),
     ("not read back", J, "if back != blob:", "if False:"),
     ("a spoiled copy stays", J, "if back is not None: self.drop(a)", "pass"),
     ("a file never read back counts as a copy", J, ' and a.get("label") == SEEN}', "}"),
     ("not marked, and nobody says so", J, '[0] != 200: raise Stop("the stored copy could not be marked', '[0] == 1: raise Stop("the stored copy could not be marked'),
     ("a week is kept by its first copy, complete or not", J, "if k is None or (not good(k) and good(i)):", "if k is None:"),
     ("parts of an unfinished run can be read", S, "if (SEALED_KEY.test(key) && !(await", "if (false && !(await"),
     ("the reading key's reach is not looked at", J, 'if st == 200: raise Stop("the reading key', 'if st == 1: raise Stop("the reading key'),
     ("no clear answer about it is taken as fine", J, "if st != 400: raise Stop", "if st == 400 and False: raise Stop"),
     ("half an upload blocks the next try", J, "if old: self.drop(old)", "pass"),
     ("the token follows to the file's address", J, 'web("GET", h["Location"], sleep', 'web("GET", h["Location"], self.t, sleep'),
     ("an incomplete copy thins out old ones", J, "if not fresh_whole: return", ""),
     ("only the newest is kept, complete or not", J, "whole[-1:] + ids[-1:]", "ids[-1:]"),
     ("an incomplete copy satisfies the check", J, '.endswith(".ok.zip")', '.endswith(".zip")'),
     ("no limit on deletions in a run", J, "[:5]:", ":"),
     ("old ones are kept 14 days only", J, "now - at > 31 * DAY", "now - at > 14 * DAY and i < max(ids)"),
     ("a late copy is not reported", J, "LATE_H = 50", "LATE_H = 500"),
     ("a refused token reads as fine", J, 'except Stop as e: ok, detail = False, str(e)', 'except Stop as e: ok, detail = True, str(e)'),
     ("everything in the folder can be read", S, r"v1\/\d{8}T\d{6}Z-[0-9a-f]{8}\/(manifest\.json|part-\d{4})$/", r".+$/"),
     ("a sealed copy can be written", S, '(req.method === "GET" && SEALED_KEY.test(key))', "SEALED_KEY.test(key)")]
def one(f):
    name, file, a, b = f; d = tempfile.mkdtemp()
    try:
        for x in ("worker", "worker-backup", "tools"): shutil.copytree(os.path.join(ROOT, x), os.path.join(d, x), ignore=shutil.ignore_patterns("node_modules"))
        os.makedirs(os.path.join(d, "tests")); [shutil.copy(os.path.join(ROOT, "tests", x), os.path.join(d, "tests")) for x in ("backup-outside.mjs", "backup-fake.mjs")]
        for x in ("package.json",):
            if os.path.exists(os.path.join(ROOT, x)): shutil.copy(os.path.join(ROOT, x), d)
        p = os.path.join(d, file); s = open(p, encoding="utf-8").read()
        if s.count(a) < 1: return name, "NOT PLANTED", ""
        open(p, "w", encoding="utf-8").write(s.replace(a, b))
        r = subprocess.run(["node", "--no-warnings", "--experimental-sqlite", os.path.join(d, "tests", "backup-outside.mjs")], capture_output=True, text=True, timeout=300)
        fails = [l for l in r.stdout.splitlines() if l.startswith("FAIL")]
        return name, "caught" if fails else ("CRASHED" if r.returncode else "MISSED"), fails[0][:130] if fails else r.stderr[-300:]
    finally: shutil.rmtree(d, ignore_errors=True)
base = one(("the code as it is", J, "LATE_H = 50 ", "LATE_H = 50 ")); assert base[1] == "MISSED", base      # it has to pass first
with ThreadPoolExecutor(3) as ex: out = list(ex.map(one, F))
for n, s, x in out: print("%-12s %s | %s" % (s, n, x))
bad = [n for n, s, _ in out if s != "caught"]; print("%d planted, %d not caught" % (len(out), len(bad))); sys.exit(1 if bad else 0)
