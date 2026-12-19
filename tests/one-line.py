"""One copy, one line (owner, Dec 2 2026). Emerald Earrings with +1 crit damage alone sold near 70K; ones with +1 crit
damage and 8 LUK sold near 900K, and both sat in the "+1 Crit Damage" line, which then read 233K off sales from 100K
to 990K. A copy the scrolls gave another stat belongs to that stat's line only. Runs the real board on made-up scans.
Run: python3 tests/one-line.py"""
import json, os, subprocess, sys, tempfile, time
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
now = int(time.time()); live = tempfile.mkdtemp(); os.makedirs(live + "/data")
rows = []
def sale(s, p, x, ago_h): t = now - int(ago_h * 3600); rows.append({"s": s, "i": "Emerald Earrings", "p": p, "q": 1, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM4", "c": 3, "x": dict(x, _ex=1, _ok=1)})
for k in range(6): sale("Crit%d" % k, 60000 + k * 4000, {"CRITDMG": 3, "CRITDMG_b": 2, "MDEF": 27, "SLOTS": 4, "UP": 1}, 3 + k * 5)
for k in range(6): sale("Luk%d" % k, 850000 + k * 20000, {"CRITDMG": 3, "CRITDMG_b": 2, "LUK": 8, "LUK_b": 0, "MDEF": 27, "SLOTS": 0, "UP": 4}, 4 + k * 5)
for k in range(8): sale("Plain%d" % k, 9500 + k * 100, {"CRITDMG": 2, "MDEF": 27, "SLOTS": 5, "UP": 0}, 2 + k * 4)
doc = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 60)), "src": "watcher-shop", "who": "Brann", "inbox": "aaaa", "day": "x", "u": 1, "rows": rows}]
json.dump(doc, open(live + "/data/inbox.json", "w"))
out = live + "/summary.json"
r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, out], capture_output=True, text=True, timeout=600)
try: e = {x["item"]: x for x in json.load(open(out))["rows"]}["Emerald Earrings"]
except Exception as ex: print("no Emerald Earrings row:", ex, r.stdout[-300:], r.stderr[-300:]); sys.exit(1)
G = {}
for stat, grades in e.get("lad") or []:
    for g in grades: G[g[0]] = g
fails = 0
def ok(n, cond, x=None):
    global fails
    print(("ok   " if cond else "FAIL ") + n + ("" if cond else " | " + json.dumps(x)[:500])); fails += 0 if cond else 1
crit = next((g for n, g in G.items() if "Crit Damage" in n and not n.startswith("Clean")), None)
luk = next((g for n, g in G.items() if "LUK" in n), None)
ok("the crit line holds only the 6 copies with crit alone", crit and crit[5] == 6, {"crit": crit, "lines": list(G)})
ok("and prices them near 70K, not beside the 900K LUK copies", crit and 55000 <= (crit[4] or 0) <= 85000, crit)
ok("the 8 LUK copies are in the LUK line, all 6", luk and luk[5] == 6 and (luk[4] or 0) >= 800000, luk)
ok("clean copies still price the headline", 9000 <= (e.get("typ") or 0) <= 11000, {k: e.get(k) for k in ("typ", "basis")})
clean = G.get("Clean")
ok("one clean number: the headline is the Clean line's own price", clean and e.get("typ") == clean[4], {"typ": e.get("typ"), "clean": clean})
sys.exit(1 if fails else 0)
