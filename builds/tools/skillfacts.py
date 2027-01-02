#!/usr/bin/env python3
"""What the build guides may say about a skill: the numbers of every level, its maximum and what it needs, straight from
the game files on maplestory.io.

    python3 builds/tools/skillfacts.py            writes builds/data/skillfacts.json from the newest game version there
    python3 builds/tools/skillfacts.py --compare  exit 3 and the names when the game's numbers moved away from ours

tests/guide-facts.py holds every sentence of the guides against this file. So after a game update: run this, run that test,
and repair the sentences it names."""
import json, os, sys, time
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(os.path.dirname(HERE), "data", "skillfacts.json")
sys.path.insert(0, os.path.join(HERE, "..", "..", "tools"))
SKIP = {"hs", "lt", "rb"}
HIDDEN = {"2101005": "2101004", "3101005": "3101004"}   # the cloud of Poison Breath and the blast of Arrow Bomb: kept as "hit"


def number(v):
    try: f = float(v)
    except (TypeError, ValueError): return None
    return int(f) if f == int(f) else f


def levels(s):
    rows = sorted(s.get("levelProperties") or [], key=lambda l: int(str(l.get("hs", "h0"))[1:] or 0)); lv = {}
    same = s.get("properties") or {}   # what holds for every level
    for k in sorted({k for r in rows for k in r} | set(same)):
        v = [number(r.get(k, same.get(k))) for r in rows] if k not in SKIP else [None]
        if any(x is not None for x in v): lv[k] = v[0] if len(set(v)) == 1 else v
    return lv


def facts(s):
    return {"n": s["description"]["name"], "max": s["masterLevel"], "need": s.get("requiredSkillLevels") or {}, "w": s.get("weapons") or [], "lv": levels(s)}


def read():
    import mcwver, skilldata
    out, hit = {}, {}
    for j in skilldata.JOBS:
        for s in skilldata.get(f"{mcwver.base()}/job/{j}/skillbook").get("skills", []):
            if str(s["id"]) in HIDDEN: hit[HIDDEN[str(s["id"])]] = levels(s)
            if s.get("invisible") or not (s.get("description") or {}).get("name"): continue   # helpers players never see
            out[str(s["id"])] = facts(s)
        time.sleep(0.3)
    for i, lv in hit.items(): out[i]["hit"] = lv
    if len(out) < 80 or len(hit) != 2: raise SystemExit("only %d skills came back" % len(out))
    return {"source": "MapleStory Classic World game files via maplestory.io (MCW/%s)" % mcwver.version(), "skills": dict(sorted(out.items()))}


if __name__ == "__main__":
    new = read()
    if "--compare" in sys.argv:
        old = json.load(open(OUT, encoding="utf-8"))["skills"]; now = new["skills"]
        moved = [f"{(now.get(i) or old[i])['n']} ({i})" for i in sorted(set(old) | set(now)) if old.get(i) != now.get(i)]
        print("the game's skill numbers moved: " + ", ".join(moved) if moved else "skill numbers match the game files, " + new["source"]); sys.exit(3 if moved else 0)
    with open(OUT, "w", encoding="utf-8") as f: json.dump(new, f, ensure_ascii=False, separators=(",", ":"))
    print(len(new["skills"]), "skills,", new["source"])
