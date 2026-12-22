"""Stream reader: which live channels get the few places (Dec 22 2026, decision S2).
The server watches about 10 of 30-70 live Classic channels, and they differ a lot (the top 10 gave 76% of rows). Free
places now go to channels that showed the most shops per hour lately, and a live Zenith channel goes first (streams are
Zenith's only source besides the partner). Made-up channels only; no network (the worlds file is passed in).
  python3 tests/stream-pick.py [STREAM_DIR]     STREAM_DIR defaults to download/stream (pass an older copy to compare)"""
import sys, os, json, time, tempfile, shutil, zipfile, importlib.util
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SDIR = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, "download", "stream")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note != "" else "")); cond or fails.append(name)
tmp = tempfile.mkdtemp(); app = os.path.join(tmp, "app")
with zipfile.ZipFile(os.path.join(ROOT, "download", "FMWatcher.zip")) as z: z.extractall(tmp)
shutil.move(os.path.join(tmp, "FMWatcher"), app)
for f in os.listdir(SDIR):
    if f.endswith((".py", ".json", ".png")): shutil.copy(os.path.join(SDIR, f), app)
json.dump({"publish": False, "keep_days": 14, "name": "streams", "streams": {}}, open(os.path.join(app, "config.json"), "w"))
cwd = os.getcwd(); sys.path.insert(0, app); argv = sys.argv; sys.argv = [argv[0]]
spec = importlib.util.spec_from_file_location("stream_reader", os.path.join(app, "stream_reader.py"))
SR = importlib.util.module_from_spec(spec); spec.loader.exec_module(SR)
sys.argv = argv; os.chdir(cwd)
cfg = SR.load_config(); st = cfg["streams"]; st["max_streams"] = 3
need = [n for n in ("rank_key", "swap_out", "note_yield", "zenith_hashes", "sw_hash", "shop_rate", "prior_rate", "load_yield") if not hasattr(SR, n)]
ok("the reader has the channel-picking helpers", not need, ",".join(need))
if need:
    # today's order, for the record: Classic titles first, then viewers
    live = [{"login": "bigview", "name": "BigView", "title": "MapleStory Classic chill", "viewers": 900},
            {"login": "shopzen", "name": "ShopZen", "title": "maplestory classic FM", "viewers": 20}]
    live.sort(key=lambda c: (SR.wanted(cfg, c)[1] != "Classic", -c["viewers"]))
    ok("a busy Zenith shop channel goes ahead of a big channel with no shops", live[0]["login"] == "shopzen", [c["login"] for c in live])
    print("\n%d failed" % len(fails)); sys.exit(1)

# the same hash as the site (board.js swHash / tools/streamworld.py cyrb53)
spec2 = importlib.util.spec_from_file_location("streamworld", os.path.join(ROOT, "tools", "streamworld.py"))
SW = importlib.util.module_from_spec(spec2); spec2.loader.exec_module(SW)
for s in ("ShopZen", "Über", "國際服", ""):
    ok("hash matches the site's for %r" % s, SR.sw_hash("clubfm-stream-world:" + s) == SW.public_key(s))

now = 2_000_000_000.0
iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(t))
worlds = {"v": 2, "at": iso(now - 600), "wh": [SW.public_key("BigView")], "zh": [SW.public_key("ShopZen")], "pw": [], "px": []}
SR._ZEN.update({"t": -1e18, "at": -1e18, "zh": set()})
zh = SR.zenith_hashes(cfg, now, fetch=lambda: worlds)
ok("Zenith channels come from the worlds file", SR.is_zenith("ShopZen", zh) and not SR.is_zenith("BigView", zh))
SR._ZEN.update({"t": -1e18, "at": -1e18, "zh": set()})
ok("a worlds file over 12 h old puts nothing first", SR.zenith_hashes(cfg, now, fetch=lambda: dict(worlds, at=iso(now - 13 * 3600))) == set())
SR._ZEN.update({"t": -1e18, "at": -1e18, "zh": set()})
def boom(): raise OSError("offline")
ok("no worlds file: nothing first, no crash", SR.zenith_hashes(cfg, now, fetch=boom) == set())
SR._ZEN.update({"t": -1e18, "at": -1e18, "zh": set()})
SR.zenith_hashes(cfg, now, fetch=lambda: worlds)
ok("a failed refresh an hour later keeps the last good file while it is under 12 h old", SR.zenith_hashes(cfg, now + 3700, fetch=boom) == zh)
ok("... and drops it once it is", SR.zenith_hashes(cfg, now + 13 * 3600, fetch=boom) == set())

# shops per hour from watching
class Ch:
    def __init__(self, login, name, shops=0, started=now - 7200, title="MapleStory Classic"):
        self.login, self.name, self.shops, self.started, self.title = login, name, shops, started, title
y = {}
a, b = Ch("rich", "Rich"), Ch("poor", "Poor")
for i in range(120):                                  # an hour in 30 s steps
    a.shops += 1 if i % 4 == 0 else 0                 # 30 shops an hour
    SR.note_yield(y, {"rich": a, "poor": b}, 30)
ok("shops per hour counted while watched", 29 <= y["rich"]["s"] <= 31 and abs(y["rich"]["h"] - 1) < 0.01, y)
ok("a watched channel with no shops keeps its hours (so it can sink)", abs(y.get("poor", {}).get("h", 0) - 1) < 0.01 and y.get("poor", {}).get("s", 1) == 0, y.get("poor"))
SR.note_yield(y, {}, 7 * 86400)
ok("counts halve over a week", 14 <= y["rich"]["s"] <= 16 and abs(y["rich"]["h"] - 0.5) < 0.01, y["rich"])
y = {"rich": {"s": 30.0, "h": 1.0}, "poor": {"s": 0.0, "h": 2.0}, "mid": {"s": 10.0, "h": 2.0}}
p = SR.prior_rate(y)
ok("an unknown channel is assumed middling", p == 5.0, p)
ok("one lucky shop in a minute doesn't beat a proven channel", SR.shop_rate({"x": {"s": 1, "h": 0.02}}, "x", 5) < SR.shop_rate(y, "rich", 5))

# order of live channels
live = [{"login": "bigview", "name": "BigView", "title": "MapleStory Classic chill", "viewers": 900},
        {"login": "poor", "name": "Poor", "title": "Classic grind", "viewers": 300},
        {"login": "rich", "name": "Rich", "title": "classic fm merching", "viewers": 15},
        {"login": "shopzen", "name": "ShopZen", "title": "maplestory classic FM", "viewers": 20},
        {"login": "notclassic", "name": "Other", "title": "maplestory just chatting", "viewers": 5000}]
order = sorted(live, key=lambda c: SR.rank_key(cfg, c, y, zh, p))
ok("order: Zenith, then most shops per hour, unknown in the middle, no shops last, not-Classic after all",
   [c["login"] for c in order] == ["shopzen", "rich", "bigview", "poor", "notclassic"], [c["login"] for c in order])
st["pick_by_shops"] = False; st["zenith_first"] = False
order = sorted(live, key=lambda c: SR.rank_key(cfg, c, y, zh, p))
ok("both settings off: today's order (Classic, then viewers)", [c["login"] for c in order] == ["bigview", "poor", "shopzen", "rich", "notclassic"], [c["login"] for c in order])
st["pick_by_shops"] = True; st["zenith_first"] = True

# making room when every place is taken
chans = {"bigview": Ch("bigview", "BigView", started=now - 3600), "poor": Ch("poor", "Poor", started=now - 3600), "rich": Ch("rich", "Rich", started=now - 3600)}
zwait = [live[3]]
ok("a live Zenith channel takes the weakest Windia place", SR.swap_out(cfg, chans, zwait, y, zh, p, now) == "poor", SR.swap_out(cfg, chans, zwait, y, zh, p, now))
young = {k: Ch(k, v.name, started=now - 300) for k, v in chans.items()}
ok("... but not a channel watched under 10 minutes", SR.swap_out(cfg, young, zwait, y, zh, p, now) is None)
ok("a free place: nobody is swapped", SR.swap_out(cfg, {"rich": chans["rich"]}, zwait, y, zh, p, now) is None)
zch = {"shopzen": Ch("shopzen", "ShopZen", started=now - 3600), "z2": Ch("z2", "ShopZen", started=now - 3600), "rich": Ch("rich", "Rich", started=now - 3600)}
ok("a Zenith channel never pushes out another Zenith channel", SR.swap_out(cfg, {"shopzen": zch["shopzen"], "z2": zch["z2"], "x": Ch("x", "ShopZen")}, zwait, y, zh, p, now) is None)
y2 = dict(y, star={"s": 40.0, "h": 2.0})
star = [{"login": "star", "name": "Star", "title": "Classic shops", "viewers": 1}]
ok("a proven channel with 2x the shops per hour takes the weakest place watched 30+ min", SR.swap_out(cfg, chans, star, y2, zh, p, now) == "poor")
ok("an unproven channel (under an hour watched) never pushes anyone out", SR.swap_out(cfg, chans, [{"login": "new", "name": "New", "title": "Classic", "viewers": 1}], y2, zh, p, now) is None)
ok("under 2x: nobody is swapped", SR.swap_out(cfg, {"rich": chans["rich"], "mid": Ch("mid", "Mid", started=now - 3600), "bigview": chans["bigview"]}, [{"login": "poor", "name": "Poor", "title": "Classic", "viewers": 1}], dict(y, poor={"s": 12.0, "h": 2.0}), zh, p, now) is None)
st["zenith_first"] = False
ok("zenith_first off: a Zenith channel waits like any other", SR.swap_out(cfg, chans, zwait, y, zh, p, now) is None)
st["zenith_first"] = True

# the yield file
SR.YIELD_FILE = os.path.join(tmp, "stream_yield.json")
SR.save_yield({"a": {"s": 3.0, "h": 1.5}})
ok("the yield file reads back", SR.load_yield() == {"a": {"s": 3.0, "h": 1.5}})
json.dump({"a": {"s": -1, "h": 1}, "b": {"s": "x", "h": 1}, "c": [1], "d": {"s": True, "h": 1}, "e": {"s": 2, "h": 4}}, open(SR.YIELD_FILE, "w"))
ok("a damaged entry is skipped, not trusted", SR.load_yield() == {"e": {"s": 2.0, "h": 4.0}}, SR.load_yield())
open(SR.YIELD_FILE, "w").write("{broken")
ok("a broken file starts fresh", SR.load_yield() == {})
ok("the yield file isn't in stream_data (where every .json is a channel's store)", os.path.dirname(SR.YIELD_FILE) != os.path.join(app, "stream_data") and "stream_data" not in os.path.basename(SR.YIELD_FILE))
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
