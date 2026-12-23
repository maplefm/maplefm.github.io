"""A bundle size borrowed from the item's family (Dec 22 2026, board.js BUNDLE_KIN): a new
fashion crate whose "11" has never been read sold in stacks of 11 priced as one crate, so its typical was the price of
11. Runs the real board (tools/snapshot.py) on made-up scans, once with the switch off and once on
(board.js served in place of board.min.js, the switch set in a temporary copy). Run: python3 tests/bundle-kin.py"""
import json, os, re, subprocess, sys, tempfile, time
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
now = int(time.time()); rows = []
def row(i, s, q, p, k=0): rows.append({"s": s, "i": i, "p": p, "q": q, "t": now - 3600 - k * 60, "fs": now - 3600 - k * 60, "r": 1, "c": 1})
HOL, MYS, OUT, ONLYHI, NEAR = "Holiday Mystery Fashion Crate", "Mystery Fashion Crate", "Mystery BF Crate", "Black Friday Mystery Fashion Crate", "Halloween Mystery Fashion Crate"
# the new crate: 10 singles at 170K to 250K and 8 stacks of 11 read as "1 for" at 1.8M to 2.1M; never a count read
for k in range(10): row(HOL, "Sa%d" % k, 1, 170000 + k * 9000, k)
for k in range(8): row(HOL, "Sb%d" % k, 1, 1800000 + k * 40000, k)
row(HOL, "Sz", 1, 18888888); row(HOL, "Sx", 1, 19999999)                                # two joke prices on top: the singles are the lowest group
row(HOL, "Sy", 1, 620000)                                                                 # and an odd one between
# its sibling, whose 11 is read: the usual rule already learns it
for k in range(9): row(MYS, "Ma%d" % k, 11, 1100000 + k * 10000, k)
for k in range(5): row(MYS, "Mb%d" % k, 1, 95000 + k * 2000, k)
# outside the family, the same two groups: left alone
for k in range(10): row(OUT, "Ga%d" % k, 1, 50000 + k * 2000, k)
for k in range(8): row(OUT, "Gb%d" % k, 1, 600000 + k * 10000, k)
# a crate with only high prices (Zenith's Mystery crate, Dec 22): priced from its siblings' price each
for k in range(8): row(ONLYHI, "Oa%d" % k, 1, 1800000 + k * 30000, k)
row(ONLYHI, "Oz", 1, 19999999)                                     # a joke price over stacks: not a "stack of the stacks"
# a crate with two real singles and stacks: the singles stay, the stacks are divided
LITTLE = "Founder's Mystery Fashion Crate"
for k in range(2): row(LITTLE, "La%d" % k, 1, 190000 + k * 10000, k)
for k in range(3): row(LITTLE, "Lb%d" % k, 1, 1900000 + k * 50000, k)
# a crate whose two groups are 3 times apart, not about 11: left alone
for k in range(10): row(NEAR, "Na%d" % k, 1, 200000 + k * 5000, k)
for k in range(8): row(NEAR, "Nb%d" % k, 1, 600000 + k * 10000, k)
# 6 singles and only 2 stacks (Zenith's Holiday crate, Dec 22): its own singles set the price each
FEW = "Aurora Mystery Fashion Crate"
for k in range(6): row(FEW, "Fa%d" % k, 1, 180000 + k * 5000, k)
for k in range(2): row(FEW, "Fb%d" % k, 1, 2000000 + k * 50000, k)
live = tempfile.mkdtemp(); os.makedirs(live + "/data")
doc = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 60)), "src": "watcher-shop", "who": "Brann", "inbox": "aaaa", "day": "x", "u": 1, "rows": rows}]
json.dump(doc, open(live + "/data/inbox.json", "w"))
# Zenith (Dec 22): no count read at all. Its Holiday crate sells as singles, a sibling lists only stacks, and its Mystery
# crate has two listings at a stack's price
zrows, rows = rows, []
for k in range(6): row(HOL, "Zh%d" % k, 1, 175000 + k * 5000, k)
for k in range(5): row(ONLYHI, "Zb%d" % k, 1, 1900000 + k * 20000, k)
for k in range(2): row(MYS, "Zm%d" % k, 1, 1750000 + k * 5000, k)
# more stacks than singles, and two joke prices on top: the singles are the group under the LOWEST gap (under the widest,
# singles and stacks together, the "price each" would be a stack's)
for k in range(5): row(FEW, "Zf%d" % k, 1, 120000 + k * 2500, k)
for k in range(7): row(FEW, "Zg%d" % k, 1, 1320000 + k * 20000, k)
for k, p in enumerate((20000000, 21000000)): row(FEW, "Zj%d" % k, 1, p, k)
# a dearer sibling with its own singles (400K) and stacks of 11
for k in range(6): row(NEAR, "Zn%d" % k, 1, 400000 + k * 4000, k)
for k in range(2): row(NEAR, "Zo%d" % k, 1, 4400000 + k * 200000, k)
# groups 3 times apart, not about 11: not a singles-and-stacks split, so no price each of its own
for k in range(6): row(LITTLE, "Zl%d" % k, 1, 150000 + k * 2000, k)
for k in range(2): row(LITTLE, "Zk%d" % k, 1, 450000 + k * 20000, k)
# So the siblings' price each are 187.5K (Holiday, singles only), 125K (Aurora) and 410K (Halloween); the all-stacks
# Black Friday crate (1.94M) is left out, and the borrowed price each is their middle, 187.5K
zlive = tempfile.mkdtemp(); os.makedirs(zlive + "/data")
json.dump([dict(doc[0], rows=rows)], open(zlive + "/data/inbox-zenith.json", "w")); json.dump([], open(zlive + "/data/inbox.json", "w"))
rows = zrows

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

def board(on, zen=False):
    s = site(on)
    if not s: return None
    out = tempfile.mkdtemp() + "/summary.json"
    env = dict(os.environ, SNAP_WORLD="zenith" if zen else "")
    subprocess.run([sys.executable, root + "/tools/snapshot.py", s, zlive if zen else live, out], capture_output=True, text=True, timeout=600, env=env)
    try: return {x["item"]: x for x in json.load(open(out))["rows"]}
    except Exception: return None
fails = 0
def ok(n, cond, x=None):
    global fails
    print(("ok   " if cond else "FAIL ") + n + ("" if cond else " | " + json.dumps(x)[:300]), flush=True); fails += 0 if cond else 1
src = open(root + "/assets/board.js", encoding="utf-8").read()
ok("the switch is there (BUNDLE_KIN)", re.search(r"var BUNDLE_KIN = (true|false);", src) is not None)
off, on = board(False), board(True)
ok("both boards ran", off is not None and on is not None)
off, on = off or {}, on or {}
k = lambda b, i, f: (b.get(i) or {}).get(f) or 0
ok("off: the new crate keeps today's wrong price, pulled up by its stacks (the change does nothing while off)", k(off, HOL, "typ") >= 2 * max(1, k(on, HOL, "typ")) and k(off, HOL, "hi") >= 1500000, off.get(HOL))
ok("on: the new crate is priced per crate (under 300K)", 0 < k(on, HOL, "typ") < 300000, on.get(HOL))
ok("on: no listing of the new crate priced as one crate at a stack's price (highest under 300K, joke price aside)", 0 < k(on, HOL, "hi") < 300000, {f: (on.get(HOL) or {}).get(f) for f in ("lo", "hi", "best")})
ok("on: a single stays a single (the cheapest crate is a real 170K, not 170K / 11)", 150000 <= k(on, HOL, "best") <= 260000 if k(on, HOL, "best") else True, (on.get(HOL) or {}).get("best"))
ok("on: the sibling with its 11 read is as before", abs(k(on, MYS, "typ") - k(off, MYS, "typ")) <= 1 and 0 < k(on, MYS, "typ") < 150000, (off.get(MYS), on.get(MYS)))
ok("every test item is a real stackable item (else the board treats it as equipment and the case proves nothing)", all(((off.get(i) or {}).get("cat") or "") == "Cash" for i in (HOL, MYS, OUT, ONLYHI, NEAR, LITTLE, FEW)), {i: (off.get(i) or {}).get("cat") for i in (HOL, MYS, OUT, ONLYHI, NEAR, LITTLE, FEW)})
ok("on: an item outside the family is untouched", k(on, OUT, "typ") == k(off, OUT, "typ") and k(on, OUT, "hi") == k(off, OUT, "hi"), (off.get(OUT), on.get(OUT)))
ok("off: a crate with only stack prices shows a stack's price", k(off, ONLYHI, "typ") >= 1500000, off.get(ONLYHI))
ok("on: a crate with only stack prices is priced per crate from its siblings (under 300K)", 0 < k(on, ONLYHI, "typ") < 300000, on.get(ONLYHI))
ok("on: a crate with 2 singles and 3 stacks: per crate, and its cheapest is a real single", 0 < k(on, LITTLE, "typ") < 300000 and 150000 <= (k(on, LITTLE, "best") or 190000) <= 260000, on.get(LITTLE))
ok("on: 6 singles and 2 stacks: per crate, the singles stay", 0 < k(on, FEW, "hi") < 300000 and 170000 <= (k(on, FEW, "best") or 180000) <= 210000, on.get(FEW))
ok("on: a crate whose groups are 3x apart keeps its listings as singles (none divided)", k(on, NEAR, "hi") == k(off, NEAR, "hi") and k(on, NEAR, "lo") == k(off, NEAR, "lo"), (off.get(NEAR), on.get(NEAR)))
ok("on: the summary carries the borrowed bundle for phones and first visits (ub)", ((on.get(HOL) or {}).get("ub") or [0])[0] == 11, (on.get(HOL) or {}).get("ub"))
ok("off: no borrowed bundle in the summary", not (off.get(HOL) or {}).get("ub"), (off.get(HOL) or {}).get("ub"))
zoff, zon = board(False, True), board(True, True)
ok("Zenith boards ran", zoff is not None and zon is not None)
zoff, zon = zoff or {}, zon or {}
ok("Zenith off: the Mystery crate shows a stack's price", k(zoff, MYS, "typ") >= 1500000, zoff.get(MYS))
ok("Zenith on: the Mystery crate is priced per crate from its sibling's singles (140K to 180K)", 140000 <= k(zon, MYS, "typ") <= 180000, zon.get(MYS))
ok("Zenith on: the sibling that lists only stacks is priced per crate too", 0 < k(zon, ONLYHI, "typ") < 300000, zon.get(ONLYHI))
ok("Zenith on: the Holiday crate's singles stay singles", abs(k(zon, HOL, "typ") - k(zoff, HOL, "typ")) <= 1 and k(zon, HOL, "typ") >= 170000, (zoff.get(HOL), zon.get(HOL)))
ok("Zenith on: more stacks than singles, two joke prices: priced per crate (under 300K), singles found under the lowest gap", 0 < k(zon, FEW, "typ") < 300000 and ((zon.get(FEW) or {}).get("ub") or [0, 0])[1] < 140000, zon.get(FEW))
ok("Zenith on: groups 3x apart get no price each of their own (it is borrowed from the family: 187.5K)", 180000 <= ((zon.get(LITTLE) or {}).get("ub") or [0, 0])[1] <= 195000, (zon.get(LITTLE) or {}).get("ub"))
ok("Zenith on: the borrowed price each is the middle of the siblings' (187.5K), not their average (241K)", 180000 <= ((zon.get(MYS) or {}).get("ub") or [0, 0])[1] <= 195000, (zon.get(MYS) or {}).get("ub"))
ok("Zenith on: the size used is 11 (summary ub)", ((zon.get(MYS) or {}).get("ub") or [0])[0] == 11, (zon.get(MYS) or {}).get("ub"))
sys.exit(1 if fails else 0)
