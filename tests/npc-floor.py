"""Prices strictly under half of what an NPC pays are left out (board.js NPC_FLOOR = 0.5). Through the real board
(tools/snapshot.py) on a small made-up market, with the switch set in a temporary copy served as board.min.js:
 0. the checkout's board.js has the switch at 0.5
 1. off (0, for comparison): the made-up "1 meso" sales price the item at 1
 2. on (0.5): sales under half the NPC price are left out, the item is priced from the rest
 3. on: an item with only such sales has no price
 4. on: a sale at exactly half the NPC price still counts; asks under half are left out too
 5. on: an item no NPC buys is never touched
 6. on: the line is for the price of one: a stack is judged by its price each
 7. on: trade chat's "400" for an item that sells around 400,000 is scaled to 400,000 first, then judged (k/m scaling)
 8. on: the exact line: 2,500 for an item an NPC buys for 5,000 counts, 2,499 doesn't
 9. on: stars are sold as a set and judged by the set's price, never by the price of one star
10. on: equipment is judged too, hovered or not
11. on: a trade chat price that needs no scaling is judged like any other
12. on: the line is never rounded: for an NPC price of 75 it is 37.5, so 37 is out
13. on: two items with one name (an ornament and a Cash Shop hat no NPC buys): the NPC price isn't known, nothing is left
    out; two that an NPC buys for 10,500 and 11,000: the lower one counts
Run: python3 tests/npc-floor.py  (exit 1 on any failure)"""
import sys, os, json, re, time, tempfile, shutil, subprocess, random
root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note and not cond else ""), flush=True); cond or fails.append(name)

items = json.load(open(os.path.join(root, "data", "itemdb.json")))["items"]
VEND = {}
for r in items:
    VEND[r[0]] = max(VEND.get(r[0], 0), r[6] if isinstance(r[6], (int, float)) else 0)
need = {"Blue-Ribboned Giftbox": 75, "Rudolph Ornament": 75, "Hamburger": 35, "Pig Ornament": 75, "Dark Crystal": 8000, "Event Trophy": 5000, "Tobi Throwing Stars": 2500, "Fruit Knife": 750, "Maplemas Wreath": 300, "Blue Moon": 11000}
for n, v in need.items(): assert VEND.get(n) == v, (n, VEND.get(n))
def lows(n): return sorted(r[6] or 0 for r in items if r[0] == n)
assert lows("Maplemas Wreath") == [0, 300] and lows("Lollipop") == [0, 5500] and lows("Blue Moon") == [10500, 11000], (lows("Maplemas Wreath"), lows("Blue Moon"))
KNIFE = {s: v for s, v in next(r for r in items if r[0] == "Fruit Knife")[-1].items()}; KNIFE["UP"] = 0
NOVEND = "Megaphone"; assert NOVEND in VEND and not VEND[NOVEND], NOVEND

live = tempfile.mkdtemp(); os.makedirs(live + "/data"); shutil.copy(root + "/data/itemdb.json", live + "/data/itemdb.json")
now = int(time.time()); rows = []; k = 0
rnd = random.Random(31)
def seller(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
chat = []
def add(item, p, ago, sold, q=1, to=None, x=None):
    global k; k += 1
    r = {"s": seller(), "i": item, "p": p, "q": q, "t": now - ago - k, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1, "fs": now - ago - k}
    if sold: r["so"] = True; r["ss"] = now - ago - k
    if x: r["x"] = x
    (rows if to is None else to).append(r)
for n in range(3): add("Blue-Ribboned Giftbox", 1, 1200 + n * 60, True)                 # 2: three 1-meso sales,
for n in range(5): add("Blue-Ribboned Giftbox", 95 + n, 1500 + n * 60, True)           #    five real ones near 97
for n in range(4): add("Rudolph Ornament", 1, 1900 + n * 60, True)                      # 3: only 1-meso sales
for n in range(4): add("Hamburger", 17.5 if n == 0 else 18, 2300 + n * 60, True)        # 4: at half (17.5) and just over,
add("Hamburger", 10, 2600, False); add("Hamburger", 12, 2610, False)                    #    two asks far under
for n in range(4): add(NOVEND, 1, 2700 + n * 60, True)                                  # 5: no NPC price
for n in range(4): add("Pig Ornament", 60, 2800 + n * 60, True)                         # 6: the line is per item: a stack
add("Pig Ornament", 300, 3100, True, 10)                                                #    of 10 for 300 (30 each) is out
for n in range(3): add("Dark Crystal", 400000 + n * 1000, 3200 + n * 60, False)       # 7: shop asks around 400,000 ...
add("Dark Crystal", 400, 3300, False, to=chat)                                          #    ... and "400" typed in trade chat
for n in range(3): add("Event Trophy", 3000, 3400 + n * 60, True)                       # 8: NPC buys for 5,000: 2,500 counts,
add("Event Trophy", 2500, 3500, True); add("Event Trophy", 2499, 3510, True)            #    2,499 is out
for n in range(4): add("Tobi Throwing Stars", 1400 + n * 10, 3600 + n * 60, True, 800)  # 9: a set of 800 for 1,400 (NPC 2,500)
for n in range(4): add("Fruit Knife", 800 + n * 10, 4000 + n * 60, True, x=KNIFE)       # 10: a weapon an NPC buys for 750:
add("Fruit Knife", 300, 4300, True, x=KNIFE); add("Fruit Knife", 310, 4360, True)       #     two sales under half, one hovered
add("Event Trophy", 2400, 4400, False, to=chat)                                         # 11: typed in trade chat, under 2,500
add("Pig Ornament", 37, 4500, True)                                                     # 12: just under 37.5
for n in range(5): add("Maplemas Wreath", 98 + n, 4600 + n * 60, True)                  # 13: one name, two items
for n in range(4): add("Lollipop", 2000 + n * 10, 5500 + n * 60, True)                  #     the same, the unbought one listed second
for n in range(4): add("Blue Moon", 6000 + n * 10, 5000 + n * 60, True)
add("Blue Moon", 5300, 5300, True); add("Blue Moon", 5200, 5360, True)                  #     half of 10,500 is 5,250
for n in range(180): add("Red Potion", 50, 2900 + n * 30, True)
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows[j::3]} for j, w in enumerate(("Alpha", "Bravo", "Charlie"))]
          + [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-chat", "who": "Alpha", "inbox": "alph",
              "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": chat}],
          open(live + "/data/inbox.json", "w"))

SW = r"var NPC_FLOOR = ([0-9.]+);"
src = open(root + "/assets/board.js", encoding="utf-8").read()
ok("0. the switch is there and set at half", re.search(SW, src) is not None and float(re.search(SW, src).group(1)) == 0.5, re.search(SW, src))
def site(val):
    d = tempfile.mkdtemp()
    for e in os.listdir(root):
        if e not in (".git", "assets"): os.symlink(os.path.join(root, e), os.path.join(d, e))
    os.makedirs(d + "/assets")
    for e in os.listdir(root + "/assets"):
        if e != "board.min.js": os.symlink(os.path.join(root, "assets", e), os.path.join(d, "assets", e))
    open(d + "/assets/board.min.js", "w", encoding="utf-8").write(re.sub(SW, "var NPC_FLOOR = %s;" % val, src, count=1))
    return d
def board(val):
    s = site(val); out = tempfile.mkdtemp() + "/summary.json"
    r = subprocess.run([sys.executable, root + "/tools/snapshot.py", s, live, out], capture_output=True, text=True, timeout=600)
    try: return {x["item"]: x for x in json.load(open(out))["rows"]}
    except Exception: print((r.stdout + r.stderr)[-400:]); return {}
off, on = board(0), board(0.5)
g = lambda b, i, f: (b.get(i) or {}).get(f)
ok("boards built", bool(off) and bool(on))
ok("1. off: the 1-meso sales count (Giftbox salesN 8, Rudolph priced 1)", g(off, "Blue-Ribboned Giftbox", "salesN") == 8 and g(off, "Rudolph Ornament", "typ") == 1,
   (g(off, "Blue-Ribboned Giftbox", "salesN"), g(off, "Rudolph Ornament", "typ")))
ok("2. on: the Giftbox is priced from its five real sales", g(on, "Blue-Ribboned Giftbox", "salesN") == 5 and 95 <= (g(on, "Blue-Ribboned Giftbox", "typ") or 0) <= 99,
   (g(on, "Blue-Ribboned Giftbox", "salesN"), g(on, "Blue-Ribboned Giftbox", "typ")))
ok("3. on: only 1-meso sales, no price", "Rudolph Ornament" not in on, on.get("Rudolph Ornament"))
ok("4. on: a sale at exactly half counts, the asks far under don't", g(on, "Hamburger", "salesN") == 4 and g(on, "Hamburger", "n") == 4,
   (g(on, "Hamburger", "salesN"), g(on, "Hamburger", "n"), g(off, "Hamburger", "n")))
ok("4b. off: the asks far under are listings", g(off, "Hamburger", "n") == 6, g(off, "Hamburger", "n"))
ok("5. on: an item no NPC buys keeps its sales", g(on, NOVEND, "salesN") == 4 and g(on, NOVEND, "typ") == 1, (g(on, NOVEND, "salesN"), g(on, NOVEND, "typ")))
ok("6, 12. on: a stack is judged by its price each (10 for 300 is out) and 37 of 75 is out, off both count", g(on, "Pig Ornament", "salesN") == 4 and g(off, "Pig Ornament", "salesN") == 6,
   (g(on, "Pig Ornament", "salesN"), g(off, "Pig Ornament", "salesN")))
ok("7. on: trade chat's 400 is scaled to 400,000 before the line, so it stays a listing", g(on, "Dark Crystal", "n") == 4 and g(off, "Dark Crystal", "n") == 4,
   (g(on, "Dark Crystal", "n"), g(off, "Dark Crystal", "n")))
ok("8. on: exactly half (2,500) counts, 2,499 doesn't; off both count", g(on, "Event Trophy", "salesN") == 4 and g(off, "Event Trophy", "salesN") == 5,
   (g(on, "Event Trophy", "salesN"), g(off, "Event Trophy", "salesN")))
ok("9. on: stars are judged by the set's price (1,400 a set stays)", g(on, "Tobi Throwing Stars", "salesN") == 4, (g(on, "Tobi Throwing Stars", "salesN"), g(off, "Tobi Throwing Stars", "salesN")))
ok("10. on: a weapon's two sales under half are out, hovered or not", g(on, "Fruit Knife", "salesN") == 4 and g(off, "Fruit Knife", "salesN") == 6,
   (g(on, "Fruit Knife", "salesN"), g(off, "Fruit Knife", "salesN")))
ok("11. on: trade chat's 2,400 for the trophy is out", g(off, "Event Trophy", "n") == g(on, "Event Trophy", "n") + 2, (g(on, "Event Trophy", "n"), g(off, "Event Trophy", "n")))
ok("13. on: a shared name with one item no NPC buys keeps every sale", g(on, "Maplemas Wreath", "salesN") == 5 and g(on, "Maplemas Wreath", "typ") == 100 and g(on, "Lollipop", "salesN") == 4,
   (g(on, "Maplemas Wreath", "salesN"), g(on, "Maplemas Wreath", "typ"), g(on, "Lollipop", "salesN")))
ok("13b. on: a shared name both bought by an NPC: under half of the lower price is out", g(on, "Blue Moon", "salesN") == 5 and g(off, "Blue Moon", "salesN") == 6,
   (g(on, "Blue Moon", "salesN"), g(off, "Blue Moon", "salesN")))
shutil.rmtree(live, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
