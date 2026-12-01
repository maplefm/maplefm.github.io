"""The inbox state is one file per scanner, so no file can reach GitHub's 100 MB limit (Dec 1 2026: the single file was at 95 MB)."""
import os, sys, json, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import statefile
d = tempfile.mkdtemp(); p = os.path.join(d, "inbox_state.json")
old = {"pull": {"a": 1}, "ids": {"abc123": {"nm": "Zik", "docs": {"k": {"rows": {"1": [1]}}}}, "x/y": {"nm": "odd"}}}
json.dump(old, open(p, "w"))
s = statefile.load(p); assert s == old, "reads the old single file"
statefile.save(p, s); assert not os.path.exists(p), "the old file is removed once moved"
assert statefile.load(p) == old, "the folder reads back the same state"
assert statefile.save(p, old) == 0, "nothing rewritten when nothing changed"
old["ids"]["abc123"]["nm"] = "Zik2"; assert statefile.save(p, old) == 1, "one changed scanner, one file written"
del old["ids"]["x/y"]; statefile.save(p, old); assert statefile.load(p) == old, "a scanner taken out loses its file"
open(os.path.join(d, "inbox_state", "ids", "abc123.json"), "w").write("{broken")
try: statefile.load(p); raise SystemExit("a broken file must stop the run, never start from empty")
except ValueError: pass
print("statefile ok")
