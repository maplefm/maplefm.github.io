"""The board's tidied names (assets/board.js cleanName, canonAll) on a small made-up market, through the real board
(tools/snapshot.py), which seeds them from the last published data/names.json:
 1. a real item's own name is kept: "White Seal Pillow" is not read as a Scroll, "Rusty Screw" neither; a cut-off name
    that reads like a real item ("Snowman…") is still a cut-off name, never that item
 2. a published list made for a smaller item list is worked out again: an item a game update added ("Snowman Cape",
    once tidied into the "Snowman" pet before the list knew it) gets its own row and leaves the pet's price alone
 3. a published list for the same item list is reused while it is fresh, and worked out again once it is an hour old
Run: python3 tests/names-refresh.py  (exit 1 on any failure)
"""
import sys, os, re, json, time, tempfile, shutil, subprocess
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)

tmp = tempfile.mkdtemp()
live = os.path.join(tmp, "live"); os.makedirs(os.path.join(live, "data"))
shutil.copy(os.path.join(ROOT, "data", "itemdb.json"), os.path.join(live, "data", "itemdb.json"))
now = int(time.time()); rows = []; k = 0
def add(seller, item, p, so=False):
    global k; k += 1
    r = {"s": seller, "i": item, "p": p, "q": 1, "t": now - 3600 - k * 60, "r": "FM%d" % (k % 20 + 1), "c": k % 30 + 1, "fs": now - 3600}
    if so: r["so"] = True; r["ss"] = now - 3600
    rows.append(r)
for n in range(10):
    add("Pet%d" % n, "Snowman", 180000 + n * 1000, so=n < 7)            # the pet
    add("Cape%d" % n, "Snowman Cape", 640000 + n * 2000, so=n < 7)      # the cape, three times the pet's price
    add("Seal%d" % n, "White Seal Pillow", 2000000 + n * 10000, so=n < 7)
    add("Screw%d" % n, "Rusty Screw", 900 + n * 10, so=n < 7)
for n in range(3):
    add("Cut%d" % n, "Snowman\u2026", 650000 + n * 1000)            # a cut-off name that reads like the pet: not the pet's listing
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": "Alpha", "inbox": "alph",
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows}], open(os.path.join(live, "data", "inbox.json"), "w"))

def board(seed, tag):
    """the summary rows and the published names, with SEED as the last published names.json (None: no file)"""
    p = os.path.join(live, "data", "names.json")
    if seed is None:
        if os.path.exists(p): os.remove(p)
    else: json.dump(seed, open(p, "w"))
    out = os.path.join(tmp, tag, "summary.json"); os.makedirs(os.path.dirname(out))
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "snapshot.py"), ROOT, live, out], capture_output=True, text=True, timeout=400)
    if not os.path.isfile(out): ok(tag + ": board built", False, (r.stdout + r.stderr)[-300:]); return {}, {}
    nf = os.path.join(tmp, tag, "names.json")
    return {x["item"]: x for x in json.load(open(out))["rows"]}, (json.load(open(nf)) if os.path.isfile(nf) else {})

# 1 and the first build: no published names
by, names = board(None, "first")
ok("White Seal Pillow keeps its name and its row", (by.get("White Seal Pillow") or {}).get("typ", 0) >= 2000000 and not any("Scroll Pillow" in n for n in by), sorted(n for n in by if "Pillow" in n))
ok("Rusty Screw keeps its name and its row", 900 <= (by.get("Rusty Screw") or {}).get("typ", 0) < 1000, sorted(n for n in by if "Rusty" in n))
ok("Snowman Cape has its own row", (by.get("Snowman Cape") or {}).get("typ", 0) >= 640000, (by.get("Snowman Cape") or {}).get("typ"))
ok("the Snowman pet keeps its own price", 180000 <= (by.get("Snowman") or {}).get("typ", 0) < 200000, (by.get("Snowman") or {}).get("typ"))
cutn = names.get("cl", {}).get("Snowman\u2026") or {}
ok("a cut-off \"Snowman\u2026\" stays a cut-off name, never the pet", cutn.get("cut") is True and (names.get("out", {}).get("Snowman\u2026") or {}).get("n") != "Snowman" and (by.get("Snowman") or {}).get("n") == 10,
   (cutn, names.get("out", {}).get("Snowman\u2026"), (by.get("Snowman") or {}).get("n")))
ok("the published names say which item list and when they were worked out", names.get("db", 0) > 5000 and names.get("made", 0) > 0 and names.get("v") == int(re.search(r"var CLEANV = (\d+);", open(os.path.join(ROOT, "assets", "board.js")).read()).group(1)), {k: names.get(k) for k in ("v", "db", "made")})

# 2 a list from before the item list knew the cape: tidied into the pet. Same rules, smaller item list
if names:
    stale = dict(names, db=names["db"] - 2, made=int(time.time() * 1000), out=dict(names["out"], **{"Snowman Cape": {"n": "Snowman", "tl": False}}))
    by2, _ = board(stale, "stale")
    ok("a list made for a smaller item list is worked out again: the cape keeps its row", (by2.get("Snowman Cape") or {}).get("typ", 0) >= 640000, (by2.get("Snowman Cape") or {}).get("typ"))
    ok("  and the pet's price stays the pet's", 180000 <= (by2.get("Snowman") or {}).get("typ", 0) < 200000, (by2.get("Snowman") or {}).get("typ"))
    # 3 the same wrong entry in a list for this item list: reused while fresh (it is a cache), worked out again an hour on
    fresh = dict(stale, db=names["db"], made=int(time.time() * 1000))
    by3, _ = board(fresh, "fresh")
    ok("a fresh list for the same item list is reused: its wrong entry still keeps the cape's listings out of the cape's row", (by3.get("Snowman Cape") or {}).get("n", 0) < 10, (by3.get("Snowman Cape") or {}).get("n"))
    old = dict(fresh, made=int(time.time() * 1000) - 2 * 3600 * 1000)
    by4, n4 = board(old, "hour")
    ok("one two hours old is worked out again", (by4.get("Snowman Cape") or {}).get("typ", 0) >= 640000, (by4.get("Snowman Cape") or {}).get("typ"))
    ok("  and the published list then carries the new time", n4.get("made", 0) > old["made"] + 3600 * 1000, (n4.get("made"), old["made"]))
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
