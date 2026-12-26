"""A name cut to a letter or two of its last word is never guessed when several real items share the words before it
(Dec 25 2026: "Brown Hard Leather F" was a pair of Pants, P read as F, and was priced as the Top, because t and f look
alike and "...Leather F" starts only "...Leather Top"). Through the real board (tools/snapshot.py), made-up shops:
 1. "Brown Hard Leather F" at 3,200 is not counted as Brown Hard Leather Top: the Top keeps its own two listings, 6,000
 2. it is kept as a cut-off name of its own ("Brown Hard Leather F…")
 3. a cut name only one real item fits is still put right: "lron Hog's Metal H" is Iron Hog's Metal Hoof
 4. the names cache version went up (10), so names saved under the old rule are worked out again
 5. three letters misread the same way, "Brown Hard Leather Fan" (Pants), is not the Top either: it is two letters
    from "...Top", the nearest real name, but several items share the words before it
Run: python3 tests/cut-last-word.py  (exit 1 on any failure)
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
for it in ("Brown Hard Leather Top", "Brown Hard Leather Pants", "Brown Hard Leather Boots", "Iron Hog's Metal Hoof"): assert it in db, it
now = int(time.time()); k = 0
rnd = random.Random(53)   # made-up seller names far apart, so the board never takes two for one misread name
def seller(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
B = {"Alpha": [], "Bravo": [], "Charlie": []}
def add(who, item, p, ago, sold=False):
    global k; k += 1
    r = {"s": seller(), "i": item, "p": p, "q": 1, "t": now - ago, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1, "fs": now - ago}
    if sold: r["so"] = True; r["ss"] = now - ago
    B[who].append(r)
add("Alpha", "Brown Hard Leather F", 3200, 3000)                                    # 1, 2
add("Bravo", "Brown Hard Leather Top", 6000, 2900); add("Charlie", "Brown Hard Leather Top", 6000, 2800)
add("Alpha", "lron Hog's Metal H", 4000, 2700)                                        # 3
add("Bravo", "Brown Hard Leather Fan", 3300, 2600)                                     # 5
for n in range(180): add(("Alpha", "Bravo", "Charlie")[n % 3], "Red Potion", 50, 1800 + n * 30, True)   # everyday sales
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows} for w, rows in B.items()],
          open(os.path.join(live, "data", "inbox.json"), "w"))

out = os.path.join(tmp, "b", "summary.json"); os.makedirs(os.path.dirname(out))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "snapshot.py"), ROOT, live, out], capture_output=True, text=True, timeout=400)
summ = json.load(open(out)) if os.path.isfile(out) else {}
ok("board built", bool(summ.get("rows")), (r.stdout + r.stderr)[-300:])
got = {x["item"]: x for x in summ.get("rows") or []}
g = lambda i, f: (got.get(i) or {}).get(f)
ok("1. the Top keeps its own two listings at 6,000", g("Brown Hard Leather Top", "typ") == 6000 and g("Brown Hard Leather Top", "n") == 2, (g("Brown Hard Leather Top", "typ"), g("Brown Hard Leather Top", "n")))
cut = [i for i in got if i.startswith("Brown Hard Leather F")]
ok("2. the cut name stays a cut-off name of its own", "Brown Hard Leather F\u2026" in cut and g("Brown Hard Leather F\u2026", "typ") == 3200, cut)
ok("5. \"Brown Hard Leather Fan\" is not counted as the Top", g("Brown Hard Leather Top", "n") == 2 and any(i.startswith("Brown Hard Leather Fan") for i in cut), cut)
ok("3. a cut name only one item fits is still put right", g("Iron Hog's Metal Hoof", "typ") == 4000, sorted(i for i in got if "Hog" in i))
import re
cv = re.search(r"var CLEANV = (\d+);", open(os.path.join(ROOT, "assets", "board.js")).read())
ok("4. the names cache version is 10 or more, so saved names from the old rule are worked out again", bool(cv) and int(cv.group(1)) >= 10, cv and cv.group(1))
shutil.rmtree(tmp, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
