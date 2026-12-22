"""The stat hunt list (Nov 30 2026): equipment still up with no stats read, ready for a scanner to go hover.
A full read, a sale, the shop seen again without it, or 12 hours unseen takes it off; so does no channel or room.
Non-equipment and equipment with no slots never appear. Fresh deals inside the Mega Deals hold stay off."""
import json, os, sys, tempfile, shutil, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools")); import hunt
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)))
    if not cond: fails.append(name)
now = int(time.time()); tmp = tempfile.mkdtemp(); data = os.path.join(tmp, "data"); os.makedirs(data)
def r(s, i, p, t, c=5, room="FM12", x=None, so=False, w=None):
    o = {"s": s, "i": i, "p": p, "q": 1, "t": t, "c": c, "r": room}
    if x: o["x"] = x
    if so: o["so"] = True
    if w: o["w"] = w
    return o
rows = [r("SomeName", "Work Gloves", 2500000, now - 300),                                  # unread, up: listed
        r("ReadOne", "Work Gloves", 3000000, now - 300), r("ReadOne", "Work Gloves", 3000000, now - 200, x={"ATT": 5, "SLOTS": 0, "CRIT": 1}),
        r("SoldOne", "Work Gloves", 900000, now - 900), r("SoldOne", "Work Gloves", 900000, now - 100, so=True),
        r("GoneOne", "Work Gloves", 800000, now - 3000), r("GoneOne", "Elixir", 500, now - 100),   # shop seen later, gloves gone
        r("OldOne", "Work Gloves", 700000, now - 13 * 3600),
        r("NoRoom", "Work Gloves", 600000, now - 100, room="chat"),
        r("Potion", "Elixir", 900, now - 100),
        r("Deal", "Work Gloves", 1000, now - 60),
        r("Near", "Work Gloves", 1550, now - 800), r("PartRead", "Work Gloves", 1900000, now - 800, x={"ATT": 9}), r("Waited", "Work Gloves", 1550, now - 1000),
        r("SlotsOnly", "Work Gloves", 650000, now - 100, x={"SLOTS": 5})]                    # slots alone isn't a full read
json.dump([{"at": "x", "src": "watcher-shop", "who": "A", "rows": rows}], open(os.path.join(data, "watcher.json"), "w"))
json.dump([{"at": "x", "src": "watcher-shop", "who": "P", "rows": [r("ZenSeller", "Work Gloves", 4000000, now - 100, w="Zenith")]}], open(os.path.join(data, "inbox-zenith.json"), "w"))
json.dump([{"asof": now, "gaps": []}], open(os.path.join(data, "discord_dealfeed.json"), "w")); json.dump([{"asof": now, "gaps": []}], open(os.path.join(data, "discord_dealfeed_zenith.json"), "w"))
summ = {"rows": [{"item": "Work Gloves", "typ": 2000, "basis": "clean", "hl": [[2600000, 5, 0, {"ATT": 9}]]}]}
L = hunt.build(data, summ, ROOT)
names = [e["seller"] for e in L]
ok("an unread copy still up is listed, in the asked shape", L and L[0] == {"seller": "SomeName", "channel": 5, "room": 12, "item": "Work Gloves", "price": 2500000, "seen": now - 300, "clean": 2000, "read": None, "statItem": True}, L[:1])
ok("a full stats read takes it off", "ReadOne" not in names, names)
ok("a sale takes it off", "SoldOne" not in names, names)
ok("the shop seen again without it takes it off", "GoneOne" not in names, names)
ok("12 hours unseen takes it off", "OldOne" not in names, names)
ok("no channel and room, not listed", "NoRoom" not in names, names)
ok("non-equipment never listed", "Potion" not in names, names)
ok("a fresh deal stays in the Mega Deals hold", "Deal" not in names, names)
ok("nor anything the board still holds: 20% under, 13 minutes old, or half read and cheap for a good line", "Near" not in names and "PartRead" not in names, names)
ok("and it is listed once its wait is over", "Waited" in names, names)
ok("slots alone isn't a full read", "SlotsOnly" in names, names)
ok("Zenith never in Windia's list", "ZenSeller" not in names, names)
hold_key = lambda s, p: "%s|work gloves|%d" % (s.lower().replace("l", "i").replace("t", "f").replace("v", "w").replace("rn", "m"), p)
L2 = [e["seller"] for e in hunt.build(data, dict(summ, held={hold_key("Near", 1550): [now - 1000, 5, 1], hold_key("PartRead", 1900000): [now - 1000, 9, 1], hold_key("Deal", 1000): [now - 800, 5, 1], hold_key("SomeName", 2500000): [now - 800, 5, 1]}), ROOT)]
ok("seen again: listed once 15 minutes have passed since the first scan, not before", "Near" in L2 and "PartRead" in L2 and "Deal" not in L2, L2)
ok("a listing still protected stays off though its price no longer looks like a deal", "SomeName" not in L2, L2)
Z = hunt.build(data, {"rows": [{"item": "Work Gloves", "typ": 4000000}]}, ROOT, "Zenith")
ok("Zenith has its own list", [e["seller"] for e in Z] == ["ZenSeller"], Z)
ok("dearest first", [e["price"] for e in L] == sorted([e["price"] for e in L], reverse=True), L)
shutil.rmtree(tmp, ignore_errors=True); sys.exit(1 if fails else 0)
