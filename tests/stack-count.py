"""The main feed never sends a count: every row it sends says 1. So its 1 is no reading (before this, a player's
"3 for 120,000" Safety Charm became "1 for 120,000"). Through the real board (tools/snapshot.py), made-up shops:
 1. a player reads "3 for 120,000" and the feed reads the same listing as 1: one listing, 40,000 each
 2. the feed's sold row of that listing is a sale of 3, 40,000 each
 3. players disagree, "4 for 133,333" and "1 for 133,333": the count is in doubt, so the listing is held (no price)
 4. a feed row no player read with a count stays one
 5. a player read 3, another 1, the feed 1: held, the feed's row too
 6. players disagree (3 and 4): held, the feed's row too
 7. an item that never stacks (equipment) stays one listing of one, whatever a player read
 8. a price is divided by its count once only: two players and the feed on "3 for 120,000", open and sold, give
    40,000 each everywhere (typical, low, last sale), never 13,333; the sold one leaves one open listing
 9. the summary says how many shop rows were held for a doubtful count
10. equipment read 3 and 1 by two players is not held: one listing at its price
11. a bundle read 975 and 1 is not held: priced as the bundle
12. a chat post's 1 beside a shop count is no reading: neither is held
13. a price resting on sales whose count nobody read, while 3 or more listings with a read count cost well under it each,
    is in doubt; 14. not when they agree; 15. not when only two listings had their count read
Run: python3 tests/stack-count.py  (exit 1 on any failure)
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
for it in ("Safety Charm", "Item Megaphone", "Megaphone", "Lupin Doll", "Super Megaphone", "Mystery Face Coupon", "Work Gloves"): assert it in db, it
now = int(time.time()); k = 0
rnd = random.Random(31)   # made-up seller names far apart, so the board never takes two for one misread name
def seller(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
B = {"Partner": [], "Alpha": [], "Bravo": []}
def add(who, s, item, p, q, ago, sold=False, slot=None):
    global k; k += 1
    r = {"s": s, "i": item, "p": p, "q": q, "t": now - ago, "r": "FM%d" % ((slot or k) // 30 % 22 + 1), "c": (slot or k) % 30 + 1, "fs": now - ago}
    if sold: r["so"] = True; r["ss"] = now - ago
    B[who].append(r)
s1, s2, s3, s4, s5, s6, s7 = (seller() for _ in range(7))
add("Alpha", s1, "Safety Charm", 120000, 3, 3000, slot=200); add("Partner", s1, "Safety Charm", 120000, 1, 2900, slot=200)          # 1
add("Alpha", s2, "Item Megaphone", 120000, 3, 3000, slot=210); add("Partner", s2, "Item Megaphone", 120000, 1, 1000, True, slot=210)  # 2
add("Alpha", s3, "Megaphone", 133333, 4, 3000, slot=220); add("Bravo", s3, "Megaphone", 133333, 1, 2950, slot=220)                    # 3
add("Partner", s4, "Lupin Doll", 50000, 1, 3000, slot=230)                                                                            # 4
add("Alpha", s5, "Super Megaphone", 90000, 3, 3000, slot=240); add("Bravo", s5, "Super Megaphone", 90000, 1, 2950, slot=240); add("Partner", s5, "Super Megaphone", 90000, 1, 2900, slot=240)  # 5
add("Alpha", s6, "Mystery Face Coupon", 120000, 3, 3000, slot=250); add("Bravo", s6, "Mystery Face Coupon", 120000, 4, 2950, slot=250); add("Partner", s6, "Mystery Face Coupon", 120000, 1, 2900, slot=250)  # 6
add("Alpha", s7, "Work Gloves", 30000, 3, 3000, slot=260); add("Partner", s7, "Work Gloves", 30000, 1, 2900, slot=260)              # 7
s8, s9 = seller(), seller()
add("Alpha", s8, "Pet Food", 120000, 3, 3000, slot=270); add("Bravo", s8, "Pet Food", 120000, 3, 2950, slot=270); add("Partner", s8, "Pet Food", 120000, 1, 2900, slot=270)   # 8
add("Alpha", s9, "Pet Food", 120000, 3, 2800, slot=280); add("Partner", s9, "Pet Food", 120000, 1, 1000, True, slot=280)                                                     # 8, sold
s10, s11, s12 = seller(), seller(), seller()
add("Alpha", s10, "Steel Pow", 300000, 3, 3000, slot=290); add("Bravo", s10, "Steel Pow", 300000, 1, 2950, slot=290)   # 10 equipment read 3 and 1
add("Alpha", s11, "Blue Potion", 97500, 975, 3000, slot=300); add("Bravo", s11, "Blue Potion", 97500, 1, 2950, slot=300)   # 11 bundle 975 and 1
add("Alpha", s12, "Orange Potion", 1200, 3, 3000, slot=310)   # 12 a shop count, and a chat post at the same seller and price
CHAT = [{"s": s12, "i": "Orange Potion", "p": 1200, "q": 1, "t": now - 2950, "fs": now - 2950}]
# 13 to 15: sales nobody read the count of at 100,000, and players' "3 for ..." of the same item from other sellers
def mix(item, each, players, slot):
    for n in range(5): add("Partner", seller(), item, 100000 + n * 500, 1, 3000 + n * 600, True, slot=slot + n)
    for n in range(players): add("Alpha", seller(), item, each * 3 + n * 300, 3, 2800 + n * 60, slot=slot + 5 + n)
mix("Elixir", 40000, 3, 320); mix("Power Elixir", 90000, 3, 335); mix("White Potion", 40000, 2, 350)
for n in range(180): add(("Alpha", "Bravo", "Partner")[n % 3], seller(), "Red Potion", 50, 1, 1800 + n * 30, True)   # everyday sales
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows} for w, rows in B.items()] + [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-chat", "who": "Alpha", "inbox": "alph", "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": CHAT}],
          open(os.path.join(live, "data", "inbox.json"), "w"))

out = os.path.join(tmp, "b", "summary.json"); os.makedirs(os.path.dirname(out))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "snapshot.py"), ROOT, live, out], capture_output=True, text=True, timeout=400)
summ = json.load(open(out)) if os.path.isfile(out) else {}
ok("board built", bool(summ.get("rows")), (r.stdout + r.stderr)[-300:])
got = {x["item"]: x for x in summ.get("rows") or []}
g = lambda i, f: (got.get(i) or {}).get(f)
ok("1. a player's count stands against the feed's 1: one listing, 40,000 each", g("Safety Charm", "typ") == 40000 and g("Safety Charm", "n") == 1, (g("Safety Charm", "typ"), g("Safety Charm", "n")))
ok("2. the feed's sale of it is 3 at 40,000 each; one sale is no last three", g("Item Megaphone", "salesN") == 1 and g("Item Megaphone", "typ") == 40000 and not g("Item Megaphone", "last3"), (g("Item Megaphone", "salesN"), g("Item Megaphone", "last3"), g("Item Megaphone", "typ")))
ok("3. players read 4 and 1: held, no price", "Megaphone" not in got or not g("Megaphone", "typ"), (g("Megaphone", "typ"), g("Megaphone", "n")))
ok("4. a feed row with no player count stays one", g("Lupin Doll", "typ") == 50000, g("Lupin Doll", "typ"))
ok("5. players read 3 and 1: held, the feed's row too", "Super Megaphone" not in got or not g("Super Megaphone", "typ"), (g("Super Megaphone", "typ"), g("Super Megaphone", "n")))
ok("6. players read 3 and 4: held, the feed's row too", "Mystery Face Coupon" not in got or not g("Mystery Face Coupon", "typ"), (g("Mystery Face Coupon", "typ"), g("Mystery Face Coupon", "n")))
ok("7. equipment stays one listing of one", g("Work Gloves", "typ") == 30000 and g("Work Gloves", "n") == 1, (g("Work Gloves", "typ"), g("Work Gloves", "n")))
pf = got.get("Pet Food") or {}
vals = [pf.get("typ"), pf.get("last3"), (pf.get("best") or {}).get("u") if isinstance(pf.get("best"), dict) else pf.get("best"), pf.get("lo")]
ok("8. divided once: Pet Food is 40,000 each as typical and cheapest; one sale is no last three", pf.get("typ") == 40000 and not pf.get("last3") and pf.get("salesN") == 1 and all(v in (None, 0, 40000) for v in vals) and pf.get("n") == 1, (vals, pf.get("n"), pf.get("salesN")))
ok("9. the summary counts the held rows (2 + 3 + 3)", (summ.get("kpi") or {}).get("qtyHeld") == 8, summ.get("kpi"))
dbt = lambda i: any("count was read" in f for f in (got.get(i) or {}).get("flags") or [])
info = lambda i: (g(i, "typ"), g(i, "check"), g(i, "flags"), g(i, "n"))
ok("13. sales without a count at 100,000, counted ones at 40,000 each: in doubt", dbt("Elixir") and g("Elixir", "check") is True, info("Elixir"))
ok("14. counted ones at 90,000 each agree: no doubt", bool(g("Power Elixir", "typ")) and not dbt("Power Elixir") and not g("Power Elixir", "check"), info("Power Elixir"))
ok("15. two counted listings are too few to doubt a price", bool(g("White Potion", "typ")) and not dbt("White Potion"), info("White Potion"))
ok("10. equipment read 3 and 1 by two players: not held, one listing at its price", g("Steel Pow", "typ") == 300000 and g("Steel Pow", "n") == 1, (g("Steel Pow", "typ"), g("Steel Pow", "n")))
ok("11. a bundle read 975 and 1: not held, priced as the bundle", g("Blue Potion", "typ") == 100 and g("Blue Potion", "n") == 1, (g("Blue Potion", "typ"), g("Blue Potion", "n")))
ok("12. a chat post's 1 beside a shop count: neither is held (both listed, nothing more held)", g("Orange Potion", "n") == 2 and (summ.get("kpi") or {}).get("qtyHeld") == 8, (g("Orange Potion", "typ"), g("Orange Potion", "n"), (summ.get("kpi") or {}).get("qtyHeld")))
shutil.rmtree(tmp, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
