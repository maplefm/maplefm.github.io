"""The character each build guide describes, at every level: its stats, skill points and weapon, read from the published
guide (builds/<slug>.json) and nothing else, so the training guide and the build guide rank maps for the same character.

    python3 tools/buildchars.py OUT.json [slug ...]          default: every build guide, from level 10 to its last level

OUT.json: {"<slug>": [{lv, job, type, str, dex, int, luk, w, gear: {<class>: {name, watk, matk, spd, ammo, ammoAtk}},
           skills: {id: points}}, ...]}  (the shape builds/tools/engrun.cjs and assets/classic-dmg.js read)

How each part is read from the guide:
  stats   the creation stats, then 5 AP a level by the guide's rules ("all DEX (to 25)" at the levels named, "the rest"
          into the main stat). Checked against every row of the guide's own stat table: a guide whose rules don't give
          its table is an error, not a guess.
  skills  the guide's skill order, filled with the game's skill points: 1 at the job advance and 3 a level (1st job
          10 to 30, 2nd job from 30), each step taking what it needs before the next gets any.
  weapon  the last weapon of the guide's gear list at or below the level; attack from builds/data/weapons.json (a wand
          or staff's magic attack). Throwing stars and arrows as the guides assume (Subi, Wolbi from 20; arrows +0).
"""
import json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
MAIN = ["fighter-sword", "fighter-axe", "page-sword", "page-blunt", "spearman-spear", "spearman-polearm", "fire-poison",
        "ice-lightning", "cleric", "hunter", "crossbowman", "assassin", "pure-bandit", "str-bandit", "sindit"]
K = ["STR", "DEX", "INT", "LUK"]


def levels_of(s):
    s = s.strip()
    if s == "the rest": return None
    m = re.fullmatch(r"(\d+)(?: to (\d+))?", s)
    if not m: raise ValueError("stat rule levels not understood: %r" % s)
    a = int(m.group(1)); return a, int(m.group(2) or a)


def stats(g, hi=70):
    """{level: [STR, DEX, INT, LUK]} from the guide's creation stats and AP rules"""
    cr = g["creation"]["stats"]; main = g["creation"]["main"]
    rules, rest = [], main
    for r in g["stat_plan"]["rule"]:
        ap = r["ap"].strip()
        m = re.fullmatch(r"all (STR|DEX|INT|LUK)(?: \(to (\d+)\))?", ap) or re.fullmatch(r"(STR|DEX|INT|LUK) to (\d+), rest (STR|DEX|INT|LUK)", ap)
        if not m: raise ValueError("stat rule not understood: %r" % ap)
        rng = levels_of(r["levels"])
        if rng is None: rest = m.group(1); continue                 # "the rest": where AP goes outside the named levels
        rules.append((rng, m.group(1), int(m.group(2)) if m.group(2) else None, m.group(3) if m.lastindex == 3 else None))
    st = {1: [cr[k] for k in K]}
    for L in range(2, hi + 1):
        s = list(st[L - 1]); left = 5; to_ = rest
        for rng, stat, to, then in rules:
            if not rng[0] <= L <= rng[1] or not left: continue
            i = K.index(stat)
            if to is None: s[i] += left; left = 0; continue         # "all LUK" at these levels
            a = max(0, min(left, to - s[i])); s[i] += a; left -= a
            if then: to_ = then
        s[K.index(to_)] += left; st[L] = s
    for row in g["stat_plan"].get("table") or []:
        L = row["level"]
        if L <= hi and st[L] != [row[k] for k in K]:
            raise ValueError("%s: the rules give %s at level %d, the guide's table %s" % (g.get("slug"), st[L], L, [row[k] for k in K]))
    return st


def skills(g, L):
    out = {}
    for book, start in (("1st job", 10), ("2nd job", 30)):
        if L < start: continue
        pts = 1 + 3 * ((min(L, 30) if book == "1st job" else L) - start)
        for s in [x for x in g["skill_order"] if x["book"] == book]:
            need = s["to"] - out.get(s["id"], 0)
            if need <= 0: continue
            n = min(need, pts); out[s["id"]] = out.get(s["id"], 0) + n; pts -= n
            if pts <= 0: break
    return {str(k): v for k, v in out.items() if v}


def shots(kind, L):
    """(what a claw or bow is counted with at a level, its attack)"""
    if kind == "Claw": return ("Wolbi Throwing Stars", 17) if L >= 20 else ("Subi Throwing Stars", 15)
    return {"Bow": ("Arrows for Bows", 0), "Crossbow": ("Arrows for Crossbows", 0)}.get(kind, (None, 0))


def chars(slug, lo=10, hi=70, wpn=None):
    g = json.load(open(os.path.join(ROOT, "builds", slug + ".json"), encoding="utf-8")); g.setdefault("slug", slug)
    wpn = wpn or json.load(open(os.path.join(ROOT, "builds", "data", "weapons.json"), encoding="utf-8"))
    path = g["header"]["job_path"]                       # "Magician (10) → Cleric (30)"
    jobs = re.findall(r"([A-Za-z][A-Za-z /]+?) \((\d+)\)", path)
    st = stats(g, hi)
    weapons = sorted((x["level"], x["item"]) for x in g["gear"] if x["item"] in wpn)      # the weapons (not shields or armor)
    out = []
    for L in range(lo, hi + 1):
        job = [j for j, lv in jobs if int(lv) <= L][-1]
        n = [i for lv, i in weapons if lv <= L][-1]; w = wpn[n]; cls = w["kind"]
        ammo, aatk = shots(cls, L)
        out.append({"lv": L, "job": job, "type": "bandit" if cls == "Dagger" else "assassin" if cls == "Claw" else "pure",
                    "str": st[L][0], "dex": st[L][1], "int": st[L][2], "luk": st[L][3], "w": cls,
                    "gear": {cls: {"name": n, "watk": w["watk"], "matk": w.get("incMAD") or 0, "spd": w["spd"], "ammo": ammo, "ammoAtk": aatk}},
                    "skills": skills(g, L)})
    return out


def guides():
    return sorted(f[:-5] for f in os.listdir(os.path.join(ROOT, "builds")) if f.endswith(".json") and "train_ranges" in json.load(open(os.path.join(ROOT, "builds", f), encoding="utf-8")))


def last_level(slug):
    g = json.load(open(os.path.join(ROOT, "builds", slug + ".json"), encoding="utf-8"))
    return max(int(t["levels"].split(" to ")[1]) for t in g["train_ranges"])


def main(argv):
    out, slugs = argv[0], argv[1:] or guides()
    json.dump({s: chars(s, 10, last_level(s)) for s in slugs}, open(out, "w"), separators=(",", ":"))


if __name__ == "__main__":
    main(sys.argv[1:])
