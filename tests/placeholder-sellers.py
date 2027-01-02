"""Open listings far over the NPC price (over 10,000 mesos and over 500x) are hidden as placeholders, unless the players' own
prices back them: 3 or more different sellers within 3x of the price, at most 3x the item's own median, and at most 3x the
median sale when one is known, and at most 10x the second cheapest seller (board.js sellersAgree). Through the real board (tools/snapshot.py), made-up market:
 1. a lamp an NPC buys for 10 that four sellers ask 30,000 to 50,000 for is on the board, priced from those asks, not sure
 2. two sellers at 9,999,999, one with two copies, agree with each other and stay hidden
 3. one seller with three copies stays hidden
 4. three sellers at 66,666 stay hidden when the item sold for 67
 5. one ask at 4x the others' price stays hidden, the others show
 6. three sellers at 20,000 stay hidden when most ask about 5,000
 7. three sellers ten times apart from each other don't back anyone
 8. two asks and one sale by a third seller are three sellers
 9. four placeholders outnumber three real asks near 300: they stay hidden and the price stays near 300
10. two at 30,000 and one at 9,000: the third is more than 3x under, so it backs nobody
11. a buyer's offer near two asks isn't a third seller
12. one odd ask at 500 doesn't hide four that agree at about 40,000
13. one shop whose name was read three ways (a letter off) at three prices is one seller, and stays hidden
14. and with two real others beside it there are three, and they show
15. what is made of asking prices is called that on the card, the bar and the front page's box, apart from the sales; an item
    priced from sales isn't
16. nor is a price made of the only 2 sales seen, with none for sale
Run: python3 tests/placeholder-sellers.py  (exit 1 on any failure)
"""
import sys, os, re, json, time, tempfile, shutil, subprocess, random
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)

DB = {r[0]: r for r in json.load(open(os.path.join(ROOT, "data", "itemdb.json")))["items"]}
NPC = {"Fairy Crystal Ball": 10, "Metal Trash Can": 10, "Potted Sunflower": 10, "Red No. 6": 50, "Jr. Balrog Horn": 500, "Metal Window": 10, "Sewing Machine": 100, "Anvil": 100, "Glowspore Tree": 10, "Metal Wall Light": 10, "Little Bug": 10, "Cherry Bed": 10, "Rustic Bed": 10, "Tomato Tree": 10}
for n, v in NPC.items(): assert DB[n][6] == v, (n, DB[n][6])
tmp = tempfile.mkdtemp(); live = os.path.join(tmp, "live"); os.makedirs(os.path.join(live, "data"))
shutil.copy(os.path.join(ROOT, "data", "itemdb.json"), os.path.join(live, "data", "itemdb.json"))
now = int(time.time()); rows = []; rnd = random.Random(73)
def seller(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
def add(item, p, sold=False, s=None, buyer=False, ago=0):
    k = len(rows); t = now - 1800 - k * 30 - ago
    r = {"s": s or seller(), "i": item, "p": p, "q": 1, "t": t, "r": "FM%d" % ((k // 30 + ago // 3600) % 22 + 1), "c": k % 30 + 1, "fs": t}
    if sold: r["so"] = True; r["ss"] = t
    if buyer: r["k"] = "b"
    rows.append(r)
for p in (30000, 38000, 42000, 50000): add("Fairy Crystal Ball", p)
two = seller(); add("Metal Trash Can", 9999999); add("Metal Trash Can", 9999999, s=two); add("Metal Trash Can", 9999998, s=two)
one = seller()
for p in (33333, 34999, 39999): add("Potted Sunflower", p, s=one)
for _ in range(3): add("Red No. 6", 66666)
add("Red No. 6", 67, True)
for p in (480000, 500000, 520000, 2000000): add("Jr. Balrog Horn", p)
for p in (4600, 4800, 5000, 5200): add("Metal Window", p)
for p in (20000, 20500, 21000): add("Metal Window", p)
for p in (60000, 600000, 6000000): add("Sewing Machine", p)
for p in (140000, 150000): add("Anvil", p)
add("Anvil", 100000, True)
for p in (300, 320, 350, 66666, 77777, 88888, 99999): add("Glowspore Tree", p)
for p in (9000, 30000, 30500): add("Metal Wall Light", p)
for p in (500, 40000, 42000, 45000, 48000): add("Cherry Bed", p)
for p in (12000, 13000): add("Little Bug", p)
add("Little Bug", 12500, buyer=True)
for n, p in (("Wintermaple", 21000), ("Wintermapke", 23000), ("Wintarmaple", 26000)): add("Rustic Bed", p, s=n, ago=p * 2 - 40000)   # hours apart, so nothing before this rule joins them
for n, p in (("Stonebrook", 31000), ("Stonebrock", 33000), (None, 35000), (None, 36000)): add("Tomato Tree", p, s=n)
add("Red Potion", 55); add("Oak Bench", 400, True); add("Oak Bench", 600, True); add("Fairy Crystal Ball", 31000, True); add("Fairy Crystal Ball", 33000, True)
for n in range(180): add("Red Potion", 50, True)   # everyday sales, so the scanners count
at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now))
json.dump([{"at": at, "src": "watcher-shop", "who": w, "inbox": w.lower()[:4], "day": at[:10], "u": now, "rows": rows[j::3]} for j, w in enumerate(("Alpha", "Bravo", "Charlie"))],
          open(os.path.join(live, "data", "inbox.json"), "w"))
out = os.path.join(tmp, "b", "summary.json"); os.makedirs(os.path.dirname(out))
snap = os.path.join(tmp, "snap.json"); r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "snapshot.py"), ROOT, live, out], env=dict(os.environ, SNAP_OUT=snap), capture_output=True, text=True, timeout=500)
summ = json.load(open(out)) if os.path.isfile(out) else {}
got = {x["item"]: x for x in summ.get("rows") or []}
ok("board built", "Red Potion" in got, "" if got else (r.stdout + r.stderr)[-300:])
g = lambda i: tuple((got.get(i) or {}).get(f) for f in ("n", "salesN", "typ", "kind"))
ok("1. four sellers agree: on the board at about 40,000, from asking prices", g("Fairy Crystal Ball")[0] == 6 and g("Fairy Crystal Ball")[1] == 2 and g("Fairy Crystal Ball")[2] == 40000 and g("Fairy Crystal Ball")[3] == "ask", g("Fairy Crystal Ball"))
ok("2. two sellers at 9,999,999 stay hidden", "Metal Trash Can" not in got, g("Metal Trash Can"))
ok("3. one seller's three copies stay hidden", "Potted Sunflower" not in got, g("Potted Sunflower"))
ok("4. three sellers at 66,666 stay hidden when it sold for 67", g("Red No. 6")[0] == 1 and g("Red No. 6")[2] == 67, g("Red No. 6"))
ok("5. the ask at 4x the others stays hidden, the other three show", g("Jr. Balrog Horn")[0] == 3 and g("Jr. Balrog Horn")[2] == 500000, g("Jr. Balrog Horn"))
ok("6. three at 20,000 stay hidden when most ask about 5,000", g("Metal Window")[0] == 4 and g("Metal Window")[2] == 4900, g("Metal Window"))
ok("7. prices ten times apart back no one", "Sewing Machine" not in got, g("Sewing Machine"))
ok("8. two asks and a sale by a third seller are three sellers", g("Anvil")[0] == 3 and g("Anvil")[1] == 1, g("Anvil"))
ok("9. a crowd of placeholders doesn't make the price", g("Glowspore Tree")[0] == 3 and g("Glowspore Tree")[2] == 320, g("Glowspore Tree"))
ok("10. a third seller more than 3x under backs nobody", g("Metal Wall Light")[0] == 1 and g("Metal Wall Light")[2] == 9000, g("Metal Wall Light"))
ok("11. a buyer isn't a seller: two asks stay hidden", not g("Little Bug")[2], g("Little Bug"))
ok("12. one odd low ask doesn't hide the four that agree", g("Cherry Bed")[0] == 5 and g("Cherry Bed")[2] == 42000, g("Cherry Bed"))
ok("13. one shop's name read three ways is one seller", "Rustic Bed" not in got, g("Rustic Bed"))
ok("14. with two real others there are three sellers", g("Tomato Tree")[0] == 4 and g("Tomato Tree")[2] == 34000, g("Tomato Tree"))
from playwright.sync_api import sync_playwright
board = open(snap).read(); CT = {"html": "text/html", "json": "application/json", "js": "application/javascript", "css": "text/css"}
CORS = {"Access-Control-Allow-Origin": "https://maplefm.test", "Access-Control-Allow-Credentials": "true"}
def answer(route, req):
    u = req.url.split("?")[0].split("#")[0]; J = lambda b: route.fulfill(status=200, content_type="application/json", headers=CORS, body=b)
    if u.endswith("/data/snap"): return J(board)
    if u.endswith("/data/snap-status"): return J(json.dumps({"at": json.loads(board)["at"], "board": 0}))
    f = os.path.join(ROOT, u[21:] or "index.html") if u.startswith("https://maplefm.test/") else os.path.join(live, u[u.index("/live/") + 6:]) if "/live/" in u else ""
    if f and os.path.isfile(f): return route.fulfill(status=200, content_type=CT.get(f.rsplit(".", 1)[-1], "application/octet-stream"), body=open(f, "rb").read())
    route.fulfill(status=404, body="") if f else route.abort()
with sync_playwright() as p:
    br = None
    for kw in ({"channel": "chrome"}, {}):
        try: br = p.chromium.launch(proxy={"server": "http://127.0.0.1:9"}, **kw); break
        except Exception as e: print("launch", str(e)[:100])
    for phone in (False, True):
        k = "phone" if phone else "computer"; c = br.new_context(viewport={"width": 390 if phone else 1400, "height": 900}, is_mobile=phone, has_touch=phone); pg = c.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.route("**/*", answer)
        pg.goto("https://maplefm.test/index.html", wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000); pg.wait_for_timeout(800)
        def box(i):
            l = pg.locator('#rows tr[data-item="%s"]' % i).first
            if not l.count(): return "no row"
            l.hover(); pg.wait_for_timeout(900); return pg.evaluate("() => { var e = document.querySelector('#fpeek'); return e && !e.hidden ? e.innerText.replace(/\\s+/g, ' ') : ''; }")
        if not phone:
            b = box("Fairy Crystal Ball"); ok("15. the front page's box: an asking price, apart from its 2 sales", "Asking price, too few sales yet" in b and "2 seen sold" in b and "Most ask" in b and "Typical" not in b and "sell for" not in b, b)
            b = box("Cherry Bed"); ok("15. the box, no sales at all", "Asking price, no sales seen yet" in b, b); b = box("Red Potion"); ok("15. the box, priced from sales", "Typical price" in b and "sking" not in b, b); pg.mouse.move(5, 5)
            pg.goto("https://maplefm.test/index.html", wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000); pg.wait_for_timeout(500)
            pg.evaluate("() => { var i = fmD().byName['Oak Bench'], c = document.querySelector('#f-low'); if (c && !c.checked) c.click(); }"); pg.wait_for_timeout(700)
            b = box("Oak Bench"); ok("16. the box, a price made of 2 sales with none for sale: never called an asking price", "From 2 sales, too few to be sure" in b and "Sold for" in b and "sking" not in b and "ask" not in b.replace("dots: sales and asks", ""), b); pg.mouse.move(5, 5)
        def card(i):
            pg.evaluate("n => { location.hash = '#item=' + encodeURIComponent(n); }", i)
            pg.wait_for_function("n => { var ip = document.querySelector('#ip'); return ip && ip.dataset.item === n && ip.querySelector('.ih'); }", arg=i, timeout=15000); pg.wait_for_timeout(300)
            return pg.evaluate("() => [document.querySelector('#ip').innerText.replace(/\\s+/g, ' '), [].map.call(document.querySelectorAll('#ip .namebar, .namebar, .nb'), e => e.textContent).join(' ')]")
        a, n = card("Fairy Crystal Ball"); ok("15. %s: the card calls it the typical asking price, with the last sale under its own name" % k, re.search("typical asking price", a, re.I) and re.search("last sold", a, re.I) and not re.search("typical(?! asking)", a, re.I), a[:500])
        ok("15. %s: 6 seen: 4 listings and 2 sales, each counted under its own name" % k, "4 listings" in a and "2 sales" in a, a[:200])
        more = lambda: pg.evaluate("() => { [].forEach.call(document.querySelectorAll('#ip .cfb'), f => { if (f.getAttribute('aria-expanded') !== 'true') f.click(); }); }") or pg.wait_for_timeout(300) or pg.evaluate("() => document.querySelector('#ip').textContent.replace(/\\s+/g, ' ') + ' ' + [].map.call(document.querySelectorAll('#ip [title]'), e => e.title).join(' ')")
        m = more(); ok("15. %s: under More stats and the chart too, nothing made of asks is a plain typical" % k, "middle of both by day" in m and "typical by day" not in m and not re.search("typical(?! asking)", m, re.I), re.findall("(?i).{40}typical(?! asking).{40}", m)[:3])
        a, n = card("Oak Bench"); m = more(); ok("16. %s: a price made of 2 sales isn't called an asking price anywhere on the card" % k, "the only 2 sales seen, too few to be sure" in m and "sking price" not in m, re.findall("(?i).{40}asking price.{40}", m)[:3] or m[:300])
        a, n = card("Red Potion"); n = pg.evaluate("() => (document.querySelector('.nbar') || { textContent: '' }).textContent"); ok("15. %s: an item priced from sales isn't called an asking price" % k, not re.search("asking price", a + n, re.I) and "Typical" in n, (n, a[:400]))
        ok("15. %s: no errors, nothing wider than the screen" % k, not errs and pg.evaluate("() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), errs[:2]); c.close()
    br.close()
shutil.rmtree(tmp, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
