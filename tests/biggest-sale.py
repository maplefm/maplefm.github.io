"""The world pages' "Biggest sale" (Dec 24 2026): the biggest sale of the last 24 hours, and only of an item whose price
the board is sure of (the market report's rule, tools/report.py firm()). Through the real board (tools/snapshot.py) on a
small made-up market, then tools/itempages.py world_hub on what it published:
 1. a sure-priced item's sale today is the biggest sale, not a one-off robe seen sold at 55M (too few sales to be sure)
 2. a bigger sale of a sure-priced item from two days ago is not "the last 24 hours", and one at 20x its price is junk
 3. the page says "Biggest sale seen by scanners, last 24 hours" with that sale, and its question says only scanned sales count
 4. no such sale: the page says "None yet" in words, never a number
 5. a summary from before this rule (no bigH): the line is left out, never called today's
Run: python3 tests/biggest-sale.py  (exit 1 on any failure)
"""
import sys, os, json, time, tempfile, shutil, subprocess
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(ROOT, "tools"))
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)

tmp = tempfile.mkdtemp()
live = os.path.join(tmp, "live"); os.makedirs(os.path.join(live, "data"))
shutil.copy(os.path.join(ROOT, "data", "itemdb.json"), os.path.join(live, "data", "itemdb.json"))
now = int(time.time()); rows = []; k = 0
import random
rnd = random.Random(7)   # made-up seller names far apart, so the board never takes two for one misread name
def add(seller, item, p, ago, so=True, x=None):
    global k; k += 1
    r = {"s": seller, "i": item, "p": p, "q": 1, "t": now - ago - k, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1, "fs": now - ago - k}   # each its own shop spot
    if so: r["so"] = True; r["ss"] = now - ago - k
    if x: r["x"] = x
    rows.append(r)
for n in range(12):
    add("Bear%d" % n, "Zombie Teddy Bear", 3000000 + n * 20000, 3600 + n * 600)                # sure-priced, sold today
    add("OldBear%d" % n, "Zombie Teddy Bear", 3010000 + n * 20000, 2 * 86400 + n * 600)        # and earlier in the week
add("OldBig", "Zombie Teddy Bear", 9000000, 2 * 86400 + 7200)                                 # the week's biggest, two days ago
add("Robe0", "Blue Sauna Robe", 55000000, 5400)                                              # one robe seen sold at 55M today
add("Typo0", "Zombie Teddy Bear", 70000000, 4000)                                            # a sure item's sale at 20x its price: a misread
for n in range(6):                                                                            # a name cut off on screen ("Zombie Hunter\u2026": the mask or the hat)
    add("".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize(), "Zombie Hunter\u2026", 5000000 + n * 10000, 2000 + n * 200)
add("Rare1", "Octopus Leg", 40000000, 3000); add("Rare2", "Octopus Leg", 41000000, 3300)            # two sales only: too few for a sure price
for n in range(180):
    add("".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize(), "Red Potion", 50, 1800 + n * 30)                                         # everyday sales, so each scanner has a record (50+)
# three made-up scanners with 60 sales each, so the board trusts them and is sure of the bear's price
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows[j::3]} for j, w in enumerate(("Alpha", "Bravo", "Charlie"))],
          open(os.path.join(live, "data", "inbox.json"), "w"))

out = os.path.join(tmp, "b", "summary.json"); os.makedirs(os.path.dirname(out))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "snapshot.py"), ROOT, live, out], capture_output=True, text=True, timeout=400)
summ = json.load(open(out)) if os.path.isfile(out) else {}
ok("board built", bool(summ.get("rows")), (r.stdout + r.stderr)[-300:])
kpi = summ.get("kpi") or {}
cut = next((x for x in summ.get("rows") or [] if x.get("item", "").endswith("\u2026")), {})
ok("the test's cut-off name is a row the board is sure of, so only the cut-off rule keeps it out", cut.get("kind") == "sale" and cut.get("conf") != "lead" and not cut.get("check"), cut and {k: cut.get(k) for k in ("item", "kind", "conf", "check", "salesN")})
big = kpi.get("big") or {}
ok("the biggest sale is the sure-priced item's, today", big.get("i") == "Zombie Teddy Bear" and 3000000 <= (big.get("p") or 0) < 4000000, big)
ok("  not the one robe at 55M, whose price the board isn't sure of", big.get("i") != "Blue Sauna Robe", big)
ok("  not an item seen sold only twice", big.get("i") != "Octopus Leg", big)
ok("  not a name cut off on screen", not str(big.get("i") or "").endswith("\u2026"), big)
ok("  not the bigger sale from two days ago", big.get("p") != 9000000, big)
ok("  not a sale at 20x the item's price (the report's 5x junk rule)", big.get("p") != 70000000, big)
ok("the summary says which rule made it", kpi.get("bigH") == 24, kpi.get("bigH"))

import itempages
def hub(s):
    o = os.path.join(tmp, "o%d" % len(os.listdir(tmp))); os.makedirs(o)
    ids = {x["item"]: 1 for x in s.get("rows") or []}
    itempages.world_hub(o, "Windia", s, ids, {x: "x-%d" % j for j, x in enumerate(ids)}, "Dec 24", [])
    return open(os.path.join(o, "windia", "index.html"), encoding="utf-8").read()
h = hub(summ)
ok("the page says last 24 hours, with the sale", "Biggest sale seen by scanners, last 24 hours" in h and "Only sales our scanners saw happen are counted" in h and "Zombie Teddy Bear" in h and "Biggest sale today" not in h, h[h.find("Biggest"):h.find("Biggest") + 160])
ok("  and its question says the same", "biggest Windia sale our scanners saw in the last 24 hours?" in h and "sale today?" not in h)
none = dict(summ, kpi=dict(kpi, big=None))
h = hub(none)
ok("no such sale: says None yet, in words", "Biggest sale seen by scanners, last 24 hours</span><b>None yet</b>" in h and "Scanners saw no sale" in h and "None yet of an item whose price" in h, h[h.find("Biggest"):h.find("Biggest") + 160])
old = dict(summ, kpi={"big": {"i": "Blue Sauna Robe", "p": 55000000}, "sales": 9})
h = hub(old)
ok("an older summary: the line is left out, never called today's", "Biggest sale" not in h and "55,000,000" not in h and "55M" not in h)
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
