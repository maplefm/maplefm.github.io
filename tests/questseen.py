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
if bad: print("\n".join(bad)); sys.exit(1)
print("ok")
