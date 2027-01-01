#!/usr/bin/env python3
"""Quest route (maplefm.gg/quests/route/, owner approved Dec 4 2026). Builds one shared route through every quest from the guide and the
world map graph, and compares it with doing the quests one at a time in plain level order.
usage: questroute.py itemguide.json world.json out.json"""
import json, sys, collections, datetime, heapq, os

G = json.load(open(sys.argv[1], encoding="utf-8")); W = json.load(open(sys.argv[2], encoding="utf-8"))
JOB = int(sys.argv[4]) if len(sys.argv) > 4 else None
RANK = json.load(open(sys.argv[5])) ["builds"] if len(sys.argv) > 5 else {}
# a quest can carry the moment it opens and the moment it ends (UTC). QUEST_NOW is for tests only
NOW = os.environ.get("QUEST_NOW") or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M")
MAPS = W["maps"]; ITEMS = G.get("items") or {}
BANDS = [(1, 10), (10, 15), (15, 21), (21, 30), (30, 40), (40, 50), (50, 60), (60, 200)]

# ---- map graph: portals cost 1 map; cabs and boats cost 1 hop plus mesos (tracked apart)
ADJ = collections.defaultdict(dict)
ONEWAY = {(r[0], r[1]) for r in W.get("boats") or [] if r[4] != "unconfirmed"}
for name, m in MAPS.items():
    for p in m.get("portals") or []:
        if p[0] in MAPS and p[0] != name and (name, p[0]) not in ONEWAY and (p[0], name) not in ONEWAY:
            ADJ[name][p[0]] = ("walk", 0); ADJ[p[0]].setdefault(name, ("walk", 0))
for a, b, lo, hi in W.get("cabs") or []:
    for x, y in ((a, b), (b, a)):
        if x in MAPS and y in MAPS and y not in ADJ[x]: ADJ[x][y] = ("cab", hi)
for row in W.get("boats") or []:
    a, b, fee = row[0], row[1], row[2]
    if a in MAPS and b in MAPS and b not in ADJ[a]: ADJ[a][b] = ("boat", fee or 0)

_D = {}
def dist_from(src):
    if src in _D: return _D[src]
    d = {src: (0, 0)}; pq = [(0, 0, src)]
    while pq:
        hops, fee, u = heapq.heappop(pq)
        if d[u] < (hops, fee): continue
        for v, (kind, f) in ADJ[u].items():
            nd = (hops + 1, fee + f)
            if v not in d or nd < d[v]: d[v] = nd; heapq.heappush(pq, (nd[0], nd[1], v))
    _D[src] = d; return d
def hops(a, b):
    if a == b: return 0
    return dist_from(a).get(b, (None, 0))[0]

# ---- where things are
NPC_AT = collections.defaultdict(list)
for name, m in MAPS.items():
    for n in m.get("npcs") or []: NPC_AT[n[0]].append(name)
MOB_AT = collections.defaultdict(list)
for name, m in MAPS.items():
    for mob, cnt in m.get("mobs") or []: MOB_AT[mob].append((name, cnt))
NPC_NAME = {q["gid"]: q["g"] for q in G["quests"] if q.get("gid")}

def start_map(q):
    t = q.get("town")
    if t in MAPS: return t
    at = NPC_AT.get(q.get("g")) or []
    return at[0] if at else None
def end_map(q, s):
    nm = NPC_NAME.get(q.get("end"))
    at = NPC_AT.get(nm) or []
    if not at: return s
    return min(at, key=lambda m: (hops(s, m) is None, hops(s, m) or 0))
def hunt_map(mob, near):
    c = [(m, n) for m, n in MOB_AT.get(mob) or [] if hops(near, m) is not None]
    if not c: return None
    return min(c, key=lambda x: (hops(near, x[0]), -x[1]))[0]
CLS = {100: "Warrior", 200: "Magician", 300: "Bowman", 400: "Thief"}
def drop_mobs(item):
    ms = [d[0] for d in (ITEMS.get(item) or {}).get("d") or []]
    test = [m for m in ms if "job test)" in m]
    if test and JOB in CLS: ms = [m for m in ms if "job test)" not in m or CLS[JOB] + " " in m]
    return ms

# ---- which quests go on the route
START = "Mushroom Town (Roger)"
ON, OFF = [], []
for q in G["quests"]:
    why = None
    if q.get("ended") or (q.get("to") and str(q["to"]) < NOW): why = "event has ended"
    elif q.get("from") and str(q["from"]) > NOW: why = "not released yet (opens " + str(q["from"])[:10] + ")"
    elif q.get("a") == "Event": why = "event quest"
    elif q.get("a") == "Crafting": why = "crafting job quest, listed under Crafting"
    elif q.get("rep"): why = "repeatable, listed apart"
    elif JOB == -1 and q.get("jobs") and 0 not in q["jobs"]: why = "job advancement, shown at the job stop"
    elif JOB is not None and JOB != -1 and q.get("jobs") and 0 not in q["jobs"] and JOB not in q["jobs"]: why = "another class's version of a class quest"
    # a quest only the game files list so far (tools/questgame.py, while the wiki is down) stays off the route until
    # the full guide confirms it: where it starts and what unlocks it aren't checked yet
    elif q.get("src") == "game": why = "new quest, not confirmed yet"
    elif not start_map(q): why = "start place not in our map data"
    elif hops(START, start_map(q)) is None: why = "start map not reachable on our map graph"
    (OFF if why else ON).append((q, why))
ON = [q for q, _ in ON]; OFF = [{"id": q["id"], "n": q["n"], "lv": q["lv"], "why": w} for q, w in OFF]
BYID = {q["id"]: q for q in G["quests"]}
GIVEN = {}
for _q in G["quests"]:
    for _i in (_q.get("start") or []) + (_q.get("get") or []): GIVEN.setdefault(_i[0], _q["n"])
ONID = {q["id"] for q in ON}

def plan(q):
    """Maps one quest needs, in order: start, hunts, end."""
    s = start_map(q); e = end_map(q, s); stops = []; cur = s
    todo = [k[0] for k in q.get("kill") or []]
    for it, n in [(x[0], x[1]) for x in q.get("need") or []]:
        ms = [m for m in drop_mobs(it) if m in MOB_AT]
        if ms and not any(m in todo for m in ms): todo.append(min(ms, key=lambda m: hops(s, hunt_map(m, s)) if hunt_map(m, s) else 99))
    while todo:
        best = min(todo, key=lambda m: (hunt_map(m, cur) is None, hops(cur, hunt_map(m, cur)) if hunt_map(m, cur) else 0))
        todo.remove(best); hm = hunt_map(best, cur)
        if hm: stops.append((hm, best)); cur = hm
    return s, stops, e

def walk(seq):
    t = 0
    for a, b in zip(seq, seq[1:]):
        h = hops(a, b)
        t += h if h is not None else 0
    return t

# ---- baseline: plain level order, one quest at a time
def order_ok(seq):
    done = set(); out = []; pend = list(seq)
    while pend:
        moved = False
        for q in list(pend):
            if all(p in done or p not in ONID for p in q.get("pre") or []):
                out.append(q); done.add(q["id"]); pend.remove(q); moved = True; break
        if not moved: out += pend; break
    return out
base_seq = order_ok(sorted(ON, key=lambda q: (q["lv"], q["id"])))
def baseline():
    pos = START; total = 0; per = collections.Counter()
    for q in base_seq:
        s, st, e = plan(q); path = [pos, s] + [m for m, _ in st] + [e]
        w = walk(path); total += w; per[band(q["lv"])] += w; pos = e
    return total, per
def band(lv):
    for i, (a, b) in enumerate(BANDS):
        if a <= lv < b or (i == 0 and lv < a): return i
    return len(BANDS) - 1

# ---- the route: per level stretch, town by town; pick up everything open, hunt along the way, hand in
def route():
    """Walk the game like a player: at each step go to the nearest map where something can be done now (pick up an open
    quest, hunt for any quest you carry, hand one in), and there do everything that map allows. A level stretch opens when
    the one before it is finished. Hand-ins and hunts carry over between towns."""
    pos = START; done = set(); taken = {}; stops = []; total = 0; per = collections.Counter(); exp = collections.Counter()
    need = {}   # quest id -> mobs still to hunt, in the quest's own hunt order (a dict, never a set: a set's order changes
                # with every start, and so would the route)
    for bi in range(len(BANDS)):
        pool = {q["id"]: q for q in ON if band(q["lv"]) <= bi and q["id"] not in done}
        while True:
            cand = collections.defaultdict(list)    # map -> things to do there
            for qid, q in pool.items():
                if qid in done: continue
                if qid not in taken:
                    if all(p in done or p not in ONID for p in q.get("pre") or []): cand[start_map(q)].append(("Pick up", qid))
                elif need[qid]:
                    for mob in need[qid]:
                        for m, _ in MOB_AT.get(mob) or []: cand[m].append(("Hunt", qid, mob))
                else: cand[taken[qid][1]].append(("Hand in", qid))
            cand = {m: v for m, v in cand.items() if hops(pos, m) is not None}
            if not cand: break
            # never sail off while something is left that can only be done on this side of a one-way boat
            back = {x: v for x, v in cand.items() if hops(x, pos) is not None}
            pick = back or cand
            m = min(pick, key=lambda x: (hops(pos, x), -len(pick[x])))
            h = hops(pos, m); total += h; per[bi] += h; pos = m
            do = []; again = True
            while again:   # picking up may open hunts on this same map, and a hunt may finish a quest whose hand-in is here
                again = False
                for qid, q in pool.items():
                    if qid in done: continue
                    if qid not in taken and start_map(q) == m and all(p in done or p not in ONID for p in q.get("pre") or []):
                        s0, st, e = plan(q); taken[qid] = (s0, e); need[qid] = dict.fromkeys(mob for _, mob in st)
                        # anything to bring that no hunt on the route covers: say where it comes from, never drop it silently
                        hunted = {mob for _, mob in st}; extra = []
                        own = {i[0] for i in q.get("start") or []}
                        for x in q.get("need") or []:
                            if x[0] in own: continue
                            giver = GIVEN.get(x[0])
                            if giver and giver != q["n"]: extra.append([x[0], x[1], "given by " + giver]); continue
                            src = drop_mobs(x[0])
                            if any(mm in hunted for mm in src): continue
                            shop = (ITEMS.get(x[0]) or {}).get("s") or []
                            how = ("buy from " + shop[0][0] + (" in " + shop[0][1] if shop[0][1] else "")) if shop else ("drops from " + ", ".join(src[:2])) if src else "crafted or given in the quest" if (ITEMS.get(x[0]) or {}).get("c") else "source not in our data"
                            extra.append([x[0], x[1], how])
                        do.append(["Pick up", q["n"], qid, extra]); again = True
                    elif qid in taken and need[qid] and any(mob in {mm for mm, _ in [(x, 0) for x, _ in MOB_AT.get(mob) or []]} for mob in []):
                        pass
                here = {mob for mob, _ in MAPS[m].get("mobs") or []}
                hunts = collections.defaultdict(list)
                for qid in list(taken):
                    if qid in done: continue
                    for mob in [x for x in need[qid] if x in here]: hunts[mob].append(qid); del need[qid][mob]; again = True
                for mob, qids in hunts.items():
                    n = sum(k[1] for qid in qids for k in BYID[qid].get("kill") or [] if k[0] == mob)
                    keep = collections.Counter()
                    for qid in qids:
                        for x in BYID[qid].get("need") or []:
                            if mob in drop_mobs(x[0]): keep[x[0]] += x[1]
                    if n: do.append(["Hunt", mob, n, len(qids)])
                    for it, c in keep.items(): do.append(["Keep", it, c, mob])
                for qid in list(taken):
                    if qid not in done and not need[qid] and taken[qid][1] == m:
                        done.add(qid); exp[band(BYID[qid]["lv"])] += BYID[qid].get("exp") or 0; do.append(["Hand in", BYID[qid]["n"], qid, BYID[qid].get("exp") or 0]); again = True
            stops.append({"band": bi, "map": m, "walk": h, "do": do})
    return stops, total, per, exp, done

stops, rt, rper, rexp, done = route()
bt, bper = baseline()
# merge neighbours on the same map
merged = []
for s in stops:
    if merged and merged[-1]["map"] == s["map"] and merged[-1]["band"] == s["band"]: merged[-1]["do"] += s["do"]
    else: merged.append(s)
# checks
order = [d[2] for s in merged for d in s["do"] if d[0] == "Hand in"]
errs = []
if len(order) != len(set(order)): errs.append("a quest is handed in twice")
seen = set()
for qid in order:
    for p in BYID[qid].get("pre") or []:
        if p in ONID and p not in seen: errs.append("%s before its prerequisite %s" % (BYID[qid]["n"], BYID[p]["n"]))
    seen.add(qid)
miss = sorted(ONID - set(order))
if miss: errs.append("%d quests never handed in: %s" % (len(miss), ", ".join(BYID[i]["n"] for i in miss[:8])))
out = {"bands": BANDS, "stops": merged, "off": OFF, "checks": errs,
       "numbers": {"quests_on": len(ON), "quests_off": len(OFF), "stops": len(merged), "route_maps": rt, "level_order_maps": bt,
                   "per_band": [{"band": BANDS[i], "route": rper[i], "level_order": bper[i], "quest_exp": rexp[i]} for i in range(len(BANDS))]}}
json.dump(out, open(sys.argv[3], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(json.dumps(out["numbers"], indent=1)); print("checks:", errs or "all pass")
print("off by reason:", collections.Counter(o["why"].split(" (")[0] for o in OFF))
