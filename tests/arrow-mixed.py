"""Arrows sell one at a time and in bundles, and a sale whose count wasn't read can be either. Windia's five arrows sold both
ways name no price anywhere until that can be told: no advice, range, change, last or cheapest price, and the reason is said.
Any other arrow whose last 7 days of sales don't agree is only doubted (flagged, never a sure price). A made-up market through
the real board (tools/snapshot.py), the public files (tools/vault.py), the page builder (tools/itempages.py) and the browser.
Run: python3 tests/arrow-mixed.py  (exit 1 on any failure)"""
import sys, os, json, re, time, tempfile, shutil, subprocess, random
from playwright.sync_api import sync_playwright
root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")); fails = []
def ok(n, c, note=""):
    print(("ok   " if c else "FAIL ") + n + (" | " + str(note)[:400] if note and not c else ""), flush=True); c or fails.append(n)
items = json.load(open(root + "/data/itemdb.json"))["items"]
FIVE = ("Arrows for Bows", "Arrows for Crossbows", "Bronze Arrows for Bows", "Iron Arrows for Bows", "Iron Arrows for Crossbows")
AB, AC, BB, IB, IC = FIVE; BC, MC, AD = "Bronze Arrows for Crossbows", "Mithril Arrows for Crossbows", "Adamantium Arrows for Bows"
for i in FIVE + (BC, MC, AD, "Pet Food", "Red Potion"): assert any(r[0] == i for r in items), i
H = 3600; now = int(time.time()); D = tempfile.mkdtemp(); live = D + "/live"; os.makedirs(live + "/data"); shutil.copy(root + "/data/itemdb.json", live + "/data/itemdb.json")
# 437 and 433 are in no other number of this market: wherever they show, an arrow's price shows
SALES = {AB: [(437, 2 * H + n * 1800) for n in range(16)] + [(1 + n, 3 * H + n * 2000) for n in range(5)],     # both ways
         AC: [(437, 2 * H + n * 1800) for n in range(18)] + [(300, 30 * H + n * 1800) for n in range(8)],      # a week in which the sales agree and the price rose: still no price, no change
         BB: [(437, 2 * H + n * 1800) for n in range(12)] + [(2, 5 * 24 * H + n * 3000) for n in range(4)],
         IB: [(437, 2 * H + n * 1800) for n in range(6)], IC: [(437, 2 * H)],                                    # few sales, and a single one
         BC: [(433, 2 * H + n * 1800) for n in range(17)] + [(40, 3 * H + n * 2000) for n in range(3)],        # not one of the five, tenths 10.8 times apart: doubted
         MC: [(433, 2 * H + n * 1800) for n in range(17)] + [(45, 3 * H + n * 2000) for n in range(3)],        # 9.6 times apart: not doubted
         AD: [(2, 4 * H), (3, 5 * H), (500, 6 * H)],                                                           # three sales are enough
         "Pet Food": [(300 + n * 10, 2 * H + n * 1800) for n in range(16)] + [(1 + n, 3 * H + n * 2000) for n in range(5)]}   # the same mix, not an arrow
ASKS = {i: [(437, 1, 600), (435, 1, 900)] for i in FIVE}; ASKS[AC].append((43700, 100, 300)); ASKS[BC] = [(433, 1, 600)]   # one bundle whose size was read: 43,700 for 100
def world(name):
    z = name == "zenith"; rnd = random.Random(23); rows = []
    def add(i, p, ago, sold=True, q=1):
        k = len(rows); t = now - ago - k
        rows.append(dict({"s": "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize(), "i": i, "p": p, "q": q, "t": t, "fs": t, "so": sold, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1},
                         **dict({"ss": t} if sold else {}, **({"w": "Zenith"} if z else {}))))
    for i, v in SALES.items():
        for p, ago in v: add(i, p, ago)
    for i, v in ASKS.items():
        for p, q, ago in v: add(i, p, ago, False, q)
    for k in range(180): add("Red Potion", 50, 1800 + k * 30)   # everyday sales, so each scanner has a record
    json.dump([dict({"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4], "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows[j::3]}, **({"world": "Zenith"} if z else {}))
               for j, w in enumerate(("Alpha", "Bravo", "Charlie"))], open(live + "/data/inbox%s.json" % ("-zenith" if z else ""), "w"))
    o = D + "/" + name; os.makedirs(o)
    r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, o + "/summary.json"], env=dict(os.environ, SNAP_OUT=o + "/snap.json", SNAP_WORLD="zenith" if z else ""), capture_output=True, text=True, timeout=400)
    try: return {x["item"]: x for x in json.load(open(o + "/summary.json"))["rows"]}, json.load(open(o + "/summary-public.json" if not z else o + "/summary-zenith-public.json" if os.path.isfile(o + "/summary-zenith-public.json") else o + "/summary-public.json")), json.load(open("%s/prices-%s.json" % (o, name))), open(o + "/snap.json").read()
    except Exception as e: print(repr(e), (r.stdout + r.stderr)[-600:], os.listdir(o)); sys.exit(1)
S, PUB, P, board = world("windia"); SZ, PUBZ, PZ, boardz = world("zenith")
DOUBT = "Sold one at a time and in bundles"
sure = lambda x: x.get("kind") == "sale" and not x.get("check") and x.get("conf") != "lead" and (x.get("salesN") or 0) >= 3
doubt = lambda x: any(str(f).startswith(DOUBT) for f in x.get("flags") or [])
for i in FIVE:
    x = S.get(i) or {}
    ok("A %s: no range, change, last or cheapest price, never sure, its sales still counted" % i, x.get("mix") == 1 and x.get("check") is True and not any(x.get(k) for k in ("lo", "hi", "best", "last3", "daily", "v2", "typOld", "bestS", "stk")) and not any(x.get("mv") or []) and (x.get("deal") or 0) <= 0
       and x.get("salesN") == len(SALES[i]), x)
    for what, j in (("summary", PUB), ("price file", P)):
        y = next((r for r in j["rows"] if r["item"] == i), {}); ok("B %s: the public %s says so and holds no price" % (i, what), y.get("mix") == 1 and "typ" not in y and not any(y.get(k) for k in ("lo", "hi", "best", "v2", "v2p", "daily", "last3", "typHead", "typOld", "bestS", "vol")) and not any(y.get("mv") or []) and (y.get("move") or 0) <= 0, y)
ok("A the private summary keeps the worked out price, for the members' head start", S[AC].get("typ") == 437, S[AC])
ok("C another arrow whose sales don't agree is doubted and keeps its price on the page", doubt(S[BC]) and not sure(S[BC]) and S[BC]["typ"] == 433 and not S[BC].get("mix"), S[BC])
ok("C just under 10 times: no doubt", sure(S[MC]) and not doubt(S[MC]), S[MC]); ok("C three sales are enough for the doubt", doubt(S[AD]), S[AD])
ok("C another item with the same sales is not touched", not doubt(S["Pet Food"]) and not S["Pet Food"].get("mix"), S["Pet Food"])
ok("C Zenith's arrows keep their price, name no change like every arrow, and are doubted only where sales don't agree", not any(v is not None for v in SZ[AC].get("mv") or []) and not any(x.get("mix") for x in SZ.values()) and sure(SZ[AC]) and SZ[AC]["typ"] == 437 and doubt(SZ[AB]), (SZ[AC], SZ[AB]))
# the pages, built from the public file in a copy, because the builder keeps records beside its tools
w = D + "/w"; shutil.copytree(root + "/tools", w + "/tools"); shutil.copytree(root + "/data", w + "/data"); os.makedirs(D + "/pages/item")
for f in os.listdir(root):
    if f not in ("tools", "data", ".git"): os.symlink(root + "/" + f, w + "/" + f)
json.dump(PUB, open(D + "/pub.json", "w")); json.dump(PUBZ, open(D + "/z.json", "w")); MOB = "Blue Snail"
json.dump({"ids": {i: next(r[1] for r in items if r[0] == i) for i in SALES}, "items": {i: {"d": [[MOB, 2, 5.0, 100, "", 0, 3]]} for i in (AC, MC)}}, open(D + "/guide.json", "w"))
json.dump({"maps": {}, "mobs": {MOB: {"id": 3, "lv": 2, "hp": 51, "exp": 4, "atk": 5, "matk": 0, "acc": 39, "eva": 0, "wdef": 0, "mdef": 0, "kb": 1, "weak": "", "resist": "", "elem": "", "undead": False, "boss": False, "meso": [6, 7, 65, "wiki", 105]}}}, open(D + "/world.json", "w"))
b = subprocess.run([sys.executable, w + "/tools/itempages.py", D + "/pub.json", D + "/pages", D + "/guide.json", D + "/world.json", root + "/assets/training-notes.json", D + "/z.json"], cwd=w, capture_output=True, text=True, timeout=400)
slug = lambda i: re.sub(r"[^a-z0-9]+", "-", i.lower()).strip("-"); rd = lambda f: open(D + "/pages/" + f, encoding="utf-8").read() if os.path.isfile(D + "/pages/" + f) else ""
if not rd("item/red-potion/index.html"): print((b.stdout + b.stderr)[-900:])
WHY = "most scans can't tell which"; sm = rd("sitemap.xml"); text = lambda h: re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", h)).replace("&#x27;", "'")
for i in FIVE:
    h, c = rd("item/%s/index.html" % slug(i)), rd("c/%s/index.html" % slug(i))
    ok("D %s: its page says why, names no price, and stays in search" % i, "No clear price" in h and WHY in text(h) and re.search(r"Sales seen\s+%d " % len(SALES[i]), text(h)) and not re.search("43[57]", text(re.sub(r'(?s)<section[^>]*data-tab="Zenith".*?</section>', "", h)) + c) and ("437" in text(h) or i != AC) and "noindex" not in h and "/item/%s/<" % slug(i) in sm, text(h)[:300])
ok("D the priced list leaves the five out and keeps the others", rd("items/index.html") and not any("/item/%s/" % slug(i) in rd("items/index.html") for i in FIVE) and "/item/%s/" % slug(MC) in rd("items/index.html"))
mr = lambda i: text((re.search(r"<tr>(?:(?!</tr>).)*?>%s</a>(?:(?!</tr>).)*</tr>" % re.escape(i), rd("monster/blue-snail/index.html"), re.S) or [""])[0])
ok("D a monster's drops: no clear price for one of the five, a price for the others", "no clear price" in mr(AC) and not re.search("43[57]", mr(AC)) and "433" in mr(MC), (mr(AC), mr(MC)))
star = "import sys, runpy; sys.path[:0] = [%r, %r]; import gwpage as G; G.LIVE = %r; import starspage as s; s.ROOT = %r; s.build()" % (root + "/builds/tools", root + "/tools", "file://" + D + "/", D + "/pages")
json.dump(PUB, open(D + "/summary-public.json", "w")); json.dump({"items": {}}, open(D + "/itemguide.json", "w")); os.makedirs(D + "/pages/builds"); shutil.copytree(root + "/builds/data", D + "/pages/builds/data")
q = subprocess.run([sys.executable, "-c", star], capture_output=True, text=True, timeout=120); st = rd("items/stars/index.html")
def strow(i): return text((re.search(r"<tr[^>]*>(?:(?!</tr>).)*?<span>%s(?:<span|</span>)(?:(?!</tr>).)*</tr>" % re.escape(i), st, re.S) or [""])[0])
ok("D the stars and arrows page: no price for the five, one for the others", all("No clear price" in strow(i) and not re.search("43[57]", strow(i)) for i in FIVE) and "433K" in strow(MC).replace(",000", "K"), [strow(i) for i in (AB, MC)] + [q.stderr[-300:]])
CORS = {"Access-Control-Allow-Origin": "https://maplefm.test", "Access-Control-Allow-Credentials": "true"}; CT = {"html": "text/html", "json": "application/json", "js": "application/javascript", "css": "text/css"}
MODE = {"snap": True}
def answer(route, req):
    u = req.url.split("?")[0].split("#")[0]; z = "enith" in req.url; J = lambda b: route.fulfill(status=200, content_type="application/json", headers=dict(CORS, **{"Access-Control-Allow-Origin": "*"} if "raw." in u else {}), body=b)
    if u.endswith("/data/snap"): return J(boardz if z else board) if MODE["snap"] else route.abort()
    if u.endswith("/data/snap-status"): return J(json.dumps({"at": json.loads(board)["at"], "board": 0}))
    if "/data/prices-" in u: return J(json.dumps(PZ if z else P))
    if re.search(r"/data/summary(-zenith)?-public\.json$", u): return J(json.dumps(PUBZ if z else PUB))
    if re.search(r"maplefm\.test/item/[a-z-]+/$", u): return route.fulfill(status=200, content_type="text/html", body=rd(u[21:] + "index.html"))
    f = os.path.join(root, u[21:] or "index.html") if u.startswith("https://maplefm.test/") else live + u[u.index("/live/") + 5:] if "/live/" in u else ""
    if f and os.path.isfile(f): return route.fulfill(status=200, content_type=CT.get(f.rsplit(".", 1)[-1], "application/octet-stream"), body=open(f, "rb").read())
    route.fulfill(status=404, body="") if f else route.abort()
CARD = "n => { var ip = document.querySelector('#ip'), t = ip && ip.dataset.item === n && ip.querySelector('.ih') && ip.innerText; return t || null; }"
BAD = re.compile(r"43[57]|sells for|list at|good buy|cheapest|last sold|typical \d|▲|▼", re.I)
with sync_playwright() as p:
    br = None
    for kw in ({"channel": "chrome"}, {}):
        try: br = p.chromium.launch(proxy={"server": "http://127.0.0.1:9"}, **kw); break
        except Exception as e: print("launch", str(e)[:100])
    for phone in (False, True):
        k = "phone" if phone else "desktop"; c = br.new_context(viewport={"width": 390 if phone else 1400, "height": 900}, is_mobile=phone, has_touch=phone); pg = c.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.route("**/*", answer)
        pg.goto("https://maplefm.test/index.html", wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000)
        row = lambda i: pg.evaluate("n => { var r = [].filter.call(document.querySelectorAll('#tb tr, .row, tr'), e => e.innerText.indexOf(n) >= 0 && (e.innerText.split(n)[0].trim() === '') ); return r.length ? r.map(e => e.innerText).join(' / ') : ''; }", i)
        pg.evaluate("L => L.forEach(n => { var i = fmD().byName[n]; i.bids = [{ i: n, s: 'Testbuyer', u: 777, p: 777, q: 1, n: 0, t: Date.now() - 36e5, b: true, chat: true }]; })", list(FIVE) + [MC])   # a buyer's offer read in chat: for one, or for a bundle?
        bids = lambda: pg.evaluate("() => { var f = document.querySelector('#ip .morew .cfb'); if (f && f.getAttribute('aria-expanded') !== 'true') f.click(); }") or pg.wait_for_timeout(250) or pg.evaluate("() => [].map.call(document.querySelectorAll('#ip .bids'), e => e.textContent).join(' / ')")
        for i in FIVE:
            pg.evaluate("n => { location.hash = '#item=' + encodeURIComponent(n); }", i); t = pg.wait_for_function(CARD, arg=i, timeout=15000).json_value(); pg.wait_for_timeout(150)
            t = pg.evaluate(CARD, i); tab = pg.locator("#ip").get_by_text("Recent sales").first
            if tab.is_visible(): tab.click(); pg.wait_for_timeout(150); t += pg.evaluate(CARD, i)
            ok("E %s, %s: the card says why and shows no price, advice, last or cheapest" % (k, i), "No clear price" in t and WHY in t and not BAD.search(t), (BAD.search(t), t[:300]))
            ok("E %s, %s: no highest offer either" % (k, i), bids() == "", bids())
            if i == AC: ok("E %s: a bundle whose size was read shows its price and its size" % k, re.search(r"43[.,]7\w*\s+for 100", t), t[300:900])
        pg.evaluate("n => { location.hash = '#item=' + encodeURIComponent(n); }", MC); t = pg.wait_for_function(CARD, arg=MC, timeout=15000).json_value()
        ok("E %s: an arrow whose sales agree keeps its price" % k, "433" in t and "No clear price" not in t and "777" in bids(), (t[:300], bids()))
        lk = pg.evaluate("n => { location.hash = '#item=' + encodeURIComponent(n); return new Promise(d => setTimeout(() => d([].map.call([].filter.call(document.querySelectorAll('#ip a'), a => a.getAttribute('href') && a.getAttribute('href').indexOf('/item/') === 0), a => a.getAttribute('href') + ' ' + a.textContent)), 900)); }", AB)
        ok("E %s: the card still leads to its page, without promising a price history" % k, any("/item/%s/" % slug(AB) in x for x in lk) and not any("price history" in x for x in lk), lk)
        pic = pg.evaluate("n => { var d = fmD(); return d.list.filter(i => d && i.mix).length }", AB); ok("E %s: exactly the five are marked" % k, pic == 5, pic)
        pg.goto("https://maplefm.test/index.html?q=arrows%20for", wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000); pg.wait_for_timeout(700)
        t = pg.evaluate("() => document.body.innerText"); ok("E %s: the list and the search box name no price for them" % k, t.count("No clear price") >= 5 and not re.search(r"43[57]", t), t[:500])
        if not phone:
            h = ""
            for _ in range(20):   # the list may be drawn again while it loads: ask until the box stands
                h = pg.evaluate("n => { var r = document.querySelector('#rows tr[data-item=\"' + n + '\"]'), h = document.querySelector('#hov'); if (r && (!h || h.hidden)) r.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); return h && !h.hidden ? h.innerText : ''; }", BB)
                if h: break
                pg.wait_for_timeout(400)
            ok("E the box that opens over a row says why and names no price", "No clear price" in h and WHY in h and "Sales seen" in h and not BAD.search(h), h)
        box = pg.locator("input[type=search]:visible").first; box.click(); box.fill(""); box.type("iron arrows", delay=30); pg.wait_for_timeout(900); t = pg.evaluate("n => { var r = [].filter.call(document.querySelectorAll('body *'), e => e.children.length < 6 && e.offsetParent && e.innerText && e.innerText.trim().indexOf(n) === 0 && !e.closest('tr') && e.innerText.length < 80).map(e => e.innerText.replace(/\\s+/g, ' ')); return r.join(' / '); }", IB)
        ok("E %s: the search box says there is no clear price" % k, "No clear price" in t and "typical" not in t, t[:300])
        names = lambda: pg.evaluate("() => [].map.call(document.querySelectorAll('#rows tr[data-item], .rowg tr[data-item]'), e => e.dataset.item)")
        pg.goto("https://maplefm.test/index.html", wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000); pg.wait_for_timeout(700)
        for lab in ("Lowest Price", "Highest Price"):
            pg.get_by_text("Sort & Filter").first.click(); pg.wait_for_timeout(300)
            x = pg.get_by_text(lab, exact=True).first; x.click(); pg.wait_for_timeout(600); v = names(); pg.keyboard.press("Escape"); pg.wait_for_timeout(200)
            ok("E %s, %s: the five stand after everything that has a price" % (k, lab), len(v) >= 8 and [x in FIVE for x in v] == sorted(x in FIVE for x in v) and sum(x in FIVE for x in v) >= 4, v)
        for zw in (False, True):
            pg.goto("https://maplefm.test/item/%s/" % slug(AC) + ("?w=zenith" if zw else ""), wait_until="domcontentloaded"); pg.wait_for_timeout(1300)
            h = pg.evaluate("() => { var x = document.querySelector('section.head'); return x.innerText.replace(/\\s+/g, ' ') + ' | ' + x.querySelector('a.cta').getAttribute('href') + ' | ' + document.title; }")
            if zw: ok("E %s: its page gives a Zenith player Zenith's price and card, nothing of Windia's" % k, "437" in h and "No clear price" not in h and "w=zenith#item" in h and "in Zenith" in h and "· Windia" not in h and not pg.evaluate("() => document.querySelector('[data-tab=Zenith]')"), h)
            else: ok("E %s: its page tells a Windia player there is no clear price" % k, "No clear price" in h and WHY in h and "437" not in h, h)
        w2 = lambda i: {"t": now * 1000, "under": 900, "underT": "900", "uw": "Windia:900"}
        pg.evaluate("a => { Object.keys(a).forEach(k => localStorage.setItem(k, JSON.stringify(a[k]))); }", {"fm-watch": {AC: w2(AC), BC: w2(BC)}, "fm-under-seen": {}, "fm-sell": [{"i": i, "q": 100, "p": 0, "t": now * 1000, "w": "Windia"} for i in (AC, MC)]})
        pg.goto("https://maplefm.test/index.html?x=sell#selling", wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000); pg.wait_for_timeout(1200)
        seen = pg.evaluate("() => Object.keys(JSON.parse(localStorage.getItem('fm-under-seen') || '{}')).map(k => k.split('|')[0])"); ok("E %s: an alert by price is never raised for one of the five, and still is for others" % k, BC in seen and AC not in seen, seen)
        pg.evaluate("() => document.getElementById('tab-sell').click()"); pg.wait_for_timeout(600)
        sl = pg.evaluate("() => [...document.querySelectorAll('#sell-rows tr')].map(r => r.textContent)"); x = next((t for t in sl if t.find(AC) >= 0), ""); ok("E %s: the sell list doesn't say none are for sale" % k, x and "–" in x and "NoneNone" not in x and not re.search("43[57]", x), sl)
        pg.evaluate("() => document.getElementById('tab-pos').click()"); pg.wait_for_timeout(600)
        al = pg.evaluate("n => [...document.querySelectorAll('#watch-rows tr')].map(r => [r.dataset.item, !!r.querySelector('.under-in'), [...r.querySelectorAll('.tfd')].map(e => e.title).join('')])", 0); ok("E %s: the watchlist offers no alert by price for them and says why" % k, [x[1] for x in al if x[0] == AC] == [False] and any(WHY in x[2] for x in al if x[0] == AC) and [x[1] for x in al if x[0] == BC] == [True], al)
        ok("E %s: no errors" % k, not errs, errs[:2]); c.close()
    # before the finished board has loaded, the front page shows the public price file alone
    MODE["snap"] = False; c = br.new_context(viewport={"width": 1400, "height": 900}); pg = c.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.route("**/*", answer)
    pg.goto("https://maplefm.test/index.html#item=" + AC.replace(" ", "%20"), wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD()", timeout=60000); pg.wait_for_timeout(1500); t = pg.evaluate("() => document.body.innerText")
    ok("F from the public prices alone: the same words, no price", "No clear price" in t and not re.search(r"43[57]", t) and not errs, (errs[:2], t[:500])); c.close()
    MODE["snap"] = True; c = br.new_context(viewport={"width": 1400, "height": 900}); pg = c.new_page(); pg.route("**/*", answer); pg.goto("https://maplefm.test/index.html?w=zenith#item=" + AC.replace(" ", "%20"), wait_until="domcontentloaded")
    t = pg.wait_for_function(CARD, arg=AC, timeout=60000).json_value(); pg.wait_for_timeout(800); t = pg.evaluate(CARD, AC); ok("F a Zenith player still gets Zenith's price", "437" in t and "No clear price" not in t, t[:300]); c.close(); br.close()
shutil.rmtree(D, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
