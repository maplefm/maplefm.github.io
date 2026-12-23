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
def play(world, shop, cur, name="", cfgx=None, looks=4, step=1.2, extra=None, L=None, t0=None, times=None, curs=None):
    w.WORLD[0] = world; LOG.clear(); NET.clear(); GRABS.clear(); FINDS.clear()
    w.send_inbox.__defaults__[0].update(sent={}, full=0); w.send_inbox.__defaults__[0].pop("started", None)
    now = {"cur": cur}; pic = {"im": screen(shop, cur, extra), "cur": cur}
    def frame():
        if pic["cur"] != now["cur"]: pic.update(im=screen(shop, now["cur"], extra), cur=now["cur"])
        return pic["im"]
    def grab(sct, g, b): GRABS.append(tuple(b)); return frame().crop(tuple(int(v) for v in b))
    w.grab = grab; w.cursor_pos = lambda: now["cur"]; w.worker.last_shop = None
    st = w.Store(tmp + "/s%f.json" % time.time(), 14); STORE[0] = st; jobs = queue.Queue(); L = L or w.LoopState()
    cfg = dict(w.DEFAULTS, name=name, save_review=False, boards=False, world=world, **(cfgx or {})); kinds = []; L.last_chat = 1e12
    w.inv_ready.__defaults__[0].update(pos=None, since=0, done=None)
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
if _find: w.find_shop_box = lambda img: (FINDS.append(1), _find(img))[1]
full = lambda: len(FINDS)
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
    ok(W + ": own bag only for minutes: says no shop window was seen", any("No shop window seen" in x for x in l), l)
    k, l, n, _ = play(W, None, None, times=[0, 1, 20, 21], curs=hov[:4])
    ok(W + ": own bag for a moment: no note yet", not any("No shop window seen" in x for x in l), l)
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
def playsize(world, size, d, cur_d=None):
    W_, H_ = size; cfg = dict(w.DEFAULTS, name="", save_review=False, boards=False, world=world)
    k = max(1.0, min(W_ / 1920, H_ / 1080)); vw, vh = int(round(W_ / k)), int(round(H_ / k))
    sb, _ = w.place(cfg, [0, 0, vw, vh])
    im = Image.new("RGB", (vw, vh), (120, 130, 120)); dr = ImageDraw.Draw(im); x, y = sb[0] + d[0], sb[1] + d[1]
    dr.rectangle([x, y, x + 242, y + 395], fill=(225, 225, 230)); dr.rectangle([x + P[0], y + P[1], x + P[2], y + P[3]], fill=(40, 55, 110)); im.paste(BTN, (x + 142, y + 52))
    big = im.resize((W_, H_), Image.LANCZOS) if k > 1 else im
    w.grab = ORIG_GRAB; w.HOOKS["grab"] = lambda g, b: big.crop(tuple(int(v) for v in b))
    game = w.view(cfg, [0, 0, W_, H_]); w.cursor_pos = lambda: (x + 60, y + 165)
    w.WORLD[0] = world; LOG.clear(); NET.clear(); w.send_inbox.__defaults__[0].update(sent={}, full=0); w.send_inbox.__defaults__[0].pop("started", None)
    st = w.Store(tmp + "/z%f.json" % time.time(), 14); jobs = queue.Queue(); L = w.LoopState(); L.last_chat = 1e12; kinds = []; t0 = time.time()
    w.inv_ready.__defaults__[0].update(pos=None, since=0, done=None)
    for i in range(4):
        w.look(cfg, None, game, t0 + i * 1.2, L, jobs, st)
        while not jobs.empty(): j = jobs.get(); kinds.append(j[0]); w.handle_job(cfg, j[0], j[1], j[2], st)
    w.send_inbox(cfg, st.published_docs()); w.HOOKS["grab"] = None; w.view(cfg, [0, 0, 1920, 1080])
    return kinds, list(LOG), list(NET)
for W in ("Windia", "Zenith"):
    for size in ((1920, 1080), (1366, 768), (1280, 720), (2560, 1440), (3840, 2160)):
        for label, d in (("where it opens", (0, 0)), ("60 px higher", (0, -60)), ("150 px left", (-150, 0))):
            if size[1] < 800 and d == (0, -60): d = (0, -40)        # a 720-768 px window has less room above the shop
            k, l, n = playsize(W, size, d)
            ok("%s %dx%d: shop %s: read and received once" % (W, size[0], size[1], label), "shop" in k and len(n) == 1 and any("Received by Club FM: 1 price for " + W in x for x in l), (k, l[-3:], len(n)))
# what the player is told about sending: received only on Club FM's own "ok", anything else waits and goes again
import urllib.error, io
def herr(c): return urllib.error.HTTPError("https://api.maplefm.gg/inbox", c, "x", {}, io.BytesIO(b'{"error":"x"}'))
for W in ("Windia", "Zenith"):
    for label, ans, want in (("Club FM says ok", b'{"ok":true}', "Received by Club FM: 1 price for " + W),
                             ("Club FM refuses: slow down", herr(429), "Not sent yet: Club FM asked this PC to slow down"),
                             ("Club FM can't read it", herr(400), "Not sent yet: Club FM couldn't read the upload"),
                             ("Club FM server error", herr(500), "Not sent yet: Club FM answered with error 500"),
                             ("a page from something in between (200, not Club FM's ok)", b"<html>Sign in to this Wi-Fi</html>", "Not sent yet: Club FM's answer didn't confirm"),
                             ("Club FM says not ok", b'{"ok":false}', "Not sent yet: Club FM's answer didn't confirm"),
                             ("no connection", OSError("down"), "Not sent yet: Club FM couldn't be reached")):
        ANSWER[0] = ans
        k, l, n, _ = play(W, (0, -60), (at[0], at[1] - 60))
        ok(W + ": " + label + ": the player is told '" + want[:40] + "...'", any(want in x for x in l), l)
        if "Received" not in want:
            ok(W + ": " + label + ": never called received", not any("Received by Club FM" in x or x.split(" ", 1)[-1].startswith("sent ") for x in l), l)
            ok(W + ": " + label + ": says the prices wait on this PC and go again", any("Kept on this PC and sent again in a few minutes" in x for x in l), l)
            # sent again on the next try, with the same reading time, once Club FM answers ok
            first = [r for x in n for r in json.loads(__import__("zlib").decompress(__import__("base64").b64decode(x["z"])))[0]["rows"]] if n else []
            ANSWER[0] = b'{"ok":true}'; NET.clear(); LOG.clear()
            w.send_inbox(dict(w.DEFAULTS, name="", world=W), STORE[0].published_docs())
            again = [r for x in NET for r in json.loads(__import__("zlib").decompress(__import__("base64").b64decode(x["z"])))[0]["rows"]]
            ok(W + ": " + label + ": the next try sends the same listing with its first reading time, then says received",
               len(again) == 1 and (not first or again[0].get("t") == first[0].get("t")) and any("Received by Club FM: 1 price" in x for x in LOG), (first, again, LOG))
    ANSWER[0] = b'{"ok":true}'
    k, l, n, _ = play(W, (0, -60), (at[0], at[1] - 60))
    ok(W + ": the shop line says the prices are saved and waiting to send", any("saved, waiting to send" in x for x in l), l)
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
print(fails, "failed"); sys.exit(1 if fails else 0)
