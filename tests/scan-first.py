"""The browser scanner's first minute (Dec 2 2026).
1. The world is read off the Change Channel window's title bar, and only there: a whole world name in the title
   counts, the same word in chat or on a shop sign never does, and an unreadable title reads as nothing.
2. When the game names another world than the page, nothing is sent until the player switches, and then everything
   read this session takes the game's world.
3. The page hears which equips still need a hover, and gets the rows of the shop just read.
The pictures here are drawn, not taken from the game: they prove the rules, not the reader on real pixels."""
import os, sys, json, time, shutil, tempfile, types, importlib
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)

tmp = tempfile.mkdtemp(); bs = os.path.join(tmp, "b"); shutil.copytree(os.path.join(ROOT, "scan", "py"), bs)
js = types.ModuleType("js"); js.grab_rect = js.frame_info = lambda *a: None; sys.modules["js"] = js
sys.path.insert(0, bs); os.chdir(bs)
import watcher as bw, scanglue, fmparse
bw.HERE = bs; scanglue.init("Tester", "")
bw.send_inbox = lambda cfg, docs, **k: True          # nothing leaves this test

def font(px):
    for p in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"):
        if os.path.isfile(p): return ImageFont.truetype(p, px)
    return ImageFont.load_default()

def dialog(title, k=1.0, chat=None, bar=True, lit=7):
    """A Change Channel window as the readers see it: a blue title bar with the world's name, rows of ten grey
    channel buttons with one lit blue, on a dark game picture. chat: a line of text drawn below, outside the window."""
    W, H = int(1150 * k), int(900 * k)
    im = Image.new("RGB", (W, H), (38, 44, 52)); d = ImageDraw.Draw(im)
    bw_, bh, gap = int(64 * k), int(26 * k), int(8 * k)
    x0 = (W - (10 * bw_ + 9 * gap)) // 2; y0 = int(300 * k)
    if bar:
        d.rectangle([x0 - 6, y0 - int(1.6 * bh), x0 + 10 * bw_ + 9 * gap + 6, y0 - int(0.35 * bh)], fill=(40, 90, 200))
        d.text((x0 + 10, y0 - int(1.5 * bh)), title, fill=(255, 255, 255), font=font(int(24 * k)))
    n = 0
    for r in range(4):
        for c in range(10):
            n += 1
            x = x0 + c * (bw_ + gap); y = y0 + r * (bh + gap)
            d.rectangle([x, y, x + bw_ - 1, y + bh - 1], fill=(120, 170, 240) if n == lit else (182, 182, 182))
    if chat: d.text((x0, H - int(80 * k)), chat, fill=(255, 255, 255), font=font(int(22 * k)))
    return im

# 1. the world, off the title bar only
for k in (1.0, 0.75, 1.33):
    ok("title read: WINDIA at size %.2f" % k, scanglue.read_world(dialog("WINDIA", k)) == "Windia")
    ok("title read: ZENITH at size %.2f" % k, scanglue.read_world(dialog("ZENITH", k)) == "Zenith")
ok("a world named in chat, with no title bar, reads as nothing", scanglue.read_world(dialog("", chat="S> Zenith mesos ZENITH ZENITH", bar=False)) is None)
ok("the title wins over chat that names the other world", scanglue.read_world(dialog("WINDIA", chat="ZENITH ZENITH ZENITH")) == "Windia")
ok("a title that names no world reads as nothing", scanglue.read_world(dialog("CHANNEL")) is None)
ok("a title naming both worlds reads as nothing", scanglue.read_world(dialog("WINDIA ZENITH")) is None)
ok("a picture with no window reads as nothing", scanglue.read_world(Image.new("RGB", (1150, 900), (38, 44, 52))) is None)

# 1b. the real windows (the owner's pictures, Dec 2 2026), set in a dark game picture at three sizes. Windia has 40
# channels; Zenith opened with 10, a window the watcher's own reader never read, so Zenith scans carried no channel.
FX = os.path.join(ROOT, "tests", "fixtures")
for name, world, ch in (("chw-windia.png", "Windia", 29), ("chw-zenith.png", "Zenith", 5)):
    src = Image.open(os.path.join(FX, name)).convert("RGB")
    for k in (1, 2, 3):
        big = src.resize((src.width * k, src.height * k), Image.NEAREST)
        game = Image.new("RGB", (max(1150, big.width + 200), max(900, big.height + 300)), (30, 34, 40)); game.paste(big, ((game.width - big.width) // 2, 200))
        ok("real %s window x%d: world read off the title" % (world, k), scanglue.read_world(game) == world, scanglue.read_world(game))
        ok("real %s window x%d: channel %d read" % (world, k, ch), fmparse.read_channel_dialog(game) == ch, fmparse.read_channel_dialog(game))
        if world == "Windia": ok("real Windia window x%d: the short-window reader leaves the full 40 alone" % k, scanglue.short_dialog(game) is None)
ok("a drawn window with no Cancel under it (a row may be hidden) gives no channel from the short reader", scanglue.short_dialog(dialog("ZENITH")) is None)

# 2. a mismatch holds sending; switching retags this session's rows
S, cfg = scanglue.ST["store"], scanglue.ST["cfg"]
shop = lambda seller, item, p: {"seller": seller, "rows": [{"i": item, "p": p, "q": 1, "known": True, "so": False}]}
old = shop("OldTimer", "Elixir", 600); S.add_shop(old, when=time.time() - 86400)      # read yesterday, in Windia
scanglue.set_world("Windia")
[S.add_shop(shop("ZenGal", "Elixir", 4400)) for _ in range(2)]
ok("before any read of the game's world, sending is on", cfg["publish"] and not scanglue.ST["hold"])
scanglue.ST["gw"] = "Zenith"; scanglue._hold()
ok("the game says Zenith, the page says Windia: sending is held", scanglue.ST["hold"] == "world" and cfg["publish"] is False)
ok("publish() sends nothing while held", scanglue.publish() is False)
n = scanglue.retag("Zenith"); scanglue.set_world("Zenith")
rows = {r["s"]: r.get("w") for d in S.published_docs() for r in d["rows"]}
ok("switching: this session's rows take the game's world", rows.get("ZenGal") == "Zenith", rows)
ok("switching: rows from before this session keep theirs", rows.get("OldTimer") is None, rows)
ok("switching: the hold lifts and sending is back on", not scanglue.ST["hold"] and cfg["publish"] is True)
scanglue.ST["gw"] = "Windia"; scanglue._hold()
ok("held again if the game later names the other world", scanglue.ST["hold"] == "world")
scanglue.set_world("Windia")
ok("and lifted by the matching choice", not scanglue.ST["hold"] and cfg["publish"] is True)
# the title agreed once (Windia), then the game names Zenith: a world change mid-session; rows already read stay put
scanglue.ST["ok_t"] = time.time(); S.add_shop(shop("WinGuy", "Elixir", 610)); S.add_shop(shop("WinGuy", "Elixir", 610))
scanglue.ST["gw"] = "Zenith"; scanglue._hold(); n2 = scanglue.retag("Zenith"); scanglue.set_world("Zenith")
rows = {r["s"]: r.get("w") for d in S.published_docs() for r in d["rows"]}
ok("a world change after the title once agreed: rows already read keep their world", n2 == 0 and rows.get("WinGuy") is None, rows)
scanglue.set_world("Windia"); scanglue.ST["gw"] = None

# 3. hovers still wanted, and the rows of the last shop
eq = next((n for n in ("Work Gloves", "Brown Work Gloves", "Steel Shield") if bw.needs_stats(n)), None)
ok("an equip with slots is known to need stats", bool(eq), eq)
base = scanglue.need_hover()
S.add_shop(shop("EquipGuy", eq, 50000)); S.add_shop(shop("EquipGuy", "Elixir", 700))
ok("an equip passed without a hover is counted, a potion is not", scanglue.need_hover() == base + 1, scanglue.need_hover())
key = next(k for k in S.d["shop"] if json.loads(k)[1].lower().startswith("equipguy") and json.loads(k)[2] == eq)
S.d["shop"][key]["x"] = {"SLOTS": 5}
ok("once its stats are read it stops counting", scanglue.need_hover() == base)
ok("counts carry the hover number for the page", "need" in json.loads(scanglue.counts()))
bw.worker.last_shop = ("h", time.time(), {"seller": "RowGuy", "rows": [{"i": eq, "p": 50000, "q": 1, "so": False, "known": True}, {"i": "Elixir", "p": 7000, "q": 10, "so": True, "known": True}, {"i": "???", "p": 5, "q": 1, "so": False, "known": False}]}, None)
lr = scanglue._last_rows()
ok("last shop rows: seller, price, bundle, sold, and which are equips", lr["seller"] == "RowGuy" and lr["rows"][0]["e"] and not lr["rows"][1]["e"] and lr["rows"][1]["so"] and lr["rows"][1]["q"] == 10 and not lr["rows"][2]["k"], lr)

# which equips in the last shop already have their stats: the page marks the rest "needs hover"
S.add_shop({"seller": "RowGuy", "rows": [{"i": eq, "p": 50000, "q": 1, "so": False, "known": True}]})
lr = scanglue._last_rows(); ok("last shop rows: an equip not yet hovered is marked unread", lr["rows"][0].get("x") is False, lr["rows"][0])
k2 = next(k for k in S.d["shop"] if json.loads(k)[1].lower().startswith("rowguy") and json.loads(k)[2] == eq); S.d["shop"][k2]["x"] = {"SLOTS": 5}
lr = scanglue._last_rows(); ok("last shop rows: once its stats are read it is marked read", lr["rows"][0].get("x") is True and "x" not in lr["rows"][1], lr["rows"][:2])

print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
