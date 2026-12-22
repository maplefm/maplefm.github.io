"""FM Watcher hover counts by shop row band and game window size (Cycle 8, section 6). Counts only: the watcher never
sends a picture or a window size, only which of four size classes a rest happened in. Made-up values only.
Checks the watcher's helpers, that a rest and a cut-off popup are counted with their band and class, and that the
server keeps every key the watcher can send (and nothing else).   Run: python3 tests/hover-display.py"""
import os, re, shutil, sys, tempfile, glob

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = []
def ok(cond, what):
    print(("ok   " if cond else "FAIL ") + what)
    if not cond: fails.append(what)

tmp = tempfile.mkdtemp(); b = os.path.join(tmp, "b")
shutil.copytree(os.path.join(ROOT, "download", "source"), b)
for f in glob.glob(os.path.join(ROOT, "scan", "py", "*.json")) + glob.glob(os.path.join(ROOT, "scan", "py", "*.png")):
    if not os.path.exists(os.path.join(b, os.path.basename(f))): shutil.copy(f, b)
cwd = os.getcwd(); sys.path.insert(0, b); os.chdir(b)
import watcher as w
os.chdir(cwd)
w.HV_FILE = os.path.join(tmp, "hover_counts.json")

ok([w.row_band(i) for i in (0, 2, 3, 5, 6, 8, None)] == ["top", "top", "mid", "mid", "bot", "bot", "top"], "shop rows 1-3 top, 4-6 middle, 7+ bottom")
ok([w.win_class((0, 0, 1024, h)) for h in (600, 699, 700, 799, 800, 899, 900, 1080)] == ["g_s", "g_s", "g_m", "g_m", "g_l", "g_l", "g_xl", "g_xl"], "four window size classes by height")
ok(w.win_class(None) is None and w.win_class(("x",)) is None, "no window: no size class")

w.HV.update(day="", c={}); w.SCREEN["low"] = False
w.hv_rest((0, 0, 1024, 768), 7)
c = dict(w.HV["c"])
ok(c == {"rest": 1, "rest_bot": 1, "g_m": 1}, "a rest on row 8 of a 768-pixel window: rest, bottom band, middle size")
w.SCREEN["low"] = True; w.hv_rest((0, 0, 1280, 900), 0); w.SCREEN["low"] = False
ok(w.HV["c"].get("scrlow") == 1 and w.HV["c"].get("rest_top") == 1 and w.HV["c"].get("g_xl") == 1, "a rest while the window runs past the screen is counted as such")
ok(set(w.HV["c"]) <= set(w.HV_KEYS), "every counted key is a known hover key")
ok(not any(re.search(r"\d{3,}", k) for k in w.HV_KEYS), "no key carries a pixel size")

src = open(os.path.join(ROOT, "download", "source", "watcher.py"), encoding="utf-8").read()
ok("hv_rest(game, idx)" in src and src.count('hv("rest")') == 1, "the rest is counted only through hv_rest (band and size with it)")
ok('if cut and not tip: hv("cut_" + row_band(extra.get("row")))' in src, "a cut-off popup is counted with its row band")

inbox = open(os.path.join(ROOT, "tools", "inbox.py"), encoding="utf-8").read()
m = re.search(r"HV_KEYS = \{([^}]*)\}", inbox)
server = set(re.findall(r'"([a-z_]+)"', m.group(1))) if m else set()
ok(set(w.HV_KEYS) <= server, "the server keeps every hover key the watcher sends")
ok(server <= set(w.HV_KEYS), "the server keeps nothing the watcher doesn't send")
cap = re.search(r'list\(d\["hv"\]\.items\(\)\)\[:(\d+)\]', inbox)
ok(cap and int(cap.group(1)) >= len(w.HV_KEYS), "the server reads at least as many keys as the watcher has (%s)" % (cap.group(1) if cap else "?"))

shutil.rmtree(tmp, ignore_errors=True)
print("%d failed" % len(fails) if fails else "all passed")
sys.exit(1 if fails else 0)
