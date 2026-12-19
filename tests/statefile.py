"""The inbox state is one file per scanner, so no file can reach GitHub's 100 MB limit (Dec 1 2026: the single file was at 95 MB)."""
import os, sys, json, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import statefile
d = tempfile.mkdtemp(); p = os.path.join(d, "inbox_state.json")
old = {"pull": {"a": 1}, "ids": {"abc123": {"nm": "Brann", "docs": {"k": {"rows": {"1": [1]}}}}, "x/y": {"nm": "odd"}}}
json.dump(old, open(p, "w"))
s = statefile.load(p); assert s == old, "reads the old single file"
statefile.save(p, s); assert not os.path.exists(p), "the old file is removed once moved"
assert statefile.load(p) == old, "the folder reads back the same state"
assert statefile.save(p, old) == 0, "nothing rewritten when nothing changed"
old["ids"]["abc123"]["nm"] = "Zik2"; assert statefile.save(p, old) == 1, "one changed scanner, one file written"
del old["ids"]["x/y"]; statefile.save(p, old); assert statefile.load(p) == old, "a scanner taken out loses its file"
# a scanner past BIG is kept as one file per day (Dec 7 2026: the partner's file alone reached 93.8 MB)
statefile.BIG = 500
big = {"nm": "P", "docs": {"2026-12-0%d|watcher-shop" % i: {"at": "x", "rows": {"é%d" % j: {"p": j} for j in range(30)}} for i in range(1, 6)}}
old["ids"]["big1"] = big; statefile.save(p, old); pd = os.path.join(d, "inbox_state", "parts", "big1")
assert len(os.listdir(pd)) == 5 and statefile.load(p) == old, "a big scanner is split by day and reads back the same"
assert statefile.save(p, old) == 0, "nothing rewritten when nothing changed, split or not"
big["docs"]["2026-12-05|watcher-shop"]["rows"]["new"] = {"p": 1}; assert statefile.save(p, old) == 1, "a new row rewrites only its own day"
del big["docs"]["2026-12-01|watcher-shop"]; statefile.save(p, old); assert len(os.listdir(pd)) == 4 and statefile.load(p) == old, "a forgotten day loses its file"
gone = os.path.join(pd, "2026-12-03_watcher-shop.json"); keepb = open(gone).read(); os.remove(gone)
try: statefile.load(p); raise SystemExit("a missing day must stop the run, never be read as empty")
except FileNotFoundError: pass
open(gone, "w").write(keepb)
statefile.BIG = 10 ** 9; statefile.save(p, old); assert not os.path.exists(pd) and statefile.load(p) == old, "back under the line: one file again"
statefile.BIG = 500; statefile.save(p, old); del old["ids"]["big1"]; statefile.save(p, old)
assert not os.path.exists(pd) and statefile.load(p) == old, "a split scanner taken out loses its files"
open(os.path.join(d, "inbox_state", "ids", "abc123.json"), "w").write("{broken")
try: statefile.load(p); raise SystemExit("a broken file must stop the run, never start from empty")
except ValueError: pass
print("statefile ok")
