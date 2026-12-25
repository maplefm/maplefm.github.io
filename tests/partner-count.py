"""The partner's feed never sends a count: every row it sends says 1. So its 1 is no reading (Dec 25 2026: a player's
"3 for 120,000" Safety Charm became "1 for 120,000"). Through the real board (tools/snapshot.py), made-up shops:
 1. a player reads "3 for 120,000" and the partner reads the same listing as 1: one listing, 40,000 each
 2. the partner's sold row of that listing is a sale of 3, 40,000 each
 3. the old rule still holds between players: "4 for 133,333" also read as "1 for 133,333" by a player is one
 4. a partner row no player read with a count stays one
Run: python3 tests/partner-count.py  (exit 1 on any failure)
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
for it in ("Safety Charm", "Item Megaphone", "Megaphone", "Lupin Doll"): assert it in db, it
now = int(time.time()); k = 0
rnd = random.Random(31)   # made-up seller names far apart, so the board never takes two for one misread name
def seller(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
B = {"Partner": [], "Alpha": [], "Bravo": []}
def add(who, s, item, p, q, ago, sold=False, slot=None):
    global k; k += 1
    r = {"s": s, "i": item, "p": p, "q": q, "t": now - ago, "r": "FM%d" % ((slot or k) // 30 % 22 + 1), "c": (slot or k) % 30 + 1, "fs": now - ago}
    if sold: r["so"] = True; r["ss"] = now - ago
    B[who].append(r)
s1, s2, s3, s4 = seller(), seller(), seller(), seller()
add("Alpha", s1, "Safety Charm", 120000, 3, 3000, slot=200); add("Partner", s1, "Safety Charm", 120000, 1, 2900, slot=200)          # 1
add("Alpha", s2, "Item Megaphone", 120000, 3, 3000, slot=210); add("Partner", s2, "Item Megaphone", 120000, 1, 1000, True, slot=210)  # 2
add("Alpha", s3, "Megaphone", 133333, 4, 3000, slot=220); add("Bravo", s3, "Megaphone", 133333, 1, 2950, slot=220)                    # 3
add("Partner", s4, "Lupin Doll", 50000, 1, 3000, slot=230)                                                                            # 4
for n in range(180): add(("Alpha", "Bravo", "Partner")[n % 3], seller(), "Red Potion", 50, 1, 1800 + n * 30, True)   # everyday sales
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows} for w, rows in B.items()],
          open(os.path.join(live, "data", "inbox.json"), "w"))

out = os.path.join(tmp, "b", "summary.json"); os.makedirs(os.path.dirname(out))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "snapshot.py"), ROOT, live, out], capture_output=True, text=True, timeout=400)
summ = json.load(open(out)) if os.path.isfile(out) else {}
ok("board built", bool(summ.get("rows")), (r.stdout + r.stderr)[-300:])
got = {x["item"]: x for x in summ.get("rows") or []}
g = lambda i, f: (got.get(i) or {}).get(f)
ok("1. a player's count stands against the partner's 1: one listing, 40,000 each", g("Safety Charm", "typ") == 40000 and g("Safety Charm", "n") == 1, (g("Safety Charm", "typ"), g("Safety Charm", "n")))
ok("2. the partner's sale of it is 3 at 40,000 each", g("Item Megaphone", "salesN") == 1 and g("Item Megaphone", "last3") == 40000, (g("Item Megaphone", "salesN"), g("Item Megaphone", "last3"), g("Item Megaphone", "typ")))
ok("3. between players, a 4 also read as 1 is still one", g("Megaphone", "typ") == 133333, (g("Megaphone", "typ"), g("Megaphone", "n")))
ok("4. a partner row with no player count stays one", g("Lupin Doll", "typ") == 50000, g("Lupin Doll", "typ"))
shutil.rmtree(tmp, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
