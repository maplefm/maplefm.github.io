"""The Dec 9 2026 update (v3.0.0, Hearth and Hollow) in tools/gamepatch.json, checked offline.
Monster counts on changed maps, the four maps where only some counts are known (the owner, Dec 9: use the known numbers,
leave the rest, come back later), respawn timers, King Clang and Darkwood, the four new recipes, the antenna hats.
  python3 tests/v3patch.py"""
import json, os, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import gamepatch, worldpatch, guidepatch
gamepatch._live = lambda p: True   # as if maplestory.io still served the old files (no network)
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(extra) if extra else ""))
    if not cond: fails.append(name)

# ---- maps with every new count known
old = [["Croco", 24], ["Jr. Necki", 21], ["Slime", 9]]
mm = gamepatch.map_mobs(10003094, old)
ok("Dangerous Croko II: Croco 34, Jr. Necki 6, Slime 1, nothing partial", mm and dict(mm[0]) == {"Croco": 34, "Jr. Necki": 6, "Slime": 1} and not mm[2], mm)
ok("counts the game files already changed are left alone", gamepatch.map_mobs(10003094, [["Croco", 30]]) is None)
# ---- maps where only some counts are known
old5 = [["Curse Eye", 23], ["Lupin", 23], ["Dark Stone Golem", 19], ["Jr. Necki", 9], ["Jr. Boogie 1", 5], ["Jr. Boogie 2", 5], ["Slime", 4]]
P = [p for p in gamepatch.patches() if p.get("version") == "3.0.0"][0]
s5 = P["map_mobs"]["10005054"]
ok("Dec 9 notes, Sleepy Dungeon V: Curse Eye 5 and Lupin 8, the rest as before, marked partial", s5["mobs"][0] == dict(old5) and s5["mobs"][1] == dict(dict(old5), **{"Curse Eye": 5, "Lupin": 8}) and s5["partial"] == ["Curse Eye", "Lupin"] and s5["points"] == [88, 42], s5)
# Dec 20 2026: the v3.1.0 client files complete it (steps chain: old -> Dec 9 notes -> files)
mm = gamepatch.map_mobs(10005054, old5)
ok("Sleepy Dungeon V from the game files: every count known, adding up to the notes' 42 spawn points, nothing partial",
   mm and sum(c for _, c in mm[0]) == 42 and dict(mm[0])["Curse Eye"] == 5 and dict(mm[0])["Lupin"] == 8 and not mm[2] and mm[3] == [88, 42] and mm[4:] == ("files",), mm)
ok("a map already on the Dec 9 counts goes on to the files' counts", (gamepatch.map_mobs(10005054, [[n, c] for n, c in s5["mobs"][1].items()]) or [None])[0] == (mm or [0])[0])
F = ([p for p in gamepatch.patches() if p.get("version") == "3.1.0"] or [{"map_mobs": {}, "map_mobs_held": {}}])[0]
comp = {k: v for k, v in F["map_mobs"].items() if v.get("completes")}
ok("three maps completed from the files, each matching every count the notes gave and the notes' spawn point total",
   sorted(v["name"] for v in comp.values()) == ["East Rocky Mountain VII", "Sleepy Dungeon III", "Sleepy Dungeon V"]
   and all(all(v["mobs"][1][n] == P["map_mobs"][k]["mobs"][1][n] for n in P["map_mobs"][k]["partial"]) and sum(v["mobs"][1].values()) == P["map_mobs"][k]["points"][1] for k, v in comp.items()), sorted(comp))
ok("maps where the files disagree with the notes keep the notes' counts (Croko I and II, Drake's Meal Table still partial)",
   all(k not in F["map_mobs"] for k in ("10003093", "10003094", "10005090")) and set(F["map_mobs_held"]) >= {"10003093", "10003094", "10005090"}
   and (gamepatch.map_mobs(10005090, [[n, c] for n, c in P["map_mobs"]["10005090"]["mobs"][0].items()]) or [0, 0, 0])[2] == ["Cold Eye"])
ok("every file-read map says it came from the files", all(v.get("source") == "files" for v in F["map_mobs"].values()) and len(F["map_mobs"]) == 19)
import copy, worldpatch
W0 = {"maps": {"Sleepy Dungeon V": {"id": 10005054, "name": "Sleepy Dungeon V", "mobs": sorted([[n, c] for n, c in s5["mobs"][1].items()], key=lambda x: -x[1]),
                                    "mobs_was": old5, "mobs_day": "2026-12-09", "mobs_partial": ["Curse Eye", "Lupin"], "points": [88, 42]},
               "Lorang Lorang Lorang": {"id": 10007021, "name": "Lorang Lorang Lorang", "mobs": [["Lorang", 17], ["Tortie", 6]]}}}
W1 = copy.deepcopy(W0); ch1 = worldpatch.apply(W1); W2 = copy.deepcopy(W1); ch2 = worldpatch.apply(W2)
ok("worldpatch reaches a map an earlier run already patched, keeps the pre-patch counts, and a second run changes nothing",
   len([c for c in ch1 if " monsters " in c]) == 2 and not [c for c in ch2 if " monsters " in c] and W1["maps"]["Sleepy Dungeon V"]["mobs_was"] == old5 and "mobs_partial" not in W1["maps"]["Sleepy Dungeon V"]
   and W1["maps"]["Lorang Lorang Lorang"]["mobs"] == [["Lorang", 24], ["Tortie", 1]] and W1["maps"]["Lorang Lorang Lorang"]["mobs_src"] == "files", ch1 + ch2)
part = {k: v for k, v in P["map_mobs"].items() if v.get("partial")}
ok("four partial maps, each with fewer real spawn points than its list", len(part) == 4 and all(sum(v["mobs"][1].values()) > v["points"][1] for v in part.values()), sorted(v["name"] for v in part.values()))
ok("a partial map changes only the monsters it names", all({n for n in v["mobs"][0] if v["mobs"][0][n] != v["mobs"][1][n]} == set(v["partial"]) for v in part.values()))
ok("Sleepy Dungeon III rate 0.5 to 0.6, East Rocky Mountain VII 0.8 to 0.9", gamepatch.map_rate(10005052, 0.5)[:2] == (0.6, 0.5) and gamepatch.map_rate(10004056, 0.8)[:2] == (0.9, 0.8))
W3 = copy.deepcopy(W1); W3["maps"]["Lorang Lorang Lorang"]["id"] = 99999999; ch3 = worldpatch.apply(W3)
ok("a step taken back (no patch applies any more) puts the pre-patch counts back", W3["maps"]["Lorang Lorang Lorang"]["mobs"] == [["Lorang", 17], ["Tortie", 6]] and "mobs_was" not in W3["maps"]["Lorang Lorang Lorang"] and not [c for c in worldpatch.apply(W3) if " monsters " in c], ch3)
# ---- respawn timers
ok("Wild Kargo loses its own timer at Wild Kargo's Area", gamepatch.respawn_normal("Wild Kargo's Area", {"Wild Kargo": 120}) == {})
ok("Sleepy Dungeon III's Jr. Boogie 3 hours to 3 minutes", gamepatch.respawn_normal("Sleepy Dungeon III", {"Jr. Boogie 1": 10800}) == {"Jr. Boogie 1": 180})
ok("a timer the files already changed is left alone", gamepatch.respawn_normal("Sleepy Dungeon III", {"Jr. Boogie 1": 300}) == {"Jr. Boogie 1": 300})
ok("other maps keep their timers", gamepatch.respawn_normal("Sleepy Dungeon V", {"Jr. Boogie 1": 300}) == {"Jr. Boogie 1": 300})
# ---- monsters
nm = gamepatch.new_mobs()
kc = nm.get("King Clang") or {}
ok("King Clang: level 50 boss, 53,640 HP, 532 EXP, weak to lightning", (kc.get("lv"), kc.get("hp"), kc.get("exp"), kc.get("boss"), kc.get("weak")) == (50, 53640, 532, True, "Lightning"), kc)
# Dec 20 2026: the v3.1.0 client files give the attack, accuracy and knockback that were unknown on Dec 9 (id 700009)
ok("King Clang's attack 642, magic attack 706, accuracy 141, knockback 3,750 from the client files; nothing left unknown", (kc.get("atk"), kc.get("matk"), kc.get("acc"), kc.get("kb")) == (642, 706, 141, 3750) and not kc.get("unknown"), kc)
wp = open(os.path.join(ROOT, "tools", "worldpages.py"), encoding="utf-8").read()
ok("monster pages say Not known yet for an unknown stat", wp.count('"Not known yet" if') >= 2 and '"King Clang":' in wp and '"Darkwood":' in wp)
ok("Darkwood HP 50,570 to 120,690", gamepatch.mob(800035, {"maxHP": 50570})["maxHP"] == 120690 and gamepatch.mob(800035, {"maxHP": 99})["maxHP"] == 99)
# Dec 20 2026: the party quest forms from the v3.1.0 client files (Darkwood keeps the Dec 9 HP and takes the files' other values)
ok("Sporewood's party quest form: 222 EXP, 1,192 attack, 999 defence from the files", gamepatch.mob(800034, {"exp": 127, "physicalDamage": 282, "physicalDefense": 10, "magicDefense": 20}) == {"exp": 222, "physicalDamage": 1192, "physicalDefense": 999, "magicDefense": 999})
ok("Darkwood: HP from the Dec 9 notes, then magic attack, accuracy and avoid from the files", gamepatch.mob(800035, {"maxHP": 50570, "magicDamage": 851, "accuracy": 141, "evasion": 25}) == {"maxHP": 120690, "magicDamage": 706, "accuracy": 152, "evasion": 22})
ok("ten party quest forms patched, every one with accuracy up and avoid down", len(F.get("mobs") or {}) == 10 and all(v["accuracy"][1] > v["accuracy"][0] and v["evasion"][1] < v["evasion"][0] for v in (F.get("mobs") or {}).values()))
# ---- the same steps on a small world file, twice
w = {"mobs": {"Darkwood": {"id": 800035, "lv": 50, "hp": 50570, "exp": 5320}},
     "maps": {"Sleepy Dungeon III": {"id": 10005052, "name": "Sleepy Dungeon III", "rate": 0.5, "respawn": {"Jr. Boogie 1": 10800},
                                     "mobs": [["Curse Eye", 19], ["Lupin", 12], ["Dark Stone Golem", 9], ["Jr. Necki", 4], ["Jr. Boogie 1", 1]]}}}
ch = worldpatch.apply(w); m = w["maps"]["Sleepy Dungeon III"]
ok("the quick patch applies rate, counts, timer, King Clang and Darkwood", m["rate"] == 0.6 and dict(m["mobs"])["Dark Stone Golem"] == 13 and dict(m["mobs"])["Lupin"] == 6 and m.get("mobs_src") == "files" and m["respawn"] == {"Jr. Boogie 1": 180}
   and not m.get("mobs_partial") and sum(c for _, c in m["mobs"]) == m.get("points")[1] == 28 and "King Clang" in w["mobs"] and w["mobs"]["Darkwood"]["hp"] == 120690, ch)
ok("running it again changes nothing", worldpatch.apply(w) == [])
w2 = {"mobs": {"King Clang": {"lv": 50, "hp": 53640, "atk": 0, "matk": 0, "acc": 0, "kb": 0, "unknown": ["atk", "matk", "acc", "kb"], "boss": True}}, "maps": {}}
ch2 = worldpatch.apply(w2); k2 = w2["mobs"]["King Clang"]
ok("a King Clang added by an earlier run (stats unknown, stored as 0) takes the filled-in stats; a second run changes nothing",
   (k2.get("atk"), k2.get("matk"), k2.get("acc"), k2.get("kb"), k2.get("unknown")) == (642, 706, 141, 3750, []) and not [c for c in worldpatch.apply(w2) if "King Clang" in c], ch2)
w3 = {"mobs": {"King Clang": {"id": 700009, "lv": 50, "atk": 1}}, "maps": {}}; worldpatch.apply(w3)
ok("once the game files carry King Clang (it has an id), the patch entry no longer touches it", w3["mobs"]["King Clang"] == {"id": 700009, "lv": 50, "atk": 1})
# ---- recipes and item levels
g = {"items": {"Screw": {"u": 5}, "Jacker": {"c": [["Weaponcrafting", 8, [["Iron Ingot", 6]], 7500, 1, None]]}}}
added = guidepatch.apply(g)
ok("three recipes added, the one the guide already has is left to its source", len(added) == 3 and len(g["items"]["Jacker"]["c"]) == 1 and g["items"]["War Hammer"]["c"][0][:2] == ["Weaponcrafting", 6], added)
ok("ingredients count the new recipes once", g["items"]["Screw"]["u"] == 8 and guidepatch.apply(g) == [] and g["items"]["Screw"]["u"] == 8, g["items"]["Screw"])
ok("Zelya's four antenna hats 45 to 48", sorted(P.get("item_level") or {}) == ["Blossom Antennae", "Moonlight Antennae", "Moss Antennae", "Sprout Antennae"] and all(v == [45, 48] for v in P["item_level"].values()))
# ---- hand-written training notes don't quote the old numbers
notes = open(os.path.join(ROOT, "assets", "training-notes.json"), encoding="utf-8").read()
stale = [s for s in ("every 120 s", "14 Wild Kargo spawn points", "Crocos are 24 of 54", "wait on the new spawn numbers", "Ilbi 2,200", "Subi 500 (was 300)") if s in notes]
ok("training notes hold no pre-update numbers", not stale, stale)
guides = "".join(open(os.path.join(ROOT, "builds", f), encoding="utf-8").read() for f in os.listdir(os.path.join(ROOT, "builds")) if f.endswith(".json") and f != "discord.json")
stale = [s for s in ("up to 4 mobs' weapon defense", "140% each", "+35 attack", "from 270% to 360%") if s in guides]
ok("build guides hold no pre-update skill numbers", not stale, stale)
r = subprocess.run(["node", os.path.join(ROOT, "tools", "dmgtest.cjs")], capture_output=True, text=True)
ok("the damage engine's checks match after the update", r.returncode == 0 and "0 differ" in r.stdout, r.stdout.strip().splitlines()[-1] if r.stdout else r.stderr[:200])
# ---- a stand-in never sits beside the real item (Dec 11 2026: the game files spell Zelya\u2019s statues with a curly apostrophe)
import re
src = open(os.path.join(ROOT, "tools", "itemdb.py"), encoding="utf-8").read()
ns = {"json": json, "os": os, "__file__": os.path.join(ROOT, "tools", "itemdb.py"), "PKIND": {"Shield": "Equip:Shield"}, "print": lambda *a, **k: None}
exec(re.search(r"^def patch_items\(.*?(?=^\S)", src, re.S | re.M).group(0), ns)
rows, kinds = [["Zelya\u2019s Bronze Statue", 3000069, 0, 0, 0, 0, 300], ["Manhole Cover", 0, 30, 0, 0, 0, 0]], ["Setup:Furniture"]
P["items"].setdefault("Setup:Furniture", [])
import unittest.mock as _m
with _m.patch("json.load", lambda *a, **k: {"patches": [dict(P, items={"Setup:Furniture": ["Zelya's Bronze Statue", "Winter Snow Globe"]})]}):
    added = ns["patch_items"](rows, kinds)
ok("a name the game files hold with a curly apostrophe gets no stand-in", "Zelya's Bronze Statue" not in added and "Winter Snow Globe" in added and "Manhole Cover" in added and sum(1 for r in rows if "Bronze Statue" in r[0]) == 1, added)
ok("the patch record no longer lists Zelya's statues as missing items", not [n for v in P["items"].values() for n in v if "Statue" in n])
# Dec 15 2026: every game id in the patch record says where it stands, accepted or provisional, never both and never neither.
# Dec 19 2026: the v3.1.0 client files confirm all seven exactly; the owner accepted them.
ids = P.get("equipment_ids") or {}
with_id = sorted(n for n, e in P["equipment"].items() if e.get("id"))
ok("every new item that carries a game id is listed as accepted or provisional, once", sorted(ids.get("accepted", []) + ids.get("provisional", [])) == with_id and not set(ids.get("accepted", [])) & set(ids.get("provisional", [])), with_id)
ok("a provisional id is marked on its own entry too, and only there", sorted(n for n, e in P["equipment"].items() if e.get("id_provisional")) == sorted(ids.get("provisional", [])))
ok("all seven new ids are accepted and none is provisional (owner, Dec 19 2026)", len(ids.get("accepted", [])) == 7 and ids.get("provisional") == [] and not any(P["equipment"][n].get("id_provisional") for n in with_id))
SEVEN = {"Manhole Cover": 1092023, "Kaiser": 1312013, "Iron Truncheon": 1322027, "Bardiche": 1412010, "Spiked Mace": 1422010, "Heavenpiercer": 1432010, "Ascetic Path": 1442013}
ok("the seven accepted ids are the ones the client files confirmed", {n: P["equipment"][n]["id"] for n in ids.get("accepted", [])} == SEVEN)
ok("the note says what a wrong id can and cannot do, and how to withdraw one", "cannot put a price on another item" in ids.get("accepted_note", "") and "delete its id line" in ids.get("accepted_note", ""))
ok("the record names the evidence: the v3.1.0 client files", "v3.1.0 client files" in ids.get("source", "") and "v3.1.0 client files" in ids.get("accepted_note", ""))
wf = open(os.path.join(ROOT, ".github", "workflows", "itemdb.yml")).read() if "ROOT" in globals() else open(".github/workflows/itemdb.yml").read()
ok("the item list rebuilds when the patch record changes", "tools/gamepatch.json" in wf.split("workflow_dispatch")[0] or "tools/gamepatch.json" in wf)
# Dec 19 2026: patch items whose game id the v3.1.0 client files give by exact name carry that id, not a name-only stand-in.
iid = P.get("item_ids") or {}
CLIENT = {"Hot Chocolate": 2020032, "Snowman Transformation": 2210008, "Magic Christmas Socks": 4031254, "Winter Snow Globe": 3000096, "Blessing of the Shining Flower": 2002015}
ok("client-file ids recorded for the patch's new items", all((iid.get(n) or {}).get("id") == v for n, v in CLIENT.items()) and len(iid) >= 28, {n: (iid.get(n) or {}).get("id") for n in CLIENT})
ok("each such id is an exact-name match and says so", all("exact name match" in (e.get("note") or "") for n, e in iid.items() if "v3.1.0 client files" in (e.get("note") or "")))
ok("the misspelled Gift Box stand-ins are gone (the real items are the Giftboxes 3992035-3992037)", not [n for v in P["items"].values() for n in v if n.endswith("Gift Box") and "Ribboned" in n])
rows2, kinds2 = [["Red-Ribboned Giftbox", 3992035, 0, 0, 0, 0, 0]], ["Use:Other"]
with _m.patch("json.load", lambda *a, **k: {"patches": [P]}):
    added2 = ns["patch_items"](rows2, kinds2)
hc = [r for r in rows2 if r[0] == "Hot Chocolate"]
ok("the rebuilt list gives Hot Chocolate its game id and adds no Gift Box ghost", hc and hc[0][1] == 2020032 and not [r for r in rows2 if "Ribboned Gift Box" in r[0]], hc)
ok("the game's spelling Maplemas Light Bulb Tree replaces the patch notes' Lightbulb", (iid.get("Maplemas Light Bulb Tree") or {}).get("id") == 3000100 and not [r for r in rows2 if r[0] == "Maplemas Lightbulb Tree"])
ok("an item named in both the id list and the patch's item list is added once, with its id", all(sum(1 for r in rows2 if r[0] == n) == 1 and [r for r in rows2 if r[0] == n][0][1] == e["id"] for n, e in iid.items()))
print(f"\n{'all passed' if not fails else str(len(fails)) + ' failed'}")
sys.exit(1 if fails else 0)
