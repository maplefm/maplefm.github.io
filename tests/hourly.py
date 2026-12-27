"""The hourly sales behind the equip charts (tools/hourly.py): what goes in the file, what never does, and the chart drawn from it.
A made-up market of 7 days: Work Gloves sell clean at about 2,000 every two hours and scrolled at 600,000; the scanning stopped
for 10 hours in the middle; Cromi sells a few times only; Steel Slain has asks and no sales.
 A  the numbers: right middles, the line breaks where scanning stopped and never counts sales from the other side, no stubs
 B  the head start: nothing seen or received in the last 30 minutes, no asking price, no seller, shop, scanner or count per hour
 C  the page: fetched only when an equip card opens, drawn from the finished board, and without it the chart is as before
 D  the other world: after a switch the card shows that world's own chart, also when the first world's file arrives late
Run: python3 tests/hourly.py  (exit 1 on any failure)"""
import sys, os, json, re, time, tempfile, shutil, subprocess, random
from playwright.sync_api import sync_playwright
root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, root + "/tools")
import hourly
from salesledger import ledger
fails = []
def ok(n, c, note=""):
    print(("ok   " if c else "FAIL ") + n + (" | " + str(note)[:300] if note and not c else ""), flush=True); c or fails.append(n)
H, D = 3600, 86400

# ---- A: the numbers
a = 1000 * 24
s = hourly.series([(a + h, p) for h in range(0, 60) for p in (100, 200, 900)] + [(a + h, 5000) for h in range(70, 130)], a, [a + 70])
ok("A1 each hour's point is its middle sale", s and s["m"][:60] == [200] * 60 and s["m"][60:] == [5000] * 60, s and s["m"][55:65])
ok("A2 the hours are where the sales were", s and [sum(s["h"][:k + 1]) for k in range(len(s["h"]))] == list(range(60)) + list(range(70, 130)), s and s["h"][55:65])
ok("A3 the line starts again after the stop and never mixes both sides", s and s["b"] == [60] and set(s["l"][:60]) == {200} and set(s["l"][60:]) == {5000}, s and (s["b"], s["l"][55:65]))
sd = hourly.series([(a + h, 100) for h in range(0, 60)] + [(a + h, 9000) for h in range(63, 123) for _ in range(9)], a, [a + 63])
ok("A3b nor does a busy side pull the quiet one's last hours", sd and set(sd["l"][:60]) == {100} and set(sd["l"][60:]) == {9000}, sd and sd["l"][50:64])
mv = hourly.series([(a + h, 100 if h < 60 else 300) for h in range(0, 120)], a, [])
ok("A4 the line is the middle of 12 hours each way", mv and mv["l"][47] == 100 and mv["l"][73] == 300 and mv["b"] == [], mv and mv["l"][44:76])
ok("A5 too few hours, or too few days: no entry", hourly.series([(a + h * 6, 100) for h in range(23)], a, []) is None and hourly.series([(a + h, 100) for h in range(60)], a, []) is None)
th = hourly.series([(a + h * 7, 100) for h in range(24)], a, [])
ok("A6 fewer than 5 sales in the 24 hours: no line there, so nothing to draw", th is None, th)
st = hourly.series([(a + h, 100) for h in range(0, 110)] + [(a + 140 + h, 700) for h in range(6)], a, [])
ok("A7 a stretch of line under 12 hours is left out, its points stay", st and st["l"][110:] == [0] * 6 and st["m"][110:] == [700] * 6 and st["b"] == [110], st and (st["l"][106:], st["b"]))
ok("A8 a stop is 3 hours or more without a sale of anything", hourly.stops([5, 6, 8, 11, 15, 16], 5, 20) == [15, 20], hourly.stops([5, 6, 8, 11, 15, 16], 5, 20))

# ---- the made-up market, in the ledger and in the board's own store
core = open(root + "/worker/src/hold.js", encoding="utf-8").read()
v = {k: int(re.search(r"var %s = (\d+);" % k, core).group(1)) for k in ("HOLD_S", "WAIT_S")}
ok("B0 the file waits longer than the longest head start", hourly.QUIET > v["HOLD_S"] + v["WAIT_S"] and "MAX_S = WAIT_S + HOLD_S" in core, (hourly.QUIET, v))
live = tempfile.mkdtemp(); os.makedirs(live + "/data"); shutil.copy(root + "/data/itemdb.json", live + "/data/itemdb.json")
now = int(time.time()); lroot = live + "/data/ledger"; rnd = random.Random(7)
def name(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
CLEAN, FAILED, SCROLLED, SLAIN = {"WDEF": 2, "SLOTS": 5, "UP": 0}, {"WDEF": 2, "SLOTS": 3, "UP": 0}, {"WDEF": 2, "ATT": 11, "SLOTS": 0, "UP": 5}, {"ATT": 34, "SLOTS": 7, "UP": 0}
rows, k = [], 0
def row(i, p, t, sold=True, x=None, s=None, q=1):
    global k; k += 1
    r = {"s": s or name(), "i": i, "p": p, "q": q, "t": t, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1, "sh": "Shop" + name(), "src": "w%d" % (k % 3)}
    if sold: r["so"] = True
    if x: r["x"] = x
    return r
base = now // H * H + 1800                          # the middle of this hour, so every row stays inside its own hour
for h in range(2, 170):
    if 80 <= h < 90: continue                       # the scanning stopped
    t = base - h * H
    if h % 2 == 0: rows += [row("Work Gloves", p, t - 60 * j, x=CLEAN) for j, p in enumerate((1900, 2000, 2100))]
    if h % 6 == 0: rows.append(row("Work Gloves", 600000 + h, t, x=SCROLLED))
    if h % 3 == 0: rows += [row("Work Gloves", 700 + j, t - 30, x=FAILED) for j in range(4)]   # two scrolls failed: clean stats, slots gone
    rows.append(row("Red Potion", 50, t))
# hours with nothing else that counts, each with one kind of sale
rows += [row("W0rk Gloves", 2000, base - h * H, x=CLEAN) for h in (71, 73)]       # a misread name: the board's own name counts it
rows += [row("Work Gloves", 9000, base - h * H) for h in (61, 65)]                # stats not read: nobody knows if it is clean
rows += [row("Work Gloves", 4, base - h * H, x=CLEAN) for h in (45, 47)]         # far under what an NPC pays
rows += [row("Work Gloves", 6000, base - 55 * H, x=CLEAN, q=3)]                   # a pile of three at 2,000 each
twice = row("Work Gloves", 2000, base - 125 * H, x=CLEAN, s="Sametwice")          # seen again 30 hours later: maybe the same sale
rows += [twice, dict(twice, t=base - 95 * H)]
rows += [row("Cromi", 9000 + h, now - h * 20 * H, x={"ATT": 40, "SLOTS": 7, "UP": 0}) for h in range(1, 7)]
asks = [row("Steel Slain", 777123 + h, now - h * H, False, SLAIN) for h in range(1, 60)] + [row("Work Gloves", 1234567, now - 5 * H, False, CLEAN)]
fresh = [row("Work Gloves", 1717, now - 20 * 60, x=CLEAN)]                 # seen 20 minutes ago
late = [row("Work Gloves", 1313, now - 30 * H, x=CLEAN, s="Latecomer")]     # seen 30 hours ago, reached the pump 5 minutes ago
def ingest(rs, at):
    L = ledger.Ledger(lroot, "Windia", "test-salt", pass_id="%d-%06x" % (at, rnd.randrange(1 << 24)))
    for r in rs: L.see(r, at)
    L.finish(at, freeze=False)
ingest(rows + asks, now - 40 * 60); ingest(fresh + late, now - 5 * 60)
seen = hourly.rows(lroot, "Windia", now); prices = {p for _, _, p, _ in seen}
A, Z = hourly.window(now)
ok("B1 a sale seen 20 minutes ago is not read", 1717 not in prices)
ok("B2 a sale that reached the pump 5 minutes ago is not read, whatever time it carries", 1313 not in prices)
ok("B3 the same two are read once 30 minutes have passed", {1717, 1313} <= {p for _, _, p, _ in hourly.rows(lroot, "Windia", now + 2 * H)})
ok("B4 no asking price is read", not prices & {r["p"] for r in asks})
ok("B5 only whole hours that ended 30 minutes ago or earlier", Z * H <= now - hourly.QUIET and max(h for h, *_ in seen) < Z and min(h for h, *_ in seen) >= A and Z - A == 168)
full = ledger.read(lroot, "Windia", since=A * H, until=Z * H - 1, count="min", before=now - hourly.QUIET)
ok("B6 opening only the last days gives the same sales as opening them all", len(full) == len(seen), (len(full), len(seen)))
bd = [dict(r, fs=r["t"], **({"ss": r["t"]} if r.get("so") else {})) for r in rows + asks]
for r in bd: r.pop("src")
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": bd[j::3]} for j, w in enumerate(("Alpha", "Bravo", "Charlie"))], open(live + "/data/inbox.json", "w"))
out = tempfile.mkdtemp(); snap = out + "/snap.json"
r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, out + "/summary.json"], env=dict(os.environ, SALES_LEDGER_DIR=lroot, SNAP_OUT=snap), capture_output=True, text=True, timeout=600)
try: text = open(out + "/hourly-windia.json", encoding="utf-8").read(); doc = json.loads(text)
except Exception: text, doc = "", {"items": {}}; print((r.stdout + r.stderr)[-600:])
w = doc["items"].get("Work Gloves") or {}
ok("B7 the build wrote the file, with Work Gloves and no thin, unpriced or other item", list(doc["items"]) == ["Work Gloves"], list(doc["items"]))
ok("B8 only clean copies are counted, as in the headline", w.get("c") == "clean" and set(w.get("m") or []) == {2000}, (w.get("c"), set(w.get("m") or [])))
have = {A + sum((w.get("h") or [])[:k + 1]) for k in range(len(w.get("h") or []))}; at = lambda h: base // H - h
ok("B8b a misread name counts for its item", at(71) in have and at(73) in have)
ok("B8c a copy whose stats were not read is left out", at(61) not in have and at(65) not in have)
ok("B8d a pile counts at its price each", at(55) in have and (w.get("m") or [])[sorted(have).index(at(55))] == 2000)
ok("B8e a sale that may be an earlier one seen again is not counted twice", at(125) in have and at(95) not in have)
ok("B8g nor one sold for less than half of what an NPC pays, as in the headline", at(45) not in have and at(47) not in have)
ok("B8f and every other hour with a clean sale has its point", have == {h for h in range(A, Z) if (base // H - h) in {71, 73, 55, 125} or (base // H - h) % 2 == 0 and not 80 <= base // H - h < 90 and base // H - h >= 2}, sorted(at(0) - h for h in have))
ok("B9 one break, where the scanning stopped", len(w.get("b") or []) == 1, w.get("b"))
ok("B10 the file holds these fields and nothing else", set(doc) == {"at", "from", "to", "world", "items"} and set(w) == {"c", "h", "m", "l", "b"} and all(isinstance(x, (int, float)) for f in "hmlb" for x in w[f]), (set(doc), set(w)))
hashes = {e["s"] for e in full if e["s"]}; words = {str(r[f]) for r in rows + asks + fresh + late for f in ("s", "sh")} | hashes
ok("B11 no seller, shop or scanner, by name or by hash", text and not [x for x in words if x in text] and len(hashes) > 100, len(hashes))
again = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, out + "/summary.json"], env=dict(os.environ, SALES_LEDGER_DIR=lroot), capture_output=True, text=True, timeout=600).stdout
ok("B12 the next build in the same hour leaves the file alone", "this hour's file is there" in again or int(time.time() - hourly.QUIET) // H != Z, again[-300:])

# ---- C: the page
RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/"; HOST = "https://maplefm.test/"; WORKER = "https://api.maplefm.gg/"
CORS = {"Access-Control-Allow-Origin": "https://maplefm.test", "Access-Control-Allow-Credentials": "true"}
CT = {"html": "text/html", "json": "application/json", "js": "application/javascript", "css": "text/css"}
board = open(snap, encoding="utf-8").read() if os.path.isfile(snap) else ""; text = json.dumps(dict(doc, items=dict(doc["items"], **{"Steel Slain": dict(w, c="all")}))) if w else text; HOURLY = {"body": text, "zenith": "", "hold": False}; asked, held = [], []
# Zenith: the same made-up market on its own board, and a file with the first 50 of the hours only
shutil.copy(live + "/data/inbox.json", live + "/data/inbox-zenith.json")
r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, out + "/summary-zenith.json"], env=dict({k: x for k, x in os.environ.items() if k != "SALES_LEDGER_DIR"}, SNAP_WORLD="zenith", SNAP_OUT=out + "/snap-zenith.json"), capture_output=True, text=True, timeout=600)
zboard = open(out + "/snap-zenith.json", encoding="utf-8").read() if os.path.isfile(out + "/snap-zenith.json") else ""
if not zboard: print((r.stdout + r.stderr)[-600:])
ztext = json.dumps(dict(doc, world="Zenith", items={"Work Gloves": dict(w, h=w.get("h", [])[:50], m=w.get("m", [])[:50], l=w.get("l", [])[:50], b=[])}))
def answer(route, req):
    u = req.url.split("?")[0].split("#")[0]
    bd = zboard if "w=zenith" in req.url else board
    if u == WORKER + "data/snap": return route.fulfill(status=200, content_type="application/json", headers=CORS, body=bd)
    if u == WORKER + "data/snap-status": return route.fulfill(status=200, content_type="application/json", headers=CORS, body=json.dumps({"at": json.loads(bd)["at"], "board": 0}))
    if u.startswith(RAW + "data/hourly-"):
        asked.append(u[len(RAW):]); body = HOURLY["zenith" if "zenith" in u else "body"]
        send = lambda: route.fulfill(status=200 if body else 404, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=body or "")
        return held.append(send) if HOURLY["hold"] and "windia" in u else send()
    f = os.path.join(live, u[len(RAW):]) if u.startswith(RAW) else os.path.join(root, u[len(HOST):] or "index.html") if u.startswith(HOST) else None
    if not f: return route.abort()
    if os.path.isfile(f): return route.fulfill(status=200, content_type=CT.get(f.rsplit(".", 1)[-1], "application/octet-stream"), body=open(f, "rb").read())
    route.fulfill(status=404, body="")
READ = """n => { var ip = document.querySelector('#ip'), s = ip && ip.dataset.item === n && ip.querySelector('svg.bchart'); if (!s) return null;
  return { small: s.closest('.bchartw').querySelector('small').textContent, lines: s.querySelectorAll('polyline').length, dots: s.querySelectorAll('circle').length,
    xs: [].map.call(s.querySelectorAll('circle'), e => +e.getAttribute('cx')), days: [].filter.call(s.querySelectorAll('text'), e => e.getAttribute('text-anchor') === 'middle').length, boxes: [].filter.call(s.querySelectorAll('text'), e => e.getAttribute('text-anchor') === 'middle').map(e => { var b = e.getBoundingClientRect(); return [b.left, b.right]; }), right: s.getBoundingClientRect().right, w: s.getBoundingClientRect().width, vb: s.viewBox.baseVal.width, over: document.documentElement.scrollWidth - innerWidth }; }"""
def card(pg, n, hours=None):
    pg.evaluate("n => { location.hash = '#item=' + encodeURIComponent(n); }", n); q = None
    for _ in range(60):
        q = pg.evaluate(READ, n)
        if q and (hours is None or q["small"].startswith("Dots:") == hours): break
        time.sleep(.25)
    return q
with sync_playwright() as p:
    b = None
    for kw in ({"channel": "chrome"}, {}):          # as tools/snapshot.py: smoke has Chrome, not this Playwright's own Chromium
        try: b = p.chromium.launch(proxy={"server": "http://127.0.0.1:9"}, **kw); break
        except Exception as e: print("launch", kw, str(e)[:120])
    if b is None or not board: print("FAIL no browser or no board"); sys.exit(1)
    def visit(phone=False):
        c = b.new_context(viewport={"width": 390, "height": 844} if phone else {"width": 1400, "height": 900}, is_mobile=phone, has_touch=phone); pg = c.new_page(); pg.errs = []
        pg.on("pageerror", lambda e: pg.errs.append(str(e))); pg.route("**/*", answer); pg.add_init_script("localStorage.setItem('fm-open', '{\"hist\":1}')"); pg.goto(HOST + "index.html", wait_until="domcontentloaded")
        pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000); time.sleep(1); return c, pg
    for phone in (False, True):
        n = "phone" if phone else "desktop"; asked.clear(); c, pg = visit(phone)
        ok("C1 %s: not fetched with the page" % n, not asked, asked)
        q = card(pg, "Red Potion"); time.sleep(.6); ok("C2 %s: nor for a card that isn't an equip" % n, q and not asked, (bool(q), asked))
        q = card(pg, "Work Gloves", True)
        ok("C3 %s: an equip card draws the hours, and gives no second count of sales" % n, q and re.match(r"Dots: middle clean sale each hour · line: middle of 24 hours(?! · [\d,]+)", q["small"]), q and q["small"])
        ok("C4 %s: a dot for each hour, spread over the chart" % n, q and q["dots"] == len(w.get("m") or []) and len({round(x) for x in q["xs"]}) == q["dots"], q and (q["dots"], len(w.get("m") or [])))
        vb = q["vb"] if q else 560; pl = 52 if vb < 560 else 46; want = [pl + (sum(w["h"][:k + 1]) + .5) / 168 * (vb - pl - 14) for k in range(len(w["h"]))] if w else []
        ok("C4b %s: each dot stands at the middle of its own hour" % n, q and len(want) == len(q["xs"]) and max(abs(x - y) for x, y in zip(sorted(q["xs"]), want)) < .6, q and (q["xs"][:3], want[:3]))
        ok("C5 %s: the line is in two pieces, one each side of the stop" % n, q and q["lines"] == 2, q and q["lines"])
        ok("C6 %s: dates under the days, none touching the next or cut off, nothing wider than the screen" % n, q and (3 <= q["days"] <= 4 if q["vb"] < 560 else 6 <= q["days"] <= 7) and q["over"] <= 0 and all(b[0] - a[1] >= 4 for a, b in zip(q["boxes"], q["boxes"][1:])) and q["boxes"][-1][1] <= q["right"] + 1, q and (q["days"], q["over"], q["boxes"]))
        card(pg, "Steel Slain"); time.sleep(.3); z = pg.evaluate("() => { var i = fmD().byName['Steel Slain']; return i && i.kind; }"); q = pg.evaluate(READ, "Steel Slain")
        ok("C6b %s: an item priced from asks never gets hours, even with some in the file" % n, z == "ask" and q and not q["small"].startswith("Dots:"), (z, q and q["small"])); q = card(pg, "Work Gloves", True)
        ok("C7 %s: fetched once for all cards" % n, asked == ["data/hourly-windia.json"], asked)
        if not phone:
            u = pg.evaluate("""q => { var i = fmD().byName["Work Gloves"], was = i.lineBasis, out = {}; ["clean", "usual", "all"].forEach(b => { i.lineBasis = b; out[b] = fmLineCopies({ "Work Gloves": q })["Work Gloves"].k; }); i.lineBasis = was; return out; }""", [CLEAN, SCROLLED, FAILED, None])
            ok("C7b which copies count: clean ones; the usual ones, so none scrolled or failed; or all", u == {"clean": "1000", "usual": "1000", "all": "1111"}, u)
        ok("C8 %s: no errors" % n, not pg.errs, pg.errs[:2]); c.close()
    for what, body in (("missing", ""), ("broken", "{"), ("over 6 hours old", json.dumps(dict(doc, **{"from": doc.get("from", 0) - 7 * H * 1000, "to": doc.get("to", 0) - 7 * H * 1000}))),
                       ("made for other copies", json.dumps(dict(doc, items={"Work Gloves": dict(w, c="all")}))),
                       ("made for the other world", json.dumps(dict(doc, world="Zenith"))), ("with an empty entry", json.dumps(dict(doc, items={"Work Gloves": {"c": "clean"}}))),
                       ("with words for hours", json.dumps(dict(doc, items={"Work Gloves": dict(w, h="soon")}))), ("with a hole in its prices", json.dumps(dict(doc, items={"Work Gloves": dict(w, m=[None] + w.get("m", [])[1:])}))),
                       ("with text for its start", json.dumps(dict(doc, **{"from": str(doc.get("from"))}))), ("with text for its end", json.dumps(dict(doc, to=str(doc.get("to"))))), ("with a start years ago", json.dumps(dict(doc, **{"from": 0}))),
                       ("with an hour outside the week", json.dumps(dict(doc, items={"Work Gloves": dict(w, h=w.get("h", [0])[:-1] + [500])}))),
                       ("with an hour before the last", json.dumps(dict(doc, items={"Work Gloves": dict(w, h=(lambda v: [v[0], v[1] + v[2] + 1, -1] + v[3:])(w.get("h") or [0] * 4))}))),
                       ("with a piece of the line missing", json.dumps(dict(doc, items={"Work Gloves": dict(w, l=w.get("l", [])[1:])}))),
                       ("with a price short", json.dumps(dict(doc, items={"Work Gloves": dict(w, m=w.get("m", [])[1:])})))):
        HOURLY["body"] = body; c, pg = visit(); pg.evaluate("() => { location.hash = '#item=' + encodeURIComponent('Work Gloves'); }"); time.sleep(1.5)
        try: q = pg.wait_for_function(READ, arg="Work Gloves", timeout=8000).json_value()      # a page that hangs fails here, and the test goes on
        except Exception: q = None
        ok("C9 with the file %s the chart is as before" % what, q and q["small"].startswith("Line: clean copies sold") and not pg.errs, q and (q["small"], pg.errs[:2])); c.close()
    odd = list(w.get("m") or [0] * 9); odd[3], odd[5], odd[7] = 90000, 90000, 1; HOURLY["body"] = json.dumps(dict(doc, items={"Work Gloves": dict(w, m=odd)}))
    c, pg = visit(); q = card(pg, "Work Gloves", True)
    ok("C10 hours far off the scale are counted under the chart, not dropped without a word", q and q["dots"] == len(odd) - 3 and q["small"].endswith(" · 2 more above · 1 more below"), q and (q["dots"], q["small"])); c.close()
    # ---- D: the other world, without the page loading again
    def go(pg, world, dots):
        pg.evaluate("w => { document.querySelector('#worldsw button[data-world=' + w + ']').click(); }", world); q = None
        for _ in range(80):
            q = pg.evaluate(READ, "Work Gloves")
            if q and q["dots"] == dots and pg.evaluate("() => fmCheap().world") == world: break
            time.sleep(.25)
        return q
    full_n = len(w.get("m") or []); HOURLY.update(body=text, zenith=ztext); asked.clear(); c, pg = visit()
    pg.evaluate("() => { window.__same = 1; }"); card(pg, "Work Gloves", True); q = go(pg, "Zenith", 50)
    ok("D1 pressing Zenith draws Zenith's own hours", q and q["dots"] == 50 and q["small"].startswith("Dots:"), q and (q["dots"], q["small"]))
    q = go(pg, "Windia", full_n); ok("D2 and back: Windia's", q and q["dots"] == full_n, q and q["dots"])
    ok("D3 each world's file fetched once, and the page never loaded again", asked == ["data/hourly-windia.json", "data/hourly-zenith.json"] and pg.evaluate("() => window.__same") == 1, asked)
    ok("D4 no errors", not pg.errs, pg.errs[:2]); c.close()
    HOURLY["zenith"] = ""; c, pg = visit(); card(pg, "Work Gloves", True); pg.evaluate("() => { document.querySelector('#worldsw button[data-world=Zenith]').click(); }")
    pg.wait_for_function("() => fmCheap().world === 'Zenith'", timeout=20000); time.sleep(1); q = pg.evaluate(READ, "Work Gloves")
    ok("D5 with no file for Zenith its card has the chart from its own board, never Windia's hours", q and q["small"].startswith("Line: clean copies sold") and not pg.errs, q and (q["small"], pg.errs[:2])); c.close()
    HOURLY.update(zenith=ztext, hold=True); held.clear(); c, pg = visit(); card(pg, "Work Gloves"); time.sleep(.5); q = go(pg, "Zenith", 50); n0 = len(held)
    for send in held: send()
    time.sleep(1); q = pg.evaluate(READ, "Work Gloves")
    ok("D6 Windia's file arriving after the switch leaves Zenith's chart alone", n0 == 1 and q and q["dots"] == 50, (n0, q and q["dots"]))
    HOURLY["hold"] = False; q = go(pg, "Windia", full_n); ok("D7 and is there on the way back", q and q["dots"] == full_n and not pg.errs, q and (q["dots"], pg.errs[:2])); c.close()
    b.close()
shutil.rmtree(live, ignore_errors=True); shutil.rmtree(out, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
