"""The card's price chart (bigChart) for the chart line, desktop and phone.
Builds tests/chart-line-more.py's made-up market (KEEP_LIVE), opens the site page offline with the same answers tools/snapshot.py
gives, opens the Work Gloves card and reads the chart. Then the same again from the finished board (fmSnap), which is what
visitors load: anything the chart needs that can't be written as text is missing there (Dec 26 2026). Run: python3 tests/chart-card.py"""
import sys, os, json, time, tempfile, subprocess, re
from playwright.sync_api import sync_playwright
root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")); here = os.path.dirname(os.path.abspath(__file__)); fails = []
def ok(n, c, note=""):
    print(("ok   " if c else "FAIL ") + n + (" | " + str(note)[:300] if note and not c else ""), flush=True); c or fails.append(n)
live = tempfile.mkdtemp()
subprocess.run([sys.executable, os.path.join(here, "chart-line-more.py"), root], env=dict(os.environ, KEEP_LIVE=live), capture_output=True, timeout=500)
RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/"; HOST = "https://maplefm.test/"; WORKER = "https://api.maplefm.gg/"
CORS = {"Access-Control-Allow-Origin": "https://maplefm.test", "Access-Control-Allow-Credentials": "true"}
SNAP = {}   # the finished board the first visit made, handed out on the later ones
def answer(route, req):
    url = req.url.split("?")[0].split("#")[0]
    if url.startswith(WORKER):
        if SNAP and url[len(WORKER):] == "data/snap": return route.fulfill(status=200, content_type="application/json", headers=CORS, body=SNAP["text"])
        if SNAP and url[len(WORKER):] == "data/snap-status": return route.fulfill(status=200, content_type="application/json", headers=CORS, body=json.dumps({"at": json.loads(SNAP["text"])["at"], "board": 0}))
        if url[len(WORKER):] == "data/live":
            return route.fulfill(status=200, content_type="application/json", headers=CORS, body=json.dumps({"data/inbox.json": json.load(open(live + "/data/inbox.json"))}))
        return route.abort()
    f = os.path.join(live, url[len(RAW):]) if url.startswith(RAW) else os.path.join(root, url[len(HOST):] or "index.html") if url.startswith(HOST) else None
    if not f: return route.abort()
    if os.path.isfile(f): route.fulfill(status=200, content_type="text/html" if f.endswith(".html") else "application/json" if f.endswith(".json") else "application/javascript" if f.endswith(".js") else "text/css" if f.endswith(".css") else "application/octet-stream", body=open(f, "rb").read())
    else: route.fulfill(status=404, body="")
READ = """() => { var s = document.querySelector('svg.bchart'); if (!s) return null; var box = s.closest('.bchartw');
  var c = [].map.call(s.querySelectorAll('circle'), function (e) { return { f: e.getAttribute('fill'), st: e.getAttribute('stroke'), cy: +e.getAttribute('cy') }; });
  var t = [].map.call(s.querySelectorAll('text'), function (e) { return { t: e.textContent, y: +e.getAttribute('y'), a: e.getAttribute('text-anchor') }; });
  var k = box && box.querySelector('.ckey');
  return { lines: s.querySelectorAll('polyline').length, item: (document.querySelector('#ip') || { dataset: {} }).dataset.item, key: k ? [k.textContent].concat([].map.call(k.querySelectorAll('circle'), function (e) { return e.getAttribute('fill'); })) : null,
    ksize: k ? k.getBoundingClientRect().height : 0, trend: [].map.call(document.querySelectorAll('#rows tr'), function (e) { var c = e.querySelector('.col-trend'); return [e.dataset.item, c ? c.textContent : '', !!(c && c.querySelector('svg'))]; }), c: c, t: t, small: box && box.querySelector('small') ? box.querySelector('small').textContent : '' }; }"""
def num(s):
    m = re.match(r"([\d.]+)\s*([KkMm]?)", s.replace(",", ""));
    return float(m.group(1)) * {"": 1, "k": 1e3, "K": 1e3, "m": 1e6, "M": 1e6}[m.group(2)] if m else None
with sync_playwright() as p:
    b = None
    for kw in ({"channel": "chrome"}, {}):          # as tools/snapshot.py: smoke has Chrome, not this Playwright's own Chromium
        try: b = p.chromium.launch(proxy={"server": "http://127.0.0.1:9"}, **kw); break
        except Exception as e: print("launch", kw, str(e)[:120])
    if b is None: print("FAIL no browser could start"); sys.exit(1)
    PC, PHONE = {"width": 1400, "height": 900}, {"width": 390, "height": 844}
    for name, vp, mob, snap in (("desktop", PC, False, False), ("phone", PHONE, True, False), ("desktop, finished board", PC, False, True), ("phone, finished board", PHONE, True, True)):
        if snap and not SNAP: ok(name + ": the first visit made a finished board", False); continue
        ctx = b.new_context(viewport=vp, is_mobile=mob, has_touch=mob); pg = ctx.new_page(); pg.route("**/*", answer)
        pg.goto(HOST + "index.html#item=Work%20Gloves", wait_until="domcontentloaded")
        r = None
        for _ in range(120):
            r = pg.evaluate(READ)
            if r: break
            time.sleep(0.5)
        if r: time.sleep(1); r = pg.evaluate(READ) or r   # the card can be drawn once more right after the first time
        ok(name + " chart drawn", bool(r))
        if not r: ctx.close(); continue
        ok(name + (" the page shows the finished board" if snap else " the page built the board itself"), pg.evaluate("!!fmD().snap") == snap)
        orange = [x for x in r["c"] if x["f"] == "var(--orange)"]; grey = [x for x in r["c"] if x["st"] == "var(--muted)"]
        axis = [num(x["t"]) for x in r["t"] if x["a"] == "end" and num(x["t"]) is not None and x["y"] < 200]
        ok(name + " D1 key says clean line with grey copies", r["small"].startswith("Line: clean copies sold · faint: other copies"), r["small"])
        above = int((re.search(r"(\d+) more above", r["small"]) or [0, 0])[1])
        rings = [x for x in r["c"] if x["st"] == "var(--ask)"]
        print("     %s: orange %d, grey %d, %d more above, ask rings %d (cy %s), axis %s" % (name, len(orange), len(grey), above, len(rings), sorted(x["cy"] for x in rings)[:6], axis))
        ok(name + " D2 the 20 scrolled copies are grey or counted above", len(grey) + above >= 20, (len(grey), above))
        ok(name + " D3 scale follows the clean copies (top label under 10K)", axis and max(axis) < 10000, axis)
        ok(name + " D4 no orange sale dot sits above the top of the scale", all(x["cy"] >= 0 for x in orange) and len(orange) >= 10, (len(orange), [x["cy"] for x in orange][:5]))
        ok(name + " D5 only the 20 clean sales are orange", len(orange) == 20, len(orange))
        ok(name + " D6 the key shows sold as a full dot, asking as a ring", r["key"] == ["soldasking", "var(--orange)", "none"], r["key"])
        ok(name + " D6b the key is one small line of text", 0 < r["ksize"] < 24, r["ksize"])
        ok(name + " D7 clean asks over the scale are counted, not pinned to the top", not [x for x in rings if x["cy"] < 13] and above == 30, (above, [x["cy"] for x in rings]))
        ok(name + " D8 the clean line is drawn", r["lines"] >= 1, r["lines"])
        for item, want in (("Steel Slain", (2, 16)), ("Cromi", (0, 6) if snap else (6, 6)), ("Bazlud", None)):   # the finished board leaves out unread sales over 3 days old: all six of Cromi's
            pg.evaluate("n => { location.hash = '#item=' + encodeURIComponent(n); }", item); q = None
            for _ in range(60):
                q = pg.evaluate(READ)
                if q and q["item"] == item: break
                time.sleep(0.5)
            if not q or q["item"] != item: ok(name + " " + item + " chart drawn", False, q and q["item"]); continue
            sold = len([x for x in q["c"] if x["f"] == "var(--orange)"]); ask = len([x for x in q["c"] if x["st"] == "var(--ask)"])
            more = int((re.search(r"(\d+) more above", q["small"]) or [0, 0])[1])
            if want:
                ok(name + " E " + item + ": dots and no line", q["lines"] == 0 and q["small"].startswith("Too few recent sales for a line"), (q["lines"], q["small"]))
                ok(name + " E " + item + ": sales and asks both shown", (sold, ask, more) == want + (0,), (sold, ask, more))
            else: ok(name + " F " + item + ": a line of sales, and it says so", q["lines"] == 1 and q["small"].startswith("Line: middle sale by day"), (q["lines"], q["small"]))
            kinds = [x["f"] == "var(--orange)" for x in q["c"] if x["f"] == "var(--orange)" or x["st"] == "var(--ask)"]
            if not want or want[0]: ok(name + " H " + item + ": sales are drawn over asks", kinds == sorted(kinds) and True in kinds and False in kinds, kinds[:20])
            row = [x for x in q["trend"] if x[0] == item]
            if not mob: ok(name + " G " + item + ": the board's trend " + ("says too few sales" if want else "is drawn"), row and (row[0][1] == "Too few sales" and not row[0][2] if want else row[0][2]), row)
        if name == "phone":   # both plain visits are done: from here on visitors get the finished board
            SNAP["text"] = pg.evaluate("window.fmSnap()") or ""; w = json.loads(SNAP["text"] or "{}")
            ok("the finished board carries no list of copies per item", w and not [i["item"] for i in w["D"]["list"] if "_plainL" in i or "_offL" in i])
        ctx.close()
    b.close()
import shutil; shutil.rmtree(live, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
