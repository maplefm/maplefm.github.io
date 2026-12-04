"""The item card popup's slices (tools/cardslice.py): each item's slice holds only its own rows, in the board's own
format, with every row number and word pointing at the right value, and ends with its item's name (the Worker's check)."""
import json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import cardslice

# a small board: 5 rows (3 for Garnier, 2 for Work Gloves), a sparse column, and the board-wide sales list
snap = {"v": 3, "at": 1, "T": 1000, "n": 5,
        "cols": {"i": [1, 1, 2, 1, 2], "s": [1, 2, 3, 1, 4], "u": [4000, 3900, 1480, 4100, 1999], "x": {"g": [3], "v": [7]}, "who": [1, 1, 2, 1, 2]},
        "words": {"i": ["Garnier", "Work Gloves"], "s": ["Ann", "Bob", "Cy", "Di"], "who": ["Ann", "Di"]},
        "kinds": {"i": "w", "s": "w", "u": "v", "x": "v", "who": "w"},
        "D": {"list": [{"item": "Garnier", "buy": [{"@": 1}, {"@": 0}], "sales": [{"@": 3}]},
                       {"item": "Work Gloves", "buy": [{"@": 2}], "sales": [{"@": 4}]}],
              "sales": [{"@": 3}, {"@": 4}], "latest": 5, "who": [{"name": "Ann"}, {"name": "Di"}], "whoAll": [{"name": "Ann"}, {"name": "Zed"}]}}
blob, index = cardslice.build(snap)
fails = []
def check(c, m):
    if not c: fails.append(m)
for name, (o, n) in index.items():
    raw = blob[o:o + n].decode("utf-8")
    check(raw.endswith('"card":' + json.dumps(name) + "}"), name + ": ends with its name")
    s = json.loads(raw)
    rows = []
    def walk(v):
        if isinstance(v, dict):
            if list(v) == ["@"]: rows.append(v["@"]); return
            for x in v.values(): walk(x)
        elif isinstance(v, list):
            for x in v: walk(x)
    walk(s["D"])
    check(all(0 <= r < s["n"] for r in rows), name + ": row numbers in range")
    items = {s["words"]["i"][s["cols"]["i"][r] - 1] for r in rows}
    check(items == {name}, name + ": only its own rows, got %s" % items)
    check([x["item"] for x in s["D"]["list"]] == [name], name + ": its own entry only")
    check(all(w["name"] in s["words"].get("who", []) for w in s["D"]["who"] + s["D"]["whoAll"]), name + ": scanner lists trimmed to its scanners")
# Garnier's buy list keeps its order and values: rows 1 then 0 of the board (3900 from Bob, then 4000 from Ann)
o, n = index["Garnier"]; g = json.loads(blob[o:o + n])
buy = [(g["words"]["s"][g["cols"]["s"][x["@"]] - 1], g["cols"]["u"][x["@"]]) for x in g["D"]["list"][0]["buy"]]
check(buy == [("Bob", 3900), ("Ann", 4000)], "Garnier listings read back as on the board: %s" % buy)
check("x" not in g["cols"], "a column with nothing for the item is left out")
o, n = index["Work Gloves"]; w = json.loads(blob[o:o + n])
check(w["cols"].get("x") and [w["cols"]["x"][x["@"]] for x in w["D"]["list"][0]["buy"]] == [7], "a sparse column comes through on the right row")
check([x["name"] for x in w["D"]["who"]] == ["Di"], "Work Gloves scanners: Di only")
print("cardslice: %d checks failed" % len(fails) if fails else "cardslice: ok")
for f in fails: print("FAIL", f)
sys.exit(1 if fails else 0)
