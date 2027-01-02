#!/usr/bin/env python3
"""Every number a build guide says about a skill or a weapon, held against the game's own numbers.

    python3 tests/guide-facts.py            exit 1 and the sentences when a guide says something the game doesn't
    python3 tests/guide-facts.py --open     also lists the sentences with a number nothing here checks
    python3 tests/guide-facts.py --faults   plants wrong numbers and wants each of them found

Numbers: builds/data/skillfacts.json (builds/tools/skillfacts.py) and builds/data/weapons.json. CLAIMS: a pattern, then
one check for each group: skill, level, field. "$1" as a level means the number of that group is the level."""
import glob, json, os, re, sys
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); B = os.path.join(R, "builds")
F = json.load(open(os.path.join(B, "data", "skillfacts.json"), encoding="utf-8")); S = F["skills"]
W = json.load(open(os.path.join(B, "data", "weapons.json"), encoding="utf-8"))
NUM = r"([\d,]+)"
# the same skill under another job has other numbers, so a claim may name one skill for each job
FA3, FA1 = {"fighter-sword": 1101000, "fighter-axe": 1101001}, {"page-sword": 1201000, "page-blunt": 1201001, "crossbowman": 3201000}
FA = {**FA3, **FA1, "spearman-spear": 1301000, "spearman-polearm": 1301001, "hunter": 3101000}
BOOST = {"fighter-sword": 1101002, "fighter-axe": 1101003, "page-sword": 1201002, "page-blunt": 1201003, "spearman-spear": 1301002, "spearman-polearm": 1301003,
         "hunter": 3101001, "crossbowman": 3201001, "assassin": 4101000, "pure-bandit": 4201000, "str-bandit": 4201000, "sindit": 4201000}
MAST = {"fighter-sword": 1100000, "fighter-axe": 1100001, "page-sword": 1200000, "page-blunt": 1200001, "spearman-spear": 1300000, "spearman-polearm": 1300001,
        "hunter": 3100000, "crossbowman": 3200000, "assassin": 4100000, "pure-bandit": 4200000, "str-bandit": 4200000, "sindit": 4200000}
RUSH = {"fighter": 1101005, "page": 1201005, "spearman": 1301005}
MPE = {"fire-poison": 2100000, "ice-lightning": 2200000, "cleric": 2300000}
MED = {"fire-poison": 2101000, "ice-lightning": 2201000}
TELE = {"fire-poison": 2101001, "ice-lightning": 2201001, "cleric": 2301000}
HASTE = {"assassin": 4101001, "pure-bandit": 4201001, "str-bandit": 4201001, "sindit": 4201001}
neg = lambda v: -v
CLAIMS = [
    (r"Lucky Seven throws (\d+) stars for (\d+)% each at (\d+)", (4001003, 20, "bulletCount"), (4001003, 20, "damage"), ("max", 4001003)),
    (r"Keen Eyes (\d+) adds range to Lucky Seven, (\d+) at 15, and needs Nimble Body (\d+)\. Nimble Body 15 is \+(\d+) accuracy and \+(\d+) avoid",
     ("max", 4000001), (4000001, 15, "range"), ("need", 4000001, 4000000), (4000000, 15, "accX"), (4000000, 15, "evaX")),
    (r"Haste 20 before Drain: \+(\d+) speed and \+(\d+) jump for (\d+) seconds\. Drain is a (\d+)% hit on one mob",
     (4101001, 20, "indieSpeed"), (4101001, 20, "indieJump"), (4101001, 20, "time"), (4101002, 30, "damage")),
    (r"Drain is locked until Critical Recovery is (\d+)", ("need", 4101002, 4100002)),
    (r"Critical Shot 15 is (\d+)% critical rate and \+(\d+)% critical damage\. The Eye of Amazon (\d+) opens Focus, and Focus 20 is \+(\d+) accuracy and \+(\d+) avoid for (\d+) seconds",
     (3000000, 15, "crtX"), (3000000, 15, "crdX"), ("need", 3001000, 3000001), (3001000, 20, "indieAcc"), (3001000, 20, "indieEva"), (3001000, 20, "time")),
    (r"The Eye of Amazon, 6 in all: (\d+) range, (\d+) more than at 3", (3000001, 6, "range"), ("step", 3000001, 3, 6, "range")),
    (r"The Eye of Amazon, 6 in all, for \+(\d+) range", ("step", 3000001, 3, 6, "range")),
    (r"Holy Arrow 30 first: damage (\d+) on one mob against Energy Bolt's (\d+)", (2301004, 30, "mad"), (2001002, 20, "mad")),
    (r"Cold Beam 30 first: damage (\d+) on one mob against Energy Bolt's (\d+)", (2201003, 30, "mad"), (2001002, 20, "mad")),
    (r"Fire Arrow 30 first: damage (\d+) on one mob against Energy Bolt's (\d+), plus a burn every second for (\d+) seconds", (2101003, 30, "mad"), (2001002, 20, "mad"), (2101003, 30, "dotTime")),
    (r"Fire Arrow burns mobs for (\d+) seconds", (2101003, 30, "dotTime")),
    (r"Mastery (\d+) opens [\w -]*Booster", ("need", BOOST, MAST)),
    (r"Points 2 to 20 only (?:make it last|stretch it from) (\d+)(?: seconds instead of | to )(\d+)", (BOOST, (1, 20), "time"), (BOOST, (1, 20), "time")),
    (r"only stretch(?:es)? (?:it|the speed buff) from (\d+) to (\d+) seconds", (BOOST, 1, "time"), (BOOST, 20, "time")),
    (r"longer buff only \((\d+) to (\d+) s\)", (BOOST, 1, "time"), (BOOST, 20, "time")),
    (r"cut its HP and MP cost from (\d+) to (\d+)", (BOOST, 1, "mpCon"), (BOOST, 20, "hpCon")),
    (r"there's a (\d+)% chance it unlocks Final Attack for (\d+) seconds, and while it's lit you can use it on up to (\d+) mobs for (\d+)%\. Points 2 to (\d+) raise that to (\d+)%",
     (FA, 1, "prop"), (FA, 1, "time"), (FA, 1, "mobCount"), (FA, 1, "damage"), ("max", FA), (FA, 30, "damage")),
    (r"there's a (\d+)% chance it unlocks Final Attack for (\d+) seconds, and while it's lit you can use it on one mob for (\d+)%", (FA, 1, "prop"), (FA, 1, "time"), (FA, 1, "damage"), {"mobCount": (FA, 1, 1)}),
    (r"gives a (\d+)% chance, when you use an attack skill, to unlock Final Attack for (\d+) seconds", (FA, 1, "prop"), (FA, 1, "time")),
    (r"for \d+ seconds, (\d+)% on one mob, so it goes in early", (FA, 1, "damage")),
    (r"while it's lit you can use it on up to (\d+) mobs for (\d+)%, so it goes in early", (FA, 1, "mobCount"), (FA, 1, "damage")),
    (r"While it's lit you can use it on one mob for (\d+)%, and it heals you, up to (\d+)% of your max HP, at most once every (\d+) seconds\. 1 point already gets the full (\d+)% chance",
     (FA, 1, "damage"), ("text", 10), ("text", 30), (FA, 1, "prop")),
    (r"Points 2 to 30 raise it to (\d+)% and the heal from (\d+)% to (\d+)%", (FA, 30, "damage"), (FA, 1, "x"), (FA, 30, "x")),
    (r"Final Attack points 2 to 30 take it from (\d+)% to (\d+)%", (FA, 1, "damage"), (FA, 30, "damage")),
    (r"Final Attack 2 to 30 takes it from (\d+)% to (\d+)%", (FA, 1, "damage"), (FA, 30, "damage")),
    (r"Final Attack: [A-Z][\w ]+? hits for (\d+)% at 30", (FA, 30, "damage")), (r"Final Attack: \w+ hits (\d+) mobs", (FA, 30, "mobCount")),
    (r"Final Attack is (\d+)% from its first point", (FA, 1, "damage")),
    (r"Final Attack (\d+)% on (\d+) mobs, not (\d+)% on (\d+)", (1101000, 30, "damage"), (1101000, 30, "mobCount"), (1201000, 30, "damage"), (1201000, 30, "mobCount")),
    (r"^Final Attack (\d+)% on one mob|^(\d+)% Final Attack", (1201000, 30, "damage"), (1201000, 30, "damage")),
    (r"hits up to (\d+) mobs for (\d+)%\. Points 2 to (\d+) only raise that to (\d+)%", (RUSH, 1, "mobCount"), (RUSH, 1, "damage"), ("max", RUSH), (RUSH, 20, "damage")),
    (r"cut its MP from (\d+) to (\d+)\. Iron Will comes last: at 30 it's \+(\d+) weapon defense and a (\d+)% chance", (RUSH, 1, "mpCon"), (RUSH, 20, "mpCon"), (1301004, 30, "indiePdd"), (1301004, 30, "prop")),
    (r"at 20 your hits have a (\d+)% chance to make the mob bleed", (1100001, 20, "prop")),
    (r"the other 29 points of Rage add (\d+) attack", ("step", 1101004, 1, 30, "indiePad")),
    (r"Rage 1 goes in at 32: it's already \+(\d+) attack", (1101004, 1, "indiePad")), (r"Rage at 0 until later\. Its first point is \+(\d+) attack", (1101004, 1, "indiePad")),
    (r"already \+\d+ attack power for (\d+) seconds for 1 SP", (1101004, 1, "time")),
    (r"Rage is \+(\d+) attack", (1101004, 30, "indiePad")), (r"lowers weapon defense, by (\d+) at 30", (1101004, 30, "indiePdd", neg)),
    (r"Sword Mastery is \+(\d+) accuracy", (MAST, 20, "x")), (r"they're \+(\d+) accuracy|it's \+(\d+) accuracy too", (MAST, 20, "x"), (MAST, 20, "x")),
    (r"\+(\d+)% critical damage(?: at 20)?$|they're \+(\d+)% critical damage", (1200001, 20, "x"), (1200001, 20, "x")),
    (r"Polearm Mastery 20 also gives \+(\d+) speed", (1300001, 20, "x")), (r"Spear Mastery 20 gives a (\d+)% chance to ignore weapon defense", (1300000, 20, "prop")),
    (r"at 30 it lowers up to (\d+) mobs' weapon defense by (\d+) \((\d+) since the Dec 9 update, 4 before\) and slows them for (\d+) seconds",
     (1201004, 30, "mobCount"), (1201004, 30, "x", neg), (1201004, 30, "mobCount"), (1201004, 30, "time")),
    (r"-(\d+) weapon defense on up to (\d+) mobs", (1201004, 30, "x", neg), (1201004, 30, "mobCount")),
    (r"Power Strike 20 hits one mob for (\d+)% and Slash Blast 20 hits up to (\d+) for (\d+)%", (1001001, 20, "damage"), (1001002, 20, "mobCount"), (1001002, 20, "damage")),
    (r"Slash Blast hits (\d+) mobs", (1001002, 1, "mobCount")),
    (r"Precise Strikes 15 is \+(\d+) accuracy and \+(\d+)% critical rate", (1000002, 15, "accX"), (1000002, 15, "crtX")),
    (r"Max HP Increase 1, which needs it at (\d+) and is \+(\d+)% max HP", ("need", 1000001, 1000000), (1000001, 1, "mhpR")),
    (r"It needs Max HP Increase (\d+), so the 3 points come out of Precise Strikes: (\d+) less accuracy and (\d+)% less critical rate, for \+(\d+)% weapon defense you recast every (\d+) seconds",
     ("need", 1001000, 1000001), ("step", 1000002, 12, 15, "accX"), ("step", 1000002, 12, 15, "crtX"), (1001000, 1, "indiePddR"), (1001000, 1, "time")),
    (r"Energy Bolt 20 is damage (\d+) on one mob for (\d+) MP\. Magic Claw 20 is the same (\d+) split into two (\d+) hits for (\d+) MP and less range, (\d+) against (\d+)",
     (2001002, 20, "mad"), (2001002, 20, "mpCon"), ("text", 130), (2001003, 20, "mad"), (2001003, 20, "mpCon"), ("text", 300), ("text", 350)),
    (r"Both are (\d+) at 20, so that's 20 SP for nothing, and Claw costs (\d+) MP a cast against (\d+)", (2001002, 20, "mad"), (2001003, 20, "mpCon"), (2001002, 20, "mpCon")),
    (r"even 1 point sends (\d+)% of the damage", (2001000, 1, "x")), (r"Magic Guard to 11: (\d+)% of the damage", (2001000, 11, "x")),
    (r"it needs Magic Guard (\d+) and only adds defense, \+(\d+) at 1", ("need", 2001001, 2001000), (2001001, 1, "indiePdd")),
    (r"Improved MP Recovery 15 makes MP potions heal (\d+)% more, so every potion goes (\d+)% further\. Max MP Increase 15 is \+(\d+)% max MP", (2000000, 15, "y"), (2000000, 15, "y"), (2000001, 15, "mmpR")),
    (r"(?:At 20 it's|MP Eater 20 after that:) a (\d+)% chance to drain MP from a mob(?:,? once)? every (\d+) seconds", (MPE, 20, "prop"), ("text", 5)),
    (r"MP Eater (\d+) opens Meditation, and Meditation 1 is already \+(\d+) magic attack", ("need", MED, MPE), (MED, 1, "indieMad")),
    (r"Meditation 20 next, \+(\d+) magic attack for (\d+) seconds", (MED, 20, "indieMad"), (MED, 20, "time")),
    (r"Meditation(?: is|,) \+(\d+) magic attack", (MED, 20, "indieMad")),
    (r"Poison Breath 30, damage (\d+) on up to (\d+) mobs", (2101004, 30, "hit.mad"), (2101004, 30, "hit.mobCount")), (r"Poison Breath hits up to (\d+) mobs", (2101004, 30, "hit.mobCount")),
    (r"Thunder Bolt to 30, damage (\d+) on up to (\d+) mobs with a (\d+)% chance to stun", (2201004, 30, "mad"), (2201004, 30, "mobCount"), (2201004, 30, "prop")),
    (r"Thunder Bolt 1 at 32 gives you a hit for (\d+) mobs, damage (\d+)", (2201004, 1, "mobCount"), (2201004, 1, "mad")), (r"Thunder Bolt (?:hits up to|on) (\d+)", (2201004, 1, "mobCount")),
    (r"MP (\d+) down to (\d+) a cast", (TELE, 1, "mpCon"), (TELE, 20, "mpCon")), (r"drops their avoid by (\d+) at 20", (2101002, 20, "x")),
    (r"Heal 30 next: it hits up to (\d+) undead|Heal hurts undead mobs, up to (\d+)", (2301001, 30, "mobCount"), (2301001, 30, "mobCount")), (r"it hits up to (\d+) Wraiths", (2301001, 30, "mobCount")),
    (r"Invincible (\d+) opens Bless, and Bless 20 cuts the damage your whole party takes for (\d+) seconds\. The last 15 points take Invincible to (\d+), (\d+)% less", ("need", 2301003, 2301002), (2301003, 20, "time"), ("max", 2301002), (2301002, 20, "x")),
    (r"Arrow Blow 20 hits one mob for (\d+)% with one arrow\. Double Shot 20 is (\d+)% on up to (\d+)", (3001001, 20, "damage"), (3001002, 20, "damage"), (3001002, 20, "mobCount")),
    (r"It's (\d+)% per mob and uses (\d+) arrows a shot; Arrow Blow is (\d+)%", (3001002, 20, "damage"), (3001002, 20, "bulletConsume"), (3001001, 20, "damage")),
    (r"Double Shot 20 is (\d+)% per mob, Arrow Blow 20 is (\d+)%", (3001002, 20, "damage"), (3001001, 20, "damage")),
    (r"it always crits and hits up to (\d+) mobs", (3001003, 15, "mobCount")), (r"Soul Arrow needs Booster (\d+)", ("need", {"hunter": 3101003, "crossbowman": 3201003}, BOOST)),
    (r"Arrow Bomb 30 hits up to (\d+) mobs for (\d+)% with a (\d+)% chance to stun", (3101004, 30, "hit.mobCount"), (3101004, 30, "hit.damage"), (3101004, 30, "hit.prop")), (r"Arrow Bomb hits up to (\d+)", (3101004, 30, "hit.mobCount")),
    (r"Iron Arrow 1 at 33 already hits up to (\d+) mobs in a line for (\d+)%", (3201004, 1, "mobCount"), (3201004, 1, "damage")), (r"then Iron Arrow to (\d+) for (\d+)%", ("max", 3201004), (3201004, 30, "damage")),
    (r"Iron Arrow (?:hits up to|through) (\d+)", (3201004, 30, "mobCount")),
    (r"Claw Mastery 20: \+(\d+) attack and a (\d+)% chance", (4100000, 20, "x"), (4100000, 20, "prop")), (r"gives stars back (\d+)% of the time", (4100000, 20, "prop")),
    (r"Critical Throw 30 is (\d+)% critical rate for \+(\d+)% damage", (4100001, 30, "crtX"), (4100001, 30, "crdX")),
    (r"Double Stab 20 hits twice for (\d+)%", (4001002, 20, "damage")), (r"Disorder (\d+)(?:, and the rest of 1st job| opens Dark Sight)", ("need", 4001001, 4001000)),
    (r"Dark Sight: at 20 it costs (\d+) MP instead of (\d+)", (4001001, 20, "mpCon"), (4001001, 1, "mpCon")),
    (r"Steal needs Haste (\d+)\.|Put only (\d+) in Haste after Savage Blow", ("need", 4201002, 4201001), ("need", 4201002, 4201001)),
    (r"successful steal is \+(\d+) attack for (\d+) seconds,? and (?:it )?works (\d+)%", (4201002, 30, "indiePad"), (4201002, 30, "time"), (4201002, 30, "prop")),
    (r"\+(\d+) attack for (\d+) s on a successful steal, (\d+)% at 30", (4201002, 30, "indiePad"), (4201002, 30, "time"), (4201002, 30, "prop")),
    (r"At 21 (?:Savage Blow|it) hits (\d+) times for (\d+)%, (?:so )?(\d+)% a cast", (4201003, 21, "attackCount"), (4201003, 21, "damage"), ("cast", 4201003, 21)),
    (r"(\d+) (?:hits|times a cast) from (\d+) points", (4201003, 21, "attackCount"), ("first", 4201003, "attackCount")), (r"against (\d+)% for a maxed Lucky Seven", ("stars", 4001003, 20)),
    (r"Savage Blow 22 to 30 only takes it (?:from (\d+)% )?to (\d+)%", ("cast", 4201003, 21), ("cast", 4201003, 30)),
    (r"2 stars a throw()", ("same",)),
]


def pick(x, slug):
    if not isinstance(x, dict): return x
    k = [k for k in x if slug == k or slug.startswith(k + "-")]
    return x[max(k, key=len)] if k else None


def at(i, lv, f):
    t = S[str(i)]
    if f.startswith("hit."): t, f = {"lv": t["hit"]}, f[4:]
    v = t["lv"].get(f)
    return v[lv - 1] if isinstance(v, list) else v


def truth(c, slug):
    """the numbers this claim may say"""
    k = c[0]
    if k == "same": return {""}
    if k == "text": return {c[1]}
    if k == "max": return {S[str(pick(c[1], slug))]["max"]}
    if k == "need": return {S[str(pick(c[1], slug))]["need"].get(str(pick(c[2], slug)))}
    if k == "step": return {at(c[1], c[3], c[4]) - at(c[1], c[2], c[4])}
    if k == "cast": return {at(c[1], c[2], "attackCount") * at(c[1], c[2], "damage")}
    if k == "stars": return {at(c[1], c[2], "bulletCount") * at(c[1], c[2], "damage")}
    if k == "first": v = S[str(c[1])]["lv"][c[2]]; return {v.index(max(v)) + 1}
    i = pick(k, slug)
    if i is None: return None
    f = c[3] if len(c) > 3 else (lambda v: v)
    return {f(at(i, l, c[2])) for l in (c[1] if isinstance(c[1], tuple) else (c[1],))}


def texts(d, path=""):
    if isinstance(d, dict):
        for k, v in d.items(): yield from texts(v, path + "." + k)
    elif isinstance(d, list):
        for v in d: yield from texts(v, path)
    elif isinstance(d, str): yield path, d


NAMES = sorted(W, key=len, reverse=True); NAME = "|".join(map(re.escape, NAMES))


def weapon_claims(slug, d):
    """(sentence, said, game) for the weapon numbers of one guide"""
    out = []
    for g in d["gear"] + d.get("gear_optional", []):
        w = W[g["item"]]; want = ", ".join(f"{w['req' + s]} {s}" for s in ("STR", "DEX", "INT", "LUK") if w.get("req" + s))
        out.append((f"{g['item']}: needs {g['needs']}", g["needs"] or "", want or "level only"))
        if g.get("speed") is not None: out.append((f"{g['item']}: speed {g.get('speed')}", g.get("speed"), w["attackSpeed"]))
        if g["level"] < w["reqLevel"]: out.append((g["item"] + " too early", g["level"], w["reqLevel"]))
    for path, t in texts(d):
        for m in re.finditer(rf"\b({NAME}) at (\d+) needs (\d+) (STR|DEX|LUK)", t): out.append((t, (int(m[2]), int(m[3])), (W[m[1]]["reqLevel"], W[m[1]]["req" + m[4]])))
        if "only goes in when your gear needs it" in t:
            for m in re.finditer(rf"(\d+) for ({NAME}) at (\d+)", t): out.append((t, (int(m[3]), int(m[1])), (W[m[2]]["reqLevel"], W[m[2]].get("req" + t[:3]) or 0)))
        for m in re.finditer(rf"\b({NAME})(?:\.| needs| for)[^.]*?(?:\. It)?(?: needs)? (\d+) (STR|DEX|LUK)(?: at (\d+))?", t):
            if "needs" in m[0] and "needs it" not in t: out.append((t, int(m[2]), W[m[1]]["req" + m[3]]))
        for m in re.finditer(rf"\b({NAME})'s (\d+) (magic )?attack(?: instead of (\d+))?", t):
            f = lambda n: (W[n]["incMAD"] if m[3] else W[n]["watk"]); out.append((t, int(m[2]), f(m[1])))
        for m in re.finditer(rf"\b({NAME}) at (\d+) is (\d+) (magic )?attack, (\d+) more than ({NAME})", t):
            k = "incMAD" if m[4] else "watk"; out.append((t, (int(m[2]), int(m[3]), int(m[5])), (W[m[1]]["reqLevel"], W[m[1]][k], W[m[1]][k] - W[m[6]][k])))
        for m in re.finditer(rf"(?:on an? )?(\d+) attack ({NAME})", t): out.append((t, int(m[1]), W[m[2]]["watk"]))
    return out


def check(docs):
    bad, n, open_ = [], 0, []
    for slug, d in docs.items():
        for path, t in texts(d):
            left = t
            for pat, *cs in CLAIMS:
                for m in re.finditer(pat, t):
                    left = left.replace(m[0], " ")
                    for i, c in enumerate(cs, 1):
                        if isinstance(c, dict):
                            for f, (sk, lv, want) in c.items():
                                n += 1
                                if at(pick(sk, slug), lv, f) != want: bad.append((slug, t, want, at(pick(sk, slug), lv, f)))
                            continue
                        if m[i] is None: continue
                        ok = truth(c, slug); n += 1
                        if ok is None: bad.append((slug, t, m[i], "no such skill for this guide")); continue
                        if (int(m[i].replace(",", "")) if m[i] else "") not in ok: bad.append((slug, t, m[i], sorted(ok, key=str)))
            if re.search(r"\d", left) and not re.search(r"\.(map|item|needs|slug|id|levels|shown|source|description|title)$", path): open_.append((slug, path, t))
        for t, said, game in weapon_claims(slug, d):
            n += 1
            if said != game: bad.append((slug, t, said, game))
    return n, bad, open_


def load(): return {os.path.basename(f)[:-5]: json.load(open(f, encoding="utf-8")) for f in sorted(glob.glob(os.path.join(B, "*.json"))) if os.path.basename(f) != "discord.json"}


def faults(docs):
    """every number of every claim, one higher than it is: each has to be found. And a claim no guide makes is dead."""
    missed, tried = [], 0
    one = lambda slug, d: {(t, str(a)) for _, t, a, _b in check({slug: d})[1]}
    for pat, *cs in CLAIMS:
        hit = [(slug, t, m) for slug, d in docs.items() for _, t in texts(d) for m in re.finditer(pat, t)]
        if not hit: missed.append("no guide says: " + pat); continue
        for i in range(1, len(cs) + 1):
            h = next((h for h in hit if h[2].lastindex and i <= h[2].re.groups and h[2][i]), None)
            if not h: continue
            slug, t, m = h; wrong = t[:m.start(i)] + str(int(m[i].replace(",", "")) + 1) + t[m.end(i):]; tried += 1
            d = {"creation": docs[slug]["creation"], "gear": [], "why": [wrong]}
            if not one(slug, d): missed.append(f"{slug}: {wrong}")
    for slug, d in docs.items():   # weapons: a need, an attack and a sentence of each guide
        g = d["gear"][-1]; tried += 1
        bad = {**d, "gear": [{**g, "needs": re.sub(r"\d+", lambda m: str(int(m[0]) + 1), g["needs"], count=1)}], "why": [], "mistakes": [], "stat_plan": {}}
        if not one(slug, bad): missed.append(f"{slug}: needs of {g['item']}")
        t = next((x for x in d["why"] if "only goes in when your gear needs it" in x and re.search(rf"\d+ for ({NAME}) at", x)), None)
        if t:
            tried += 1; m = re.search(rf"(\d+) for ({NAME}) at", t)
            if not one(slug, {**bad, "gear": [], "why": [t[:m.start(1)] + str(int(m[1]) + 1) + t[m.end(1):]]}): missed.append(f"{slug}: the stat line")
    return tried, missed


if __name__ == "__main__":
    docs = load()
    if "--faults" in sys.argv:
        tried, missed = faults(docs)
        for m in missed: print("FAIL not found:", m)
        print(f"{tried} wrong numbers planted, {len(missed)} not found"); sys.exit(1 if missed else 0)
    n, bad, open_ = check(docs)
    if "--open" in sys.argv:
        seen = {}
        for s, p, t in open_: seen.setdefault((p, t), []).append(s)
        for (p, t), s in seen.items(): print("open", ",".join(s)[:40], p, "|", t)
    seen = {}
    for s, t, a, b in bad: seen.setdefault((t, str(a), str(b)), []).append(s)
    for (t, a, b), s in seen.items(): print("WRONG", ", ".join(s), "| says", a, "| game", b, "|", t)
    print(f"{len(docs)} guides, {n} numbers held against {F['source']}: {len(bad)} wrong"); sys.exit(1 if bad else 0)
