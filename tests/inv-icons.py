"""tools/invicons.py --refresh, the step that keeps the inventory reader's pictures up to date in the daily item page job.
Made-up items in a temporary folder; nothing of the site is touched. Run: python3 tests/inv-icons.py"""
import contextlib, io, json, os, sys, tempfile
from PIL import Image
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import invicons as V

bad = 0
def ok(n, c, note=""):
    global bad
    bad += not c; print(("ok   " if c else "FAIL ") + n + ("" if c else " | %s" % note))
def quiet(f, *a):
    with contextlib.redirect_stdout(io.StringIO()) as s: return f(*a), s.getvalue()

with tempfile.TemporaryDirectory() as d:
    V.R = d + "/"; V.SHEET, V.LIST = V.R + "assets/inv-icons.webp", V.R + "data/inv-icons.json"
    for f in ("assets", "data", "i"): os.mkdir(V.R + f)
    items = []
    def pic(i, c): Image.new("RGBA", (30, 28), c + (255,)).save(V.R + "i/%d.png" % i)
    def add(i, name, c=None): items.append([name, i, 0]); pic(i, c or (i % 251, i // 251 % 251, 90)); save(items)
    def save(L): json.dump({"kinds": ["Use:Potion"], "items": L}, open(V.R + "data/itemdb.json", "w"))
    def names(): return {r[0] for r in json.load(open(V.LIST))["items"]}
    def at(i): j = json.load(open(V.LIST)); p = next(r[2] for r in j["items"] if r[1] == i); return Image.open(V.SHEET).convert("RGBA").getpixel((p % V.COLS * V.SIDE + 5, p // V.COLS * V.SIDE + 5))[:3]
    for k in range(200): add(2000000 + k, "Potion %d" % k)
    quiet(V.build); ok("nothing changed: nothing to do", V.behind() == 0, V.behind())
    add(2000900, "New Potion"); r, s = quiet(V.refresh, 20)
    ok("one new item waits on an ordinary day", "New Potion" not in names() and not r, s)
    r, s = quiet(V.refresh, 1); ok("and goes in on Monday", "New Potion" in names() and not r and V.behind() == 0, s)
    pic(2000003, (250, 10, 10)); ok("a corrected picture counts", V.behind() == 1, V.behind())
    quiet(V.refresh, 1); ok("and is the one in the sheet afterwards", at(2000003) == (250, 10, 10), at(2000003))
    items[5][0] = "Renamed Potion"; save(items); ok("a renamed item counts", V.behind() == 1, V.behind()); quiet(V.refresh, 1)
    for k in range(20): add(2001000 + k, "Patch %d" % k)
    r, s = quiet(V.refresh, 20); ok("a game patch with 20 new items doesn't wait for Monday", "Patch 19" in names(), s)
    was = open(V.LIST).read(), open(V.SHEET, "rb").read(); save([["X %d" % k, i[1], 0] for k, i in enumerate(items[:100])]); r, s = quiet(V.refresh, 1)
    ok("half the item list gone: the sheet is kept, and the step says so", (open(V.LIST).read(), open(V.SHEET, "rb").read()) == was and r and "kept" in s, s)
print("%d failed" % bad if bad else "all passed"); sys.exit(bool(bad))
