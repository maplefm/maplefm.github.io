#!/usr/bin/env python3
"""Every built equipment page shows the item's own stats, level and slots as the game item list has them (site audit
SA-75, Dec 22 2026: 89 pages left out their crit rate or crit damage, e.g. Work Gloves' +1 Crit rate).
Adapted from the audit's master-review-dec-22/audit/scripts/itempage-stats.py.
Run: python3 tests/itempage-stats.py <built pages, e.g. /tmp/ip> [checkout with data/itemdb.json, default .]   (exit 1 on any difference)"""
import re, html, json, sys, glob, collections, os
B = sys.argv[1] if len(sys.argv) > 1 else "/tmp/ip"; R = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
db = collections.defaultdict(list); [db[x[0]].append(x) for x in json.load(open(os.path.join(R, "data/itemdb.json"), encoding="utf-8"))["items"]]
# defense is said only where it matters: magic defense never, weapon defense on shields and on what has no other stat
KINDS = json.load(open(os.path.join(R, "data/itemdb.json"), encoding="utf-8")).get("kinds") or []
def said(x):
    d = x[7]; shield = str(KINDS[x[5]] if x[5] < len(KINDS) else "").endswith(":Shield")
    other = any(v for k, v in d.items() if k in W.values() and k not in ("WDEF", "MDEF", "SLOTS"))
    return {k: v for k, v in d.items() if k != "MDEF" and (k != "WDEF" or shield or not other)}
W = {"weapon attack": "ATT", "attack": "ATT", "magic attack": "MATT", "weapon defense": "WDEF", "magic defense": "MDEF", "str": "STR", "dex": "DEX", "int": "INT", "luk": "LUK", "max hp": "HP", "hp": "HP", "max mp": "MP", "mp": "MP", "accuracy": "ACC", "avoidability": "AVOID", "avoid": "AVOID", "speed": "SPEED", "jump": "JUMP", "crit rate": "CRIT", "crit damage": "CRITDMG", "upgrade slots": "SLOTS"}
bad = []; n = 0
for f in sorted(glob.glob(os.path.join(B, "item/*/index.html"))):
    s = open(f, encoding="utf-8").read(); m = re.search(r'<section[^>]*data-tab="Stats".*?</section>', s, re.S); nm = re.search(r'FM_ITEM\s*=\s*"((?:[^"\\]|\\.)*)"', s)
    if not m or not nm: continue
    t = [x for x in (html.unescape(x).strip() for x in re.sub(r"<[^>]+>", "|", m.group(0)).split("|")) if x]
    if "Item stats" not in t: continue
    name = json.loads('"' + nm.group(1) + '"'); got = {}; n += 1
    lv = next((int(re.sub(r"\D", "", x)) for x in t if re.match(r"Level \d+$", x)), None)
    for a, b in zip(t, t[1:]):
        k = W.get(b.lower())
        if k and k not in got and re.match(r"^[+\-−]?\d[\d,]*$", a): got[k] = int(re.sub(r"\D", "", a)) * (-1 if a[0] in "-−" else 1)
    cand = [x for x in db[name] if len(x) > 7 and isinstance(x[7], dict) and x[7]]
    if not cand: continue
    best = min(({k: (got.get(k), said(x).get(k)) for k in set(got) | set(said(x)) if k not in ("ASPD", "KB") and got.get(k) != said(x).get(k)} | ({"LEVEL": (lv, x[2])} if lv is not None and x[2] and lv != x[2] else {}) for x in cand), key=len)
    if best: bad.append((name, best))
print("equipment pages with stats:", n, "different from the item list:", len(bad))
for b in bad[:15]: print("  ", b[0], b[1])
sys.exit(1 if bad or n < 500 else 0)
