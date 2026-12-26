"""Equipment price chart: the line follows the headline's copies. Through the real board (tools/snapshot.py) on a small
made-up market: Work Gloves sell clean at about 2,000 and scrolled at 600,000. The headline is the clean price, so
 1. every day of the chart line (the summary's "daily") is a clean price, within 2x of the headline
 2. the headline itself is clean (basis "clean", about 2,000)
 3. a potion's line still follows all its sales
Run: python3 tests/chart-line.py  (exit 1 on any failure)"""


import sys, os, json, re, time, tempfile, shutil, subprocess, random
root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note and not cond else ""), flush=True); cond or fails.append(name)

live = tempfile.mkdtemp(); os.makedirs(live + "/data"); shutil.copy(root + "/data/itemdb.json", live + "/data/itemdb.json")
now = int(time.time()); rows = []; k = 0
rnd = random.Random(53)
def seller(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
def add(item, p, ago, sold, x=None):
    global k; k += 1
    r = {"s": seller(), "i": item, "p": p, "q": 1, "t": now - ago, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1, "fs": now - ago}
    if sold: r["so"] = True; r["ss"] = now - ago
    if x: r["x"] = x
    rows.append(r)
H, D = 3600, 86400
for d in range(4):
    for n in range(4): add("Work Gloves", 1900 + n * 50, d * D + 2 * H + n * 900, True, {"WDEF": 2, "SLOTS": 5, "UP": 0})
    for n in range(4): add("Work Gloves", 600000 + n * 10000, d * D + 3 * H + n * 900, True, {"WDEF": 2, "WATT": 9 + n, "SLOTS": 0, "UP": 5})
    for n in range(5): add("Mana Elixir", 1000 + d * 20, d * D + 4 * H + n * 900, True)
for n in range(180): add("Red Potion", 50, 5 * H + n * 300, True)
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows[j::3]} for j, w in enumerate(("Alpha", "Bravo", "Charlie"))],
          open(live + "/data/inbox.json", "w"))
out = tempfile.mkdtemp() + "/summary.json"
r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, out], capture_output=True, text=True, timeout=600)
try: b = {x["item"]: x for x in json.load(open(out))["rows"]}
except Exception: b = {}; print((r.stdout + r.stderr)[-400:])
wg = b.get("Work Gloves") or {}; me = b.get("Mana Elixir") or {}
ok("board built", bool(b))
ok("2. the headline is clean, about 2,000", wg.get("basis") == "clean" and 1800 <= (wg.get("typ") or 0) <= 2200, (wg.get("basis"), wg.get("typ")))
ok("1. every day of the line is within 2x of the headline", bool(wg.get("daily")) and all(wg["typ"] / 2 <= p <= wg["typ"] * 2 for _, p in wg["daily"]), (wg.get("typ"), wg.get("daily")))
ok("3. a potion's line follows its sales", bool(me.get("daily")) and all(990 <= p <= 1100 for _, p in me["daily"]), me.get("daily"))
shutil.rmtree(live, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
