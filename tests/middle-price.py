"""The line about the last three sales names their middle price, so it says so, and equipment leaves it out. Beside its price,
equipment counts sales of clean copies only. A made-up market through the real board (tools/snapshot.py), the public files
(tools/vault.py), the item pages (tools/itempages.py), the share pictures (tools/ogimages.py) and the browser.
Run: python3 tests/middle-price.py  (exit 1 on any failure)"""
import sys, os, json, re, time, tempfile, shutil, subprocess, random
from playwright.sync_api import sync_playwright
root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")); fails = []
def ok(n, c, note=""):
    print(("ok   " if c else "FAIL ") + n + (" | " + str(note)[:400] if note and not c else ""), flush=True); c or fails.append(n)
items = json.load(open(root + "/data/itemdb.json"))["items"]; WG, CP, GH, RP, SP, CS = "Work Gloves", "Crescent Polearm", "Green Headband", "Red Potion", "Pan Lid", "Claw Attack Scroll: Intermediate"
H = 3600; now = int(time.time()); D = tempfile.mkdtemp(); live = D + "/live"; os.makedirs(live + "/data"); shutil.copy(root + "/data/itemdb.json", live + "/data/itemdb.json")
g = lambda **k: dict({"WDEF": 2, "SLOTS": 5, "UP": 0}, **k); w = lambda a, s=7, u=0: {"ATT": a, "SLOTS": s, "UP": u}
SALES = {WG: [(1900 + n * 50, g()) for n in range(6)] + [(900000, g(CRIT=2))] * 3 + [(600000, g(ATT=2, SLOTS=4, UP=1))] * 4 + [(2000, None)] * 5,
         CP: [(11000 + n * 100, w(65)) for n in range(4)] + [(15000 + n * 100, w(67)) for n in range(3)] + [(150000, w(75, 0, 7))] * 3 + [(9900000, w(65))],   # the last one is no real price, so the clean count leaves it out
         GH: [(5000, None)] * 7, SP: [(7000, {"WDEF": 44, "SLOTS": 7, "UP": 0})] + [(7000, None)] * 6}
CLEAN = {WG: 6, CP: 7, GH: 0, SP: 1}
def world(name):
    z = name == "zenith"; rnd = random.Random(7); rows = []
    def add(i, p, ago, x=None):
        k = len(rows); t = now - ago
        rows.append(dict({"s": "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize(), "i": i, "p": p, "q": 1, "t": t, "fs": t, "so": True, "ss": t, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1}, **({"x": x} if x else {}), **({"w": "Zenith"} if z else {})))
    for i, v in SALES.items():
        for n, (p, x) in enumerate(v): add(i, p, 3 * H + n * 1500 + 7, x)
    for n, p in enumerate((70, 50, 54)): add(RP, p, 600 + n * 300)       # middle 54, average 58, and the newest is 70
    for n, p in enumerate((90000, 70000, 74000, 75000, 75000, 76000, 75000)): add(CS, p, 700 + n * 900)   # its last three: 74,000 in the middle, 78,000 on average
    for k in range(180): add(RP, 50, 3000 + k * 30)
    json.dump([dict({"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": n, "inbox": n.lower()[:4], "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows[j::3]}, **({"world": "Zenith"} if z else {}))
               for j, n in enumerate(("Alpha", "Bravo", "Charlie"))], open(live + "/data/inbox%s.json" % ("-zenith" if z else ""), "w"))
    o = D + "/" + name; os.makedirs(o)
    r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, o + "/summary.json"], env=dict(os.environ, SNAP_OUT=o + "/snap.json", SNAP_WORLD="zenith" if z else ""), capture_output=True, text=True, timeout=400)
    try: return {x["item"]: x for x in json.load(open(o + "/summary.json"))["rows"]}, json.load(open(o + "/summary-public.json" if not z else o + "/summary-zenith-public.json" if os.path.isfile(o + "/summary-zenith-public.json") else o + "/summary-public.json")), json.load(open("%s/prices-%s.json" % (o, name))), open(o + "/snap.json").read()
    except Exception as e: print(repr(e), (r.stdout + r.stderr)[-600:], os.listdir(o)); sys.exit(1)
S, PUB, P, board = world("windia"); SZ, PUBZ, PZ, boardz = world("zenith")
for n, s, pub, pr in (("Windia", S, PUB, P), ("Zenith", SZ, PUBZ, PZ)):
    for i, c in CLEAN.items():
        f = lambda j: next((r for r in j["rows"] if r["item"] == i), {})
        ok("A %s, %s: %d clean of %d sales, in every file" % (n, i, c, len(SALES[i])), s.get(i, {}).get("salesN") == len(SALES[i]) and [x.get("cleanN") for x in (s[i], f(pub), f(pr))] == [c] * 3, [(x.get("salesN"), x.get("cleanN")) for x in (s.get(i, {}), f(pub), f(pr))])
    ok("A %s: other items carry no such count, and the middle of the last three is 54" % n, not any("cleanN" in r for r in pub["rows"] if not r.get("equip")) and s[RP]["last3"] == 54, s[RP])
# the pages, built in a copy, because the builder keeps records beside its tools
t = D + "/w"; shutil.copytree(root + "/tools", t + "/tools"); shutil.copytree(root + "/data", t + "/data"); ids = {i: next(r[1] for r in items if r[0] == i) for i in list(SALES) + [RP, CS]}
for f in os.listdir(root):
    if f not in ("tools", "data", ".git"): os.symlink(root + "/" + f, t + "/" + f)
json.dump({"ids": ids, "items": {}}, open(D + "/guide.json", "w")); json.dump({"maps": {}, "mobs": {}}, open(D + "/world.json", "w")); json.dump(PUBZ, open(D + "/z.json", "w"))
slug = lambda i: re.sub(r"[^a-z0-9]+", "-", i.lower().replace(": intermediate", " 60")).strip("-"); words = lambda h: re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", re.sub(r'(?s)<meta [^>]*content="([^"]*)"[^>]*>', r" \1 ", h)))
def pages(name, pub):
    out = D + "/" + name; os.makedirs(out + "/item"); json.dump(pub, open(D + "/pub.json", "w"))
    b = subprocess.run([sys.executable, t + "/tools/itempages.py", D + "/pub.json", out, D + "/guide.json", D + "/world.json", root + "/assets/training-notes.json", D + "/z.json"], cwd=t, capture_output=True, text=True, timeout=400)
    rd = lambda i: open("%s/item/%s/index.html" % (out, slug(i)), encoding="utf-8").read() if os.path.isfile("%s/item/%s/index.html" % (out, slug(i))) else ""
    if not rd(RP): print((b.stdout + b.stderr)[-900:])
    return rd
WRONG = re.compile(r"last 3 sales (avg|average)", re.I); COUNT = re.compile(r"\b(\d+|No) ((?:clean )?)(?:Free Market |Zenith )?sales? seen")
def counts(x): return {(a, bool(b)) for a, b in COUNT.findall(x)}
for name, pub in (("pages", PUB), ("older", dict(PUB, rows=[{k: v for k, v in r.items() if k != "cleanN"} for r in PUB["rows"]]))):   # a summary from before the count was kept
    rd = pages(name, pub)
    for i, c in CLEAN.items():
        h = words(rd(i)); got = counts(h); want = {(str(c) if c else "No", True)}
        if name == "older" and not next(r for r in PUB["rows"] if r["item"] == i).get("lad"): want = {(str(len(SALES[i])), False), (str(c) if c else "No", True)}   # no table to count from: all its sales, called that; Zenith's file is a new one
        ok("B %s, %s: only clean sales are counted, and no line about the last three" % (name, i), h and got == want and "ast 3 sales" not in h, (got, want, h[:300]))
    if name == "pages": ok("B one sale is one sale", "1 clean sale seen" in words(rd(SP)) or "1 clean Free Market sale seen" in words(rd(SP)), words(rd(SP))[:400])
    h = rd(WG); ok("B %s: the number on the page is the clean one and says so" % name, re.search(r'<span>Clean sales seen</span><b id="sn">6</b>', h), h[:200])
    h = words(rd(RP)); ok("B %s: another item counts all its sales" % name, ("183", False) in counts(h) and not any(b for a, b in counts(h)) or re.search(r"Sales seen\s+183", h), counts(h))
rd = pages("scroll", PUB); h = words(rd(CS)); ok("B a scroll's page names the middle of its last three, and calls it that", re.search(r"Last 3 sales: middle price 74(,000|K)", h) and not WRONG.search(h), h[:500])
code = ("import sys, json; sys.path.insert(0, %r); import ogimages as o, itempages as q\nfrom PIL import ImageDraw as I\nold = I.ImageDraw.text; T = []; E = []\ndef text(self, xy, t, *a, **k): T.append(str(t)); E.append(xy[0] + self.textlength(str(t), font=k['font']) if 'ast 3' in str(t) else 0); return old(self, xy, t, *a, **k)\nI.ImageDraw.text = text\n"
        "R = {r['item']: r for r in json.load(open(%r))['rows']}; out = {}\nfor i in (%r, %r): T.clear(); o.item_card(i, R[i], None); out[i] = ' | '.join(T)\n"
        "R[%r]['last3'] = 54; T.clear(); o.item_card(%r, R[%r], None); out['x'] = ' | '.join(T); E.clear(); o.item_card(%r, dict(R[%r], last3=9090000, lo=8960000, hi=9110000), None); out['wide'] = max(E); print(json.dumps(out))") % (t + "/tools", D + "/windia/summary-public.json", WG, RP, RP, RP, RP, RP, RP)
q = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=120)
try: og = json.loads(q.stdout.strip().splitlines()[-1])
except Exception: og = {WG: q.stderr[-400:], RP: ""}
ok("C the share picture of a glove: clean sales, nothing about the last three", "6 clean sales seen" in og[WG] and "ast 3" not in og[WG], og[WG]); ok("C the longest line stays inside the picture", 1000 < og.get("wide", 0) <= 1140, og.get("wide")); ok("C another item's: the middle price, called that", "Last 3 sales: middle price 54" in og[RP] and "183 sales seen" in og[RP], og[RP])
a, b = open(root + "/tools/itempages.py", encoding="utf-8").read(), open(root + "/tools/ogimages.py", encoding="utf-8").read(); KEY = re.compile(r'key = f"Windia\|(.*)')
norm = lambda x: re.sub(r"\s*#.*", "", KEY.search(x).group(1).replace("itempages.", "")).strip(); ok("C the picture's address and its redraw follow the same numbers", norm(a) == norm(b) and "|m" in norm(a), (norm(a), norm(b)))
CORS = {"Access-Control-Allow-Origin": "https://maplefm.test", "Access-Control-Allow-Credentials": "true"}; CT = {"html": "text/html", "json": "application/json", "js": "application/javascript", "css": "text/css"}; MODE = {"snap": True, "old": False}
def answer(route, req):
    u = req.url.split("?")[0].split("#")[0]; z = "enith" in req.url; J = lambda b: route.fulfill(status=200, content_type="application/json", headers=dict(CORS, **{"Access-Control-Allow-Origin": "*"} if "raw." in u else {}), body=b)
    if u.endswith("/data/snap"): return J(boardz if z else board) if MODE["snap"] else route.abort()
    if u.endswith("/data/snap-status"): return J(json.dumps({"at": json.loads(board)["at"], "board": 0}))
    if "/data/prices-" in u: j = PZ if z else P; return J(json.dumps(dict(j, rows=[{k: v for k, v in r.items() if k != "cleanN"} for r in j["rows"]]) if MODE["old"] else j))
    if re.search(r"/data/summary(-zenith)?-public\.json$", u): return J(json.dumps(PUBZ if z else PUB))
    f = "" if not u.startswith("https://maplefm.test/") else u[21:] or "index.html"
    f = (D + "/pages/" + f + ("index.html" if f.endswith("/") else "") if f.startswith("item/") and not f.endswith(".js") else os.path.join(root, f)) if f else live + u[u.index("/live/") + 5:] if "/live/" in u else ""
    if f and os.path.isfile(f): return route.fulfill(status=200, content_type=CT.get(f.rsplit(".", 1)[-1], "application/octet-stream"), body=open(f, "rb").read())
    route.fulfill(status=404, body="") if f else route.abort()
with sync_playwright() as p:
    br = None
    for kw in ({"channel": "chrome"}, {}):
        try: br = p.chromium.launch(proxy={"server": "http://127.0.0.1:9"}, **kw); break
        except Exception as e: print("launch", str(e)[:100])
    def page(phone=False):
        c = br.new_context(viewport={"width": 390 if phone else 1400, "height": 900}, is_mobile=phone, has_touch=phone); pg = c.new_page(); pg.errs = []; pg.on("pageerror", lambda e: pg.errs.append(str(e))); pg.route("**/*", answer); return c, pg
    for phone in (False, True):
        k = "phone" if phone else "computer"; c, pg = page(phone); pg.goto("https://maplefm.test/index.html", wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000)
        pg.evaluate("n => { location.hash = '#item=' + encodeURIComponent(n); }", RP); x = pg.wait_for_function("n => { var ip = document.querySelector('#ip'); return ip && ip.dataset.item === n && ip.querySelector('.ih') && ip.innerText; }", arg=RP, timeout=15000).json_value()
        pg.wait_for_timeout(300); pg.locator("#ip").get_by_text("More stats").first.click(); pg.wait_for_timeout(500); st = pg.evaluate("() => document.querySelector('#ip .stats').innerText.replace(/\\s+/g, ' ')"); ok("D %s: the card calls it the middle price" % k, re.search(r"54 Last 3, middle price", st, re.I) and "avg" not in x, st); ok("D %s: and counts all its sales" % k, "183 sales" in x, x[:200])
        wide = pg.evaluate("() => { var r = document.documentElement, s = [].some.call(document.querySelectorAll('#ip .stat'), e => e.scrollWidth > e.clientWidth + 1); return [r.scrollWidth > r.clientWidth + 1, s]; }"); ok("D %s: nothing is cut off" % k, not any(wide), wide)
        if not phone:
            def hov(i):
                pg.goto("https://maplefm.test/index.html?q=" + i.replace(" ", "%20"), wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000)
                for _ in range(25):
                    h = pg.evaluate("n => { var r = document.querySelector('#rows tr[data-item=\"' + n + '\"]'), h = document.querySelector('#hov'); if (r && (!h || h.hidden)) r.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); return h && !h.hidden ? h.innerText.replace(/\\s+/g, ' ') : ''; }", i)
                    if h: return h
                    pg.wait_for_timeout(400)
                return ""
            h = hov(WG); ok("D the box over a glove: 6 clean sales, no line about the last three", "Clean sales seen6Last" in h and "ast 3" not in h, h)
            h = hov(CP); ok("D the box over a weapon: its clean copies at every attack", "Clean sales seen7Last" in h and "ast 3" not in h, h); h = hov(RP); ok("D the box over another item: the middle price", "Sales seen183Last 3, middle price54Last" in h, h)
        if not phone:   # the front page's own box beside the list, with a real pointer, in both worlds
            for z in ("", "?w=zenith"):
                pg.goto("https://maplefm.test/index.html" + z, wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000); pg.wait_for_timeout(900)
                for i, want in ((WG, "6 clean sales seen"), (CP, "7 clean sales seen"), (SP, "1 clean sale seen"), (RP, "183 seen sold")):
                    l = pg.locator('#rows tr[data-item="%s"]' % i).first; b = ""
                    if l.count():
                        l.hover()
                        for _ in range(20):
                            b = pg.evaluate("n => { var e = document.querySelector('#fpeek'), t = e && !e.hidden && e.checkVisibility() ? e.innerText.replace(/\\s+/g, ' ') : ''; return t; }", i)
                            if i in b: break
                            pg.wait_for_timeout(200)
                    ok("D the front page's box%s, %s: %s" % (", Zenith" if z else "", i, want), i in b and re.search(r"(?<!\d)" + want, b) and (i == RP or "seen sold" not in b), b or "no box"); pg.mouse.move(5, 5); pg.wait_for_timeout(300)
        for old in (False, True):
            MODE["old"] = old; pg.goto("https://maplefm.test/item/work-gloves/", wait_until="domcontentloaded"); pg.wait_for_timeout(1200); x = pg.evaluate("() => { var s = document.getElementById('sn'); return s.previousElementSibling.textContent + ' ' + s.textContent; }")
            ok("E %s: the item page once its live prices are in%s" % (k, ", from a price file without the count" if old else ""), x == ("Sales seen 18" if old else "Clean sales seen 6"), x)
        MODE["old"] = False; pg.goto("https://maplefm.test/item/work-gloves/?w=zenith", wait_until="domcontentloaded"); pg.wait_for_timeout(1200); x = pg.evaluate("() => { var s = document.getElementById('sn'); return s ? s.previousElementSibling.textContent + ' ' + s.textContent : document.body.innerText.slice(0, 300); }"); ok("E %s: and for a Zenith player" % k, x == "Clean sales seen 6", x)
        ok("E %s: no errors" % k, not pg.errs, pg.errs[:2]); c.close()
    MODE["snap"] = False; c, pg = page(); pg.goto("https://maplefm.test/index.html#item=Work%20Gloves", wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD()", timeout=60000); pg.wait_for_timeout(1500); ok("F from the public prices alone: no errors", not pg.errs and "ast 3 avg" not in pg.evaluate("() => document.body.innerText"), pg.errs[:2]); c.close(); br.close()
shutil.rmtree(D, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
