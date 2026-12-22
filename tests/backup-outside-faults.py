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
     ("a file never read back counts as a copy", J, 'm = LABEL.fullmatch(a.get("label") or "")', 'm = LABEL.fullmatch(a.get("label") or "%s 2099-01-01 %d %064d" % (SEEN, a.get("size"), 0))'),
     ("another size than was stored counts", J, 'a.get("size") != int(m.group(2)) or ', ""),
     ("GitHub's changed fingerprint counts", J, 'a.get("digest") not in (None, "sha256:" + m.group(3))', "False"),
     ("stored copies are never read again", J, "same = arch.again(have[i])", "same = True"),
     ("only the newest is read again", J, "[:AGAIN])):", "[:0])):"),
     ("the newest is not read again", J, "sorted(have)[-1:] + sorted(have, key", "sorted(have)[:0] + sorted(have, key"),
     ("no answer is taken for damage", J, "if b is None: return None", "if b is None: b = b''"),
     ("a copy that is gone is not missed", J, "sum(i not in have for i in held)", "0"),
     ("a lost copy is forgotten at once", J, "else: lost[i] = int(now);", "else:"),
     ("a lost copy is told for good", J, "if now - t < LOST_DAYS * DAY and i not in have}", "}"),
     ("a damaged one is not fetched again", J, "for i in gone[:5]:", "for i in []:"),
     ("nobody tells that nothing is read again", J, "> UNREAD_DAYS * DAY", "> 9999 * DAY"),
     ("a copy from the future keeps it green", J, "if made(max(have)) > now + 3600:", "if False:"),
     ("the check does not ask whether the archive is private", J, "arch.private(); have = stored(arch.assets()); whole", "have = stored(arch.assets()); whole"),
     ("a hanging GitHub holds the check", J, 'UNTIL[0] = time.time() + CHECK_S', "pass"),
     ("no answer looks like a broken copy", J, "isinstance(e, Busy)", "False"),
     ("the list of stored copies fails in silence", J, '{"body": body})[0] != 200:', '{"body": body})[0] == 1:'),
     ("not marked, and nobody says so", J, '[0] != 200: raise Stop("the stored copy could not be marked', '[0] == 1: raise Stop("the stored copy could not be marked'),
     ("a week is kept by its first copy, complete or not", J, "if k is None or (not good(k) and good(i)):", "if k is None:"),
     ("parts of an unfinished run can be read", S, "if (SEALED_KEY.test(key) && !(await", "if (false && !(await"),
     ("the reading key's reach is not looked at", J, 'if st == 200: raise Stop("the reading key', 'if st == 1: raise Stop("the reading key'),
     ("no clear answer about it is taken as fine", J, "if st != 400: raise Stop", "if st == 400 and False: raise Stop"),
     ("not there is taken for not allowed", J, "if st != 400: raise Stop", "if st not in (400, 404): raise Stop"),
     ("a refused mark is not told", J, 'if same == "unmarked": bad.append("a damaged copy could not be marked as damaged"); ', 'if same == "unmarked": '),
     ("a copy that can't be marked is not brought back", J, "if i not in have or i in rotten]", "if i not in have]"),
     ("the check does not miss the list", J, "if index is None: return False,", "if index is None: index = [], {}\n    if False: return False,"),
     ("the daily run does not miss the list", J, "if have and index is None:", "if False:"),
     ("a copy that can't be read again is not told", J, "if same is None: bad.append", "if False: bad.append"),
     ("half an upload blocks the next try", J, "if old: self.drop(old)", "pass"),
     ("the token follows to the file's address", J, 'web("GET", h["Location"], sleep', 'web("GET", h["Location"], self.t, sleep'),
     ("an incomplete copy thins out old ones", J, "[:5] if fresh_whole else []", "[:5]"),
     ("only the newest is kept, complete or not", J, "whole[-1:] + ids[-1:]", "ids[-1:]"),
     ("an incomplete copy satisfies the check", J, '.endswith(".ok.zip")', '.endswith(".zip")'),
     ("no limit on deletions in a run", J, "too_old(have, now)[:5]", "too_old(have, now)"),
     ("old ones are kept 14 days only", J, "now - at > 31 * DAY", "now - at > 14 * DAY and i < max(ids)"),
     ("a late copy is not reported", J, "LATE_H = 62", "LATE_H = 500"),
     ("a refused token reads as fine", J, 'except Stop as e: ok, detail, busy = False, str(e)', 'except Stop as e: ok, detail, busy = True, str(e)'),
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
base = one(("the code as it is", J, "LATE_H = 62 ", "LATE_H = 62 ")); assert base[1] == "MISSED", base      # it has to pass first
with ThreadPoolExecutor(3) as ex: out = list(ex.map(one, F))
for n, s, x in out: print("%-12s %s | %s" % (s, n, x))
bad = [n for n, s, _ in out if s != "caught"]; print("%d planted, %d not caught" % (len(out), len(bad))); sys.exit(1 if bad else 0)
