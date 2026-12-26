"""The browser scanner when this browser never picked a world (Dec 26 2026). The World box used to start at
Windia, so a new Zenith player sent Zenith shops to Windia's prices until the game named the world. Now:
1. Nothing is sent until the player picks a world or the Change Channel window names it, and the player is told.
2. What was read meanwhile takes that world once it's known: by the player's pick, or the game's.
3. What a visit read and never got a world for is never sent later: not after a reload, not with the next visit's
   first sending. It is removed at the next visit, and the player is told how many.
4. Browsers that picked a world before work as they did.
Made-up shops only; nothing leaves this test."""
import os, sys, json, time, shutil, tempfile, types
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)

tmp = tempfile.mkdtemp(); bs = os.path.join(tmp, "b"); shutil.copytree(os.path.join(ROOT, "scan", "py"), bs)
js = types.ModuleType("js"); js.grab_rect = js.frame_info = lambda *a: None; sys.modules["js"] = js
sys.path.insert(0, bs); os.chdir(bs)
import watcher as bw, scanglue
bw.HERE = bs
SENT = []
def visit(world="Windia", picked=False):
    """A new page load: the worker starts the glue, then the page tells it the world (as worker.js does)."""
    scanglue.ST["log"].clear()
    scanglue.init("Tester", "")
    scanglue.watcher.HOOKS["send"] = lambda cfg, docs: SENT.append(docs) or True
    scanglue.set_world(world, picked)
    return scanglue.ST["store"], scanglue.ST["cfg"]
def shop(seller, item="Elixir", p=600): return {"seller": seller, "rows": [{"i": item, "p": p, "q": 1, "known": True, "so": False}]}
def read(S, seller, p=600, when=None):
    for _ in range(2): S.add_shop(shop(seller, p=p), when=when)
def rows(S): return {r["s"]: r.get("w", "Windia") for d in S.published_docs() for r in d["rows"]}
def logs(): return " | ".join(scanglue.ST["log"])
def on_disk(): return json.load(open(os.path.join(bs, "watcher_data_v2.json"), encoding="utf-8"))
def chores_due(S, cfg):
    L = scanglue.ST["L"]; L.last_pub = 0; L.last_save = time.time()
    try: bw.chores(cfg, time.time(), L, S)
    except Exception as e: return "chores error: %s" % e

# a listing from yesterday, sent long ago under a picked world: it must never be touched
S, cfg = visit("Windia", picked=True)
read(S, "OldTimer", when=time.time() - 86400); scanglue.save()

# 1. never picked: held, and said
S, cfg = visit("Windia", picked=False)
ok("never picked: sending is held", scanglue.ST["hold"] == "pick" and cfg["publish"] is False, scanglue.ST["hold"])
ok("never picked: the player is told why, and that closing the page loses what they read", "No world picked yet" in logs() and "Closing this page before that loses what you read." in logs() and "kept" not in logs(), logs())
ok("never picked: no deal line, deal sound or coverage tip (nothing is compared)", bw.CFG_DEALS[0] is False and bw.CFG_COV[0] is False, (bw.CFG_DEALS[0], bw.CFG_COV[0]))
_out = []; bw.HOOKS["log"] = lambda *a: _out.append(" ".join(map(str, a))); bw.HOOKS["sound"] = lambda *a: _out.append("SOUND")
bw.BOARD_TYP["Elixir"] = 100000; bw.CFG_CHIME[0] = True
bw.deal_spot({"seller": "CheapGal", "rows": [{"i": "Elixir", "p": 30000, "q": 1, "known": True}]})
ok("never picked: a cheap Elixir makes no DEAL line and no sound", not any("DEAL" in l or "SOUND" in l for l in _out) and not scanglue.ST["sound"], _out)
read(S, "ZenGal", 4400)
n0 = len(SENT); err = chores_due(S, cfg)
ok("the timed sending sends nothing while held", len(SENT) == n0 and not err, (len(SENT) - n0, err))
ok("Stop or closing the page sends nothing while held", scanglue.publish() is False and len(SENT) == n0)
scanglue.save()
disk = on_disk().get("shop", {})
ok("what was read is saved marked as having no world yet", any(o.get("wq") for k, o in disk.items() if "ZenGal" in k), [o.get("wq") for k, o in disk.items()])
ok("a listing from an earlier visit isn't marked", not any(o.get("wq") for k, o in disk.items() if "OldTimer" in k))

# 2a. the game names the world: taken, with what was read before
scanglue.ST["gw"] = "Zenith"; scanglue._hold()
ok("the game names Zenith: the hold lifts, sending is back on", scanglue.ST["hold"] is None and cfg["publish"] is True, scanglue.ST["hold"])
ok("the game's world is now the page's", bw.WORLD[0] == "Zenith" and scanglue.ST["picked"] is True and scanglue.ST["auto"] == "Zenith")
r = rows(S)
ok("what was read before goes to Zenith", r.get("ZenGal") == "Zenith", r)
ok("the listing from an earlier visit keeps its world", r.get("OldTimer") == "Windia", r)
ok("no listing is left marked", not any(o.get("wq") for o in S.d["shop"].values()))
ok("the player is told where it went", "The game says Zenith" in logs(), logs())
out = json.loads(json.dumps({"auto": scanglue.ST["auto"]}))
ok("the page hears the game's world once, to save it", out["auto"] == "Zenith")
scanglue.ST["auto"] = None
# a late message from the page that still says "not picked" (sent before it saved the game's world) changes nothing
scanglue.set_world("Windia", False)
ok("a late 'not picked' from the page: the game's world stands, nothing held", scanglue.ST["hold"] is None and bw.WORLD[0] == "Zenith", (scanglue.ST["hold"], bw.WORLD[0]))

scanglue.save()                                   # the worker saves every minute and after each sending

# 2b. the player picks by hand
S, cfg = visit("Windia", picked=False)
ok("next visit: what took the game's world is kept, not dropped", rows(S).get("ZenGal") == "Zenith" and "last visit" not in logs(), (rows(S), logs()))
read(S, "WinPick", 700)
scanglue.set_world("Windia", True)
r = rows(S)
ok("picked Windia by hand: the hold lifts", scanglue.ST["hold"] is None and cfg["publish"] is True)
ok("what was read before picking goes to Windia", r.get("WinPick") == "Windia" and not S.d["shop"][next(k for k in S.d["shop"] if "WinPick" in k)].get("wq"), r)
ok("the player is told", "before picking" in logs(), logs())
S, cfg = visit("Windia", picked=False)
read(S, "ZenPick", 800)
scanglue.set_world("Zenith", True)
ok("picked Zenith by hand: what was read before goes to Zenith", rows(S).get("ZenPick") == "Zenith", rows(S))

# 2c. picked one world while the game already named the other: the existing mismatch hold, not a send
S, cfg = visit("Windia", picked=False)
scanglue.ST["gw"] = "Zenith"; scanglue.ST["picked"] = True      # (as if the title was read with the page already picked)
scanglue.set_world("Windia", True)
ok("picked Windia, the game says Zenith: held as a mismatch", scanglue.ST["hold"] == "world" and cfg["publish"] is False, scanglue.ST["hold"])
scanglue.ST["gw"] = None

# 3. a visit that ended with no world: never sent later
S, cfg = visit("Windia", picked=False)
read(S, "Lost", 900); scanglue.save()
S, cfg = visit("Windia", picked=False)
ok("next visit: the listing whose world was never known is removed", not any("Lost" in k for k in S.d["shop"]), [k for k in S.d["shop"] if "Lost" in k])
ok("next visit: the player is told how many", "1 listing from your last visit wasn't sent: its world isn't known." in logs(), logs())
scanglue.set_world("Zenith", True)
ok("picking a world on the next visit doesn't bring it back", "Lost" not in rows(S), rows(S))
S, cfg = visit("Windia", picked=True)
ok("a browser that picked later: still never sent", "Lost" not in rows(S))
# a reload in the middle (no world yet), then the game names it: the earlier visit's listing is not taken along
S, cfg = visit("Windia", picked=False)
read(S, "BeforeReload", 910); scanglue.save()
S, cfg = visit("Windia", picked=False); read(S, "AfterReload", 920)
scanglue.ST["gw"] = "Zenith"; scanglue._hold()
r = rows(S)
ok("a reload with no world: the earlier visit's listing is dropped, not given the world named later", "BeforeReload" not in r and r.get("AfterReload") == "Zenith", r)

# 4. browsers that picked before: unchanged
S, cfg = visit("Zenith", picked=True)
read(S, "Picked", 930)
ok("picked before: nothing held, the world as picked", scanglue.ST["hold"] is None and rows(S).get("Picked") == "Zenith")
n0 = len(SENT); chores_due(S, cfg)
ok("picked before: the timed sending sends", len(SENT) == n0 + 1, len(SENT) - n0)
scanglue.ST["gw"] = "Windia"; scanglue._hold()
ok("picked before: the game naming the other world still holds as before", scanglue.ST["hold"] == "world")
scanglue.ST["gw"] = None; scanglue._hold()
ok("a set_world call without the new argument means picked (older pages)", scanglue.set_world("Zenith") == "Zenith" and scanglue.ST["picked"] is True and not scanglue.ST["hold"])

# 5. the game named the world (never picked), then the player moves to the other world and presses Switch: what was
#    read before the move keeps the game's first world (02's Critical point, Dec 26 2026)
def title(w):     # the Change Channel window opens and names a world, as _world_check does
    if w == bw.WORLD[0]: scanglue.ST["ok_t"] = time.time()
    scanglue.ST["gw"] = w; scanglue._hold()
def switch():     # the Switch button: retag, then the page saves the game's world
    w = scanglue.ST["gw"]; n = scanglue.retag(w); scanglue.set_world(w, True); return n
def clean(): S = scanglue.ST["store"]; S.d["shop"].clear(); S.d["chat"].clear(); S.dirty = True; scanglue.save()
clean()
for first, then in (("Zenith", "Windia"), ("Windia", "Zenith")):
    S, cfg = visit("Windia", picked=False)
    read(S, "Before" + first); title(first); read(S, "During" + first); title(then)
    held = scanglue.ST["hold"]; n = switch(); read(S, "After" + then); r = rows(S)
    ok("never picked, the game names %s, the player moves to %s and presses Switch: %s shops stay %s" % (first, then, first, first),
       held == "world" and n == 0 and r == {"Before" + first: first, "During" + first: first, "After" + then: then}, (held, n, r))
    clean()
S, cfg = visit("Windia", picked=False); read(S, "Mistake")
scanglue.set_world("Zenith", True); title("Windia"); n = switch(); r = rows(S)
ok("picked Zenith by hand, the first title says Windia: Switch moves this visit's shops to Windia (a wrong pick, as before)", n >= 1 and r == {"Mistake": "Windia"}, (n, r))
clean()
for start, picked in (("Windia", False), ("Windia", True)):
    S, cfg = visit(start, picked=picked)
    if not picked: scanglue.set_world("Windia", True)
    read(S, "Early"); title("Zenith"); n1 = switch(); read(S, "Zone"); title("Windia"); held = scanglue.ST["hold"]; n2 = switch(); read(S, "Home"); r = rows(S)
    ok("page on Windia%s, the game says Zenith, Switch; later moves to Windia, Switch again: the Zenith part stays Zenith" % ("" if picked else " (picked on this visit)"),
       n1 >= 1 and held == "world" and n2 == 0 and r == {"Early": "Zenith", "Zone": "Zenith", "Home": "Windia"}, (n1, held, n2, r))
    clean()
# three Switches, and a slip in the World box (02's second review, Dec 26 2026): Switch moves nothing when the page and
# the game last agreed, only the rows since a pick by hand when that came last, and the whole visit when neither did
S, cfg = visit("Windia", picked=False); read(S, "Alfa"); title("Zenith"); title("Windia"); switch(); read(S, "Bravo"); title("Zenith"); switch(); read(S, "Charlie"); r = rows(S)
ok("there and back: Zenith, Windia, Zenith, a Switch each time: each shop keeps its world", r == {"Alfa": "Zenith", "Bravo": "Windia", "Charlie": "Zenith"}, r); clean()
S, cfg = visit("Windia", picked=True); read(S, "Alfa"); title("Zenith"); switch(); read(S, "Bravo"); title("Windia"); switch(); read(S, "Charlie"); title("Zenith"); switch(); read(S, "Delta"); r = rows(S)
ok("a wrong starting world, then two moves with a Switch each", r == {"Alfa": "Zenith", "Bravo": "Zenith", "Charlie": "Windia", "Delta": "Zenith"}, r); clean()
S, cfg = visit("Windia", picked=False); read(S, "Alfa"); title("Zenith"); read(S, "Bravo"); scanglue.set_world("Windia", True); read(S, "Charlie"); title("Zenith"); n = switch(); r = rows(S)
ok("the game named Zenith, a slip in the box says Windia, the game says Zenith, Switch: only what was read since the slip moves back",
   r == {"Alfa": "Zenith", "Bravo": "Zenith", "Charlie": "Zenith"} and n == 1, (n, r)); clean()
S, cfg = visit("Zenith", picked=True); read(S, "Alfa"); title("Zenith"); read(S, "Bravo"); scanglue.set_world("Windia", True); read(S, "Charlie"); title("Windia"); switch(); read(S, "Delta"); r = rows(S)
ok("agreed on Zenith, then a pick of Windia by hand that the game confirms: nothing moves", r == {"Alfa": "Zenith", "Bravo": "Zenith", "Charlie": "Windia", "Delta": "Windia"}, r); clean()
S, cfg = visit("Windia", picked=False); scanglue.set_world("Zenith", True)
ok("picked by hand: deal lines and tips follow the world as before", bw.CFG_DEALS[0] is False and bw.CFG_COV[0] is False)
scanglue.set_world("Windia", True)
ok("picked Windia: deal lines and tips are on again", bw.CFG_DEALS[0] is True and bw.CFG_COV[0] is True)
S, cfg = visit("Windia", picked=False); read(S, "Quince"); read(S, "Rhubarb"); scanglue.save(); S, cfg = visit("Windia", picked=False)
ok("next visit: two dropped listings are counted in one short line", "2 listings from your last visit weren't sent: their world isn't known." in logs(), logs())
read(S, "Saffron"); scanglue.save(); S, cfg = visit("Windia", picked=False)
ok("next visit: one dropped listing", "1 listing from your last visit wasn't sent: its world isn't known." in logs(), logs())
clean()

wk = open(os.path.join(ROOT, "scan", "worker.js"), encoding="utf-8").read()
ok("the worker passes 'picked' on to the glue, at the start and on every update",
   'glue.set_world(world || "Windia", picked !== false);' in wk and "init(m.name, m.ign, m.world, m.picked)" in wk and "glue.set_world(String(m.world), m.picked !== false)" in wk)
src = open(os.path.join(ROOT, "scan", "src", "scanglue.py"), encoding="utf-8").read()
ok("the page's copy of the glue is the same file", src == open(os.path.join(ROOT, "scan", "py", "scanglue.py"), encoding="utf-8").read())
import hashlib
man = json.load(open(os.path.join(ROOT, "scan", "py", "manifest.json")))
bad = [f for f, h in man["files"].items() if hashlib.sha256(open(os.path.join(ROOT, "scan", "py", f), "rb").read()).hexdigest()[:12] != h]
ok("every file's number in scan/py/manifest.json matches the file (so browsers load the new one)", not bad, bad)
print("all ok" if not fails else "%d failed" % len(fails))
sys.exit(1 if fails else 0)
