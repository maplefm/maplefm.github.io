"""An asking price of a billion mesos or more is a shop's "not for sale" sign: it never prices an item and its listing
isn't shown; a sale is kept whatever its price. Through the real board (tools/snapshot.py) on a small made-up market:
 1. an item asked for only at not-for-sale prices has no row
 2. an item with real asks and one not-for-sale ask is priced from the real asks, and the joke isn't counted
 3. an ask just under a billion still counts
 4. an item with sales keeps its sale price beside a not-for-sale ask
Run: python3 tests/not-for-sale.py  (exit 1 on any failure)
"""
import sys, os, json, time, tempfile, shutil, subprocess, random
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)

tmp = tempfile.mkdtemp()
live = os.path.join(tmp, "live"); os.makedirs(os.path.join(live, "data"))
shutil.copy(os.path.join(ROOT, "data", "itemdb.json"), os.path.join(live, "data", "itemdb.json"))
db = {x[0] for x in json.load(open(os.path.join(ROOT, "data", "itemdb.json")))["items"]}
now = int(time.time()); rows = []; k = 0
rnd = random.Random(23)   # made-up seller names far apart, so the board never takes two for one misread name
def seller(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
def add(item, p, ago, sold):
    global k; k += 1
    r = {"s": seller(), "i": item, "p": p, "q": 1, "t": now - ago - k, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1, "fs": now - ago - k}
    if sold: r["so"] = True; r["ss"] = now - ago - k
    rows.append(r)
for it in ("Razor", "Undershirt", "Wooden Club", "Composite Bow"): assert it in db, it
add("Razor", 12345678910, 1200, False); add("Razor", 2147483647, 1300, False)                               # 1
for n in range(4): add("Undershirt", 5000 + n * 100, 1400 + n * 60, False)                                  # 2
add("Undershirt", 99999999999, 1700, False)
add("Wooden Club", 999999999, 1800, False)                                                                   # 3
for n in range(5): add("Composite Bow", 300000 + n * 2000, 2000 + n * 60, True)                              # 4
add("Composite Bow", 99999999999, 2400, False)
for n in range(180): add("Red Potion", 50, 2600 + n * 30, True)                                              # everyday sales, so each scanner has a record
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows[j::3]} for j, w in enumerate(("Alpha", "Bravo", "Charlie"))],
          open(os.path.join(live, "data", "inbox.json"), "w"))

out = os.path.join(tmp, "b", "summary.json"); os.makedirs(os.path.dirname(out))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "snapshot.py"), ROOT, live, out], capture_output=True, text=True, timeout=400)
summ = json.load(open(out)) if os.path.isfile(out) else {}
ok("board built", bool(summ.get("rows")), (r.stdout + r.stderr)[-300:])
got = {x["item"]: x for x in summ.get("rows") or []}
g = lambda i, f: (got.get(i) or {}).get(f)
ok("1. asked for only at a billion or more: no row", "Razor" not in got, g("Razor", "typ"))
ok("2. priced from the real asks, the joke not counted", g("Undershirt", "n") == 4 and 5000 <= (g("Undershirt", "typ") or 0) <= 5300, (g("Undershirt", "n"), g("Undershirt", "typ")))
ok("3. an ask just under a billion still counts", g("Wooden Club", "typ") == 999999999, g("Wooden Club", "typ"))
ok("4. sales keep their price beside a joke ask", g("Composite Bow", "kind") == "sale" and 300000 <= (g("Composite Bow", "typ") or 0) <= 308000 and g("Composite Bow", "n") == 5, (g("Composite Bow", "kind"), g("Composite Bow", "typ"), g("Composite Bow", "n")))
shutil.rmtree(tmp, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
