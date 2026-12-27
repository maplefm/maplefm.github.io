"""An item an NPC buys for as much as "List at", or more, is never told to be listed: the card and the item page say to
sell it to the NPC and for how much. A made-up market through the real board (tools/snapshot.py), the item page builder
(tools/itempages.py) and the page's live numbers (item/live.js).
Run: python3 tests/npc-advice.py  (exit 1 on any failure)"""
import sys, os, json, re, time, tempfile, shutil, subprocess, random
from playwright.sync_api import sync_playwright
root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")); fails = []
def ok(n, c, note=""):
    print(("ok   " if c else "FAIL ") + n + (" | " + str(note)[:300] if note and not c else ""), flush=True); c or fails.append(n)
items = json.load(open(root + "/data/itemdb.json"))["items"]; npc = {}
for r in items: npc.setdefault(r[0], []).append(r[6] or 0)
# item: its sales, what the card must say (the NPC's price, or None for List at), a cheaper shop up now
CASES = {"Blue-Ribboned Giftbox": (50, 75), "Pig Ornament": (75, 75), "Rudolph Ornament": (76, None), "Santa Ornament": (200, None),
         "Yellow-Ribboned Giftbox": (77, 75, 75),                   # sells for more than the NPC pays, but List at follows the cheaper shop down to 75
         "Megaphone": (50, None), "Snail Shell": (1, None), "Maplemas Wreath": (200, None)}   # no NPC buys a Megaphone; 1 in the item list says no price is known; two items are called Maplemas Wreath, one of them no NPC buys
G, SA = "Blue-Ribboned Giftbox", "Santa Ornament"; ZEN = dict(CASES, **{G: (200, None), SA: (50, 75)})   # Zenith's own prices: these two the other way round
for n, v in dict({n: [75] for n in CASES}, **{"Megaphone": [0], "Snail Shell": [1], "Maplemas Wreath": [0, 300]}).items(): assert sorted(set(npc[n])) == v, (n, npc[n])
live = tempfile.mkdtemp(); os.makedirs(live + "/data"); shutil.copy(root + "/data/itemdb.json", live + "/data/itemdb.json"); out = tempfile.mkdtemp(); now = int(time.time())
def world(name, cases):
    """The world's board from its own made-up scans: the summary, the public prices, the finished board."""
    rnd, rows, z = random.Random(5), [], name == "zenith"
    def add(i, p, ago, sold=True):
        k = len(rows); t = now - ago
        rows.append(dict({"s": "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize(), "i": i, "p": p, "q": 1, "t": t, "fs": t, "so": sold, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1}, **dict({"ss": t} if sold else {}, **({"w": "Zenith"} if z else {}))))
    for i, c in cases.items():
        for k in range(8): add(i, c[0], 1200 + k * 900)
        if len(c) > 2: add(i, c[2], 600, False)
    for k in range(180): add("Red Potion", 50, 2900 + k * 30)
    json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4], "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": now, "rows": rows[j::3]}
               for j, w in enumerate(("Alpha", "Bravo", "Charlie"))], open(live + "/data/inbox%s.json" % ("-zenith" if z else ""), "w"))
    o = out + "/" + name; os.makedirs(o); r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, o + "/summary.json"], env=dict(os.environ, SNAP_OUT=o + "/snap.json", SNAP_WORLD="zenith" if z else ""), capture_output=True, text=True, timeout=600)
    try: S = {x["item"]: x for x in json.load(open(o + "/summary.json"))["rows"]}; P = json.load(open("%s/prices-%s.json" % (o, name))); snap = open(o + "/snap.json").read()
    except Exception: print((r.stdout + r.stderr)[-500:]); sys.exit(1)
    pub = {x["item"]: x for x in P["rows"]}
    for i, c in cases.items():
        p, n, v = c[0], c[1], S[i].get("v2") or {}; ok("A %s, %s: priced at %d, %s" % (name, i, p, "the NPC's %d is kept" % n if n else "no NPC price beside it"), S[i]["typ"] == p and v.get("live") and v.get("npc") == n, (S[i]["typ"], v))
        ok("B %s, %s: the public file has %s" % (name, i, "the NPC's price third" if n else "two numbers"), pub[i].get("v2p") == [v.get("la"), v.get("gb")] + ([n] if n else []), pub[i].get("v2p"))
    return S, P, snap
S, P, board = world("windia", CASES); SZ, PZ, _ = world("zenith", ZEN); Y = S["Yellow-Ribboned Giftbox"]["v2"]
ok("A the cheaper shop pulls List at down to the NPC's price, Sells for stays over it", Y.get("la", 99) <= 75 < Y.get("sf", 0), Y)
# the item pages, built from the public summary. The builder keeps records beside its tools, so it works in a copy
w = out + "/w"; shutil.copytree(root + "/tools", w + "/tools"); shutil.copytree(root + "/data", w + "/data"); os.makedirs(out + "/pages/item")
for f in os.listdir(root):
    if f not in ("tools", "data", ".git"): os.symlink(root + "/" + f, w + "/" + f)
for n, j in (("guide", {"ids": {i: next(r[1] for r in items if r[0] == i) for i in CASES}, "items": {}}), ("world", {"maps": {}, "mobs": {}})): json.dump(j, open(out + "/" + n + ".json", "w"))
b = subprocess.run([sys.executable, w + "/tools/itempages.py", out + "/windia/summary-public.json", out + "/pages", out + "/guide.json", out + "/world.json", root + "/assets/training-notes.json"], cwd=w, capture_output=True, text=True, timeout=300)
slug = lambda i: re.sub(r"[^a-z0-9]+", "-", i.lower()).strip("-")
def page(i):
    try: return open("%s/pages/item/%s/index.html" % (out, slug(i)), encoding="utf-8").read()
    except OSError: return ""
if not page("Santa Ornament"): print((b.stdout + b.stderr)[-900:])
few = lambda n: "%d" % round(n) if n >= 10 else "%g" % n
want = lambda i, C=CASES, S=S: ("Sell to an NPC for %d" % C[i][1] if C[i][1] else "List at %d" % (S[i]["v2"]["la"])) + " · Good buy under " + few(S[i]["v2"]["gb"])
line = lambda h: re.sub(r"<[^>]+>", "", (re.search(r'<p class="note v2p">.*?</p>', h) or [""])[0])
for i in CASES: ok("C %s: its page says %s" % (i, want(i)), line(page(i)) == want(i), line(page(i)))
CORS = {"Access-Control-Allow-Origin": "https://maplefm.test", "Access-Control-Allow-Credentials": "true"}; CT = {"html": "text/html", "json": "application/json", "js": "application/javascript", "css": "text/css"}
prices = {"w": P}
def answer(route, req):
    u = req.url.split("?")[0].split("#")[0]; J = lambda b: route.fulfill(status=200, content_type="application/json", headers=dict(CORS, **{"Access-Control-Allow-Origin": "*"} if "raw." in u else {}), body=b)
    if u.endswith("/data/snap"): return J(board)
    if u.endswith("/data/snap-status"): return J(json.dumps({"at": json.loads(board)["at"], "board": 0}))
    if "/data/prices-" in u: return J(json.dumps(PZ if "zenith" in u else prices["w"]))
    m = re.match(r"https://maplefm\.test/item/([a-z0-9-]+)/$", u)
    if m: return route.fulfill(status=200, content_type="text/html", body=page(next(i for i in CASES if slug(i) == m[1])))
    f = os.path.join(root, u[21:] or "index.html") if u.startswith("https://maplefm.test/") else live + u[u.index("/live/") + 5:] if "/live/" in u else ""
    if f and os.path.isfile(f): return route.fulfill(status=200, content_type=CT.get(f.rsplit(".", 1)[-1], "application/octet-stream"), body=open(f, "rb").read())
    route.fulfill(status=404, body="") if f else route.abort()
with sync_playwright() as p:
    br = None
    for kw in ({"channel": "chrome"}, {}):
        try: br = p.chromium.launch(proxy={"server": "http://127.0.0.1:9"}, **kw); break
        except Exception as e: print("launch", str(e)[:100])
    for phone in (False, True):
        c = br.new_context(viewport={"width": 390 if phone else 1400, "height": 900}, is_mobile=phone, has_touch=phone); pg = c.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.route("**/*", answer)
        pg.goto("https://maplefm.test/index.html", wait_until="domcontentloaded"); pg.wait_for_function("() => window.fmD && fmD() && !fmD().preview && fmD().snap", timeout=60000)
        for i, (price, n, *_) in CASES.items():
            pg.evaluate("n => { location.hash = '#item=' + encodeURIComponent(n); }", i)
            t = pg.wait_for_function("n => { var ip = document.querySelector('#ip'), t = ip && ip.dataset.item === n && ip.querySelector('.ih') && ip.innerText; return t && /Sells for/i.test(t) && t; }", arg=i, timeout=15000).json_value(); t = " ".join(t.split())
            good = re.search(r"Sell to an NPC %d\b" % n, t, re.I) and not re.search("List at", t, re.I) if n else re.search(r"List at %d\b" % S[i]["v2"]["la"], t, re.I) and not re.search("Sell to an NPC", t, re.I)
            good = good and re.search(r"Sells for %d\b" % price, t, re.I) and re.search(r"Good buy under %s\b" % re.escape(few(S[i]["v2"]["gb"])), t, re.I)
            ok("D %s, %s: the card says %s" % ("phone" if phone else "desktop", i, "what it sells for, to sell to an NPC for %d" % n if n else "what it sells for, and List at"), good, t[:300])
        ok("D %s: no errors" % ("phone" if phone else "desktop"), not errs, errs[:2]); c.close()
    READ = "() => { var e = document.querySelector('.v2p'), u = document.getElementById('upd'); return u && /live as of/i.test(u.textContent) && { t: e ? e.textContent : '' }; }"
    def visit(i, world=""):
        c = br.new_context(); pg = c.new_page(); pg.route("**/*", answer); pg.goto("https://maplefm.test/item/%s/%s" % (slug(i), world), wait_until="load"); t = pg.wait_for_function(READ, timeout=15000).json_value()["t"]; c.close(); return t
    ok("E the page's live numbers keep both lines", visit(G) == want(G) and visit(SA) == want(SA), (visit(G), visit(SA)))
    # built when an NPC paid less than List at, read when it pays more, and the other way round
    row = {x["item"]: x for x in P["rows"]}; prices["w"] = dict(P, rows=[dict(row[G], item=SA), dict(row[SA], item=G)])
    ok("E and change them when the price has moved since the page was built", visit(SA) == want(G) and visit(G) == want(SA), (visit(SA), visit(G)))
    prices["w"] = P; z = (visit(G, "?w=zenith"), visit(SA, "?w=zenith")); ok("E and a Zenith player gets Zenith's own", z == (want(G, ZEN, SZ), want(SA, ZEN, SZ)) and "List at" in z[0] and "NPC" in z[1], z)
    br.close()
shutil.rmtree(live, ignore_errors=True); shutil.rmtree(out, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
