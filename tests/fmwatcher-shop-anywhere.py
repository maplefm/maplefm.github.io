"""FM Watcher finds a shop window that isn't in the middle of the game, says when only the player's own items are
being read, and still reads the character for Earn when a name is typed. Runs FM Watcher's own loop on made-up
screens: a made-up shop (its real Buy Item and Leave Store buttons from download/stream/shop_buttons.png, a made-up
name plate), no network. The reading of the shop's and popup's text is stood in for: this tests where FM Watcher
looks, not how it reads. python3 tests/fmwatcher-shop-anywhere.py [repo root]"""
import sys, os, json, shutil, tempfile, queue, time, urllib.parse
from PIL import Image, ImageDraw
ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), ".."))
tmp = tempfile.mkdtemp(); src = tmp + "/w"; shutil.copytree(ROOT + "/download/source", src)
for f in os.listdir(ROOT + "/scan/py"):
    if f.endswith(".json") and not os.path.isfile(src + "/" + f): shutil.copy(ROOT + "/scan/py/" + f, src)
sys.path.insert(0, src); os.chdir(src)
import fmparse, watcher as w
fails = 0
def ok(n, c, x=""):
    global fails; print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300])); fails += not c
G = [0, 0, 1920, 1080]; S = w.DEFAULTS["shop_region"]; ORIG_GRAB = w.grab; P = fmparse.SHOP["plate"]; LOG = []; NET = []; GRABS = []
w.HOOKS["log"] = lambda *a: LOG.append(" ".join(map(str, a)))
ANSWER = [b'{"ok":true}']; STORE = [None]
class R:
    def read(self):
        a = ANSWER[0]
        if isinstance(a, Exception): raise a
        return a
    def __enter__(self): return self
    def __exit__(self, *a): pass
w.urllib.request.urlopen = lambda r, timeout=0: (NET.append(json.loads(urllib.parse.parse_qs(r.data.decode())["m"][0])), R())[1] if r.data else (_ for _ in ()).throw(OSError("off"))
TIP = {"name": "Diamond Ore", "stats": {}, "lines": ["Diamond Ore"]}
fmparse.read_tooltip = lambda *a, **k: json.loads(json.dumps(TIP))
_REAL_READ = fmparse.read_shop_checked
fmparse.read_shop_checked = lambda img: {"seller": "MadeUp", "rows": [{"i": "Diamond Ore", "p": 9000, "q": 1, "known": True, "so": False, "y": 150}], "dropped": 0, "title": ""}
BTN = Image.open(ROOT + "/download/stream/shop_buttons.png").convert("RGB")
def screen(shop, cur, extra=None):
    im = Image.new("RGB", (1920, 1080), (120, 130, 120)); d = ImageDraw.Draw(im)
    if shop is not None:
        x, y = S[0] + shop[0], S[1] + shop[1]
        d.rectangle([x, y, x + 242, y + 395], fill=(225, 225, 230)); d.rectangle([x + P[0], y + P[1], x + P[2], y + P[3]], fill=(40, 55, 110))
        im.paste(BTN, (x + 142, y + 52))
    if extra: extra(d, im)
    if cur:
        cx, cy = cur; d.rectangle([cx + 2, cy + 4, cx + 262, cy + 260], fill=(30, 40, 80))
        for i in range(6): d.rectangle([cx + 20, cy + 30 + i * 18, cx + 120, cy + 33 + i * 18], fill=(255, 255, 255))
    return im
def play(world, shop, cur, name="", cfgx=None, looks=4, step=1.2, extra=None, L=None, t0=None, times=None, curs=None, keep_noshop=False):
    w.WORLD[0] = world; LOG.clear(); NET.clear(); GRABS.clear(); FINDS.clear()
    w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={}); w.send_inbox.__defaults__[0].pop("started", None)
    now = {"cur": cur}; pic = {"im": screen(shop, cur, extra), "cur": cur}
    def frame():
        if pic["cur"] != now["cur"]: pic.update(im=screen(shop, now["cur"], extra), cur=now["cur"])
        return pic["im"]
    def grab(sct, g, b): GRABS.append(tuple(b)); return frame().crop(tuple(int(v) for v in b))
    w.grab = grab; w.cursor_pos = lambda: now["cur"]; w.worker.last_shop = None
    st = w.Store(tmp + "/s%f.json" % time.time(), 14); STORE[0] = st; jobs = queue.Queue(); L = L or w.LoopState()
    cfg = dict(w.DEFAULTS, name=name, save_review=False, boards=False, world=world, **(cfgx or {})); kinds = []; L.last_chat = 1e12
    w.inv_ready.__defaults__[0].update(pos=None, since=0, done=None)
    if not keep_noshop and hasattr(w, "NOSHOP"): w.NOSHOP["said"] = 0.0
    if not keep_noshop and hasattr(w, "MAYBE"): w.MAYBE.update(said=0.0, names=set())
    t0 = time.time() if t0 is None else t0
    for k, tk in enumerate(times or [k * step for k in range(looks)]):
        if curs: now["cur"] = curs[k]
        w.look(cfg, None, G, t0 + tk, L, jobs, st)
        while not jobs.empty():
            j = jobs.get(); kinds.append(j[0]); w.handle_job(cfg, j[0], j[1], j[2], st)
    r = w.send_inbox(cfg, st.published_docs())
    if os.environ.get("LOGS"):                                         # the player's window, for pictures
        with open(os.environ["LOGS"], "a") as f: f.write(json.dumps({"world": world, "shop": shop, "answer": repr(ANSWER[0])[:40], "log": LOG}) + "\n")
    return kinds, list(LOG), list(NET), L
at = (S[0] + 60, S[1] + 165)
FINDS = []; _find = getattr(w, "find_shop_box", None)          # an older watcher.py has no search at all
if _find: w.find_shop_box = lambda img: (FINDS.append(img.size), _find(img))[1]
full = lambda: sum(1 for z in FINDS if tuple(z) == (1920, 1080))     # the drawn-size tries (smaller sizes) are counted apart
for W in ("Windia", "Zenith"):
    k, l, n, _ = play(W, (0, 0), at)
    ok(W + ": shop in the middle: read and sent, no whole-screen search", "shop" in k and len(n) == 1 and full() == 0, (k, n, full()))
    for label, d in (("60 px higher", (0, -60)), ("150 px to the left", (-150, 0)), ("at the top left corner", (-S[0], -S[1])),
                     ("at the bottom right corner", (1920 - 243 - S[0], 1080 - 396 - S[1])), ("10 px lower", (0, 10))):
        cur = (at[0] + d[0], at[1] + d[1])
        k, l, n, _ = play(W, d, cur)
        ok(W + ": shop " + label + ": found, read and sent once", "shop" in k and len(n) == 1 and n[0].get("rows") is not None or ("shop" in k and len(n) == 1), (k, l, n))
        # within about 10 px the middle still looks like a shop and is read there, as before (not changed here)
        ok(W + ": shop " + label + ": says it read the shop away from the middle", d == (0, 10) or any("away from the middle" in x for x in l), l)
    # own bag only, for over three minutes: a plain note, nothing sent
    hov = [(1500, 500), (1500, 500), (1300, 520), (1300, 520), (1100, 540), (1100, 540)]
    k, l, n, _ = play(W, None, None, times=[0, 1, 100, 101, 200, 201], curs=hov)
    ok(W + ": own bag only: sell list, nothing sent", set(k) <= {"inv"} and "inv" in k and not n, (k, n))
    ok(W + ": own items hovered: 'No shop detected' at once, and only once for 3 items", sum("No shop detected · Nothing sent." in x for x in l) == 1 and "No shop detected" in (l[0] if l else ""), l)
    ok(W + ": own items hovered: each new item 'added to your private sell list on this PC. Nothing sent.'", sum("added to your private sell list on this PC. Nothing sent." in x for x in l) == 1, l)
    k, l, n, _ = play(W, None, None, times=[0, 1, 20, 21], curs=hov[:4], keep_noshop=True)
    ok(W + ": own items hovered again in the same minute: not said again", not any("No shop detected" in x for x in l), l)
# not a shop: orange buttons with no name plate, a name plate with no buttons, a shop cut off by the edge
def orange_only(d, im): im.paste(BTN, (300, 200)); im.paste(BTN, (1400, 700))
def nofind(l, L): return not any("away from the middle" in x for x in l) and getattr(L, "shop_at", None) is None
k, l, n, L = play("Zenith", None, None, extra=orange_only)
ok("orange buttons without a shop's name plate: no shop", "shop" not in k and not n and nofind(l, L), (k, n, l))
def plate_only(d, im): d.rectangle([500 + P[0], 300 + P[1], 500 + P[2], 300 + P[3]], fill=(40, 55, 110))
k, l, n, L = play("Zenith", None, None, extra=plate_only)
ok("a name plate without the buttons: no shop", "shop" not in k and not n and nofind(l, L), (k, n))
def no_leave(d, im):        # a shop's plate and its Buy Item button, but nothing where Leave Store sits
    x, y = 400, 300; d.rectangle([x, y, x + 242, y + 395], fill=(225, 225, 230))
    d.rectangle([x + P[0], y + P[1], x + P[2], y + P[3]], fill=(40, 55, 110)); im.paste(BTN.crop((0, 0, BTN.width, 56)), (x + 142, y + 52))
k, l, n, L = play("Zenith", None, None, extra=no_leave)
ok("a Buy Item button with no Leave Store under it: no shop", "shop" not in k and not n and nofind(l, L), (k, n, l))
for label, d in (("right", (1920 - 200 - S[0], 0)), ("bottom", (0, 1080 - 300 - S[1]))):
    k, l, n, L = play("Zenith", d, None)
    ok("a shop partly past the " + label + " edge: not read", "shop" not in k and not n and nofind(l, L), (k, n, l))
# the search is rationed: at most one whole-screen look every 1.5 s while no shop is in the middle
k, l, n, _ = play("Zenith", None, None, looks=30, step=0.1)
ok("no shop anywhere, 30 looks in 3 s: at most 2 whole-screen searches", full() <= 2, full())
# a found shop is kept without searching again, and searched for again once it moves
k, l, n, L = play("Zenith", (0, -60), None, looks=10, step=0.5)
ok("a found shop is reused: one search in five seconds of looks", full() == 1, full())
k, l, n, L = play("Zenith", (-150, 40), None, looks=20, step=0.1, L=L, t0=time.time() + 100)
ok("the shop moved again: found at its new place", getattr(L, "shop_at", None) == [S[0] - 150, S[1] + 40, S[0] - 150 + 243, S[1] + 40 + 396], getattr(L, "shop_at", None))
# switched off: the old behaviour
k, l, n, _ = play("Zenith", (0, -60), (at[0], at[1] - 60), cfgx={"find_shop": False})
ok("find_shop false in config.json: only the middle is looked at", "shop" not in k and not n and full() == 0, (k, n))
# other window sizes: smaller windows show the same-size shop, centred; bigger ones are the same picture scaled up
# (Windows display scaling only changes the window's pixel size, which is what these cover)
def playsize(world, size, d, cur_d=None, exact=False, tipx=None):
    rs = fmparse.read_shop_checked; rt = fmparse.read_tooltip; w.worker.last_shop = None; w.MAYBE.update(said=0.0, names=set())
    if exact: fmparse.read_shop_checked = lambda img: dict(rs(img), fast=True)      # the seller read by the exact letter reader
    if tipx is not None: fmparse.read_tooltip = lambda *a, **k: {"name": "Diamond Ore", "stats": dict(tipx), "lines": ["Diamond Ore"]}
    W_, H_ = size; cfg = dict(w.DEFAULTS, name="", save_review=False, boards=False, world=world)
    k = max(1.0, min(W_ / 1920, H_ / 1080)); vw, vh = int(round(W_ / k)), int(round(H_ / k))
    sb, _ = w.place(cfg, [0, 0, vw, vh])
    im = Image.new("RGB", (vw, vh), (120, 130, 120)); dr = ImageDraw.Draw(im); x, y = sb[0] + d[0], sb[1] + d[1]
    dr.rectangle([x, y, x + 242, y + 395], fill=(225, 225, 230)); dr.rectangle([x + P[0], y + P[1], x + P[2], y + P[3]], fill=(40, 55, 110)); im.paste(BTN, (x + 142, y + 52))
    big = im.resize((W_, H_), Image.LANCZOS) if k > 1 else im
    w.grab = ORIG_GRAB; w.HOOKS["grab"] = lambda g, b: big.crop(tuple(int(v) for v in b))
    game = w.view(cfg, [0, 0, W_, H_]); w.cursor_pos = lambda: (x + 60, y + 165)
    w.WORLD[0] = world; LOG.clear(); NET.clear(); w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={}); w.send_inbox.__defaults__[0].pop("started", None)
    st = w.Store(tmp + "/z%f.json" % time.time(), 14); jobs = queue.Queue(); L = w.LoopState(); L.last_chat = 1e12; kinds = []; t0 = time.time()
    w.inv_ready.__defaults__[0].update(pos=None, since=0, done=None)
    for i in range(4):
        w.look(cfg, None, game, t0 + i * 1.2, L, jobs, st)
        while not jobs.empty(): j = jobs.get(); kinds.append(j[0]); w.handle_job(cfg, j[0], j[1], j[2], st)
    w.send_inbox(cfg, st.published_docs()); w.HOOKS["grab"] = None; w.view(cfg, [0, 0, 1920, 1080])
    fmparse.read_shop_checked = rs; fmparse.read_tooltip = rt
    return kinds, list(LOG), list(NET)
# a window stretched by Windows display scaling: the seller's name only by the text readers (they agreed on wrong
# spellings on real pictures), so the shop isn't sent and the player is told; popups read only by text keep no stats
for W in ("Windia", "Zenith"):
    for size in ((2400, 1350), (2880, 1620)):
        k, l, n = playsize(W, size, (0, 0))
        ok("%s %dx%d stretched, seller not read exactly: nothing sent" % (W, size[0], size[1]), "shop" in k and not n, (k, l[-3:], n))
        ok("%s %dx%d stretched, seller not read exactly: player told the shop can't be read" % (W, size[0], size[1]), sum("Shop not recognised" in x for x in l) == 1, l)
        k, l, n = playsize(W, size, (0, 0), exact=True)
        ok("%s %dx%d, seller read exactly: sent" % (W, size[0], size[1]), "shop" in k and len(n) == 1, (k, l[-3:], len(n)))
    k, l, n = playsize(W, (1920, 1080), (0, 0))
    ok(W + " 1920x1080, seller by the text readers: sent as before", "shop" in k and len(n) == 1, (k, l[-3:], len(n)))
    # at a stretched window a popup read only by the text reader keeps no stats; an exact read keeps them
    w.MAYBE.update(said=0.0, names=set())
    k, l, n = playsize(W, (2880, 1620), (0, 0), exact=True, tipx={"ATT": 99})
    dec = lambda posts: json.dumps([json.loads(__import__("zlib").decompress(__import__("base64").b64decode(m["z"]))) for m in posts if m.get("z")])
    ok(W + " 2880x1620: popup read by text only: price sent, its stats not", len(n) == 1 and '"p": 9000' in dec(n) and '"ATT"' not in dec(n), dec(n)[:300])
    k, l, n = playsize(W, (2880, 1620), (0, 0), exact=True, tipx={"ATT": 99, "_ex": 1})
    ok(W + " 2880x1620: popup read exactly: its stats kept", len(n) == 1 and '"ATT": 99' in dec(n), dec(n)[:300])
# a game set to a smaller size than the screen and blown up to fill it (the owner's real pictures: 1366 x 768 on a
# 4K screen, 2.8 times): the UI is drawn at 1366 x 768 size, so the window is read at that size once a shop shows it
def playdrawn(world, drawn, size, exact=False, shop=True, looks=6, buttons=True):
    rs = fmparse.read_shop_checked; w.worker.last_shop = None; w.MAYBE.update(said=0.0, names=set())
    if exact: fmparse.read_shop_checked = lambda img: dict(rs(img), fast=True)
    cfg = dict(w.DEFAULTS, name="", save_review=False, boards=False, world=world)
    vw, vh = drawn; sb, _ = w.place(cfg, [0, 0, vw, vh])
    im = Image.new("RGB", (vw, vh), (120, 130, 120)); dr = ImageDraw.Draw(im); x, y = sb[0], sb[1]
    if shop:
        dr.rectangle([x, y, x + 242, y + 395], fill=(225, 225, 230)); dr.rectangle([x + P[0], y + P[1], x + P[2], y + P[3]], fill=(40, 55, 110))
        if buttons: im.paste(BTN, (x + 142, y + 52))
    big = im.resize(size, Image.LANCZOS)
    w.grab = ORIG_GRAB; w.HOOKS["grab"] = lambda g, b: big.crop(tuple(int(v) for v in b))
    kx = size[0] / vw; w.cursor_pos = lambda: (int((x + 60) * kx / w.VIEW["k"][0]), int((y + 165) * kx / w.VIEW["k"][1]))
    w.WORLD[0] = world; LOG.clear(); NET.clear(); w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={}); w.send_inbox.__defaults__[0].pop("started", None)
    st = w.Store(tmp + "/d%f.json" % time.time(), 14); jobs = queue.Queue(); L = w.LoopState(); L.last_chat = 1e12; kinds = []; t0 = time.time()
    w.inv_ready.__defaults__[0].update(pos=None, since=0, done=None)
    try:
        for i in range(looks):
            game = w.view(cfg, [0, 0, size[0], size[1]])        # as the main loop does before every look
            w.look(cfg, None, game, t0 + i * 1.6, L, jobs, st)
            while not jobs.empty(): j = jobs.get(); kinds.append(j[0]); w.handle_job(cfg, j[0], j[1], j[2], st)
        w.send_inbox(cfg, st.published_docs())
    finally:
        w.HOOKS["grab"] = None; w.view(cfg, [0, 0, 1920, 1080]); fmparse.read_shop_checked = rs
    return kinds, list(LOG), list(NET)
for W in ("Windia", "Zenith"):
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1366, 768), (3840, 2160), exact=True)
    ok(W + ": game drawn at 1366x768 on a 4K screen: the size is found from the shop", w.DRAWN.get((3840, 2160)) == (1366, 768), dict(w.DRAWN))
    ok(W + ": game drawn at 1366x768 on a 4K screen, seller read exactly: the shop is read and sent", "shop" in k and len(n) == 1, (k, l[-3:], len(n)))
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1366, 768), (3840, 2160))
    ok(W + ": game drawn at 1366x768 on a 4K screen, seller not read exactly: nothing sent, the player told once", "shop" in k and not n and sum("Shop not recognised" in x for x in l) == 1, (k, l[-3:], len(n)))
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1366, 768), (3840, 2160), shop=False)
    ok(W + ": a 4K screen with no shop open: the size isn't changed and nothing happens", not w.DRAWN and not k and not n, (dict(w.DRAWN), k, len(n)))
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1366, 768), (3840, 2160), buttons=False)
    ok(W + ": a 4K screen with a navy name plate but no shop buttons (an NPC window): the size isn't changed, nothing sent", not w.DRAWN and not n, (dict(w.DRAWN), k, len(n)))
    w.DRAWN.clear(); w.DRAWN[(3840, 2160)] = (1366, 768)
    k, l, n = playdrawn(W, (1920, 1080), (3840, 2160), exact=True)
    ok(W + ": the game set back to 1920x1080 in the same window: found again at that size and read", w.DRAWN.get((3840, 2160)) == (1920, 1080) and len(n) == 1, (dict(w.DRAWN), k, len(n)))
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1600, 900), (2560, 1440), exact=True)
    ok(W + ": game drawn at 1600x900 on a 1440p screen: found and read", w.DRAWN.get((2560, 1440)) == (1600, 900) and len(n) == 1, (dict(w.DRAWN), k, len(n)))
    w.DRAWN.clear()
# a game set to 1366 x 768 played in a WINDOW (the owner's Windows check, Dec 24: a 1920 x 1080 window, the game drawn
# smaller and stretched to fill it; the public version saw no shop and wrote hovered items to the sell list)
for W in ("Windia", "Zenith"):
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1366, 768), (1920, 1080), exact=True)
    ok(W + ": 1920x1080 window, game drawn at 1366x768: the size is found from the shop", w.DRAWN.get((1920, 1080)) == (1366, 768), dict(w.DRAWN))
    ok(W + ": 1920x1080 window, game drawn at 1366x768, seller read exactly: the shop is read and sent", "shop" in k and len(n) == 1, (k, l[-3:], len(n)))
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1366, 768), (1920, 1080))
    ok(W + ": 1920x1080 window, seller not read exactly: nothing sent, the player told once, no sell list line", "shop" in k and not n and sum("Shop not recognised" in x for x in l) == 1 and not any("sell list" in x and "added" not in x.lower() for x in l), (k, l[-3:], len(n)))
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1366, 768), (1920, 1080), shop=False)
    ok(W + ": 1920x1080 window with no shop open: the size isn't changed and nothing happens", not w.DRAWN and not k and not n, (dict(w.DRAWN), k, len(n)))
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1366, 768), (1920, 1080), buttons=False)
    ok(W + ": 1920x1080 window, a navy plate without shop buttons: the size isn't changed, nothing sent", not w.DRAWN and not n, (dict(w.DRAWN), k, len(n)))
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1366, 768), (1600, 900), exact=True)
    ok(W + ": 1600x900 window, game drawn at 1366x768: found and sent", w.DRAWN.get((1600, 900)) == (1366, 768) and len(n) == 1, (dict(w.DRAWN), k, len(n)))
    w.DRAWN.clear(); w.DRAWN[(1920, 1080)] = (1366, 768)
    k, l, n = playdrawn(W, (1920, 1080), (1920, 1080), exact=True)
    ok(W + ": the game set back to 1920x1080 in that window: read as is again and sent", w.DRAWN.get((1920, 1080)) == (1920, 1080) and len(n) == 1, (dict(w.DRAWN), k, len(n)))
    w.DRAWN.clear()
    k, l, n = playdrawn(W, (1920, 1080), (1920, 1080), exact=True)
    ok(W + ": an ordinary 1920x1080 game: read as before, no drawn size set", not w.DRAWN and len(n) == 1, (dict(w.DRAWN), k, len(n)))
w.DRAWN.clear()
_big = Image.new("RGB", (1920, 1080), (120, 130, 120)); _cfg = dict(w.DEFAULTS, name="", save_review=False, boards=False)
w.view(_cfg, [0, 0, 1920, 1080]); t0 = time.perf_counter()
for i in range(5): w.find_drawn_size(None, [0, 0, 1920, 1080], _big)
cost = (time.perf_counter() - t0) / 5 * 1000
ok("the drawn-size search at a 1920x1080 window with no shop costs under 400 ms (measured %.0f ms; at most one every 4.5 s)" % cost, cost < 400, cost)

# a shop pushed against the game's left edge: the game keeps the window on screen, its picture starts 6 px off it
for W in ("Windia", "Zenith"):
    k, l, n, _ = play(W, (-S[0] - 6, 0), (at[0] - S[0] - 6, at[1]))
    ok(W + ": shop against the left edge: found, read and sent once", "shop" in k and len(n) == 1, (k, l[-3:], len(n)))
    _neg = [b for b in GRABS if b[0] < 0 or b[1] < 0]
    ok(W + ": shop against the left edge: nothing outside the game is ever taken (no box past its edge)", not _neg, _neg[:3])
_g = []; _orig = w.grab; w.grab = lambda sct, g, b: (_g.append(list(b)), Image.new("RGB", (max(1, int(b[2] - b[0])), max(1, int(b[3] - b[1])))))[1]
pic = w.grab_inside(None, G, [-6, 10, 237, 406]); w.grab = _orig
ok("a shop past the left edge is taken from inside the game only, the rest black", all(b[0] >= 0 and b[1] >= 0 for b in _g) and pic.size == (243, 396), _g)
# another window in front of the game (a browser, a store page): no pictures kept, and nothing looked at when it covers most of it
class FakeU:
    def __init__(self, owner): self.owner = owner
    def WindowFromPoint(self, pt): return self.owner(pt.x, pt.y)
    def GetAncestor(self, h, flag): return h
GW = [100, 50, 1920, 1080]
_saved = list(w._W32); w._W32[:] = [(FakeU(lambda x, y: 111), None)]; w.GAME_HWND[0] = 111
ok("game window in front everywhere: no point covered", w.covered_points(GW) == 0)
w._W32[:] = [(FakeU(lambda x, y: 222 if x > 1500 else 111), None)]
ok("a browser over the right third of the game: 3 points covered", w.covered_points(GW) == 3)
w._W32[:] = [(FakeU(lambda x, y: 222 if x > 600 else 111), None)]
ok("a browser over most of the game: 6 points covered", w.covered_points(GW) == 6)
w._W32[:] = [(FakeU(lambda x, y: 222 if (x > 1900 and y < 120) else 111), None)]
ok("a small label in the top right corner (a frame counter): no point covered", w.covered_points(GW) == 0)
w._W32[:] = [(FakeU(lambda x, y: 1 / 0), None)]
ok("an error while asking Windows: counts as not covered (as before)", w.covered_points(GW) == 0)
w.GAME_HWND[0] = None
ok("game window not known: not covered (as before)", w.covered_points(GW) == 0)
w._W32[:] = _saved
_here = w.HERE; w.HERE = tempfile.mkdtemp()
try:
    cpic = Image.new("RGB", (50, 50))
    w.COVER[0] = 2; w.frame_save({"save_review": True}, "rest", cpic, {}); w.review_save({"save_review": True, "review_limit": 50}, "shop", cpic, {})
    ok("with part of the game covered no picture is saved", not os.path.exists(os.path.join(w.HERE, "frames")) and not os.path.exists(os.path.join(w.HERE, "review")))
    w.COVER[0] = 0; w.frame_save({"save_review": True}, "rest", cpic, {}); w.review_save({"save_review": True, "review_limit": 50}, "shop", cpic, {})
    ok("with the game uncovered pictures are saved as before", len(os.listdir(os.path.join(w.HERE, "frames"))) > 0 and len(os.listdir(os.path.join(w.HERE, "review"))) > 0)
finally:
    w.HERE = _here; w.COVER[0] = 0
wsrc = open(w.__file__, encoding="utf-8").read()
_i = [wsrc.find(x) for x in ("COVER[0] = covered_points(game)", "if COVER[0] >= 5:", "elif look(cfg, sct, view(cfg, game)")]
ok("the main loop counts covered points, then skips looking while most of the game is covered", -1 not in _i and _i[0] < _i[1] < _i[2], _i)
# NPC talk windows and scenery where the shop opens passed the name-plate test: the shop's buttons must be there too
def plate_at_shop(d, im): d.rectangle([S[0] + P[0], S[1] + P[1], S[0] + P[2], S[1] + P[3]], fill=(40, 55, 110))
for W in ("Windia", "Zenith"):
    k, l, n, _ = play(W, None, at, extra=plate_at_shop)
    ok(W + ": a name plate where the shop opens but no buttons: not read as a shop, nothing sent", "shop" not in k and not n, (k, n))
for W in ("Windia", "Zenith"):
    for size in ((1920, 1080), (1366, 768), (1280, 720), (2560, 1440), (3840, 2160)):
        for label, d in (("where it opens", (0, 0)), ("60 px higher", (0, -60)), ("150 px left", (-150, 0))):
            if size[1] < 800 and d == (0, -60): d = (0, -40)        # a 720-768 px window has less room above the shop
            k, l, n = playsize(W, size, d, exact=True)
            ok("%s %dx%d: shop %s: read and received once" % (W, size[0], size[1], label), "shop" in k and len(n) == 1 and any(W + " · Club FM confirmed receipt of 1 price." in x for x in l), (k, l[-3:], len(n)))
# what the player is told about sending: received only on Club FM's own "ok", anything else waits and goes again
import urllib.error, io
def herr(c): return urllib.error.HTTPError("https://api.maplefm.gg/inbox", c, "x", {}, io.BytesIO(b'{"error":"x"}'))
for W in ("Windia", "Zenith"):
    for label, ans, want in (("Club FM says ok", b'{"ok":true}', W + " · Club FM confirmed receipt of 1 price."),
                             ("Club FM refuses: slow down", herr(429), "Club FM asked us to slow down · 1 price queued for retry."),
                             ("Club FM server error", herr(500), "Receipt unconfirmed · 1 price saved on this PC. Will retry automatically."),
                             ("a page from something in between (200, not Club FM's ok)", b"<html>Sign in to this Wi-Fi</html>", "Receipt unconfirmed · 1 price saved on this PC. Will retry automatically."),
                             ("Club FM says not ok", b'{"ok":false}', "Receipt unconfirmed · 1 price saved on this PC. Will retry automatically."),
                             ("the browser loses its connection (599)", herr(599), "Can't reach Club FM · 1 price saved on this PC. Will retry automatically."),
                             ("no connection", urllib.error.URLError("down"), "Can't reach Club FM · 1 price saved on this PC. Will retry automatically."),
                             ("the answer is cut off after the upload went out", ConnectionResetError("reset"), "Receipt unconfirmed · 1 price saved on this PC. Will retry automatically."),
                             ("ok given as 1, not true", b'{"ok":1}', "Receipt unconfirmed · 1 price saved on this PC. Will retry automatically."),
                             ("ok given as text", b'{"ok":"true"}', "Receipt unconfirmed · 1 price saved on this PC. Will retry automatically.")):
        ANSWER[0] = ans
        k, l, n, _ = play(W, (0, -60), (at[0], at[1] - 60))
        ok(W + ": " + label + ": the player is told '" + want[:40] + "...'", any(want in x for x in l), l)
        if "confirmed receipt" not in want:
            ok(W + ": " + label + ": never called received", not any("confirmed receipt" in x or x.split(" ", 1)[-1].startswith("sent ") for x in l), l)
            ok(W + ": " + label + ": says the price is kept on this PC for a retry", any("Will retry automatically" in x or "queued for retry" in x for x in l), l)
            # sent again on the next try, with the same reading time, once Club FM answers ok
            first = [r for x in n for r in json.loads(__import__("zlib").decompress(__import__("base64").b64decode(x["z"])))[0]["rows"]] if n else []
            ANSWER[0] = b'{"ok":true}'; NET.clear(); LOG.clear()
            w.send_inbox(dict(w.DEFAULTS, name="", world=W), STORE[0].published_docs())
            again = [r for x in NET for r in json.loads(__import__("zlib").decompress(__import__("base64").b64decode(x["z"])))[0]["rows"]]
            ok(W + ": " + label + ": the next try sends the same listing with its first reading time, then says received",
               len(again) == 1 and (not first or again[0].get("t") == first[0].get("t")) and any("confirmed receipt of 1 price" in x for x in LOG), (first, again, LOG))
    # a refusal that would only repeat: said once, kept on the PC, not sent again until a restart; a new listing still goes
    for code in (400, 413):
        ANSWER[0] = herr(code)
        k, l, n, _ = play(W, (0, -60), (at[0], at[1] - 60))
        ok(W + ": Club FM refuses (%d): the player is told 'Club FM refused 1 price · Kept on this PC, not sent again until FM Watcher restarts.'" % code,
           any("Club FM refused 1 price · Kept on this PC, not sent again until FM Watcher restarts. Updating FM Watcher may fix this." in x for x in l)
           and not any("Will retry" in x or "confirmed receipt" in x for x in l), l)
        ANSWER[0] = b'{"ok":true}'; NET.clear(); LOG.clear()
        w.send_inbox(dict(w.DEFAULTS, name="", world=W), STORE[0].published_docs())
        ok(W + ": Club FM refused (%d): the same listing is not sent again, and nothing more is said" % code, not NET and not LOG, (len(NET), LOG))
        w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={}); w.send_inbox.__defaults__[0].pop("started", None)    # a restart
        w.send_inbox(dict(w.DEFAULTS, name="", world=W), STORE[0].published_docs())
        ok(W + ": Club FM refused (%d): after a restart it is sent once more" % code, len(NET) == 1 and any("confirmed receipt of 1 price" in x for x in LOG), (len(NET), LOG))
    ANSWER[0] = b'{"ok":true}'
    k, l, n, _ = play(W, (0, -60), (at[0], at[1] - 60))
    ok(W + ": after a shop is read the player sees '" + W + " · 1 price saved on this PC. Waiting to send.'", any(x.endswith(W + " · 1 price saved on this PC. Waiting to send.") for x in l), l)
# the character for Earn: a typed name stays the name; a linked watcher still reads and sends the character as ign
import ocrlib
ocrlib.ocr_lines = lambda img, **k: [{"text": "Hermit", "x": 10, "y": 5}, {"text": "MadeUpChar", "x": 12, "y": 20}]
def hud(cfg):
    st = w.hud_name.__defaults__[0]; st.update(votes={}, last=0.0, set=None, dumped=True)
    for _ in range(6): st["last"] = 0.0; w.hud_name(None, G, cfg)
    return cfg
w.grab = lambda sct, g, b: Image.new("RGB", (int(b[2] - b[0]), int(b[3] - b[1])))
real_cfg = os.path.join(src, "config.json"); saved = json.load(open(real_cfg)) if os.path.isfile(real_cfg) else None
c = hud(dict(w.DEFAULTS, name="Typed"))
ok("a typed name, not linked: the character isn't read (as before)", not c.get("ign") and c["name"] == "Typed", c.get("ign"))
c = hud(dict(w.DEFAULTS, name="Typed", linked=True))
ok("a typed name, linked for Earn: the character is read for Earn", c.get("ign") == "MadeUpChar", c.get("ign"))
ok("a typed name, linked for Earn: the typed name stays the name", c["name"] == "Typed", c["name"])
c = hud(dict(w.DEFAULTS, name=""))
ok("no typed name: the character becomes the name (as before)", c.get("ign") == "MadeUpChar" and c["name"] == "MadeUpChar", c)
if saved is not None: json.dump(saved, open(real_cfg, "w"), indent=2)
# the tip no longer tells players to move the shop window
src_txt = open(ROOT + "/download/source/watcher.py", encoding="utf-8").read()
ok("no tip tells players to drag the shop window", "Drag the shop window" not in src_txt)
ok("the browser scanner runs the same watcher.py", src_txt == open(ROOT + "/scan/py/watcher.py", encoding="utf-8").read())
# ---- section 5 cases: lost answer after storing, uploads in parts, restart, scrolling, look-alike copies, private items, speed
import zlib, base64 as b64, random, threading
def rows_of(posts):
    out = []
    for m in posts: out += [r for d in json.loads(zlib.decompress(b64.b64decode(m["z"]))) for r in d["rows"]] if m.get("n", 1) == 1 else []
    return out
def strip(r): r = dict(r); r.pop("_o", None); return json.dumps(r, sort_keys=True)
for W in ("Windia", "Zenith"):
    # Club FM stores the upload, but the answer is lost on the way back: told "unconfirmed", then the same rows go again
    ANSWER[0] = TimeoutError("answer lost after storing"); k, l, n, _ = play(W, (0, -60), (at[0], at[1] - 60)); first = rows_of(n)
    ok(W + ": answer lost after storing: told 'Receipt unconfirmed', not 'can't reach'", any("Receipt unconfirmed · 1 price saved on this PC. Will retry automatically." in x for x in l), l)
    ANSWER[0] = b'{"ok":true}'; NET.clear(); LOG.clear(); w.send_inbox(dict(w.DEFAULTS, name="", world=W), STORE[0].published_docs()); again = rows_of(NET)
    ok(W + ": answer lost after storing: the retry sends the very same rows (same reading time), so Club FM's duplicate check sees one listing",
       first and [strip(r) for r in first] == [strip(r) for r in again], (first, again))
    # restart after a failed send: the saved store and a fresh watcher send the same rows again
    ANSWER[0] = herr(500); k, l, n, _ = play(W, (0, -60), (at[0], at[1] - 60)); first = rows_of(n); STORE[0].save()
    re_st = w.Store(STORE[0].path, 14) if hasattr(STORE[0], "path") else None
    w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={}); w.send_inbox.__defaults__[0].pop("started", None)
    ANSWER[0] = b'{"ok":true}'; NET.clear(); LOG.clear()
    w.send_inbox(dict(w.DEFAULTS, name="", world=W), (re_st or STORE[0]).published_docs()); again = rows_of(NET)
    ok(W + ": restart after a failed send: the saved prices go again with their first reading time", re_st is not None and first and [strip(r) for r in first] == [strip(r) for r in again], (re_st is not None, first, again))
    # scrolling under a still pointer: the shop changes, both pages of rows are read and sent; two copies differing only in stats both stay
    page = [0]
    def shop_pages(img):
        page[0] += 1; p_ = 1 if page[0] <= 2 else 2
        rows = [{"i": "Diamond Ore" if p_ == 1 else "Gold Ore", "p": 9000 + p_, "q": 1, "known": True, "so": False, "y": 150}]
        if p_ == 2: rows += [{"i": "Work Gloves", "p": 5000, "q": 1, "known": True, "so": False, "y": 190, "k": "DEF 3"}, {"i": "Work Gloves", "p": 5000, "q": 1, "known": True, "so": False, "y": 230, "k": "DEF 4"}]
        return {"seller": "MadeUp", "rows": rows, "dropped": 0, "title": ""}
    real_rs = fmparse.read_shop_checked; fmparse.read_shop_checked = shop_pages
    def flip(d, im): pass
    w.masked_hash_real = getattr(w, "masked_hash_real", w.masked_hash); hs = iter(range(10**6))
    w.masked_hash = lambda *a, **k2: (next(hs) // 2)       # the shop picture changes every second look (a scroll)
    k, l, n, _ = play(W, (0, -60), (at[0], at[1] - 60), looks=6, step=1.2)
    w.masked_hash = w.masked_hash_real; fmparse.read_shop_checked = real_rs
    got = rows_of(n); names = sorted((r.get("i"), r.get("k", "")) for r in got)
    ok(W + ": scrolling under a still pointer: rows of both pages are sent, both Work Gloves copies kept", ("Diamond Ore", "") in names and ("Gold Ore", "") in names and sum(x[0] == "Work Gloves" for x in names) == 2, names)
    # private items never go up: hover your own item, then read a shop: only the shop's rows are sent
    TIP["name"] = "MadeUp Private Ring"; TIP["lines"] = ["MadeUp Private Ring"]
    k, l, n, L = play(W, None, None, times=[0, 1], curs=[(1500, 500), (1500, 500)])
    TIP["name"] = "Diamond Ore"; TIP["lines"] = ["Diamond Ore"]
    k2, l2, n2, _ = play(W, (0, -60), (at[0], at[1] - 60), L=L, t0=time.time() + 5)
    sent = json.dumps(n + n2) + json.dumps(rows_of(n2))
    ok(W + ": a private sell-list item is never in an upload", "Private Ring" not in sent and not n and len(n2) == 1, (len(n), len(n2)))
# thread 02's F1: an orange block on sky blue is no shop, and doesn't stop a real moved shop being found
def sky_block(d, im):
    # thread 02's sky: a band of (90, 160, 230) across the top, the middle of the game left plain, with plain orange signs on it
    d.rectangle([0, 0, 1919, 300], fill=(90, 160, 230)); d.rectangle([300, 200, 370, 230], fill=(240, 140, 40)); d.rectangle([1500, 150, 1570, 180], fill=(240, 140, 40))
for W in ("Windia", "Zenith"):
    k, l, n, L = play(W, None, None, extra=sky_block)
    ok(W + ": an orange block on sky blue: no shop", "shop" not in k and not n and nofind(l, L), (k, l))
    def sky_and_shop(d, im):
        sky_block(d, im); x, y = S[0] - 150, S[1] + 40
        d.rectangle([x, y, x + 242, y + 395], fill=(225, 225, 230)); d.rectangle([x + P[0], y + P[1], x + P[2], y + P[3]], fill=(40, 55, 110)); im.paste(BTN, (x + 142, y + 52))
    k, l, n, L = play(W, None, (S[0] - 150 + 60, S[1] + 40 + 165), extra=sky_and_shop)
    ok(W + ": an orange block on sky blue and a moved shop: the shop is found and sent", "shop" in k and len(n) == 1, (k, l[-3:]))
    k, l, n, L = play(W, None, None, times=[0, 1, 2, 3], curs=[(1500, 500)] * 2 + [(1300, 520)] * 2, extra=sky_block)
    ok(W + ": an orange block on sky blue: the player's own items still reach the sell list, with 'No shop detected'", any("added to your private sell list" in x for x in l) and any("No shop detected" in x for x in l), l)
# The reported case (Zenith, channel 1, 1920 x 1080, publishing on): a shop open the whole time, yet every hovered item
# went on the sell list. A shop FM Watcher can't read must never put someone's item on the player's own sell list.
def shop_img(plate=(40, 55, 110)):
    s_ = Image.new("RGB", (243, 396), (225, 225, 230)); d_ = ImageDraw.Draw(s_)
    d_.rectangle([P[0], P[1], P[2], P[3]], fill=plate); s_.paste(BTN, (142, 52)); return s_
def unread(kind):
    k_ = {"125": 1.25, "150": 1.5}.get(kind, 1.0); sp = shop_img((80, 80, 90) if kind == "grey" else (40, 55, 110))
    if k_ != 1.0: sp = sp.resize((round(243 * k_), round(396 * k_)), Image.BILINEAR)
    x, y = S[0] - (sp.width - 243) // 2, S[1] - (sp.height - 396) // 2
    def draw(d, im):
        im.paste(sp, (x, y))
        if kind == "cover": d.rectangle([x, y + 110, x + 120, y + 160], fill=(200, 190, 170))
        if kind == "wash": im.paste(im.point(lambda c: int(c * 0.55 + 105)))
    return draw, (x + round(80 * k_), y + round(248 * k_))
for W in ("Windia", "Zenith"):
    for kind, what in (("cover", "another window over its name plate"), ("grey", "a different-looking name plate"), ("125", "drawn 125% bigger"),
                       ("150", "drawn 150% bigger"), ("wash", "washed-out colours")):
        draw, cur = unread(kind)
        k, l, n, L = play(W, None, cur, extra=draw)
        ok(W + ": a shop that can't be read (" + what + "): the hovered item is not added to the sell list, nothing is sent, and the player is told",
           "shop" not in k and not n and not STORE[0].d.get("inv") and not any("sell list on this PC" in x for x in l)
           and any("Shop not recognised · A shop window seems to be open, but FM Watcher can't read it. Nothing sent, and nothing added to your sell list." in x for x in l)
           and any("Item seen · Diamond Ore. Not sent. Not added to your sell list." in x for x in l), (k, l))
    draw, cur = unread("cover")
    k, l, n, L = play(W, None, None, extra=draw, times=[0, 1, 2, 3, 4, 5], curs=[cur] * 2 + [(cur[0], cur[1] + 40)] * 2 + [cur] * 2)
    ok(W + ": the same unreadable shop, three hovers: one 'Shop not recognised', one 'Item seen' for the same item",
       sum("Shop not recognised" in x for x in l) == 1 and sum("Item seen" in x for x in l) == 1 and not STORE[0].d.get("inv"), l)
    # the player's own items still go on the sell list: no shop sign, an orange sign that is one bar, a shop's buttons far away
    def one_bar(d, im): d.rectangle([1150, 250, 1230, 264], fill=(255, 159, 92))
    for what, ex, cur in (("nothing else on screen", None, (1500, 500)), ("one orange bar beside it", one_bar, (1200, 300)),
                          ("a shop's buttons far from the pointer", orange_only, (1000, 300))):
        k, l, n, L = play(W, None, cur, extra=ex)
        ok(W + ": the player's own item (" + what + ") still goes on the sell list", any("added to your private sell list" in x for x in l)
           and not any("Item seen" in x for x in l) and not n, (k, l))
    draw, cur = unread("cover")
    L = play(W, None, cur, extra=draw)[3]
    k, l, n, L = play(W, (0, 0), at, L=L, keep_noshop=True)
    ok(W + ": a readable shop after an unreadable one is read and sent as usual", "shop" in k and len(n) == 1 and not any("Item seen" in x for x in l), (k, l))
    # an unreadable shop anywhere in the game, the pointer on its first or last row, left or right end
    for d_ in ((-600, -250), (650, 280), (-690, 300)):
        for rx, ry in ((50, 160), (200, 160), (50, 360), (200, 360)):
            sp = shop_img(); x, y = S[0] + d_[0], S[1] + d_[1]
            def draw(d, im, sp=sp, x=x, y=y): im.paste(sp, (x, y)); d.rectangle([x, y + 110, x + 120, y + 160], fill=(200, 190, 170))
            k, l, n, L = play(W, None, (x + rx, y + ry), extra=draw)
            ok(W + ": an unreadable shop moved by %s, pointer on its rows at %s: kept off the sell list" % (d_, (rx, ry)),
               "shop" not in k and not STORE[0].d.get("inv") and any("Item seen" in x_ for x_ in l), (k, l))
    # thread 02's backgrounds: the player's own bag over red or orange-red walls is no shop
    def bag(d, x, y):
        d.rectangle([x, y, x + 172, y + 230], fill=(50, 60, 80))
        for r_ in range(6):
            for c_ in range(4): d.rectangle([x + 8 + c_ * 40, y + 8 + r_ * 36, x + 40 + c_ * 40, y + 40 + r_ * 36], fill=[(240, 140, 40), (220, 40, 40), (90, 160, 230), (240, 200, 60)][(r_ + c_) % 4])
    def bricks(d, im):
        for y in range(0, 1080, 23):
            for x in range((y // 23 % 2) * -30, 1920, 63): d.rectangle([x, y, x + 60, y + 20], fill=(205, 95, 50))
        bag(d, 1300, 500)
    def planks(d, im):
        for y in range(0, 1080, 26): d.rectangle([0, y, 1920, y + 22], fill=(190, 70, 50))
        bag(d, 1300, 500)
    def below(d, im): im.paste(BTN, (1000, 450)); im.paste(BTN, (760, 150))
    k, l, n, L = play(W, None, (1000, 200), extra=below)
    ok(W + ": a shop's buttons below or left of the pointer don't keep the player's own item off the sell list",
       any("added to your private sell list" in x for x in l) and not any("Item seen" in x for x in l), (k, l))
    def mortar(d, im):           # thread 02's second round: light seams between orange bands
        d.rectangle([0, 0, 1920, 1080], fill=(205, 205, 205))
        for y in range(0, 1080, 23):
            for x in range((y // 23 % 2) * -30, 1920, 63): d.rectangle([x, y, x + 60, y + 20], fill=(205, 95, 50))
        bag(d, 1300, 500)
    def pale(d, im):
        d.rectangle([0, 0, 1920, 1080], fill=(215, 215, 220))
        for y in range(10, 1080, 26): d.rectangle([0, y, 1920, y + 22], fill=(190, 70, 50))
        bag(d, 1300, 500)
    def stripes(d, im):
        d.rectangle([0, 0, 1920, 1080], fill=(230, 230, 230))
        for y in range(20, 1080, 60): d.rectangle([1100, y, 1600, y + 10], fill=(240, 140, 40)); d.rectangle([1100, y + 22, 1600, y + 30], fill=(240, 140, 40))
        bag(d, 1300, 500)
    for what, ex in (("an orange-red brick wall", bricks), ("red wooden planks", planks), ("bricks with light grey mortar", mortar),
                     ("red planks with pale gaps", pale), ("a white wall with pairs of orange stripes", stripes)):
        k, l, n, L = play(W, None, (1360, 560), extra=ex)
        ok(W + ": the player's own bag over " + what + ": the item still goes on the sell list", any("added to your private sell list" in x for x in l)
           and not any("Item seen" in x for x in l), (k, l))
# a found shop's place is kept only while the whole shop is still there: a navy patch left at that place is no shop
k, l, n, L = play("Zenith", (-600, -250), (S[0] - 600 + 60, S[1] - 250 + 165))
def patch_left(d, im): d.rectangle([S[0] - 600 + P[0], S[1] - 250 + P[1], S[0] - 600 + P[2], S[1] - 250 + P[3]], fill=(40, 55, 110))
k2, l2, n2, L = play("Zenith", None, None, extra=patch_left, L=L)
ok("a kept shop place with only a navy patch left: not read as a shop", "shop" in k and "shop" not in k2 and not n2, (k, k2))
# a look-alike with plain outlined orange bars where the buttons are (no button text) is not a shop
def lookalike(d, im):
    x, y = S[0] - 600, S[1] - 250; d.rectangle([x, y, x + 242, y + 395], fill=(225, 225, 230)); d.rectangle([x + P[0], y + P[1], x + P[2], y + P[3]], fill=(40, 55, 110))
    for yy in (38, 58): d.rectangle([x + 145, y + 52 + yy - 1, x + 223, y + 52 + yy + 14], outline=(0, 0, 0), fill=(216, 117, 28))
k, l, n, L = play("Zenith", None, None, extra=lookalike)
ok("a look-alike with plain orange bars for buttons: not read as a shop", "shop" not in k and not n and nofind(l, L), (k, l))
# the shop-sign check itself: the usual size, 0.8 to 1.6 times, and what it must not take for a shop
sign = getattr(w, "shop_signs", lambda im: None)
for k_ in (0.8, 1.0, 1.25, 1.6):
    im = Image.new("RGB", (580, 720), (120, 130, 120)); b_ = BTN.resize((round(84 * k_), round(64 * k_)), Image.BILINEAR); im.paste(b_, (200, 300))
    ok("shop signs: the two orange buttons at %.2fx are seen" % k_, sign(im) is not None, sign(im))
im = Image.new("RGB", (580, 720), (120, 130, 120)); d = ImageDraw.Draw(im); d.rectangle([100, 100, 400, 400], fill=(240, 140, 40))
ok("shop signs: one big orange block is not a shop sign", sign(im) is None, sign(im))
im = Image.new("RGB", (580, 720), (120, 130, 120)); d = ImageDraw.Draw(im); d.rectangle([100, 100, 180, 114], fill=(255, 159, 92)); d.rectangle([100, 200, 180, 214], fill=(255, 159, 92))
ok("shop signs: two orange bars 100 rows apart are not a shop sign", sign(im) is None, sign(im))
im = Image.new("RGB", (580, 720), (120, 130, 120)); d = ImageDraw.Draw(im)
for y in range(0, 720, 26): d.rectangle([0, y, 580, y + 22], fill=(190, 70, 50))
ok("shop signs: red planks with dark gaps are not a shop sign", sign(im) is None, sign(im))
LIGHT = (225, 223, 213)
im = Image.new("RGB", (580, 720), (120, 130, 120)); d = ImageDraw.Draw(im); d.rectangle([98, 115, 182, 121], fill=LIGHT)
d.rectangle([100, 100, 180, 114], fill=(255, 159, 92)); d.rectangle([100, 122, 180, 136], fill=(255, 159, 92))
ok("shop signs: two stacked orange bars with light only between them are not a shop sign", sign(im) is None, sign(im))
im = Image.new("RGB", (580, 720), (120, 130, 120)); d = ImageDraw.Draw(im); d.rectangle([98, 86, 182, 99], fill=LIGHT)
d.rectangle([100, 100, 180, 114], fill=(255, 159, 92)); d.rectangle([100, 122, 180, 136], fill=(255, 159, 92))
ok("shop signs: two stacked orange bars with light only above them are not a shop sign", sign(im) is None, sign(im))
im = Image.new("RGB", (580, 720), (120, 130, 120)); d = ImageDraw.Draw(im); d.rectangle([60, 60, 260, 200], fill=LIGHT); d.rectangle([100, 100, 180, 114], fill=(255, 159, 92))
ok("shop signs: one orange button on the shop's light body is not a shop sign", sign(im) is None, sign(im))
im = Image.new("RGB", (580, 720), (225, 223, 213)); d = ImageDraw.Draw(im)
d.rectangle([100, 100, 400, 114], fill=(255, 159, 92)); d.rectangle([100, 122, 400, 136], fill=(255, 159, 92))
ok("shop signs: two stacked orange stripes far wider than a button are not a shop sign", sign(im) is None, sign(im))
im = Image.new("RGB", (580, 720), (225, 223, 213)); d = ImageDraw.Draw(im)
d.rectangle([100, 100, 176, 114], fill=(255, 159, 92)); d.rectangle([130, 122, 206, 136], fill=(255, 159, 92))
ok("shop signs: two orange bars that don't line up are not a shop sign", sign(im) is None, sign(im))
# the real buttons with one part of the shop's light body taken away: each part is needed
for what, box in (("above the buttons", (0, 0, 83, 36)), ("between the buttons", (0, 53, 83, 55)), ("left of the buttons", (0, 30, 4, 63)),
                  ("where Leave Store should be (one button only)", (0, 56, 83, 63))):
    b_ = BTN.copy(); ImageDraw.Draw(b_).rectangle(box, fill=(60, 60, 80) if "one button" not in what else (225, 223, 213))
    im = Image.new("RGB", (580, 720), (120, 130, 120)); im.paste(b_, (200, 300))
    ok("shop signs: the real buttons with nothing light " + what + " are not a shop sign" if "one button" not in what else "shop signs: the real Buy Item button alone is not a shop sign", sign(im) is None, sign(im))
im = Image.new("RGB", (580, 720), (225, 223, 213)); d = ImageDraw.Draw(im); d.rectangle([177, 90, 260, 150], fill=(60, 60, 80))
d.rectangle([100, 100, 176, 114], fill=(255, 159, 92)); d.rectangle([100, 122, 176, 136], fill=(255, 159, 92))
ok("shop signs: two button-sized bars with no light body to their right are not a shop sign", sign(im) is None, sign(im))
im = Image.new("RGB", (580, 720), (120, 130, 120)); d = ImageDraw.Draw(im); d.rectangle([100, 100, 180, 114], fill=(255, 159, 92)); d.rectangle([100, 122, 180, 136], fill=(255, 159, 92))
ok("shop signs: two stacked orange bars without the shop's light body are not a shop sign", sign(im) is None, sign(im))
# a too-big upload, and the waiting count over two uploads
w.urllib.request.urlopen = lambda r, timeout=0: (NET.append(json.loads(urllib.parse.parse_qs(r.data.decode())["m"][0])), R())[1]
ANSWER[0] = b'{"ok":true}'; w.WORLD[0] = "Zenith"
huge = [{"at": time.strftime("%Y-%m-%d") + "T12:00:00", "src": "shop", "rows": [{"s": "MadeUp", "i": "".join(random.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(200)), "p": i, "q": 1, "t": 1} for i in range(1500)]}]
random.seed(3); w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={}); NET.clear(); LOG.clear()
w.send_inbox(dict(w.DEFAULTS, name="", world="Zenith"), huge)
ok("a too-big upload: nothing sent, the player is told 'Too big to send · 1,500 prices kept on this PC, not sent again until FM Watcher restarts.'", not NET and any("Too big to send · 1,500 prices kept on this PC, not sent again until FM Watcher restarts." in x for x in LOG), LOG)
two = [{"at": time.strftime("%Y-%m-%d") + "T12:00:00", "src": "shop", "rows": [{"s": "MadeUp", "i": "Item %s%d" % (tag, i), "p": i + 1, "q": 1, "t": 1} for i in range(n_)]} for n_, tag in ((1500, "A"), (7, "B"))]
def second_fails(r, timeout=0):
    m = json.loads(urllib.parse.parse_qs(r.data.decode())["m"][0]); NET.append(m)
    if len(NET) > 1: raise urllib.error.URLError("down")
    return R()
w.urllib.request.urlopen = second_fails; w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={}); NET.clear(); LOG.clear()
w.send_inbox(dict(w.DEFAULTS, name="", world="Zenith"), two)
ok("two uploads, the second can't get through: the player is told only the 7 left are waiting", any("Can't reach Club FM · 7 prices saved on this PC" in x for x in LOG), LOG)
ok("two uploads, the second can't get through: the 1,500 that did arrive are said first", any("Zenith · Club FM confirmed receipt of 1,500 prices." in x for x in LOG)
   and [i for i, x in enumerate(LOG) if "confirmed receipt" in x][0] < [i for i, x in enumerate(LOG) if "Can't reach" in x][0], LOG)
w.urllib.request.urlopen = lambda r, timeout=0: (NET.append(json.loads(urllib.parse.parse_qs(r.data.decode())["m"][0])), R())[1]; NET.clear(); LOG.clear()
w.send_inbox(dict(w.DEFAULTS, name="", world="Zenith"), two)
ok("two uploads, then the retry: only the 7 left go again", len(rows_of(NET)) == 7 and any("confirmed receipt of 7 prices" in x for x in LOG), (len(rows_of(NET)), LOG))
def second_refused(r, timeout=0):
    m = json.loads(urllib.parse.parse_qs(r.data.decode())["m"][0]); NET.append(m)
    if len(NET) > 1: raise herr(400)
    return R()
w.urllib.request.urlopen = second_refused; ANSWER[0] = b'{"ok":true}'; w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={}); NET.clear(); LOG.clear()
w.send_inbox(dict(w.DEFAULTS, name="", world="Zenith"), two)
ok("two uploads, the second refused: the 1,500 are confirmed and the 7 are said to be refused and kept", any("Zenith · Club FM confirmed receipt of 1,500 prices." in x for x in LOG)
   and any("Club FM refused 7 prices · Kept on this PC" in x for x in LOG) and not any("Will retry" in x for x in LOG), LOG)
NET.clear(); LOG.clear(); w.send_inbox(dict(w.DEFAULTS, name="", world="Zenith"), two)
ok("two uploads, the second refused: nothing is sent again before a restart", not NET, len(NET))
w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={})
w.urllib.request.urlopen = lambda r, timeout=0: (NET.append(json.loads(urllib.parse.parse_qs(r.data.decode())["m"][0])), R())[1]
# an upload in parts where one part fails: nothing counts as received, and every part goes again
random.seed(7); w.WORLD[0] = "Zenith"
big = [{"at": time.strftime("%Y-%m-%d") + "T12:00:00", "src": "shop", "rows": [{"s": "MadeUp", "i": "".join(random.choice("abcdefghij") for _ in range(30)), "p": i, "q": 1, "t": 1}] } for i in range(1400)]
calls = {"n": 0}
def part_fail(r, timeout=0):
    m = json.loads(urllib.parse.parse_qs(r.data.decode())["m"][0]); calls["n"] += 1; NET.append(m)
    if m["k"] == 1 and calls.get("fail", True): calls["fail"] = False; raise urllib.error.URLError("dropped")
    return R()
w.urllib.request.urlopen = part_fail; ANSWER[0] = b'{"ok":true}'
w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={}); NET.clear(); LOG.clear()
r1 = w.send_inbox(dict(w.DEFAULTS, name="", world="Zenith"), big); parts1 = [(m["seq"], m["k"], m["n"]) for m in NET]
NET.clear(); l1 = list(LOG); LOG.clear()
r2 = w.send_inbox(dict(w.DEFAULTS, name="", world="Zenith"), big); parts2 = [(m["k"], m["n"]) for m in NET]
ok("an upload in parts with one part lost: not called received, then all parts sent again and received",
   parts1 and parts1[0][2] > 1 and r1 is False and not any("confirmed receipt" in x for x in l1) and any("Can't reach Club FM" in x for x in l1)
   and r2 is True and [p[0] for p in parts2] == list(range(parts2[0][1])) and any("Zenith · Club FM confirmed receipt of 1,400 prices." in x for x in LOG), (parts1, parts2, l1, LOG))
# detection keeps going while an upload is slow (the desktop sends on its own thread); and what the search costs
def slow(r, timeout=0): time.sleep(3); return R()
w.urllib.request.urlopen = slow
def time_looks(n_):
    im = screen((0, -60), None); w.grab = lambda sct, g, b: im.crop(tuple(int(v) for v in b)); w.cursor_pos = lambda: None
    st = w.Store(tmp + "/sp%f.json" % time.time(), 14); jobs = queue.Queue(); L = w.LoopState(); L.last_chat = 1e12; cfg = dict(w.DEFAULTS, name="", world="Zenith")
    t0 = time.perf_counter()
    for i in range(n_): w.look(cfg, None, G, 1000 + i * 0.1, L, jobs, st)
    return (time.perf_counter() - t0) / n_ * 1000
quiet = time_looks(30)
th = threading.Thread(target=w.send_inbox, args=(dict(w.DEFAULTS, name="", world="Zenith"), big)); w.send_inbox.__defaults__[0].update(sent={}, full=0, refused={}); th.start()
busy = time_looks(30); still = th.is_alive(); th.join()
ok("detection while a slow upload runs: looks go on at the same pace (%.1f ms quiet, %.1f ms during the upload)" % (quiet, busy), still and busy < quiet * 2 + 5, (quiet, busy, still))
def time_empty(n_):          # no shop anywhere: the cost of looking, with the search
    im0 = Image.new("RGB", (1920, 1080), (120, 130, 120)); w.grab = lambda sct, g, b: im0.crop(tuple(int(v) for v in b))
    st = w.Store(tmp + "/se%f.json" % time.time(), 14); jobs = queue.Queue(); L = w.LoopState(); L.last_chat = 1e12; cfg = dict(w.DEFAULTS, name="", world="Zenith")
    t0 = time.perf_counter()
    for i in range(n_): w.look(cfg, None, G, 1000 + i * 0.1, L, jobs, st)
    return (time.perf_counter() - t0) / n_ * 1000
print("     no shop open, average look: %.1f ms" % time_empty(60))
im = screen(None, None).crop((0, 0, 1920, 1080)); t0 = time.perf_counter()
for i in range(10): (w.find_shop_box(im) if hasattr(w, "find_shop_box") else None)
cost = (time.perf_counter() - t0) / 10 * 1000
ok("one whole-picture search with no shop open costs under 150 ms (measured %.0f ms; at most one every 1.5 s)" % cost, cost < 150, cost)

# the approved "Game covered" line: after 3 s with most of the game covered, once, and again only after it was clear
L = w.LoopState(); LOG.clear(); said = []
for i in range(40): said.append(w.covered_note(L, 1000 + i * 0.1, 6))
told = lambda: sum(w.COVERED_LINE in x for x in LOG)
ok("game covered for 4 s: the approved line is said once", sum(said) == 1 and told() == 1, (sum(said), LOG[-2:]))
ok("the line is the approved wording", w.COVERED_LINE == "Game covered \u00b7 Something is covering the game, so scanning is paused. Move it out of the way to carry on.")
L = w.LoopState(); LOG.clear()
for i in range(20): w.covered_note(L, 2000 + i * 0.1, 6 if i % 4 else 0)
ok("a window flicked past the game (never 3 s covered): nothing said", not LOG, LOG)
L = w.LoopState(); LOG.clear()
for i in range(40): w.covered_note(L, 3000 + i * 0.1, 3)
ok("a small part covered (3 of 9 points): nothing said", not LOG, LOG)
L = w.LoopState(); LOG.clear(); T = 4000
for i in range(40): w.covered_note(L, T + i * 0.1, 6)
for i in range(10): w.covered_note(L, T + 5 + i * 0.1, 0)
for i in range(40): w.covered_note(L, T + 7 + i * 0.1, 6)
ok("covered, clear, covered again within 10 minutes: said only once", told() == 1, LOG)
for i in range(5): w.covered_note(L, T + 800 + i * 0.1, 0)
for i in range(40): w.covered_note(L, T + 801 + i * 0.1, 6)
ok("clear and covered again after 10 minutes: said again", told() == 2, LOG)
L = w.LoopState(); LOG.clear()
for i in range(400): w.covered_note(L, 9000 + i * 5, 6)
ok("covered without a break for over half an hour: said only once", told() == 1, len(LOG))
_i = [wsrc.find(x) for x in ("COVER[0] = covered_points(game)", "covered_note(L, t, COVER[0])", "if COVER[0] >= 5:")]
ok("the main loop tells the player through covered_note before skipping the look", -1 not in _i and _i[0] < _i[1] < _i[2], _i)

# D4: at a scaled window with no shop open, the drawn-size search runs at most once every 4.5 s (each is a big resize)
calls = []; _fd = w.find_drawn_size
w.find_drawn_size = lambda *a: (calls.append(1), _fd(*a))[1]
def playquick(looks, step):
    cfg = dict(w.DEFAULTS, name="", save_review=False, boards=False, world="Windia")
    big = Image.new("RGB", (3840, 2160), (120, 130, 120)); w.DRAWN.clear()
    w.grab = ORIG_GRAB; w.HOOKS["grab"] = lambda g, b: big.crop(tuple(int(v) for v in b)); w.cursor_pos = lambda: (500, 400)
    st = w.Store(tmp + "/q%f.json" % time.time(), 14); jobs = queue.Queue(); L = w.LoopState(); L.last_chat = 1e12
    try:
        for i in range(looks): w.look(cfg, None, w.view(cfg, [0, 0, 3840, 2160]), 5000 + i * step, L, jobs, st)
    finally:
        w.HOOKS["grab"] = None; w.view(cfg, [0, 0, 1920, 1080])
try:
    calls.clear(); playquick(30, 0.1)
    ok("D4: 30 looks in 3 s at 4K with no shop: the drawn-size search runs at most once (ran %d)" % len(calls), len(calls) <= 1, len(calls))
    calls.clear(); playquick(40, 0.5)
    ok("D4: 40 looks in 20 s at 4K with no shop: the search runs about every 4.5 s, 3 to 5 times (ran %d)" % len(calls), 3 <= len(calls) <= 5, len(calls))
finally:
    w.find_drawn_size = _fd; w.DRAWN.clear()

# S3: with the browser's send hook, the chores hand the sending to it and never start the desktop sending thread
threads = []; _T = w.threading.Thread
class _NoThread:
    def __init__(self, *a, **k): threads.append(k.get("target"))
    def start(self): pass
    def is_alive(self): return False
def chores_once(answer):
    cfg = dict(w.DEFAULTS, name="", save_review=False, boards=False, world="Windia", publish=True, token="")
    st = w.Store(tmp + "/c%f.json" % time.time(), 14); st.fresh = True; st.dirty = False
    L = w.LoopState(); L.last_pub = 0.0; t = 10 ** 6
    w.main.stats_hour = int(t // 3600); w.main.first_note = True; w.check_update.last = t; w.main.sender = None
    sent = []; w.HOOKS["send"] = lambda c, docs: (sent.append(1), answer)[1]
    w.threading.Thread = _NoThread
    try: w.chores(cfg, t, L, st)
    finally: w.threading.Thread = _T; w.HOOKS["send"] = None
    return sent, L.last_pub, t
threads.clear(); sent, lp, t = chores_once(True)
ok("S3: browser chores with a sending due: the browser's hook is used, no desktop sending thread", len(sent) == 1 and not threads and lp == t, (sent, threads, lp))
threads.clear(); sent, lp, t = chores_once(False)
ok("S3: the hook says one is still out: nothing else is started and the time isn't moved on", len(sent) == 1 and not threads and lp == 0.0, (sent, threads, lp))
# ---- 2026.12.24.5: tonight's windowed game (a long seller name, the game blown up from 1366 x 768), speed
import numpy as _np
# a name long enough to touch the navy plate's left edge: its first letter was cut by the fixed margin
_pl = Image.new("RGB", (96, 24), (200, 200, 205)); _d = ImageDraw.Draw(_pl); _d.rectangle([6, 6, 90, 20], fill=(20, 30, 80))
_d.rectangle([6, 10, 6, 15], fill=(255, 255, 255)); _d.rectangle([10, 10, 12, 15], fill=(255, 255, 255))
_m = fmparse.glyphs.plate_mask(_pl)
ok("long seller name: a letter against the plate's left edge is kept", bool(_m[12, 6]) and bool(_m[12, 11]), _np.argwhere(_m)[:5])
ok("long seller name: the light frame around the plate is still left out", not _m[:, :6].any() and not _m[:6].any() and not _m[21:].any(), _np.argwhere(_m)[:5])
_pl2 = Image.new("RGB", (96, 24), (200, 200, 205))
ok("no navy plate found: the fixed margins as before", not fmparse.glyphs.plate_mask(_pl2)[:, :7].any() and not fmparse.glyphs.plate_mask(_pl2)[:, -6:].any())
_pl3 = Image.new("RGB", (96, 24), (200, 200, 205)); ImageDraw.Draw(_pl3).rectangle([20, 6, 90, 20], fill=(20, 30, 80))
_old = _np.asarray(_pl3.convert("RGB"), dtype=int).max(axis=2) > 150; _old[:6, :] = False; _old[-3:, :] = False; _old[:, :7] = False; _old[:, -6:] = False
ok("a dark patch that isn't where the plate sits: the fixed margins as before", (fmparse.glyphs.plate_mask(_pl3) == _old).all())
# the exact reader at several ink cuts: taken only when every try that reads at all agrees
_rp, _rn = fmparse.glyphs.read_price, fmparse.glyphs.read_name
_item = "Diamond Ore" if fmparse.glyph_item("Diamond Ore")[1] else None
_tile = Image.new("RGB", (243, 396), (230, 230, 230))
def _cuts(prices, names):
    fmparse.glyphs.read_price = lambda tile, cut=0.5: prices.get(cut)
    fmparse.glyphs.read_name = lambda tile, cut=0.5, split=True: names.get(cut)
    try: return fmparse.row_exact_scaled((_tile, None), 150)
    except Exception as e: return "error: " + type(e).__name__
    finally: fmparse.glyphs.read_price, fmparse.glyphs.read_name = _rp, _rn
ok("blown-up game: an item name the reader knows (test setup)", _item is not None)
ok("blown-up game: two cuts agree, the others read nothing: taken", _cuts({0.4: (1, 9000), 0.5: (1, 9000)}, {0.5: _item}) == ((1, 9000), _item))
ok("blown-up game: one cut reads another price: not taken", _cuts({0.4: (1, 9000), 0.5: (1, 8000)}, {0.5: _item}) is None)
ok("blown-up game: one cut reads another bundle size: not taken", _cuts({0.4: (1, 9000), 0.6: (4, 9000)}, {0.5: _item}) is None)
ok("blown-up game: one cut spells the name differently: not taken", _cuts({0.5: (1, 9000)}, {0.4: _item, 0.6: _item + "s"}) is None)
ok("blown-up game: a price but no item name: not taken", _cuts({0.5: (1, 9000)}, {}) is None)
ok("blown-up game: an item but no price: not taken", _cuts({}, {0.5: _item}) is None)
ok("blown-up game: every cut reads the same name, but it isn't a known item: not taken", _cuts({0.4: (1, 9000), 0.5: (1, 9000)}, {0.4: "Zzqx Made Up Thing", 0.5: "Zzqx Made Up Thing"}) is None)
# the seller check at a blown-up window: the several-cut read must match the text read letter for letter in length too
_ser, _ev2, _rs2 = fmparse.seller_exact_read, fmparse.exact_view, fmparse.glyphs.read_seller
fmparse.glyphs.read_seller = lambda plate, th=150: None; fmparse.exact_view = lambda r: None
try:
    fmparse.seller_exact_read = lambda r, a=None: "MadeUp"
    ok("seller check: the several-cut read agrees with the text read: exact", w.seller_exact(_tile, {"seller": "MadeUp"}))
    ok("seller check: same letters but another length: not exact", not w.seller_exact(_tile, {"seller": "Made.Up"}))
    ok("seller check: another name: not exact", not w.seller_exact(_tile, {"seller": "MadeUq"}))
finally:
    fmparse.seller_exact_read, fmparse.exact_view, fmparse.glyphs.read_seller = _ser, _ev2, _rs2
_sr = fmparse.glyphs.read_seller
fmparse.glyphs.read_seller = lambda plate, th=150: {150: "MadeUp", 170: "MadeUp"}.get(th)
ok("blown-up game: the seller read the same at both cuts: taken", fmparse.seller_exact_read(_tile) == "MadeUp")
fmparse.glyphs.read_seller = lambda plate, th=150: {150: "MadeUp", 170: "MadeUpp"}.get(th)
ok("blown-up game: the seller read two ways: not taken", fmparse.seller_exact_read(_tile) is None)
fmparse.glyphs.read_seller = lambda plate, th=150: {170: "MadeUp"}.get(th)
ok("blown-up game: the seller read at the stricter cut only: taken", fmparse.seller_exact_read(_tile) == "MadeUp")
fmparse.glyphs.read_seller = _sr
# a blown-up game: read_shop_checked tries the several-cut exact reader before the text readers, and only there
_ev, _rf, _rs, _sheet0 = fmparse.exact_view, fmparse.read_shop_fast, fmparse.read_shop_scaled, fmparse._sheet
_seen = []; _mark = {"seller": "MadeUp", "rows": [{"i": "x", "p": 1, "q": 1, "so": False, "known": True, "y": 150}], "fast": True}
fmparse.read_shop_fast = lambda r: None; fmparse._sheet = lambda r: None
fmparse.read_shop_scaled = lambda r, a: (_seen.append(1), _mark)[1]
try:
    fmparse.exact_view = lambda r: _tile
    ok("blown-up game: the several-cut exact reader reads the shop", _REAL_READ(_tile) is _mark and _seen == [1], _seen)
    _seen.clear(); fmparse.exact_view = lambda r: None
    ok("a game at its own size: the several-cut reader isn't used", _REAL_READ(_tile) is None and _seen == [], _seen)
finally:
    fmparse.exact_view, fmparse.read_shop_fast, fmparse.read_shop_scaled, fmparse._sheet = _ev, _rf, _rs, _sheet0
# an untouched shop is read a second time, once (sold rows and new items wait for two reads)
k, l, n, _ = play("Windia", (0, 0), None, looks=4, step=0.5)
ok("an untouched shop: read twice in two seconds, a second apart", k.count("shop") == 2, k)
k, l, n, _ = play("Windia", (0, 0), None, looks=20, step=0.5)
ok("an untouched shop for ten seconds: still read only twice", k.count("shop") == 2, k)
k, l, n, _ = play("Windia", (0, 0), None, looks=2, step=0.5)
ok("an untouched shop: not read again within the first second", k.count("shop") == 1, k)
# no shop open: looked for at least three times a second, whatever an older config.json says
import inspect as _insp
ok("no shop open: at most 0.3 s between looks", getattr(w, "IDLE_LOOK", 9) <= 0.3 and 'min(cfg["shop_every_seconds"], IDLE_LOOK)' in _insp.getsource(w.main))
print(fails, "failed"); sys.exit(1 if fails else 0)
