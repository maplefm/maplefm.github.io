"""More checks of the chart line (summary level, through tools/snapshot.py, made-up market, no real names).
Run: python3 tests/chart-line-more.py   (exit 1 on any failure)
 A clean-basis equip: asks are never on its line, a copy kept out of typical as pricey is never on its line,
   scrolled copies never on its line
 B hovered-basis equip: its line leaves out copies known to be scrolled and copies nobody read
 C non-equip: a day with asks only still shows on the line (non-equips unchanged)
 E equips priced from asking prices have no line: Steel Slain with 2 sales, Cromi with only old sales under today's asks
 F Bazlud, an equip priced from sales nobody read: its line is the middle sale of each day, never an ask"""
import sys, os, json, time, tempfile, shutil, subprocess, random
root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")); fails = []
def ok(n, c, note=""):
    print(("ok   " if c else "FAIL ") + n + (" | " + str(note)[:300] if note and not c else ""), flush=True); c or fails.append(n)
live = tempfile.mkdtemp(); os.makedirs(live + "/data"); shutil.copy(root + "/data/itemdb.json", live + "/data/itemdb.json")
now = int(time.time()); rows = []; k = [0]; rnd = random.Random(7)
def seller(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
def add(item, p, ago, sold, x=None):
    k[0] += 1
    r = {"s": seller(), "i": item, "p": p, "q": 1, "t": now - ago, "r": "FM%d" % (k[0] // 30 % 22 + 1), "c": k[0] % 30 + 1, "fs": now - ago}
    if sold: r["so"] = True; r["ss"] = now - ago
    if x: r["x"] = x
    rows.append(r)
H, D = 3600, 86400
CLEAN = {"WDEF": 2, "SLOTS": 5, "UP": 0}
for d in range(5):
    for n in range(4): add("Work Gloves", 1900 + n * 50, d * D + 2 * H + n * 900, True, CLEAN)
    for n in range(4): add("Work Gloves", 60000 + n * 1000, d * D + 3 * H + n * 900, True, {"WDEF": 2, "WATT": 9 + n, "SLOTS": 0, "UP": 5})
# day 6: clean asks only, at 25x the clean price (never on a sales line)
for n in range(5): add("Work Gloves", 50000 + n, 6 * D + 2 * H + n * 600, False, CLEAN)
# day 1 also: five clean sales at 1.5M, far over the item's middle price (pricey: kept out of typical, not a placeholder)
for n in range(5): add("Work Gloves", 1500000 + n, 1 * D + 5 * H + n * 600, True, CLEAN)
BW = [x for x in json.load(open(root + "/data/itemdb.json"))["items"] if x[0] == "Black Duo"][0][-1]["WDEF"]
# B: Black Duo, priced from hovered copies: copies read without slot counts, copies nobody read, scrolled copies
for d in range(4):
    for n in range(4): add("Black Duo", 3000 + n * 40, d * D + 2 * H + n * 900, True, {"WDEF": BW + n % 2})
    for n in range(4): add("Black Duo", 400000 + n, d * D + 3 * H + n * 900, True, {"WDEF": BW, "WATT": 9 + n, "SLOTS": 0, "UP": 5})
    for n in range(5): add("Black Duo", 90000 + n, d * D + 4 * H + n * 900, True)
# day 2: five read copies at 1.5M, ten times the item's middle price (pricey: kept out of typical)
for n in range(5): add("Black Duo", 1500000 + n, 2 * D + 5 * H + n * 600, True, {"WDEF": BW})
for d in range(4):
    for n in range(5): add("Mana Elixir", 1000 + d * 20, d * D + 4 * H + n * 900, True)
for n in range(6): add("Mana Elixir", 1500, 5 * D + 4 * H + n * 900, False)
SS = dict([x for x in json.load(open(root + "/data/itemdb.json"))["items"] if x[0] == "Steel Slain"][0][-1], UP=0)   # read, clean: the card has a grade for them
for d in range(4):
    for n in range(4): add("Steel Slain", 500000 + d * 90000 + n * 1000, d * D + 2 * H + n * 900, False, SS)
    for n in range(3): add("Bazlud", 40000 + n * 100, d * D + 2 * H + n * 900, True)
    for n in range(5): add("Bazlud", 60000 + n * 100, d * D + 4 * H + n * 900, False)
for n in range(2): add("Steel Slain", 450000 + n, (n + 1) * D + 6 * H, True, SS)
for d in (4, 5, 6):
    for n in range(2): add("Cromi", 100000 + n * 100, d * D + 2 * H + n * 900, True)
for n in range(6): add("Cromi", 200000 + n * 100, 2 * H + n * 900, False)
for n in range(180): add("Red Potion", 50, 5 * H + n * 300, True)
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows[j::3]} for j, w in enumerate(("Alpha", "Bravo", "Charlie"))],
          open(live + "/data/inbox.json", "w"))
out = tempfile.mkdtemp() + "/summary.json"
r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, out], capture_output=True, text=True, timeout=500)
try: b = {x["item"]: x for x in json.load(open(out))["rows"]}
except Exception: b = {}; print((r.stdout + r.stderr)[-400:])
ok("board built", bool(b))
wg, ls, me = b.get("Work Gloves") or {}, b.get("Black Duo") or {}, b.get("Mana Elixir") or {}
dayof = lambda ago: time.strftime("%a %b %d %Y", time.localtime(now - ago))
def days(row): return {time.strftime("%a %b %d %Y", time.localtime(t / 1000)): p for t, p in row.get("daily") or []}
ok("A0 Work Gloves headline clean ~2,000", wg.get("basis") == "clean" and 1800 <= (wg.get("typ") or 0) <= 2200, (wg.get("basis"), wg.get("typ")))
ok("A1 the asks-only day is not on the line", not any(40000 <= p <= 60000 for p in days(wg).values()) and len(days(wg)) >= 5, wg.get("daily"))
ok("A2 pricey copies are not on the line (day 1 = 2,000)", not any(p >= 100000 for p in days(wg).values()), wg.get("daily"))
ok("A3 every day of the line is clean (under 10,000)", all(p < 10000 for p in days(wg).values()), wg.get("daily"))
ok("B0 Black Duo headline hovered ~3,000", ls.get("basis") == "hovered" and 2800 <= (ls.get("typ") or 0) <= 3300, (ls.get("basis"), ls.get("typ")))
ok("B1 its line leaves out scrolled and unread copies", bool(ls.get("daily")) and all(2800 <= p <= 3300 for _, p in ls["daily"]), ls.get("daily"))
ok("B2 pricey read copies are not on the line", not any(p >= 100000 for _, p in ls.get("daily") or []), ls.get("daily"))
ok("C1 a potion's asks-only day is still on its line", any(abs(p - 1500) < 1 for p in days(me).values()), me.get("daily"))
ss, cr, bz = b.get("Steel Slain") or {}, b.get("Cromi") or {}, b.get("Bazlud") or {}
ok("E1 two sales: priced from asks, no line", ss.get("kind") == "ask" and ss.get("daily") == [], (ss.get("kind"), ss.get("typ"), ss.get("daily")))
ok("E2 old sales under today's asks: priced from asks, no line", cr.get("basis") == "asknow" and cr.get("daily") == [], (cr.get("basis"), cr.get("typ"), cr.get("daily")))
ok("F1 the line is the middle sale of each day", bz.get("kind") == "sale" and len(bz.get("daily") or []) >= 4 and all(40000 <= p <= 40200 for _, p in bz["daily"]), (bz.get("kind"), bz.get("basis"), bz.get("daily")))
if os.environ.get("KEEP_LIVE"): shutil.copytree(live, os.environ["KEEP_LIVE"], dirs_exist_ok=True)
shutil.rmtree(live, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
