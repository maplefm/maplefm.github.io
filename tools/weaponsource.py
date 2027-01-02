#!/usr/bin/env python3
"""Which weapons a typical character may hold: adds what each weapon needs and whether players can get it.

    python3 tools/weaponsource.py assets/classic-skills.json builds/data/weapons.json itemguide.json [summary.json ...]
    python3 tools/weaponsource.py --compare assets/classic-skills.json today.json   the fact check: 1 when numbers changed

Every row of "weapons" in classic-skills.json becomes [name, level, attack, magic attack, speed, [STR, DEX, INT, LUK], got].
Every star and arrow becomes [name, attack, mesos a shot]: what a full set costs to recharge (tools/gamepatch.json) over
the stars in a set, or the cheapest shop's price for an arrow; no price (null) where no shop sells it.
got is 1 when the item guide names a drop, a shop, a recipe or a reward for it, or when the Free Market sold one (a price
somebody only asks for doesn't count). The training model takes the strongest weapon with got = 1 that the character can
wear. There is no hand list: run it after tools/skilldata.py and whenever the item guide changes. It prints the weapons
nobody can get yet, by name, and stops when a weapon has no needs in the item data.
"""
import json, os, sys

# stars in a full set: slotMax in the game files (maplestory.io MCW/1/item/<id>)
FULL = {"Subi Throwing Stars": 500, "Wolbi Throwing Stars": 500, "Mokbi Throwing Stars": 700, "Kumbi Throwing Stars": 700, "Tobi Throwing Stars": 1000, "Steely Throwing Knives": 1000, "Ilbi Throwing Stars": 800}
SOURCES = "dscgr"   # item guide: d drop, s shop, c recipe, g quest reward, r other reward


def main(skills, weapons, guide, *summaries):
    doc = json.load(open(skills, encoding="utf-8")); needs = json.load(open(weapons, encoding="utf-8"))
    items = json.load(open(guide, encoding="utf-8"))["items"]
    if len(items) < 500: raise SystemExit("the item guide is too short to trust: %d items" % len(items))
    sold = set()
    for f in summaries:
        for r in json.load(open(f, encoding="utf-8"))["rows"]:
            if r.get("typ") and r.get("kind") == "sale": sold.add(r["item"])
    missing, out = [], []
    for cls, rows in doc["weapons"].items():
        for i, w in enumerate(rows):
            n = needs.get(w[0])
            if not n: missing.append(w[0]); continue
            got = any(items.get(w[0], {}).get(k) for k in SOURCES) or w[0] in sold
            if not got: out.append("%s (%s, level %d)" % (w[0], cls, w[1]))
            rows[i] = w[:5] + [[int(n.get("req" + s) or 0) for s in ("STR", "DEX", "INT", "LUK")], 1 if got else 0]
    patches = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "gamepatch.json"), encoding="utf-8"))["patches"]
    fill = {n: v[1] for p in patches for n, v in (p.get("recharge") or {}).items()}   # [before, now]
    for cls, rows in doc["ammo"].items():
        for i, a in enumerate(rows):
            shops = [s[2] for s in items.get(a[0], {}).get("s") or [] if s[2]]
            cost = fill[a[0]] / FULL[a[0]] if a[0] in fill and a[0] in FULL else min(shops) if shops and cls != "Claw" else None
            rows[i] = a[:2] + [cost if cost is None else round(cost, 3)]
    if missing: raise SystemExit("no needs in the item data for: " + ", ".join(missing))
    with open(skills, "w", encoding="utf-8") as f: json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print("%d weapons, %d nobody can get yet: %s" % (sum(map(len, doc["weapons"].values())), len(out), "; ".join(out)))


def compare(ours, today):
    """Numbers that changed in the game files fail. A weapon players can get now, or that nobody was seen with any more, is
    named but doesn't fail: that moves with the Free Market."""
    a, b = (json.load(open(f, encoding="utf-8")) for f in (ours, today))
    got = [{w[0]: w[6] for rows in d["weapons"].values() for w in rows} for d in (a, b)]
    for d in (a, b):
        d.pop("built", None); d["weapons"] = {c: [w[:6] for w in rows] for c, rows in d["weapons"].items()}
    new = [n for n in got[1] if got[1][n] and not got[0].get(n)]; gone = [n for n in got[0] if got[0][n] and not got[1].get(n)]
    if new: print("players can get these weapons now, the training estimate doesn't know it: " + ", ".join(new))
    if gone: print("no drop, shop, recipe or sale any more for: " + ", ".join(gone))
    return 0 if a == b else 1


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--compare": sys.exit(compare(*sys.argv[2:]))
    if len(sys.argv) < 4: raise SystemExit(__doc__)
    main(*sys.argv[1:])
