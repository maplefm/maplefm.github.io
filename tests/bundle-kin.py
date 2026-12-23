"""Known bundle sizes (Dec 22 2026, board.js BUNDLE_KIN): fashion crates sell in stacks of 11, and a crate whose "11"
has never been read sold its stacks priced as one crate, so its typical was the price of 11. Runs the real board
(tools/snapshot.py) on made-up scans in five data sets, once with the switch off and once on (board.js served in place of
board.min.js, the switch set in a temporary copy). Run: python3 tests/bundle-kin.py"""
import json, os, re, subprocess, sys, tempfile, time
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
now = int(time.time()); rows = []
def row(i, s, q, p, k=0, so=0):
    r = {"s": s, "i": i, "p": p, "q": q, "t": now - 3600 - k * 60, "fs": now - 3600 - k * 60, "r": 1, "c": 1}
    if so: r["so"] = 1
    rows.append(r)
# the three crates whose size is known (KIN_SIZE), and real crates that are not on that list
HOL, MYS, BF = "Holiday Mystery Fashion Crate", "Mystery Fashion Crate", "Black Friday Mystery Fashion Crate"
OUT, NEAR, DEAR = "Mystery BF Crate", "Halloween Mystery Fashion Crate", "Aurora Mystery Fashion Crate"
def save(world_file):
    global rows
    d = tempfile.mkdtemp(); os.makedirs(d + "/data")
    doc = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 60)), "src": "watcher-shop", "who": "Brann", "inbox": "aaaa", "day": "x", "u": 1, "rows": rows}]
    json.dump(doc, open(d + "/data/" + world_file, "w"))
    if world_file != "inbox.json": json.dump([], open(d + "/data/inbox.json", "w"))
    rows = []
    return d

# W (Windia, Dec 22): the Holiday crate, never a count read: 10 singles, 8 stacks of 11 read as "1 for", one odd price
# between and two joke prices on top
for k in range(10): row(HOL, "Sa%d" % k, 1, 170000 + k * 9000, k)
for k in range(8): row(HOL, "Sb%d" % k, 1, 1800000 + k * 40000, k)
row(HOL, "Sy", 1, 620000); row(HOL, "Sz", 1, 18888888); row(HOL, "Sx", 1, 19999999)
for k in range(9): row(MYS, "Ma%d" % k, 11, 1100000 + k * 10000, k)        # its sibling, whose 11 is read: learned as usual
for k in range(5): row(MYS, "Mb%d" % k, 1, 95000 + k * 2000, k)
for k in range(8): row(BF, "Oa%d" % k, 1, 1800000 + k * 30000, k)          # only stacks, and a joke price over them
row(BF, "Oz", 1, 19999999)
for k in range(10): row(OUT, "Ga%d" % k, 1, 50000 + k * 2000, k)           # not a fashion crate: left alone
for k in range(8): row(OUT, "Gb%d" % k, 1, 600000 + k * 10000, k)
for k in range(10): row(NEAR, "Na%d" % k, 1, 200000 + k * 5000, k)         # a fashion crate whose size isn't known:
for k in range(8): row(NEAR, "Nb%d" % k, 1, 2200000 + k * 10000, k)        # left alone, even with two groups 11x apart
for k in range(6): row(DEAR, "Da%d" % k, 1, 950000 + k * 20000, k)         # a new crate that sells one at a time at 1M
W = save("inbox.json")
# Z (Zenith, Dec 22): no count read at all
for k in range(5): row(HOL, "Zj%d" % k, 1, 20000 + k * 2500, k)            # five joke prices far UNDER the singles,
for k in range(10): row(HOL, "Zs%d" % k, 1, 150000 + k * 10000, k)         # then real singles and stacks
for k in range(8): row(HOL, "Zt%d" % k, 1, 1800000 + k * 40000, k)
for k in range(5): row(BF, "Zf%d" % k, 1, 120000 + k * 2500, k)            # more stacks than singles, two jokes on top
for k in range(7): row(BF, "Zg%d" % k, 1, 1320000 + k * 20000, k)
for k, p in enumerate((20000000, 21000000)): row(BF, "Zx%d" % k, 1, p, k)
for k in range(3): row(MYS, "Zm%d" % k, 1, 1750000 + k * 5000, k)           # three listings at a stack's price and two
for k, p in enumerate((19300000, 19600000)): row(MYS, "Zn%d" % k, 1, p, k)  # jokes 11x over them: not its singles and stacks
Z = save("inbox-zenith.json")
# X (Windia): prices that don't say which listings are stacks
for k in range(9): row(MYS, "Xa%d" % k, 11, 1100000 + k * 10000, k)        # price each 100K, learned
for k in range(6): row(HOL, "Xh%d" % k, 1, 150000 + k * 2000, k)           # two groups 3x apart: not singles and stacks
for k in range(3): row(HOL, "Xi%d" % k, 1, 450000 + k * 20000, k)
for k in range(2): row(HOL, "Xj%d" % k, 1, 1650000 + k * 20000, k)         # and two stacks: still too much unexplained
for k in range(6): row(BF, "Xb%d" % k, 1, 400000 + k * 40000, k)            # one group, 4 to 6 times the sibling: a dearer
for k in range(4): row(BF, "Xc%d" % k, 1, 480000 + k * 10000, k, so=1)     # single or a cheap stack? 4 sales at about 500K
X = save("inbox.json")
# Y (Zenith): no count read, no crate with singles and stacks of its own: the cheapest one-group crate stands for singles
for k in range(6): row(BF, "Yb%d" % k, 1, 150000 + k * 5000, k)            # singles only
for k in range(2): row(MYS, "Ym%d" % k, 1, 1750000 + k * 5000, k)           # stacks only
for k, p in enumerate((1700000, 1750000, 18500000, 19200000)): row(HOL, "Yh%d" % k, 1, p, k)   # two stacks, two jokes 11x over
Y = save("inbox-zenith.json")
# V (Windia): joke prices under the singles where the crate's own split can't decide (case 2), and one seller's many prices
for k in range(9): row(MYS, "Va%d" % k, 11, 1100000 + k * 10000, k)        # price each 100K, learned
for k in range(5): row(HOL, "Vj%d" % k, 1, 20000 + k * 2500, k)            # five jokes from five sellers,
for k in range(3): row(HOL, "Vs%d" % k, 1, 150000 + k * 10000, k)           # three real singles, three stacks
for k in range(3): row(HOL, "Vt%d" % k, 1, 1700000 + k * 100000, k)
for k in range(6): row(BF, "Vjoker", 1, 15000 + k * 3000, k)               # ONE seller posts six joke prices,
for k in range(4): row(BF, "Vb%d" % k, 1, 150000 + k * 6000, k)            # four real singles, three stacks
for k in range(3): row(BF, "Vc%d" % k, 1, 1700000 + k * 100000, k)
V = save("inbox.json")

def site(on):
    """a site folder of links to the checkout, with board.js (the switch set to on) served as board.min.js"""
    d = tempfile.mkdtemp()
    for e in os.listdir(root):
        if e not in (".git", "assets"): os.symlink(os.path.join(root, e), os.path.join(d, e))
    os.makedirs(d + "/assets")
    for e in os.listdir(root + "/assets"):
        if e != "board.min.js": os.symlink(os.path.join(root, "assets", e), os.path.join(d, "assets", e))
    src = open(root + "/assets/board.js", encoding="utf-8").read()
    set_ = re.sub(r"var BUNDLE_KIN = (true|false);", "var BUNDLE_KIN = %s;" % ("true" if on else "false"), src, count=1)
    open(d + "/assets/board.min.js", "w", encoding="utf-8").write(set_)
    return d if re.search(r"var BUNDLE_KIN = (true|false);", src) else None

def board(on, data, zen=False):
    s = site(on)
    if not s: return None
    out = tempfile.mkdtemp() + "/summary.json"
    env = dict(os.environ, SNAP_WORLD="zenith" if zen else "")
    subprocess.run([sys.executable, root + "/tools/snapshot.py", s, data, out], capture_output=True, text=True, timeout=600, env=env)
    try: return {x["item"]: x for x in json.load(open(out))["rows"]}
    except Exception: return None
fails = 0
def ok(n, cond, x=None):
    global fails
    print(("ok   " if cond else "FAIL ") + n + ("" if cond else " | " + json.dumps(x)[:300]), flush=True); fails += 0 if cond else 1
src = open(root + "/assets/board.js", encoding="utf-8").read()
ok("the switch is there (BUNDLE_KIN)", re.search(r"var BUNDLE_KIN = (true|false);", src) is not None)
k = lambda b, i, f: (b.get(i) or {}).get(f) or 0
ub = lambda b, i: (b.get(i) or {}).get("ub") or [0, 0]
def no_new_deal(name, off, on):
    # Mega Deals and the deal tags start at 25% under typical; a divided price must never make one that wasn't there
    bad = [i for i in (HOL, MYS, BF) if k(on, i, "deal") >= 0.25 and not (on.get(i) or {}).get("check") and k(off, i, "deal") < 0.25]
    ok(name + ": no new deal from a divided price", not bad, {i: (k(off, i, "deal"), k(on, i, "deal")) for i in bad})

off, on = board(False, W), board(True, W)
ok("W: both boards ran", off is not None and on is not None)
off, on = off or {}, on or {}
ok("every test item is a real stackable item (else the board treats it as equipment and the case proves nothing)", all(((off.get(i) or {}).get("cat") or "") == "Cash" for i in (HOL, MYS, BF, OUT, NEAR, DEAR)), {i: (off.get(i) or {}).get("cat") for i in (HOL, MYS, BF, OUT, NEAR, DEAR)})
ok("W off: the Holiday crate shows a stack's price (the change does nothing while off)", k(off, HOL, "typ") >= 2 * max(1, k(on, HOL, "typ")) and k(off, HOL, "hi") >= 1500000, off.get(HOL))
ok("W on: the Holiday crate is priced per crate (under 300K)", 0 < k(on, HOL, "typ") < 300000, on.get(HOL))
ok("W on: no Holiday listing priced as one crate at a stack's price (highest under 300K)", 0 < k(on, HOL, "hi") < 300000, {f: (on.get(HOL) or {}).get(f) for f in ("lo", "hi", "best")})
ok("W on: a single stays a single (the cheapest is a real 170K, not 170K / 11)", 150000 <= k(on, HOL, "best") <= 260000 if k(on, HOL, "best") else True, (on.get(HOL) or {}).get("best"))
ok("W on: the Mystery crate, its 11 read, is as before", abs(k(on, MYS, "typ") - k(off, MYS, "typ")) <= 1 and 0 < k(on, MYS, "typ") < 150000, (off.get(MYS), on.get(MYS)))
ok("W off: the Black Friday crate (only stacks) shows a stack's price", k(off, BF, "typ") >= 1500000, off.get(BF))
ok("W on: the Black Friday crate is priced per crate from its own stacks (under 300K)", 0 < k(on, BF, "typ") < 300000, on.get(BF))
for i, why in ((OUT, "not a fashion crate"), (NEAR, "a fashion crate whose size isn't known, with two groups 11x apart"), (DEAR, "a new crate selling one at a time at 1M")):
    ok("W on: %s is untouched (%s)" % (i, why), all(k(on, i, f) == k(off, i, f) for f in ("typ", "lo", "hi", "best")) and not (on.get(i) or {}).get("ub"), (off.get(i), on.get(i)))
ok("W on: the summary carries the bundle for phones and first visits (ub)", ub(on, HOL)[0] == 11, ub(on, HOL))
ok("W off: no borrowed bundle in the summary", not (off.get(HOL) or {}).get("ub"), (off.get(HOL) or {}).get("ub"))
ok("W on: nothing flagged unclear", not any((on.get(i) or {}).get("check") for i in (HOL, MYS, BF)), {i: (on.get(i) or {}).get("flags") for i in (HOL, MYS, BF)})
no_new_deal("W", off, on)

zoff, zon = board(False, Z, True), board(True, Z, True)
ok("Z: both boards ran", zoff is not None and zon is not None)
zoff, zon = zoff or {}, zon or {}
ok("Z on: five joke prices under the singles don't pass for the singles: Holiday priced per crate at its real singles (140K to 260K)", 140000 <= k(zon, HOL, "typ") <= 260000 and 140000 <= ub(zon, HOL)[1] <= 260000, (zon.get(HOL) or {}).get("typ"), )
ok("Z on: more stacks than singles, two jokes on top: Black Friday per crate, its singles found under the lowest gap", 0 < k(zon, BF, "typ") < 300000 and ub(zon, BF)[1] < 140000, zon.get(BF))
ok("Z off: the Mystery crate shows a stack's price", k(zoff, MYS, "typ") >= 1500000, zoff.get(MYS))
ok("Z on: the Mystery crate (stacks and jokes 11x over them) is priced per crate (140K to 180K)", 140000 <= k(zon, MYS, "typ") <= 180000, zon.get(MYS))
ok("Z on: the size used is 11", ub(zon, MYS)[0] == 11, ub(zon, MYS))
no_new_deal("Z", zoff, zon)

xoff, xon = board(False, X), board(True, X)
ok("X: both boards ran", xoff is not None and xon is not None)
xoff, xon = xoff or {}, xon or {}
ok("X on: two groups 3x apart and two stacks: no bundle, flagged for a check (no guess)", not (xon.get(HOL) or {}).get("ub") and (xon.get(HOL) or {}).get("check") is True, xon.get(HOL))
ok("X on: ...and its listings are as before", all(k(xon, HOL, f) == k(xoff, HOL, f) for f in ("typ", "lo", "hi", "best")), (xoff.get(HOL), xon.get(HOL)))
ok("X on: one group 4 to 6 times its sibling (single or stack?): no bundle, flagged for a check", not (xon.get(BF) or {}).get("ub") and (xon.get(BF) or {}).get("check") is True, xon.get(BF))
ok("X on: ...none of its listings divided", all(k(xon, BF, f) == k(xoff, BF, f) for f in ("typ", "lo", "hi", "best")), (xoff.get(BF), xon.get(BF)))
ok("X off: nothing flagged by this rule", not any("stacks of 11" in " ".join((xoff.get(i) or {}).get("flags") or []) for i in (HOL, BF)), {i: (xoff.get(i) or {}).get("flags") for i in (HOL, BF)})
no_new_deal("X", xoff, xon)

yoff, yon = board(False, Y, True), board(True, Y, True)
ok("Y: both boards ran", yoff is not None and yon is not None)
yoff, yon = yoff or {}, yon or {}
ok("Y off: the Mystery crate shows a stack's price", k(yoff, MYS, "typ") >= 1500000, yoff.get(MYS))
ok("Y on: only stacks, the Black Friday singles stand in: Mystery priced per crate (140K to 180K)", 140000 <= k(yon, MYS, "typ") <= 180000 and ub(yon, MYS)[0] == 11, yon.get(MYS))
ok("Y on: two stacks and two jokes over them: Holiday's price each from its stacks (140K to 180K), not 1.7M", 140000 <= ub(yon, HOL)[1] <= 180000, yon.get(HOL))
ok("Y on: the singles-only Black Friday crate is untouched", not (yon.get(BF) or {}).get("ub") and all(k(yon, BF, f) == k(yoff, BF, f) for f in ("typ", "lo", "hi", "best")), (yoff.get(BF), yon.get(BF)))
ok("Y on: nothing flagged unclear", not any((yon.get(i) or {}).get("check") for i in (HOL, MYS, BF)), {i: (yon.get(i) or {}).get("flags") for i in (HOL, MYS, BF)})
no_new_deal("Y", yoff, yon)
voff, von = board(False, V), board(True, V)
ok("V: both boards ran", voff is not None and von is not None)
voff, von = voff or {}, von or {}
ok("V on: five sellers' jokes under few singles: no bundle, flagged for a check (no price each from the jokes)", not (von.get(HOL) or {}).get("ub") and (von.get(HOL) or {}).get("check") is True, von.get(HOL))
ok("V on: ...and no real single read as a stack (listings as before)", all(k(von, HOL, f) == k(voff, HOL, f) for f in ("typ", "lo", "hi", "best")), (voff.get(HOL), von.get(HOL)))
ok("V on: one seller's six joke prices under the singles: no bundle, flagged for a check", not (von.get(BF) or {}).get("ub") and (von.get(BF) or {}).get("check") is True, von.get(BF))
ok("V on: ...no Black Friday listing read as a stack (listings as before)", all(k(von, BF, f) == k(voff, BF, f) for f in ("typ", "lo", "hi", "best")), (voff.get(BF), von.get(BF)))
no_new_deal("V", voff, von)
print("\n%d failed" % fails if fails else "\nall passed")
sys.exit(1 if fails else 0)
