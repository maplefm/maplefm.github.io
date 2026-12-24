"""FM Watcher: reads MapleStory's shop windows and chat off the screen and publishes prices.

It only looks at the screen. It never sends a key press or a click to the game and never
touches the game's files or memory.

  python watcher.py              run in the foreground (Ctrl+C to stop)
  python watcher.py --snapshot   save one annotated screenshot to the review folder and exit
"""
import sys, os, json, math, time, threading, queue, hashlib, datetime, re, difflib, traceback, base64, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)
from PIL import Image, ImageDraw
import fmparse
try:
    import boards
except Exception:          # numpy missing: everything else still works
    boards = None

VERSION = "2026.12.24.5"

# Which stats an equip can carry, and the check on an exact read: in fmparse, shared with the browser scanner
from fmparse import _SCROLLABLE, _WEAPON, _STATS, _SMALL, _FIT, _FIT_LOW, exact_fits


# the text reader's usual digit slips: a 1 read as 4 or 7, and back
_SLIPS = {("1", "4"), ("4", "1"), ("1", "7"), ("7", "1")}
def _slip(a, b):
    a, b = str(a), str(b)
    if len(a) != len(b): return False
    diff = [(x, y) for x, y in zip(a, b) if x != y]
    return len(diff) == 1 and diff[0] in _SLIPS

def stats_fit(name, stats):
    """The stats this item can really have, or None when the popup was clearly another item's."""
    f = _FIT_LOW.get(re.sub(r"\s*\(.*$", "", str(name)).strip().lower())
    if not f or not stats: return stats
    sub, base, cash = f[0], f[1], f[2]
    vals = f[3] if len(f) > 3 else {}
    # a line with no brackets is exactly the item's base (the game brackets any stat that rolled or was scrolled off
    # it), so "Critical Rate: +4" on 1 crit Work Gloves is a 1 read as 4
    stats = dict(stats)
    # only where no scroll passed (all slots left, or a white name) and the value is out of a drop's reach (more than 2 off)
    noscroll = stats.get("UP") == 0 or (vals.get("SLOTS") is not None and stats.get("SLOTS") == vals.get("SLOTS"))
    for k, bv in vals.items():
        v = stats.get(k)
        if k != "SLOTS" and noscroll and v is not None and stats.get(k + "_b") is None and bv <= 5 and abs(v - bv) > 2 and _slip(v, bv): stats[k] = bv
    allow = set(base)
    if not cash: allow |= set((_SCROLLABLE.get(sub) or ("ATT" if _WEAPON.search(sub) else "")).split())
    out = dict(stats)
    for k in _STATS:
        if not stats.get(k): continue
        if k in allow and k not in base and stats[k] > _SMALL.get(k, 999) and not (stats.get(k + "_b") is not None and stats[k + "_b"] < stats[k]):
            out.pop(k, None); out.pop(k + "_b", None); continue    # a requirement line on a stat only scrolls give
        if k in allow: continue
        if k in ("ATT", "MATT"): return None
        if stats[k] > _SMALL.get(k, 0):
            out.pop(k, None); out.pop(k + "_b", None)
    return out
SITE = "https://maplefm.gg"
# anonymous price inbox: watchers without a token.txt send their prices here and a GitHub Action puts them on the site
# the price inbox: Club FM's own server, readable only by the site's jobs
INBOX_FORM = "https://api.maplefm.gg/inbox"
INBOX_FIELD = "m"
ACCOUNTS = "https://api.maplefm.gg"   # the Club FM accounts service for linking a watcher to a contributor account

DEFAULTS = {
    "window_title": "MapleStory",
    # boxes are [left, top, right, bottom] in pixels inside the game window
    "shop_region": [696, 311, 939, 707],
    "chat_region": [562, 683, 1121, 1018],
    "shop_every_seconds": 1.0,
    "chat_every_seconds": 4,
    "publish": True,
    "review_mode": False,           # true keeps everything on this PC and sends nothing
    "publish_every_minutes": 3,
    "hot_publish_seconds": 60,
    "hot_fraction": 0.5,
    "keep_days": 14,
    "save_review": True,
    "review_limit": 600,
    "github_repo": "maplefm/clubfm-archive",
    "github_path": "data/watcher.json",
    "github_branch": "live",
    "token_file": "token.txt",
    "room_region": [60, 20, 400, 60],
    "room_bar_region": [0, 0, 360, 30],   # the minimap minimized to its title bar sits at the very top left
    "name": "",
    "inbox_every_minutes": 10,
    "deal_alerts": True,            # say so in this window when a shop you open has something well under the usual price
    "coverage_tips": True,          # name the rooms and channels nobody usually reads at this hour
    "world": "Windia",              # the world you scan: "Windia" or "Zenith". Each world's prices are kept apart on the site
}
WORLDS = ("Windia", "Zenith")
WORLD = ["Windia"]                  # set from config.json at start; rows from any other world carry "w"
WORLD_T = [None]                    # when the Change Channel title last named the world, this session
def follow_world(seen, store, cfg):
    """The Change Channel window names the world in its title. When the game says another world than config.json,
    the game is right: everything read since the watcher started was read there, so those rows take that world
    before anything more is sent, and the watcher carries on in it. One world's prices never land on the other."""
    if seen not in WORLDS: return False
    w = norm_world(seen)
    confirmed = WORLD_T[0] is not None; WORLD_T[0] = time.time()
    if w == WORLD[0]: return False
    was = WORLD[0]; n = 0
    # config.json was wrong from the start: the whole session was read in the game's world. But if the title already
    # agreed once this session, the player changed worlds since; when is unknown, so rows already read keep the
    # world they were read under and only what comes next takes the new one.
    if not confirmed:
        with store.lock:
            for kind in ("shop", "chat"):
                for k, o in store.d.get(kind, {}).items():
                    if max(o.get("last", 0), o.get("first", 0)) >= START_T:
                        if w != "Windia": o["w"] = w
                        else: o.pop("w", None)
                        n += 1
            store.dirty = True
    WORLD[0] = w
    CFG_DEALS[0] = w == "Windia" and cfg.get("deal_alerts", True)
    CFG_COV[0] = w == "Windia" and cfg.get("coverage_tips", True)
    log("The game says " + w + " but config.json says " + was + ". Switched to " + w + ": " + str(n) + " listings read this session now go to " + w + "'s prices. Set \"world\": \"" + w + "\" in config.json to keep it.")
    return True

def norm_world(w):
    w = str(w or "Windia").strip().capitalize()
    return w if w in WORLDS else "Windia"

def load_config():
    cfg = dict(DEFAULTS)
    p = os.path.join(HERE, "config.json")
    if os.path.exists(p):
        try:
            cfg.update(json.load(open(p, encoding="utf-8")))
        except ValueError as e:
            # a typo from editing it by hand: set it aside, start with fresh settings, and say so
            bad = os.path.join(HERE, "config-broken.json")
            try: os.replace(p, bad)
            except OSError: pass
            json.dump(DEFAULTS, open(p, "w", encoding="utf-8"), indent=2)
            print("[Club FM] config.json had a typo (" + str(e).split(":")[0] + "), so it was set aside as config-broken.json and a fresh one was made.", flush=True)
        # Older versions wrote "publish": false into a new config.json, which quietly kept every price on the PC.
        # Sharing is now on unless review_mode is set on purpose.
        if not cfg.get("publish") and not cfg.get("review_mode"):
            cfg["publish"] = True
            try:
                saved = json.load(open(p, encoding="utf-8")); saved["publish"] = True
                json.dump(saved, open(p, "w", encoding="utf-8"), indent=2)
            except Exception:
                pass
    else:
        json.dump(DEFAULTS, open(p, "w", encoding="utf-8"), indent=2)
    if cfg.get("review_mode"):
        cfg["publish"] = False
    return cfg

# Hooks for running the same loop somewhere else (the browser scanner): where pictures, the pointer, sounds and
# log lines come from and go. Left as None, FM Watcher uses the screen, Windows and its own window.
HOOKS = {"grab": None, "cursor": None, "sound": None, "log": None, "defer": None, "send": None}

def spawn(fn, *args):
    """Run fn on its own thread; where threads aren't available (the browser), run it now."""
    try:
        threading.Thread(target=fn, args=args, daemon=True).start()
    except RuntimeError:
        if HOOKS["defer"]: HOOKS["defer"](fn, args)       # the browser runs it between looks
        else: fn(*args)

def chime(ok=True):
    """A short sound so you know a hover was read (high) or missed (low) without looking at the log."""
    if not CFG_CHIME[0]: return
    if HOOKS["sound"]: HOOKS["sound"]("ok" if ok else "miss"); return
    def go():
        try:
            import winsound; winsound.Beep(1400 if ok else 500, 70 if ok else 140)
        except Exception: pass
    spawn(go)
CFG_CHIME = [True]

# Equips the price board most needs a hover on (worth 50K+ and mostly listed without stats). Item names only,
# refreshed every 20 minutes. The watcher never moves the mouse: it only tells you which row to rest it on.
HW_URL = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/summary-public.json"
HW = {"items": {}, "at": 0.0}
BOARD_TYP = {}      # the board's typical price per item, refreshed with the hover-wanted list
# a weapon named on its own at a scroll's price is the scroll: "S> crossbow 90k" on a 5K bow
WEAPON_SCROLL = {"Crossbow": "Crossbow Attack Scroll", "Pole Arm": "Polearm Attack Scroll", "Spear": "Spear Attack Scroll",
                 "Dagger": "Dagger Attack Scroll", "Bow": "Bow Attack Scroll", "Wand": "Wand Magic Attack Scroll", "Staff": "Staff Magic Attack Scroll"}
CONFUSE = set("3895602")    # digits the reader mixes up in chat bubbles: 9 and 3, 6 and 5, 8 and 3
def chat_price(item, price):
    """Fix the two misreads the board can catch: a price written without its k ("125 ea" on a 125K scroll),
    and a weapon name standing in for its scroll. Returns (item, price)."""
    hover_wanted()
    t = BOARD_TYP.get(item) or 0
    if price < 1000 and t >= 10000 and 0.3 <= price * 1000 / t <= 3:
        price *= 1000
    sc = WEAPON_SCROLL.get(item)
    if sc and t and price > t * 8:
        st = BOARD_TYP.get(sc + ": Intermediate") or 0
        if st and 0.4 <= price / st <= 2.5:
            item = sc + ": Intermediate"
    return item, price
CUTMARK = re.compile(r"\s*\((?:name|tier) cut off\)$")
NEWSEEN = {}; NEWTRY = {}
def relearn(item):
    """A cut-off or misread name saved before its item was learned gets the full name when it goes out."""
    if not CUTMARK.search(item) and fmparse.norm(item) in fmparse._ITEM_NORM: return item
    return fmparse.learned_match(CUTMARK.sub("", item)) or item
def learn_new(res, tip_img):
    """A shop row we can't name (a brand-new item) plus its tooltip on screen: read the full name off the
    tooltip, learn it, and from then on that item is read, priced and uploaded with its icon like any other."""
    for row in res["rows"]:
        if row.get("known"): continue
        pre = CUTMARK.sub("", row["i"])
        hit = fmparse.learned_match(pre)
        if not hit and not CUTMARK.search(row["i"]): continue      # a full name we can read already goes up as is
        if not hit:
            if time.time() - NEWTRY.get(pre, 0) < 3: continue      # one tooltip read every few seconds per row
            NEWTRY[pre] = time.time()
            full = fmparse.tooltip_title(tip_img, pre)
            if not full: continue
            NEWSEEN[full] = NEWSEEN.get(full, 0) + 1
            if NEWSEEN[full] < (1 if len(pre.split()) >= 3 else 2): continue
            if fmparse.learn_item(full):
                log(f"new item: learned {full} from its tooltip. It goes on the board with its icon from now on.")
            hit = full
        row["i"] = hit; row["known"] = True
TIERS_N = ("lesser", "intermediate", "greater", "chaos", "superior")
def title_other(title, row):
    """True when a popup title, even cut short on the left, can only be another item than this row."""
    a = fmparse.norm(row).replace("namecutoff", "").replace("tiercutoff", "")
    f = fmparse.norm(re.sub(r"\(\+\d+\)", "", title or ""))
    if len(f) < 10 or not a: return False
    f2 = f[:-2] if len(f) >= 14 else f                  # the tier word at the end can be cut too ("Greate")
    if f2 in a: return False
    stem = a
    for t in TIERS_N:
        if stem.endswith(t): stem = stem[:-len(t)]
    owners = [n for n in fmparse._ITEM_NORM if f2 in n]
    if not owners: return False
    return not any(n.startswith(stem) or stem.startswith(n) or n[:12] == a[:12] for n in owners)


def digit_twins(a, b):
    """Two prices one misread digit apart: 30000 and 90000, 50000 and 60000."""
    a, b = str(a), str(b)
    if len(a) != len(b): return False
    diff = [(x, y) for x, y in zip(a, b) if x != y]
    return len(diff) == 1 and diff[0][0] in CONFUSE and diff[0][1] in CONFUSE
NUDGED = {}
READ_HERE = {}   # (room, channel, item) -> when this watcher last read its popup in full
def hover_wanted():
    apply_itemdb()
    if time.time() - HW["at"] > 1200:
        HW["at"] = time.time()
        refresh_itemdb()
        try:
            req = urllib.request.Request(HW_URL + "?t=" + str(int(time.time())), headers={"User-Agent": "fm-watcher/" + VERSION})
            with urllib.request.urlopen(req, timeout=20) as r:
                j = json.loads(r.read().decode("utf-8"))
            HW["items"] = {str(x.get("i")): int(x.get("typ") or 0) for x in (j.get("hw") or j.get("items") or []) if x.get("i")}
            BOARD_TYP.clear(); BOARD_TYP.update({str(x["item"]): int(x.get("typ") or 0) for x in (j.get("rows") or []) if x.get("item") and x.get("typ")})
            fmparse.extend_aliases(list(BOARD_TYP))
            # names other scanners taught the board (new items included) help this watcher finish cut-off names too
            for n in BOARD_TYP:
                if " " in n and "cut off" not in n and "\u2026" not in n: fmparse._ITEM_NORM.setdefault(fmparse.norm(n), n)
        except Exception:
            pass
    return HW["items"]
# ---- useful while you play: deals in the shop you just opened, a running tally, and the spots that need a scan.
# All of it is said in this window only. The watcher never moves you or clicks anything.
COV_URL = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/covhours.json"
COV = {"at": 0.0, "j": None}
SESSION = {"start": time.time(), "shops": 0, "sold": 0, "deals": 0, "said": time.time() - 1500, "tip": 0.0, "spots": set()}   # first tally 5 minutes in
DEALS_SAID = {}
CFG_DEALS = [True]
CFG_COV = [True]
def coverage_hours():
    if time.time() - COV["at"] > 1800:
        COV["at"] = time.time()
        try:
            req = urllib.request.Request(COV_URL + "?t=" + str(int(time.time()) // 1800), headers={"User-Agent": "fm-watcher/" + VERSION})
            with urllib.request.urlopen(req, timeout=20) as r: COV["j"] = json.loads(r.read().decode("utf-8"))
        except Exception:
            pass
    return COV["j"]
def et_hour():
    """The hour in US Eastern, which the coverage file uses (daylight time from the second Sunday of March to the
    first Sunday of November)."""
    u = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None); y = u.year   # utcnow() warns on new Pythons
    def sunday(m, n):
        d = datetime.datetime(y, m, 1)
        return d + datetime.timedelta(days=(6 - d.weekday()) % 7 + 7 * (n - 1))
    dst = sunday(3, 2) + datetime.timedelta(hours=7) <= u < sunday(11, 1) + datetime.timedelta(hours=6)
    return (u - datetime.timedelta(hours=4 if dst else 5)).hour
def deal_spot(res):
    """Open rows priced well under what the board says the item usually sells for. Said once per listing a day."""
    if not CFG_DEALS[0]: return
    hover_wanted()
    for r in res.get("rows") or []:
        if r.get("so") or not r.get("known") or "cut off" in r["i"]: continue
        typ = BOARD_TYP.get(r["i"]) or 0
        unit = r["p"] / max(1, r["q"])
        if typ < 20000 or unit > typ * 0.6: continue
        k = (res.get("seller") or "", r["i"], r["p"], datetime.date.today().isoformat())
        if k in DEALS_SAID: continue
        DEALS_SAID[k] = 1; SESSION["deals"] += 1
        eq = r["i"] in _FIT
        log(f"DEAL  {r['i']} at {short_meso(int(unit))}" + (" each" if r["q"] > 1 else "") + f", usually {short_meso(typ)} ({round((1 - unit / typ) * 100)}% under)"
            + (", check its stats" if eq else "") + f"  shop {res.get('seller') or '?'}")
        chime(True); chime(True)
def session_tally(res):
    SESSION["shops"] += 1
    # shops that can't be placed in a room: the minimap title isn't readable. Say so, at most every 20 minutes.
    rm = str(res.get("room") or "")
    SESSION["noroom"] = 0 if re.match(r"^FM\d", rm) else SESSION.get("noroom", 0) + 1
    if SESSION["noroom"] >= 8 and time.time() - SESSION.get("roomtip", 0) >= 1200:
        SESSION["roomtip"] = time.time()
        log("room unreadable for the last " + str(SESSION["noroom"]) + " shops (read: " + (rm or "nothing") + "). Keep the minimap title "
            "\"Free Market <number>\" in view, open or minimized, not covered or cut off. Room pictures are saved in review\\ if you want to send one. Until then these shops can't be placed on the coverage map or earn the cold-room bounty.")
    SESSION["sold"] += sum(1 for r in res.get("rows") or [] if r.get("so"))
    if res.get("room") and res.get("ch"): SESSION["spots"].add((res["room"], res["ch"]))
    if time.time() - SESSION["said"] >= 1800:
        SESSION["said"] = time.time()
        mins = int((time.time() - SESSION["start"]) / 60)
        log(f"so far {mins // 60}h{mins % 60:02d}m: {SESSION['shops']} shop{'' if SESSION['shops'] == 1 else 's'}, {SESSION['sold']} sold slot{'' if SESSION['sold'] == 1 else 's'} caught, {len(SESSION['spots'])} room and channel spot{'' if len(SESSION['spots']) == 1 else 's'}"
            + (f", {SESSION['deals']} deals spotted" if SESSION["deals"] else "") + ". Your bar on maplefm.gg/contribute.html updates within 15 minutes.")
        cov_tip()
def cov_tip(here=None):
    """The busiest spots that usually go unread at this hour. Thanks the scanner when they're standing in one."""
    if not CFG_COV[0]: return
    j = coverage_hours()
    if not j or not j.get("spots"): return
    h, n = et_hour(), len(j.get("days") or []) or 7
    if here:
        rm = re.match(r"^FM(\d+)$", str(here[0] or ""))
        sp = j["spots"].get(rm.group(1) + "|" + str(here[1])) if rm else None
        told = SESSION.setdefault("spots_tip", set())
        if sp and sp["m"][h] >= max(3, n - 2) and (here, h) not in told:
            told.add((here, h))
            log(f"cold spot: {here[0]} ch {here[1]} goes unread at this hour on {sp['m'][h]} of the last {n} days. Scans here help most.")
        return
    gaps = sorted(((k, sp["m"][h], sp["e"][h]) for k, sp in j["spots"].items() if sp["m"][h] >= max(3, n - 2)), key=lambda g: -(g[1] * g[2]))[:4]
    if gaps:
        log("most needed this hour: " + ", ".join(f"FM{k.split('|')[0]} ch {k.split('|')[1]} (~{e:g} shops)" for k, _, e in gaps))
ITEMDB_URL = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/itemdb.json"
ITEMDB_NEW = []   # names downloaded on a side thread, added by the reader between shops
def apply_itemdb():
    """Add the downloaded names to the reader's name tables. Only the reader thread calls this: adding them from the
    download thread while the reader was matching a shop broke the match ("dictionary changed size during iteration",
    Nov 20, three shops in a row on Zik's watcher)."""
    if not ITEMDB_NEW: return
    names = ITEMDB_NEW.pop()
    n = fmparse.refresh_items(names)
    if n: log(f"{n} new items from the site's item list")
def refresh_itemdb():
    """Once a day: the site's full item list, so items the game added since this release are known right away."""
    try:
        if time.time() - os.path.getmtime(fmparse.EXTRA_FILE) < 86400: return
    except OSError:
        pass
    def go():
        try:
            req = urllib.request.Request(ITEMDB_URL + "?t=" + str(int(time.time()) // 3600), headers={"User-Agent": "fm-watcher/" + VERSION})
            with urllib.request.urlopen(req, timeout=60) as r:
                j = json.loads(r.read().decode("utf-8"))
            kinds = j.get("kinds") or []
            skip = {"Equip:Hair", "Equip:Face", "Equip:Head", "Cash:Facial Expression"}   # styles, never sold in shops
            ITEMDB_NEW.append([row[0] for row in (j.get("items") or []) if isinstance(row, list) and len(row) > 5
                               and (kinds[row[5]] if isinstance(row[5], int) and row[5] < len(kinds) else "") not in skip
                               and "\ufffd" not in str(row[0])])
        except Exception:
            pass
    spawn(go)
def short_meso(v):
    return f"{v / 1e6:.1f}M" if v >= 1e6 else f"{v // 1000}K" if v >= 1000 else str(v)
def nudge():
    """Two rising notes: an item in this shop is on the hover-wanted list."""
    if not CFG_CHIME[0]: return
    if HOOKS["sound"]: HOOKS["sound"]("nudge"); return
    def go():
        try:
            import winsound; winsound.Beep(900, 60); winsound.Beep(1300, 90)
        except Exception: pass
    spawn(go)
def hover_nudge(res):
    wanted = hover_wanted()
    if not wanted: return
    seller = res.get("seller") or ""
    for n, r in enumerate(res.get("rows") or []):
        if r.get("so") or r.get("i") not in wanted: continue
        k = (seller, r["i"])
        if time.time() - NUDGED.get(k, 0) < 900: continue
        # read in full in this room and channel in the last 30 minutes: the shop is the same one even when its
        # seller's name reads differently (Nov 20: Golden Pride read three times from Sporky, then asked for again
        # when the name read as "Snarky" on the next pass)
        if time.time() - READ_HERE.get((res.get("room") or "", res.get("ch"), r["i"]), 0) < 1800: continue
        if res.get("tip") and res["tip"].get("row") == n: continue
        NUDGED[k] = time.time()
        typ = wanted.get(r["i"]) or 0
        log(f"hover wanted: rest your mouse on {r['i']} (row {n + 1})" + (f", sells for about {short_meso(typ)}" if typ else "") + ". Most of these haven't had a full read yet, upgrades left included.")
        nudge()
        return

def log(*a):
    line = datetime.datetime.now().strftime("%H:%M:%S ") + " ".join(str(x) for x in a)
    if HOOKS["log"]: HOOKS["log"](line); return
    print(line, flush=True)
    try:
        with open(os.path.join(HERE, "watcher.log"), "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass

def detail(*a):
    """Technical detail for watcher.log only, so the window keeps to short status lines."""
    line = datetime.datetime.now().strftime("%H:%M:%S ") + " ".join(str(x) for x in a)
    if HOOKS.get("detail"): HOOKS["detail"](line); return
    if HOOKS["log"]: return
    try:
        with open(os.path.join(HERE, "watcher.log"), "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass

# ------------------------------------------------------------------ screen (Windows only)

_W32 = []
def _w32():
    """user32 and kernel32 with their argument types declared. Without them ctypes passes a window handle as a
    32-bit int, and on some PCs Windows hands out handles too big for that ("int too long to convert")."""
    if _W32: return _W32[0]
    import ctypes
    from ctypes import wintypes
    u = ctypes.WinDLL("user32", use_last_error=True); k = ctypes.WinDLL("kernel32", use_last_error=True)
    H = wintypes.HWND
    for name, args, res in [("IsWindowVisible", [H], wintypes.BOOL), ("IsIconic", [H], wintypes.BOOL),
                            ("GetWindowTextLengthW", [H], ctypes.c_int), ("GetWindowTextW", [H, wintypes.LPWSTR, ctypes.c_int], ctypes.c_int),
                            ("GetClientRect", [H, ctypes.POINTER(wintypes.RECT)], wintypes.BOOL),
                            ("ClientToScreen", [H, ctypes.POINTER(wintypes.POINT)], wintypes.BOOL),
                            ("GetWindowThreadProcessId", [H, ctypes.POINTER(wintypes.DWORD)], wintypes.DWORD),
                            ("EnumWindows", [ctypes.c_void_p, wintypes.LPARAM], wintypes.BOOL),
                            ("WindowFromPoint", [wintypes.POINT], H), ("GetAncestor", [H, wintypes.UINT], H)]:
        f = getattr(u, name); f.argtypes = args; f.restype = res
    k.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]; k.OpenProcess.restype = wintypes.HANDLE
    k.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    k.QueryFullProcessImageNameW.restype = wintypes.BOOL
    k.CloseHandle.argtypes = [wintypes.HANDLE]; k.CloseHandle.restype = wintypes.BOOL
    _W32.append((u, k)); return _W32[0]

def _exe_of(hwnd):
    import ctypes
    from ctypes import wintypes
    user32, kernel32 = _w32()
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    h = kernel32.OpenProcess(0x1000, False, pid.value)   # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(520); n = wintypes.DWORD(520)
        if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)):
            return buf.value.lower()
        return ""
    finally:
        kernel32.CloseHandle(h)

def find_game(title, exe="maplestory.exe"):
    """Return (left, top, width, height) of the game window's client area in screen pixels, or None."""
    import ctypes
    from ctypes import wintypes
    user32 = _w32()[0]
    found = []; hwnds = []
    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    def cb(hwnd, _):
      try:
        if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
            return True
        n = user32.GetWindowTextLengthW(hwnd)
        if n == 0:
            return True
        buf = ctypes.create_unicode_buffer(n + 1)
        user32.GetWindowTextW(hwnd, buf, n + 1)
        if buf.value.strip().lower().startswith(title.lower()) and _exe_of(hwnd).endswith(exe.lower()):
            rc = wintypes.RECT(); user32.GetClientRect(hwnd, ctypes.byref(rc))
            pt = wintypes.POINT(0, 0); user32.ClientToScreen(hwnd, ctypes.byref(pt))
            if rc.right > 600 and rc.bottom > 400:
                found.append((pt.x, pt.y, rc.right, rc.bottom)); hwnds.append(hwnd)
        return True
      except Exception:
        return True                     # one odd window must never stop the search
    user32.EnumWindows(ctypes.cast(cb, ctypes.c_void_p), 0)
    GAME_HWND[0] = hwnds[0] if hwnds else None
    return found[0] if found else None

GAME_HWND = [None]
COVER = [0]   # how many of the nine points across the game window another window covers, at the last look
def covered_points(game):
    """How many of nine points across the game window (a fifth, half and four fifths each way) belong to another
    window in front of it: a browser, a store page, a chat app. Its pixels aren't the game's. With any point covered
    no picture is saved (frames/ and review/), so nothing but the game is ever kept; with most of the game covered
    (5 or more points) nothing is looked at either. Not knowing (no handle, an error) counts as 0, as before."""
    try:
        import ctypes
        from ctypes import wintypes
        if not GAME_HWND[0]: return 0
        user32 = _w32()[0]; me = GAME_HWND[0] if isinstance(GAME_HWND[0], int) else ctypes.cast(GAME_HWND[0], ctypes.c_void_p).value
        x0, y0, w, h = game; n = 0
        for fx in (0.2, 0.5, 0.8):
            for fy in (0.2, 0.5, 0.8):
                top = user32.GetAncestor(user32.WindowFromPoint(wintypes.POINT(int(x0 + w * fx), int(y0 + h * fy))), 2)   # GA_ROOT
                v = top if isinstance(top, int) or top is None else ctypes.cast(top, ctypes.c_void_p).value
                if v and v != me: n += 1
        return n
    except Exception:
        return 0

def place(cfg, game):
    """Shop and chat regions for this window. The settings are measured on a 1920 x 1080 game.
    The shop window opens centred and the chat box sits above the centred status bar, so on
    another size the shop is kept relative to the centre and the chat to the bottom centre."""
    rw, rh = cfg.get("reference_size", [1920, 1080])
    w, h = game[2], game[3]
    if (w, h) == (rw, rh):
        return list(cfg["shop_region"]), list(cfg["chat_region"])
    dx, dyc, dyb = (w - rw) // 2, (h - rh) // 2, h - rh
    s, c = cfg["shop_region"], cfg["chat_region"]
    shop = [s[0] + dx, s[1] + dyc, s[2] + dx, s[3] + dyc]
    chat = [c[0] + dx, c[1] + dyb, c[2] + dx, c[3] + dyb]
    fit = lambda b: [max(0, b[0]), max(0, b[1]), min(w, b[2]), min(h, b[3])]
    return fit(shop), fit(chat)

# A shop window opens in the middle of the game, but a player can drag it anywhere, and a shop that isn't where
# shop_region expects it would be taken for the player's own items. When the middle shows no shop, the whole
# picture is searched for one, at most every SHOP_FIND_EVERY seconds: the top left corner of the orange Buy Item
# button and the Leave Store button under it find places to try, and a place counts only if the shop's buttons
# match their picture (as the stream reader matches them) and the seller's name plate is where a shop has it.
# A shop found there is used until it closes or moves. Needs numpy; without it only the middle is looked at.
SHOP_FIND_EVERY = 1.5
IDLE_LOOK = 0.3          # seconds between looks while no shop is open
EDGE = 12                     # how far the shop picture may start left of the game's edge
SHOP_SIZE = (243, 396)        # the shop picture fmparse reads (shop_region on a 1920 x 1080 game)
BUY_AT = (147, 90)            # the Buy Item button's top left corner inside that picture
# The shop's three buttons (Seller Info, Buy Item, Leave Store) in grey, 84 x 64, as the stream reader matches them
# (download/stream/shop_buttons.png, at TPL_AT inside the shop picture). Kept here so no new file has to ship.
SHOP_BUTTONS = "eNrtlk1v2kgYx/M5V9oDUrPdtmEJKxKnkcEV4CEY2chOMOU1WmjsiODYicohRUqlHir1FGk/QG89gBkb+AT7zNjjQFRpi2SttLv8YP6e52X+Ehz8zNevW/4NtGMltNyJkcC0vfP2S2y83WGeMbLjBp6tGGGenS7Qod96KVeq10tCTkBKtd7p6FW9062jXC6HqignlCDq1JWqUu/qShWRtjpUUZ0eJjDPXkQzjzHOE8H4eCb1ehKWen9IQYzxDOebJPc7ZIkSJHqkyRyYp2kYpmESVXBGzOIDnBRFJeuJhiFi0TDFIMZ7KIMVEu56mXPRe+btiUgRvQzKeIppEgPDYJ5Dy7KGg6E1uDr1X0vS6RsvJanvyl7FGkqeNBhU/FTl9F3ZT5Vf+6o1rHjPfa+c937105IGbdJA8svWwBoOwYh52oDj2I5tG7Lv+7II4ndlX3ZsENuRw5jUTBK+DD/AOemgrQHMcxRhtTRNmB/OD9Wmpc610YiKBnFrqM6fzQ/7I5JLzsvqHJSkNehQ5ypzYJ7jgA/jsbmQ9eLieHGs6+fy4rhGRO+SHYnl2qJ2Ox7ri/RCvy0QhUPni6JeWHRh94GYMM+P94xRY7lcNogsl9V1Ae1B+er+vrdEy16o7MiIOTDPT4/cXbQv7kDa7QvbCMVwgti++3QHC8R2yJYk2JHIgHl+jhHm+SVGQs9Y33WuG75A3RjZzrh/iIebm4e4+2/abefbBp4/0k96Jht6/l3/g+P8uYnnD/V/m0w2+e0b92/5j94VT97Hxgm7K57ECJtHlRhhnrIsK/Iq6CidPkJIQDISBKpIJltIp49CJamgsAbzVDVNXYOfAAcHEx52v1DlSTJJ0pEmJVVKksIKmsY89bMzvbYKN01wL6aJKUd20320PxVIcl9ITBPCPhQ50CmHOJC1g2e16O7deALv7vJ77q7Lwy7Du3surzWavMuHa5cvnmXdn90krOzazbvRYJ7dpwhkqKZSrgA7QedcTqdJIVyAIrgcBBzE6zDP/lOK+FUxg1/hYr8wK9AFhNteYfayUGnlZ/mWRrS3Sr/PPC8N43KNEv6tdIjhA6qYCCPz8pI+gpVESM7CpTy4mq/DPK+eonmA1JJAy32ItCCphYvwxlMHg4FK9ZGrIfO8BuxVTF2WdZM8QG2za9IkPOiCogx/sGlHpYjra+Z5Gx83zPN9jGzvitt59D+fR8HUodMGwSMaSEEmGFO08thwlH7MfHcehVOHwB+sDiRCQVUlmlxviJQ0fGcecWS4cHTacNMX0UD6iWaUWk2AJEwmOpRYQyJU2hDOo78AcQk01A=="
BUTTONS_AT = (142, 52)
_BTN = []
def buttons_match(crop):
    """How well a 243 x 396 shop picture shows the shop's buttons where a shop has them: -1 to 1, like the stream
    reader's matchTemplate (TM_CCOEFF_NORMED), best of a 2-pixel nudge each way. 0.7 or more is a shop."""
    import numpy as np, zlib
    if not _BTN:
        t = np.frombuffer(zlib.decompress(base64.b64decode(SHOP_BUTTONS)), dtype=np.uint8).reshape(64, 84).astype(np.float32)
        t -= t.mean(); _BTN.append((t, float(np.sqrt((t * t).sum()))))
    t, tn = _BTN[0]
    g = np.asarray(crop.convert("L"), dtype=np.float32)
    best = -1.0
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            y, x = BUTTONS_AT[1] + dy, BUTTONS_AT[0] + dx
            if y < 0 or x < 0 or y + 64 > g.shape[0] or x + 84 > g.shape[1]: continue
            a = g[y:y + 64, x:x + 84]; a = a - a.mean(); an = float(np.sqrt((a * a).sum()))
            if an > 0 and tn > 0: best = max(best, float((a * t).sum()) / (an * tn))
    return best
def shop_here(crop):
    """A shop where it opens: its name plate (the cheap test, first) and its buttons."""
    try: return fmparse.looks_like_shop(crop) and buttons_match(crop) >= 0.7
    except Exception: return False
def is_shop_at(crop):
    """The full test for a shop found away from the middle: its buttons, and the seller's name plate."""
    try: return buttons_match(crop) >= 0.7 and fmparse.looks_like_shop(crop)
    except Exception: return False
def _orange(a):
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    return (r > 200) & (g > 90) & (g < 175) & (b < 100) & (r - b > 130)
def _run(row, x):
    """How many pixels of row are set from x on, without a break."""
    n = 0
    while x + n < len(row) and row[x + n]: n += 1
    return n

def shop_signs(img):
    """Signs of a shop window in img (the piece of the game above and right of the pointer), even one FM Watcher can't
    read: the shop's two orange buttons (Buy Item, Leave Store) stacked one above the other on the shop's light grey
    body (light above the first button and between the two), at any size from 0.8 to 1.6 times the usual, in
    washed-out colours too. Returns {"at": [x, y], "w": width, "gap": rows} or None. Only used to keep
    someone's shop item off the player's own sell list, so a false sign costs a sell-list entry, never a price."""
    try:
        import numpy as np
    except Exception:
        return None
    a = np.asarray(img.convert("RGB"), dtype=np.int16)
    H, W = a.shape[:2]
    if W < 70 or H < 40: return None
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    o = (r >= 170) & (r - b >= 70) & (g * 10 >= r * 3) & (g * 20 <= r * 17)
    mx = np.maximum(np.maximum(r, g), b); mn = np.minimum(np.minimum(r, g), b)
    lg = (mn >= 170) & (mx - mn <= 35)                # the shop's light grey body
    if int(o.sum()) < 400: return None
    c = np.zeros((H, W + 1), dtype=np.int32); c[:, 1:] = np.cumsum(o, axis=1)
    run = np.zeros((H, W), dtype=np.int32); run[:, :W - 64] = c[:, 64:W] - c[:, :W - 64]   # orange in the next 64 pixels
    up = np.zeros_like(o); up[1:] = o[:-1]
    left = np.zeros_like(o); left[:, 1:] = o[:, :-1]
    ys, xs = np.nonzero(o & ~up & ~left & (run >= 50))
    for y, x in list(zip(ys.tolist(), xs.tolist()))[:200]:
        if y + 40 >= H or x + 44 >= W or y < 14 or o[y:y + 8, x + 2:x + 44].mean() < 0.8:  # a button at least 8 rows tall
            continue
        if max(lg[y - k, x + 2:x + 44].mean() for k in range(2, 14)) < 0.8:       # the light body just above Buy Item
            continue
        w1 = _run(o[y + 1], x)
        if not 54 <= w1 <= 126:                       # a button is 76 pixels wide at the usual size (61 to 122 at 0.8x-1.6x)
            continue
        if x < 2 or max(lg[y + 1:y + 5, x + w1 + j].mean() for j in range(1, 7) if x + w1 + j < W) < 0.75 \
                or max(lg[y + 1:y + 5, x - j].mean() for j in range(1, 7) if x - j >= 0) < 0.75:   # light body on both sides
            continue
        for d in range(16, 35):                       # the second button 16 to 34 rows lower (20 at the usual size)
            if o[y + d:y + d + 6, x + 2:x + 44].mean() >= 0.8 and o[y + d - 3, x + 2:x + 44].mean() < 0.3 \
                    and max(lg[y + k, x + 2:x + 44].mean() for k in range(8, d)) >= 0.8:  # light between the two buttons
                # Leave Store lines up under Buy Item, the same width
                if o[y + d + 1, max(0, x - 4):max(0, x - 1)].any() or abs(_run(o[y + d + 1], x) - w1) > max(4, w1 // 16):
                    continue
                return {"at": [x, y], "w": w1, "gap": d}
    return None

def find_shop_box(img):
    """[left, top, right, bottom] of a shop window anywhere in img (the 1920 x 1080 picture of the game), or None."""
    try:
        import numpy as np
    except Exception:
        return None
    a = np.asarray(img.convert("RGB"), dtype=np.int16)
    H, W = a.shape[:2]
    o = _orange(a)
    if int(o.sum()) < 300:
        return None
    c = np.cumsum(o, axis=1, dtype=np.int32)
    run = np.zeros_like(c); run[:, :W - 60] = c[:, 60:] - c[:, :W - 60]           # orange in the next 60 pixels
    up = np.zeros_like(o); up[1:] = o[:-1]
    left = np.zeros_like(o); left[:, 1:] = o[:, :-1]
    ys, xs = np.nonzero(o & ~up & ~left & (run >= 54))
    sw, sh = SHOP_SIZE
    for y, x in list(zip(ys.tolist(), xs.tolist()))[:80]:
        l, t = x - BUY_AT[0], y - BUY_AT[1]
        # the game keeps a dragged window's border on screen, but the shop picture starts a few pixels left of the
        # border: a shop pushed against the left edge starts at about -6 (Dec 23, real picture)
        if l < -EDGE or t < 0 or l + sw > W or t + sh > H:
            continue
        if y + 23 >= H or o[y + 20:y + 23, x + 4:x + 60].mean() < 0.8:           # Leave Store, 20 pixels lower
            continue
        if is_shop_at(img.crop((l, t, l + sw, t + sh))):            # off the edge: filled with black
            return [l, t, l + sw, t + sh]
    return None

# The game draws everything bigger or smaller with its window (a 2560 x 1440 window shows the same picture as
# 1920 x 1080, a third larger). Every reader is measured on 1920 x 1080, so the watcher works on that picture at
# any size: view() turns the real window into a 1920 x 1080 one, grab() scales each piece to it, and the pointer
# is mapped the same way. A 1920 x 1080 window is read as is, pixel for pixel.
VIEW = {"k": (1.0, 1.0), "o": (0, 0), "s": (1920, 1080)}
DRAWN = {}       # real window size -> the size the game is drawn at, where that isn't 1920 x 1080 (found from a shop)
DRAWN_SIZES = ((1920, 1080), (1366, 768), (1600, 900), (1280, 720))

def find_drawn_size(sct, game, full=None):
    """The size the game is really drawn at, in a window bigger than it: a shop open somewhere shows its buttons and
    name plate at their own size only when the window is scaled back to that size. None when no shop shows.
    Any window size: the game set to 1366 x 768 and played in a 1920 x 1080 window is blown up to fill it too."""
    if full is None: full = grab(sct, game, [0, 0, game[2], game[3]])
    nat = full.info.get("native")
    im, (sw, sh) = (nat[0] if nat else full), VIEW["s"]
    now = DRAWN.get((sw, sh)) or (1920, 1080)
    for bw, bh in DRAWN_SIZES:
        if (bw, bh) == tuple(now): continue
        k = max(1.0, min(sw / bw, sh / bh))
        if k <= 1.0001:
            if (bw, bh) != (1920, 1080): continue
            v = im                                  # back to the size FM Watcher reads as is
        else: v = im.resize((int(round(sw / k)), int(round(sh / k))), Image.LANCZOS)
        try: box = find_shop_box(v)
        except Exception: box = None
        if box and shop_here(v.crop(box)): return (bw, bh)
    return None
def view(cfg, game):
    """The game draws its UI at 1920 x 1080 size up to that window size (a smaller window just shows less of the map,
    at the same pixel size), and scales the whole picture up past it (2560 x 1440 is a third bigger). So a window up
    to 1920 x 1080 is read as is, and a bigger one is scaled down until it fits, keeping its shape."""
    w, h = game[2], game[3]
    # a game set to a smaller size than the screen (1366 x 768 blown up to fill a 4K screen) draws its UI at that
    # size: once a shop shows it (find_drawn_size), this window size is read at that size
    rw, rh = DRAWN.get((w, h)) or cfg.get("reference_size", [1920, 1080])
    k = max(1.0, min(w / rw, h / rh)) if w and h else 1.0
    VIEW["o"] = (game[0], game[1]); VIEW["s"] = (w, h)
    if k <= 1.0001:
        VIEW["k"] = (1.0, 1.0); return list(game)
    vw, vh = int(round(w / k)), int(round(h / k))
    VIEW["k"] = (w / vw, h / vh)
    return [game[0], game[1], vw, vh]

def scaled():
    return VIEW["k"] != (1.0, 1.0)

def cursor_pos():
    """Where the mouse pointer is, in the 1920 x 1080 picture's pixels (screen pixels on a 1920 x 1080 game).
    Reading it does not move it."""
    if HOOKS["cursor"]: return HOOKS["cursor"]()      # the browser scanner hands it over already in picture pixels
    c = _cursor_raw()
    if c and scaled():
        (kx, ky), (ox, oy) = VIEW["k"], VIEW["o"]
        return (ox + (c[0] - ox) / kx, oy + (c[1] - oy) / ky)
    return c

def _cursor_raw():
    try:
        import ctypes
        from ctypes import wintypes
        pt = wintypes.POINT()
        if ctypes.windll.user32.GetCursorPos(ctypes.byref(pt)):
            return pt.x, pt.y
    except Exception:
        pass
    return None

def hovered_row(game, shop_box):
    """Which shop row the pointer is over (0 to 5), and the tooltip area next to it, in window pixels."""
    c = cursor_pos()
    if not c:
        return None, None
    cx, cy = c[0] - game[0], c[1] - game[1]
    S = fmparse.SHOP
    rx, ry = cx - shop_box[0], cy - shop_box[1]
    if not (4 <= rx <= S["x1"] + 8 and S["row0"] <= ry < S["row0"] + S["pitch"] * S["rows"]):
        return None, None
    idx = int((ry - S["row0"]) // S["pitch"])
    box = [max(0, cx - 10), max(0, cy - 340), min(game[2], cx + 380), min(game[3], cy + 520)]
    return idx, box

TIPIMG_MIN = 500000
def send_tip_image(img):
    """The item popup as a small picture (cropped to the popup, 64 colours), uploaded to Club FM so the site can show
    exactly what was hovered. Returns its hash, which goes in the listing; None when it couldn't be sent."""
    import io
    box = fmparse._tip_panel(img)
    if box: img = img.crop(box)
    pic = img.convert("RGB").quantize(64)
    buf = io.BytesIO(); pic.save(buf, "PNG", optimize=True); data = buf.getvalue()
    if len(data) > 160000: return None
    h = hashlib.sha256(data).hexdigest()[:16]
    hid = hashlib.sha256(("fm-inbox:" + anon_id()).encode()).hexdigest()[:16]
    def up():
        try:
            req = urllib.request.Request(ACCOUNTS + "/tipimg", data=data, headers={"Content-Type": "image/png", "X-Watcher": hid, "User-Agent": "fm-watcher/" + VERSION})
            urllib.request.urlopen(req, timeout=30).read()
        except Exception as e: log("popup picture not sent:", e)
    spawn(up)
    return h

# A popup or room title the readers couldn't make sense of goes to Club FM as a small picture, so the readers can be
# fixed from what scanners actually see (no review folder to send). Only while publishing is on; a few a day.
MISS_CAP = {"tip": 20, "room": 5, "bar": 5, "row": 5, "name": 80}
MISS = {"day": "", "n": {}, "at": {}}
NAME_SENT = set()
def name_sample(cfg, player, votes):
    """A chat sender's name as the game drew it (its letters only, black on white, no message), with what the
    text readers made of it: Club FM learns the chat font's letter shapes from these, so names can be read
    exactly. Each name shape goes once."""
    try:
        if votes.get("_exact") or votes.get("_mask") is None: return
        import numpy as np
        key = hashlib.sha256("|".join(votes.get("_keys") or []).encode()).hexdigest()[:16]
        if key in NAME_SENT: return
        day = datetime.date.today().isoformat()
        if MISS.get("day") == day and (MISS["n"].get("name", 0) >= MISS_CAP["name"] or time.time() - MISS["at"].get("name", 0) < 20): return
        if not cfg.get("publish"): return
        NAME_SENT.add(key)
        m = votes["_mask"]
        pic = Image.fromarray(np.where(m, 0, 255).astype("uint8"))
        vv = {k: v for k, v in votes.items() if not k.startswith("_")}
        send_miss(cfg, pic, "name", json.dumps({"line": player, "votes": vv}, separators=(",", ":"))[:290])
    except Exception:
        pass

def send_miss(cfg, img, kind, info=""):
    try:
        if not cfg.get("publish") or img is None: return
        day = datetime.date.today().isoformat()
        if MISS["day"] != day: MISS.update(day=day, n={}, at={})
        if MISS["n"].get(kind, 0) >= MISS_CAP.get(kind, 0) or time.time() - MISS["at"].get(kind, 0) < 20: return
        MISS["n"][kind] = MISS["n"].get(kind, 0) + 1; MISS["at"][kind] = time.time()
        import io
        pic = img.convert("RGB")
        if kind == "tip":
            # a popup goes as it is on screen, cropped to its panel and not reduced in colour: the exact reader learns
            # from its true pixels
            try:
                box = fmparse._tip_panel(pic)
                if box: pic = pic.crop(box)
            except Exception: pass
            buf = io.BytesIO(); pic.save(buf, "PNG", optimize=True); data = buf.getvalue()
            if len(data) > 300000: buf = io.BytesIO(); pic.quantize(256).save(buf, "PNG", optimize=True); data = buf.getvalue()
        else:
            if pic.width > 1000 or pic.height > 1000: pic.thumbnail((1000, 1000))
            buf = io.BytesIO(); pic.quantize(64).save(buf, "PNG", optimize=True); data = buf.getvalue()
        if len(data) > 300000: return
        hid = hashlib.sha256(("fm-inbox:" + anon_id()).encode()).hexdigest()[:16]
        info = re.sub(r"[^\x20-\x7e]", "", str(info))[:300]
        def up():
            try:
                req = urllib.request.Request(ACCOUNTS + "/missimg", data=data, headers={"Content-Type": "image/png", "X-Watcher": hid, "X-Kind": kind, "X-Info": info, "User-Agent": "fm-watcher/" + VERSION})
                urllib.request.urlopen(req, timeout=30).read()
            except Exception: pass
        spawn(up)
    except Exception:
        pass

def shop_room(r):
    """Where the shop is: a Free Market room (FM7), the Entrance, or a map outside the Free Market spelled the way the
    game spells it (players open shops in hunting maps too). The readers only return those, so anything else is a
    half-read title and is dropped rather than guessed."""
    if not r or r.startswith("FM"): return r
    return r if r in fmparse._maps() else ""

# Hover telemetry: counts only, no pictures, sent with the day's shop post as "hv" so Club FM can tell an equip that
# was never hovered from one hovered too briefly, one whose popup never showed (pointer off the icon), and one whose
# popup was read but couldn't be matched. Nothing here changes what gets read.
HV_KEYS = ("rest", "brief", "panel", "nopanel", "busy", "shots", "read", "unread", "matched", "nomatch", "got", "nostats", "cut")
HV = {"day": "", "c": {}}
HV_GOT = set()
HV_LOCK = threading.Lock()
HV_FILE = os.path.join(HERE, "hover_counts.json")   # today's counts survive a restart
try:
    _h = json.load(open(HV_FILE, encoding="utf-8"))
    if _h.get("day") == datetime.date.today().isoformat(): HV.update(day=_h["day"], c={k: int(v) for k, v in _h.get("c", {}).items() if k in HV_KEYS})
except Exception:
    pass
def hv(k, n=1):
    with HV_LOCK:
        day = datetime.date.today().isoformat()
        if HV["day"] != day: HV["day"] = day; HV["c"] = {}; HV_GOT.clear()
        HV["c"][k] = HV["c"].get(k, 0) + n
def hv_hid(st={"n": 0}):
    st["n"] += 1; return st["n"]

def popup_cut(img):
    """The popup runs off the bottom of the game window: its panel reaches the bottom edge of a grab that the window's
    edge cut short (a full grab is 860 pixels tall). Its stat lines are off screen, so nothing can read them."""
    try:
        if img.height >= 858: return False
        box = fmparse._tip_panel(img)
        return bool(box) and box[3] >= img.height - 2
    except Exception: return False

SCREEN = {"low": False}   # the game window's bottom edge is below the bottom of the screen
def cut_note(st={"t": 0}):
    """Tell the scanner, at most every 30 minutes, why the bottom rows' stats aren't coming in."""
    if time.time() - st["t"] < 1800: return
    st["t"] = time.time()
    if SCREEN["low"]:
        log("hover: the game window runs past the bottom of your screen, so popups on the lower shop rows are cut off "
            "and their stats can't be read. Move the game window up until its bottom edge shows, or make it smaller.")
        return
    log("hover: the bottom of this item's popup is hidden (under the chat box or past the bottom of the game window), "
        "so its stats can't be read. Shrink the chat box or make the game window taller so the whole popup fits. "
        "The shop window can stay where it opens.")

def tip_ready(game, shop_box, t, sct=None, st={"row": None, "since": 0, "shots": 0, "fired": 0, "check": 0}):
    """While the pointer rests on a shop row, say when to read the item's tooltip. The loop runs ten times a second
    while a shop is open, and the moment the game's popup panel is on screen it is read: no fixed wait, so a quick
    half-second hover is enough. Then again about 0.6 and 1.5 seconds later so the stats get voted on.
    Small wiggles of the pointer on the same row keep the hover; moving to another row starts over."""
    idx, tbox = hovered_row(game, shop_box)
    if st["row"] is not None and st["row"] != idx and st["shots"] == 0 and 0.25 <= t - st["since"] < 1.0:
        hv("brief")                         # rested on a row, then moved on before any popup showed
    if idx is None:
        st["row"] = None; return None
    if st["row"] != idx:
        st.update(row=idx, since=t, shots=0, fired=0, check=0, hid=0); tip_ready.since = t; return None
    if st["shots"] == 0:
        if t - st["since"] < 0.12 or t - st["check"] < 0.08: return None
        st["check"] = t
        seen = False
        if sct is not None:
            try: seen = fmparse._tip_panel(grab(sct, game, tbox)) is not None
            except Exception: seen = False
        if seen or t - st["since"] >= 1.0:      # the panel is up (or a second has passed: read anyway)
            st["shots"] = 1; st["fired"] = t; tip_ready.early = seen
            st["hid"] = hv_hid(); tip_ready.hid = st["hid"]; hv("rest"); hv("panel" if seen else "nopanel")
            return idx, tbox
        return None
    due = (0.6, 1.5)
    if getattr(tip_ready, "done", None) == st["since"]:
        return None                         # already read exactly and trusted: no need to look again
    if st["shots"] <= len(due) and t - st["fired"] >= due[st["shots"] - 1]:
        st["shots"] += 1; tip_ready.early = False; tip_ready.hid = st.get("hid", 0); return idx, tbox
    return None
tip_ready.early = False
tip_ready.hid = 0
tip_ready.since = 0

def masked_hash(img, game, box, size=(40, 40)):
    """The shop's fingerprint with the pointer blanked out, so moving the mouse over the list isn't a change.
    Only the seller's name plate and the list count: the seller's character above them is animated, and hashing it
    made an unchanged shop read again every second, which kept the reader too busy for hovers."""
    c = cursor_pos()
    if c:
        from PIL import ImageDraw
        cx, cy = c[0] - game[0] - box[0], c[1] - game[1] - box[1]
        if -40 <= cx <= img.width + 40 and -40 <= cy <= img.height + 40:
            img = img.copy(); ImageDraw.Draw(img).rectangle([cx - 6, cy - 6, cx + 30, cy + 40], fill=(0, 0, 0))
    # the list (from just above the first row) and the lower part of the name plate; not the window's left edge,
    # where the map behind shows through, nor the plate's top rows, which the character's feet overlap
    S = fmparse.SHOP; pl = S["plate"]
    lst = img.crop((6, int(S["row0"]) - 2, img.width, img.height)); plate = img.crop((pl[0], pl[1] + 4, pl[2], pl[3]))
    return quick_hash(lst, size) + quick_hash(plate, (30, 8))

def inv_ready(game, t, state={"pos": None, "since": 0, "done": None}):
    """True once the pointer has rested on one spot inside the game for most of a second, once per spot."""
    c = cursor_pos()
    if not c:
        return None
    cx, cy = c[0] - game[0], c[1] - game[1]
    if not (0 <= cx < game[2] and 0 <= cy < game[3]):
        state["pos"] = None; return None
    p = state["pos"]
    if p is None or abs(p[0] - cx) > 3 or abs(p[1] - cy) > 3:
        state["pos"] = (cx, cy); state["since"] = t; return None
    if t - state["since"] < 0.7 or state["done"] == p:
        return None
    state["done"] = p
    inv_ready.box = [max(0, cx - 10), max(0, cy - 20), min(game[2], cx + 380), min(game[3], cy + 500)]
    inv_ready.at = (cx, cy)
    return True

def tooltip_in(img):
    """The game's dark navy item popup somewhere in a picture, cut out; or None."""
    import numpy as np
    a = np.asarray(img.convert("RGB")).astype(np.int16)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    m = (b - r >= 35) & (b >= 80) & (b <= 170) & (r <= 115) & (g <= 130)
    if m.mean() < 0.02:
        return None
    # the biggest solid block of navy: rows where it's dense, then the columns dense within those rows
    rd = m.mean(axis=1); rows = np.where(rd > max(0.12, rd.max() * 0.5))[0]
    if len(rows) < 50:
        return None
    # the longest run of such rows
    runs, st = [], rows[0]
    for i in range(1, len(rows)):
        if rows[i] - rows[i - 1] > 6: runs.append((st, rows[i - 1])); st = rows[i]
    runs.append((st, rows[-1])); y0, y1 = max(runs, key=lambda t: t[1] - t[0])
    cd = m[y0:y1 + 1].mean(axis=0); cols = np.where(cd > 0.5)[0]
    if len(cols) < 100 or y1 - y0 < 50:
        return None
    x0, x1 = cols.min(), cols.max()
    return img.crop((max(0, x0 - 4), max(0, y0 - 4), min(img.width, x1 + 6), min(img.height, y1 + 6)))

def grab(sct, game, box):
    """A piece of the game, in the 1920 x 1080 picture: box is in its pixels. On another window size the matching
    piece of the real window is taken and scaled to the box's size (averaged down when the window is bigger)."""
    l, t, r, b = [int(round(v)) for v in box]
    if not scaled():
        if HOOKS["grab"]: return HOOKS["grab"](game, [l, t, r, b])
        shot = sct.grab({"left": game[0] + l, "top": game[1] + t, "width": r - l, "height": b - t})
        return Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
    (kx, ky), (ox, oy), (sw, sh) = VIEW["k"], VIEW["o"], VIEW["s"]
    # the exact real rectangle, a little padded so the scaling filter has its neighbours, then cut to the box exactly
    fl, ft, fr, fb = l * kx, t * ky, r * kx, b * ky
    rl, rt = max(0, int(fl) - 3), max(0, int(ft) - 3)
    rr, rb = min(sw, int(fr) + 4), min(sh, int(fb) + 4)
    if rr <= rl or rb <= rt: return Image.new("RGB", (max(1, r - l), max(1, b - t)))
    if HOOKS["grab"]: im = HOOKS["grab"]([ox, oy, 0, 0], [rl, rt, rr, rb])
    else:
        shot = sct.grab({"left": ox + rl, "top": oy + rt, "width": rr - rl, "height": rb - rt})
        im = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
    # Lanczos read best of the filters tried, at every size from 1440 to 5120 wide
    out = im.resize((max(1, r - l), max(1, b - t)), Image.LANCZOS, box=(fl - rl, ft - rt, min(fr, rr) - rl, min(fb, rb) - rt))
    # the game's own pixels at this window size ride along, so the letter shapes at this size can be learned (sizes/)
    out.info["native"] = (im, [fl - rl, ft - rt, min(fr, rr) - rl, min(fb, rb) - rt], [kx, ky], [sw, sh])
    return out

def grab_inside(sct, game, box):
    """grab(), but only inside the game: a part of box past the game's left or top edge is black, never the screen
    beside the game (another program's window)."""
    l, t, r, b = [int(round(v)) for v in box]
    if l >= 0 and t >= 0: return grab(sct, game, [l, t, r, b])
    out = Image.new("RGB", (r - l, b - t))
    il, it = max(0, l), max(0, t)
    if r > il and b > it: out.paste(grab(sct, game, [il, it, r, b]), (il - l, it - t))
    return out

def quick_hash(img, size):
    small = img.convert("L").resize(size).point(lambda v: v >> 4)
    return hashlib.md5(small.tobytes()).hexdigest()

# ------------------------------------------------------------------ store

class Store:
    """Everything seen, kept on disk. Only confirmed rows are published."""
    def __init__(self, path, keep_days):
        self.path, self.keep_days, self.lock = path, keep_days, threading.Lock()
        self.d = {"shop": {}, "chat": {}, "sellers": {}, "icons": {}, "inv": {}}
        if os.path.exists(path):
            try: self.d.update(json.load(open(path, encoding="utf-8")))
            except Exception: log("could not read", path, "- starting fresh")
        self.dirty = False
        self._fix_names()
        self.ref = {}
        rp = os.path.join(HERE, "reference.json")
        if os.path.exists(rp):
            self.ref = json.load(open(rp, encoding="utf-8"))
        self.hot = False
        self.fresh = False
        self.pending = {}
        self.hot_fraction = 0.5
        self.inv_changed = True

    def _fix_names(self):
        """One-time repairs for names the reader got wrong in earlier versions."""
        done = self.d.setdefault("fixes", [])
        if "popup-names-v1" not in done:
            # garbled popup titles used to replace cut-off names ("One-Handed Sword Altac"): run every saved name
            # that isn't an item through the item list, and forget the bad full names
            shop = self.d["shop"]
            for key in list(shop):
                day, seller, item, price, qty = json.loads(key)
                if fmparse.norm(item) in fmparse._ITEM_NORM or "cut off" in item: continue
                new, ok = fmparse.clean_item(item)
                if not ok or new == item: continue
                nk = json.dumps([day, seller, new, price, qty]); o = shop.pop(key)
                if nk in shop:
                    shop[nk]["reads"] = shop[nk].get("reads", 0) + o.get("reads", 0); shop[nk]["n"] = max(shop[nk].get("n", 1), o.get("n", 1))
                    for f in ("x", "xt", "xat", "xj", "xi"):
                        if o.get(f) and not shop[nk].get(f): shop[nk][f] = o[f]
                else:
                    shop[nk] = o
            full = self.d.setdefault("fullnames", {})
            for k in list(full):
                n2, ok = fmparse.clean_item(full[k])
                if not ok or n2 != full[k]: full.pop(k)
            done.append("popup-names-v1"); self.dirty = True
        if "lemona-v1" in done:
            return
        shop = self.d["shop"]
        for key in list(shop):
            day, seller, item, price, qty = json.loads(key)
            new = re.sub(r"^\d{1,4}\s+(?=[A-Za-z])", "", item)
            if new == "Lemon" and price / max(1, qty) >= 1000:
                new = "Lemona"                     # a thief glove that was being read as Lemon
            if new != item:
                nk = json.dumps([day, seller, new, price, qty])
                o = shop.pop(key)
                if nk in shop:
                    shop[nk]["reads"] += o["reads"]; shop[nk]["n"] = max(shop[nk]["n"], o["n"])
                else:
                    shop[nk] = o
        icons = self.d.get("icons", {})
        for name in list(icons):
            if name == "Lemon" or re.match(r"^\d", name):
                del icons[name]
        done.append("lemona-v1"); self.dirty = True

    def save(self):
        with self.lock:
            tmp = self.path + ".tmp"
            json.dump(self.d, open(tmp, "w", encoding="utf-8"))
            os.replace(tmp, self.path)

    def _seller(self, seller):
        """The reader spells a seller a few ways. Settle on the most common close spelling."""
        book = self.d["sellers"]
        book[seller] = book.get(seller, 0) + 1
        best, score = seller, book[seller]
        for name, n in book.items():
            if n > score and difflib.SequenceMatcher(None, seller.lower(), name.lower()).ratio() >= 0.78:
                best, score = name, n
        return best

    def _typical(self, item):
        """What an item sells for: the median of sold rows this watcher has seen, else the reference price."""
        sold = sorted(json.loads(k)[3] / max(1, json.loads(k)[4]) for k, o in self.d["shop"].items() if json.loads(k)[2] == item and o.get("so"))
        if len(sold) >= 3:
            return sold[len(sold) // 2]
        return None                         # not enough sales to call anything a deal

    def add_shop(self, res, when=None):
        """when: the moment the shop was on screen, for shops read from old video. Defaults to now."""
        now = when or time.time(); day = datetime.date.fromtimestamp(now).isoformat()
        if len(res["seller"]) < 3:
            return                      # could not read whose shop this is
        full = self.d.setdefault("fullnames", {})
        for r in res["rows"]:
            if "cut off" in r["i"] and r["i"] in full:
                r["i"] = full[r["i"]]; r["known"] = True
        with self.lock:
            if not when:                    # minutes spent reading shops, for the hourly scan stats (kept two days)
                mins = self.d.setdefault("mins", {}); m = str(int(now // 60)); mins[m] = mins.get(m, 0) + 1
                if len(mins) > 3000:
                    for k in sorted(mins)[:-2880]: del mins[k]
            seller = self._seller(res["seller"])
            # copies of the same item at the same price: count the sold ones and the open ones separately
            groups = {}
            for r in res["rows"]:
                if not r.get("p") or r["p"] < 1 or not r.get("q") or r["q"] < 1: continue   # a 0 price is a bad read
                g = groups.setdefault((r["i"], r["p"], r["q"]), {"S": 0, "U": 0, "known": False})
                g["S" if r["so"] else "U"] += 1
                g["known"] = g["known"] or r["known"]
            for (item, price, qty), g in groups.items():
                key = json.dumps([day, seller, item, price, qty])
                if key not in self.d["shop"] and g["U"] and g["known"] and not when:
                    typ = self._typical(item)
                    cut = 0.7 if typ and typ >= 10000 else self.hot_fraction   # pricier items: 30% off is worth a flip
                    if typ and price / max(1, qty) <= typ * cut:
                        self.hot = True             # a big deal: publish soon instead of waiting the usual interval
                if key not in self.d["shop"] and not when: self.fresh = True     # a new listing: send it soon (fast lane)
                o = self.d["shop"].setdefault(key, {"n": 1, "reads": 0, "first": now, "known": g["known"], "so": False, "so_reads": 0})
                o["reads"] += 1; o["last"] = max(o.get("last", 0), now)
                if WORLD[0] != "Windia": o["w"] = WORLD[0]
                else: o.pop("w", None)
                o["known"] = o["known"] or g["known"]
                o["n"] = max(o["n"], g["S"] + g["U"])
                if "nu" not in o and o["so"] and o["so_reads"] >= 2:      # saved by an older version as sold
                    o["ns"] = o["s_last"] = o["n"]; o["hi_t"] = now
                o["so_reads"] = o["so_reads"] + 1 if g["S"] else 0
                o["so"] = g["S"] > 0
                # sold slots stay in a shop until it closes. A sold count counts once two reads in a row agree on it;
                # when the shop later shows fewer for half an hour it was reopened, and what sold before is kept.
                conf = min(o.get("s_last", 0), g["S"]); o["s_last"] = g["S"]
                if conf >= o.get("ns", 0):
                    o["ns"] = conf; o["hi_t"] = now
                elif now - o.get("hi_t", now) > 1800:
                    o["sb"] = o.get("sb", 0) + o["ns"]; o["ns"] = conf; o["hi_t"] = now
                o["nu"] = g["U"]                    # still open, as of this read
                if res.get("room"): o["r"] = res["room"]
                if res.get("vod") and not o.get("v"): o["v"], o["vt"] = res["vod"]     # past broadcast id and second it was seen
                if res.get("ch"): o["c"] = res["ch"]
                elif "c" in o and res.get("room") and res["room"] != o.get("r"): del o["c"]
            self.dirty = True

    def add_tooltip(self, res):
        """Attach the stats from a hovered item's tooltip to that exact listing."""
        tip = res["tip"]; S = fmparse.SHOP
        y = int(round(S["row0"] + S["pitch"] * tip["row"]))
        day = datetime.date.fromtimestamp(res.get("when") or time.time()).isoformat()
        seller = self._seller_peek(res["seller"])
        cands = [r for r in res["rows"] if r.get("y") == y]
        if not cands:
            # the hovered row itself was covered; fall back to a single listing of that item from this seller
            same = [json.loads(k) for k in self.d["shop"] if json.loads(k)[1] == seller and json.loads(k)[0] == day]
            tn = fmparse.norm(re.sub(r"\s*\(\+\d+\)\s*$", "", tip["name"]))
            scored = sorted(((difflib.SequenceMatcher(None, fmparse.norm(k[2]), tn).ratio(), k) for k in same if fmparse.norm(k[2])[:8]), key=lambda x: -x[0])
            # the closest name wins when it's a clear match and clearly ahead of the next one
            # ("Green Starlight" next to "Red Starlight" in the same shop used to match both and give up)
            exact = [k for sc, k in scored if fmparse.norm(k[2]) == tn]
            if len({(k[2], k[3]) for k in exact}) == 1:
                cands = [{"i": exact[0][2], "p": exact[0][3], "q": exact[0][4]}]
            elif scored and scored[0][0] >= 0.8 and (len(scored) == 1 or scored[0][0] - scored[1][0] >= 0.08):
                k = scored[0][1]; cands = [{"i": k[2], "p": k[3], "q": k[4]}]
            else:
                # the hovered row hasn't read clearly yet: keep the stats and attach them once it does
                if tn and len(tn) >= 4:
                    self.pending[(seller, tn)] = (time.time(), tip)
                    return "pending"
                return None
        r = cands[0]
        a, b = fmparse.norm(r["i"]).replace("namecutoff", ""), fmparse.norm(tip["name"])
        if not (b.startswith(a[:10]) or difflib.SequenceMatcher(None, a, b[:len(a) + 2]).ratio() >= 0.7):
            # The pointer sits on this exact row. A scrolled item's title often reads badly ("mr Guardian ruta" for
            # 10 attack Work Gloves): when the title isn't any real item, the stats belong to the row under the pointer.
            # A title that clearly names another item still means the popup belongs to something else.
            if fmparse._known_name(tip["name"]) or any(fmparse.norm(r["i"])[:8] in fmparse.norm(l) for l in tip["lines"][:1]):
                if not any(a[:10] and a[:10] in fmparse.norm(l) for l in tip["lines"]):
                    return None
            # a title cut short on the left still names its item: "curacy Scroll: Greater" is a Hat Accuracy Scroll's
            # popup, never an Earring LUK Scroll's, and "roll: Greater" is never on Emerald Earrings
            if title_other(tip["name"], r["i"]):
                log("hover skipped: popup", tip["name"][:40], "isn't", r["i"])
                return None
            tip = dict(tip, name=r["i"])
        # the stats have to be ones this item can carry, or the popup was another item's
        if tip["stats"].get("_ex"):
            # read exactly: never "fixed", only checked against the item. Passing marks the read trusted (_ok).
            ok, why = exact_fits(r["i"], tip["stats"])
            st = dict(tip["stats"])
            if ok: st["_ok"] = 1
            else:
                log("hover read exactly but", why, "on", r["i"], "- kept, not trusted")
                if why == "other item": return None
            tip = dict(tip, stats=st)
            self.last_ok = bool(st.get("_ok"))
        else:
            self.last_ok = False
            fixed = stats_fit(r["i"], tip["stats"])
            if fixed is None:
                log("hover skipped: those stats can't be on", r["i"])
                return None
            tip = dict(tip, stats=fixed)
        key = json.dumps([day, seller, r["i"], r["p"], r["q"]])
        with self.lock:
            o = self.d["shop"].get(key)
            if not o:
                return None
            # A trusted exact read is the listing's stats, whole, and nothing weaker replaces it. Otherwise the same popup
            # read several times votes per stat, and a stat only counts when most reads have it (one stray misread used
            # to add a stat the item doesn't have).
            if tip["stats"].get("_ok"):
                o["x"] = dict(tip["stats"]); o["xr"] = [tip["stats"]]
            elif (o.get("x") or {}).get("_ok"):
                pass
            else:
                reads = [rd for rd in (o.get("xr") or [])[-5:] if not rd.get("_ok")] + [tip["stats"]]
                o["xr"] = reads
                vote = {}
                for rd in reads:
                    for k, v in rd.items():
                        vote.setdefault(k, {}); vote[k][v] = vote[k].get(v, 0) + 1
                # a stat one read missed isn't a stat the others misread: a line read once and never contradicted
                # stands (stats_fit already dropped any the item can't carry). Readings that disagree need a clear
                # majority, twice the next value, or the stat waits for another read.
                def settled(c):
                    top = sorted(c.values(), reverse=True)
                    return len(top) == 1 or top[0] >= 2 * top[1]
                o["x"] = {k: max(c, key=lambda v: (c[v], v)) for k, c in vote.items() if settled(c)}
            if o["x"] and not o.get("xat"): o["xat"] = time.time(); self.fresh = True   # first time this listing's stats were read
            if not o.get("xt") or len(tip["lines"]) >= len(o.get("xt", [])): o["xt"] = tip["lines"]
            if tip.get("job"): o["xj"] = tip["job"]
            # 500K and up: the site shows the real popup on hover. Sent again when this read has the upgrades line
            # and the last picture didn't.
            try:
                pic = res.get("tipimg")
                if pic is not None and r["p"] / max(1, r["q"] or 1) >= TIPIMG_MIN and (not o.get("xi") or ("SLOTS" in tip["stats"] and not o.get("xis"))):
                    h = send_tip_image(pic)
                    if h: o["xi"] = h; o["xis"] = "SLOTS" in tip["stats"]
            except Exception as e: log("popup picture error:", e)
            # a cut-off name: the tooltip shows the whole thing, so use it from now on
            tname = re.sub(r"\s*\(\+\d+\)\s*$", "", tip["name"]).strip()
            # the popup's title is read by the text readers, so it goes through the item list like any shop name:
            # a garbled title ("One-Handed Sword Altac") never replaces the cut-off name, only a real item does
            tn2, tk = fmparse.clean_item(tname) if tname else (None, False)
            tname = tn2 if tk and "cut off" not in tn2 else ""
            if tname and "cut off" in r["i"] and len(tname) > len(r["i"].split(" (")[0]):
                stem = fmparse.norm(r["i"].split(" (")[0])
                if fmparse.norm(tname).startswith(stem[:max(6, len(stem) - 2)]):
                    self.d.setdefault("fullnames", {})[r["i"]] = tname
                    nk = json.dumps([day, seller, tname, r["p"], r["q"]])
                    if nk not in self.d["shop"]:
                        self.d["shop"][nk] = self.d["shop"].pop(key)
                    for row in res["rows"]:
                        if row["i"] == r["i"]: row["i"] = tname; row["known"] = True
                    r = dict(r, i=tname)
            self.dirty = True
        return r["i"], r["p"]

    def flush_pending(self, res):
        """Stats read from a tooltip before its row read clearly: attach them now that the row is in."""
        if not self.pending:
            return []
        seller = self._seller_peek(res["seller"]); S = fmparse.SHOP; now = time.time(); hits = []
        for (sl, tn), (when, tip) in list(self.pending.items()):
            if now - when > 900:
                del self.pending[(sl, tn)]; continue
            if sl != seller:
                continue
            rows = [r for r in res["rows"] if r.get("y") is not None and fmparse.norm(r["i"]) == tn]
            if len({(r["i"], r["p"]) for r in rows}) != 1:
                continue
            t2 = dict(tip); t2["row"] = (rows[0]["y"] - S["row0"]) / S["pitch"]
            hit = self.add_tooltip({"tip": t2, "seller": res["seller"], "rows": res["rows"], "when": res.get("when")})
            if hit and hit != "pending":
                del self.pending[(sl, tn)]; hits.append(hit)
        return hits

    def _seller_peek(self, seller):
        book = self.d["sellers"]; best, score = seller, book.get(seller, 0)
        for name, n in book.items():
            if n > score and difflib.SequenceMatcher(None, seller.lower(), name.lower()).ratio() >= 0.78:
                best, score = name, n
        return best

    def add_inventory(self, tip):
        """An item the player hovered outside a shop, most likely in their own inventory: something to sell."""
        name = re.sub(r"\s*\(\+\d+\)\s*$", "", tip["name"]).strip()
        known = fmparse._known_name(name)
        clean = re.fullmatch(r"[A-Z][A-Za-z0-9' &:.-]{3,40}", name) and not re.search(r"[VY][VWY]|¥", name)
        if not known and not tip["stats"] and not clean:
            return False
        name = known or name
        stats = {k: v for k, v in tip["stats"].items() if k != "REQLV"}
        key = json.dumps([name, sorted(stats.items())])
        now = time.time()
        with self.lock:
            inv = self.d.setdefault("inv", {})
            for k in [k for k, o in inv.items() if now - o["t"] > 3 * 86400]:
                del inv[k]
            o = inv.get(key)
            if o:
                # hovered again: bump it back to the top, and back onto the list if it was removed on the site
                again = now - o["t"] > 20
                o["t"] = now; o["n"] = o.get("n", 1) + 1
                if again: self.dirty = True; self.inv_changed = True
                return "again" if again else False
            inv[key] = {"i": name, "x": stats, "xt": tip["lines"], "xj": tip.get("job", ""), "t": now, "n": 1}
            self.dirty = True; self.inv_changed = True
        return True

    def inventory_list(self):
        with self.lock:
            items = sorted(self.d.get("inv", {}).values(), key=lambda o: -o["t"])
        return [{"i": o["i"], "x": o["x"], "xt": o.get("xt", []), "xj": o.get("xj", ""), "t": int(o["t"])} for o in items if o.get("n", 1) >= 1]

    def add_icons(self, img, res):
        """Keep one icon per known item, from a row that is not greyed out. A frame with a skipped row
        may have the item popup over it, so those frames are not used."""
        if res["dropped"] and res.get("hovering"):
            return                      # an item popup may be covering a row
        icons = self.d.setdefault("icons", {})
        for r in res["rows"]:
            clean = re.fullmatch(r"[A-Z][A-Za-z0-9' &:.-]{2,40}", r["i"]) and not re.search(r"[VY][VWY]|¥", r["i"])
            if not (r["known"] or clean) or r["so"] or r["i"] in icons or "y" not in r or "cut off" in r["i"]:
                continue
            import io
            buf = io.BytesIO(); fmparse.crop_icon(img, r["y"]).save(buf, "PNG")
            icons[r["i"]] = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
            self.dirty = True

    def add_chat(self, player, side, item, price, x=None, unsure=False):
        now = time.time(); day = datetime.date.today().isoformat()
        item, price = chat_price(item, price)
        with self.lock:
            key = json.dumps([day, player.lower(), side, item, price])
            o = self.d["chat"].setdefault(key, {"reads": 0, "first": now, "last_read": 0})
            if WORLD[0] != "Windia": o["w"] = WORLD[0]
            else: o.pop("w", None)
            if now - o["last_read"] >= 4:      # one read per capture
                o["reads"] += 1; o["last_read"] = now
            o["last"] = now
            if x: o["x"] = x                    # the roll written in the message, like (+3) or 55 att
            if unsure: o["ns"] = 1
            elif o.get("ns"): del o["ns"]       # read sure once: the name stands
            # a sell post is a deal someone wants to whisper now: send it as soon as it has been read twice
            if side == "S" and o["reads"] >= 2 and not o.get("sent"):
                o["sent"] = 1; self.fresh = True; self.chat_fresh = True; self.hot = True
            self.dirty = True

    def add_chat_mentions(self, player, msg):
        """Items named in a chat message, priced or not. A post like "S> Emerald Earrings 3 dex c/o 2m" has no price
        we can use, but it's still the post a hovered link belongs to, so the reason a hover can't attach is clear."""
        now = time.time()
        try: items = fmparse._find_items(msg)
        except Exception: return
        with self.lock:
            m = self.__dict__.setdefault("mentions", {})
            for it in items:
                m[fmparse.norm(it[2])] = (player, now)
            for k in [k for k, v in m.items() if now - v[1] > 1800]:
                del m[k]

    def _chat_match(self, tn, now, within):
        best = None
        for key, o in self.d["chat"].items():
            day, player, side, item, price = json.loads(key)
            if now - o.get("last", 0) > within:
                continue
            ni = fmparse.norm(fmparse._known_name(item) or item)
            if ni == tn or (len(ni) >= 8 and (tn.startswith(ni) or ni.startswith(tn))):
                if best is None or o.get("last", 0) > best[1].get("last", 0):
                    best = (key, o)
        return best

    def _attach_chat(self, key, o, tip, stats):
        if stats:
            x = dict(o.get("x") or {}); x.update(stats); o["x"] = x
        if tip.get("lines"): o["xt"] = tip["lines"]
        if tip.get("job"): o["xj"] = tip["job"]
        self.dirty = True
        day, player, side, item, price = json.loads(key)
        return item, player, price

    def add_chat_tip(self, tip):
        """Stats of an item linked in trade chat and clicked open: attach them to the newest priced chat post for that
        item from the last 15 minutes. If none is there yet, hold the stats for 10 minutes in case the post is read
        later. Returns (item, player, price) on a hit, or a reason string."""
        name = re.sub(r"\s*\(\+\d+\)\s*$", "", tip["name"] or "").strip()
        known = fmparse._known_name(name) or name
        tn = fmparse.norm(known)
        if len(tn) < 4:
            return "unreadable name"
        stats = stats_fit(known, {k: v for k, v in tip["stats"].items() if k != "REQLV"})
        if stats is None:
            return "stats that item can't have, so the popup was misread"
        now = time.time()
        with self.lock:
            best = self._chat_match(tn, now, 900)
            if best:
                return self._attach_chat(best[0], best[1], tip, stats)
            self.__dict__.setdefault("chat_pending", {})[tn] = (now, tip, stats)
            seen = self.__dict__.get("mentions", {}).get(tn)
        if seen:
            return f"{seen[0]}'s post for it has no price (offers or c/o), held 10 min in case a priced post shows"
        return "chat post for it not read yet, held 10 min in case it shows"

    def flush_chat_pending(self):
        """Attach held chat-link stats once the priced post they belong to is read."""
        hits = []; now = time.time()
        with self.lock:
            cp = self.__dict__.get("chat_pending") or {}
            for tn, (when, tip, stats) in list(cp.items()):
                if now - when > 600:
                    del cp[tn]; continue
                best = self._chat_match(tn, now, 900)
                if best:
                    del cp[tn]; hits.append(self._attach_chat(best[0], best[1], tip, stats))
        return hits

    def _plausible(self, item, price):
        ref = BOARD_TYP.get(item) or self.ref.get(item)
        return ref is None or ref * 0.6 <= price <= ref * 6.0     # well under the going rate needs more readings

    def published_docs(self):
        cutoff = (datetime.date.today() - datetime.timedelta(days=self.keep_days)).isoformat()
        tz = datetime.datetime.now().astimezone()
        docs = {}
        with self.lock:
            for kind in ("shop", "chat"):
                for key in [k for k in self.d[kind] if json.loads(k)[0] < cutoff]:
                    del self.d[kind][key]
            for key, o in self.d["shop"].items():
                day, seller, item, price, qty = json.loads(key)
                if not isinstance(price, int) or price < 1 or not isinstance(qty, int) or qty < 1:
                    continue                    # kept by an older version: a bad read the site turns away anyway
                if "nu" in o:
                    sold = o.get("sb", 0) + o.get("ns", 0)
                    opn = o["nu"] if o["reads"] >= (1 if o["known"] else 2) else 0
                    if not sold and not opn:
                        continue
                else:                                   # saved by an older version
                    need = 1 if (o["known"] and not o["so"]) else 2
                    if o["reads"] < need or (o["so"] and o["so_reads"] < 2):
                        continue
                    sold, opn = (o["n"], 0) if o["so"] else (0, o["n"])
                doc = docs.setdefault((day, "shop"), {"last": 0, "rows": []})
                doc["last"] = max(doc["last"], o["last"])
                row = {"s": seller, "i": relearn(item), "p": price, "q": qty}
                if o.get("r"): row["r"] = o["r"]
                if o.get("c"): row["c"] = o["c"]
                if o.get("v"): row["v"] = o["v"]; row["vt"] = o.get("vt", 0)
                if o.get("x"): row["x"] = dict(o["x"], _img=o["xi"]) if o.get("xi") else o["x"]; row["xt"] = o.get("xt", [])
                if o.get("xj"): row["xj"] = o["xj"]
                if o.get("xn"): row["xn"] = o["xn"]
                if o.get("w"): row["w"] = o["w"]
                row["t"] = int(o["last"])
                doc["rows"].extend([dict(row, so=True)] * sold + [row] * opn)
            # the same post read with one digit swapped (90K and 30K): keep the reading nearer the board's price
            twins = set()
            groups = {}
            for key in self.d["chat"]:
                day, player, side, item, price = json.loads(key)
                groups.setdefault((day, player, side, item), []).append((price, key))
            for (day, player, side, item), ps in groups.items():
                ref = BOARD_TYP.get(item) or self.ref.get(item)
                if not ref or len(ps) < 2: continue
                for pa, ka in ps:
                    for pb, kb in ps:
                        if pa < pb and digit_twins(pa, pb):
                            far = ka if abs(math.log(pa / ref)) > abs(math.log(pb / ref)) else kb
                            twins.add(far)
            for key, o in self.d["chat"].items():
                if key in twins: continue
                day, player, side, item, price = json.loads(key)
                need = 2 if self._plausible(item, price) else 4
                if o["reads"] < need:
                    continue
                doc = docs.setdefault((day, "chat"), {"last": 0, "rows": []})
                doc["last"] = max(doc["last"], o["last"])
                row = {"s": player, "i": item, "p": price, "q": 1, "t": int(o.get("last_read") or o["first"])}
                if side == "B": row["k"] = "b"
                if o.get("ns"): row["ns"] = 1               # the sender's name wasn't sure
                if o.get("x"): row["x"] = dict(o["x"], _img=o["xi"]) if o.get("xi") else o["x"]
                if o.get("xt"): row["xt"] = o["xt"]
                if o.get("xj"): row["xj"] = o["xj"]
                if o.get("w"): row["w"] = o["w"]
                doc["rows"].append(row)
        out = []
        with HV_LOCK: hvc = (HV["day"], dict(HV["c"]))
        try: json.dump({"day": hvc[0], "c": hvc[1]}, open(HV_FILE, "w", encoding="utf-8"))
        except Exception: pass
        for (day, kind), doc in sorted(docs.items()):
            at = datetime.datetime.fromtimestamp(doc["last"], tz.tzinfo).isoformat(timespec="seconds")
            d0 = {"at": at, "src": "watcher-" + kind, "rows": doc["rows"]}
            if kind == "shop" and hvc[1] and at[:10] == hvc[0]: d0["hv"] = hvc[1]
            out.append(d0)
        return out

# ------------------------------------------------------------------ publish

def publish_icons(cfg, store, state={"n": -1}):
    icons = dict(store.d.get("icons", {}))
    if len(icons) == state["n"]:
        return
    path = cfg["github_path"].replace(".json", "-icons.json")
    if publish(cfg, icons, path=path, what=f"{len(icons)} icons"):
        state["n"] = len(icons)

def publish(cfg, docs, path=None, what=None):
    """Upload, retrying when another uploader (a friend's watcher, a stream reader, the nightly report) committed
    to the same branch in the same moment: GitHub answers 409 then, and a fresh read of the file fixes it."""
    for attempt in range(4):
        r = _publish_once(cfg, docs, path, what, quiet=attempt < 3)
        if r != "retry":
            return r
        time.sleep(1 + attempt)
    return False

def _publish_once(cfg, docs, path=None, what=None, quiet=False):
    tok_path = os.path.join(HERE, cfg["token_file"])
    if not os.path.exists(tok_path):
        log("publish skipped: no", cfg["token_file"]); return False
    token = open(tok_path, encoding="utf-8").read().strip()
    body = json.dumps(docs, separators=(",", ":")).encode("utf-8")
    # Club FM's raw scans go to the private data repository; the public site repository only gets the finished,
    # encrypted data. Older configs still name the public one, so they are pointed at the private one here.
    repo = cfg["github_repo"]
    if repo.lower() in ("maplefm/maplefm.github.io", "maplefm/maplefm"): repo = "maplefm/clubfm-archive"
    api = f"https://api.github.com/repos/{repo}/contents/{path or cfg['github_path']}"
    hdr = {"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json", "User-Agent": "fm-watcher"}
    sha = None
    try:
        with urllib.request.urlopen(urllib.request.Request(api + "?ref=" + cfg["github_branch"], headers=hdr), timeout=30) as r:
            cur = json.load(r); sha = cur["sha"]
            if base64.b64decode(cur.get("content", "")) == body:
                return True
    except urllib.error.HTTPError as e:
        if e.code != 404:
            log("publish failed reading current file:", e.code, e.reason); return False
    payload = {"message": "Watcher update", "content": base64.b64encode(body).decode(), "branch": cfg["github_branch"]}
    who = {"name": "maplefm", "email": "maplefm@users.noreply.github.com"}
    payload["committer"] = who; payload["author"] = who
    if sha: payload["sha"] = sha
    try:
        req = urllib.request.Request(api, data=json.dumps(payload).encode(), headers=hdr, method="PUT")
        with urllib.request.urlopen(req, timeout=60) as r:
            r.read()
        log("published", what or (str(sum(len(d["rows"]) for d in docs)) + " rows")); return True
    except urllib.error.HTTPError as e:
        if e.code in (409, 422) and quiet:
            return "retry"
        log("publish failed:", e.code, e.reason, e.read()[:200]); return False
    except Exception as e:
        log("publish failed:", e); return False

def has_token(cfg):
    return os.path.exists(os.path.join(HERE, cfg["token_file"]))

def anon_id():
    p = os.path.join(HERE, "anon_id.txt")
    try:
        v = open(p, encoding="utf-8").read().strip()
        if re.fullmatch(r"[0-9a-f]{16}", v): return v
    except OSError:
        pass
    v = os.urandom(8).hex()
    open(p, "w", encoding="utf-8").write(v)
    return v

def anon_key():
    """A secret only this install knows. Every inbox post is signed with it, so nobody can post as this watcher
    without the file, and the inbox pins the first key it sees for an id."""
    p = os.path.join(HERE, "inbox_key.txt")
    try:
        v = open(p, encoding="utf-8").read().strip()
        if re.fullmatch(r"[0-9a-f]{64}", v): return v
    except OSError:
        pass
    v = os.urandom(32).hex()
    open(p, "w", encoding="utf-8").write(v)
    return v

def inbox_sig(key, sid, seq, k, n, z):
    import hmac
    return hmac.new(bytes.fromhex(key), ("%s|%s|%s|%s|%s" % (sid, seq, k, n, z)).encode(), "sha256").hexdigest()

def link_account(cfg):
    """config.json "link_code": "ABC123" (from the account page on maplefm.gg/earn) links this watcher to that
    account once, so its sales caught can be paid. Only the hashed id goes up, never the id or key."""
    code = str(cfg.get("link_code") or "").strip().upper()
    if not code or not ACCOUNTS: return
    import hashlib
    hid = hashlib.sha256(("fm-inbox:" + anon_id()).encode()).hexdigest()[:16]
    body = json.dumps({"code": code, "hid": hid}).encode()
    try:
        req = urllib.request.Request(ACCOUNTS + "/link", data=body, headers={"Content-Type": "application/json", "User-Agent": "fm-watcher/" + VERSION})
        with urllib.request.urlopen(req, timeout=30) as r:
            res = json.loads(r.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        try: res = json.loads(e.read().decode("utf-8", "replace"))
        except Exception: res = {"error": "HTTP %s" % e.code}
    except Exception as e:
        log("Couldn't reach Club FM to link this watcher (%s). It will try again next start." % e); return
    p = os.path.join(HERE, "config.json")
    try:
        saved = json.load(open(p, encoding="utf-8")); saved.pop("link_code", None)
        if res.get("ok"): saved["linked"] = res.get("name") or True
        json.dump(saved, open(p, "w", encoding="utf-8"), indent=2)
    except Exception:
        pass
    if res.get("ok"): cfg["linked"] = res.get("name") or True
    if res.get("ok"): log("This watcher is now linked to", res.get("name") or "your account", "on maplefm.gg. Sales you catch count toward pay.")
    else: log("Link code not accepted:", res.get("error") or "unknown error")

def plural(n, word):
    return "%s %s%s" % (format(n, ","), word, "" if n == 1 else "s")

def send_inbox(cfg, docs, state={"sent": {}, "full": 0}):
    """Send the listings to Club FM and wait for each answer (FM Watcher does this on its own thread). The steps are
    send_inbox_steps; the browser scanner walks the same steps without waiting, so its reading goes on meanwhile."""
    g = send_inbox_steps(cfg, docs, state)
    try:
        req = next(g)
        while True:
            try:
                with urllib.request.urlopen(req, timeout=60) as r: ans = r.read()
            except Exception as e:
                req = g.throw(e); continue
            req = g.send(ans)
    except StopIteration as done:
        return done.value

def send_inbox_steps(cfg, docs, state):
    """No token.txt: post new and changed listings of the last two days to the anonymous inbox form. Club FM keeps
    its own copy and merges each post in, so only what changed goes up. Every 6 hours everything is sent once more,
    so a lost post fixes itself. Big posts are split into parts the inbox puts back together."""
    import zlib, urllib.parse
    # the first send after starting covers the last week, so scans that never went up (an older version, no
    # internet, sharing off) still reach the site; after that only the last two days
    back = 7 if not state.get("started") else 1
    keep = (datetime.date.today() - datetime.timedelta(days=back)).isoformat()
    docs = [d for d in docs if d["at"][:10] >= keep and d["rows"]]
    if time.time() - state["full"] > 6 * 3600:
        state["sent"] = {}; state["full"] = time.time()
    sent, out, mark = state["sent"], [], {}
    refused = state.setdefault("refused", {})       # listings Club FM turned away: not sent again until a restart
    for d in docs:
        occ, rows = {}, []
        for r in d["rows"]:
            base = json.dumps([r.get("s"), r.get("i"), r.get("p"), r.get("q", 1), r.get("k", "")])
            o = occ.get(base, 0); occ[base] = o + 1
            key = d["at"][:10] + "|" + d["src"] + "|" + base + "|" + str(o)
            body = dict(r); t = body.pop("t", 0)
            sig = json.dumps(body, sort_keys=True)
            old = sent.get(key)
            # a listing seen again only goes up again when something about it changed, or every 15 minutes, so the site
            # can tell a listing still up from one that left
            if old and old[0] == sig and t - old[1] < 900:
                continue
            if refused.get(key) == sig:
                continue
            r2 = dict(r); r2["_o"] = o; rows.append(r2); mark[key] = (sig, t)
        if rows:
            o2 = {"at": d["at"], "src": d["src"], "rows": rows}
            if d.get("hv"): o2["hv"] = d["hv"]          # the day's hover counts ride with the shop post
            out.append(o2)
    if not out:
        state["started"] = True
        return True
    # posts of at most 1500 listings each, so none is too big for the form
    batches, cur, n = [], [], 0
    for d in out:
        for i in range(0, len(d["rows"]), 1500):
            chunk = d["rows"][i:i + 1500]
            if n + len(chunk) > 1500 and cur:
                batches.append(cur); cur, n = [], 0
            part = {"at": d["at"], "src": d["src"], "rows": chunk}
            if i == 0 and d.get("hv"): part["hv"] = d["hv"]
            cur.append(part); n += len(chunk)
    if cur:
        batches.append(cur)
    total, worlds = 0, {}
    def keys_of(batch):
        for d in batch:
            for r in d["rows"]:
                base = json.dumps([r.get("s"), r.get("i"), r.get("p"), r.get("q", 1), r.get("k", "")])
                yield d["at"][:10] + "|" + d["src"] + "|" + base + "|" + str(r["_o"])
    def confirmed():
        # prices that did arrive are said even when a later upload fails
        for wn, k in sorted(worlds.items()): log(f"{wn} · Club FM confirmed receipt of {plural(k, 'price')}.")
    turned = []                         # batches refused this time: the sending as a whole isn't confirmed
    def refuse(batch, line):
        for key in keys_of(batch):
            if key in mark: refused[key] = mark[key][0]
        turned.append(1); log(line)
    for bi, batch in enumerate(batches):
        raw = json.dumps(batch, separators=(",", ":"), sort_keys=True).encode("utf-8")
        z = base64.b64encode(zlib.compress(raw, 9)).decode()
        size = 24000                     # the inbox turns away posts over about 60,000 characters
        parts = [z[i:i + size] for i in range(0, len(z), size)] or [""]
        if len(parts) > 8:
            refuse(batch, "Too big to send · " + plural(sum(len(d["rows"]) for d in batch), "price") + " kept on this PC, not sent again until FM Watcher restarts.")
            continue
        seq = int(time.time() * 1000) + bi
        sid, key = anon_id(), anon_key()
        for k, part in enumerate(parts):
            msg = json.dumps({"v": 3, "id": sid, "nm": str(cfg.get("name") or "")[:16], "ign": str(cfg.get("ign") or "")[:13], "ver": VERSION,
                              "fp": [fmparse.STATS["fast"], fmparse.STATS["shops"]],
                              "seq": seq, "k": k, "n": len(parts), "z": part,
                              "sig": inbox_sig(key, sid, seq, k, len(parts), part), "reg": key}, separators=(",", ":"))
            body = urllib.parse.urlencode({INBOX_FIELD: msg}).encode()
            # Club FM answers {"ok": true} only once it has stored the upload, so only that answer counts as received.
            # Anything else (no internet, a refusal, a page from something in between) keeps the prices on this PC
            # and they are sent again in a few minutes.
            why = code = ""
            try:
                req = urllib.request.Request(INBOX_FORM, data=body, headers={"User-Agent": "fm-watcher/" + VERSION})
                ans = yield req                 # the answer's bytes; a failure is raised here, as urlopen would
                try: got = json.loads(ans.decode("utf-8", "replace") or "null")
                except Exception: got = None
                if not (isinstance(got, dict) and got.get("ok") is True): why, code = "unconfirmed", "answer without Club FM's ok: " + repr(ans[:60])
            except urllib.error.HTTPError as e:
                why, code = {429: "slow", 413: "refused", 400: "refused", 599: "offline"}.get(e.code, "unconfirmed"), "HTTP %s" % e.code
            except urllib.error.URLError as e:          # couldn't get the upload out: no internet, no address, refused
                why, code = "offline", type(e).__name__ + " " + str(getattr(e, "reason", ""))[:60]
            except Exception as e:                      # it went out, but the answer was lost or cut off
                why, code = "unconfirmed", type(e).__name__
            if why == "refused":
                # sending the same prices again would be refused again: keep them, say so, go on with the rest
                detail("send failed:", code)
                refuse(batch, "Club FM refused " + plural(sum(len(d["rows"]) for d in batch), "price") + " · Kept on this PC, not sent again until FM Watcher restarts. Updating FM Watcher may fix this.")
                break
            if why:
                confirmed()
                left = plural(sum(len(d["rows"]) for b in batches[bi:] for d in b), "price")
                log({"offline": "Can't reach Club FM · " + left + " saved on this PC. Will retry automatically.",
                     "unconfirmed": "Receipt unconfirmed · " + left + " saved on this PC. Will retry automatically.",
                     "slow": "Club FM asked us to slow down · " + left + " queued for retry."}[why])
                detail("send failed:", code); return False
        if why == "refused":
            continue
        for d in batch:
            for r in d["rows"]:
                base = json.dumps([r.get("s"), r.get("i"), r.get("p"), r.get("q", 1), r.get("k", "")])
                key = d["at"][:10] + "|" + d["src"] + "|" + base + "|" + str(r["_o"])
                if key in mark: sent[key] = mark[key]
            total += len(d["rows"])
            for r in d["rows"]: worlds[r.get("w") or WORLD[0]] = worlds.get(r.get("w") or WORLD[0], 0) + 1
    confirmed()
    state["started"] = True
    return not turned

def needs_stats(item):
    """An equip with upgrade slots has stats to read off its popup; ores, potions, scrolls and NX cosmetics don't."""
    f = _FIT_LOW.get(re.sub(r"\s*\(.*$", "", str(item)).strip().lower())
    return bool(f and not f[2] and len(f) > 3 and (f[3] or {}).get("SLOTS"))


def countable(key, o):
    """A listing counts toward the counters (and what helpers are paid on) only when it's fully read: a real item,
    and for an equip, its stats read off the popup. A listing that is still missing its stats counts once they're read."""
    try: item = json.loads(key)[2]
    except Exception: return False
    if not o.get("known", True) or "cut off" in str(item): return False
    return bool(o.get("x")) or not needs_stats(item)


def scan_stats(store, now=None):
    """New listings, shops and sales caught, for the last hour and for today, plus the pace per active hour.
    Active time is minutes in which a shop was actually read, so AFK and travel don't count against you."""
    now = now or time.time(); today = datetime.date.fromtimestamp(now).isoformat()
    with store.lock:
        shop = list(store.d.get("shop", {}).items()); mins = dict(store.d.get("mins", {}))
    def window(t0):
        # a listing counts in the window it became fully read: when first seen, or for an equip when its stats were read
        rows = [(k, o) for k, o in shop if countable(k, o) and max(o.get("first", 0), (o.get("xat") or 0) if needs_stats(json.loads(k)[2]) else 0) >= t0]
        sellers = {json.loads(k)[1] for k, o in rows}
        sales = sum(o.get("ns", 0) + o.get("sb", 0) for k, o in rows)
        active = sum(1 for m in mins if int(m) * 60 >= t0)
        # equip stats read: listings whose stats were first captured in this window (what earns hover credit)
        stats = sum(1 for k, o in shop if o.get("x") and (o.get("xat") or o.get("first", 0)) >= t0)
        return {"listings": len(rows), "shops": len(sellers), "sales": sales, "active": active, "stats": stats,
                "pace": round(len(rows) / (active / 60)) if active >= 5 else None}
    midnight = time.mktime(datetime.date.fromtimestamp(now).timetuple())
    return {"hour": window(now - 3600), "today": window(midnight), "at": now}
HISTORY_FILE = os.path.join(HERE, "scan_history.csv")
def day_history(store):
    """Every day this watcher has data for, by this PC's own date: items scanned (each listing once a day), items
    with stats read, total scans (an item with stats counts twice), shops and sales caught. Saved to
    scan_history.csv so a day is never lost at midnight or when old data is cleared; days already in the file and
    no longer in the data stay as they were."""
    import csv
    with store.lock:
        shop = list(store.d.get("shop", {}).items())
    days = {}
    for k, o in shop:
        try: day, seller = json.loads(k)[0], json.loads(k)[1]
        except Exception: continue
        d = days.setdefault(day, {"items": 0, "stats": 0, "shops": set(), "sales": 0})
        d["shops"].add(seller); d["sales"] += o.get("ns", 0) + o.get("sb", 0)
        if not countable(k, o): continue                # an equip whose stats weren't read isn't counted
        d["items"] += 1
        if o.get("x"): d["stats"] += 1
    rows = {}
    try:
        with open(HISTORY_FILE, newline="", encoding="utf-8-sig") as f:
            for r in csv.DictReader(f): rows[r["Date"]] = r
    except (OSError, KeyError):
        pass
    for day, d in days.items():
        old = rows.get(day) or {}
        # data for a day only grows while it's kept; never let a partly cleared day shrink what was saved
        # (rows saved before Oct 31 counted equips with no stats read; those are recounted, never kept)
        if old and day < "2026-10-31" : continue        # days before the rule changed stay as they were saved
        if old.get("Counted") == "fully read" and int(old.get("Items scanned") or 0) > d["items"]: continue
        rows[day] = {"Date": day, "Items scanned": d["items"], "With stats read": d["stats"], "Total scans": d["items"] + d["stats"],
                     "Shops": len(d["shops"]), "Sales caught": d["sales"], "Counted": "fully read"}
    try:
        with open(HISTORY_FILE, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.DictWriter(f, fieldnames=["Date", "Items scanned", "With stats read", "Total scans", "Shops", "Sales caught", "Counted"])
            w.writeheader()
            for day in sorted(rows): w.writerow({k: rows[day].get(k, "") for k in w.fieldnames})
    except OSError:
        pass
    return [rows[d] for d in sorted(rows)]
def stats_text(st):
    def line(w):
        return (f"{w['listings']:,} new listings · {w['shops']:,} shops · {w['sales']:,} sales caught · "
                f"{w.get('stats', 0):,} equip stats read · "
                f"{w['active']} active min" + (f" · {w['pace']:,} listings per active hour" if w["pace"] else ""))
    return "last hour: " + line(st["hour"]) + "\n         today:     " + line(st["today"])
def show_stats(cfg):
    store = Store(os.path.join(HERE, "watcher_data_v2.json"), cfg["keep_days"])
    st = scan_stats(store)
    print("FM Watcher scan stats, " + datetime.datetime.now().strftime("%b %d %I:%M %p"))
    print("  Last hour: " + stats_text(st).split("\n")[0][len("last hour: "):])
    print("  Today:     " + stats_text(st).split("\n")[1].strip()[len("today:"):].strip())
    hist = day_history(store)
    if hist:
        print("")
        print("  Day by day (this PC's date). Total scans = items scanned + items with stats read.")
        print("  Date        Items scanned  With stats  Total scans  Shops  Sales")
        for r in hist[-21:]:
            print(f"  {r['Date']}  {int(r['Items scanned']):>13,}  {int(r['With stats read']):>10,}  {int(r['Total scans']):>11,}  {int(r['Shops'] or 0):>5,}  {int(r['Sales caught'] or 0):>5,}")
        print("  Every day is also saved in scan_history.csv in this folder.")
    print("")
    print("  Active minutes count only time spent reading shops. The site's Scanner Ranks show your all-time totals.")
    print("  Equip stats read: listings whose stats you captured by hovering. Being first to capture a listing's stats earns hover credit.")

def export_csv(cfg):
    """Write everything this watcher has seen to my_scans.csv, one row per listing, for Excel or Google Sheets."""
    import csv
    store = Store(os.path.join(HERE, "watcher_data_v2.json"), cfg["keep_days"])
    docs = store.published_docs()
    out = os.path.join(HERE, "my_scans.csv")
    n = 0
    with open(out, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["Date", "Time", "Source", "Channel", "Room", "Seller", "Item", "Price", "Bundle", "Each", "Status", "Stats"])
        for d in sorted(docs, key=lambda d: d["at"]):
            kind = "trade chat" if d["src"] == "watcher-chat" else "shop"
            for r in sorted(d["rows"], key=lambda r: r.get("t", 0)):
                t = datetime.datetime.fromtimestamp(r.get("t", 0)) if r.get("t") else None
                q = r.get("q", 1) or 1
                status = "buying" if r.get("k") == "b" else "sold" if r.get("so") else "for sale"
                stats = " ".join(k + " " + str(v) for k, v in (r.get("x") or {}).items() if not k.startswith("_"))
                w.writerow([t.strftime("%Y-%m-%d") if t else "", t.strftime("%H:%M") if t else "", kind, r.get("c", ""),
                            r.get("r", ""), r.get("s", ""), r.get("i", ""), r.get("p", ""), q, round(r.get("p", 0) / q), status, stats])
                n += 1
    log("wrote", n, "listings to", out)
    log("Open it in Excel or Google Sheets. Close it before running this again.")

def ver_tuple(v):
    return tuple(int(x) for x in re.findall(r"\d+", str(v)))

RESTART_FOR_UPDATE = 75          # exit code that tells the launcher: patch me and start me again

def check_update(state={"told": None}):
    """Every 15 minutes, look at the version the site offers. Only reads a small file; never downloads code by itself.
    When a newer one is out and the launcher is running us, the main loop saves and hands back to the launcher, which
    patches the folder and starts the watcher again. Nobody has to touch anything."""
    try:
        req = urllib.request.Request(SITE + "/download/version.json?t=" + str(int(time.time())), headers={"User-Agent": "fm-watcher"})
        with urllib.request.urlopen(req, timeout=20) as r:
            v = json.load(r)
    except Exception:
        return
    new = str(v.get("version", ""))
    if ver_tuple(new) > ver_tuple(VERSION) and new != state["told"]:
        state["told"] = new
        log("=" * 64)
        log("For our fellow intel gatherers: update " + new + " is ready.")
        if v.get("notes"): log("Patch notes: " + v["notes"])
        if os.environ.get("FM_LAUNCHER") == "1":
            log("Updating in a moment. Your settings and saved prices are kept.")
            check_update.restart = True
        elif os.path.exists(os.path.join(HERE, "launcher.py")):
            log("To update, close this window and open start.bat again. Your settings are kept.")
        else:
            log("To update, download Club FM Watcher again from " + SITE + "/contribute.html")
            log("and copy your config.json into the new folder. After that it updates on its own.")
        log("=" * 64)

def fetch_chatglyphs(state={"etag": None}):
    """The chat font's letter shapes Club FM has learned so far (data, not code): names in trade chat are read
    letter by letter once their letters are in it. Checked with the update check; kept only if it looks right."""
    try:
        req = urllib.request.Request(SITE + "/data/chatglyphs.json?t=" + str(int(time.time() // 900)), headers={"User-Agent": "fm-watcher"})
        with urllib.request.urlopen(req, timeout=20) as r:
            t = json.load(r)
        if not isinstance(t, dict) or len(t) > 20000: return
        ok = {k: v for k, v in t.items() if isinstance(k, str) and isinstance(v, str) and re.fullmatch(r"-?\d+:\d+:[01]+", k) and re.fullmatch(r"[A-Za-z0-9]|Il", v)}
        if not ok or ok == fmparse._chatglyphs(): return
        json.dump(ok, open(os.path.join(HERE, "chatglyphs.json"), "w", encoding="utf-8"))
        fmparse._CG = ok
        log(f"chat names: {len(ok)} letter shapes known")
    except Exception:
        pass

check_update.last = 0
check_update.restart = False

# ------------------------------------------------------------------ main loop

JOBWORDS = {"beginner", "warrior", "fighter", "page", "spearman", "magician", "wizard", "cleric", "bowman", "hunter", "crossbowman", "thief", "assassin", "bandit", "pirate",
            "crusader", "knight", "dragon", "mage", "priest", "ranger", "sniper", "hermit", "chief", "lv", "hp", "mp", "exp"}

def hud_name(sct, game, cfg, state={"votes": {}, "last": 0.0, "set": None, "dumped": False}):
    """Your character's name, read off the status bar at the bottom of the game (the small text under the
    LV box, below the job). Once the same name is read five times it becomes the scanner name, so nobody
    has to type it, and it rides along with the sales you catch. Only looks at the screen."""
    t = time.time()
    # a name in config.json is the name shown; nothing to read, unless this watcher is linked for Earn: then the
    # character is still read, and sent only as "ign" so Earn can see it. It never replaces the typed name.
    if cfg.get("name") and not cfg.get("linked"): return cfg["name"]
    if t - state["last"] < 45 or state["set"]: return state["set"]
    state["last"] = t
    try:
        w, h = game[2], game[3]
        box = [0, max(0, h - int(h * 0.075)), w // 2, h]
        strip = grab(sct, game, box)
        if not state["dumped"]:
            state["dumped"] = True
            try: os.makedirs(os.path.join(HERE, "review"), exist_ok=True); strip.save(os.path.join(HERE, "review", "hud.png"))
            except Exception: pass
        import ocrlib
        lines = ocrlib.ocr_lines(strip, scale=4, psm=11)
        words = []
        for l in lines:
            for wd in re.findall(r"[A-Za-z][A-Za-z0-9]{3,12}", l["text"]):   # Maple names are 4 to 13 characters
                if wd.lower() in JOBWORDS: continue
                if l["x"] > strip.width * 0.6: continue
                words.append((l["y"], wd))
        if not words: return None
        # the name sits lowest in the LV block, under the job line
        words.sort()
        cand = words[-1][1]
        v = state["votes"]; v[cand] = v.get(cand, 0) + 1
        # five reads of the same spelling, and it has to be the clear winner, not one of several guesses
        if v[cand] >= 5 and v[cand] >= 0.7 * sum(v.values()):
            state["set"] = cand
            if cfg.get("name") and cfg["name"] != cand: log("Your character is", cand + ", for Earn. Your scans still show as", cfg["name"] + ".")
            else: log("Your character is", cand + ". Sales you catch count under that name.")
            try:
                p = os.path.join(HERE, "config.json"); saved = json.load(open(p, encoding="utf-8"))
                if not saved.get("name"):
                    saved["name"] = cand; json.dump(saved, open(p, "w", encoding="utf-8"), indent=2)
            except Exception: pass
            if not cfg.get("name"): cfg["name"] = cand
            cfg["ign"] = cand
        return state["set"]
    except Exception as e:
        log("name read skipped:", e); return None

def current_channel(cfg):
    """The channel is not shown on screen, so the player types it in channel.txt.
    A number that has not been touched for a while is ignored so a stale one is not stamped on rows."""
    p = os.path.join(HERE, "channel.txt")
    try:
        if time.time() - os.path.getmtime(p) > cfg.get("channel_hours", 6) * 3600:
            return None
        m = re.search(r"\d{1,2}", open(p, encoding="utf-8", errors="ignore").read())
        n = int(m.group(0)) if m else 0
        return n if 1 <= n <= 40 else None
    except OSError:
        return None

def set_channel(n):
    try:
        open(os.path.join(HERE, "channel.txt"), "w", encoding="utf-8").write(str(n))
    except OSError:
        pass

class ChannelWatch:
    """Notices the game's Change Channel window. The highlighted button when it opens is the channel
    you are on. If the screen goes dark right after it closes, you changed channel, to the button that
    was highlighted last; if not, you cancelled. Either way channel.txt is kept up to date for you."""
    def __init__(self):
        self.open = False; self.first = None; self.last = None; self.closed = 0.0; self.saved = None; self.since = 0.0; self.pic = None

    def box(self, game):
        # the middle of the game, wide enough for the window at any size the game is drawn at (4K, ultrawide, stretched)
        w, h = game[2], game[3]; half = max(520, int(w * 0.3))
        return [max(0, w // 2 - half), int(h * 0.06), min(w, w // 2 + half), int(h * 0.97)]

    def read(self, img):
        # small games are read at double size, so the buttons are never too few pixels to measure
        if img.width < 900: img = img.resize((img.width * 2, img.height * 2), Image.NEAREST)
        return fmparse.read_channel_dialog(img)

    def step(self, sct, game, t):
        try:
            sel = self.read(grab(sct, game, self.box(game)))
        except Exception:
            sel = None
        if sel:
            if not self.open:
                self.open = True; self.first = sel; self.since = t
                self.save(sel, "on")
                try: self.pic = (grab(sct, game, [0, 0, game[2], game[3]]), {"ch": sel, "game": [game[2], game[3]], "box": self.box(game)})
                except Exception: self.pic = None
            self.last = sel
            # nobody keeps the window open for long; if it "stays open", it's something else on screen,
            # so keep reading shops and chat instead of waiting on it
            return t - self.since < 15
        if self.open:
            self.open = False; self.closed = t
            # the highlight moved to another channel before the window went away: clicking a channel button
            # is what closes the window, so that is a change (cancelling leaves the highlight where it was)
            if self.last and self.first and self.last != self.first:
                self.save(self.last, "changed to"); self.closed = 0
        if self.closed and t - self.closed < 8 and self.last and self.last != self.first:
            w, h = game[2], game[3]
            mid = grab(sct, game, [w // 4, h // 4, w * 3 // 4, h * 3 // 4]).convert("L").resize((32, 18))
            if sum(mid.getdata()) / (32 * 18) < 30:          # the loading screen between channels
                self.save(self.last, "changed to"); self.closed = 0
        elif self.closed and t - self.closed >= 8:
            self.closed = 0
        return False

    def save(self, n, how):
        if n != self.saved or how == "changed to":
            set_channel(n); self.saved = n
            log(f"channel {how} {n} (saved to channel.txt)")

def review_save(cfg, kind, img, reading):
    if not cfg["save_review"] or COVER[0]:     # never a picture with another window over the game
        return
    d = os.path.join(HERE, "review"); os.makedirs(d, exist_ok=True)
    files = sorted(os.listdir(d))
    for f in files[:max(0, len(files) - cfg["review_limit"])]:
        try: os.remove(os.path.join(d, f))
        except OSError: pass
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")[:-3]
    nat = img.info.get("native") if kind == "shop" else None
    img.save(os.path.join(d, f"{stamp}-{kind}.png"))
    if nat: size_save(stamp, nat, reading)
    # pictures riding along with a reading (the hovered popup) are saved as the .png, not in the .json
    with open(os.path.join(d, f"{stamp}-{kind}.json"), "w", encoding="utf-8") as fh:
        json.dump(reading, fh, indent=1, default=lambda o: None)

def size_save(stamp, nat, reading, keep=600):
    """A shop exactly as the game drew it at a window size other than 1920 x 1080 (sizes/), with what was read off it.
    These teach the reader the letter shapes at that size. Kept on this PC only, never uploaded."""
    try:
        im, box, k, win = nat
        d = os.path.join(HERE, "sizes"); os.makedirs(d, exist_ok=True)
        files = sorted(os.listdir(d))
        for f in files[:max(0, len(files) - keep * 2)]:
            try: os.remove(os.path.join(d, f))
            except OSError: pass
        im.save(os.path.join(d, f"{stamp}-shop.png"))
        with open(os.path.join(d, f"{stamp}-shop.json"), "w", encoding="utf-8") as fh:
            json.dump({"box": box, "k": k, "window": win, "read": reading}, fh, indent=1, default=lambda o: None)
    except Exception:
        pass

def frame_save(cfg, kind, img, info, keep=80):
    """Whole game pictures for testing the readers at every window size (frames/, kept apart from review/ so the
    busy shop pictures don't push them out). Only with save_review on; never uploaded."""
    if not cfg.get("save_review") or COVER[0]: return     # never a picture with another window over the game
    d = os.path.join(HERE, "frames"); os.makedirs(d, exist_ok=True)
    files = sorted(os.listdir(d))
    for f in files[:max(0, len(files) - keep * 2)]:
        try: os.remove(os.path.join(d, f))
        except OSError: pass
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")[:-3]
    try:
        img.save(os.path.join(d, f"{stamp}-{kind}.png"))
        with open(os.path.join(d, f"{stamp}-{kind}.json"), "w", encoding="utf-8") as fh: json.dump(info, fh, indent=1, default=lambda o: None)
    except OSError: pass

def worker(cfg, jobs, store):
    while True:
        kind, img, extra = jobs.get()
        try:
            handle_job(cfg, kind, img, extra, store, jobs.qsize())
        except Exception:
            tb = traceback.extract_tb(sys.exc_info()[2])
            at = f" (at {os.path.basename(tb[-1].filename)} line {tb[-1].lineno})" if tb else ""
            log("reader error:", traceback.format_exc().splitlines()[-1] + at)
        finally:
            jobs.task_done()

NOSHOP = {"said": 0.0}       # when the player was last told no shop was detected (reset when a shop is read)
MAYBE = {"said": 0.0, "names": set()}   # the same for a shop that seems open but can't be read, and the items named since
COVERED_LINE = "Game covered · Something is covering the game, so scanning is paused. Move it out of the way to carry on."

def covered_note(L, t, n):
    """The player's line once most of the game has stayed behind another window for 3 seconds: at most once in
    10 minutes, and again only after the game has been clear in between (a quick flick past it says nothing)."""
    if n < 5:
        L.covered_since = None; L.covered_told = False; return False
    if L.covered_since is None: L.covered_since = t
    if t - L.covered_since >= 3 and not L.covered_told and t - L.covered_said > 600:
        L.covered_said = t; L.covered_told = True; log(COVERED_LINE); return True
    return False

def shop_unread_note():
    """The player's line for a shop that seems open but can't be read, at most once in 10 minutes."""
    now = time.time()
    if now - MAYBE["said"] > 600:
        MAYBE["said"] = now; MAYBE["names"] = set()
        log("Shop not recognised · A shop window seems to be open, but FM Watcher can't read it. Nothing sent, and nothing added to your sell list.")

def seller_exact(img, res):
    """True when the seller's name was read by the exact letter reader (straight, or from the game's own pixels at a
    bigger window), the way read_shop_checked takes it: exact letters, I and l from the text reader."""
    if res.get("fast"): return True
    try:
        S = fmparse.SHOP
        for im in (img, fmparse.exact_view(img)):
            if im is None: continue
            gs = fmparse.glyphs.read_seller(im.crop(S["seller"]))
            if gs and len(gs) >= 2 and fmparse._fold(gs) == fmparse._fold(res.get("seller") or "") and len(gs) == len(res.get("seller") or ""):
                return True
        # the stricter brightness cut too, only when every exact read that reads at all agrees
        gs = fmparse.seller_exact_read(img, fmparse.exact_view(img)) if hasattr(fmparse, "seller_exact_read") else None
        if gs and fmparse._fold(gs) == fmparse._fold(res.get("seller") or "") and len(gs) == len(res.get("seller") or ""):
            return True
    except Exception:
        pass
    return False

def handle_job(cfg, kind, img, extra, store, backlog=0):
    """One reading job from the loop (a shop, a popup, trade chat, the Entrance boards, a sell-list hover). FM Watcher
    runs these on reader threads; the browser scanner calls this directly. Same code, same results."""
    worker.room_hash = getattr(worker, "room_hash", None); worker.room_text = getattr(worker, "room_text", "")
    if kind == "shop":
        # a hover over a shop that hasn't changed since the last read: reuse that read and go straight to the
        # popup, so the "read" chime comes as soon as the stats are in (the shop list itself takes a while)
        sh = (extra or {}).get("h") or quick_hash(img, (40, 66))
        last = getattr(worker, "last_shop", None)
        # the popup covers part of the list, so a hover over the same seller's shop read in the last minute
        # reuses that read too (the name plate above the list isn't covered)
        ph = (extra or {}).get("ph")
        # only when the rows that can still be read are the same ones: a scrolled list is the same seller's shop
        # showing other items, and reusing the old read there lost every row below and mismatched the popup
        if extra and extra.get("tip") is not None and last and (last[0] == sh and time.time() - last[1] < 120 or (ph and len(last) > 3 and last[3] == ph and time.time() - last[1] < 60 and fmparse.same_rows(img, last[2].get("rows")))):
            import copy; res = copy.deepcopy(last[2])
        else:
            res = fmparse.read_shop_checked(img)
            # a game window stretched by Windows display scaling blurs the seller's name past the exact letter reader,
            # and the text readers then agree on wrong spellings (an R read as k, a capital C as a small one): such a
            # shop isn't sent, and the player is told, as for any shop that can't be read
            if res and res.get("rows"): import copy; worker.last_shop = (sh, time.time(), copy.deepcopy(res), ph)
        if res and scaled() and not seller_exact(img, res):
            detail("shop seller not exact at window size", VIEW["s"], res.get("seller")); shop_unread_note(); res = None; worker.last_shop = None
        if res:
            extra = extra or {}
            # the minimap title barely changes between frames: read it once per look, not once per shop frame
            try:
                if extra.get("room") is None: res["room"] = ""
                else:
                    rh = quick_hash(extra["room"], (40, 8))
                    if rh == worker.room_hash: res["room"] = worker.room_text
                    else: res["room"] = fmparse.read_room(extra["room"]); worker.room_hash, worker.room_text = rh, res["room"]
            except Exception: res["room"] = ""
            res["room"] = shop_room(res["room"])
            # minimap minimized: the room is in the one-line title bar at the top left instead
            if not (re.match(r"^FM\d", res["room"]) or res["room"] in fmparse._maps()) and extra.get("bar") is not None:
                try:
                    bh = quick_hash(extra["bar"], (60, 5))
                    if bh != getattr(worker, "bar_hash", None): worker.bar_hash, worker.bar_text = bh, fmparse.read_room_bar(extra["bar"])
                    if re.match(r"^FM\d", worker.bar_text or "") or (worker.bar_text or "") in fmparse._maps(): res["room"] = worker.bar_text
                except Exception: pass
            res["tip"] = None; res["hovering"] = extra.get("tip") is not None
            if extra.get("tip") is not None:
                try:
                    # the hovered row's item, so the popup reader knows what stats this item can have
                    try:
                        yy = int(round(fmparse.SHOP["row0"] + fmparse.SHOP["pitch"] * extra["row"]))
                        hint = next((r["i"] for r in res["rows"] if r.get("y") == yy and r.get("known")), None)
                    except Exception: hint = None
                    tip = fmparse.read_tooltip(extra["tip"], item=hint)
                    # a popup that runs off the bottom of the game window has its lower stat lines off screen: a read
                    # of the top half looks like a whole one with stats missing (Blue Sauna Robe cut at 70% read as
                    # STR, DEX, INT, LUK, HP 10 with no MP, W.DEF or slots), so it's dropped, never sent
                    cut = popup_cut(extra["tip"])
                    # the same when the popup's bottom is hidden inside the window, under the chat box or the status
                    # bar: an equip read without the upgrades line its popup always ends with was only partly seen
                    # (Nov 6: Dankke on the last two rows of a shop, its popup running under the chat box)
                    if tip and not fmparse.popup_whole(tip.get("name"), tip.get("stats")): cut = True
                    if cut: tip = None
                    # at a stretched or scaled window only an exact read of a popup is kept: text reads of its numbers
                    # went wrong there on real pictures (Magic Def. +21 sent as 24, MaxHP +4 as 45); the price is sent
                    if tip and scaled() and not tip["stats"].get("_ex"):
                        detail("popup not read exactly at window size", VIEW["s"], tip.get("name")); tip = None
                    # a popup with nothing to read (a cash item, a potion, a throwing star) isn't a miss: counting
                    # those as unread made half of all hovers look like reader failures (Nov 6: 106 of 235 misses)
                    if extra.get("hid"): hv("read" if tip else "cut" if cut else "nostats" if fmparse.stat_item(hint) is False else "unread")
                    if cut: cut_note()
                    if tip:
                        tip["row"] = extra["row"]; res["tip"] = tip; res["tipimg"] = extra["tip"]
                        review_save(cfg, "tip", extra["tip"], tip)
                        # read, but not every line exactly: the picture helps the exact reader learn the rest
                        if not tip["stats"].get("_ex") and extra.get("hid"):
                            rws = res.get("rows") or []; rn = rws[extra["row"]]["i"] if isinstance(extra.get("row"), int) and 0 <= extra["row"] < len(rws) else ""
                            send_miss(cfg, extra["tip"], "tip", f"not exact | row {extra.get('row')} | {rn}")
                    # only a popup with stats on it that the reader missed is worth a picture (20 a day)
                    if not tip and extra.get("hid") and not cut and fmparse.stat_item(hint) is not False:
                        rws = res.get("rows") or []; rn = rws[extra["row"]]["i"] if isinstance(extra.get("row"), int) and 0 <= extra["row"] < len(rws) else ""
                        send_miss(cfg, extra["tip"], "tip", f"row {extra.get('row')} | {rn}")
                    if not tip and extra.get("hover"):
                        review_save(cfg, "tipmiss", extra["tip"], {"row": extra["row"]}); chime(False)
                        log(f"hover: couldn't read a tooltip on row {extra['row'] + 1} yet")
                except Exception as e:
                    log("tooltip error:", e)
            # the channel when the shop was on screen, not when it got read: reading can run behind
            res["ch"] = extra["ch"] if "ch" in extra else current_channel(cfg)
            review_save(cfg, kind, img, res)
            # a shop whose room couldn't be read: the minimap title (and the title bar) as pictures
            if extra.get("room") is not None and not (re.match(r"^FM\d", res["room"] or "") or (res["room"] or "") in fmparse._maps()) and res.get("rows"):
                send_miss(cfg, extra["room"], "room", f"read '{res['room']}'")
                if extra.get("bar") is not None: send_miss(cfg, extra["bar"], "bar", f"read '{getattr(worker, 'bar_text', '')}'")
            if extra.get("room") is not None and res["room"] != getattr(worker, "last_room", None):
                worker.last_room = res["room"]; review_save(cfg, "room", extra["room"], {"room": res["room"]})
                if extra.get("bar") is not None: review_save(cfg, "roombar", extra["bar"], {"room": res["room"]})
            if res["rows"] and extra.get("tip") is not None:
                try: learn_new(res, extra["tip"])
                except Exception as e: log("new item error:", e)
            if res["rows"]:
                # arrows that read as "1 for": one shop row as a picture (icon, name and price only, no seller), a few a
                # day, to tell a single arrow from a bundle the game shows another way
                try:
                    for r in res["rows"]:
                        if re.search(r"Arrows for", r.get("i") or "") and r.get("q") == 1 and isinstance(r.get("y"), int):
                            S = fmparse.SHOP; send_miss(cfg, img.crop((S["x0"] - 34, r["y"], S["x1"], r["y"] + 38)), "row", f"{r['i']} | {r['q']} for {r['p']}"); break
                except Exception: pass
                store.add_shop(res)
                if res["tip"]:
                    store.last_ok = False
                    hit = store.add_tooltip(res)
                    if hit and hit != "pending" and store.last_ok and extra.get("since"): tip_ready.done = extra["since"]
                    if extra.get("hid"):
                        hv("matched" if hit else "nomatch")
                        if hit and extra["hid"] not in HV_GOT: HV_GOT.add(extra["hid"]); hv("got")
                    if hit == "pending": log(f"hover: read {res['tip']['name']}, stats saved until its row reads clearly")
                    elif hit:
                        log(f"read  {hit[0]} {hit[1]}: " + " ".join(f"{k} {v}" for k, v in res['tip']['stats'].items() if not k.endswith("_b")))
                        chime(True)
                        # a read without the upgrades line isn't done: the hover list may ask for this one again
                        if "SLOTS" in res["tip"].get("stats", {}) or not any(k in res["tip"].get("stats", {}) for k in ("ATT", "MATT", "WDEF", "MDEF", "STR", "DEX", "INT", "LUK")):
                            NUDGED[(res.get("seller") or "", res["tip"].get("name") or "")] = time.time() + 86400
                            READ_HERE[(res.get("room") or "", res.get("ch"), hit[0])] = time.time()
                    else: log(f"hover: read {res['tip']['name']} but couldn't match it to a row in this shop")
                for hit in store.flush_pending(res):
                    log(f"stats {hit[0]} {hit[1]} (from an earlier hover)")
                try: hover_nudge(res)
                except Exception as e: log("hover list error:", e)
                try: store.add_icons(img, res)
                except Exception as e: log("icon error:", e)
                behind = backlog
                try:
                    deal_spot(res); session_tally(res)
                    if res.get("room") and res.get("ch"): cov_tip((res["room"], res["ch"]))
                except Exception as e: log("tips error:", e)
                log(f"shop  {res['seller'] or '?':<14} {res['room'] or 'room ?':<8} {('ch ' + str(res['ch'])) if res['ch'] else 'ch ?':<6} {len(res['rows'])} rows read, {res['dropped']} unsure" + (f"  ({behind} still to read)" if behind >= 4 else ""))
                NOSHOP["said"] = 0.0; MAYBE["said"] = 0.0
                if res['rows'] and cfg.get("publish") and not has_token(cfg):
                    per = {}
                    for r in res['rows']: per[r.get("w") or WORLD[0]] = per.get(r.get("w") or WORLD[0], 0) + 1
                    for wn, k in sorted(per.items()): log(f"{wn} · {plural(k, 'price')} saved on this PC. Waiting to send.")
    elif kind == "chattip":
        tip = fmparse.read_tooltip(img, need_stats=False)
        if tip:
            review_save(cfg, "chattip", img, tip)
            hit = store.add_chat_tip(tip)
            if isinstance(hit, tuple):
                log(f"chat  stats for {hit[0]} from {hit[1]} at {hit[2]:,}: " + " ".join(f"{k} {v}" for k, v in tip["stats"].items() if not k.endswith("_b")))
                chime(True)
            else: log(f"chat  read {tip['name']}: {hit}")
    elif kind == "inv":
        tip = fmparse.read_tooltip(img, need_stats=False)
        if tip and extra and extra.get("maybe_shop"):
            # signs of a shop under the pointer that couldn't be read: someone's item, so nothing is added or sent
            review_save(cfg, "inv", img, tip)
            now = time.time()
            shop_unread_note()
            if tip["name"] not in MAYBE["names"]:
                MAYBE["names"].add(tip["name"]); log("Item seen · " + tip["name"] + ". Not sent. Not added to your sell list.")
            detail("shop not recognised:", json.dumps(extra["maybe_shop"]), tip["name"])
        elif tip:
            review_save(cfg, "inv", img, tip)
            added = store.add_inventory(tip)
            if added:
                now = time.time()
                if now - NOSHOP["said"] > 600:      # said once, then quiet while the player keeps hovering, until a shop is read
                    NOSHOP["said"] = now
                    log("No shop detected · Nothing sent. If you're scanning a shop, keep its whole window inside the game window.")
                if added is True: log("Sell list · " + tip["name"] + " added to your private sell list on this PC. Nothing sent.")
                detail("sell list +" if added is True else "sell list (again)", tip["name"], " ".join(f"{k} {v}" for k, v in tip["stats"].items() if not k.endswith("_b")))
    elif kind == "board":
        hover_wanted()
        rh = quick_hash(extra["room"], (40, 8))
        if rh != getattr(worker, "board_hash", None):
            worker.board_hash = rh; worker.board_room = fmparse.read_room(extra["room"])
            if worker.board_room != "FM Entrance" and extra.get("bar") is not None:
                try:
                    if fmparse.read_room_bar(extra["bar"]) == "FM Entrance": worker.board_room = "FM Entrance"
                except Exception: pass
        if worker.board_room != "FM Entrance":
            return
        posts = boards.read_boards(img, scale=img.height / 1080)
        for player, side, item, price, x in posts:
            store.add_chat(player, side, item, price, x)
        for hit in store.flush_chat_pending():
            log(f"chat  stats for {hit[0]} from {hit[1]} at {hit[2]:,} (from an earlier click)")
        if posts:
            review_save(cfg, "board", img, {"rows": [list(p[:4]) for p in posts]})
            log(f"board {len(posts)} chalkboard posts: " + ", ".join(f"{p[0]} {p[2]} {p[3]:,}" for p in posts[:4]) + (" ..." if len(posts) > 4 else ""))
    else:
        hover_wanted()
        lines = fmparse.read_chat_lines(img)
        msgs = [[p, m] for p, m, _ in lines]
        found = []
        known = list(store.d.get("sellers", {}).keys())
        for player, msg, votes in lines:
            store.add_chat_mentions(player, msg)
            rows = fmparse.parse_chat_message_x(msg)
            if not rows: continue
            name_sample(cfg, player, votes)
            # the sender's name has to be sure: a wrong name sends buyers to the wrong person. A post whose name
            # isn't sure yet goes up marked so ("ns"), and the same post read again may settle it
            name = fmparse.sure_name(player, votes, known)
            shown = name or fmparse.maybe_name(player, votes)
            if not shown: continue                  # no name we can stand behind, even marked unsure
            for side, item, price, x in rows:
                store.add_chat(shown, side, item, price, x, unsure=not name)
                found.append([shown, side, item, price] + ([x] if x else []) + ([] if name else ["name unsure"]))
        review_save(cfg, kind, img, {"messages": msgs, "rows": found})
        if found:
            log(f"chat  {len(found)} priced messages")
        for hit in store.flush_chat_pending():
            log(f"chat  stats for {hit[0]} from {hit[1]} at {hit[2]:,} (from an earlier click)")
            chime(True)

def snapshot(cfg):
    import mss
    game = find_game(cfg["window_title"])
    if not game:
        print("MapleStory window not found. Open the game first."); return
    real = game; game = view(cfg, game)
    d = os.path.join(HERE, "review"); os.makedirs(d, exist_ok=True)
    with getattr(mss, "MSS", mss.mss)() as sct:
        full = grab(sct, game, [0, 0, game[2], game[3]])
        draw = ImageDraw.Draw(full)
        shop_box, chat_box = place(cfg, game)
        grab(sct, game, shop_box).save(os.path.join(d, "snapshot-shop.png"))
        grab(sct, game, chat_box).save(os.path.join(d, "snapshot-chat.png"))
        draw.rectangle(shop_box, outline=(255, 0, 0), width=2)
        draw.rectangle(chat_box, outline=(0, 160, 255), width=2)
        full.save(os.path.join(d, "snapshot.png"))
    print("Saved review/snapshot.png. Game window is", real[2], "x", real[3], "pixels" + (", read as 1920 x 1080." if scaled() else "."))

class LoopState:
    """What the loop remembers between looks: last shop and chat fingerprints, when things were last read or sent."""
    def __init__(self):
        self.last_shop_hash = self.last_chat_hash = None
        self.last_shop_read = self.shop_seen = 0.0
        self.nudge_at = 0.0
        self.shop_at = None; self.shop_find = 0.0; self.covered_said = -1e9; self.drawn_try = 0.0
        self.covered_since = None; self.covered_told = False; self.read_again = None
        self.last_chat = self.last_save = self.last_board = 0.0
        self.last_pub = time.time()
        self.chw = ChannelWatch(); self.last_chw = 0.0

def look(cfg, sct, game, t, L, jobs, store):
    """One look at the game: the Change Channel window, the shop and its popup, a sell-list or chat-link hover,
    the Entrance boards, trade chat. Puts reading jobs on jobs. FM Watcher calls this ten times a second while a
    shop is open; the browser scanner calls it on every frame it shares. Returns "channel" while that window is up."""
    shop_box, chat_box = place(cfg, game)
    hud_name(sct, game, cfg)
    if L.chw.open or L.chw.closed or t - L.last_chw >= 1.0:
        L.last_chw = t
        was_open = L.chw.open
        stay = L.chw.step(sct, game, t)
        # the window just opened: its title names the world (the browser scanner asks its player instead)
        if L.chw.open and not was_open and not cfg.get("browser"):
            try:
                wimg = grab(sct, game, L.chw.box(game))
                if wimg.width < 900: wimg = wimg.resize((wimg.width * 2, wimg.height * 2), Image.NEAREST)
                follow_world(fmparse.read_dialog_world(wimg), store, cfg)
            except Exception as e: log("world check error:", e)
        if L.chw.pic: frame_save(cfg, "channel", L.chw.pic[0], L.chw.pic[1]); L.chw.pic = None
        if stay:
            return "channel"
    shop = grab(sct, game, shop_box)
    # the name plate alone isn't enough where the shop opens: NPC talk windows and scenery there passed it (2 of 6 real
    # screens with no shop, Nov 1 and 5), so the shop's buttons have to be there too (all 557 real shop pictures have)
    here = shop_here(shop)
    if not here and cfg.get("find_shop", True):
        moved = None
        if L.shop_at and L.shop_at[2] <= game[2] and L.shop_at[3] <= game[3]:
            moved = grab_inside(sct, game, L.shop_at)
            if not is_shop_at(moved): moved = None; L.shop_at = None
        if moved is None and t - L.shop_find >= SHOP_FIND_EVERY:
            L.shop_find = t
            try: full = grab(sct, game, [0, 0, game[2], game[3]]); box = find_shop_box(full)
            except Exception: box = full = None
            if box:
                if box != L.shop_at: log("shop window found away from the middle of the game, reading it there")
                L.shop_at = box; moved = grab_inside(sct, game, box)
            elif t - L.drawn_try >= SHOP_FIND_EVERY * 3 and (scaled() or game[2] > 1280):
                # no shop at the size the window is read at: is the game drawn smaller and blown up? At any window
                # size (full screen at 4K, or a 1920 x 1080 window). Tried every few seconds, on the picture just
                # taken; the next look reads the window at the size found
                L.drawn_try = t
                try: base = find_drawn_size(sct, game, full)
                except Exception: base = None
                if base:
                    DRAWN[tuple(VIEW["s"])] = base; L.shop_at = None
                    detail("game drawn at", base, "in a", VIEW["s"], "window: reading it at that size")
                    return None
        if moved is not None:
            shop_box, shop, here = L.shop_at, moved, True
    if here:
        L.shop_seen = t
        h = masked_hash(shop, game, shop_box)
        tr = tip_ready(game, shop_box, t, sct)
        if tr and jobs.full(): hv("busy")   # the reader was behind, so this popup wasn't looked at
        # a changed shop is read at most once a second; a hover is read right away
        # an unchanged shop is read a second time, once, a second later: sold rows and items new to FM Watcher are
        # sent only after two reads, and a player who opens a shop and doesn't touch it used to send neither
        again = h == L.last_shop_hash and L.read_again == h and t - L.last_shop_read >= 1.0
        if ((h != L.last_shop_hash and t - L.last_shop_read >= 0.9) or tr or again) and not jobs.full():
            L.read_again = None if again or tr else h
            L.last_shop_read = t
            extra = {"room": grab(sct, game, cfg["room_region"]), "bar": grab(sct, game, cfg.get("room_bar_region", [0, 0, 360, 30])), "ch": current_channel(cfg)}
            if extra["ch"] is None and not L.nudge_at:              # once a session: it's a hint, not a warning
                L.nudge_at = t; log("No channel known yet: open the Change Channel window once (Esc, then Change Channel) so these scans land on the right channel.")
            idx, tbox = tr if tr else hovered_row(game, shop_box)
            if idx is not None:
                extra["row"] = idx; extra["tip"] = grab(sct, game, tbox); extra["hover"] = bool(tr) and not tip_ready.early   # a first quick look that misses stays quiet
                if tr: extra["hid"] = tip_ready.hid; hv("shots")
            extra["h"] = h; extra["ph"] = quick_hash(shop.crop(fmparse.SHOP["plate"]), (30, 8))
            if tr: extra["since"] = tip_ready.since
            # a whole-game picture now and then (each new window size, then hovers, 40 a day) for testing
            fk = (game[2], game[3], datetime.date.today().isoformat())
            if fk != getattr(main, "frame_key", None) or (tr and getattr(main, "frames_today", 0) < 40 and t - getattr(main, "frame_t", 0) > 20):
                if fk != getattr(main, "frame_key", None): main.frame_key = fk; main.frames_today = 0
                main.frames_today = getattr(main, "frames_today", 0) + 1; main.frame_t = t
                try: frame_save(cfg, "frame", grab(sct, game, [0, 0, game[2], game[3]]), {"game": [game[2], game[3]], "shop_box": shop_box, "ch": extra["ch"], "row": extra.get("row"), "hover": bool(tr), "cursor": [c[0] - game[0], c[1] - game[1]] if (c := cursor_pos()) else None})
                except Exception: pass
            L.last_shop_hash = h; jobs.put(("shop", shop, extra))
    elif cfg.get("sell_hover", True) and inv_ready(game, t) is not None and not jobs.full():
        cx, cy = inv_ready.at
        if getattr(main, "rest_frames", 0) < 10 and t - getattr(main, "rest_t", 0) > 60:
            main.rest_frames = getattr(main, "rest_frames", 0) + 1; main.rest_t = t
            try: frame_save(cfg, "rest", grab(sct, game, [0, 0, game[2], game[3]]), {"game": [game[2], game[3]], "cursor": [cx, cy]})
            except Exception: pass
        cb = chat_box
        if cb[0] - 20 <= cx <= cb[2] + 20 and cb[1] - 20 <= cy <= cb[3] + 20:
            # an item linked in trade chat, clicked open: its stats belong to that chat listing,
            # never to your sell list. The popup can open above the pointer, so look all around it.
            area = [max(0, cx - 420), max(0, cy - 560), min(game[2], cx + 420), min(game[3], cy + 60)]
            tipimg = tooltip_in(grab(sct, game, area))
            if tipimg is not None:
                jobs.put(("chattip", tipimg, None))
        else:
            box = inv_ready.box
            tipimg = grab(sct, game, box)
            if fmparse.looks_like_tooltip(tipimg):
                # a shop that FM Watcher can't read (covered, drawn bigger, looking different) may be open under the
                # pointer: then this popup is someone's shop item, so it must not go on the player's own sell list.
                # A pointer on a shop's rows has the shop's buttons above it, from a little left to well right of it
                # (wherever the shop is, at 0.8 to 1.6 times the usual size), so only that piece is looked at.
                try: sign = shop_signs(grab(sct, game, [max(0, cx - 110), max(0, cy - 520), min(game[2], cx + 310), min(game[3], cy + 10)]))
                except Exception: sign = None
                jobs.put(("inv", tipimg, {"maybe_shop": sign} if sign else None))
    elif boards and cfg.get("boards", True) and t - L.last_board >= cfg.get("board_every_seconds", 45) and jobs.qsize() < 2:
        # Free Market Entrance: read the chat bubbles over everyone's head (the worker checks the map first)
        L.last_board = t
        jobs.put(("board", grab(sct, game, [0, 0, game[2], game[3]]), {"room": grab(sct, game, cfg["room_region"]), "bar": grab(sct, game, cfg.get("room_bar_region", [0, 0, 360, 30]))}))
    elif t - L.last_chat >= cfg["chat_every_seconds"]:
        look_chat(cfg, sct, game, chat_box, t, L, jobs)
    # trade chat keeps moving while a shop is open, and that's when scanners are busiest: read it then too, a little
    # less often and only when the readers aren't behind on shops
    if here and t - L.last_chat >= cfg["chat_every_seconds"] * 1.5 and jobs.qsize() < 2:
        look_chat(cfg, sct, game, chat_box, t, L, jobs)

def look_chat(cfg, sct, game, chat_box, t, L, jobs):
    L.last_chat = t
    chat = grab(sct, game, chat_box)
    h = quick_hash(chat, (80, 48))
    if h != L.last_chat_hash and not jobs.full():
        L.last_chat_hash = h; jobs.put(("chat", chat, None))

START_T = time.time()
CREDITS_URL = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/credits.json"
def earn_note(cfg, first_hour=False):
    """Once an hour, under the scan stats: what this watcher has earned on Club FM, read from the public credits file
    the site builds (data only, never code). A first-time scanner sees it after the first hour, so the payoff shows
    the same day instead of a week later. Nothing is shown if the file can't be read."""
    try:
        req = urllib.request.Request(CREDITS_URL + "?t=" + str(int(time.time() // 300)), headers={"User-Agent": "fm-watcher"})
        with urllib.request.urlopen(req, timeout=20) as r:
            c = json.load(r)
    except Exception:
        return
    nm, tag = str(cfg.get("name") or "").strip().lower(), anon_id()[:4]
    def mine(r): return (nm and nm in [str(w).lower() for w in r.get("watchers") or []]) or r.get("tag") == tag
    week = next((w for w in c.get("weeks") or [] if w.get("current")), None) or ((c.get("weeks") or [None])[0])
    row = next((r for r in (week or {}).get("rows") or [] if mine(r)), None)
    bal = next((b for b in c.get("balances") or [] if (nm and str(b.get("name", "")).lower() == nm) or b.get("tag") == tag), None)
    unlock = int(((week or {}).get("math") or {}).get("unlock_verified") or 500)
    if not row and not bal:
        if first_hour: log("Club FM credits: yours show up here once the site has counted your first scans, usually within the hour.")
        return
    bits = []
    if row: bits.append(f"{row.get('credits', 0):,.0f} credits this week" + (f", ${row['pays']:.2f} so far" if row.get("pays") else ""))
    if bal:
        if bal.get("unlocked"): bits.append(f"${bal.get('owed', 0):.2f} owed to you")
        else: bits.append(f"{max(0, unlock - int(bal.get('bar') or 0)):,} more credits to unlock pay ({int(bal.get('bar') or 0):,} of {unlock:,})")
    log(("First hour done. " if first_hour else "") + "Club FM credits: " + " · ".join(bits) + ". Details at " + SITE + "/earn")
def chores(cfg, t, L, store):
    """Hourly stats, saving, updates and sending what was read."""
    if int(t // 3600) != getattr(main, "stats_hour", None):
        if getattr(main, "stats_hour", None) is not None:
            try: log("scan stats, " + stats_text(scan_stats(store))); day_history(store)
            except Exception as e: log("stats error:", e)
            if cfg.get("earn_note", True): spawn(earn_note, cfg)
    # a new scanner (no earlier day in scan_history.csv) hears what they earned an hour after starting, not at midnight
    if not getattr(main, "first_note", False) and t - START_T >= 3600 and cfg.get("earn_note", True):
        main.first_note = True
        try: days = sum(1 for _ in open(HISTORY_FILE, encoding="utf-8")) - 1
        except Exception: days = 0
        if days <= 1: spawn(earn_note, cfg, True)
        main.stats_hour = int(t // 3600)
    if store.dirty and t - L.last_save > 30:
        store.dirty = False; store.save(); L.last_save = t
    if t - check_update.last > 900:
        check_update.last = t; spawn(check_update); spawn(fetch_chatglyphs)
    if check_update.restart:
        store.save()
        log("Restarting to update...")
        os._exit(RESTART_FOR_UPDATE)
    if cfg["publish"] and not has_token(cfg):
        # new listings go up within half a minute, so deals reach the site fast; the rest every 10 minutes
        due = t - L.last_pub > max(5, cfg.get("inbox_every_minutes", 10)) * 60
        quick = store.fresh and t - L.last_pub >= (6 if getattr(store, "chat_fresh", False) else cfg.get("fast_send_seconds", 30))
        if HOOKS.get("send") and (due or quick):
            # the browser scanner sends without waiting, so its reading goes on; it starts nothing while one is out
            if HOOKS["send"](cfg, store.published_docs()): L.last_pub = t; store.hot = False; store.fresh = False; store.chat_fresh = False
        elif (due or quick) and not (getattr(main, "sender", None) and main.sender.is_alive()):
            L.last_pub = t; store.hot = False; store.fresh = False; store.chat_fresh = False
            main.sender = threading.Thread(target=send_inbox, args=(cfg, store.published_docs()), daemon=True)
            try: main.sender.start()
            except RuntimeError: main.sender = None; send_inbox(cfg, store.published_docs())   # no threads (the browser): send now
        hot_due = False
    else:
        hot_due = store.hot and t - L.last_pub >= cfg.get("hot_publish_seconds", 60)
    if cfg["publish"] and has_token(cfg) and (hot_due or t - L.last_pub > cfg["publish_every_minutes"] * 60):
        if hot_due: log("hot deal spotted, publishing now")
        store.hot = False
        L.last_pub = t
        publish(cfg, store.published_docs())
        publish_icons(cfg, store)
        if store.inv_changed:
            if publish(cfg, store.inventory_list(), path=cfg["github_path"].replace(".json", "-sell.json"), what="sell list"):
                store.inv_changed = False

def main():
    cfg = load_config(); CFG_CHIME[0] = cfg.get("hover_sound", True); CFG_DEALS[0] = cfg.get("deal_alerts", True); CFG_COV[0] = cfg.get("coverage_tips", True)
    WORLD[0] = norm_world(cfg.get("world"))
    if WORLD[0] != "Windia":
        CFG_DEALS[0] = False; CFG_COV[0] = False      # deal lines and coverage tips are worked out from Windia's board
        print("[Club FM] Scanning " + WORLD[0] + ". Its prices go to the " + WORLD[0] + " board on maplefm.gg, kept apart from Windia. Change \"world\" in config.json to switch.", flush=True)
    if sys.platform == "win32":
        import ctypes
        try: ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception: pass
    if "--snapshot" in sys.argv:
        snapshot(cfg); return
    if "--export" in sys.argv:
        export_csv(cfg); return
    if "--stats" in sys.argv:
        show_stats(cfg); return
    link_account(cfg)
    import mss
    store = Store(os.path.join(HERE, "watcher_data_v2.json"), cfg["keep_days"])
    store.hot_fraction = cfg.get("hot_fraction", 0.5)
    jobs = queue.Queue(maxsize=160)
    # readers side by side, so a quick scroll through a busy shop doesn't pile up: two, or more on a bigger CPU
    for _ in range(max(1, int(cfg.get("readers") or min(4, max(2, (os.cpu_count() or 2) // 2))))):
        threading.Thread(target=worker, args=(cfg, jobs, store), daemon=True).start()
    log("FM Watcher", VERSION, "started. Publishing is", "ON" if cfg["publish"] else "OFF (review mode)")
    try:
        import ocrlib
        if not (os.path.exists(ocrlib.TESS) or __import__("shutil").which(ocrlib.TESS)):
            log("The Tesseract text reader is missing, so shops can't be read. Close this window, run install.bat, then start.bat again.")
    except Exception:
        pass
    if cfg["publish"] and not has_token(cfg):
        log("Prices you see go to Club FM automatically" + (" as " + cfg["name"] if cfg.get("name") else "") + ".")
        log("Your character's name is read off the screen once the game is open, so the ranks show your IGN with nothing to type.")
    cp = os.path.join(HERE, "channel.txt")
    if not os.path.exists(cp):
        open(cp, "w", encoding="utf-8").write("")
    log("channel:", current_channel(cfg) or "not known yet. Open the Change Channel window once and it is picked up.")
    L = LoopState(); announced = None
    with getattr(mss, "MSS", mss.mss)() as sct:
        while True:
            t = time.time()
            try:
                game = find_game(cfg["window_title"])
                if game:
                    try:
                        mon = sct.monitors[0]   # every screen together
                        SCREEN["low"] = game[1] + game[3] > mon["top"] + mon["height"] + 2
                    except Exception: pass
                if not game:
                    if announced is not False:
                        log("waiting for the MapleStory window"); announced = False
                    time.sleep(5)
                else:
                    if announced is not True:
                        log("watching MapleStory,", game[2], "x", game[3]); announced = True
                        vg = view(cfg, game)
                        if scaled(): log("the game draws everything bigger in a window this size: reading it scaled back to", vg[2], "x", vg[3])
                    COVER[0] = covered_points(game)
                    covered_note(L, t, COVER[0])
                    if COVER[0] >= 5:
                        pass        # most of the game is behind another window: its pixels aren't the game's, so none are read
                    elif look(cfg, sct, view(cfg, game), t, L, jobs, store) == "channel":
                        time.sleep(0.25); continue
                chores(cfg, t, L, store)
            except KeyboardInterrupt:
                break
            except Exception:
                log("loop error:", traceback.format_exc().splitlines()[-1]); time.sleep(3)
            # ten looks a second while a shop is open (cheap: one small screenshot), so hovers are caught quickly
            # ten looks a second while a shop is open; otherwise at least three, so a shop is seen within a third
            # of a second of opening (config.json files from older versions all say 1 second)
            period = 0.1 if time.time() - L.shop_seen < 3 else min(cfg["shop_every_seconds"], IDLE_LOOK)
            time.sleep(max(0.03, period - (time.time() - t)))
    store.save()

if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
