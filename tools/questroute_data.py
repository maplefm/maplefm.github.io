#!/usr/bin/env python3
"""The quest route page's data (maplefm.gg/quests/route/, owner approved Dec 4 2026).

Takes the route (tools/questroute.py) and the shared training maps (tools/questroute_train.cjs) and writes one file the
page reads: every stop in order, with the training stops between level stretches and the two job stops, and the
links the page needs (map, quest, monster and item pages, item pictures).

  python3 tools/questroute_data.py route.json shared.json itemguide.json world.json play.json out.json
"""
import json, sys, collections, re

R, SH, G, W, P = (json.load(open(p, encoding="utf-8")) for p in sys.argv[1:6])
OUT = sys.argv[6]
MAPS = W["maps"]; BY = {q["id"]: q for q in G["quests"]}; IDS = G.get("ids") or {}
JOBTOWN = [["Warrior", "Perion", "Dances with Balrog"], ["Magician", "Ellinia", "Grendel the Really Old"],
           ["Bowman", "Henesys", "Athena Pierce"], ["Thief", "Kerning City", "Dark Lord"]]


def slug(n): return re.sub(r"^-+|-+$", "", re.sub(r"[^a-z0-9]+", "-", n.lower().replace("%", "").replace("'", "")))


ADJ = collections.defaultdict(set)
ONE = {(r[0], r[1]) for r in W.get("boats") or [] if r[4] != "unconfirmed"}
for n, m in MAPS.items():
    for p in m.get("portals") or []:
        if p[0] in MAPS and (n, p[0]) not in ONE and (p[0], n) not in ONE: ADJ[n].add(p[0]); ADJ[p[0]].add(n)
for a, b, lo, hi in W.get("cabs") or []: ADJ[a].add(b); ADJ[b].add(a)
for a, b in ONE: ADJ[a].add(b)


def hops(a, b):
    if a == b: return 0
    seen = {a}; q = collections.deque([(a, 0)])
    while q:
        u, d = q.popleft()
        for v in ADJ[u]:
            if v == b: return d + 1
            if v not in seen: seen.add(v); q.append((v, d + 1))
    return None


maps_with_pages = set()
for lst in P.get("npc", {}).values():
    for nm, sl in lst: maps_with_pages.add(nm)
for v in P.get("mob", {}).values():
    for nm, sl in v[1]: maps_with_pages.add(nm)


def mapref(n): return [n, slug(n)]


stops, pos, prev_band = [], "Mushroom Town (Roger)", None
for s in R["stops"]:
    bi = s["band"]
    if bi != prev_band:
        lo = R["bands"][bi][0]
        if prev_band is not None:
            sh = SH.get(str(lo - 1)) or []
            if sh:
                opts = [[m[0], round(m[1], 3), hops(pos, m[0])] for m in sh[:3]]
                stops.append({"k": "train", "band": bi, "to": lo, "map": opts[0][0], "walk": opts[0][2], "share": opts[0][1], "alts": opts[1:]})
        if lo == 10:
            stops.append({"k": "job1", "band": bi, "jobs": JOBTOWN})
        if lo == 30:
            jobs = []
            for jid, c in ((100, "Warrior"), (200, "Magician"), (300, "Bowman"), (400, "Thief")):
                qs = sorted([q for q in G["quests"] if q.get("jobs") and jid in q["jobs"] and 0 not in q["jobs"] and not q.get("rep")], key=lambda q: (q["lv"], q["id"]))
                jobs.append([c, [[q["n"], q["id"], q.get("g") or "", [[x[0], x[1]] for x in q.get("need") or []], q.get("exp") or 0] for q in qs]])
            stops.append({"k": "job2", "band": bi, "jobs": jobs})
        prev_band = bi
    do = []
    for d in s["do"]:
        if d[0] == "Pick up": do.append(["pick", d[1], d[2], [[it, c, how] for it, c, how in (d[3] if len(d) > 3 and d[3] else [])]])
        elif d[0] == "Hand in": do.append(["hand", d[1], d[2], d[3] or 0])
        elif d[0] == "Hunt": do.append(["hunt", d[1], d[2], d[3]])
        elif d[0] == "Keep": do.append(["keep", d[1], d[2], d[3]])
    if not do: continue
    stops.append({"k": "quest", "band": bi, "map": s["map"], "walk": s.get("walk", 0), "do": do})
    pos = s["map"]

# a step that does the same things on the same map as a step of the route already published keeps the order players saw
# there: the page knows a ticked step by its level stretch, its map and the first thing it does, so a new order would
# untick it
def _sig(st): return (st["band"], st["map"], tuple(sorted(json.dumps(d, ensure_ascii=False) for d in st["do"])))
try: _before = json.load(open(OUT, encoding="utf-8")).get("stops") or []
except (OSError, ValueError): _before = []
_seen = collections.defaultdict(list)
for _st in _before:
    if _st.get("k") == "quest" and _st.get("map") and _st.get("do"): _seen[_sig(_st)].append(_st["do"])
for _st in stops:
    if _st["k"] == "quest" and _seen.get(_sig(_st)): _st["do"] = _seen[_sig(_st)].pop(0)

# names the page links: maps (map pages), monsters, items (pictures by game id), quests (the quest log)
items = sorted({d[1] for st in stops if st["k"] == "quest" for d in st["do"] if d[0] == "keep"}
               | {it for st in stops if st["k"] == "quest" for d in st["do"] if d[0] == "pick" for it, c, how in d[3]}
               | {x[0] for st in stops if st["k"] == "job2" for c, qs in st["jobs"] for q in qs for x in q[3]})
mobs = sorted({d[1] for st in stops if st["k"] == "quest" for d in st["do"] if d[0] == "hunt"}
              | {d[3] for st in stops if st["k"] == "quest" for d in st["do"] if d[0] == "keep" and isinstance(d[3], str)})
out = {
    "built": W.get("built") or "", "bands": R["bands"], "numbers": R["numbers"], "stops": stops,
    "off": [[o["n"], o["id"], o.get("lv") or 0, o["why"]] for o in R["off"]],
    "ids": {n: IDS[n] for n in items if n in IDS},
    "mob": {n: P["mob"][n][0] for n in mobs if n in P.get("mob", {})},
    "mobid": {n: (W.get("mobs") or {}).get(n, {}).get("id") for n in mobs if (W.get("mobs") or {}).get(n, {}).get("id")},
    "map": {n: slug(n) for st in stops for n in ([st["map"]] if st.get("map") else []) + [a[0] for a in st.get("alts") or []] if n in maps_with_pages or n in MAPS},
    "q": {str(k): v for k, v in (P.get("q") or {}).items()},
}
json.dump(out, open(OUT, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
print(len(stops), "stops,", sum(1 for s in stops if s["k"] == "train"), "training,", len(out["ids"]), "item pictures,", len(out["mob"]), "monster pages")
