"""tools/questseen.py: confirmed fields replace the game-file value and leave 'unconfirmed'; other fields stay
unconfirmed; an id whose name doesn't match is never applied; a second run changes nothing; every entry in
tools/quests_seen.json names fields it actually gives."""
import json, os, sys
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "tools")); import questseen as Q
bad = []
g = {"quests": [{"id": 1002, "n": "Roger's Apple", "exp": 0, "get": [], "need": [], "unconfirmed": ["need", "exp", "get"]},
                {"id": 7, "n": "Other", "exp": 5, "unconfirmed": ["exp"]}]}
seen = {"1002": {"n": "Roger's Apple", "fields": ["exp", "get"], "exp": 2, "get": [["Apple", 3]], "seen": "2026-12-01"},
        "7": {"n": "Not Other", "fields": ["exp"], "exp": 99}}
if Q.apply(g, seen) != 1: bad.append("changed count")
a, o = g["quests"]
if a["exp"] != 2 or a["get"] != [["Apple", 3]] or a["unconfirmed"] != ["need"] or a["seen"]["fields"] != ["exp", "get"]: bad.append("applied %s" % a)
if o["exp"] != 5 or o["unconfirmed"] != ["exp"]: bad.append("a wrong name was applied")
if Q.apply(g, seen) != 0: bad.append("second run changed something")
for qid, s in Q.load().items():
    if not s.get("n") or not s.get("fields") or any(f not in s for f in s["fields"]) or not s.get("seen"): bad.append("entry %s incomplete" % qid)
# hidden game-system quests leave the guide; a different quest under the same id stays (Dec 2 2026)
g2 = {"quests": [{"id": 7707, "n": "Midnight Rest Quest"}, {"id": 7707, "n": "Something Real"}, {"id": 8, "n": "Keep"}]}
if Q.apply(g2, {}, {"7707": "Midnight Rest Quest"}) != 1 or [q["n"] for q in g2["quests"]] != ["Something Real", "Keep"]: bad.append("hidden quest %s" % g2)
if Q.apply(g2, {}, {"7707": "Midnight Rest Quest"}) != 0: bad.append("hidden: second run changed something")
if Q.hidden().get("7707") != "Midnight Rest Quest": bad.append("7707 not listed as hidden")
# facts read on named public sites (Dec 3 2026): shown, still unconfirmed, marked reported; never over one seen in game
g3 = {"quests": [{"id": 20002, "n": "Test of Qualification", "exp": 0, "unconfirmed": ["exp"]}, {"id": 1002, "n": "Roger's Apple", "exp": 2, "seen": {"fields": ["exp"], "date": "x"}}, {"id": 9, "n": "Other", "exp": 1}]}
rep = {"20002": {"n": "Test of Qualification", "fields": ["exp"], "exp": 3150, "src": ["Site A", "Site B"]}, "1002": {"n": "Roger's Apple", "fields": ["exp"], "exp": 0, "src": ["Site A"]}, "9": {"n": "Wrong Name", "fields": ["exp"], "exp": 77, "src": ["Site A"]}}
n3 = Q.apply_reported(g3, rep); q3 = g3["quests"]
if n3 != 1 or q3[0]["exp"] != 3150 or q3[0]["unconfirmed"] != ["exp"] or q3[0]["reported"] != {"fields": ["exp"], "src": ["Site A", "Site B"]}: bad.append("reported not applied %s" % q3[0])
if q3[1]["exp"] != 2 or "reported" in q3[1]: bad.append("a site's value went over one seen in game %s" % q3[1])
if q3[2]["exp"] != 1: bad.append("reported: a wrong name was applied")
if Q.apply_reported(g3, rep) != 0: bad.append("reported: second run changed something")
for qid, s in Q.reported().items():
    if not s.get("n") or not s.get("fields") or any(f not in s for f in s["fields"]) or not s.get("src") or not s.get("read"): bad.append("reported entry %s incomplete" % qid)
    if any("meow" in x.lower() or "niadb" in x.lower() for x in s.get("src") or []): bad.append("reported entry %s names an off-limits source" % qid)
# drops listed by named public sites: added once, with the monster's map and id from its other drops
g4 = {"ids": {"Ilbi Throwing Stars": 2070006, "Blue Potion": 2000003}, "items": {"Ilbi Throwing Stars": {"d": [["Mushmom", 40, None, 0, "Someone Else's House", 0, 700000]]}, "Blue Potion": {"d": [["Zombie Mushmom", 55, None, 0, "The Grave of Mushmom", 0, 700002]]}}}
dr = {"Mushmom": {"lv": 40, "d": [["2070006", "Ilbi Throwing Stars"]]}, "Zombie Mushmom": {"lv": 55, "d": [["2070006", "Ilbi Throwing Stars"], ["999", "Not An Item"]]}}
if Q.apply_drops(g4, dr) != 1 or g4["items"]["Ilbi Throwing Stars"]["d"][1] != ["Zombie Mushmom", 55, None, 0, "The Grave of Mushmom", 0, 700002]: bad.append("sourced drop %s" % g4["items"]["Ilbi Throwing Stars"])
if Q.apply_drops(g4, dr) != 0: bad.append("sourced drops: second run added again")
for mob, m in Q.sourced_drops().items():
    if not m.get("d") or not m.get("src") or not m.get("read") or any("meow" in x.lower() or "niadb" in x.lower() for x in m["src"]): bad.append("sourced drop entry %s incomplete or off limits" % mob)
if bad: print("\n".join(bad)); sys.exit(1)
print("ok")

# start towns: two NPCs called Sam, the quest giver is the one on Maple Island
import questseen as _qs
g = {"quests": [{"id": 1006, "n": "Sam's Suggestion", "town": "Henesys"}, {"id": 7, "n": "Other", "town": "Henesys"}]}
assert _qs.apply_towns(g, {"1006": {"n": "Sam's Suggestion", "town": "Snail Hunting Ground I"}, "7": {"n": "Wrong name", "town": "X"}}) == 1
assert g["quests"][0]["town"] == "Snail Hunting Ground I" and g["quests"][1]["town"] == "Henesys"
assert _qs.apply_towns(g, {"1006": {"n": "Sam's Suggestion", "town": "Snail Hunting Ground I"}}) == 0
assert _qs.town_fixes().get("1006", {}).get("town") == "Snail Hunting Ground I"
print("start town fixes ok")
