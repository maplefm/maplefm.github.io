"""Unread equipment sales never back a price they aren't in (Dec 20 2026). An equip priced clean or hovered rests on
copies whose stats were read; above that, assets/board.js counted the scanners and the confidence over every recent
sale, read or not. Squishy Shoes showed Verified by two scanners while one of them had only sales nobody hovered.
Runs the real price board (tools/snapshot.py) on a small made-up market and checks:
  1. a scanner whose sales of the item were all unread is not named behind its clean price, and Verified drops to Watched;
  2. the price itself is the same as with those unread sales left out entirely;
  3. when the second scanner's sales were read, the price stays Verified by both (the label isn't simply turned off).
Run: python3 tests/unread-backing.py   (needs Python Playwright and a Chromium, like tests/cutnames.py --board)"""
import json, os, shutil, subprocess, sys, tempfile, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)))
    if not cond: fails.append(name)
ITEM, CLEAN = "Squishy Shoes", {"WDEF": 18, "MDEF": 7, "STR": 1, "DEX": 1, "LUK": 1, "INT": 1, "SLOTS": 5, "UP": 0}
tmp = tempfile.mkdtemp()

def board(name, second):
    """second: 'unread' (B's shoe sales have no stats), 'read' (B's are read clean) or 'none' (B sold no shoes)"""
    live = os.path.join(tmp, name); os.makedirs(os.path.join(live, "data"))
    shutil.copy(os.path.join(ROOT, "data", "itemdb.json"), os.path.join(live, "data", "itemdb.json"))
    now = int(time.time()); k = [0]
    def row(seller, item, p, x=None, ago=3600):
        k[0] += 1
        r = {"s": seller, "i": item, "p": p, "q": 1, "t": now - ago - k[0] * 30, "r": "FM%d" % (k[0] % 20 + 1), "c": k[0] % 30 + 1, "fs": now - ago, "so": True, "ss": now - ago}
        if x: r["x"] = dict(x)
        return r
    docs = {}
    for w in ("Alpha", "Beta"):
        # 60 sales of something else each, so both are trusted scanners (TRUST_SALES is 50)
        docs[w] = [row("%sFill%d" % (w, n), "Red Potion", 50 + n) for n in range(60)]
    docs["Alpha"] += [row("ShoeA%d" % n, ITEM, 30000 + n * 500, CLEAN) for n in range(6)]
    if second != "none":
        docs["Beta"] += [row("ShoeB%d" % n, ITEM, 30000 + n * 400, CLEAN if second == "read" else None) for n in range(6)]
    day = time.strftime("%Y-%m-%d", time.gmtime(now)); at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now))
    out = [{"at": at, "src": "watcher-shop", "who": w, "inbox": w[:4].lower(), "day": day, "u": now, "ver": "2026.12.3.1", "rows": r} for w, r in docs.items()]
    json.dump(out, open(os.path.join(live, "data", "inbox.json"), "w"))
    o = os.path.join(tmp, name + "-summary.json")
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "snapshot.py"), ROOT, live, o], capture_output=True, text=True, timeout=400)
    ok("board built (" + name + ")", os.path.isfile(o), (r.stdout + r.stderr)[-300:])
    return {x["item"]: x for x in json.load(open(o))["rows"]}.get(ITEM) or {} if os.path.isfile(o) else {}

# the three boards build side by side: Smoke runs close to its time limit, so this test adds as little as it can
from concurrent.futures import ThreadPoolExecutor
with ThreadPoolExecutor(3) as ex: un, rd, no = ex.map(lambda a: board(*a), (("unread", "unread"), ("read", "read"), ("none", "none")))
ok("the shoes are priced clean from read copies", un.get("basis") == "clean" and un.get("typ", 0) > 0, (un.get("basis"), un.get("typ")))
ok("a scanner with only unread sales isn't named behind the clean price", un.get("typWho") == ["alpha"], un.get("typWho"))
ok("so the price is Watched, not Verified", un.get("conf") == "watched", un.get("conf"))
ok("the price is the same as with the unread sales left out", (un.get("typ"), un.get("lo"), un.get("hi")) == (no.get("typ"), no.get("lo"), no.get("hi")), ((un.get("typ"), un.get("lo"), un.get("hi")), (no.get("typ"), no.get("lo"), no.get("hi"))))
ok("and so is the confidence", un.get("conf") == no.get("conf") and un.get("typWho") == no.get("typWho"), (un.get("conf"), no.get("conf")))
ok("two scanners whose sales were read still make it Verified", rd.get("conf") == "verified" and sorted(rd.get("typWho") or []) == ["alpha", "beta"], (rd.get("conf"), rd.get("typWho")))
shutil.rmtree(tmp, ignore_errors=True)
print("%d failed" % len(fails) if fails else "all ok")
sys.exit(1 if fails else 0)
