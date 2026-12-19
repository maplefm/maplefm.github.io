"""Simulated patches built from the real baseline data set (made-up changes; no real patch is implied)."""
import copy, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import extract_io  # noqa: E402


def load(base):
    return extract_io.read(base)


def save(out, man, recs, dataset):
    m = dict(man, dataset=dataset, note="SYNTHETIC test data set derived from the real baseline")
    m["counts"] = {}
    for r in recs: m["counts"][r["type"]] = m["counts"].get(r["type"], 0) + 1
    extract_io.write(out, m, recs)
    return out


def _by(recs):
    return {r["id"]: r for r in recs}


def p1_balance(man, recs):
    """balance changes: monster EXP and HP, a skill's damage, an item's NPC price, a map's spawn rate"""
    R = copy.deepcopy(recs); B = _by(R)
    B["mob:16"]["f"]["exp"] = round(B["mob:16"]["f"]["exp"] * 1.1)          # Blue Mushroom EXP +10%
    B["mob:9"]["f"]["hp"] = B["mob:9"]["f"]["hp"] + 25                       # Orange Mushroom HP
    B["skill:1001001"]["f"]["lv.d"] = [x + 5 for x in B["skill:1001001"]["f"]["lv.d"]]   # Power Strike damage
    B["item:4000001"]["f"]["npc_sell_price"] = (B["item:4000001"]["f"].get("npc_sell_price") or 0) + 3  # a shell Snails drop (wiki rate known)
    B["map:10001010"]["f"]["mob_rate"] = 0.7                                 # Henesys Hunting Ground I spawn rate
    return R, ["Blue Mushroom", "Orange Mushroom", "Power Strike", B["item:4000001"]["name"], "Henesys Hunting Ground I"]


def p6_equipment(man, recs):
    """equipment changes for the exact-stat price engine: a weapon's attack, a hat's level requirement, a new
    one-handed-sword scroll, and a renamed shield"""
    R = copy.deepcopy(recs); B = _by(R)
    B["item:1302000"]["f"]["weapon_stats"] = dict(B["item:1302000"]["f"]["weapon_stats"], att=B["item:1302000"]["f"]["weapon_stats"]["att"] + 1)
    B["item:1002000"]["f"]["req_level"] = (B["item:1002000"]["f"].get("req_level") or 0) + 2
    R.append({"id": "item:2043099", "type": "item", "game_id": 2043099, "name": "Test Scroll for One-Handed Sword for ATT", "e": [],
              "f": {"name": "Test Scroll for One-Handed Sword for ATT", "category": "Consume:Scroll", "cash": False,
                    "scroll": {"success_pct": 60, "adds": {"ATT": 2}}}})
    sh = sorted(r["id"] for r in R if r["f"].get("category") == "Equip:Shield" and r["name"] != "Pan Lid")[0]
    old = B[sh]["name"]; B[sh]["name"] = B[sh]["f"]["name"] = old + " (renamed)"
    return R, ["Sword", "Brown Skullcap", "Test Scroll for One-Handed Sword for ATT", old]


def p2_content(man, recs):
    """additions: a weapon, a monster, a map where it spawns (with a portal-less spawn edge), a quest"""
    R = copy.deepcopy(recs)
    R.append({"id": "item:1302999", "type": "item", "game_id": 1302999, "name": "Test Cutlass", "e": [],
              "f": {"name": "Test Cutlass", "category": "Equip:One-Handed Sword", "req_level": 50, "cash": False, "req_jobs": ["Warrior"], "npc_sell_price": 9000}})
    R.append({"id": "mob:999001", "type": "mob", "game_id": 999001, "name": "Test Golem", "e": [],
              "f": {"name": "Test Golem", "lv": 52, "hp": 9000, "exp": 300, "atk": 210, "matk": 180, "acc": 120, "eva": 20, "wdef": 300, "mdef": 250}})
    R.append({"id": "map:10009999", "type": "map", "game_id": 10009999, "name": "Test Quarry", "f": {"name": "Test Quarry", "minimap": True, "mob_rate": 1.0},
              "e": [["spawn_point", "mob:999001", {"x": 0, "y": 0}], ["spawn_point", "mob:999001", {"x": 90, "y": 0}]]})
    R.append({"id": "quest:99001", "type": "quest", "game_id": 99001, "name": "Test Quarry Cleanup", "e": [],
              "f": {"name": "Test Quarry Cleanup", "req_level": 50, "reward_exp": 5000, "reward_meso": 0, "reward_fame": 0, "repeatable": False, "jobs": [0]}})
    return R, ["Test Cutlass", "Test Golem", "Test Quarry", "Test Quarry Cleanup"]


def p3_removals(man, recs):
    """removals and identity changes: an item removed, an item renamed, an item's id changed, a monster removed"""
    R = [r for r in copy.deepcopy(recs) if r["id"] not in ("item:1302000", "mob:7")]    # Sword, Slime gone
    B = _by(R)
    B["item:1002000"]["name"] = B["item:1002000"]["f"]["name"] = "Brown Skullcap (Renamed)"
    old = B.pop("item:1002001"); R = [r for r in R if r["id"] != "item:1002001"]
    nr = copy.deepcopy(old); nr["id"] = "item:1002901"; nr["game_id"] = 1002901; R.append(nr)
    return R, ["Brown Skullcap", "Sword", "Slime"]


def p5_spawn_added(man, recs):
    """a known monster starts spawning on a known map (Blue Mushroom on Henesys Hunting Ground I)"""
    R = copy.deepcopy(recs); B = _by(R)
    B["map:10001010"].setdefault("e", []).append(["spawn_point", "mob:16", {"x": 0, "y": 0}])
    return R, ["Henesys Hunting Ground I"]


P4_LINK = (None, None)


def p4_link_removed(man, recs):
    """a link removed from a record that survives: one quest no longer requires one of its items"""
    global P4_LINK
    R = copy.deepcopy(recs)
    for r in sorted(R, key=lambda x: x["id"]):
        es = [e for e in r.get("e", []) if e[0] == "quest_requires_item"]
        if r["type"] == "quest" and len(es) >= 2:
            r["e"].remove(es[0]); P4_LINK = (r["id"], es[0][1])
            return R, [r["name"]]
    raise AssertionError("no quest with two required items in the baseline")


def bad_mass_removal(man, recs):
    return [r for i, r in enumerate(recs) if not (r["type"] == "item" and i % 3 == 0)], []


def bad_shape(man, recs):
    R = copy.deepcopy(recs)
    for r in R:
        if r["type"] == "mob": r["f"]["hp"] = str(r["f"].get("hp"))
    return R, []


def bad_control(man, recs):
    return [r for r in recs if not (r["type"] == "mob" and r["name"] == "Snail")], []


def notes_for(names, version):
    return {"patches": [{"version": version, "date": "2026-12-30", "about": "SYNTHETIC notes for tests: " + "; ".join(names)}]}
