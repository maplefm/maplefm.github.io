"""Chaos scrolls succeed 10% of the time, like Greater ones, so a 10% success rate in the hover says Greater OR Chaos
(Dec 25 2026: Chaos scrolls, 3-30x a Greater's price, were filed under Greater). Through the real board (tools/snapshot.py)
on a small made-up market, each case counted by the sales the board files under each tier:
 1. a listing read as "...Scroll: Chaos" with a 10% hover stays Chaos
 2. a cut-off tier with a 10% hover whose text names the tier ("...Scroll: Chaos") is Chaos
 3. a cut-off tier with a 10% hover and no tier word goes to the tier whose price it sits on: Chaos when priced like Chaos,
    Greater when priced like Greater
 4. a listing read as "...Scroll: Greater" with a 10% hover stays Greater
 5. a cut-off tier with no hover, priced like Chaos, joins Chaos
 6. a listing read as "...Scroll: Greater" whose hover names Chaos stays Greater (the hover may be the next row's),
    also where Chaos has too few sales for the price check to settle it
 7. a cut-off tier, 10%, priced like Chaos, stays Greater while Chaos has fewer than 3 sales to compare with
Run: python3 tests/scroll-chaos-tier.py  (exit 1 on any failure)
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
rnd = random.Random(11)   # made-up seller names far apart, so the board never takes two for one misread name
def seller(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
def add(item, p, ago, x=None, xt=None):
    global k; k += 1
    r = {"s": seller(), "i": item, "p": p, "q": 1, "t": now - ago - k, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1, "fs": now - ago - k, "so": True, "ss": now - ago - k}
    if x: r["x"] = x
    if xt: r["xt"] = xt
    rows.append(r)
BASES = ["Dagger Attack Scroll", "Hat Accuracy Scroll", "Cape LUK Scroll", "Shield DEF Scroll", "Bow Attack Scroll", "Cape DEX Scroll", "Cape INT Scroll"]
for b in BASES:
    assert b + ": Greater" in db and b + ": Chaos" in db, b
    for n in range(6):
        add(b + ": Greater", 40000 + n * 500, 7200 + n * 600)      # Greater around 40K
        if b not in ("Cape DEX Scroll", "Cape INT Scroll") or n < 2:
            add(b + ": Chaos", 400000 + n * 5000, 7300 + n * 600)  # Chaos around 400K (Cape DEX, Cape INT: only 2 sales)
TEN = {"SUCCESS": 10}
add("Dagger Attack Scroll: Chaos", 410000, 3000, TEN, ["Dagger Attack Scroll: Chaos", "Success rate: 10%, Attack +3"])           # 1
add("Hat Accuracy Scroll (tier cut off)", 41000, 3100, TEN, ["curacy Scroll: Chaos", "Improves Accuracy on hats.", "Success rate: 10%, Accuracy"])  # 2 (priced like Greater, the hover says Chaos)
add("Cape LUK Scroll (tier cut off)", 395000, 3200, TEN, ["Improves LUK on capes.", "Success rate: 10%, LUK"])                   # 3a priced like Chaos
add("Shield DEF Scroll (tier cut off)", 40500, 3300, TEN, ["Improves weapon def. on shields.", "Success rate: 10%"])             # 3b priced like Greater
add("Bow Attack Scroll: Greater", 41500, 3400, TEN, ["Bow Attack Scroll: Greater", "Success rate: 10%, Attack +3"])              # 4
add("Bow Attack Scroll (tier cut off)", 405000, 3500)                                                                              # 5 no hover, priced like Chaos
add("Cape DEX Scroll: Greater", 41200, 3600, TEN, ["DEX Scroll: Chaos", "Improves DEX on capes.", "Success rate: 10%, DEX"])      # 6 the hover names Chaos; with 2 Chaos sales the price check can't settle it
add("Cape INT Scroll (tier cut off)", 398000, 3700, TEN, ["Improves INT on capes.", "Success rate: 10%, INT"])                   # 7 Chaos has 2 sales only
for n in range(180):
    add("Red Potion", 50, 1800 + n * 30)                                                                                           # everyday sales, so each scanner has a record
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows[j::3]} for j, w in enumerate(("Alpha", "Bravo", "Charlie"))],
          open(os.path.join(live, "data", "inbox.json"), "w"))

out = os.path.join(tmp, "b", "summary.json"); os.makedirs(os.path.dirname(out))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "snapshot.py"), ROOT, live, out], capture_output=True, text=True, timeout=400)
summ = json.load(open(out)) if os.path.isfile(out) else {}
ok("board built", bool(summ.get("rows")), (r.stdout + r.stderr)[-300:])
got = {x["item"]: x.get("salesN") or 0 for x in summ.get("rows") or []}
def n(b, t): return got.get(b + ": " + t, 0)
ok("1. a listing read as Chaos with a 10% hover stays Chaos", n("Dagger Attack Scroll", "Chaos") == 7 and n("Dagger Attack Scroll", "Greater") == 6, (n("Dagger Attack Scroll", "Greater"), n("Dagger Attack Scroll", "Chaos")))
ok("2. a cut-off tier whose hover names Chaos is Chaos", n("Hat Accuracy Scroll", "Chaos") == 7 and n("Hat Accuracy Scroll", "Greater") == 6, (n("Hat Accuracy Scroll", "Greater"), n("Hat Accuracy Scroll", "Chaos")))
ok("3a. a cut-off tier, 10%, priced like Chaos, is Chaos", n("Cape LUK Scroll", "Chaos") == 7 and n("Cape LUK Scroll", "Greater") == 6, (n("Cape LUK Scroll", "Greater"), n("Cape LUK Scroll", "Chaos")))
ok("3b. a cut-off tier, 10%, priced like Greater, is Greater", n("Shield DEF Scroll", "Greater") == 7 and n("Shield DEF Scroll", "Chaos") == 6, (n("Shield DEF Scroll", "Greater"), n("Shield DEF Scroll", "Chaos")))
ok("4. a listing read as Greater with a 10% hover stays Greater", n("Bow Attack Scroll", "Greater") == 7, n("Bow Attack Scroll", "Greater"))
ok("5. a cut-off tier with no hover, priced like Chaos, joins Chaos", n("Bow Attack Scroll", "Chaos") == 7, n("Bow Attack Scroll", "Chaos"))
ok("6. a listing read as Greater whose hover names Chaos stays Greater", n("Cape DEX Scroll", "Greater") == 7 and n("Cape DEX Scroll", "Chaos") == 2, (n("Cape DEX Scroll", "Greater"), n("Cape DEX Scroll", "Chaos")))
ok("7. with under 3 Chaos sales to compare, a cut-off 10% tier stays Greater", n("Cape INT Scroll", "Greater") == 7 and n("Cape INT Scroll", "Chaos") == 2, (n("Cape INT Scroll", "Greater"), n("Cape INT Scroll", "Chaos")))
ok("no cut-off scroll rows left", not [x for x in got if "Scroll" in x and x.endswith("\u2026")], [x for x in got if x.endswith("\u2026")])
shutil.rmtree(tmp, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
