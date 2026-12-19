#!/usr/bin/env python3
"""Builder checks for the equipment-stat registry (tools/gamedata/equip_registry.py), on the public item list plus a
small SYNTHETIC client-data file (made-up values, no private data). Usage: python3 tests/equip_registry_test.py"""
import json, os, subprocess, sys, tempfile
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
TOOL = os.environ.get("PY_REG") or os.path.join(ROOT, "tools", "gamedata", "equip_registry.py")
passed = failed = 0
def ok(c, m):
    global passed, failed
    if c: passed += 1
    else: failed += 1; print("FAIL " + m)
idb = json.load(open(os.path.join(ROOT, "data", "itemdb.json")))
kinds = idb["kinds"]
wg = next(r for r in idb["items"] if r[0] == "Work Gloves")
claw = next(r for r in idb["items"] if kinds[r[5]] == "Equip:Claw" and isinstance(r[7] if len(r) > 7 else None, dict))
tmp = tempfile.mkdtemp()
syn = os.path.join(tmp, "records.jsonl")
with open(syn, "w") as fh:
    # Work Gloves as the list has it (must come out VERIFIED)
    fh.write(json.dumps({"type": "item", "game_id": wg[1], "name": "Work Gloves", "f": {"name": "Work Gloves", "base_stats": dict(wg[7]), "req_level": wg[2], "req_job": wg[3], "req_str": 0, "req_dex": 0, "req_int": 0, "req_luk": 0, "cash": False}}) + "\n")
    # the claw with a different attack and a different job (must come out CONFLICTING, job from client data)
    cb = dict(claw[7]); cb["ATT"] = (cb.get("ATT") or 0) + 3
    fh.write(json.dumps({"type": "item", "game_id": claw[1], "name": claw[0], "f": {"name": claw[0], "base_stats": cb, "req_level": claw[2], "req_job": 9, "req_str": 0, "req_dex": 25, "req_int": 0, "req_luk": 30, "cash": False}}) + "\n")
    # an item only the client data has (must appear, VERIFIED_CLIENT_ONLY)
    fh.write(json.dumps({"type": "item", "game_id": 1089999, "name": "Synthetic Test Gloves", "f": {"name": "Synthetic Test Gloves", "base_stats": {"WDEF": 3, "SLOTS": 7}, "req_level": 20, "req_job": 0, "req_str": 0, "req_dex": 0, "req_int": 0, "req_luk": 0, "cash": False}}) + "\n")
    # two scroll records: the gloves attack Greater as the game has it, and a gloves crit Greater with a wrong gain
    fh.write(json.dumps({"type": "item", "game_id": 2040806, "name": "Gloves Attack Scroll: Greater", "f": {"name": "Gloves Attack Scroll: Greater", "scroll": {"success_pct": 10, "adds": {"ATT": 3}}}}) + "\n")
    fh.write(json.dumps({"type": "item", "game_id": 2040999, "name": "Shoes Speed Scroll: Greater ", "f": {"name": "Shoes Speed Scroll: Greater ", "scroll": {"success_pct": 10, "adds": {"SPEED": 9}}}}) + "\n")
def run(*extra):
    out = os.path.join(tmp, "reg-%d.json" % len(os.listdir(tmp)))
    subprocess.check_call([sys.executable, TOOL, "--itemdb", os.path.join(ROOT, "data", "itemdb.json"), "--board", os.path.join(ROOT, "assets", "board.js"), "--out", out] + list(extra), stdout=subprocess.DEVNULL)
    return json.load(open(out)), out
# a made-up price summary: Work Gloves has its own accuracy price line in Windia
summ = os.path.join(tmp, "summary.json")
json.dump({"rows": [{"item": "Work Gloves", "equip": True, "lad": [["ATT", [["Clean", "sold"]]], ["Accuracy", [["+2 Accuracy", "sold"]]]]}]}, open(summ, "w"))
priv, privf = run("--gamedata", syn, "--summary", summ)
pubg, _ = run("--gamedata", syn, "--public")
pub, _ = run("--public", "--statuses", privf)
bare, _ = run()
I = priv["items"]
ok(priv["schema"] == "clubfm.equip_registry/1", "schema")
ok(I[str(wg[1])]["base_status"] == "VERIFIED", "matching client data -> VERIFIED")
c = I[str(claw[1])]
ok(c["base_status"] == "CONFLICTING" and any(d["stat"] == "ATT" for d in c["conflicts"]), "different attack -> CONFLICTING with the stat named")
ok(c["base"].get("ATT") == claw[7].get("ATT"), "a conflict never silently overwrites the item-list value")
ok(c["classes"] == ["Warrior", "Thief"] and c["requirement_differences"][0]["field"] == "req_job_mask", "job requirement: client data used, difference kept")
ok(c["req_stats"] == {"STR": 0, "DEX": 25, "INT": 0, "LUK": 30}, "private build keeps stat requirements")
ok(I.get("1089999", {}).get("base_status") == "VERIFIED_CLIENT_ONLY" and I["1089999"]["category"] == "Glove", "client-only item appears, category from its id")
ok(all("req_stats" not in r for r in pub["items"].values()), "public build has no stat requirements")
ok(all("req_stats" not in r for r in pubg["items"].values()), "public build has no stat requirements even when given the client data")
wv = I[str(wg[1])]["valued_by_class"]
ok(wv["Warrior"][0] == "ATT" and wv["Magician"][0] == "MATT", "gloves: each class's own attack stat first")
ok("ACC" in wv["Warrior"], "gloves: accuracy joins because the market prices it (evidence beats the table)")
ear = next(r for r in I.values() if r["category"] == "Earrings" and len(r["classes"]) >= 5)
ev = ear["valued_by_class"]
ok([ev[c][0] for c in ("Warrior", "Magician", "Bowman", "Thief")] == ["STR", "INT", "DEX", "LUK"], "earrings: each class's own main stat first")
ok(pub["items"][str(claw[1])]["base_status"] == "CONFLICTING" and "client_data" not in json.dumps(pub["items"][str(claw[1])]), "public build keeps the label, not the private value")
ok(pub["items"][str(wg[1])]["base_status"] == "VERIFIED", "public build carries the private verdict")
ok(all(r["base_status"] in ("PROVISIONAL", "UNKNOWN") for r in bare["items"].values()), "item list alone is never called VERIFIED")
ok(not any(r["category"] in ("Hair", "Face", "Head") for r in bare["items"].values()), "cosmetics left out")
ok(bare["counts"]["statless_left_out_by_category"].get("Hair", 0) > 1000, "cosmetics counted, not silently lost")
gc = priv["categories"]["Glove"]["scroll_client_data_check"]
ok(gc["agree"] == 1 and not gc["differ"], "client scroll record that matches the board table agrees")
sc = priv["categories"]["Shoes"]
ok(sc["scroll_table_status"] == "CONFLICTING" and sc["scroll_client_data_check"]["differ"][0]["client_data"]["adds"] == {"SPEED": 9}, "a client scroll gain that differs makes the slot CONFLICTING, both values kept")
ok(priv["categories"]["Glove"]["scroll_table_status"] == "CORROBORATED", "a slot with only some grades in the client data is not called VERIFIED")
ok(pub["categories"]["Shoes"]["scroll_table_status"] == "CONFLICTING" and "scroll_client_data_check" not in pub["categories"]["Shoes"], "public build carries the scroll verdict, not the private detail")
ok(bare["categories"]["Glove"]["scroll_table_status"] == "CORROBORATED", "no client data: scroll table stays CORROBORATED")
ok("Blue Moon" in bare["ambiguous_names"] and len(bare["ambiguous_names"]["Blue Moon"]) == 2, "Blue Moon (earrings and top) listed as a shared name")
ok(all(r.get("name_shared_with") for r in bare["items"].values() if r["name"] == "Blue Moon"), "each Blue Moon points to the other")
ok(len(bare["items"]) >= 1240, "every stat-bearing equipment item is in (got %d)" % len(bare["items"]))
need = ["Glove", "Hat", "Top", "Bottom", "Overall", "Cape", "Shoes", "Earrings", "Shield", "Pet Equipment", "One-Handed Sword", "One-Handed Axe",
        "One-Handed Blunt Weapon", "Two-Handed Sword", "Two-Handed Axe", "Two-Handed Blunt", "Dagger", "Wand", "Staff", "Spear", "Pole Arm", "Bow", "Crossbow", "Claw"]
for k in need:
    ok(k in bare["categories"] and bare["categories"][k]["items"] > 0, "category present: " + k)
    ok(bare["categories"][k]["scroll_lines"], "scroll lines known for " + k)
w = bare["items"][str(wg[1])]
ok(w["ceiling_for_flagging_only"]["ATT"]["value"] == 20, "Work Gloves ATT ceiling 20 (5 slots x Chaos +4), for flagging only")
ok(w["natural_roll"]["CRIT"] == [0, 2], "Work Gloves 1 crit rolls 0..2")
for b, r in [(0, 0), (1, 1), (9, 1), (10, 2), (31, 4), (40, 5), (44, 5), (120, 5)]:
    sys.path.insert(0, os.path.dirname(TOOL)); import importlib; E = importlib.import_module("equip_registry")
    ok(E.nat_range(b) == r, "roll band of base %d is %d (got %d)" % (b, r, E.nat_range(b)))
sys.path.insert(0, os.path.dirname(TOOL)); import importlib; E2 = importlib.import_module("equip_registry")
x = E2.resolve(bare, "Blue Moon", {"stats": {"AVOID": 3, "MDEF": 31}, "slots_left": 5, "tooltip_complete": True})
ok(x["id"] == 1032011 and not x["ambiguous"], "resolve(): earring-shaped Blue Moon -> earrings")
x = E2.resolve(bare, "Blue Moon", {"stats": {}, "slots_left": None})
ok(x["ambiguous"] and x["id"] is None, "resolve(): nothing read -> ambiguous, no guess")
# Cycle 7: items with no game id (id 0, e.g. the three v3.0.0 snowboards) all collided under key "0", so only one survived
# and a variant key "0|..." would have pooled different items. They are now left out and listed by name.
noid = [r for r in idb["items"] if not r[1] and kinds[r[5]].startswith("Equip:")]
ok("0" not in bare["items"] and all(r["id"] for r in bare["items"].values()), "no item is keyed by game id 0")
ok(sorted(x["name"] for x in bare["no_game_id_left_out"]) == sorted(r[0] for r in noid) and bare["counts"]["no_game_id_left_out"] == len(noid), "every id-less equip is listed by name, none silently lost (%d)" % len(noid))
ok("0" not in pub["items"] and len(pub["no_game_id_left_out"]) == len(noid), "public build lists them too")
print(("FAILED " if failed else "OK ") + "%d passed, %d failed" % (passed, failed))
sys.exit(1 if failed else 0)
