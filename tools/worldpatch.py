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
    for n, st in gamepatch.new_mobs().items():
        if n not in (w.get("mobs") or {}): w.setdefault("mobs", {})[n] = st; out.append(f"{n} added (patch monster, not in the game files yet)")
        # a patch monster added by an earlier run (no game-file id) whose patch entry has since learned more (Dec 20 2026:
        # King Clang's attack, accuracy and knockback from the v3.1.0 client files): take the newer entry
        elif not w["mobs"][n].get("id") and w["mobs"][n] != st:
            out.append(f"{n} updated from the patch entry: " + ", ".join(f"{k} {w['mobs'][n].get(k)} to {v}" for k, v in st.items() if w["mobs"][n].get(k) != v))
            w["mobs"][n] = dict(st)
    for p, m in (w.get("maps") or {}).items():
        fx = gamepatch.map_fixed(m.get("id")) if m.get("id") else None
        if fx and not m.get("rate_fixed"):
            out.append(f"{p} spawn rate {m.get('rate')} to {fx[0]} (fixed {fx[1]})")
            m["rate"], m["rate_fixed"] = fx
            for k in ("rate_was", "rate_day", "spawnf"): m.pop(k, None)
        # v3.0.0: rate, monster counts and respawn timers (the same steps world.py takes on a full build)
        if m.get("id") and m.get("rate") is not None and not m.get("rate_was") and not m.get("rate_fixed"):
            now, was, day = gamepatch.map_rate(m["id"], m["rate"])
            if was is not None:
                out.append(f"{p} monster rate {was} to {now}")
                m["rate"], m["rate_was"], m["rate_day"], m["spawnf"] = now, was, day, round(now / was, 3)
        # counts already patched are worked out again from the counts before any patch ("mobs_was"), so a later step
        # (Dec 20: the v3.1.0 client files completing the Dec 9 notes) reaches maps an earlier run already changed
        base = m.get("mobs_was") or m.get("mobs")
        mm_ = gamepatch.map_mobs(m.get("id"), base) if m.get("id") else None
        if not mm_ and m.get("mobs_was"):
            # no patch step applies any more (a step was taken back): put the pre-patch counts back
            out.append(f"{p} monsters {m['mobs']} back to {m['mobs_was']}")
            m["mobs"] = m.pop("mobs_was")
            for k in ("mobs_day", "mobs_src", "mobs_partial", "points"): m.pop(k, None)
        elif mm_ and (mm_[0] != m.get("mobs") or mm_[4] != m.get("mobs_src", "notes") or (mm_[2] or None) != m.get("mobs_partial")):
            out.append(f"{p} monsters {m['mobs']} to {mm_[0]}")
            m["mobs_was"], m["mobs"], m["mobs_day"], m["mobs_src"] = base, mm_[0], mm_[1], mm_[4]
            m.pop("mobs_partial", None); m.pop("points", None)
            if mm_[2]: m["mobs_partial"] = mm_[2]
            if mm_[3]: m["points"] = mm_[3]             # the map's real spawn point total, when the list is partial
        if isinstance(m.get("respawn"), dict):
            r2 = gamepatch.respawn_normal(m.get("name") or "", m["respawn"])
            if r2 != m["respawn"]: out.append(f"{p} own respawn timers {m['respawn']} to {r2}"); m["respawn"] = r2
        for c in gamepatch.npc_fix(m): out.append(f"{p} NPC {c}")
    return out


if __name__ == "__main__":
    p = sys.argv[1]; w = json.load(open(p, encoding="utf-8"))
    ch = apply(w)
    if ch: json.dump(w, open(p, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print(len(ch), "changes"); print("\n".join(ch))
