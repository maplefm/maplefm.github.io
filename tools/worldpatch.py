"""Apply tools/gamepatch.json to the world.json already on the site, without the full rebuild.

The full build (tools/world.py) needs the wiki; when the wiki is down (Dec 1 2026: 522 all night) a patch Nexon has
already shipped would wait for it. This applies the patch's monster numbers and map spawn fixes to the current data,
the same rules world.py uses, and nothing else.
  python3 tools/worldpatch.py WORLD.json   (rewrites it in place; prints what changed)"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gamepatch

KEYS = {"lv": "level", "hp": "maxHP", "exp": "exp", "atk": "physicalDamage", "matk": "magicDamage", "acc": "accuracy",
        "eva": "evasion", "wdef": "physicalDefense", "mdef": "magicDefense"}


def apply(w):
    out = []
    for n, m in (w.get("mobs") or {}).items():
        if not m.get("id"): continue
        meta = {g: m.get(k) for k, g in KEYS.items() if m.get(k) is not None}
        new = gamepatch.mob(m["id"], dict(meta))
        for k, g in KEYS.items():
            if g in new and new[g] != meta.get(g):
                out.append(f"{n} {k} {m.get(k)} to {new[g]}"); m[k] = new[g]
    for p, m in (w.get("maps") or {}).items():
        fx = gamepatch.map_fixed(m.get("id")) if m.get("id") else None
        if fx and not m.get("rate_fixed"):
            out.append(f"{p} spawn rate {m.get('rate')} to {fx[0]} (fixed {fx[1]})")
            m["rate"], m["rate_fixed"] = fx
            for k in ("rate_was", "rate_day", "spawnf"): m.pop(k, None)
        for c in gamepatch.npc_fix(m): out.append(f"{p} NPC {c}")
    return out


if __name__ == "__main__":
    p = sys.argv[1]; w = json.load(open(p, encoding="utf-8"))
    ch = apply(w)
    if ch: json.dump(w, open(p, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print(len(ch), "changes"); print("\n".join(ch))
