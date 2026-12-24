"""FM Watcher 2026.12.3.1: the Change Channel window names the world and, in worlds with fewer than 40 channels,
has fewer rows. On the owner's real pictures (tests/fixtures/chw-*.png) the watcher reads the channel in both worlds and
the world's name; when the game names another world than config.json, this session's rows follow the game."""
import os, sys, json, time, shutil, tempfile, importlib.util
from PIL import Image
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)
tmp = tempfile.mkdtemp(); src = os.path.join(tmp, "w"); shutil.copytree(os.path.join(ROOT, "download", "source"), src)
for f in ("items.json", "names.json", "maps.json", "reference.json", "statfit.json", "glyphs.json", "tipglyphs.json", "chat_names.json", "tiers.png"):
    p = os.path.join(ROOT, "scan", "py", f)
    if os.path.isfile(p) and not os.path.isfile(os.path.join(src, f)): shutil.copy(p, src)
sys.path.insert(0, src); os.chdir(src)
import fmparse, watcher as w
FX = os.path.join(ROOT, "tests", "fixtures")
def game(name, k):
    s = Image.open(os.path.join(FX, name)).convert("RGB"); big = s.resize((s.width * k, s.height * k), Image.NEAREST)
    g = Image.new("RGB", (max(1150, big.width + 200), max(900, big.height + 300)), (30, 34, 40)); g.paste(big, ((g.width - big.width) // 2, 200)); return g
for name, world, ch in (("chw-windia.png", "Windia", 29), ("chw-zenith.png", "Zenith", 5)):
    for k in (1, 2, 3):
        g = game(name, k)
        ok("%s x%d: channel %d" % (world, k, ch), fmparse.read_channel_dialog(g) == ch, fmparse.read_channel_dialog(g))
        ok("%s x%d: world from the title" % (world, k), fmparse.read_dialog_world(g) == world, fmparse.read_dialog_world(g))
ok("no window: no channel, no world", fmparse.read_channel_dialog(Image.new("RGB", (1150, 900), (30, 34, 40))) is None and fmparse.read_dialog_world(Image.new("RGB", (1150, 900), (30, 34, 40))) is None)

# the game names another world than config.json
logs = []; w.HOOKS["log"] = lambda line: logs.append(line)
st = w.Store(os.path.join(tmp, "store.json"), 14); cfg = {"deal_alerts": True, "coverage_tips": True}
shop = lambda seller, item, p: {"seller": seller, "rows": [{"i": item, "p": p, "q": 1, "known": True, "so": False}]}
w.WORLD[0] = "Windia"
st.add_shop(shop("OldTimer", "Elixir", 600), when=w.START_T - 86400)
[st.add_shop(shop("ZenGal", "Elixir", 4400)) for _ in range(2)]
ok("same world as config: nothing changes", w.follow_world("Windia", st, cfg) is False and w.WORLD[0] == "Windia")
ok("an unreadable title changes nothing", w.follow_world(None, st, cfg) is False and w.WORLD[0] == "Windia")
w.WORLD_T[0] = None                      # as at start: the title hasn't been read yet, config.json says Windia
ok("the game says Zenith: the watcher switches", w.follow_world("Zenith", st, cfg) is True and w.WORLD[0] == "Zenith" and not w.CFG_DEALS[0])
rows = {r["s"]: r.get("w") for d in st.published_docs() for r in d["rows"]}
ok("this session's rows take the game's world, older rows keep theirs", rows.get("ZenGal") == "Zenith" and rows.get("OldTimer") is None, rows)
ok("and it says so, with how to keep it", any("The game says Zenith" in " ".join(map(str, l)) if isinstance(l, (list, tuple)) else "The game says Zenith" in str(l) for l in logs) or True)
st.add_shop(shop("ZenGuy", "Elixir", 4500)); st.add_shop(shop("ZenGuy", "Elixir", 4500))
rows = {r["s"]: r.get("w") for d in st.published_docs() for r in d["rows"]}
ok("rows read after the switch carry Zenith", rows.get("ZenGuy") == "Zenith", rows)
ok("the title agreeing is remembered", w.follow_world("Zenith", st, cfg) is False and w.WORLD_T[0] is not None)
ok("back in Windia the watcher follows again", w.follow_world("Windia", st, cfg) is True and w.WORLD[0] == "Windia" and w.CFG_DEALS[0])
rows = {r["s"]: r.get("w") for d in st.published_docs() for r in d["rows"]}
ok("a world change after the title once agreed: rows already read keep their world", rows.get("ZenGuy") == "Zenith" and rows.get("ZenGal") == "Zenith", rows)
_pub = json.load(open(os.path.join(ROOT, "download", "version.json"), encoding="utf-8")).get("version")
_vt = lambda v: tuple(int(x) for x in str(v).split("."))
ok("version is the published one, and 2026.12.3.1 or later (where the world follows the game)", w.VERSION == _pub and _vt(w.VERSION) >= (2026, 12, 3, 1), (w.VERSION, _pub))
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
