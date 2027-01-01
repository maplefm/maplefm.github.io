"""Static item pages say the same price as the live card (Dec 1 2026: 76 pages headlined the busiest grade, so
Crescent Polearm read 390K against a 15K clean card). Every title with a price must match the summary's typical.
  python3 tests/static-price.py SUMMARY.json BUILT_DIR"""
import json, os, re, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
from itempages import slug, meso, card_top

j = json.load(open(sys.argv[1])); d = sys.argv[2]
# the helper itself: a clean equip leads with Clean at its typical, anything else with none
assert card_top({"equip": True, "basis": "clean", "typ": 15000, "lo": 9999, "hi": 16388, "lad": []})[:5] == ["Clean", "sold", 9999, 16388, 15000]
assert card_top({"equip": True, "basis": "clean", "typ": 15000, "lo": 20000, "hi": 30000})[2:5] == [15000, 15000, 15000]
assert card_top({"equip": True, "basis": "3d", "typ": 130000}) is None
assert card_top({"basis": "clean", "typ": 5}) is None
n = bad = 0; ex = []
for r in j.get("rows") or []:
    p = os.path.join(d, "item", slug(r["item"]), "index.html")
    if not r.get("typ") or not os.path.exists(p): continue
    t = re.search(r"<title>[^<]*price(?: in Windia)?: ([0-9.,]+[KMB]?)", open(p, encoding="utf-8").read())
    if not t: continue
    n += 1
    if t.group(1).rstrip(",") != meso(r["typ"]): bad += 1; ex.append((r["item"], t.group(1), meso(r["typ"])))
# one name of gear sells for very different amounts by its stats: its page holds no list of prices by stat (Jan 1 2027)
by = [x for x in sorted(os.listdir(os.path.join(d, "item"))) if os.path.isfile(os.path.join(d, "item", x, "index.html"))
      and re.search(r'(?i)prices? by grade|data-tab="Grades"|has sold around|<th>Grade</th>|times clean, from', open(os.path.join(d, "item", x, "index.html"), encoding="utf-8").read())]
print(len(by), "item pages with prices by stat:", by[:5])
print(n, "static titles with a price,", bad, "differ from the live typical:", ex[:5])
sys.exit(1 if bad or by or n < 300 else 0)
