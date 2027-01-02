"""Refresh only the "Where to train" maps in the build guides (builds/<slug>.json train_ranges), after a game update
changes skills, weapons, monsters or maps. Stats, skills, gear and every sentence stay as they are.

  python3 builds/tools/retrain.py WORLD.json [--write]      without --write it only lists what would change

The maps come from the same run of the site's damage engine the guides were built with (batch2.py and batch3.py).
The first-job guides (warrior, magician, bowman, thief) are rebuilt the same way up to level 30. A Sindit throws the
Assassin's Lucky Seven to 39 and stabs with the Pure Bandit's dagger from 40, so its maps are taken from those two
guides: one source for every thief."""
import sys, os, json, shutil, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def sindit(folder, write):
    """the Sindit guide's maps: the Assassin's while it throws, the Pure Bandit's once it stabs; its own tips stay"""
    read = lambda n: json.load(open(os.path.join(folder, n + ".json"), encoding="utf-8"))
    d, claw, dagger = read("sindit"), read("assassin"), read("pure-bandit")
    at = d["switch"]["level"] if isinstance(d["switch"], dict) else int(d["switch"])
    low = lambda t: int(t["levels"].split(" ")[0])
    tips = {t["levels"]: t.get("tip", "") for t in d["train_ranges"]}
    new = [{**t, "tip": tips.get(t["levels"], "")} for t in claw["train_ranges"] if low(t) < at] + [{**t, "tip": tips.get(t["levels"], "")} for t in dagger["train_ranges"] if low(t) >= at]
    if new == d["train_ranges"]: return 0
    print("sindit:", ", ".join(t["levels"] for t in new))
    d["train_ranges"] = new
    if write:
        with open(os.path.join(folder, "sindit.json"), "w", encoding="utf-8") as f: json.dump(d, f, indent=1, ensure_ascii=False)
    return 1


def main():
    world, write = sys.argv[1], "--write" in sys.argv
    shutil.copy(world, os.path.join(tempfile.gettempdir(), "fm-world.json"))     # the batch tools read the map data from here
    import batch3 as B3
    B2 = B3.B2
    eng = {}
    bs, plans, out, e3 = B3.run()
    for b in bs: B3.drop_resisted(b["slug"], e3)
    eng.update(e3)
    b2 = [B2.usable(b) for b in B2.BUILDS]
    eng.update(B2.engine(b2, {b["slug"]: (B2.plan_stats(b)[0], B2.plan_sp(b)) for b in b2}))
    c30 = [B2.usable(b) for b in B3.CLASS30]
    e30 = B3.engine(c30, {b["slug"]: (B3.plan_stats(b)[0], B3.plan_sp(b)) for b in c30})
    eng.update({k: {lv: v for lv, v in e.items() if int(lv) < 30} for k, e in e30.items()})
    # the first-job thief throws stars like the Assassin guide; batch3's engine run has no star attack for a claw,
    # so its thief would be sent to melee maps. Use the Assassin guide's own run below level 30.
    eng["thief"] = {lv: v for lv, v in eng["assassin"].items() if int(lv) < 30}
    changed = 0
    for slug in sorted(eng):
        p = os.path.join(B2.B, slug + ".json"); d = json.load(open(p, encoding="utf-8"))
        tips = {t["levels"]: t.get("tip", "") for t in d["train_ranges"]}
        new = []
        for a, z in B2.BANDS:
            maps = [{"map": m["map"], "monsters": m["monsters"][:3]} for m in ((eng[slug].get(str(a)) or {}).get("maps") or [])[:3]]
            if maps: new.append({"levels": f"{a} to {z}", "maps": maps, "tip": tips.get(f"{a} to {z}", "")})
        old = {t["levels"]: [m["map"] for m in t["maps"]] for t in d["train_ranges"]}
        for t in new:
            now = [m["map"] for m in t["maps"]]
            if old.get(t["levels"]) != now: changed += 1; print(f"{slug} {t['levels']}: {old.get(t['levels'])} -> {now}")
        if write and new != d["train_ranges"]:
            d["train_ranges"] = new
            json.dump(d, open(p, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    changed += sindit(B2.B, write)
    print(changed, "level ranges changed" + ("" if write else " (not written)"))


if __name__ == "__main__":
    main()
