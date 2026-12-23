#!/usr/bin/env python3
"""The quest route (maplefm.gg/quests/route/) is the same every time it is built from the same quest and map data.

The page knows a ticked step by its level stretch, its map and the first thing the step does. If the builder puts a
step's actions in another order, or sends the route to another map, the player's tick no longer shows. So:
1. tools/questroute.py gives the same file whatever order Python happens to walk its sets in (PYTHONHASHSEED).
2. tools/questroute_data.py, given the same route and the same published page file, writes the same page file.
3. A step that does the same things on the same map as a step of the published file keeps the published order, so
   every tick on such a step still shows. A step that does something else is never forced into an old order.
4. With no published file, or a broken one, the page file is still written.

    python3 tests/questroute-stable.py [itemguide.json world.json]        default /tmp/itemguide.json /tmp/world.json
    python3 tests/questroute-stable.py faults [itemguide.json world.json]  each planted fault must be caught
"""
import json, os, shutil, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEEDS = ["1", "2", "3", "4", "5"]
LEVELS = "[9,14,20,29,39,49,59]"


def key(s):
    """The page's key for a step (quests/route/index.html, key())."""
    if s["k"] != "quest": return "%s|%s" % (s["k"], s["band"])
    q = [d for d in s["do"] if d[0] in ("pick", "hand")]
    return "%s|%s|%s" % (s["band"], s["map"], q[0][2] if q else s["do"][0][1])


def run(tree, args, seed="0"):
    env = dict(os.environ, PYTHONHASHSEED=seed)
    p = subprocess.run(args, cwd=tree, env=env, capture_output=True, text=True)
    if p.returncode: raise RuntimeError("%s failed: %s" % (args[1] if len(args) > 1 else args[0], p.stderr[-400:]))


def check(tree, guide, world):
    fails = []
    def ok(c, what):
        print(("ok    " if c else "FAIL  ") + what)
        if not c: fails.append(what)
    w = tempfile.mkdtemp()
    try:
        R = lambda n: os.path.join(w, n)
        # 1. the route itself, five different set orders
        outs = []
        for sd in SEEDS:
            run(tree, ["python3", "tools/questroute.py", guide, world, R("route-%s.json" % sd)], sd)
            outs.append(open(R("route-%s.json" % sd), "rb").read())
        ok(all(o == outs[0] for o in outs), "the route is the same file in %d builds with different set orders" % len(SEEDS))
        route = json.loads(outs[0])
        ok(not route.get("checks"), "the route passes its own checks (no quest twice, none before what unlocks it, none left out)")
        run(tree, ["node", "tools/questroute_train.cjs", world, LEVELS, R("train.json")])
        play = os.path.join(tree, "data", "play.json")

        def page(before, out, seed="0", src=None):
            if before is None:
                if os.path.exists(out): os.remove(out)
            else: json.dump(before, open(out, "w", encoding="utf-8"), ensure_ascii=False)
            run(tree, ["python3", "tools/questroute_data.py", src or R("route-1.json"), R("train.json"), guide, world, play, out], seed)
            return json.load(open(out, encoding="utf-8"))

        # 2. the page file: no published file, then twice over the same published file with other set orders
        A = page(None, R("page-a.json"))
        B = page(None, R("page-b.json"), "7")
        ok(A == B, "with no published file, two builds of the page file are the same")
        A2 = page(A, R("page-a2.json"), "3")
        ok(A2 == A, "a build over its own published file changes nothing")
        broken = R("page-broken.json"); open(broken, "w").write("{not json")
        run(tree, ["python3", "tools/questroute_data.py", R("route-1.json"), R("train.json"), guide, world, play, broken])
        ok(json.load(open(broken, encoding="utf-8")) == A, "a broken published file is ignored, the page file is still written")

        # 3. the published file had some steps in another order: they keep it, and every tick on them still shows
        multi = [i for i, s in enumerate(A["stops"]) if s["k"] == "quest" and len(s["do"]) > 1
                 and key(dict(s, do=s["do"][::-1])) != key(s)]
        ok(len(multi) >= 5, "the route has steps whose tick depends on the order of their actions (%d)" % len(multi))
        pub = json.loads(json.dumps(A)); turned = multi[::max(1, len(multi) // 12)][:12]
        for i in turned: pub["stops"][i]["do"] = pub["stops"][i]["do"][::-1]
        C = page(pub, R("page-c.json"), "5")
        ticks = [key(pub["stops"][i]) for i in turned]
        now = {key(s) for s in C["stops"]}
        ok(all(t in now for t in ticks), "all %d ticks on steps published in another order still show" % len(ticks))
        ok(all(C["stops"][i]["do"] == pub["stops"][i]["do"] for i in turned), "those steps keep the published order")
        ok([s for i, s in enumerate(C["stops"]) if i not in turned] == [s for i, s in enumerate(A["stops"]) if i not in turned],
           "every other step is as built")
        ok(all(t in {key(s) for s in pub["stops"]} for t in now), "no step key that wasn't published appears")

        # a published step that did something else (one more action) does not force its order on today's step
        pub2 = json.loads(json.dumps(A)); j = turned[0]
        pub2["stops"][j]["do"] = pub2["stops"][j]["do"][::-1] + [["keep", "Made-up Test Item", 1, "Made-up Monster"]]
        D = page(pub2, R("page-d.json"))
        ok(D["stops"][j]["do"] == A["stops"][j]["do"], "a published step with other actions does not change today's step")
        # the same step published on another map, or in another level stretch, does not either
        pub3 = json.loads(json.dumps(A)); pub3["stops"][j]["do"] = pub3["stops"][j]["do"][::-1]; pub3["stops"][j]["map"] = "Made-up Map"
        pub3["stops"][turned[1]]["do"] = pub3["stops"][turned[1]]["do"][::-1]; pub3["stops"][turned[1]]["band"] += 1
        E = page(pub3, R("page-e.json"))
        ok(E["stops"][j]["do"] == A["stops"][j]["do"] and E["stops"][turned[1]]["do"] == A["stops"][turned[1]]["do"],
           "a published step on another map or in another level stretch does not change today's step")
        # two published steps with the same actions on the same map: each order is used once, in route order
        same = {}
        for i, s in enumerate(A["stops"]):
            if s["k"] == "quest" and len(s["do"]) > 1: same.setdefault((s["band"], s["map"], json.dumps(sorted(map(json.dumps, s["do"])))), []).append(i)
        twins = [v for v in same.values() if len(v) > 1]
        if twins:
            a, b = twins[0][:2]; pub4 = json.loads(json.dumps(A)); pub4["stops"][b]["do"] = pub4["stops"][b]["do"][::-1]
            F = page(pub4, R("page-f.json"))
            ok(F["stops"][a]["do"] == A["stops"][a]["do"] and F["stops"][b]["do"] == pub4["stops"][b]["do"],
               "two published steps with the same actions on one map: each keeps its own order")
        else:
            print("note  no two steps with the same actions on one map in this data; that case is not exercised")
    finally:
        shutil.rmtree(w, ignore_errors=True)
    return fails


FAULTS = [
    ("tools/questroute.py", "hunts kept in a set again",
     "need[qid] = dict.fromkeys(mob for _, mob in st)", "need[qid] = dict.fromkeys({mob for _, mob in st})"),
    ("tools/questroute.py", "hunts on a map taken in set order",
     "for mob in [x for x in need[qid] if x in here]: hunts[mob].append(qid); del need[qid][mob]; again = True",
     "for mob in list(set(need[qid]) & here): hunts[mob].append(qid); del need[qid][mob]; again = True"),
    ("tools/questroute_data.py", "published order not kept",
     '    if _st["k"] == "quest" and _seen.get(_sig(_st)): _st["do"] = _seen[_sig(_st)].pop(0)', "    pass"),
    ("tools/questroute_data.py", "map left out of the match",
     'def _sig(st): return (st["band"], st["map"], tuple(', 'def _sig(st): return (st["band"], tuple('),
    ("tools/questroute_data.py", "actions left out of the match",
     'def _sig(st): return (st["band"], st["map"], tuple(sorted(json.dumps(d, ensure_ascii=False) for d in st["do"])))',
     'def _sig(st): return (st["band"], st["map"])'),
    ("tools/questroute_data.py", "a published order used twice",
     '_st["do"] = _seen[_sig(_st)].pop(0)', '_st["do"] = _seen[_sig(_st)][0]'),
]


def faults(guide, world):
    bad = 0
    for f, name, a, b in FAULTS:
        d = tempfile.mkdtemp()
        try:
            for x in ("tools", "data", "assets"): shutil.copytree(os.path.join(ROOT, x), os.path.join(d, x))
            p = os.path.join(d, f); s = open(p).read(); assert s.count(a) == 1, name
            open(p, "w").write(s.replace(a, b))
            try: caught = check(d, guide, world)
            except Exception as e: print("CRASH  %s (%s)" % (name, type(e).__name__)); bad += 1; continue
            print(("CAUGHT " if caught else "MISSED ") + name + (" -> " + caught[0] if caught else "")); bad += not caught
        finally:
            shutil.rmtree(d, ignore_errors=True)
    print("%d of %d planted faults caught" % (len(FAULTS) - bad, len(FAULTS)))
    return bad


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["faults"]:
        g, w = (a[1], a[2]) if len(a) > 2 else ("/tmp/itemguide.json", "/tmp/world.json")
        sys.exit(1 if faults(os.path.abspath(g), os.path.abspath(w)) else 0)
    g, w = (a[0], a[1]) if len(a) >= 2 else ("/tmp/itemguide.json", "/tmp/world.json")
    f = check(ROOT, os.path.abspath(g), os.path.abspath(w))
    print("%d checks failed" % len(f) if f else "all checks pass")
    sys.exit(1 if f else 0)
