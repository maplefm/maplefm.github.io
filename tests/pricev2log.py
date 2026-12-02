"""tools/pricev2log.py: logs busy non-equip items with both numbers, scores a point only once its next whole day is
over, against that day's middle sale, the same target for old and new."""
import json, os, subprocess, sys, tempfile
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "tools")); import pricev2log as P
DAY = 86400000; d = tempfile.mkdtemp(); S, L, O = (os.path.join(d, f) for f in ("s.json", "l.json", "r.json"))
t0 = 20000 * DAY + 3600000                                    # 1 am on some day
rows = [{"item": "A", "typ": 100, "salesN": 9, "v2": {"sf": 120}, "daily": [[(20001) * DAY, 120]]},
        {"item": "B", "typ": 50, "salesN": 2, "v2": {"sf": 50}},                       # thin: not logged
        {"item": "C", "typ": 9, "salesN": 9, "equip": True, "v2": {"sf": 9},           # an equip: scored per grade, apart
         "v2e": {"rolls": {"C|": {"n": 9, "sf": 200, "old": 100, "days": [[20001 * DAY, 200, 4]]},
                           "S|ATT|3": {"n": 2, "sf": 5, "old": 5, "days": []}}}},               # under 5 sales: not logged
        {"item": "D", "typ": 10, "salesN": 9, "v2": {"thin": True}}]                    # no Sells for: not logged
json.dump({"rows": rows}, open(S, "w"))
bad = []
P.main(S, L, O, now_ms=t0)
log = json.load(open(L))
if list(log["pts"][0][1]) != ["A"]: bad.append("logged %s" % list(log["pts"][0][1]))
if json.load(open(O))["all"]["points"] != 0: bad.append("scored before the next day was over")
P.main(S, L, O, now_ms=t0 + 2 * DAY)                           # the next day is over now
rep = json.load(open(O))
a = rep["all"]
if a["points"] != 1 or a["new"]["within10"] != 1.0 or a["old"]["within10"] != 0.0: bad.append("score %s" % a)
e = rep["equips"]
if e["points"] != 1 or e["new"]["within10"] != 1.0 or e["old"]["within10"] != 0.0: bad.append("equip score %s" % e)
if list(json.load(open(L))["epts"][0][1]) != ["C|C|"]: bad.append("equip grades logged %s" % json.load(open(L))["epts"])
P.main(S, L, O, now_ms=t0 + 12 * DAY)
if [t for t, _ in json.load(open(L))["pts"]] != [t0 + 12 * DAY]: bad.append("log not trimmed to 9 days")
if bad: print("\n".join(bad)); sys.exit(1)
print("ok")
