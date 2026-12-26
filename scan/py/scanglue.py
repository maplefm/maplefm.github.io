"""Browser scanner glue. FM Watcher's own loop (watcher.look, watcher.handle_job, watcher.chores) runs here on the
frames of a shared game window, so the browser reads, matches, sends and earns exactly like the download. This file
only supplies what Windows gives the watcher: pictures of parts of the game (from the shared frame, through the
page worker's canvas), where the in-game pointer is, and where the game sits inside the shared picture.

step(t) -> JSON text: what changed this look (the shop read, a popup read, the channel, log lines, counts).
"""
import json, re, time, hashlib
from PIL import Image
import numpy as np
import fmparse, glyphs, watcher
from js import grab_rect, frame_info

CUR = json.load(open(watcher.HERE + "/cursor.json"))
ST = {"t0": 0, "gw": None, "hold": None, "game": None, "fw": 0, "fh": 0, "L": None, "cfg": None, "cursor": None, "cur_t": 0.0, "find_t": 0.0, "log": [],
      "last_res": None, "sound": [], "started": False, "next_publish_ok": True}


class Jobs(list):
    """The watcher's job queue, run right after each look instead of on reader threads."""
    def put(self, x): self.append(x)
    def full(self): return len(self) >= 160
    def qsize(self): return len(self)


def _img(x, y, w, h):
    w, h = max(1, int(w)), max(1, int(h))
    buf = grab_rect(int(x), int(y), w, h)
    return Image.frombuffer("RGBA", (w, h), buf.to_bytes(), "raw", "RGBA", 0, 1).convert("RGB")


def _grab(game, box):
    l, t, r, b = box
    return _img(game[0] + l, game[1] + t, r - l, b - t)


def _cursor():
    c = ST["cursor"]
    return (c[0], c[1]) if c else None


def _log(line):
    ST["log"].append(line)
    if len(ST["log"]) > 200: del ST["log"][:100]


def _sound(kind):
    ST["sound"].append(kind)


DEFER = []
def _defer(fn, args):
    DEFER.append((fn, args))


def run_deferred():
    """Work the watcher would do on a side thread (fetching the hover list, uploading a popup picture): done here,
    after a look's result has gone back to the page, so a look is never held up by the network."""
    n = 0
    while DEFER and n < 4:
        fn, args = DEFER.pop(0); n += 1
        try: fn(*args)
        except Exception as e: _log("background error: " + str(e)[:200])
    return len(DEFER)


# ---------------------------------------------------------------- sending without waiting
# The watcher's own steps (watcher.send_inbox_steps) hand out each upload and take its answer. The worker sends each
# one with fetch and passes the answer back in, so looks go on while an upload is out. One sending at a time.
SEND = {"g": None, "req": None, "out": False, "result": None, "since": 0.0}

def _advance(val=None, err=None, first=False):
    g = SEND["g"]
    try:
        req = next(g) if first else (g.throw(err) if err is not None else g.send(val))
        SEND.update(req=req, out=False)
    except StopIteration as done:
        SEND.update(g=None, req=None, out=False, result=bool(done.value))
    except Exception as e:
        _log("send error: " + str(e)[:200]); SEND.update(g=None, req=None, out=False, result=False)

def _send(cfg, docs):
    """The watcher's chores asking to send: start, unless one is still out. True when started."""
    if SEND["g"] is not None: return False
    SEND.update(g=watcher.send_inbox_steps(cfg, docs, watcher.send_inbox.__defaults__[0]), result=None, since=time.time())
    _advance(first=True)
    return True

def send_next():
    """The next upload for the worker to send, once: '' when there's none (or it's already out)."""
    req = SEND["req"]
    if req is None or SEND["out"]: return ""
    SEND["out"] = True
    return json.dumps({"method": req.get_method(), "url": req.full_url, "body": (req.data or b"").decode("latin-1"),
                       "headers": {k: v for k, v in req.header_items() if k.lower() not in ("user-agent", "content-length")}})

def send_answer(status, text):
    """The answer to the upload that was out. 0 means no answer (no internet, timed out), as the desktop's
    errors would be; it's raised into the watcher's steps at the same place."""
    import urllib.error, io
    if SEND["g"] is None or not SEND["out"]: return
    status = int(status or 0)
    if status == 0 or status >= 400:
        _advance(err=urllib.error.HTTPError(SEND["req"].full_url, status or 599, "HTTP %s" % (status or 599), {}, io.BytesIO(str(text or "").encode())))
    else:
        _advance(val=str(text or "").encode("utf-8"))

def send_abort():
    """Something went wrong between the worker and these steps: stop this sending, unconfirmed. The prices stay
    unsent and go with the next one."""
    g = SEND["g"]
    SEND.update(g=None, req=None, out=False, result=False)
    try: g and g.close()
    except Exception: pass

def send_result():
    """None while sending, else whether the last sending was confirmed."""
    return None if SEND["g"] is not None else SEND["result"]


def init(name="", ign=""):
    """Load the watcher's store and settings, and point its hooks at the shared frame."""
    cfg = dict(watcher.load_config()) if hasattr(watcher, "load_config") else {}
    # "ign" is only ever the name read off the status bar (Earn confirms characters from it, Nov 30 2026); a typed
    # account name is shown as "name" and never sent as the character
    cfg.update({"publish": True, "save_review": False, "name": name, "ign": "", "browser": True})
    ST["hud"] = {"name": "", "browser": True}
    ST["cfg"] = cfg
    watcher.HOOKS.update({"grab": _grab, "cursor": _cursor, "log": _log, "sound": _sound, "defer": _defer, "send": _send})
    # worlds with fewer than 40 channels (Zenith): the watcher's reader first, then the short window
    if not getattr(fmparse.read_channel_dialog, "short", False):
        full = fmparse.read_channel_dialog
        def both(img): return full(img) or short_dialog(img)
        both.short = True
        fmparse.read_channel_dialog = both
    watcher.check_update.last = float("inf")       # the page is always the newest version: nothing to update
    watcher.check_update.restart = False
    ST["store"] = watcher.Store(watcher.HERE + "/watcher_data_v2.json", cfg.get("keep_days", 14))
    ST["store"].hot_fraction = cfg.get("hot_fraction", 0.5)
    ST["L"] = watcher.LoopState()
    ST["jobs"] = Jobs()
    ST["started"] = True
    ST["t0"] = time.time(); ST["ok_t"] = None; ST["gw"] = None; ST["hold"] = None; ST["chw_open"] = False; ST["picked"] = True
    ST["auto"] = None
    # the last moment the page and the game agreed is ok_t; the last pick by hand this visit is pick_t. The first
    # set_world of a visit only says where the page starts, so it is no pick (wset).
    ST["pick_t"] = None; ST["wset"] = False
    # listings read on an earlier visit before any world was picked or read off the game: their world is unknown, so
    # they are never sent (Dec 26 2026). Said once, then removed.
    n = _drop_unpicked()
    if n: _log("1 listing from your last visit wasn't sent: its world isn't known." if n == 1 else "%d listings from your last visit weren't sent: their world isn't known." % n)


def set_who(name="", ign=""):
    if ST["cfg"] is None: return
    ST["cfg"]["name"] = name


def set_world(world="Windia", picked=True):
    """The world being scanned (the page's World choice). Rows read from now on carry it; another world's rows
    never reach Windia's prices. Deal lines and coverage tips come from Windia's board, so they wait in Zenith.
    picked False: this browser never chose a world (Dec 26 2026). Nothing is sent until the player picks one
    or the game names it in the Change Channel window; what was read meanwhile then takes that world."""
    w = watcher.norm_world(world)
    first = not ST.get("wset", True); ST["wset"] = True
    if picked and not ST.get("picked", True):
        ST["pick_t"] = ST.get("t0", 0)       # everything this visit read takes the pick, so it counts from the start
    elif picked and not first and w != watcher.WORLD[0] and w != ST.get("gw"):
        ST["pick_t"] = time.time()           # a pick by hand to the other world (World box, or elsewhere on the site)
    if picked and not ST.get("picked", True):
        n = _settle_unpicked(w)
        if n: _log("Scanning %s. The %d %s you read before picking go%s to %s's prices." % (w, n, "listing" if n == 1 else "listings", "es" if n == 1 else "", w))
    ST["picked"] = bool(picked)
    watcher.WORLD[0] = w
    cfg = ST["cfg"] or {}
    # with no world picked nothing is compared: no deal line, sound or tip from either world's prices
    watcher.CFG_DEALS[0] = bool(picked) and w == "Windia" and cfg.get("deal_alerts", True)
    watcher.CFG_COV[0] = bool(picked) and w == "Windia" and cfg.get("coverage_tips", True)
    if ST["cfg"] is not None: _hold()
    return w


def _unpicked_rows(since):
    """Listings and chat posts read since `since` (this visit) or already marked as read before a world was picked."""
    S = ST.get("store")
    if S is None: return []
    out = []
    for kind in ("shop", "chat"):
        for k, o in S.d.get(kind, {}).items():
            if o.get("wq") or max(o.get("last", 0), o.get("first", 0)) >= since: out.append((kind, k, o))
    return out


def _mark_unpicked():
    """While no world is picked, what was read this visit is marked, so it can never be sent under a guessed world:
    not after a reload, and not with a later visit's first sending."""
    if ST.get("picked", True) or ST.get("store") is None: return 0
    S = ST["store"]; n = 0
    with S.lock:
        for kind, k, o in _unpicked_rows(ST.get("t0", 0)):
            if not o.get("wq"): o["wq"] = 1; n += 1
        if n: S.dirty = True
    return n


def _settle_unpicked(w):
    """The world is known now (picked, or read off the game): this visit's listings take it and may be sent."""
    S = ST.get("store")
    if S is None: return 0
    n = 0
    with S.lock:
        for kind, k, o in _unpicked_rows(ST.get("t0", 0)):
            if w != "Windia": o["w"] = w
            else: o.pop("w", None)
            o.pop("wq", None)
            if kind == "shop": n += 1
        S.dirty = True
    return n


def _drop_unpicked():
    """At the start of a visit: listings an earlier visit marked as read before any world was known."""
    S = ST.get("store")
    if S is None: return 0
    n = 0
    with S.lock:
        for kind in ("shop", "chat"):
            d = S.d.get(kind, {})
            for k in [k for k, o in d.items() if o.get("wq")]:
                del d[k]
                if kind == "shop": n += 1
        if n: S.dirty = True
    return n


# ---------------------------------------------------------------- where the game is in the shared picture

def plate_frame(crop):
    """The seller plate's 1-pixel white frame, exactly where it belongs in a shop window crop."""
    x0, y0 = fmparse.SHOP["plate"][0], fmparse.SHOP["plate"][1]
    px = crop.load()
    W = lambda p: p[0] >= 250 and p[1] >= 250 and p[2] >= 250
    N = lambda p: p[2] > p[0] + 30 and p[0] < 60
    try:
        return (all(W(px[x0, y]) for y in range(y0 + 4, y0 + 18)) and all(W(px[x, y0 + 3]) for x in range(x0 + 1, x0 + 20))
                and N(px[x0 + 1, y0 + 4]) and N(px[x0 + 2, y0 + 5]) and not W(px[x0 - 1, y0 + 8]))
    except IndexError:
        return False


def locate_game(fw, fh):
    """The game area inside the shared picture: the whole picture, or less a window border and title bar. Found from
    an open shop window, whose seller plate sits at a fixed spot relative to the game's centre. Looked for in the
    game's 1920 x 1080 picture, so it works at any window size."""
    best = None
    cands = sorted(((ox, oy) for oy in range(0, 64) for ox in range(0, 12)), key=lambda t: t[0] + t[1])
    for ox, oy in cands:
        game = (ox, oy, fw - 2 * ox, fh - oy)
        vg = watcher.view(ST["cfg"], game)
        shop_box, _ = watcher.place(ST["cfg"], vg)
        pl = fmparse.SHOP["plate"]
        crop = watcher.grab(None, vg, [shop_box[0], shop_box[1], shop_box[0] + pl[2] + 4, shop_box[1] + pl[3] + 4])
        if plate_frame(crop):
            best = game; break
    return best


# ---------------------------------------------------------------- the in-game pointer

def _find_hand(img, x0=0, y0=0):
    """The game's pointing hand in a picture: the first spot, top to bottom then left to right, where all but 3 of its
    outline pixels are near black. A quick pass over 8 spread outline pixels keeps only spots with 5 or more of them
    dark (a real hand misses at most 3), then those few are checked against the whole outline."""
    blk = CUR["black"]
    a = np.asarray(img)
    if a.ndim != 3: return None
    mx = max(dx for dx, dy in blk); my = max(dy for dx, dy in blk); ny = min(dy for dx, dy in blk)
    H, W = a.shape[0] - my + ny - 1, a.shape[1] - mx - 1
    if H <= 0 or W <= 0: return None
    dark = (a[..., 0] < 40) & (a[..., 1] < 40) & (a[..., 2] < 40)
    few = blk[::max(1, len(blk) // 8)][:8]
    cnt = np.zeros((H, W), np.int8)
    for dx, dy in few:
        cnt += dark[dy - ny:dy - ny + H, dx:dx + W]
    ys, xs = np.nonzero(cnt >= len(few) - 3)
    if not len(ys): return None
    full = np.zeros(len(ys), np.int16)
    for dx, dy in blk:
        full += dark[ys + (dy - ny), xs + dx]
    ok = np.nonzero(full >= len(blk) - 3)[0]
    if not len(ok): return None
    k = ok[0]                      # nonzero lists spots top to bottom, then left to right, like argwhere
    return int(x0 + xs[k]), int(y0 + ys[k] - ny)


def _inside():
    """The pointer's inside (the white hand), from its outline: everything the outside can't reach, kept a pixel away
    from the outline so a scaled, softened picture still has it white."""
    blk = CUR["black"]; ny = min(dy for dx, dy in blk)
    W = max(dx for dx, dy in blk) + 3; H = max(dy for dx, dy in blk) - ny + 3
    wall = {(dx + 1, dy - ny + 1) for dx, dy in blk}
    out, todo = set(), [(0, 0)]
    while todo:
        x, y = todo.pop()
        if (x, y) in out or (x, y) in wall or not (0 <= x < W and 0 <= y < H): continue
        out.add((x, y)); todo += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    near = {(x + i, y + j) for x, y in wall for i in (-1, 0, 1) for j in (-1, 0, 1)}
    return [(x - 1, y - 1 + ny) for x in range(W) for y in range(H) if (x, y) not in out and (x, y) not in near]
CUR["inside"] = _inside()


def _find_hand_soft(img, x0=0, y0=0):
    """The pointer in a picture scaled from another window size: its outline softens, so instead of every outline
    pixel near black, most of the outline has to be dark and most of the hand inside it light."""
    blk, ins = CUR["black"], CUR["inside"]
    a = np.asarray(img)
    if a.ndim != 3 or not ins: return None
    pts = blk + ins
    mx = max(dx for dx, dy in pts); my = max(dy for dx, dy in pts); ny = min(dy for dx, dy in pts)
    H, W = a.shape[0] - my + ny - 1, a.shape[1] - mx - 1
    if H <= 0 or W <= 0: return None
    dark = (a.max(axis=2) < 100)
    light = (a.min(axis=2) > 150)
    few = blk[::max(1, len(blk) // 10)][:10]; fin = ins[::max(1, len(ins) // 10)][:10]
    cnt = np.zeros((H, W), np.int8)
    for dx, dy in few: cnt += dark[dy - ny:dy - ny + H, dx:dx + W]
    for dx, dy in fin: cnt += light[dy - ny:dy - ny + H, dx:dx + W]
    ys, xs = np.nonzero(cnt >= len(few) + len(fin) - 3)
    if not len(ys): return None
    od = np.zeros(len(ys), np.int16); il = np.zeros(len(ys), np.int16)
    for dx, dy in blk: od += dark[ys + (dy - ny), xs + dx]
    for dx, dy in ins: il += light[ys + (dy - ny), xs + dx]
    ok = np.nonzero((od >= 0.8 * len(blk)) & (il >= 0.85 * len(ins)))[0]
    if not len(ok): return None
    k = ok[np.argmax(od[ok] + il[ok])]
    return int(x0 + xs[k]), int(y0 + ys[k] - ny)


def _hand(img, x0, y0):
    return _find_hand_soft(img, x0, y0) if watcher.scaled() else _find_hand(img, x0, y0)


def _vimg(game, x0, y0, w, h):
    """A piece of the game's 1920 x 1080 picture, by its own pixel position (the shared frame scaled to it)."""
    return watcher.grab(None, game, [x0 - game[0], y0 - game[1], x0 - game[0] + w, y0 - game[1] + h])


def track_cursor(game):
    """Where the pointer is, in the game's 1920 x 1080 picture. First over the shop list (where hovers matter most, and
    cheap to search); then around any item popup on screen, which opens next to the pointer."""
    L = ST["L"]
    shop_box, chat_box = watcher.place(ST["cfg"], game)
    S = fmparse.SHOP
    if time.time() - L.shop_seen < 3:
        x0, y0 = game[0] + shop_box[0], game[1] + shop_box[1] + int(S["row0"]) - 8
        h = int(S["pitch"] * S["rows"]) + 40
        c = _hand(_vimg(game, x0, y0, shop_box[2] - shop_box[0] + 30, h), x0, y0)
        if c: ST["cursor"] = c; ST["cur_t"] = time.time(); return
    # a popup somewhere (sell list, a linked item in chat): the pointer is at its top left corner
    small = frame_info(4)
    a = np.frombuffer(small.to_bytes(), np.uint8).reshape(-1, int(np.ceil(ST["fw"] / 4)), 4)[..., :3].astype(np.int16)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    navy = (b - r >= 35) & (b >= 80) & (b <= 170) & (r <= 115) & (g <= 130)
    if navy.mean() > 0.003:
        ys, xs = np.nonzero(navy)
        cx, cy = int(np.median(xs)) * 4, int(np.median(ys)) * 4
        (kx, ky), (ox, oy) = watcher.VIEW["k"], watcher.VIEW["o"]
        cx, cy = int(ox + (cx - ox) / kx), int(oy + (cy - oy) / ky)         # frame pixels to the 1920 x 1080 picture
        x0, y0 = max(game[0], cx - 420), max(game[1], cy - 420)
        c = _hand(_vimg(game, x0, y0, 840, 840), x0, y0)
        if c: ST["cursor"] = c; ST["cur_t"] = time.time(); return
    if time.time() - ST["cur_t"] > 2: ST["cursor"] = None


# ---------------------------------------------------------------- one look

def step():
    """One look at the shared frame, the same look FM Watcher takes, then its reading jobs and its chores."""
    t = time.time()
    fi = frame_info(0)
    fw, fh = int(fi[0]), int(fi[1])
    out = {"t": t}
    if not fw or not fh: return json.dumps({"why": "no frame"})
    if (fw, fh) != (ST["fw"], ST["fh"]) or ST["game"] is None:
        ST["fw"], ST["fh"] = fw, fh
        g = locate_game(fw, fh)
        ST["game"] = g or (0, 0, fw, fh)
        ST["game_found"] = bool(g)
    elif not ST.get("game_found") and t - ST["find_t"] > 5:
        ST["find_t"] = t
        g = locate_game(fw, fh)
        if g: ST["game"] = g; ST["game_found"] = True
    L, jobs, store, cfg = ST["L"], ST["jobs"], ST["store"], ST["cfg"]
    game = watcher.view(cfg, ST["game"])        # every window size is read as the 1920 x 1080 picture
    track_cursor(game)
    shops0 = watcher.fmparse.STATS.get("shops", 0)
    # the character's name off the status bar, by FM Watcher's own reader (5 matching reads), into "ign" on uploads
    try:
        hn = watcher.hud_name(None, game, ST["hud"])
        if hn and cfg.get("ign") != hn: cfg["ign"] = hn; out["hn"] = hn
    except Exception: pass
    try:
        r = watcher.look(cfg, None, game, t, L, jobs, store)
        if r == "channel": out["channel"] = L.chw.last
    except Exception as e:
        out["error"] = "look: " + str(e)[:200]
    while jobs:
        kind, img, extra = jobs.pop(0)
        try:
            watcher.handle_job(cfg, kind, img, extra, store, len(jobs))
        except Exception as e:
            _log("reader error: " + str(e)[:200])
        if kind == "shop": out["shop"] = True
    if out.get("shop"):
        try: out["rows"] = _last_rows()
        except Exception: pass
    try: _world_check(game, L, out)
    except Exception as e: _log("world check error: " + str(e)[:160])
    try: watcher.chores(cfg, t, L, store)
    except Exception as e: out["error"] = "chores: " + str(e)[:200]
    out["busy"] = time.time() - L.shop_seen < 3          # a shop is open: look again soon
    out["ch"] = watcher.current_channel(cfg)
    out["game"] = list(ST["game"]); out["found"] = bool(ST.get("game_found")); out["fw"], out["fh"] = fw, fh
    if ST.get("gw"): out["gw"] = ST["gw"]
    if ST.get("hold"): out["hold"] = ST["hold"]
    if ST.get("auto"): out["auto"] = ST["auto"]; ST["auto"] = None       # the page saves it as this browser's world
    if ST["log"]: out["log"] = ST["log"][:]; ST["log"].clear()
    if ST["sound"]: out["sound"] = ST["sound"][:]; ST["sound"].clear()
    return json.dumps(out)


def _last_rows():
    """The shop just read, as the page shows it: seller and each row's item, price, bundle size and sold mark.
    Only rows the reader matched to a real item are shown with a price next to them."""
    last = getattr(watcher.worker, "last_shop", None)
    if not last: return None
    res = last[2]
    rows = [{"i": r.get("i"), "p": r.get("p"), "q": r.get("q") or 1, "so": bool(r.get("so")), "k": bool(r.get("known")),
             "e": bool(r.get("known") and watcher.needs_stats(r.get("i")))} for r in (res.get("rows") or [])[:40]]
    # which equips already have their stats read (this listing, today): the page marks the rest "needs hover"
    try:
        S = ST["store"]; day = __import__("datetime").date.today().isoformat()
        with S.lock:
            seller = S._seller_peek(res.get("seller") or "")
            for r in rows:
                if not r["e"]: continue
                o = S.d.get("shop", {}).get(json.dumps([day, seller, r["i"], r["p"], r["q"]]))
                r["x"] = bool(o and o.get("x"))
    except Exception: pass
    return {"seller": res.get("seller") or "", "rows": rows}


# ---------------------------------------------------------------- the world, read off the Change Channel window

WORLD_WORDS = {"WINDIA": "Windia", "ZENITH": "Zenith"}


def title_strip(img):
    """The Change Channel window's blue title bar, which carries the world's name: the strip just above the first row
    of channel buttons. Found from the buttons themselves, like the channel reader, so it holds at any size: the
    first band of grey button cells that has a blue bar right above it, as wide as the row.
    Returns the strip as a picture, or None when no title bar is there."""
    a = np.asarray(img.convert("RGB")).astype(np.int16)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    cells = ((abs(r - g) < 8) & (abs(g - b) < 8) & (r > 160) & (r < 205)) | ((b > 195) & (r < 175) & (b - r > 55) & (g > 130))
    rows = cells.sum(axis=1); W = a.shape[1]
    bands, y0 = [], None
    for y, n in enumerate(rows):
        on = n > max(90, W * 0.06)
        if on and y0 is None: y0 = y
        if not on and y0 is not None:
            if y - y0 >= 4: bands.append((y0, y))
            y0 = None
    for y0, y1 in bands[:12]:
        xs = np.nonzero(cells[y0:y1].mean(axis=0) > 0.3)[0]
        if len(xs) < 40: continue
        x0, x1 = int(xs[0]), int(xs[-1]) + 1
        bh = y1 - y0
        t0, t1 = max(0, int(y0 - 1.9 * bh)), max(0, int(y0 - 0.15 * bh))
        if t1 - t0 < 6: continue
        top = a[t0:t1, x0:x1]
        blue = (top[..., 2] > 150) & (top[..., 0] < 130) & (top[..., 2] - top[..., 0] > 70)
        if blue.any(axis=0).mean() < 0.6: continue
        return img.crop((x0, t0, x1, t1))
    return None


def short_dialog(img):
    """The Change Channel window of a world with fewer than 40 channels (Zenith opened with 10: a row of eight and a
    row of two). The watcher's reader expects five full rows, so it never read this one and Zenith scans carried no
    channel. Same measures, taken from the buttons: a full first row of eight under the blue title, the rows right
    under it (the last may be short, its buttons under the first row's), the orange Cancel below the last row so no
    row is hidden, and exactly one lit button. Returns the lit channel, or None."""
    a = np.asarray(img.convert("RGB")).astype(np.int16)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    grey = (abs(r - g) < 8) & (abs(g - b) < 8) & (r > 160) & (r < 205)
    blue = (b > 195) & (r < 175) & (b - r > 55) & (g > 130)
    cells = grey | blue
    def runs_of(y0, y1):
        col = cells[y0:y1].mean(axis=0) > 0.3
        out, st = [], None
        for x, on in enumerate(col):
            if on and st is None: st = x
            if not on and st is not None:
                if x - st >= 12: out.append((st, x))
                st = None
        if st is not None and len(col) - st >= 12: out.append((st, len(col)))
        return out
    W = a.shape[1]; rows = cells.sum(axis=1)
    # short rows count too here, so a band is any run of rows with at least one button's worth of cells
    bands, y0 = [], None
    for y, n in enumerate(rows):
        on = n >= 24
        if on and y0 is None: y0 = y
        if not on and y0 is not None:
            if y - y0 >= 4: bands.append((y0, y))
            y0 = None
    for i, (y0, y1) in enumerate(bands):
        first = runs_of(y0, y1)
        if len(first) != 8: continue
        wd = [e - s0 for s0, e in first]; pitch = (first[-1][0] - first[0][0]) / 7.0
        if max(wd) > min(wd) * 1.4 or pitch <= min(wd): continue
        if any(abs((first[k + 1][0] - first[k][0]) - pitch) > max(3, pitch * 0.06) for k in range(7)): continue
        bh = y1 - y0
        top = a[max(0, int(y0 - 1.9 * bh)):max(0, int(y0 - 0.15 * bh)), first[0][0]:first[-1][1]]
        if not top.size or ((top[..., 2] > 150) & (top[..., 0] < 130) & (top[..., 2] - top[..., 0] > 70)).any(axis=0).mean() < 0.6: continue
        keep = [(y0, y1, first)]
        for by0, by1 in bands[i + 1:]:
            if by0 - keep[-1][1] > max(4, 0.7 * bh) or abs((by1 - by0) - bh) > max(3, 0.35 * bh): break
            rr = runs_of(by0, by1)
            # every button sits under one of the first row's, filling from the left
            if not rr or len(rr) > 8 or any(abs(rr[k][0] - first[k][0]) > max(3, 0.1 * pitch) for k in range(len(rr))): break
            if len(keep[-1][2]) < 8: return None              # a short row is always the last one
            keep.append((by0, by1, rr))
        if len(keep) >= 5 and len(keep[-1][2]) == 8: return None     # the full 40: the watcher's own reader has it
        ly1 = keep[-1][1]
        below = a[ly1:ly1 + int(3 * bh), first[0][0] + (first[-1][1] - first[0][0]) * 2 // 3:first[-1][1]]
        if not below.size: return None
        org = ((below[..., 0] > 200) & (below[..., 1] > 100) & (below[..., 1] < 175) & (below[..., 2] < 120)).sum()
        if org < max(20, 2 * bh): return None
        lit = [ri * 8 + ci + 1 for ri, (by0, by1, rr) in enumerate(keep) for ci, (x0, x1) in enumerate(rr) if blue[by0:by1, x0:x1].mean() > 0.35]
        return lit[0] if len(lit) == 1 else None
    return None


def read_world(img):
    """The world named in the Change Channel window's title bar: "Windia", "Zenith", or None when the title can't be
    read for sure. Only a whole, exact world name counts, and only inside the title bar, so chat lines or shop signs
    that mention a world never do. The name is white on the blue bar: it is read as it is, and again as just its
    white pixels (the world's emblem beside it and the bar's shading drop out), at a text height the reader likes."""
    strip = title_strip(img)
    if strip is None: return None
    a = np.asarray(strip.convert("RGB")).astype(np.int16)
    white = Image.fromarray(np.where(a.min(axis=2) > 185, 0, 255).astype(np.uint8))
    seen = set()
    for pic in (white, strip.convert("L")):
        for tall in (96, 60, 140):
            k = max(1.0, tall / max(1, pic.height))
            big = pic.resize((int(pic.width * k), int(pic.height * k)), Image.LANCZOS)
            for psm in (7, 11):
                try: lines = fmparse.ocr_lines(big, k, psm)
                except Exception: continue
                for l in lines:
                    for w in re.findall(r"[A-Za-z]+", l.get("text") or ""):
                        if w.upper() in WORLD_WORDS: seen.add(WORLD_WORDS[w.upper()])
            if seen: break
        if seen: break
    return seen.pop() if len(seen) == 1 else None


def _world_check(game, L, out):
    """When the Change Channel window opens, read the world off its title. If the game says another world than the
    page's World choice, nothing more is sent until the player switches: one world's prices never land on the other."""
    chw = L.chw
    was = ST.get("chw_open", False); ST["chw_open"] = bool(chw.open)
    if chw.open and not was:
        img = watcher.grab(None, game, chw.box(game))
        if img.width < 900: img = img.resize((img.width * 2, img.height * 2), Image.NEAREST)
        gw = read_world(img)
        if gw:
            if gw == watcher.WORLD[0]: ST["ok_t"] = time.time()      # the title agreed with the page once
            ST["gw"] = gw
            _log("world read off the Change Channel window: " + gw)
    _hold()


def _hold():
    gw, cfg = ST.get("gw"), ST["cfg"]
    if not ST.get("picked", True):
        if not gw:
            if ST.get("hold") != "pick":
                ST["hold"] = "pick"; cfg["publish"] = False
                _log("No world picked yet, so nothing is sent. Pick Windia or Zenith, or open Change Channel once so the game names it. Closing this page before that loses what you read.")
            return
        # the game named the world before the player picked one: that is the world, for this visit's listings too
        n = _settle_unpicked(gw)
        ST["picked"] = True; ST["auto"] = gw
        # the game and the page agree now, so a later title naming the other world is a move, not a wrong pick:
        # what was read here keeps this world (retag leaves it alone)
        ST["ok_t"] = time.time()
        watcher.WORLD[0] = gw
        watcher.CFG_DEALS[0] = gw == "Windia" and cfg.get("deal_alerts", True)
        watcher.CFG_COV[0] = gw == "Windia" and cfg.get("coverage_tips", True)
        _log("The game says " + gw + ". What you read on this visit" + (" (%d %s)" % (n, "listing" if n == 1 else "listings") if n else "") + " goes to " + gw + "'s prices.")
    bad = bool(gw) and gw != watcher.WORLD[0]
    if bad and ST.get("hold") != "world":
        ST["hold"] = "world"; cfg["publish"] = False
        _log("The game says " + gw + " but this page is set to " + watcher.WORLD[0] + ". Nothing is sent until you switch.")
    elif not bad and ST.get("hold"):
        ST["hold"] = None; cfg["publish"] = True


def retag(world):
    """The player pressed Switch after the game named another world than the page. Which rows move to the game's
    world depends on what happened last this visit (Dec 26 2026):
    - the page and the game agreed (a title, the game naming the world, or an earlier Switch): the player moved
      since, and when is unknown, so rows already read keep their world and none move;
    - a pick by hand: it was the wrong world, so the rows read since that pick move, and no older ones;
    - neither (the page started on a saved world the game never confirmed): everything this visit read moves."""
    w = watcher.norm_world(world); S = ST["store"]; n = 0
    if S is None: return 0
    agreed, pick = ST.get("ok_t"), ST.get("pick_t")
    since = None if agreed and (pick is None or agreed >= pick) else pick if pick is not None else ST.get("t0", 0)
    ST["ok_t"] = time.time()      # the page follows the game now: a later title naming the other world is a move
    watcher.WORLD[0] = w          # (the page's own set_world for this world follows; it is no pick by hand)
    if since is None: return 0
    with S.lock:
        for kind in ("shop", "chat"):
            for k, o in S.d.get(kind, {}).items():
                if max(o.get("last", 0), o.get("first", 0)) >= since:
                    if w != "Windia": o["w"] = w
                    else: o.pop("w", None)
                    n += 1
        S.dirty = True
    return n


def test_shot():
    """A try-out on one picture (a screenshot the player pasted): is there a game in it, and can a shop be read?
    Nothing is kept or sent."""
    fi = frame_info(0); fw, fh = int(fi[0]), int(fi[1])
    out = {"fw": fw, "fh": fh, "shop": False}
    if not fw or not fh: return json.dumps(out)
    keep = (ST["game"], ST["fw"], ST["fh"], ST.get("game_found"))
    try:
        ST["fw"], ST["fh"] = fw, fh
        g = locate_game(fw, fh)
        out["found"] = bool(g)
        vg = watcher.view(ST["cfg"], g or (0, 0, fw, fh))
        shop_box, _ = watcher.place(ST["cfg"], vg)
        res = fmparse.read_shop_checked(watcher.grab(None, vg, shop_box))
        if res and res.get("rows"):
            out["shop"] = True; out["seller"] = res.get("seller") or ""
            out["rows"] = len(res["rows"]); out["known"] = sum(1 for r in res["rows"] if r.get("known"))
    except Exception as e:
        out["error"] = str(e)[:200]
    finally:
        ST["game"], ST["fw"], ST["fh"], ST["game_found"] = keep
        watcher.view(ST["cfg"], ST["game"]) if ST["game"] else None
    return json.dumps(out)


def counts():
    try:
        st = watcher.scan_stats(ST["store"])
        st["need"] = need_hover()
        return json.dumps(st)
    except Exception as e: return json.dumps({"error": str(e)})


def need_hover(now=None):
    """Equips seen in the last hour that are still for sale and still waiting for a hover: their stats haven't been read."""
    now = now or time.time(); S = ST["store"]; n = 0
    with S.lock:
        for k, o in S.d.get("shop", {}).items():
            if o.get("last", 0) < now - 3600 or o.get("x") or not o.get("known", True) or not o.get("nu", 1): continue
            try: item = json.loads(k)[2]
            except Exception: continue
            if watcher.needs_stats(item): n += 1
    return n


def publish():
    """Send now (the page is closing or stopping)."""
    S = ST["store"]
    _mark_unpicked()
    if S is None or ST.get("hold"): return False
    S.fresh = False; ST["L"].last_pub = time.time()
    return _send(ST["cfg"], S.published_docs())     # the worker sends it and asks send_result() for the outcome


def save():
    S = ST["store"]
    _mark_unpicked()
    if S is not None and S.dirty: S.dirty = False; S.save()
