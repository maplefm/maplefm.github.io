"""The new price is the price (Dec 2 2026). Runs the real board (tools/snapshot.py) on made-up scans.
1. A rising item: 30 sales at about 46K four to six days ago, 12 at about 90K in the last day, and old shops still
   asking 40K that nobody has seen for 20 hours. The old typical followed the stale asks (46K against real sales of 90K,
   Armor Crafting Catalyst on Dec 2); the price now follows the recent sales.
2. Arrows: a bundle of 1,000 logged as one arrow at 500 mesos, beside bundles read right at 0.45 each. Never 500.
5. One sale never sets the price: Blue Snail Shell read 149 from a single sale while the rest sold near 50.
3. An item with 2 sales this week keeps its old number (no new price is made up for it).
Run: python3 tests/v2-switch.py"""
import json, os, subprocess, sys, tempfile, time
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
now = int(time.time()); live = tempfile.mkdtemp(); os.makedirs(live + "/data")
rows = []
def sale(i, s, p, ago_h, q=1): t = now - int(ago_h * 3600); rows.append({"s": s, "i": i, "p": p, "q": q, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM4", "c": 3})
def ask(i, s, p, ago_h, q=1): t = now - int(ago_h * 3600); rows.append({"s": s, "i": i, "p": p, "q": q, "t": t, "fs": t, "r": "FM5", "c": 3})
C = "Armor Crafting Catalyst"
for k in range(30): sale(C, "Old%d" % k, 44000 + (k % 5) * 1000, 96 + k)
for k in range(12): sale(C, "New%d" % k, 88000 + (k % 5) * 1000, 2 + k * 1.5)
for k in range(4): ask(C, "Stale%d" % k, 40000 + k * 500, 20)
ask(C, "Fresh", 95000, 1)
A = "Arrows for Bows"
for k in range(20): sale(A, "Arr%d" % k, 500, 3 + k)
for k in range(6): sale(A, "Bun%d" % k, 450, 4 + k, q=1000)
B = "Blue Snail Shell"                                        # 5. one fresh sale at 149 among older sales near 50
for k in range(9): sale(B, "Sn%d" % k, 46 + k, 17 + k * 5)
sale(B, "Spike", 149, 3)
T = "Leather"
sale(T, "Th1", 90, 5); sale(T, "Th2", 92, 30)
for k in range(4): ask(T, "Ta%d" % k, 95 + k, 1)
doc = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 60)), "src": "watcher-shop", "who": "Brann", "inbox": "aaaa", "day": "x", "u": 1, "rows": rows}]
json.dump(doc, open(live + "/data/inbox.json", "w"))
out = live + "/summary.json"
r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, out], capture_output=True, text=True, timeout=600)
try: R = {x["item"]: x for x in json.load(open(out))["rows"]}
except Exception as e: print("no summary:", e, r.stdout[-400:], r.stderr[-400:]); sys.exit(1)
fails = 0
def ok(n, cond, x=None):
    global fails
    print(("ok   " if cond else "FAIL ") + n + ("" if cond else " | " + json.dumps(x)[:400])); fails += 0 if cond else 1
c = R.get(C) or {}; v = c.get("v2") or {}
ok("a rising item shows what it sells for now (85K to 95K), not stale asks or last week's sales", 85000 <= (c.get("typ") or 0) <= 95000, {k: c.get(k) for k in ("typ", "lo", "hi", "basis", "v2")})
ok("its range is the recent sales' too", (c.get("lo") or 0) >= 80000 and (c.get("hi") or 0) <= 100000, {k: c.get(k) for k in ("lo", "hi")})
ok("marked as the live new price, resting on fresh sales", v.get("live") is True and c.get("basis") in ("24h", "3d"), {"basis": c.get("basis"), "v2": v})
# 4. Cheapest now: the 40K listings nobody has seen for 20 hours are surely sold; the 95K shop seen an hour ago is the cheapest
ok("Cheapest now skips a bargain unseen for hours and shows the shop that is up (95K)", c.get("best") == 95000 and c.get("bestS") == "Fresh", {k: c.get(k) for k in ("best", "bestS", "deal")})
ok("and no deal is claimed from the stale listing", (c.get("deal") or 0) < 0.25, c.get("deal"))
a = R.get(A) or {}
ok("arrows are never priced at a bundle's price each", A not in R or (a.get("typ") or 0) < 5, {k: a.get(k) for k in ("typ", "basis", "v2")})
bs = R.get(B) or {}
ok("one sale never sets the price: a lone 149 among sales near 50 leaves it near 50", 40 <= (bs.get("typ") or 0) <= 60, {k: bs.get(k) for k in ("typ", "lo", "hi", "basis")})
t = R.get(T) or {}
ok("under 3 sales this week: no new price made up", not (t.get("v2") or {}).get("live"), {k: t.get(k) for k in ("typ", "v2")})
sys.exit(1 if fails else 0)
