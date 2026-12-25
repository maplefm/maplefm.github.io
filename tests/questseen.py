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
# reward reports from players that passed the trust rules (Dec 5 2026): applied like a fact seen in game, never over
# the owner's file, never under a wrong name, items only when the guide knows every one; a second run changes nothing
g4 = {"items": {"Apple": {}, "Red Potion": {}}, "ids": {},
      "quests": [{"id": 1002, "n": "Roger's Apple", "exp": 2, "meso": 0, "get": [["Apple", 3]], "seen": {"fields": ["exp", "get"], "date": "2026-12-03", "by": "the owner, in game"}},
                 {"id": 50, "n": "Fifty", "exp": 0, "meso": 0, "fame": 0, "get": [], "unconfirmed": ["exp", "get"], "reported": {"fields": ["exp"], "src": ["Site A"]}},
                 {"id": 51, "n": "Fifty One", "exp": 1, "get": []}, {"id": 52, "n": "Fifty Two", "exp": 1, "get": []}]}
pr = {"1002": {"n": "Roger's Apple", "fields": ["exp", "meso"], "exp": 999, "meso": 40, "seen": "2026-12-05", "by": "a Club member, in game"},
      "50": {"n": "Fifty", "fields": ["exp", "get"], "exp": 120, "get": [["red potion", 5]], "seen": "2026-12-05", "by": "two players, in game"},
      "51": {"n": "Not Fifty One", "fields": ["exp"], "exp": 77, "seen": "2026-12-05"},
      "52": {"n": "Fifty Two", "fields": ["get"], "get": [["Made Up Sword", 1]], "seen": "2026-12-05"}}
n4 = Q.apply_players(g4, pr); a4, b4, c4, d4 = g4["quests"]
if n4 != 2: bad.append("player reports changed %s quests" % n4)
if a4["exp"] != 2 or a4["meso"] != 40 or a4["seen"]["fields"] != ["exp", "get", "meso"] or a4["seen"]["by"] != "the owner, in game" or a4["seen"]["date"] != "2026-12-03": bad.append("player report went over the owner's file %s" % a4)
if b4["exp"] != 120 or b4["get"] != [["Red Potion", 5]] or "unconfirmed" in b4 or "reported" in b4 or b4["seen"]["by"] != "two players, in game": bad.append("player report not applied %s" % b4)
if c4["exp"] != 1 or "seen" in c4: bad.append("player report applied under a wrong name")
if d4["get"] != [] or "seen" in d4: bad.append("an unknown item was taken from a player report")
if Q.apply_players(g4, pr) != 0: bad.append("player reports: second run changed something")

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

# a giver named for its town ("Community Board (Kerning City)") starts there, even when the name match found the
# Henesys board; a bracket that names no town ("Malady (Halloween)") changes nothing; a second run changes nothing
g = {"quests": [{"id": 1, "n": "A", "g": "Community Board (Henesys)", "town": "Henesys"},
                {"id": 2, "n": "B", "g": "Community Board (Kerning City)", "town": "Henesys"},
                {"id": 3, "n": "C", "g": "Alex", "town": "Kerning City"},
                {"id": 4, "n": "D", "g": "Malady (Halloween)", "town": "Henesys"}]}
assert _qs.apply_towns(g, {}) == 1, g
assert [q["town"] for q in g["quests"]] == ["Henesys", "Kerning City", "Kerning City", "Henesys"], g
assert _qs.apply_towns(g, {}) == 0
# a quest on the fix list keeps the fix list's town, even when its giver's bracket names another town
g = {"quests": [{"id": 5, "n": "E", "g": "Sam (Henesys)", "town": "Henesys"}, {"id": 6, "n": "F", "g": "Alex", "town": "Henesys"}]}
assert _qs.apply_towns(g, {"5": {"n": "E", "town": "Snail Hunting Ground I"}}) == 1 and g["quests"][0]["town"] == "Snail Hunting Ground I", g
print("bracket towns ok")

# an event that closed after the guide was built reads as ended; a running one and a plain quest don't change
import datetime as _dt
g = {"quests": [{"id": 500012, "n": "Pie", "from": "2026-11-18T16:00", "to": "2026-12-09T00:00"},
                {"id": 500030, "n": "New Year", "from": "2026-12-18T16:00", "to": "2027-01-06T23:59"},
                {"id": 1, "n": "Plain"}, {"id": 2, "n": "Old", "to": "2026-11-01T00:00", "ended": True}, {"id": 3, "n": "Odd", "to": "soon"}]}
assert _qs.apply_ended(g, _dt.datetime(2026, 12, 22, 20, 0)) == 1
assert g["quests"][0].get("ended") is True and not g["quests"][1].get("ended") and "ended" not in g["quests"][2] and "ended" not in g["quests"][4]
assert _qs.apply_ended(g, _dt.datetime(2026, 12, 22, 20, 0)) == 0
assert _qs.apply_ended(g, _dt.datetime(2027, 1, 7)) == 1 and g["quests"][1]["ended"] is True
print("ended events ok")
