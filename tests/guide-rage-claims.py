#!/usr/bin/env python3
"""Build guides state Rage by what the game data gives (+10 to +40 attack power), never as a percentage of damage.

Where attack power from Rage enters the damage formula is not confirmed: added to the weapon's attack it would be about
+20% for the first point on a 50 attack weapon, added beside the stats about +4%. Until a source settles it, no guide
text (the guides, their pages and the generator that writes them) gives a percentage for Rage.

    python3 tests/guide-rage-claims.py           the guides in this checkout
    python3 tests/guide-rage-claims.py faults    a planted old sentence must be caught
"""
import glob, json, os, re, shutil, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SENT = re.compile(r"[^.;\"<>]*\bRage\b[^.;\"<>]*[.;]")


def check(root):
    fails = []
    def ok(c, what, x=""):
        print(("ok    " if c else "FAIL  ") + what + ("" if c else " | " + str(x)[:240]))
        if not c: fails.append(what)
    files = sorted(glob.glob(os.path.join(root, "builds", "*.json")) + glob.glob(os.path.join(root, "builds", "*", "index.html"))
                   + [os.path.join(root, "builds", "tools", "batch3.py")])
    bad = []
    for f in files:
        for s in SENT.findall(open(f, encoding="utf-8").read()):
            if "%" in s: bad.append((os.path.relpath(f, root), s.strip()))
    ok(not bad, "no guide sentence about Rage gives a percentage (%d files)" % len(files), bad[:3])
    ag = [os.path.relpath(f, root) for f in files if "Rage" in open(f, encoding="utf-8").read()]
    ok(len([f for f in ag if f.endswith(".json")]) >= 4, "the four fighter guides are read", ag)
    sk = json.load(open(os.path.join(root, "assets", "classic-skills.json")))["skills"]["1101004"]
    lo, hi = sk["lv"]["pad"][0], sk["lv"]["pad"][-1]
    txt = " ".join(open(os.path.join(root, "builds", s + ".json"), encoding="utf-8").read() for s in ("fighter-axe", "fighter-sword"))
    ok(lo == 10 and hi == 40 and "+%d attack power" % lo in txt and "+%d attack power" % hi in txt,
       "the guides' Rage numbers are the game data's (+%d at 1, +%d at 30), called attack power as the game does" % (lo, hi))
    return fails


def faults():
    d = tempfile.mkdtemp()
    try:
        for x in ("builds", "assets"): shutil.copytree(os.path.join(ROOT, x), os.path.join(d, x), ignore=shutil.ignore_patterns("*.png", "*.gif", "*.webp"))
        f = os.path.join(d, "builds", "fighter-axe.json"); s = open(f, encoding="utf-8").read()
        a = "it's already +10 attack power for 1 SP, for you and your party."
        assert s.count(a) == 1
        open(f, "w", encoding="utf-8").write(s.replace(a, "it's already +10 attack for 1 SP, about +20% damage on a 50 attack Blue Axe."))
        caught = check(d)
        print(("CAUGHT" if caught else "MISSED") + " the old percentage for Rage put back")
        return 0 if caught else 1
    finally:
        shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    if sys.argv[1:] == ["faults"]: sys.exit(faults())
    f = check(ROOT); print("%d checks failed" % len(f) if f else "all checks pass"); sys.exit(1 if f else 0)
