"""The board's doubt checks judge an equip priced from clean copies against clean copies, like with like. Work Gloves showed a right clean price of about 2,000 marked doubtful, because last week's figure mixed every
copy (+ATT pairs at 1M) and the streams, which can't read stats, see a mixed price. Through the real board
(tools/snapshot.py), made-up market:
 1. a clean-priced equip whose clean copies held steady is not doubted, though last week's mixed figure and the
    streams' are far off
 2. a clean-priced equip whose CLEAN price jumped over 2.5x in a week is still doubted (a misread that makes scrolled
    copies look clean is still caught by the week check)
 3. an item not priced from clean copies keeps the streams check: a potion the streams see at 3x is doubted
 4. a clean-priced equip with fewer than 3 clean copies last week keeps both old checks: first clean reads this week at
    100,000, last week only copies without read stats at 2,000, streams at 30,000 -- doubted by the week check and the
    streams check, as before
 5. the members' deal strip and its pings keep the doubt they had: a fresh half-price Work Gloves (item 1, not doubted
    any more), a dagger only the streams check doubted and a claw only the week check doubted are still listed there with
    "check" and never ping; a copy whose roll was not read stays out; a deal on a sure item pings. The same market is
    opened as a member (a test key swapped into the served script), and the pings are read from the browser's own list
Run: python3 tests/clean-price-check.py  (exit 1 on any failure)
"""
import sys, os, json, time, tempfile, shutil, subprocess, random
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)

tmp = tempfile.mkdtemp()
live = os.path.join(tmp, "live"); os.makedirs(os.path.join(live, "data"))
shutil.copy(os.path.join(ROOT, "data", "itemdb.json"), os.path.join(live, "data", "itemdb.json"))
DB = {x[0]: x for x in json.load(open(os.path.join(ROOT, "data", "itemdb.json")))["items"]}
for it in ("Work Gloves", "Brown Duo", "Mana Elixir", "Red Potion", "Bronze Helmet", "Bazlud", "Meba"): assert it in DB, it
now = int(time.time()); k = 0; H, D = 3600, 86400
rnd = random.Random(61)   # made-up seller names far apart, so the board never takes two for one misread name
def seller(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
docs = {"Alpha": [], "Bravo": [], "Charlie": [], "StreamOne": []}
def add(who, item, p, ago, sold=True, x=None):
    global k; k += 1
    r = {"s": seller(), "i": item, "p": p, "q": 1, "t": now - ago, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1, "fs": now - ago}
    if sold: r["so"] = True; r["ss"] = now - ago
    if x: r["x"] = x
    docs[who].append(r)
def clean(item):
    b = DB[item][-1]; return dict({s: v for s, v in b.items() if s != "SLOTS"}, SLOTS=b["SLOTS"], UP=0)
W3 = ("Alpha", "Bravo", "Charlie")
# 1. Work Gloves: clean ~2,000 this week and last week; last week also +ATT pairs at ~1M; streams see 100,000 now
for d in range(4):
    for n in range(4): add(W3[n % 3], "Work Gloves", 1900 + n * 50, d * D + 2 * H + n * 900, True, clean("Work Gloves"))
    for n in range(3): add("StreamOne", "Work Gloves", 100000 + n, d * D + 3 * H + n * 900)
for d in range(5, 10):
    for n in range(3): add(W3[n % 3], "Work Gloves", 1950 + n * 40, d * D + 2 * H + n * 900, True, clean("Work Gloves"))
    for n in range(8): add(W3[n % 3], "Work Gloves", 1000000 + n * 5000, d * D + 3 * H + n * 900, True, dict(clean("Work Gloves"), WATT=9 + n % 4, SLOTS=0, UP=5))
# 2. Brown Duo: clean 10,000 this week, clean 2,000 last week
for d in range(4):
    for n in range(4): add(W3[n % 3], "Brown Duo", 10000 + n * 100, d * D + 2 * H + n * 900, True, clean("Brown Duo"))
for d in range(5, 10):
    for n in range(4): add(W3[n % 3], "Brown Duo", 2000 + n * 40, d * D + 2 * H + n * 900, True, clean("Brown Duo"))
# 3. Mana Elixir: our scanners 1,000, the streams 3,000
for d in range(3):
    for n in range(4): add(W3[n % 3], "Mana Elixir", 1000 + n * 10, d * D + 2 * H + n * 900)
    for n in range(4): add("StreamOne", "Mana Elixir", 3000 + n * 10, d * D + 3 * H + n * 900)
# 4. Bronze Helmet: clean 100,000 this week; last week 2,000 with no stats read; streams 30,000
for d in range(3):
    for n in range(4): add(W3[n % 3], "Bronze Helmet", 100000 + n * 500, d * D + 2 * H + n * 900, True, clean("Bronze Helmet"))
    for n in range(4): add("StreamOne", "Bronze Helmet", 30000 + n * 100, d * D + 3 * H + n * 900)
for d in range(5, 10):
    for n in range(4): add(W3[n % 3], "Bronze Helmet", 2000 + n * 40, d * D + 2 * H + n * 900)
for n in range(180): add(W3[n % 3], "Red Potion", 50, 1800 + n * 30)   # everyday sales
# 5. fresh listings for the deal strip: a clean Work Gloves and a Red Potion, each at about half price; and two more
# clean-priced equips at half price, each doubted by one of the old checks alone: Bazlud by the streams (every copy last
# week was clean at today's price), Meba by last week's mixed copies (no stream sees it)
for it in ("Bazlud", "Meba"):
    for d in list(range(4)) + list(range(5, 10)):
        for n in range(3): add(W3[n % 3], it, 39000 + n * 800, d * D + 2 * H + n * 900, True, clean(it))
    if it == "Bazlud":
        for d in range(3):
            for n in range(4): add("StreamOne", it, 2000000 + n, d * D + 3 * H + n * 900)
    else:
        for d in range(5, 10):
            for n in range(8): add(W3[n % 3], it, 20000000 + n * 5000, d * D + 3 * H + n * 900)
    add("Alpha", it, 20000, 60, False, clean(it))
add("Alpha", "Work Gloves", 1000, 60, False, clean("Work Gloves"))
add("Bravo", "Red Potion", 25, 60, False)
add("Charlie", "Work Gloves", 900, 60, False, {"WDEF": 6})   # only its defense was read, not its roll
stamp = lambda: time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now))
out_docs = [{"at": stamp(), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4], "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": docs[w]} for w in W3]
out_docs.append({"at": stamp(), "src": "stream-shop", "by": "StreamOne", "who": "StreamOne", "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": docs["StreamOne"]})
json.dump(out_docs, open(os.path.join(live, "data", "inbox.json"), "w"))

out = os.path.join(tmp, "b", "summary.json"); os.makedirs(os.path.dirname(out))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "snapshot.py"), ROOT, live, out], capture_output=True, text=True, timeout=500)
summ = json.load(open(out)) if os.path.isfile(out) else {}
ok("board built", bool(summ.get("rows")), (r.stdout + r.stderr)[-300:])
got = {x["item"]: x for x in summ.get("rows") or []}
g = lambda i, f: (got.get(i) or {}).get(f)
ok("0. Work Gloves and Brown Duo are priced from clean copies", g("Work Gloves", "basis") == "clean" and g("Brown Duo", "basis") == "clean", (g("Work Gloves", "basis"), g("Work Gloves", "typ"), g("Brown Duo", "basis"), g("Brown Duo", "typ")))
ok("1. steady clean price: not doubted, though last week's mixed figure and the streams are far off", g("Work Gloves", "check") is False, (g("Work Gloves", "typ"), g("Work Gloves", "flags")))
ok("2. clean price jumped 5x in a week: still doubted, by the week check", g("Brown Duo", "check") is True and any("last week" in f for f in g("Brown Duo", "flags") or []), (g("Brown Duo", "typ"), g("Brown Duo", "flags")))
ok("3. a potion the streams see at 3x keeps the streams check", g("Mana Elixir", "check") is True and any("streams" in f for f in g("Mana Elixir", "flags") or []), (g("Mana Elixir", "typ"), g("Mana Elixir", "flags")))
fl = g("Bronze Helmet", "flags") or []
ok("4. fewer than 3 clean copies last week: both old checks still run", g("Bronze Helmet", "basis") == "clean" and g("Bronze Helmet", "check") is True and any("last week" in f for f in fl) and any("streams" in f for f in fl), (g("Bronze Helmet", "basis"), g("Bronze Helmet", "typ"), fl))

# 5. the same market opened as a member: what the deal strip lists, and what it pinged (fm-deal-seen, kept by the page)
import hashlib, re
from playwright.sync_api import sync_playwright
EQ = ["Work Gloves", "Bazlud", "Meba"]; KEY = "test-key"; HOST = "https://maplefm.test/"; CORS = {"Access-Control-Allow-Origin": HOST[:-1], "Access-Control-Allow-Credentials": "true"}
real = re.search(r'CLUB_HASH = "([0-9a-f]{64})"', open(os.path.join(ROOT, "assets", "board.js"), encoding="utf-8").read()).group(1)
def answer(route, req):
    u = req.url.split("?")[0]
    if u == "https://api.maplefm.gg/data/live":
        return route.fulfill(status=200, content_type="application/json", headers=CORS, body=json.dumps({"data/inbox.json": out_docs}))
    raw = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/"
    f = os.path.join(live, u[len(raw):]) if u.startswith(raw) else os.path.join(ROOT, u[len(HOST):] or "index.html") if u.startswith(HOST) else ""
    if not f: return route.abort()
    if not os.path.isfile(f): return route.fulfill(status=404, body="")
    body = open(f, "rb").read()
    if f.endswith("board.min.js"):
        assert real.encode() in body, "club key not found in the script"
        body, hits = re.subn(rb"(\.matches\s*\?\s*2\s*:\s*)3\b", rb"\g<1>9", body)   # room for every row, so the test sees them all
        assert hits == 1, "the strip's row limit not found"
        body = body.replace(real.encode(), hashlib.sha256(("maplefm-club:" + KEY).encode()).hexdigest().encode())
    route.fulfill(status=200, content_type={"html": "text/html", "json": "application/json", "js": "application/javascript", "css": "text/css"}.get(f.rsplit(".", 1)[-1], "application/octet-stream"), body=body)
strip = {}
with sync_playwright() as p:
    b = None
    for kw in ({"channel": "chrome"}, {}):          # as tools/snapshot.py: smoke has Chrome, not this Playwright's own Chromium
        try: b = p.chromium.launch(**kw); break
        except Exception as e: print("launch", kw, str(e)[:120])
    if b is None: print("FAIL no browser could start"); sys.exit(1)
    pg = b.new_page(); pg.route("**/*", answer)
    pg.add_init_script("try { localStorage.setItem('fm-club', '%s'); localStorage.setItem('fm-min-profit', '1'); } catch (e) {}" % KEY)
    pg.goto(HOST + "index.html", wait_until="domcontentloaded")
    try: pg.wait_for_function("window.fmQA && document.querySelector('#alert-list .alert-row:not(.more)')", timeout=120000)
    except Exception as e: print("strip", type(e).__name__)
    strip = pg.evaluate("""() => ({ hidden: document.getElementById("alert").hidden, rows: [...document.querySelectorAll("#alert-list .alert-row:not(.more)")].map((r) => [r.querySelector(".it").textContent, r.classList.contains("chk"), r.querySelector(".pc").textContent]),
      pinged: Object.keys(JSON.parse(localStorage.getItem("fm-deal-seen") || "{}")), doubted: """ + json.dumps(EQ) + """.map((n) => (window.fmQA.item(n) || {}).check) })""")
    b.close()
row = lambda i: next((r for r in strip["rows"] if r[0].startswith(i)), None)
gloves = [r for r in strip["rows"] if r[0].startswith("Work Gloves")]
ok("5a. the strip is up, and none of the three is doubted on this board", not strip["hidden"] and strip["doubted"] == [False, False, False], strip)
for it in EQ:
    ok("5b. the half-price %s is listed with check, as before" % it, bool(row(it)) and row(it)[1] is True and "misread" in row(it)[2], row(it))
ok("5c. none of them pings, and the deal on a sure item does", [k.split("|")[1] for k in strip["pinged"]] == ["Red Potion"], strip["pinged"])
ok("5d. a copy whose roll was not read stays out of the strip while the old doubt stands", len(gloves) == 1 and "+891" in gloves[0][2], gloves)
shutil.rmtree(tmp, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
