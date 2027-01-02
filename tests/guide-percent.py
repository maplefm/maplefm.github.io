#!/usr/bin/env python3
"""The damage percentages in the build guides, worked out again from the game's numbers and each guide's own stats.

    python3 tests/guide-percent.py            exit 1 and the sentence when one is more than a point off, or isn't there any more
    python3 tests/guide-percent.py --faults   makes every percentage wrong in turn and wants each of them found

A hit averages weapon attack times (0.9 + (main stat * (m + 1) / 2 * weapon + second stat) / 100), m being the share of the
best hit that mastery makes the lowest one. Swing times are the game's own frames, in steps of 30 ms."""
import glob, json, math, os, re, sys
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); B = os.path.join(R, "builds")
MS = json.load(open(os.path.join(R, "assets", "classic-skills.json"), encoding="utf-8")); MS = MS.get("skills", MS)["1100000"]["lv"]["ms"]
TYPE = {"2HS": 2.5, "1HS": 2.0, "2HA": .6 * 3 + .4 * 2, "1HA": .6 * 2.6 + .4 * 1.4, "SP": .6 * 1.5 + .4 * 3.5, "PA": .6 * 3.5 + .4 * 1.5}   # swings and stabs, 6 to 4
W = json.load(open(os.path.join(B, "data", "weapons.json"), encoding="utf-8"))


def stats(slug, L):
    s = open(os.path.join(B, slug, "index.html"), encoding="utf-8").read()
    d = json.loads(re.search(r"<script>const D=(\{.*?\});D\.icon", s, re.S).group(1).replace("<\\/", "</"))
    return next(r["t"] for r in d["stats"] if r["l"] == L)


def hit(t, att, kind, mastery):
    m = ((MS[mastery - 1] if mastery else 1) / 10 + .1) * .7
    return att * (.9 + (t[0] * (m + 1) / 2 * TYPE[kind] + t[1]) / 100)


def swing(speed, overhead):
    f = lambda fr: 30 * math.ceil(sum(int(x * (10 + speed) / 16) for x in fr) / 30)
    return .6 * f([300, 150, 350]) + .4 * f([300, 100, 350] if overhead else [350, 450])


def spell(t, magic): return (t[2] // 2 + magic) * (1 + t[2] / 125)
def pct(a, b): return (a / b - 1) * 100


def truths():
    """(guides, pattern with one group, the percentage)"""
    att = lambda n: W[n]["watk"]; mag = lambda n: W[n]["incMAD"]; out = []
    kinds = {"fighter-sword": "2HS", "fighter-sword-1h": "1HS", "fighter-axe": "2HA", "fighter-axe-1h": "1HA", "page-sword": "2HS", "page-sword-1h": "1HS", "page-blunt": "2HA", "page-blunt-1h": "1HA"}
    for g, k in kinds.items():
        t = stats(g, 40); out.append((g, r"raises? your average hit about (\d+)%", pct(hit(t, 60, k, 20), hit(t, 60, k, 5))))
        if g.startswith("fighter"):
            w = json.load(open(os.path.join(B, g + ".json"), encoding="utf-8")); own = re.search(r"add 30 attack, about \d+% on an? (\d+) attack", json.dumps(w))
            first = re.search(r"10 attack for [^.]*?about \+\d+% damage on an? (\d+) attack", json.dumps(w))
            if first: out.append((g, r"10 attack for [^.]*?about \+(\d+)% damage on an? \d+ attack", 1000 / int(first[1])))
            if own: a = int(own[1]); out.append((g, r"points of Rage add 30 attack, about (\d+)%", pct(hit(t, a + 40, k, 20), hit(t, a + 10, k, 20))))
        if g.endswith("-1h"): out.append((g, r"hits about (\d+)% softer", -pct(hit(t, 60, k, 20), hit(t, 60, kinds[g[:-3]], 20))))
    t = stats("spearman-polearm", 25)
    out.append(("spearman-polearm", r"about (\d+)% more damage a second than the 42", pct(hit(t, 50, "PA", 0) / swing(W["Janitor's Mop"]["attackSpeed"], True), hit(t, 42, "PA", 0) / swing(W["Studded Polearm"]["attackSpeed"], True))))
    v = []
    for L in (30, 40, 45, 50):
        gear = {g: max((x for x in json.load(open(os.path.join(B, g + ".json"), encoding="utf-8"))["gear"] if x["level"] <= L), key=lambda x: x["level"])["item"] for g in ("spearman-spear", "spearman-polearm")}
        a, b = gear["spearman-spear"], gear["spearman-polearm"]; m = 5 if L < 38 else 20
        v.append(-pct(hit(stats("spearman-spear", L), att(a), "SP", m) / swing(W[a]["attackSpeed"], True), hit(stats("spearman-polearm", L), att(b), "PA", m) / swing(W[b]["attackSpeed"], True)))
    for g in ("spearman-spear", "spearman-polearm"): out.append((g, r"[Ss]pears do about (\d+)% less damage a second", sum(v) / len(v)))
    for g, rage in (("fighter-sword", 40), ("page-sword", 0)):
        t = stats(g, 50); more = [t[0] - 5, t[1] + 5, *t[2:]]
        out.append((g, r"more than Blade of Harmony, about (\d+)% more damage", pct(hit(more, att("Lion's Fang") + rage, "2HS", 20), hit(t, att("Blade of Harmony") + rage, "2HS", 20))))
    for g in ("cleric", "fire-poison", "ice-lightning"):
        t = stats(g, 50); last = max((x for x in json.load(open(os.path.join(B, g + ".json"), encoding="utf-8"))["gear"] if x["level"] <= 50), key=lambda x: x["level"])["item"]
        out.append((g, r"Cromi[^.]*?about (\d+)%", pct(spell(t, mag("Cromi")), spell(t, mag(last)))))
        out.append((g + "-staff", r"from 50 a staff hits about (\d+)% harder", pct(spell(stats(g + "-staff", 50), mag("Arc Staff")), spell(t, mag(last)))))
    return out


def check(texts, T, loud=False):
    bad = []
    for g, pat, want in T:
        m = re.search(pat, texts[g])
        if loud: print(f"{g:22} {m and m[1]}  {want:.1f}  {pat[:50]}")
        if not m: bad.append(f"{g}: no sentence like \"{pat}\" any more, the game says {want:.1f}%")
        elif abs(int(m[1]) - want) > 1.5: bad.append(f"{g}: \"{m[0]}\", the game says {want:.1f}%")
    return bad


if __name__ == "__main__":
    texts = {os.path.basename(f)[:-5]: open(f, encoding="utf-8").read() for f in glob.glob(os.path.join(B, "*.json"))}; T = truths()
    bad = check(texts, T, "--list" in sys.argv)
    if "--faults" in sys.argv:
        for x in T:
            m = re.search(x[1], texts[x[0]]); wrong = {**texts, x[0]: texts[x[0]][:m.start(1)] + str(int(m[1]) + 4) + texts[x[0]][m.end(1):]}
            if len(check(wrong, [x])) != 1: bad.append("not found: " + str(x[:2]))
    print("\n".join(bad) or f"{len(T)} percentages right" + (", every planted one found" if "--faults" in sys.argv else "")); sys.exit(1 if bad else 0)
