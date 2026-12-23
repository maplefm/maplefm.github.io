"""One calculation for the build guides and the training guide (tools/buildchars.py, tools/buildrank.cjs,
tools/buildbands.py).

    python3 tests/buildrank.py            the checks
    python3 tests/buildrank.py faults     each planted fault must make a check fail (a crash doesn't count)

1. Every build guide's character, read from the published guide: its stat rules give its own stat table, skill points
   never exceed what the game gives at the level or what the guide's order asks, only skills the guide names, and the
   weapon is one the guide hands out by that level and the stats can wear.
2. The ranking on a small piece of the game's map data (tests/fixtures/buildrank-world.json): at most three maps, best
   first, none under 15 spawn points, each passing the bar, "too close to call" when the second is within 10%, and the
   EXP estimate always labelled.
3. Each guide range holds the best map of every level in it (unless more than three maps are best somewhere in it,
   which the range then says)."""
import json, os, re, shutil, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORLD = os.path.join(ROOT, "tests", "fixtures", "buildrank-world.json")


def checks(root):
    res = []
    def ok(c, what, note=""): res.append((bool(c), what, note))
    sys.path.insert(0, os.path.join(root, "tools"))
    for m in ("buildchars", "buildbands"): sys.modules.pop(m, None)
    import buildchars as BC, buildbands as BB
    sys.path.pop(0)
    wpn = json.load(open(os.path.join(ROOT, "builds", "data", "weapons.json"), encoding="utf-8"))
    bad = {"stats": [], "sp": [], "order": [], "named": [], "weapon": [], "wear": []}
    chars = {}
    for slug in BC.guides():
        g = json.load(open(os.path.join(ROOT, "builds", slug + ".json"), encoding="utf-8"))
        try: cs = BC.chars(slug, 10, BC.last_level(slug))
        except ValueError as e: bad["stats"].append(str(e)); continue
        chars[slug] = cs
        named = {str(x["id"]) for x in g["skill_order"]}
        cap = {}
        for x in g["skill_order"]: cap[str(x["id"])] = max(cap.get(str(x["id"]), 0), x["to"])
        given = sorted((x["level"], x["item"]) for x in g["gear"] if x["item"] in wpn)
        for c in cs:
            L = c["lv"]
            first = sum(v for k, v in c["skills"].items() if int(k) // 10000 % 100 == 0)
            second = sum(v for k, v in c["skills"].items() if int(k) // 10000 % 100 != 0)
            if first > 1 + 3 * (min(L, 30) - 10) or (second and second > 1 + 3 * (L - 30)): bad["sp"].append((slug, L))
            if any(v > cap.get(k, 0) for k, v in c["skills"].items()): bad["order"].append((slug, L))
            if set(c["skills"]) - named: bad["named"].append((slug, L, sorted(set(c["skills"]) - named)))
            n = list(c["gear"].values())[0]["name"]
            if n not in [i for lv, i in given if lv <= L]: bad["weapon"].append((slug, L, n))
            w = wpn[n]
            if any(c[k.lower()] < (w.get("req" + k) or 0) for k in ("STR", "DEX", "INT", "LUK")) or L < (w.get("reqLevel") or 0): bad["wear"].append((slug, L, n))
    ok(len(chars) >= 26 and not bad["stats"], "every guide's stat rules give its own stat table", bad["stats"][:2])
    ok(not bad["sp"], "skill points never exceed what the game gives at the level", bad["sp"][:3])
    ok(not bad["order"], "no skill gets more points than the guide's order asks", bad["order"][:3])
    ok(not bad["named"], "only skills the guide names get points (no Magic Claw for a guide that skips it)", bad["named"][:3])
    ok(not bad["weapon"], "the weapon is the guide's own for that level", bad["weapon"][:3])
    ok(not bad["wear"], "the stats can wear that weapon", bad["wear"][:3])
    # a guide that skips Magic Claw: none of its levels has it
    ok("2001001" not in json.dumps([c["skills"] for c in chars.get("cleric", [])]), "the Cleric guide's character never has Magic Claw")
    # 2. the ranking
    d = tempfile.mkdtemp()
    try:
        ch, rk = os.path.join(d, "c.json"), os.path.join(d, "r.json")
        sub = {s: chars[s] for s in ("cleric", "assassin", "fighter-sword", "hunter", "fire-poison") if s in chars}
        json.dump(sub, open(ch, "w"))
        p = subprocess.run(["node", os.path.join(root, "tools", "buildrank.cjs"), ch, WORLD, os.path.join(ROOT, "assets", "classic-skills.json"), rk], capture_output=True, text=True)
        ok(p.returncode == 0, "the ranking runs", p.stderr[-300:])
        R = json.load(open(rk))["builds"] if p.returncode == 0 else {}
        W = json.load(open(WORLD))
        rows = [(s, L, e) for s in R for L, e in R[s].items()]
        ok(rows and all(len(e["maps"]) <= 3 for _, _, e in rows), "at most three maps a level")
        ok(all(all(a["exp_h"] >= b["exp_h"] for a, b in zip(e["maps"], e["maps"][1:])) for _, _, e in rows), "best first")
        ok(all(m["spawns"] >= 15 and sum(c for _, c in W["maps"][m["map"]]["mobs"]) >= 15 for _, _, e in rows for m in e["maps"]), "no map under 15 spawn points")
        ok(all(m["hit"] is not None and m["hit"] >= 0.8 for _, _, e in rows for m in e["maps"]), "every listed map: the main monster is hit at least 80% of the time")
        ok(all(e["close"] == (len(e["maps"]) > 1 and e["maps"][1]["exp_h"] >= 0.9 * e["maps"][0]["exp_h"]) for _, _, e in rows), "too close to call exactly when the second map is within 10%")
        ok(all(any("estimate" in f for f in e["flags"]) for _, _, e in rows), "every level says EXP an hour is an estimate")
        ok(any(e["maps"] for _, _, e in rows) and all(e["skill"] and e["skill"]["id"] and e["skill"]["level"] for _, _, e in rows if e["maps"]), "the attack used is named with its skill level")
        ok(all(e["stats"] == {"STR": c["str"], "DEX": c["dex"], "INT": c["int"], "LUK": c["luk"]} for s in R for c in sub[s] for e in [R[s][str(c["lv"])]]), "the stats used are the guide's")
        # a map more than 15 levels below that gives more EXP is listed apart and flagged, never dropped silently: with the same
        # weapon, the best EXP an hour falls from one level to the next only when the level lists such a map
        lvmap = lambda m: sum(W["mobs"][x]["lv"] * c for x, c in W["maps"][m]["mobs"]) / sum(c for _, c in W["maps"][m]["mobs"])
        ok(all(x["exp_h"] > (e["maps"][0]["exp_h"] if e["maps"] else 0) and lvmap(x["map"]) < int(L) - 15 for _, L, e in rows for x in e.get("left_out_low", [])),
           "a map listed apart is more than 15 levels below and gives more EXP an hour than the best ranked one")
        ok(all(bool(e.get("left_out_low")) == any("more than 15 levels below" in f for f in e["flags"]) for _, _, e in rows), "a level with a map listed apart says so")
        falls = [(s, L) for s in R for L in R[s] if str(int(L) + 1) in R[s] and R[s][L]["maps"] and R[s][str(int(L) + 1)]["maps"]
                 and R[s][L]["weapon"] == R[s][str(int(L) + 1)]["weapon"] and R[s][str(int(L) + 1)]["maps"][0]["exp_h"] < R[s][L]["maps"][0]["exp_h"]
                 and not R[s][str(int(L) + 1)].get("left_out_low")]
        ok(not falls, "with the same weapon, the best EXP an hour never falls a level later without a map listed apart", falls[:4])
        ok(any(e.get("left_out_low") for _, _, e in rows), "the test data has a level where a lower map is listed apart")
        # party buffs in the guide count, from the game data's own numbers; Final Attack is said not to be counted
        SKD = json.load(open(os.path.join(ROOT, "assets", "classic-skills.json")))["skills"]
        sv = lambda i, f, lv: (lambda v: v[min(lv, len(v)) - 1] if isinstance(v, list) else v)(SKD[i]["lv"][f])
        cs = {(s, c["lv"]): c for s in sub for c in sub[s]}
        want = lambda s, L: [x for x in ([{"skill": "Rage", "level": cs[(s, L)]["skills"]["1101004"], "attack_power": sv("1101004", "pad", cs[(s, L)]["skills"]["1101004"])}] if cs[(s, L)]["skills"].get("1101004") else [])
                            + [{"skill": "Meditation", "level": cs[(s, L)]["skills"][i], "magic_attack": sv(i, "mad", cs[(s, L)]["skills"][i])} for i in ("2101000", "2201000") if cs[(s, L)]["skills"].get(i)]]
        ok(all(e.get("buffs") == want(s, int(L)) for s, L, e in rows), "Rage and Meditation are counted at the guide's own points, with the game data's numbers")
        ok(any(e.get("buffs") for _, _, e in rows), "the test builds include a level with a buff counted")
        # where Rage goes: beside the stats as attack power (the site's formula, like Claw Mastery), never added to the weapon's
        # attack. The ranking's best map must be what the engine gives with Rage as attack power, and not the other reading
        rl = [c for c in sub.get("fighter-sword", []) if c["skills"].get("1101004", 0) >= 30][:1]
        if rl:
            c = dict(rl[0], gearAcc=0); w = list(c["gear"].keys())[0]
            js = ("const CD=require(%r),fs=require('fs');const E=CD.Engine(JSON.parse(fs.readFileSync(%r,'utf8')));"
                  "try{E.calFromRuns(JSON.parse(fs.readFileSync(%r,'utf8')).runs)}catch(e){};const W=JSON.parse(fs.readFileSync(%r,'utf8'));const b=%s;"
                  "const top=(x)=>{const f=E.rankMaps(x,W).fit.filter((h)=>(h.all||0)>=15);return f.length?Math.round(f[0].eph):0};"
                  "const g=Object.assign({},b.gear[%r]);g.watk+=40;"
                  "console.log(JSON.stringify({ap:top(Object.assign({},b,{apBuff:40})),wa:top(Object.assign({},b,{gear:{[%r]:g}}))}));") % (
                  os.path.join(ROOT, "assets", "classic-dmg.js"), os.path.join(ROOT, "assets", "classic-skills.json"), os.path.join(ROOT, "data", "trainruns.json"), WORLD, json.dumps(c), w, w)
            q = subprocess.run(["node", "-e", js], capture_output=True, text=True)
            v = json.loads(q.stdout) if q.returncode == 0 else {"ap": -1, "wa": -2}
            e = R["fighter-sword"][str(c["lv"])]; got = e["maps"][0]["exp_h"] if e["maps"] else 0
            ok(got == v["ap"] and v["ap"] < v["wa"], "Rage 30 goes in as +40 attack power beside the stats, not into the weapon's attack (best map %d an hour; as weapon attack %d)" % (v["ap"], v["wa"]), (got, v, q.stderr[-200:]))
            ok(e["buffs"] and e["buffs"][0].get("attack_power") == 40 and "weapon_attack" not in e["buffs"][0], "the level lists Rage as attack power", e["buffs"])
        fa = ("1101000", "1101001", "1201000", "1201001", "1301000", "1301001", "3101000", "3201000")
        ok(all(any(cs[(s, int(L))]["skills"].get(i) for i in fa) == any(f.startswith("Final Attack") and "not counted" in f for f in e["flags"]) for s, L, e in rows),
           "every level with Final Attack points says it is not counted")
        ok(any(any("Final Attack" in f for f in e["flags"]) for _, _, e in rows), "the test builds include a level with Final Attack")
        # 3. the guide ranges, from that ranking (made-up ranges over the levels ranked)
        miss = 0; total = 0
        for s in R:
            for a in range(10, 66, 5):
                z = a + 4; maps, split = BB.band_maps(R[s], a, z); names = [m for m, _ in maps]
                for L in range(a, z + 1):
                    e = R[s].get(str(L))
                    if e and e["maps"] and not split: total += 1; miss += e["maps"][0]["map"] not in names
        ok(total and not miss, "each range holds every level's best map", (miss, total))
        # 4. a game file with no maps: it stops with an error and every guide stays as it was, the ones it could write included
        os.makedirs(os.path.join(d, "g", "tools")); os.makedirs(os.path.join(d, "g", "builds")); g2 = os.path.join(d, "g", "builds")
        shutil.copy(os.path.join(root, "tools", "buildbands.py"), os.path.join(d, "g", "tools"))
        for s in ("cleric", "hunter"): shutil.copy(os.path.join(ROOT, "builds", s + ".json"), g2)
        read = lambda: {f: open(os.path.join(g2, f), encoding="utf-8").read() for f in sorted(os.listdir(g2))}
        was = read(); r2 = os.path.join(d, "none.json"); one = {"map": "Made-up Field", "exp_h": 5000, "monster": "Made-up Snail"}
        def bands(hunter):
            json.dump({"builds": {"cleric": {str(L): {"maps": [one]} for L in range(1, 71)}, "hunter": {str(L): {"maps": hunter(L)} for L in range(1, 71)}}}, open(r2, "w"))
            return subprocess.run([sys.executable, os.path.join(d, "g", "tools", "buildbands.py"), r2, WORLD, "--write"], capture_output=True, text=True)
        q = bands(lambda L: []); ok(q.returncode == 1 and "no guide written" in q.stderr and read() == was, "a ranking without maps stops with an error and changes no guide", (q.returncode, q.stderr[-200:], [f for f in was if read()[f] != was[f]]))
        q = bands(lambda L: [one] if L < 40 else []); ok(q.returncode == 1 and read() == was, "so does one that lost its maps from some level on", (q.returncode, q.stderr[-200:]))
        q = bands(lambda L: [one]); ok(q.returncode == 0 and read() != was, "a full ranking is still written", (q.returncode, q.stderr[-200:]))
    finally:
        shutil.rmtree(d, ignore_errors=True)
    return res


FAULTS = [
    ("tools/buildbands.py", "guides emptied without an error", 'if t["maps"] and not row["maps"]: gone.append(', 'if 0: gone.append('),
    ("tools/buildrank.cjs", "Rage as weapon attack", "  for (const [k, g] of Object.entries(b.gear)) nb.gear[k] = Object.assign({}, g, { matk: g.matk != null ? g.matk + m : g.matk });",
     "  nb.apBuff = b.apBuff || 0; for (const [k, g] of Object.entries(b.gear)) nb.gear[k] = Object.assign({}, g, { watk: (g.watk || 0) + r, matk: g.matk != null ? g.matk + m : g.matk });"),
    ("tools/buildrank.cjs", "Rage not counted", 'const r = RAGE.map((id) => sv(id, "pad", b.skills[id]))', 'const r = RAGE.map((id) => 0 * sv(id, "pad", b.skills[id]))'),
    ("tools/buildrank.cjs", "Final Attack flag dropped", "    if (fa) flags.push(", "    if (fa && 0) flags.push("),
    ("tools/buildrank.cjs", "lower maps dropped silently", "    if (low.length) flags.push(", "    low.length = 0; if (low.length) flags.push("),
    ("tools/buildchars.py", "skill points not capped", "n = min(need, pts); out[s[\"id\"]] = out.get(s[\"id\"], 0) + n; pts -= n", "n = need; out[s[\"id\"]] = out.get(s[\"id\"], 0) + n; pts -= n"),
    ("tools/buildchars.py", "stat goal ignored", "a = max(0, min(left, to - s[i]))", "a = 0"),
    ("tools/buildchars.py", "weapon a level early", "n = [i for lv, i in weapons if lv <= L][-1]", "n = [i for lv, i in weapons if lv <= L + 5][-1]"),
    ("tools/buildrank.cjs", "small maps kept", "const MIN_SPAWNS = 15;", "const MIN_SPAWNS = 0;"),
    ("tools/buildrank.cjs", "close call at 20%", "const CLOSE = 0.10;", "const CLOSE = 0.20;"),
    ("tools/buildrank.cjs", "estimate label dropped", 'const flags = ["EXP an hour is an estimate from the model, not a measured rate"];', "const flags = [];"),
    ("tools/buildbands.py", "ranges by EXP only", "return [(m, info[m]) for m in (first + rest)[:3]], split", "return [(m, info[m]) for m in [x for x, _ in total.most_common()][:3]], split"),
]


def main():
    if sys.argv[1:] == ["faults"]:
        bad = 0
        for f, name, a, b in FAULTS:
            d = tempfile.mkdtemp()
            try:
                shutil.copytree(os.path.join(ROOT, "tools"), os.path.join(d, "tools"))
                os.makedirs(os.path.join(d, "assets")); shutil.copy(os.path.join(ROOT, "assets", "classic-dmg.js"), os.path.join(d, "assets"))
                os.makedirs(os.path.join(d, "data")); shutil.copy(os.path.join(ROOT, "data", "trainruns.json"), os.path.join(d, "data")) if os.path.exists(os.path.join(ROOT, "data", "trainruns.json")) else None
                os.symlink(os.path.join(ROOT, "builds"), os.path.join(d, "builds"))
                s = open(os.path.join(d, f)).read(); assert s.count(a) == 1, name
                open(os.path.join(d, f), "w").write(s.replace(a, b))
                try: r = checks(d); caught = [w for c, w, _ in r if not c]
                except Exception as e: print("CRASH  %s (%s)" % (name, type(e).__name__)); bad += 1; continue
                print(("CAUGHT " if caught else "MISSED ") + name + (" -> " + caught[0] if caught else "")); bad += not caught
            finally: shutil.rmtree(d, ignore_errors=True)
        print("%d of %d planted faults caught" % (len(FAULTS) - bad, len(FAULTS)))
        return 1 if bad else 0
    r = checks(ROOT)
    for c, w, n in r: print(("ok   " if c else "FAIL ") + w + ("" if c else " | " + str(n)[:300]))
    print("%d of %d checks pass" % (sum(c for c, _, _ in r), len(r)))
    return 0 if all(c for c, _, _ in r) else 1


if __name__ == "__main__":
    sys.exit(main())
