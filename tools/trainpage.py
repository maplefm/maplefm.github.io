"""What the Training page (/training/) needs, for assets/train.js: for every build guide the maps of each level, the weapon,
the skill points, and the road to its last level.

The maps come from one calculation, shared with the build guides ("Where to train" there, builds/tools/retrain.py): the
guide's own character at the exact level (tools/buildchars.py) ranked by the site's damage engine (tools/buildrank.cjs).
Everything else of a build is read from its guide page, so the two can't say different things.

    rank(world file)  -> {guide: {level: {...}}}, {} when it can't be worked out (the page then stays the plain list)
    files(...)        -> {guide: what /training/data/<guide>.json holds}, and what goes into the page itself
"""
import hashlib, json, os, re, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# the jobs a player can pick: guide, name, weapon, class
JOBS = [("fighter-sword", "Fighter", "sword", "warrior"), ("fighter-axe", "Fighter", "axe", "warrior"), ("page-sword", "Page", "sword", "warrior"),
        ("page-blunt", "Page", "blunt weapon", "warrior"), ("spearman-spear", "Spearman", "spear", "warrior"), ("spearman-polearm", "Spearman", "polearm", "warrior"),
        ("fire-poison", "Fire Poison", "", "magician"), ("ice-lightning", "Ice Lightning", "", "magician"), ("cleric", "Cleric", "", "magician"),
        ("hunter", "Hunter", "", "bowman"), ("crossbowman", "Crossbowman", "", "bowman"),
        ("assassin", "Assassin", "", "thief"), ("pure-bandit", "Bandit", "LUK", "thief"), ("str-bandit", "Bandit", "STR", "thief"), ("sindit", "Sindit", "", "thief")]
CLASS = ["warrior", "magician", "bowman", "thief"]          # each has a guide of its own for levels 1 to 30
OTHERS = [("-1h", "One-handed"), ("-staff", "Staff")]        # the same job with another weapon: a guide, not a choice here
LAST = 70
CLOSE = 0.10                                                 # maps within 10% EXP an hour: too close to call (buildrank.cjs)


def address(slug):
    """a build guide's own choice on the Training page, "" when it isn't one there"""
    return "cl=" + slug if slug in CLASS else "job=" + slug if any(slug == j[0] for j in JOBS) else ""


def rank(world_file, root=ROOT):
    try:
        with tempfile.TemporaryDirectory() as d:
            ch, rk = os.path.join(d, "chars.json"), os.path.join(d, "rank.json")
            subprocess.run([sys.executable, os.path.join(root, "tools", "buildchars.py"), ch], check=True, timeout=120)
            subprocess.run(["node", os.path.join(root, "tools", "buildrank.cjs"), ch, world_file, os.path.join(root, "assets", "classic-skills.json"), rk], check=True, timeout=300)
            return json.load(open(rk, encoding="utf-8")).get("builds") or {}
    except Exception as e:  # noqa: BLE001
        print("training maps by build guide unavailable:", e)
        return {}


def guide_page(slug, root=ROOT):
    s = open(os.path.join(root, "builds", slug, "index.html"), encoding="utf-8").read()
    return json.JSONDecoder().raw_decode(s[s.index("const D=") + 8:])[0]


def road(levels, last=LAST):
    """the maps from level 10 to the last, in as few moves as make sense: stay on a map while it is one of the level's best
    three and within 10% of the best (one level where it isn't, but is again at the next, is no reason to move), then go to
    that level's best. [first level, last level, map, least EXP, most EXP]"""
    out = []
    def near(L, name):
        maps = (levels.get(str(L)) or {}).get("maps") or []
        return next((m for m in maps if m["map"] == name and m["exp_h"] >= maps[0]["exp_h"] * (1 - CLOSE)), None)
    for L in range(10, last + 1):
        maps = (levels.get(str(L)) or {}).get("maps") or []
        if not maps: continue
        cur = out[-1] if out and out[-1][1] == L - 1 and L != 30 else None      # 30 starts a line of its own: the 2nd job
        here = near(L, cur[2]) if cur else None
        if here: cur[1] = L; cur[3] = min(cur[3], here["exp_h"]); cur[4] = max(cur[4], here["exp_h"])
        elif cur and L + 1 not in (30, last + 1) and near(L + 1, cur[2]): cur[1] = L
        else: out.append([L, L, maps[0]["map"], maps[0]["exp_h"], maps[0]["exp_h"]])
    return out


def marks(m, mobs):
    """what makes a map's number less sure, as letters, and who is in the way: s slow respawns, u monster numbers changed
    by an update, w walking time guessed, d a defense changed without numbers, k the attack's numbers not confirmed"""
    c, way = "", []
    for f in m["flags"]:
        q = re.match(r"(\d+) (.+) in the way \((\d+)% hit\)", f)
        if q: way.append([(mobs.get(q[2]) or {}).get("base") or q[2], int(q[1]), int(q[3])])
        elif "slower respawn" in f: c += "s"
        elif "monster numbers changed" in f: c += "u"
        elif "walking time estimated" in f: c += "w"
        elif "defense changed" in f: c += "d"
        elif "not confirmed" in f: c += "k"
        elif "respawn-limited" not in f: raise ValueError("a note on a map the Training page doesn't know: " + f)
    return c, way


def files(RANK, M, MOB, MSLUG, prices, mapinfo, root=ROOT):
    """prices(item) -> [Windia, Zenith] as in worldpages.craft_data; mapinfo(map name) -> what the page shows of a map"""
    sys.path.insert(0, os.path.join(ROOT, "tools")); import buildchars; sys.path.pop(0)
    out = {}
    have = {s for s in RANK if RANK[s]}
    # which classes a map is also good for at a level: a class's own guide to 29, any of its jobs from 30
    good = {}
    for s, _, _, c in JOBS + [(c, "", "", c) for c in CLASS]:
        for L, e in (RANK.get(s) or {}).items():
            if (s in CLASS) != (int(L) < 30): continue
            for m in e["maps"]: good.setdefault((int(L), m["map"]), set()).add(c)
    for slug, name, weapon, cls in JOBS + [(c, c.capitalize(), "", c) for c in CLASS]:
        if slug not in have: continue
        D = guide_page(slug, root); G = json.load(open(os.path.join(root, "builds", slug + ".json"), encoding="utf-8"))
        last = min(LAST, 29 if slug in CLASS else D["cap"]); R = RANK[slug]
        if slug not in CLASS and any(not (R.get(str(L)) or {}).get("maps") for L in range(10, last + 1)): print("Training page: no map at some level for", slug)
        names, levels, low, says = [], {}, {}, {}
        def at(n):
            if n not in names: names.append(n)
            return names.index(n)
        for L in range(10, last + 1):
            e = R.get(str(L)); rows = []
            for m in (e or {}).get("maps") or []:
                c, way = marks(m, MOB)
                also = "".join(x[0] for x in CLASS if x != cls and x in good.get((L, m["map"]), ()))
                rows.append([at(m["map"]), m["exp_h"], m["monster"], m["casts"], m["attack"], m["touch"], (MOB.get(m["touch_from"]) or {}).get("base") or m["touch_from"], also, c, way])
            levels[L] = rows
            # what the estimate counts as always on, and what it leaves out: said under the maps
            kept = [x["skill"] for x in (e or {}).get("buffs") or []]; fa = any(" not counted: how often it follows" in x for x in (e or {}).get("flags") or [])
            if kept or fa: says[L] = [kept, int(fa)]
            for x in ((e or {}).get("left_out_low") or [])[:1]: low[L] = [at(x["map"]), x["exp_h"], x["monster_level"]]      # much lower monsters: listed apart
        # the stars or arrows the estimate throws or shoots, from which level
        shot = []
        for c in buildchars.chars(slug, 10, last):
            g = next(iter(c["gear"].values()))
            if g["ammo"] and (not shot or shot[-1][1] != g["ammo"]): shot.append([c["lv"], g["ammo"], g["ammoAtk"]])
        rd = [[a, b, at(n), lo, hi] for a, b, n, lo, hi in road(R, last)]
        gear = []
        for g in D["gear"]:
            if g["level"] > last: continue
            npc = [w for w in g["ways"] if w["k"] == "npc"]; other = [w for w in g["ways"] if w["k"] not in ("npc", "fm")]
            gear.append([g["level"], g["item"], g["id"], g["slug"] if g["link"] else "", g["attack"], g["akind"], g["needs"],
                         [npc[0]["t"], npc[0]["s"], npc[0]["p"]] if npc else 0, prices(g["item"]), [[w["k"], w["t"], w.get("s", "")] for w in other[:2]]])
        out[slug] = {"n": name, "w": weapon, "c": cls, "last": last, "lv": levels, "low": low, "says": says, "shot": shot, "road": rd, "maps": [mapinfo(n) for n in names], "gear": gear,
                     "stats": [[x["t"], x["ap"]] for x in D["stats"][:last]], "sp": {x["l"]: [x["put"], x["gone"], x["note"]] for x in D["spLevels"] if x["l"] <= last},
                     "have": {int(L): v["have"] for L, v in D["sp"].items() if 10 <= int(L) <= last}, "max": D["max"], "sid": D["sid"], "gearNote": "" if slug in CLASS else D.get("gearNote") or "",
                     "bad": [re.sub(r"\*\*", "", x) for x in G.get("mistakes") or []][:4],
                     "other": [[slug + x, t] for x, t in OTHERS if os.path.exists(os.path.join(root, "builds", slug + x, "index.html"))]}
    return out


def write(out_dir, built):
    """the files, and [guide, name, weapon, class, version] of each for the page"""
    d = os.path.join(out_dir, "training", "data"); os.makedirs(d, exist_ok=True); idx = []
    for f in os.listdir(d):
        if f.endswith(".json") and f[:-5] not in built: os.remove(os.path.join(d, f))
    for slug, v in built.items():
        t = json.dumps(v, ensure_ascii=False, separators=(",", ":"))
        open(os.path.join(d, slug + ".json"), "w", encoding="utf-8").write(t)
        idx.append([slug, v["n"], v["w"], v["c"], hashlib.sha256(t.encode()).hexdigest()[:8]])
    return idx
