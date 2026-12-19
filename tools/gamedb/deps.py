"""Dependency model for game changes (directive section 7).

Two halves that must agree:

  outputs(c)            FULL rebuild: every derived output the site shows, computed from the database. Each output
                        id maps to a deterministic digest of what it would show.
  affected(c0, c1, ch)  PREDICTION: from a change list (what the patch pipeline found), the output ids that may
                        change, found by walking the relation graph. Incremental recalculation recomputes only these.

The tests prove the prediction is sound against brute force: for simulated patches, every output whose digest
actually changed between the full rebuild before and after is in the predicted set, and an incremental rebuild
(old outputs, with only the predicted ones recomputed) equals the full rebuild after.

The outputs are stand-ins with the same inputs as the real site features (item pages, search, scanner name list,
equipment comparison, monster and map pages, kill time per class, training EXP per map, drop revenue, map
profitability, reachability and travel, quest guidance by level). The real calculators (thread 04's training
model) plug in by declaring the same inputs; see DEPENDENCIES.md.
"""
import hashlib, json
from collections import defaultdict, deque

START_MAPS = ("Henesys", "Lith Harbor", "Southperry")      # reachability is measured from these towns
POTION_IDS = (2000000, 2000001, 2000002, 2000003, 2000006)   # Red, Orange, White, Blue, Mana Elixir (training supplies)
FIRST_JOBS = (100, 200, 300, 400)


def _h(x):
    return hashlib.sha256(json.dumps(x, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]


class View:
    """current facts and edges as the site would use them, loaded once. Only sources cleared for public use
    (source.public_ok = 1) feed site outputs; private research values never change what a page shows."""
    def __init__(self, c):
        # a record exists for the site only when a public source has a value or a link for it: records first seen in
        # private research (e.g. a new map in a datamined dump) get no page, search entry or calculation
        self.ents = {e: (t, n, s) for e, t, n, s in c.execute(
            "SELECT entity_id, type, name, status FROM entity e WHERE EXISTS (SELECT 1 FROM fact f JOIN source so ON so.source_id=f.source_id "
            "WHERE f.entity_id=e.entity_id AND so.public_ok=1) OR EXISTS (SELECT 1 FROM relation r JOIN source so ON so.source_id=r.source_id "
            "WHERE (r.src=e.entity_id OR r.dst=e.entity_id) AND so.public_ok=1)")}
        self.f = defaultdict(dict)
        for e, a, v in c.execute("SELECT f.entity_id, f.attr, f.value_json FROM fact f JOIN source s ON s.source_id=f.source_id "
                                 "WHERE f.status='current' AND s.public_ok=1 ORDER BY f.fact_id"):
            self.f[e][a] = None if v is None else json.loads(v)
        self.out, self.inn = defaultdict(list), defaultdict(list)
        for t, s, d, p in c.execute("SELECT r.type, r.src, r.dst, r.props_json FROM relation r JOIN source so ON so.source_id=r.source_id "
                                    "WHERE r.status='current' AND so.public_ok=1 ORDER BY r.rel_id"):
            p = json.loads(p) if p else {}
            self.out[s].append((t, d, p)); self.inn[d].append((t, s, p))

    def name(self, e):
        return (self.ents.get(e) or (None, None, None))[1]

    def of(self, typ):
        return [e for e, (t, _, s) in self.ents.items() if t == typ and s != "removed"]

    def edges(self, e, typ, rev=False):
        return [(d, p) for t, d, p in (self.inn if rev else self.out)[e] if t == typ]


def page(v, e):
    """a page shows the record and its links by the linked records' names, so renaming a neighbour changes this page"""
    return _h([v.ents[e], v.f.get(e, {}), sorted(str((t, d, v.name(d), p)) for t, d, p in v.out[e]),
               sorted(str((t, s, v.name(s), p)) for t, s, p in v.inn[e])])


def revenue(v, mob):
    """expected NPC-value of drops plus mesos per kill; None when no rate or price is known"""
    tot, known = 0.0, False
    for it, p in v.edges(mob, "drops"):
        r, pr = p.get("rate_pct"), v.f.get(it, {}).get("npc_sell_price")
        if r is not None and pr: tot += r / 100 * pr; known = True
    m = v.f.get(mob, {}).get("meso_drop")
    if m and m.get("chance_pct") is not None: tot += (m["min"] + m["max"]) / 2 * m["chance_pct"] / 100; known = True
    return round(tot, 3) if known else None


def potion_cost(v):
    """cheapest price per HP point among training potions sold in shops"""
    best = None
    for pid in POTION_IDS:
        e = f"item:{pid}"
        heal = (v.f.get(e, {}).get("recovery") or {}).get("hp")
        prices = [p.get("price") for _, p in v.edges(e, "sells", rev=True) if p.get("price")]
        if heal and prices:
            c = min(prices) / heal
            best = c if best is None else min(best, c)
    return best


def reach(v):
    """map -> (fewest moves, cheapest fare) from the start towns over portals and transport"""
    starts = [e for e in v.of("map") if v.ents[e][1] in START_MAPS]
    dist = {s: (0, 0) for s in starts}
    dq = deque(starts)
    while dq:
        m = dq.popleft()
        for t in ("portal", "transport"):
            for d, p in v.edges(m, t):
                if v.ents.get(d, ("", "", "removed"))[2] == "removed": continue
                nd = (dist[m][0] + 1, dist[m][1] + (p.get("fare") or 0))
                if d not in dist or nd < dist[d]:
                    dist[d] = nd; dq.append(d)
    return dist


def outputs(c):
    v = View(c)
    o = {}
    for typ in ("item", "mob", "map", "quest", "npc", "skill", "class"):
        for e in v.of(typ):
            o[f"page:{e}"] = page(v, e)
            o[f"search:{e}"] = _h([v.ents[e][1], typ])
    for e in v.of("item"):
        f = v.f.get(e, {})
        if f.get("cash") is False: o[f"scanner:{e}"] = _h(v.ents[e][1])
        cat = f.get("category") or ""
        if cat.startswith("Equip"): o.setdefault(f"compare:{cat}", []).append((e, f.get("base_stats"), f.get("req_level"), f.get("weapon_stats")))
    for k in [k for k in o if k.startswith("compare:")]: o[k] = _h(sorted(map(str, o[k])))
    # exact-stat equipment pricing (tools/equipprice on claude/equip-pricing): an equip's price lines depend on its
    # name (the join key), its own facts (base stats, slots, requirements: the registry's ceiling and "clean") and the
    # scroll table for its equipment type. Its NPC price doesn't change them.
    sc = defaultdict(list)
    for e in v.of("item"):
        t = scroll_type(e)
        if t and v.f.get(e, {}).get("scroll"): sc[t].append((e, v.f[e]["scroll"]))
    for e in v.of("item"):
        f = v.f.get(e, {})
        if (f.get("category") or "").startswith("Equip"):
            own = sorted((k, str(x)) for k, x in f.items() if k not in EQ_PRICE_IGNORES)
            o[f"eqprice:{e}"] = _h([v.ents[e][1], own, sorted(map(str, sc.get(equip_type(e), [])))])
    pc = potion_cost(v)
    rev = {m: revenue(v, m) for m in v.of("mob")}
    for m in v.of("mob"):
        o[f"revenue:{m}"] = _h(rev[m])
        f = v.f.get(m, {})
        for cls in FIRST_JOBS:
            dmg = [x for s, _ in v.edges(f"class:{cls}", "teaches") for k, x in v.f.get(s, {}).items() if k in ("lv.d", "lv.m") and isinstance(x, list)]
            o[f"killtime:class:{cls}:{m}"] = _h([f.get("hp"), f.get("wdef"), f.get("mdef"), f.get("eva"), f.get("lv"), dmg])
    for mp in v.of("map"):
        spawns = v.edges(mp, "spawns_on", rev=True)
        rate = v.f.get(mp, {}).get("mob_rate")
        xp = [(v.f.get(m, {}).get("exp"), v.f.get(m, {}).get("hp"), p.get("count")) for m, p in spawns]
        o[f"train:{mp}"] = _h([rate, sorted(map(str, xp))])
        money = [rev[m] for m, _ in spawns]
        atk = [(v.f.get(m, {}).get("atk"), v.f.get(m, {}).get("matk")) for m, _ in spawns]
        o[f"profit:{mp}"] = _h([rate, sorted(map(str, money)), sorted(map(str, atk)), pc])
    r = reach(v)
    for mp in v.of("map"):
        o[f"access:{mp}"] = _h(r.get(mp))
    lv = defaultdict(list)
    for q in v.of("quest"):
        f = v.f.get(q, {})
        lv[(f.get("req_level") or 0) // 10].append((q, v.ents[q][1], f.get("reward_exp")))
    for b, qs in lv.items(): o[f"guide:level:{b * 10}"] = _h(sorted(map(str, qs)))
    return o


EQ_PRICE_IGNORES = ("npc_sell_price",)


def equip_type(e):
    """1082000 -> 108 (gloves); 1302000 -> 130 (one-handed swords). None for anything that isn't a 7-digit equip id."""
    g = e.split(":", 1)[1]
    return int(g) // 10000 if g.isdigit() and len(g) == 7 and g[0] == "1" else None


def scroll_type(e):
    """the equipment type an equipment scroll is for: 2040804 -> 108, 2043005 -> 130. None otherwise."""
    g = e.split(":", 1)[1]
    if not (g.isdigit() and len(g) == 7 and g.startswith("204")): return None
    return 100 + (int(g) // 100) % 100


# ---------------------------------------------------------------- prediction
ITEM_ATTR = {"name": ["page", "search", "scanner"], "cash": ["page", "scanner"], "category": ["page", "compare"],
             "base_stats": ["page", "compare"], "weapon_stats": ["page", "compare"], "req_level": ["page", "compare"],
             "npc_sell_price": ["page", "revenue_of_droppers"], "recovery": ["page", "potion"]}
MOB_ATTR = {"exp": ["train"], "hp": ["train", "killtime"], "lv": ["killtime"], "wdef": ["killtime"], "mdef": ["killtime"],
            "eva": ["killtime"], "atk": ["profit"], "matk": ["profit"], "meso_drop": ["revenue"], "name": ["search"]}


def affected(c0, c1, changes):
    """changes: [{"kind": "fact"|"edge"|"entity", "entity": id, "attr": a, "edge": type, "src": id, "dst": id}].
    Uses both the old and new graph, so a removed edge still points at what it used to touch."""
    vs = (View(c0), View(c1))
    A = set()

    def mob_maps(m):
        return {mp for v in vs for mp, _ in v.edges(m, "spawns_on")}

    def mob_money(m):
        A.add(f"revenue:{m}")
        for mp in mob_maps(m): A.add(f"profit:{mp}")

    def all_maps(prefix):
        for v in vs:
            for mp in v.of("map"): A.add(f"{prefix}:{mp}")

    def ent_type(e):
        for v in vs:
            if e in v.ents: return v.ents[e][0]
        return e.split(":")[0]

    def quest_band(q):
        for v in vs:
            if q in v.f: A.add(f"guide:level:{((v.f[q].get('req_level') or 0) // 10) * 10}")

    def cats(e):
        return {v.f.get(e, {}).get("category") for v in vs} - {None}

    for ch in changes:
        k = ch["kind"]
        if k in ("fact", "entity"):
            e = ch["entity"]; t = ent_type(e); a = ch.get("attr")
            A.add(f"page:{e}")
            if k == "entity": A.add(f"search:{e}")
            for v in vs:   # neighbours show this entity's name or values on their pages
                for _, d, _p in v.out[e]: A.add(f"page:{d}")
                for _, s, _p in v.inn[e]: A.add(f"page:{s}")
            if t == "item":
                if any(c.startswith("Equip") for c in cats(e)) and a not in EQ_PRICE_IGNORES: A.add(f"eqprice:{e}")
                if scroll_type(e) and (k == "entity" or a in ("scroll", "name")):
                    for v in vs:
                        for x in v.of("item"):
                            if equip_type(x) == scroll_type(e) and (v.f.get(x, {}).get("category") or "").startswith("Equip"): A.add(f"eqprice:{x}")
                for what in (ITEM_ATTR.get(a, []) if k == "fact" else ["search", "scanner", "compare", "revenue_of_droppers", "potion"]):
                    if what in ("search", "scanner"): A.add(f"{what}:{e}")
                    if what == "compare":
                        for cat in cats(e):
                            if cat.startswith("Equip"): A.add(f"compare:{cat}")
                    if what == "revenue_of_droppers":
                        for v in vs:
                            for m, _ in v.edges(e, "drops", rev=True): mob_money(m)
                    if what == "potion" and any(e == f"item:{p}" for p in POTION_IDS): all_maps("profit")
            elif t == "mob":
                if k == "entity": A.add(f"revenue:{e}")
                for what in (MOB_ATTR.get(a, []) if k == "fact" else ["train", "killtime", "profit", "revenue"]):
                    if what == "train":
                        for mp in mob_maps(e): A.add(f"train:{mp}")
                    if what == "killtime":
                        for cls in FIRST_JOBS: A.add(f"killtime:class:{cls}:{e}")
                    if what == "profit":
                        for mp in mob_maps(e): A.add(f"profit:{mp}")
                    if what == "revenue": mob_money(e)
                    if what == "search": A.add(f"search:{e}")
            elif t == "skill":
                for v in vs:
                    for cls, _ in v.edges(e, "teaches", rev=True):
                        jid = int(cls.split(":")[1])
                        if jid in FIRST_JOBS:
                            for m in v.of("mob"): A.add(f"killtime:class:{jid}:{m}")
            elif t == "map":
                if a in ("mob_rate", None): A.update({f"train:{e}", f"profit:{e}"})
                if k == "entity": A.update({f"train:{e}", f"profit:{e}", f"access:{e}"}); all_maps("access")
            elif t == "quest":
                quest_band(e)
            if a == "name" or k == "entity": A.add(f"search:{e}")
        elif k == "edge":
            t, s, d = ch["edge"], ch["src"], ch["dst"]
            A.update({f"page:{s}", f"page:{d}"})
            if t == "spawns_on": A.update({f"train:{d}", f"profit:{d}"})
            if t == "drops": mob_money(s)
            if t in ("portal", "transport"): all_maps("access")
            if t == "sells" and any(d == f"item:{p}" for p in POTION_IDS): all_maps("profit")
            if t == "teaches" and int(s.split(":")[1]) in FIRST_JOBS:
                for v in vs:
                    for m in v.of("mob"): A.add(f"killtime:{s}:{m}")
            if t.startswith("quest_"): quest_band(s)
    return A


def incremental(c1, old_outputs, predicted):
    """recompute only the predicted outputs (here by computing all and taking the subset, which is the reference
    the real incremental jobs must match), merged into the old outputs"""
    new = outputs(c1)
    merged = {k: v for k, v in old_outputs.items() if k not in predicted}
    for k in predicted:
        if k in new: merged[k] = new[k]
    return merged
