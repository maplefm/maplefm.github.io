"""Write tests/fixtures/io-raw/: maplestory.io-shaped responses RECONSTRUCTED from Club FM's real approved data
(values from the database; field names are the ones Club FM's builders already parse). They are not captured
responses: this environment cannot reach maplestory.io. A capture from GitHub Actions replaces them later."""
import json, os, sqlite3, sys
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "fixtures", "io-raw")
ITEMS = [2000000, 2000001, 2000002, 2000003, 1302000, 1002000, 4000000, 4000001, 1092002, 2060000]
MOBS = [2, 3, 9, 16, 40]
MAPS = [10001000, 10001010]
REV = {"lv": "level", "hp": "maxHP", "exp": "exp", "atk": "physicalDamage", "matk": "magicDamage", "acc": "accuracy", "eva": "evasion",
       "wdef": "physicalDefense", "mdef": "magicDefense", "kb": "minimumPushDamage", "boss": "isBoss", "undead": "isUndead"}


def main(db):
    c = sqlite3.connect(db)
    os.makedirs(OUT, exist_ok=True)
    f = lambda e: {a: json.loads(v) for a, v in c.execute("SELECT attr, value_json FROM fact WHERE entity_id=? AND status IN ('current','superseded') "
                                                          "AND source_id IN ('io-mcw','world-derived') AND value_json IS NOT NULL ORDER BY fact_id", (e,))}
    items = []
    for i in ITEMS:
        x = f(f"item:{i}")
        oc, sc = x["category"].split(":", 1)
        items.append({"id": i, "name": x["name"], "typeInfo": {"overallCategory": oc, "subCategory": sc}, "requiredLevel": x.get("req_level", 0),
                      "isCash": x.get("cash", False), "requiredJobs": [j for j in x.get("req_jobs", []) if j != "any"]})
        d = {"id": i, "metaInfo": {"price": x["npc_sell_price"]} if x.get("npc_sell_price") else {}}
        if x.get("description"): d["description"] = {"description": x["description"]}
        json.dump(d, open(os.path.join(OUT, f"item-{i}.json"), "w"))
    items[0]["newProviderField"] = 1          # a field the adapter does not read: must be counted, not dropped silently
    json.dump(items, open(os.path.join(OUT, "item.json"), "w"), indent=0)
    mobs = []
    for m in MOBS:
        x = f(f"mob:{m}")
        name = c.execute("SELECT name FROM entity WHERE entity_id=?", (f"mob:{m}",)).fetchone()[0]
        mobs.append({"id": m, "name": name})
        json.dump({"id": m, "name": name, "meta": {REV[k]: v for k, v in x.items() if k in REV}}, open(os.path.join(OUT, f"mob-{m}.json"), "w"))
    json.dump(mobs, open(os.path.join(OUT, "mob.json"), "w"))
    maps = []
    for mp in MAPS:
        x = f(f"map:{mp}")
        name = c.execute("SELECT name FROM entity WHERE entity_id=?", (f"map:{mp}",)).fetchone()[0]
        maps.append({"id": mp, "name": name})
        sp = [{"id": int(s.split(":")[1]), "x": 0, "y": 0} for s, in c.execute("SELECT src FROM relation WHERE type='spawns_on' AND dst=?", (f"map:{mp}",))]
        d = {"id": mp, "name": name, "vrBounds": {"width": x["size_px"][0], "height": x["size_px"][1]}, "miniMap": {"canvas": "AA=="} if x.get("minimap") else None,
             "mobRate": x.get("mob_rate"), "mobs": sp}
        json.dump(d, open(os.path.join(OUT, f"map-{mp}.json"), "w"))
    json.dump(maps, open(os.path.join(OUT, "map.json"), "w"))
    json.dump({"note": "Reconstructed from Club FM's real data in maplestory.io's response shape; not captured responses.",
               "items": ITEMS, "mobs": MOBS, "maps": MAPS}, open(os.path.join(OUT, "ABOUT.json"), "w"), indent=1)


if __name__ == "__main__":
    main(sys.argv[1])
