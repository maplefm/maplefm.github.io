"""The build guides' "Where to train" lists from the one calculation (tools/buildrank.cjs), so a guide's list for a
level range always holds the map the training guide names for each level in it.

    python3 tools/buildbands.py RANK.json WORLD.json [--write]        without --write it only lists what would change

For each of a guide's level ranges (its own, unchanged), in this order:
  1. the best map of each level in the range, from the lowest level up (a map counted once)
  2. then the maps with the most EXP an hour over the whole range (a level where a map isn't listed counts as 0)
up to three maps. When more than three different maps are best somewhere in the range, the three best at the most
levels are kept and the range says so in "split" (the page then points to the level-by-level table). Monster names
come from the ranking, tips stay as written.

A range that has maps in the guide and none in the ranking means the ranking is broken, not that the maps are gone: it
stops with an error and no guide is touched."""
import collections, json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def band_maps(rank, a, z):
    levels = [str(L) for L in range(a, z + 1) if str(L) in rank]
    best = [rank[L]["maps"][0]["map"] for L in levels if rank[L]["maps"]]
    wins = collections.Counter(best)
    first = list(dict.fromkeys(best))
    split = len(first) > 3
    if split: first = [m for m in first if m in {x for x, _ in wins.most_common(3)}]
    total = collections.Counter()
    info = {}
    for L in levels:
        for m in rank[L]["maps"]:
            total[m["map"]] += m["exp_h"]; info.setdefault(m["map"], m)
    rest = [m for m, _ in total.most_common() if m not in first]
    return [(m, info[m]) for m in (first + rest)[:3]], split


def main(argv):
    rank = json.load(open(argv[0], encoding="utf-8"))["builds"]; write = "--write" in argv
    W = json.load(open(argv[1], encoding="utf-8"))
    changed, todo, gone = 0, [], []
    for slug in sorted(rank):
        p = os.path.join(ROOT, "builds", slug + ".json"); d = json.load(open(p, encoding="utf-8"))
        new = []
        for t in d["train_ranges"]:
            a, z = [int(x) for x in t["levels"].split(" to ")]
            maps, split = band_maps(rank[slug], a, z)
            row = {"levels": t["levels"], "maps": [{"map": m, "monsters": monsters(m, W, e)} for m, e in maps], "tip": t.get("tip", "")}
            if split: row["split"] = True
            new.append(row)
            if t["maps"] and not row["maps"]: gone.append(slug + " " + t["levels"])
            if [m["map"] for m in t["maps"]] != [m["map"] for m in row["maps"]]:
                changed += 1; print(f"{slug} {t['levels']}: {[m['map'] for m in t['maps']]} -> {[m['map'] for m in row['maps']]}")
        if new != d["train_ranges"]: d["train_ranges"] = new; todo.append((p, d))
    if gone: sys.exit("no guide written: %d level ranges that have maps would lose them all (%s)" % (len(gone), ", ".join(gone[:3])))
    for p, d in todo if write else []: json.dump(d, open(p, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    print(changed, "level ranges changed" + ("" if write else " (not written)"))


def monsters(m, W, e):
    """the map's first three monsters as the game data lists them (the guides' existing form)"""
    if W and m in W.get("maps", {}):
        return [n for n, _ in W["maps"][m].get("mobs") or []][:3]
    return [e["monster"]] if e.get("monster") else []


if __name__ == "__main__":
    main(sys.argv[1:])
