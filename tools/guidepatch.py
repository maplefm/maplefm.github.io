"""Crafting recipes a game update added that the item guide's sources don't list yet (tools/gamepatch.json
"recipes_new": {item: [profession, level, [[ingredient, count], ...], mesos, how many it makes, [catalyst, count]]}).

  python3 tools/guidepatch.py ITEMGUIDE.json     rewrites it in place; prints what it added

A recipe is added only while the guide has no recipe for that item in that profession at that level, so the wiki's
own row wins as soon as it has it, and running this twice changes nothing. Run after the guide is built, and after
the last good guide is kept when the wiki is down (.github/workflows/itemguide.yml)."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gamepatch


def apply(guide):
    out, items = [], guide.setdefault("items", {})
    for p in gamepatch.patches():
        if not gamepatch._live(p): continue
        for name, r in (p.get("recipes_new") or {}).items():
            c = items.setdefault(name, {}).setdefault("c", [])
            if any(x[0] == r[0] and x[1] == r[1] for x in c): continue
            c.append([r[0], r[1], [list(i) for i in r[2]], r[3], r[4], list(r[5]) if r[5] else None])
            for ing, _ in r[2]:
                it = items.setdefault(ing, {}); it["u"] = (it.get("u") or 0) + 1
            out.append(f"{name}: {r[0]} {r[1]}")
    return out


if __name__ == "__main__":
    f = sys.argv[1]; g = json.load(open(f, encoding="utf-8"))
    ch = apply(g)
    if ch: json.dump(g, open(f, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print(len(ch), "patch recipes added", ch)
