"""Post site events to the Club FM Discord through channel webhooks.

The webhook URLs live in the DISCORD_HOOKS repository secret as JSON:
  {"news": "...", "site": "...", "big_sales": "...", "market_close": "...", "coverage": "...", "ranks": "..."}
"news" is #maple-news and carries only Nexon's Classic World news (tools/nexon_news.py). "site" is where
the site's own updates and watcher releases go. Nothing about contributor pay is ever posted automatically.
With the secret missing every job exits quietly, so the data workflows never fail over Discord.

  python3 tools/discord.py sales   DATA_DIR STATE.json      new sales worth posting since the last run
  python3 tools/discord.py ranks   RANKS.json STATE.json    tier-ups, new top-10 entries, a new Crown
  python3 tools/discord.py report  REPORT.json STATE.json   the market close summary, once per day
  python3 tools/discord.py coverage DATA_DIR STATE.json     how much of the FM got scanned today, once per day
  python3 tools/discord.py news    STATE.json [RANGE]       collect site changes, post watcher releases at once (to "site")
  python3 tools/discord.py digest  STATE.json               post the collected changes as one plain daily note
  python3 tools/discord.py catchup STATE.json               post the held backlog once (started by hand only)
  python3 tools/discord.py preview STATE.json               print what digest and catchup would say; sends nothing
  python3 tools/discord.py note    TITLE TEXT               a hand-written note (to "site")
  python3 tools/discord.py potd    SUMMARY.json STATE.json  price of the day (to "market_close"), once a day

STATE.json is kept on the live branch so nothing is posted twice.
"""
import sys, os, json, math, glob, datetime, socket, subprocess, urllib.request, time, re, hashlib, secrets, statistics, difflib
if os.path.dirname(os.path.abspath(__file__)) not in sys.path: sys.path.append(os.path.dirname(os.path.abspath(__file__)))
import hold                 # the members' head start: worker/src/hold.js, asked from here

try:
    from zoneinfo import ZoneInfo
    ET = ZoneInfo("America/New_York")      # Eastern with daylight time, so posts keep their day after November
except Exception:
    ET = datetime.timezone(datetime.timedelta(hours=-5))
SITE = "https://maplefm.gg"
BIG = 250000          # an equip sale has to reach this (and 3x its typical) to count as well above usual
MAX_SALES = 8         # per run, the biggest ones
# Live sale posts are surprises only (owner, Nov 29 2026: show people are scanning without flooding the Discord):
SUR_ABOVE = 1.75      # sold at 1.75x its typical or more (equips: 3x and BIG or more, since rolls price far above clean)
SUR_MIN = 50000       # and worth at least this
REC_OVER = 1.10       # a record: 10% over the highest sale of the item we've seen, for an item with REC_SALES+ sales
REC_SALES = 10
REC_MIN = 100000
FIRST_MIN = 100000    # a first sale: an item never seen sold before, at this price or more
SUR_DAY = 10          # live surprise posts per world per Eastern day, one per item; the rest show in the daily wrap
ROOMS, CHANNELS = 20, 40
WORKER = "https://api.maplefm.gg"
TIERS = [(100000, "Mythic"), (50000, "Titan"), (25000, "Immortal"), (10000, "Legend"), (5000, "Monarch"), (2500, "Royal"), (1000, "Tycoon"),
         (400, "Broker"), (150, "Trader"), (50, "Merchant"), (10, "Apprentice"), (0, "Scout")]
PURPLE, GOLD, GREEN, RED, BLUE = 0x7c4dff, 0xf6c94a, 0x3ddc84, 0xff5c5c, 0x61d4f0

def hooks():
    try: h = json.loads(os.environ.get("DISCORD_HOOKS") or "{}")
    except Exception: h = {}
    if os.environ.get("DISCORD_HOOK_DEALS"): h["mega_deals"] = os.environ["DISCORD_HOOK_DEALS"]   # the private #mega-deals channel
    if os.environ.get("DISCORD_HOOK_DIGEST"): h["digest"] = os.environ["DISCORD_HOOK_DIGEST"]     # the weekly card in #announcements
    if os.environ.get("DISCORD_HOOK_SCANNERS"): h["covmap"] = os.environ["DISCORD_HOOK_SCANNERS"]   # the coverage map in #scanners
    if h.get("market_close"): h["coverage"] = h["market_close"]   # both land in #nightly-report since the coverage channel was folded in
    return h

def load(path, default):
    try: return json.load(open(path, encoding="utf-8"))
    except Exception: return default

def save(path, obj):
    json.dump(obj, open(path, "w", encoding="utf-8"), separators=(",", ":"))

# Zenith (Nov 29 2026): DISCORD_WORLD=Zenith runs big sales and deals on Zenith's scans alone, and instead of a webhook
# each post goes into an outbox file (DISCORD_OUTBOX) that the Worker posts to #zenith-market with the Club FM bot.
WORLD = (os.environ.get("DISCORD_WORLD") or "").strip()

# Every bot link carries its world and a ref tag by post type and world (Nov 29 2026), so a Zenith post never opens
# Windia's board and clicks from Discord can be counted. A link shows that world for the visit only; the board keeps
# the visitor's own saved world.
def wl():
    return (WORLD or "Windia").lower()

def ref(kind):
    return f"dc-{kind}-{wl()}"

def q_(s, n=64):
    return urllib.request.quote(str(s or "")[:n], safe="")

# code (Dec 22 2026, owner directive section 14): a link posted inside the members' hold (#mega-deals) names no seller
# and no price. It carries a random 16-character code instead; the deal feed keeps the code with the deal (lid), and
# the Worker's /link/<code> gives the seller and price only once the hold ends, or to a member.
def link_code():
    return secrets.token_urlsafe(12)

def board_link(kind, item, seller=None, price=None, sold=False, t=None, code=None):
    u = f"{SITE}/?q={q_(item)}"
    if code: u += f"&L={code}"
    else:
        if seller: u += f"&s={q_(seller, 24)}"
        if price: u += f"&p={int(price)}"
    if sold: u += "&k=sold"
    if t: u += f"&t={int(t)}"
    return u + f"&w={wl()}&ref={ref(kind)}"

def item_link(kind, item):
    return f"{SITE}/item/{item_slug(item)}/?w={wl()}&ref={ref(kind)}"

def outbox(kind, embeds, thread, until=0):
    global LAST
    p = os.environ.get("DISCORD_OUTBOX")
    if not p:
        LAST = {"status": "failed", "code": "no_destination"}
        return False
    box = load(p, [])
    if not isinstance(box, list): box = []
    now = time.time()
    e = {"id": f"{int(now * 1000)}-{len(box)}", "t": int(now), "kind": kind, "embeds": (embeds or [])[:10], "thread": thread or ""}
    if until: e["until"] = int(until)         # the Worker drops it unposted after this
    box.append(e)
    save(p, box[-60:])
    LAST = {"status": "queued", "id": e["id"]}
    return True

# What the last webhook post came to (Dec 14 2026). status is "delivered" (Discord answered with the message),
# "failed" (Discord refused it, or there is nowhere to send it) or "uncertain" (no clear answer: it may or may not
# have arrived), or "queued" (in another world's outbox: the Worker posts it and tools/zflush.py brings back when). It
# never holds the webhook address.
LAST = {}
LOST = []       # tries of the post under way whose answer never came: it may have arrived, and the next try sends it again

def _say(kind, *what):
    """to the job's log, which anyone can read. Never about a Mega Deal: that one exists is the members' news for its first
    minutes. Its record keeps the reason instead (job_deals, "why")"""
    if kind != "mega_deals": print("discord", kind, *what)

def _delivered(raw):
    global LAST
    try: m = json.loads(raw.decode("utf-8")) if raw else {}
    except Exception: m = {}
    LAST = {"status": "delivered", "id": str(m.get("id") or ""), "channel": str(m.get("channel_id") or ""), "at": str(m.get("timestamp") or "")}

def post(kind, content=None, embeds=None, thread=None, once=False, until=0):
    """A webhook post. once=True sends a single time and never retries after an unclear answer, for posts where a
    repeat would be worse than a miss. thread names the post when the webhook's channel is a forum (#mega-deals is one from Nov 29
    2026: each deal its own post, members reply inside it); a text channel refuses a thread name, so the post is sent
    again without one."""
    global LAST
    if WORLD: return outbox(kind, embeds, thread, until)
    url = hooks().get(kind)
    if not url:
        LAST = {"status": "failed", "code": "no_destination"}
        return False
    body = {"allowed_mentions": {"parse": []}}
    if content: body["content"] = content[:1900]
    if embeds: body["embeds"] = embeds[:10]
    if thread: body["thread_name"] = str(thread)[:100]
    for i in range(4):
        req = urllib.request.Request(url + "?wait=true", json.dumps(body).encode(), {"Content-Type": "application/json", "User-Agent": "maplefm.gg"})
        try:
            _delivered(urllib.request.urlopen(req, timeout=20).read())
            return True
        except urllib.error.HTTPError as e:
            if e.code == 429:
                LAST = {"status": "failed", "code": 429}
                time.sleep(2 + i * 3); continue
            msg = e.read()[:300]
            if e.code == 400 and "thread_name" in body:
                body.pop("thread_name"); continue
            # a 5xx is Discord failing part way: the post may still have landed
            LAST = {"status": "uncertain" if e.code >= 500 else "failed", "code": e.code}
            _say(kind, e.code, msg); return False
        except Exception as e:
            LAST = {"status": "uncertain", "code": type(e).__name__}
            # nobody answered the door: it can't have arrived, so a deal may be sent again (job_deals)
            if isinstance(getattr(e, "reason", None), (ConnectionRefusedError, socket.gaierror)): LAST["unsent"] = True
            else: LOST.append(kind)
            _say(kind, type(e).__name__)
            if once: return False
            time.sleep(2)
    return False

import re as _re
_MAPN = None
def _mapnames():
    """Maps outside the Free Market as the game spells them (data/mapnames.json): shops go up there too."""
    global _MAPN
    if _MAPN is None:
        try: _MAPN = set(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "mapnames.json"), encoding="utf-8")))
        except Exception: _MAPN = set()
    return _MAPN

def spot(r):
    """Where a listing was: "FM7 ch5". A room the watcher couldn't read cleanly is left out rather than shown as junk."""
    room = str(r.get("r") or "").strip()
    room = room if re.fullmatch(r"FM\d{1,2}", room) or room in _mapnames() else ""
    ch = f"ch{int(r['c'])}" if str(r.get("c") or "").isdigit() else ""
    return (room + " " + ch).strip() or "Free Market"

def shown(name):
    """Scroll names as players say them: the tier word becomes the success rate (Lesser 100%, Intermediate 60%, Greater 10%)."""
    m = _re.match(r"^(.*Scroll): (Lesser|Intermediate|Greater|Chaos|Superior)$", str(name or ""))
    return (m.group(1) + " " + {"Lesser": "100%", "Intermediate": "60%", "Greater": "10%"}.get(m.group(2), m.group(2))) if m else name

def plain(s, n=40):
    """untrusted text in an embed: no markdown, no links"""
    s = re.sub(r"[*_~`|>\[\]()<>@#]", "", str(s or ""))
    s = re.sub(r"https?:\S*", "", s, flags=re.I)
    return s.strip()[:n] or "?"

def meso(n):
    n = int(n or 0)
    return f"{n:,}"

# the meso coin after every amount: the server's in-game coin emoji, looked up once a run by the Worker
_COIN = None
def coin():
    global _COIN
    if _COIN is None:
        _COIN = "<:meso:1563233518912274512>"
        try:
            with urllib.request.urlopen(urllib.request.Request("https://api.maplefm.gg/public/coin", headers={"User-Agent": "clubfm"}), timeout=10) as r:
                c = json.loads(r.read().decode()).get("coin") or ""
            if re.fullmatch(r"<a?:\w+:\d+>", c): _COIN = c
        except Exception: pass
    return _COIN

def mz(n):
    """an amount with the meso coin"""
    return f"{meso(n)} {coin()}"

def short(n, up=False):
    """3.2M, 69.7K, 950: for a post's title. A profit is cut down and a price (up) rounded up, so a title never promises
    more than the post says"""
    n = max(0, int(n or 0))
    for at, u, over in ((1000000000, "B", 999000001), (1000000, "M", 999001), (1000, "K", 1000)):
        if n < (over if up else at): continue
        d = 0 if n >= 100 * at else 1 if n >= 10 * at else 2
        cut = (n * 10 ** d + (at - 1 if up else 0)) // at
        return (f"{cut / 10 ** d:.{d}f}".rstrip("0").rstrip(".") if d else str(cut)) + u
    return str(n)

# A Mega Deal's own post is found in a list of titles, and a phone cuts a title at its end: the estimated profit stands first.
# The world isn't in it, each world has its own #mega-deals. "before fees" is the post's first line
DEAL_TITLE = 90
def deal_title(name, p, q, flip):
    first, rest = f"+{short(flip)} est. profit · ", f" · {short(p, True)}" + (f" each ×{q}" if q > 1 else "")
    room = DEAL_TITLE - len(first) - len(rest)
    name = str(name or "?")
    return first + (name if len(name) <= room else name[:room - 1].rstrip() + "…") + rest


def stack_note(b, rep):
    """ ", a stack of 100" (", a set of 800" for stars) when report.json says the biggest sale was one; ", quantity
    unknown" when it couldn't tell. Nothing while the report's switch is off (older days may still carry the marks)."""
    if rep.get("unread_counts") is not True: return ""
    if (b.get("qty") or 1) > 1: return f', a {"set" if b.get("set") else "stack"} of {b["qty"]:,}'
    return ", quantity unknown" if b.get("unread") else ""
def tier(n):
    for at, name in TIERS:
        if n >= at: return name

def et_day(t):
    return datetime.datetime.fromtimestamp(t, ET).date().isoformat()

# ---------------------------------------------------------------- item icons for embeds
MAIN_DIR = os.environ.get("MAIN_DIR", "/tmp/main")   # a checkout of main: itemdb.json and the icons folder
_ITEM_IDS = None
def icon_url(item):
    """An http picture of the item for a Discord embed: Classic's own icon from maplestory.io by item id,
    else one of the site's cut-out icons. Discord needs a real URL, so the captured data: icons can't be used."""
    global _ITEM_IDS
    name = str(item or "").strip()
    if not name: return None
    if _ITEM_IDS is None:
        _ITEM_IDS = {}
        for path in (os.path.join(MAIN_DIR, "data", "itemdb.json"), "data/itemdb.json"):
            try:
                for r in json.load(open(path, encoding="utf-8")).get("items") or []:
                    if r and r[1]: _ITEM_IDS.setdefault(str(r[0]).lower(), int(r[1]))
                break
            except Exception: continue
    base = re.sub(r"\s*\(name cut off\)$", "", name)
    iid = _ITEM_IDS.get(base.lower())
    if iid:
        # the site's own copy when it has one (fast, always up), else maplestory.io
        return f"{SITE}/i/{iid}.png" if os.path.exists(os.path.join(MAIN_DIR, "i", f"{iid}.png")) else f"https://maplestory.io/api/MCW/1/item/{iid}/icon"
    slug = re.sub(r"[^a-z0-9]+", "-", base.lower()).strip("-")
    if os.path.exists(os.path.join(MAIN_DIR, "icons", slug + ".png")): return f"{SITE}/icons/{slug}.png"
    return None

# character pictures from classicrank.com's public read API (no key, 30 requests a minute, CORS on)
_PHOTOS = {}
NO_PICTURE = {"maya"}      # names whose picture there is known to be wrong (assets/board.js NOPIC)
def photo_of(name, world="windia"):
    """URL of the character's picture on classicrank.com, or None. Scanner names are in-game names now, so a lookup by
    name works, in the world the scans come from ("both": only when one character has that name). Somebody else can have
    the same name in the other world, and no picture beats a wrong one. Names with odd characters are skipped."""
    n = str(name or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9]{3,13}", n) or n.lower() in NO_PICTURE: return None
    if (n, world) in _PHOTOS: return _PHOTOS[(n, world)]
    url = None
    try:
        req = urllib.request.Request(f"https://classicrank.com/api/v1/characters?names={urllib.request.quote(n)}&fields=world,name,photo", headers={"User-Agent": "clubfm-discord/1.0 (maplefm.gg)"})
        with urllib.request.urlopen(req, timeout=10) as r:
            got = [c.get("photo") for c in json.load(r).get("data") or [] if str(c.get("name") or "").lower() == n.lower() and c.get("photo") and world in ("both", c.get("world"))]
            url = got[0] if len(got) == 1 else None
    except Exception:
        url = None
    _PHOTOS[(n, world)] = url
    return url

def shop_key(r):
    sh = str(r.get("sh") or "").strip().lower()
    return (str(r.get("s", "")).lower(), "t:" + sh) if sh else (str(r.get("s", "")).lower(), "c:%s|%s|%s|%s" % (r.get("c"), r.get("r"), r.get("i"), r.get("p")))

def zenith_shops(data_dir):
    """Shops read in Zenith in the last day (seller and shop title, or seller, channel, room, item and price), from Zenith's inbox."""
    now, out = time.time(), set()
    for d in load(os.path.join(data_dir, "inbox-zenith.json"), []) or []:
        if isinstance(d, dict):
            for r in d.get("rows") or []:
                if isinstance(r, dict) and r.get("w") == "Zenith" and now - int(r.get("t") or 0) <= 86400: out.add(shop_key(r))
    return out

def stream_worlds(data_dir):
    """Which world each stream-read row is in (tools/streamworld.py, owner decision S1 and finding M, Dec 20 2026). The
    stream reader can't tell worlds apart: only rows placed in Windia count for Windia; unknown, conflicting or stale
    ones count for no world."""
    here = os.path.dirname(os.path.abspath(__file__))
    if here not in sys.path: sys.path.insert(0, here)
    import streamworld
    return streamworld.StreamWorlds(data_dir)


def scan_docs(data_dir):
    """Every scan document in the data folder, with the scanner's name."""
    names = {"watcher.json": "Maya", "watcher-2.json": "Jack", "watcher-3.json": "Matt", "watcher-4.json": "Jimmy"}
    if WORLD:
        # another world's scans live in their own file; only rows tagged with that world are read
        docs = load(os.path.join(data_dir, "inbox-" + WORLD.lower() + ".json"), [])
        for d in docs if isinstance(docs, list) else []:
            if isinstance(d, dict) and isinstance(d.get("rows"), list):
                rows = [r for r in d["rows"] if isinstance(r, dict) and r.get("w") == WORLD]
                if rows: yield d.get("who") or d.get("by") or "Guest", dict(d, rows=rows)
        # Zenith's fast lane (Nov 29 2026): the Worker's rows from the last minutes, Zenith-labeled rows only, the same
        # way Windia's quick deal check reads its own (FAST_DOCS from /inbox/fast?world=zenith)
        fp = os.environ.get("FAST_DOCS")
        if fp and os.path.exists(fp):
            links = load(os.environ.get("FAST_LINKS") or "", {}) if os.environ.get("FAST_LINKS") else {}
            for d in load(fp, []) or []:
                if isinstance(d, dict) and isinstance(d.get("rows"), list):
                    rows = [r for r in d["rows"] if isinstance(r, dict) and r.get("w") == WORLD]
                    if not rows: continue
                    tag = str(d.get("inbox") or "").replace("fast-", "")[:4]
                    yield (links.get(tag) if isinstance(links, dict) else None) or d.get("who") or "Guest", dict(d, rows=rows)
        return
    sw = stream_worlds(data_dir)
    for f in sorted(glob.glob(os.path.join(data_dir, "*.json"))):
        b = os.path.basename(f)
        if b not in names and b not in ("inbox.json", "streams.json", "streams-vods.json"):
            continue
        docs = load(f, [])
        if not isinstance(docs, list): continue
        for d in docs:
            if b.startswith("streams") and isinstance(d, dict):
                d = dict(d, rows=sw.windia_rows(d))      # only rows placed in Windia
                if not d["rows"]: continue
            if isinstance(d, dict) and isinstance(d.get("rows"), list):
                if any(isinstance(r, dict) and r.get("w") for r in d["rows"]):
                    d = dict(d, rows=[r for r in d["rows"] if not (isinstance(r, dict) and r.get("w"))])
                yield names.get(b) or d.get("who") or d.get("by") or "Guest", d
    # the Worker's fast lane: rows sent in the last minutes that the pump hasn't folded in yet (FAST_DOCS, written by
    # the pump's quick deal check). The scanner's name is the one its linked account shows, as the inbox gives it.
    fp = os.environ.get("FAST_DOCS")
    if fp and os.path.exists(fp):
        links = load(os.environ.get("FAST_LINKS") or "", {}) if os.environ.get("FAST_LINKS") else {}
        zs = zenith_shops(data_dir)
        for d in load(fp, []) or []:
            if isinstance(d, dict) and isinstance(d.get("rows"), list) and d["rows"]:
                # rows read in another world (Zenith) are its own economy: never Windia's deals or sales. A row with no
                # label from a shop read in Zenith in the last day lost its label (Nov 29 2026): left out too.
                d = dict(d, rows=[r for r in d["rows"] if isinstance(r, dict) and not r.get("w") and shop_key(r) not in zs])
                if not d["rows"]: continue
                tag = str(d.get("inbox") or "").replace("fast-", "")[:4]
                yield (links.get(tag) if isinstance(links, dict) else None) or d.get("who") or "Guest", d

# ---------------------------------------------------------------- sales
def firm(it):
    """A price the board states as a fact: 3+ sales, nothing flagged, not rough, not a lead. Same rule as the site."""
    return bool(it) and it.get("kind") == "sale" and bool(it.get("typ")) and not it.get("check") and it.get("conf") != "lead" \
        and not any(str(f).startswith("Rough price") for f in (it.get("flags") or [])) and (it.get("salesN") or 0) >= 3

def partner_names(data_dir):
    """Names the owner's partner scans under (data/pay.json unpaid_tags). His reads count as if several viewers saw them:
    the owner's call (Nov 29 2026), on 99.93% accuracy over 71,914 rows that day."""
    try: tags = {str(t)[:4] for t in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "pay.json"))).get("unpaid_tags") or []}
    except Exception: tags = set()
    return {str(w).lower() for w, d in scan_docs(data_dir) if str(d.get("inbox") or "").replace("fast-", "")[:4] in tags}

_BASES = None
GAIN_STATS = ("ATT", "MATT", "STR", "DEX", "INT", "LUK", "ACC", "AVOID", "SPEED", "JUMP", "CRIT", "CRITDMG", "HP", "MP")
STAT_NAME = {"ACC": "Accuracy", "AVOID": "Avoid", "CRIT": "Crit Rate", "CRITDMG": "Crit Damage", "SPEED": "Speed", "JUMP": "Jump"}

def base_stats(item):
    """An equip's plain stats from the item list (data/itemdb.json, column 8), or None."""
    global _BASES
    if _BASES is None:
        _BASES = {}
        for path in (os.path.join(MAIN_DIR, "data", "itemdb.json"), os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "itemdb.json")):
            try:
                for r in json.load(open(path, encoding="utf-8")).get("items") or []:
                    if r and len(r) > 7 and isinstance(r[7], dict): _BASES.setdefault(str(r[0]), r[7])
                break
            except Exception: continue
    return _BASES.get(str(item or ""))

def copy_kind(r, it):
    """What an equip copy is, from its read stats against the item's plain stats: ("plain", ""), ("gain", "+1 DEX"),
    ("scrolled", "+7 Accuracy"), or ("unread", "") when its stats weren't read or the item's plain stats aren't known.
    Dec 5 2026: a +1 DEX Green Sonata sold for 1M was posted as "5.1x its typical 195,000", the clean copies' price."""
    x = r.get("x") if isinstance(r.get("x"), dict) else None
    b = base_stats(r.get("i"))
    if not x or not b or not any(k in x for k in GAIN_STATS + ("WDEF", "MDEF")): return ("unread", "")
    # an item with upgrade slots read without its slots line was only partly seen (or got another item's popup: Dec 19
    # 2026, an Emerald Earrings row carried a Speed scroll's "Speed +1"): it could be scrolled, so it's never "plain"
    if b.get("SLOTS") and x.get("SLOTS") is None: return ("unread", "")
    gains = [(k, int(x.get(k) or 0) - int(b.get(k) or 0)) for k in GAIN_STATS if int(x.get(k) or 0) > int(b.get(k) or 0)]
    words = ", ".join(f"+{g} {STAT_NAME.get(k, k)}" for k, g in gains)
    up = int(x.get("UP") or 0)
    if up > 0 or (b.get("SLOTS") and x.get("SLOTS") is not None and int(x["SLOTS"]) < int(b["SLOTS"])): return ("scrolled", words)
    return ("gain", words) if gains else ("plain", "")

def grade_price(it, words):
    """The board's own price for a grade named like the copy ("+1 DEX", "Clean, +1 DEX"), from 3+ sales, or 0."""
    if not words: return 0
    want = {_gnorm(words), _gnorm("clean, " + words)}
    best = 0, 0
    for row in (it.get("lad") or []):
        if not isinstance(row, (list, tuple)) or len(row) < 2: continue
        for e in row[1] or []:
            if isinstance(e, (list, tuple)) and len(e) >= 6 and _gnorm(e[0]) in want and e[1] == "sold" and int(e[5] or 0) >= 3 and int(e[5] or 0) > best[1]:
                best = float(e[4] or 0), int(e[5] or 0)
    return best[0]

def surprise(r, it, hi, known):
    """Why a sold row is worth a live post, or None. it: the board row; hi: the highest unit price this item has sold
    for that we know of (None if never seen sold); known: whether the item is a real item name."""
    q = max(1, int(r.get("q") or 1)); p = int(r.get("p") or 0); u = p / q
    if it and firm(it):
        T = float(it["typ"])
        if it.get("equip"):
            # an equip is compared with copies like it: a plain copy with the clean price, a rolled or scrolled one with
            # its own grade's price when the board has one from 3+ sales. Stats not read: never posted as "above usual",
            # since a 3x sale is far more often a good roll than an overpay
            kind, words = copy_kind(r, it)
            base = T if kind == "plain" else grade_price(it, words) if kind in ("gain", "scrolled") else 0
            if base and p >= BIG and u >= 3 * base:
                r["_ref"], r["_words"] = base, words
                return "above"
            return None
        elif p >= SUR_MIN and u >= SUR_ABOVE * T: return "above"
        if hi and p >= REC_MIN and (it.get("salesN") or 0) >= REC_SALES and u >= hi * REC_OVER: return "record"
        return None
    if known and not hi and not (it and (it.get("salesN") or 0)) and p >= FIRST_MIN: return "first"
    return None

SUR_TITLE = {"above": "Sold well above usual", "record": "Record sale", "first": "First sale seen"}

def note_surprises(data_dir, found, hiw, now):
    """Every surprise sale, posted to the server or not (the daily cap), for the item-page record line and the Worker's
    DMs to people who star the item (Nov 29 2026). records-<world>.json keeps each item's record sale for good;
    discord_surprises.json keeps the last 6 hours for the DMs."""
    if not found: return
    w = WORLD or "Windia"
    rp = os.path.join(data_dir, "records-" + w.lower() + ".json")     # one rule for every world (item/live.js)
    recs = load(rp, {})
    sp = os.path.join(data_dir, "discord_surprises.json")
    box = [x for x in load(sp, []) if isinstance(x, dict) and now - int(x.get("t") or 0) < 6 * 3600]
    have = {x.get("key") for x in box}
    for p, r, who, key, why in found:
        q = int(r.get("q") or 1); item = str(r.get("i")); u = p / q
        when = int(r.get("ss") or r.get("t") or now)
        if why == "record" and u > float((recs.get(item) or {}).get("p") or 0):
            recs[item] = {"p": round(u), "q": q, "t": when, "by": str(who)[:24]}
        k = w + "|" + key
        if k in have: continue
        have.add(k)
        box.append({"key": k, "world": w, "why": why, "item": item, "p": p, "q": q, "s": str(r.get("s") or "")[:24],
                    "where": spot(r).strip(), "by": str(who)[:24], "t": now, "was": int(hiw.get(item) or 0), "slug": item_slug(item),
                    "cw": str(r.get("_words") or "")[:40], "ref": int(r.get("_ref") or 0)})
    save(rp, recs); save(sp, box[-200:])


def still_held(data_dir, rows, now):
    """for each sale: does the same seller still have another copy at that price inside the members' head start? A public post
    about the sold one would give the other away"""
    if not rows: return []
    z = WORLD.lower()
    summ = load(os.path.join(data_dir, "summary-" + z + ".json" if z else "summary.json"), {})
    feed = load(os.path.join(data_dir, "discord_dealfeed" + ("_" + z if z else "") + ".json"), None)
    try: return hold.ask("held", [dict({k: r[k] for k in ("s", "i", "p", "q", "t", "x") if k in r}, so=True) for r in rows], summ, feed, now)
    except Exception as e: print("sales: no answer from the hold policy, nothing posted:", e); return [True] * len(rows)

def job_sales(data_dir, state_path):
    st = load(state_path, {})
    # a sale posts only for an item whose name and price the board is sure of (a cut-off scroll name read as the
    # weapon it starts with once posted "Two-Handed Sword sold for 1.3M")
    board = {r.get("item"): r for r in (load(os.path.join(data_dir, "summary-" + WORLD.lower() + ".json" if WORLD else "summary.json"), {}).get("rows") or []) if isinstance(r, dict)}
    names = set(board)
    try: names |= {x[0] for x in (load(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "itemdb.json"), {}).get("items") or []) if x}
    except Exception: pass
    seen = st.get("sales_seen") or {}
    hiw = st.get("sales_hi") or {}           # item -> highest unit price seen sold (this world), for records and first sales
    mark = st.get("sales_mark")
    now = int(time.time())
    if not mark:
        st["sales_mark"] = now; save(state_path, st); return
    new, latest = [], mark
    # who else has seen each listing: a sale from the anonymous inbox only posts when a second party saw the listing
    seen_by = {}
    for who, d in scan_docs(data_dir):
        if "chat" in str(d.get("src", "")): continue
        for r in d["rows"]:
            seen_by.setdefault(f'{str(r.get("s")).lower()}|{str(r.get("i")).lower()}|{r.get("p")}', set()).add(who)
    run = set()
    partner = partner_names(data_dir)
    sold_today = []                          # every trusted sale of the last day, for the highs and the daily wrap
    for who, d in scan_docs(data_dir):
        try: at = int(datetime.datetime.fromisoformat(d["at"]).timestamp())
        except Exception: at = 0
        latest = max(latest, at)
        # watcher shop scans only: stream captures are OCR and misread names and prices now and then
        if not str(d.get("src", "")).startswith("watcher") or "chat" in str(d.get("src", "")): continue
        club = who in ("Maya", "Jack", "Matt", "Jimmy") or str(who).lower() in partner
        for r in d["rows"]:
            if not r.get("so") or r.get("k") == "b": continue
            p = int(r.get("p") or 0)
            if p <= 0 or "cut off" in str(r.get("i") or ""): continue
            when = int(r.get("ss") or r.get("t") or 0)
            if now - when > 86400: continue
            it = board.get(r.get("i"))
            sure_roll = it and it.get("equip") and isinstance(r.get("x"), dict) and r["x"].get("_ok")
            # past 8x the typical is usually a misread, except a scrolled equip whose popup was read exactly
            if it and firm(it) and p / max(1, int(r.get("q") or 1)) > it["typ"] * 8 and not sure_roll: continue
            if not club and len(seen_by.get(f'{str(r.get("s")).lower()}|{str(r.get("i")).lower()}|{p}', ())) < 2: continue
            key = f'{str(r.get("s")).lower()}|{str(r.get("i")).lower()}|{p}'
            if key in run: continue
            run.add(key)
            sold_today.append((p, r, who, key, when))
    # the first run on this rule only learns each item's highest sale; nothing from the backlog posts
    if not st.get("sales_v3"):
        for p, r, who, key, when in sold_today:
            u = p / max(1, int(r.get("q") or 1)); k = str(r.get("i"))
            hiw[k] = max(hiw.get(k, 0), u); seen[key] = now
        for k, it in board.items():
            if it.get("hi") and (it.get("salesN") or 0): hiw[k] = max(hiw.get(k, 0), float(it["hi"]))
        st["sales_v3"] = now; st["sales_hi"] = hiw; st["sales_seen"] = seen; st["sales_mark"] = latest
        save(state_path, st); return
    for p, r, who, key, when in sold_today:
        if key in seen and now - seen[key] < 86400: continue
        it = board.get(r.get("i")); k = str(r.get("i"))
        why = surprise(r, it, hiw.get(k), r.get("i") in names)
        if why: new.append((p, r, who, key, why))
    new.sort(key=lambda x: -x[0])
    today = datetime.datetime.now(ET).strftime("%Y-%m-%d")
    days = {d: v for d, v in (st.get("sales_days") or {}).items() if d >= (datetime.datetime.now(ET) - datetime.timedelta(days=3)).strftime("%Y-%m-%d")}
    dn = days.setdefault(today, {"n": 0, "items": []})
    picked = []
    for x in new:
        if len(picked) >= MAX_SALES or dn["n"] + len(picked) >= SUR_DAY: break
        it = str(x[1].get("i")).lower()
        if it in dn["items"] or any(str(y[1].get("i")).lower() == it for y in picked): seen[x[3]] = now; continue
        picked.append(x)
    if dn["n"] + len(picked) >= SUR_DAY:
        for x in new: seen[x[3]] = now          # the day is full: the rest go to the daily wrap, not tomorrow's posts
    note_surprises(data_dir, new, hiw, now)
    picked = [x for x, held in zip(picked, still_held(data_dir, [x[1] for x in picked], now)) if not held]     # posted once its head start is over
    for p, r, who, key, why in picked:
        dn["n"] += 1; dn["items"].append(str(r.get("i")).lower())
        seen[key] = now
        q = int(r.get("q") or 1)
        where = spot(r)
        it = board.get(r.get("i"))
        words = r.get("_words") or ""
        line = f'**{plain(shown(r.get("i")), 64)}**' + (f" ({plain(words, 40)})" if words else "") + (f" ×{q}" if q > 1 else "") + f" sold for **{meso(p)}** {coin()}"
        if why == "above" and it:
            base = float(r.get("_ref") or it["typ"])
            line += f" · {round(p / q / base, 1)}x what {'copies like it' if words else 'clean copies'} sell for, {mz(int(base))}"
        if why == "record" and hiw.get(str(r.get("i"))): line += f" · the highest we had seen was {mz(int(hiw[str(r.get('i'))]))}"
        if why == "first": line += " · the first sale of it our scanners have seen"
        line += f"\nGot one? [List it]({SITE}/market.html?w={wl()}&ref={ref('list')}#new={q_(r.get('i'))})"
        emb = {"title": SUR_TITLE[why], "description": line, "color": GOLD,
               "fields": [{"name": "Seller", "value": plain(r.get("s"), 24), "inline": True},
                          {"name": "Spot", "value": where.strip() or "?", "inline": True},
                          {"name": "Caught by", "value": plain(who, 24), "inline": True}],
               "url": board_link("sale", r.get("i"), r.get("s"), p, sold=True, t=now)}
        ic = icon_url(r.get("i"))
        if ic: emb["thumbnail"] = {"url": ic}
        post("big_sales", embeds=[emb])
    # every trusted sale raises its item's high, posted or not, so the next record is measured against the true high
    for p, r, who, key, when in sold_today:
        u = p / max(1, int(r.get("q") or 1)); k = str(r.get("i"))
        hiw[k] = max(hiw.get(k, 0), u)
    cutoff = now - 4 * 86400
    st["sales_seen"] = {k: v for k, v in seen.items() if v >= cutoff}
    st["sales_hi"] = hiw
    st["sales_days"] = days
    st["sales_mark"] = latest
    save(state_path, st)


def trusted_sales(data_dir):
    """Every sold row the sales job trusts: watcher shop scans, seen by two parties (or the crew or the partner), one per
    seller, item and price. -> [(price, row, who, when)]"""
    docs = list(scan_docs(data_dir)); seen_by = {}
    for who, d in docs:
        if "chat" in str(d.get("src", "")): continue
        for r in d["rows"]:
            seen_by.setdefault(f'{str(r.get("s")).lower()}|{str(r.get("i")).lower()}|{r.get("p")}', set()).add(who)
    partner = partner_names(data_dir); out = {}
    for who, d in docs:
        if not str(d.get("src", "")).startswith("watcher") or "chat" in str(d.get("src", "")): continue
        club = who in ("Maya", "Jack", "Matt", "Jimmy") or str(who).lower() in partner
        for r in d["rows"]:
            if not r.get("so") or r.get("k") == "b" or "cut off" in str(r.get("i") or ""): continue
            p = int(r.get("p") or 0)
            if p <= 0: continue
            k = f'{str(r.get("s")).lower()}|{str(r.get("i")).lower()}|{p}'
            if not club and len(seen_by.get(k, ())) < 2: continue
            when = int(r.get("ss") or r.get("t") or 0)
            if k not in out or when < out[k][3]: out[k] = (p, r, who, when)
    return list(out.values())


# The wrap goes out without "Biggest movers, 24h" for now. WRAP_MOVERS=1 brings that part back.
WRAP_MOVERS = os.environ.get("WRAP_MOVERS") == "1"

def job_wrap(data_dir, state_path):
    """The daily wrap, one post per world after 1 AM Eastern for the day before: the top sales, the biggest movers (when
    they are on), how many sales our scanners caught and who caught the most. The live channel only gets surprises; this is the rest."""
    st = load(state_path, {})
    nowet = datetime.datetime.now(ET)
    if nowet.hour < 1: return
    day = (nowet - datetime.timedelta(days=1)).date()
    if st.get("wrap_day") == str(day): return
    if not st.get("wrap_day"):                   # first run: start with today's wrap tomorrow, no post for a partial day
        st["wrap_day"] = str(day); save(state_path, st); return
    start = int(datetime.datetime.combine(day, datetime.time(0), ET).timestamp()); end = start + 86400
    board = {r.get("item"): r for r in (load(os.path.join(data_dir, "summary-" + WORLD.lower() + ".json" if WORLD else "summary.json"), {}).get("rows") or []) if isinstance(r, dict)}
    def sane(p, r):
        it = board.get(r.get("i")); u = p / max(1, int(r.get("q") or 1))
        if not firm(it): return p >= FIRST_MIN and r.get("i") in board
        sure = it.get("equip") and isinstance(r.get("x"), dict) and r["x"].get("_ok")
        return u <= it["typ"] * 8 or sure                       # the live posts' misread guard
    sold = [x for x in trusted_sales(data_dir) if start <= x[3] < end and sane(x[0], x[1])]
    # how busy the day was: every scanner's sold rows, one per seller, item and price (not only the ones two saw)
    caught = {}
    for who, d in scan_docs(data_dir):
        if not str(d.get("src", "")).startswith("watcher") or "chat" in str(d.get("src", "")): continue
        for r in d["rows"]:
            when = int(r.get("ss") or r.get("t") or 0)
            if r.get("so") and r.get("k") != "b" and start <= when < end:
                caught.setdefault(f'{str(r.get("s")).lower()}|{str(r.get("i")).lower()}|{r.get("p")}', who)
    if not sold:
        st["wrap_day"] = str(day); save(state_path, st); return
    sold.sort(key=lambda x: -x[0])
    by = {}
    for who in caught.values(): by[who] = by.get(who, 0) + 1
    topw = sorted(by.items(), key=lambda x: -x[1])
    lines = [f"**{len(caught):,}** sales caught by **{len(by)}** scanner{'s' if len(by) != 1 else ''}" + (f" · most by **{plain(topw[0][0], 24)}** ({topw[0][1]:,})" if topw else "")]
    top = []; names = set()
    for p, r, who, when in sold:
        if str(r.get("i")) in names: continue
        names.add(str(r.get("i"))); q = int(r.get("q") or 1)
        # a scrolled or rolled equip says so, so a +12 ATT Steel Slain at 10.8M doesn't read as the item's price (Dec 5 2026)
        it = board.get(r.get("i")) or {}
        kind, words = copy_kind(r, it) if it.get("equip") else ("", "")
        tag = f" ({plain(words, 32)})" if words else " (clean)" if kind == "plain" else ""
        top.append(f"{len(top) + 1}. [{plain(shown(r.get('i')), 48)}]({board_link("wrap", r.get('i'), r.get('s'), p, sold=True)}){tag} " + (f"×{q} " if q > 1 else "") + f"**{meso(p)}**")
        if len(top) >= 5: break
    mv = []
    for it in board.values() if WRAP_MOVERS else []:
        m = (it.get("mv") or [None])[0]
        if firm(it) and (it.get("salesN") or 0) >= 10 and isinstance(m, (int, float)) and abs(m) >= 0.1: mv.append((abs(m), m, it))
    mv.sort(key=lambda x: -x[0])
    movers = [f"{'▲' if m > 0 else '▼'} {plain(shown(it['item']), 40)} {pct(m)} to {mz(int(it['typ']))}" for _, m, it in mv[:3]]
    fields = [{"name": "Top sales", "value": "\n".join(top)[:1024], "inline": False}]
    if movers: fields.append({"name": "Biggest movers, 24h", "value": "\n".join(movers)[:1024], "inline": False})
    emb = {"title": f"{WORLD or 'Windia'} daily wrap · {day.strftime('%b %-d')}", "description": "\n".join(lines), "color": GOLD, "fields": fields,
           "footer": {"text": "Scan while you shop and your name lands here · maplefm.gg/contribute.html"}}
    if post("big_sales", embeds=[emb]):
        st["wrap_day"] = str(day); save(state_path, st)


def item_slug(name):
    """The item page address, the same rule as tools/itempages.py slug()."""
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from itempages import slug
        return slug(str(name or ""))
    except Exception:
        return re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")

# ---------------------------------------------------------------- ranks
def totals(ranks):
    out = {}
    for who, days in (ranks.get("who") or {}).items():
        k = who.lower()
        o = out.setdefault(k, {"name": who, "sales": 0, "rows": 0})
        if who[:1].isupper() and not o["name"][:1].isupper(): o["name"] = who
        for a in days.values():
            o["sales"] += a[0]; o["rows"] += a[2]
    board = sorted(out.values(), key=lambda w: (-w["sales"], -w["rows"], w["name"].lower()))
    for i, w in enumerate(board): w["rank"] = i + 1
    return board

def job_ranks(ranks_path, state_path):
    st = load(state_path, {})
    ranks = load(ranks_path, {})
    board = totals(ranks)
    streams = {str(n).lower() for n in (ranks.get("stream") or [])}
    worlds = {str(n).lower(): str(x) for n, x in (ranks.get("world") or {}).items()}
    old = st.get("ranks") or {}
    first = not old
    events, crown = [], None
    # sales caught never go down by themselves: a lower count, or a name that left, means the ranks were corrected (one
    # scanner under two names). Whoever moves up then did nothing new, so no place is announced on that run
    have = {w["name"].lower(): w["sales"] for w in board}
    fixed = any(have.get(n, -1) < (o.get("sales") or 0) for n, o in old.items())
    for w in board:
        o = old.get(w["name"].lower())
        if first or not o: continue
        # a scanner with no linked account shows as Guest-1a2b: nobody to cheer, so no post until they link (Dec 5 2026)
        if re.match(r"^Guest(-[0-9a-f]{4})?$", w["name"], re.I): continue
        t0, t1 = tier(o["sales"]), tier(w["sales"])
        if t1 != t0 and w["sales"] > o["sales"]:
            events.append((w, f'reached **{t1}** with {meso(w["sales"])} sales caught'))
        if w["rank"] <= 10 < o["rank"] and not fixed:
            events.append((w, f'broke into the top 10 at #{w["rank"]}'))
        if w["rank"] == 1 and o["rank"] != 1 and not fixed:
            crown = w
    if crown:
        events.insert(0, (crown, "takes the Crown, most sales caught of anyone <:crown:1563401437218734160>"))
    # one embed per person, with their character picture when classicrank.com has one
    embeds = []
    for w, what in events[:10]:
        emb = {"title": plain(w["name"], 24), "description": what, "color": PURPLE, "url": f"{SITE}/contribute.html#gatherer"}
        if w["name"].lower() not in streams:
            ph = photo_of(w["name"], worlds.get(w["name"].lower()) or "windia")
            if ph: emb["thumbnail"] = {"url": ph}
        embeds.append(emb)
    if embeds:
        post("ranks", embeds=embeds)
    st["ranks"] = {w["name"].lower(): {"sales": w["sales"], "rank": w["rank"]} for w in board}
    save(state_path, st)

# ---------------------------------------------------------------- market close
def pct(x):
    return f"{x * 100:+.1f}%"

def rose_fell_up(rep):
    """Green or red for a Market Close post without the index: more items rose than fell that day (report.json
    market.rose / market.fell, every priced item), else the old lists as a last resort."""
    m = rep.get("market") or {}
    if isinstance(m.get("rose"), int) and isinstance(m.get("fell"), int): return m["rose"] >= m["fell"]
    return len(rep.get("gainers") or []) >= len(rep.get("losers") or [])


def day_words(day):
    """2026-12-24 as "Thu, Dec 24", never broken over two lines; anything else stays as it is"""
    try: d = datetime.date.fromisoformat(str(day))
    except ValueError: return str(day)
    return f"{d.strftime('%a, %b')} {d.day}".replace(" ", "\u00a0")


def job_report(report_path, state_path, pdf_path=""):
    st = load(state_path, {})
    rep = load(report_path, {})
    day = rep.get("day")
    if not day or st.get("report_day") == day:
        return
    m, s = rep.get("market") or {}, rep.get("stats") or {}
    # CF-054 (Dec 22 2026): the chained index is withdrawn until its method is fixed. It shows only where report.json says
    # index_shown: true, so a file made before the change (no mark) shows none either. The colour then follows how many
    # items rose and fell that day, not the gainers and losers lists, which both stop at 8
    idx_on = rep.get("index_shown") is True and m.get("value") is not None
    up = (m.get("chg") or 0) >= 0 if idx_on else rose_fell_up(rep)
    big_icon = None
    fields = ([{"name": "FM index", "value": f'{m.get("value", 0):.2f} ({pct(m.get("chg") or 0)})', "inline": True}] if idx_on else []) + [
              # report.json marks sales whose quantity wasn't read ("unread"); their price counts for one, so the total is a
              # floor: "at least" right before the amount, and the count of such sales apart
              {"name": "Sales recorded", "value": f'{s.get("sales", 0):,} for {"at least " if s.get("unread") and rep.get("unread_counts") is True else ""}{mz(s.get("volume"))}'
               + (f'\nQuantity unknown for {s["unread"]:,} sale{"" if s["unread"] == 1 else "s"}' if s.get("unread") and rep.get("unread_counts") is True else ""), "inline": True},
              {"name": "Listings", "value": f'{s.get("listings", 0):,} across {s.get("items", 0):,} items', "inline": True}]
    g = ", ".join(f'{plain(x["item"], 48)} {pct(x["chg"])}' for x in (rep.get("gainers") or [])[:4])
    l = ", ".join(f'{plain(x["item"], 48)} {pct(x["chg"])}' for x in (rep.get("losers") or [])[:4])
    if g: fields.append({"name": "Gainers", "value": g[:1000], "inline": False})
    if l: fields.append({"name": "Losers", "value": l[:1000], "inline": False})
    b = rep.get("biggest_sale") or {}
    if b.get("item"):
        fields.append({"name": "Biggest sale", "value": f'{plain(b["item"], 64)}{stack_note(b, rep)} for {mz(b.get("price"))}' + (f' by {plain(b["seller"], 24)}' if b.get("seller") else ""), "inline": False})
        big_icon = icon_url(b.get("item"))
    cats = [c for c in (rep.get("categories") or []) if c.get("value")] if idx_on else []
    if cats:
        fields.append({"name": "Categories", "value": " · ".join(f'{c["name"]} {pct(c.get("chg") or 0)}' for c in cats)[:1000], "inline": False})
    # the report counts Windia only (tools/report.py leaves every Zenith file out), so the post says so
    emb = {"title": f"Windia market close · {day_words(day)}", "color": GREEN if up else RED, "fields": fields,
           **({"thumbnail": {"url": big_icon}} if big_icon else {}),
           "url": f"{SITE}/report.html?ref={ref('close')}", "footer": {"text": "Counts only part of the sales our scanners saw, not market totals. Full report at maplefm.gg/report.html"}}
    # the day's report as a PDF (tools/reportpdf.py), attached when it was made and fits; the post goes out either way
    pdf = b""
    try:
        if pdf_path and os.path.isfile(pdf_path) and 1000 < os.path.getsize(pdf_path) < 8 * 1024 * 1024: pdf = open(pdf_path, "rb").read()
        elif pdf_path: print("market close: no PDF to attach", pdf_path)
    except Exception as e: print("market close pdf", e)
    sent = post_files("market_close", [(f"club-fm-market-close-{day}.pdf", pdf)], [emb]) if pdf else False
    if sent or post("market_close", embeds=[emb]):
        st["report_day"] = day
        save(state_path, st)

# ---------------------------------------------------------------- coverage
def job_coverage(data_dir, state_path):
    st = load(state_path, {})
    # the day being closed, the same rule as the market report: a run before noon closes the day before
    nowet = datetime.datetime.now(ET)
    today = (nowet.date() - datetime.timedelta(days=1 if nowet.hour < 12 else 0)).isoformat()
    if st.get("coverage_day") == today:
        return
    spots, by, shops, sales = set(), {}, set(), 0
    for who, d in scan_docs(data_dir):
        if "chat" in str(d.get("src", "")): continue
        try: at = datetime.datetime.fromisoformat(d["at"]).timestamp()
        except Exception: continue
        for r in d["rows"]:
            if et_day(r.get("t") or at) != today: continue
            room = str(r.get("r") or "")
            if room.startswith("FM") and room[2:].isdigit() and r.get("c"):
                spots.add((room, r["c"]))
                by.setdefault(who, set()).add((room, r["c"]))
            shops.add(f'{r.get("s")}|{d["at"]}')
            if r.get("so") and r.get("k") != "b": sales += 1
    if not shops:
        return
    total = ROOMS * CHANNELS
    rooms = {}
    for r, c in spots: rooms[r] = rooms.get(r, 0) + 1
    top = sorted(by.items(), key=lambda kv: -len(kv[1]))[:8]
    desc = (f"**{len(spots)} of {total}** FM spots scanned ({len(spots) * 100 // total}%), "
            f"{len(shops):,} shops read, {sales:,} sales caught, {len(by)} scanner{'s' if len(by) != 1 else ''}.")
    fields = []
    if top:
        fields.append({"name": "Scanners", "value": "\n".join(f'{plain(w, 24)} · {len(s)} spots' for w, s in top)[:1000], "inline": True})
    if rooms:
        gaps = [f"FM{n}" for n in range(1, ROOMS + 1) if rooms.get(f"FM{n}", 0) < CHANNELS // 4]
        best = sorted(rooms.items(), key=lambda kv: -kv[1])[:6]
        fields.append({"name": "Most covered", "value": "\n".join(f'{r} · {n}/{CHANNELS} ch' for r, n in best), "inline": True})
        if len(gaps) > 12:
            fields.append({"name": "Needs scanning", "value": f"{len(gaps)} of {ROOMS} rooms barely touched. Open FM Watcher and pick any room.", "inline": False})
        elif gaps:
            fields.append({"name": "Needs scanning", "value": ", ".join(gaps)[:1000], "inline": False})
    if post("coverage", embeds=[{"title": f"Coverage · {today}", "description": desc, "color": BLUE, "fields": fields,
                                 "url": f"{SITE}/contribute.html"}]):
        st["coverage_day"] = today
        save(state_path, st)

# ---------------------------------------------------------------- news
QUIET = re.compile(r"\b(earn|pay|payout|payouts|paid|credit|credits|budget|rate|paypal|money|fund|price floor|cap)\b", re.I)
# behind-the-scenes work stays out of the public updates: the Reddit watch, Ko-fi and supporter thank-yous, outreach,
# owner alerts and DMs, scheduled jobs and the Worker
_PRIVATE_WORDS = re.compile(r"\b(reddit|ko-?fi|supporters?|tiers?|outreach|whispers?|dms?|owner|admins?|alerts?|scheduled|schedule|cron|dispatch|worker|watchdog|stat check|stats? report|partner|the club|api access|speed watch|fact check|smoke)\b", re.I)

# people's names stay out too; they are kept here only as hashes so the public repo never spells them
_PRIVATE_NAMES = {'a1840631abf6', '3f7a4e57eaa3', '0e484982a843'}
class _Private:
    def search(self, s):
        s = str(s or "")
        if _PRIVATE_WORDS.search(s): return True
        return any(hashlib.sha256(("clubfm:" + w.lower()).encode()).hexdigest()[:12] in _PRIVATE_NAMES for w in re.findall(r"[A-Za-z]+", s))
PRIVATE = _Private()

def plain_change(subj):
    """A commit title as a visitor would read it: no file names, code words or brackets, one short line."""
    t = re.sub(r"\([^)]*\)", "", subj)                                  # brackets hold the technical part
    t = re.sub(r"\b\S*[/_.]\S*\b", "", t)                                # paths, file names, dotted names
    t = re.sub(r"\b[a-z]+[A-Z]\w*\b", "", t)                             # camelCase identifiers
    t = re.sub(r"^\s*FM Watcher\s*:\s*", "", t)                          # the release post already says which watcher
    t = re.sub(r"\s+(and|or|with|the)\s*$", "", t)                       # a removed file name can leave a dangling word
    t = re.sub(r"\s*[:;]\s*$", "", re.sub(r"\s{2,}", " ", t)).strip(" ,.-")
    t = re.sub(r"\s+([,.;:])", r"\1", t)                                 # "weapons , also" left by a removed word
    # never cut mid-word (the Ko-fi draft of Nov 29 2026 ended lines on "widt" and "off the h"): a long title keeps
    # its whole parts up to the last comma or colon that fits
    if len(t) > 140:
        cut = max(t.rfind(", ", 0, 140), t.rfind(": ", 0, 140), t.rfind("; ", 0, 140))
        t = t[:cut] if cut > 40 else t[:t.rfind(" ", 0, 140)]
        t = t.rstrip(" ,:;")
    return t[:1].upper() + t[1:] if t else ""

# --- the daily site note (repaired Dec 14 2026) ---------------------------------------------------------------
# What went wrong: the note found "what changed" from one saved commit id. The Dec 3 history rewrite gave every commit
# a new id, so the saved one stopped existing, git refused the range, and the job printed the error and ended as a
# success. For ten days it posted nothing and nothing noticed.
# What is different now:
#   1. The bookmark is a commit id, its time, and the record of the last note Discord accepted. When the id is gone
#      the time of the last accepted note decides where to start, so a history rewrite cannot blind it again.
#   2. Changes found that way are a backlog, not today's news. They are held for a person and never posted by a
#      scheduled run. The catchup job posts them, once, and only when started by hand.
#   3. Before sending, the intent to send is saved. A run that finds an unfinished intent does not send again: it
#      cannot know whether the last one arrived, so it holds that batch and says so.
#   4. Every run ends in exactly one named outcome, and only "delivered" and "skipped" are successes.
NEWS_OUTCOMES = {"delivered": 0, "skipped": 0, "collected": 0, "held": 0, "undetermined": 2, "failed": 3, "uncertain": 4, "unsaved": 5}
NEWS_MAX_AGE_DAYS = 21      # the furthest back a recovery ever looks
NEWS_BOT_PREFIXES = ("merge", "live pump", "price inbox", "scanner ranks", "icon shards", "startup timing", "maple news state", "site updates state")

def _utcnow(): return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def _git(*a):
    return subprocess.run(["git", *a], capture_output=True, text=True)

def news_load(state_path):
    """(state, note): note is "ok", "missing" or "corrupt". A file that cannot be read is kept beside the new one."""
    if not os.path.exists(state_path): return {}, "missing"
    try:
        st = json.load(open(state_path, encoding="utf-8"))
        if not isinstance(st, dict): raise ValueError("shape")
        for k in ("pending", "pending_pages", "week", "runs"):
            if k in st and not isinstance(st[k], list): raise ValueError(k)
        if not st: return {}, "missing"            # the workflow starts a first run from an empty object
        return st, "ok"
    except Exception:
        try: os.replace(state_path, state_path + ".corrupt")
        except Exception: pass
        return {}, "corrupt"

def news_clean(lines):
    """Held text is filtered again every time it is used, so a rule added later also covers what was saved earlier."""
    out, seen = [], set()
    for x in lines or []:
        x = str(x or "").strip()
        if not x or QUIET.search(x) or PRIVATE.search(x) or x.lower() in seen: continue
        seen.add(x.lower()); out.append(x)
    return out

def news_range(st, now=None):
    """Where to read changes from: (mode, git arguments, anchor).
    bookmark   the saved commit still exists and leads to HEAD: read from it, as always.
    recovered  it does not: read by time, from the last note Discord accepted (or the bookmark's own saved time, or the
               last day a note was recorded as posted). Never more than NEWS_MAX_AGE_DAYS back.
    baseline   nothing trustworthy to start from: start at HEAD and collect nothing."""
    sha = str(st.get("news_sha") or "")
    if re.fullmatch(r"[0-9a-f]{7,40}", sha) and _git("cat-file", "-e", sha + "^{commit}").returncode == 0 \
       and _git("merge-base", "--is-ancestor", sha, "HEAD").returncode == 0:
        return "bookmark", [sha + "..HEAD"], None
    anchor = None
    for cand in ((st.get("last_delivery") or {}).get("at"), st.get("news_at")):
        if isinstance(cand, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", cand): anchor = cand; break
    if not anchor:
        days = [w.get("day") for w in (st.get("week") or []) if isinstance(w, dict) and re.fullmatch(r"\d{4}-\d\d-\d\d", str(w.get("day") or ""))]
        if days:      # a day is only recorded after its note was accepted; start from the end of that Eastern day
            d = datetime.datetime.strptime(max(days), "%Y-%m-%d").replace(tzinfo=ET) + datetime.timedelta(days=1)
            anchor = d.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    if not anchor: return "baseline", None, None
    now = now or datetime.datetime.now(datetime.timezone.utc)
    floor = (now - datetime.timedelta(days=NEWS_MAX_AGE_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    if anchor < floor: anchor = floor
    return "recovered", ["--since=" + anchor, "HEAD"], anchor

def news_collect(st, rng=None):
    """(mode, anchor, releases, changes, pages) from git, or raises when the changes cannot be determined."""
    if rng: mode, args, anchor = "bookmark", [rng], None
    else: mode, args, anchor = news_range(st)
    if mode == "baseline": return mode, None, [], [], []
    r = _git("log", "--reverse", "--format=%H%x1f%s%x1f%b%x1e", "--no-merges", *args)
    if r.returncode != 0: raise RuntimeError("git log exit %d" % r.returncode)
    commits = []
    for rec in r.stdout.split("\x1e"):
        parts = rec.strip("\n").split("\x1f")
        if len(parts) < 2 or not parts[0].strip(): continue
        sha, subj = parts[0].strip(), parts[1].strip()
        # the daily rebuild is "item pages: daily refresh"; a real change titled "Item pages: ..." is news
        if subj.lower().startswith(NEWS_BOT_PREFIXES) or subj.startswith("item pages"): continue
        files = _git("show", "--name-only", "--format=", sha).stdout.split()
        # a watcher release always gets its post; its text comes from the release notes, not the commit line
        if "download/version.json" in files: commits.append((sha, "", files)); continue
        if QUIET.search(subj): continue        # contributor pay never goes out automatically
        if PRIVATE.search(subj): continue      # the Reddit watch and other private tooling never go out
        commits.append((sha, subj, files))
    rel = [c for c in commits if "download/version.json" in c[2]]
    # only what visitors can see: pages, styles and the board's own script, never the Worker, bots or tools
    sitec = [c for c in commits if c not in rel and any((f.endswith((".html", ".css", ".js")) and not f.startswith(("worker/", "bot/", "tools/", ".github/"))) for f in c[2])]
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import siteshots
    pages = []
    for c in sitec:
        for pg in siteshots.pages_for(c[2]):
            if pg not in pages: pages.append(pg)
    return mode, anchor, rel, [x for x in (plain_change(c[1]) for c in sitec) if x], pages

def news_persist(state_path, st):
    """Saves the state and, in the workflow, pushes it to the private data repository (NEWS_PERSIST names the script
    that does). False when it could not be made durable."""
    save(state_path, st)
    cmd = os.environ.get("NEWS_PERSIST")
    if not cmd: return True
    try: return subprocess.run([cmd], timeout=300).returncode == 0
    except Exception: return False

def news_record(st, job, slot, t0, status, intended, verified, evidence=None, error=None, retries=0):
    """One run record, kept with the state (the last 40). Nothing in it is private: no addresses, no names."""
    now = _utcnow()
    try: dur = int((datetime.datetime.strptime(now, "%Y-%m-%dT%H:%M:%SZ") - datetime.datetime.strptime(t0, "%Y-%m-%dT%H:%M:%SZ")).total_seconds() * 1000)
    except Exception: dur = 0
    n = 1 + sum(1 for r in (st.get("runs") or []) if isinstance(r, dict) and r.get("job") == job and r.get("slot") == slot)
    rec = {"job": job, "slot": slot, "run_id": f"{job}:{slot}:{n}", "attempt": n, "started": t0, "finished": now, "duration_ms": dur,
           "status": status, "intended": intended, "verified": verified, "evidence": evidence or {}, "error": error, "retries": retries,
           "commit": (os.environ.get("GITHUB_SHA") or "")[:12], "intervention": status in ("undetermined", "failed", "uncertain", "unsaved", "held")}
    st["runs"] = ([r for r in (st.get("runs") or []) if isinstance(r, dict)] + [rec])[-40:]
    print(f"RESULT {job} {status}: {verified}")
    return rec

def news_hold(st, changes, pages, reason, since=None):
    """Moves changes into the held backlog. Held changes are never posted by a scheduled run."""
    h = st.get("held") if isinstance(st.get("held"), dict) else {}
    allc = news_clean(list(h.get("changes") or []) + list(changes or []))
    pg = list(h.get("pages") or [])
    for x in pages or []:
        if x not in pg: pg.append(x)
    st["held"] = {"changes": allc[-40:], "total": int(h.get("total") or 0) + len(news_clean(changes)), "pages": pg[:10],
                  "since": h.get("since") or since, "found": h.get("found") or _utcnow(),
                  "reasons": sorted(set(list(h.get("reasons") or []) + [reason]))}

def deliver(st, state_path, job, slot, t0, changes, pages, title=None, more=0):
    """Sends one note, once. Returns the outcome name."""
    intended = f"post {min(len(changes), 12)} of {len(changes) + more} site changes to the site updates channel"
    batch = hashlib.sha256(json.dumps([title, changes[:12], more]).encode()).hexdigest()[:16]
    tries = dict(st.get("attempts") or {}) if isinstance(st.get("attempts"), dict) else {}
    tries = {k: v for k, v in tries.items() if k == slot}
    if tries.get(slot, 0) >= 3:
        news_record(st, job, slot, t0, "failed", intended, "gave up: three failed sends for this slot already", {"batch": batch}, "retries_exhausted", tries.get(slot, 0))
        news_persist(state_path, st); return "failed"
    st["attempts"] = {slot: tries.get(slot, 0) + 1}
    st["sending"] = {"job": job, "slot": slot, "batch": batch, "at": _utcnow(), "changes": changes[:40], "pages": pages[:10]}
    if not news_persist(state_path, st):
        st.pop("sending", None)
        news_record(st, job, slot, t0, "failed", intended, "nothing sent: the intent to send could not be saved first", {"batch": batch}, "state_not_saved")
        save(state_path, st); return "failed"
    global LAST
    LAST = {}
    sent = digest_post(st, changes, pages, title, more)
    ev = {"batch": batch, "count": min(len(changes), 12), "more": more, "discord": {k: v for k, v in LAST.items() if k in ("status", "id", "channel", "at", "code")}}
    if sent and LAST.get("status") == "delivered" and LAST.get("id"):
        st["last_delivery"] = {"slot": slot, "job": job, "at": _utcnow(), "id": LAST["id"], "count": ev["count"], "batch": batch}
        st.pop("sending", None); st.pop("attempts", None)
        # what was sent leaves its queue in the same save as the proof of delivery, so the two can never disagree
        if job == "site-updates-catchup": st.pop("held", None)
        else:
            day = datetime.datetime.now(ET).date().isoformat()
            st["week"] = ([w for w in (st.get("week") or []) if isinstance(w, dict)] + [{"day": day, "changes": changes[:12], "pages": pages[:3]}])[-14:]
            st["pending"], st["pending_pages"] = [], []
        news_record(st, job, slot, t0, "delivered", intended, "Discord accepted the note and returned its message id", ev, None, tries.get(slot, 0))
        if not news_persist(state_path, st):
            # the unfinished intent is still in the saved copy, so the next run holds this batch and cannot repeat it
            print(f"RESULT {job} unsaved: delivered, but the record of it could not be saved")
            return "unsaved"
        return "delivered"
    if LAST.get("status") == "uncertain" or (sent and not LAST.get("id")):
        # no clear answer: leave the intent in place. The next run will hold this batch and not send it again.
        news_record(st, job, slot, t0, "uncertain", intended, "no clear answer from Discord: it may or may not have arrived", ev, "delivery_uncertain", tries.get(slot, 0))
        news_persist(state_path, st); return "uncertain"
    st.pop("sending", None)
    news_record(st, job, slot, t0, "failed", intended, "Discord refused the note, or there is nowhere to send it: nothing was posted", ev, "delivery_failed", tries.get(slot, 0))
    news_persist(state_path, st); return "failed"

def job_news(state_path, rng=None, digest=False, catchup=False):
    """Watcher releases post at once. Site changes are collected and go out as one plain daily note, so the
    channel says 'the site is being worked on' without reading like a commit log. Returns the outcome name."""
    t0 = _utcnow()
    job = "site-updates-catchup" if catchup else "site-updates" if digest else "site-updates-collect"
    day = datetime.datetime.now(ET).date().isoformat()
    slot = day if (digest or catchup) else t0[:13]
    st, note = news_load(state_path)
    st["pending"] = news_clean(st.get("pending")); st["pending_pages"] = [x for x in (st.get("pending_pages") or []) if isinstance(x, str)]
    if isinstance(st.get("held"), dict): st["held"]["changes"] = news_clean(st["held"].get("changes"))
    # an intent with no outcome: the last run stopped between sending and saving. Never send that batch again.
    unfinished = st.pop("sending", None) if isinstance(st.get("sending"), dict) else None
    if unfinished:
        gone = {str(x).lower() for x in unfinished.get("changes") or []}
        st["pending"] = [x for x in st["pending"] if x.lower() not in gone]
        news_hold(st, unfinished.get("changes"), unfinished.get("pages"), "delivery_uncertain")
    try:
        mode, anchor, rel, site, pages_new = news_collect(st, rng)
    except Exception as e:
        news_record(st, job, slot, t0, "undetermined", "read what changed on the site since the last note", "could not read the changes: nothing collected, nothing posted, bookmark left where it was", {"state": note}, "changes_undetermined")
        print("git log", type(e).__name__, str(e)[:80])
        news_persist(state_path, st); return "undetermined"
    head = _git("rev-parse", "HEAD").stdout.strip()
    try: ver = json.load(open("download/version.json")).get("version")
    except Exception: ver = None
    if mode != "bookmark":
        # a recovery or a first run: what turned up is backlog, and a watcher release in it is old news
        if st["pending"] or site: news_hold(st, st["pending"] + site, st["pending_pages"] + pages_new, "state_" + note if mode == "baseline" and note != "ok" else "bookmark_missing", anchor)
        st["pending"], st["pending_pages"] = [], []
        if ver: st["rel_ver"] = ver
    else:
        if rel and ver and st.get("rel_ver") != ver:
            try: notes = str(json.load(open("download/version.json")).get("notes") or "")
            except Exception: notes = ""
            if QUIET.search(notes) or PRIVATE.search(notes): notes = ""
            if post("site", embeds=[{"title": f"FM Watcher {ver or ''} is out".strip(), "color": GOLD,
                                     "description": ("Running watchers update themselves within 15 minutes, nothing to do.\n" + notes)[:1500],
                                     "url": f"{SITE}/contribute.html"}]) or LAST.get("status") == "uncertain":
                st["rel_ver"] = ver
        pages = list(st["pending_pages"])
        for pg in pages_new:
            if pg not in pages: pages.append(pg)
        heldnow = {x.lower() for x in ((st.get("held") or {}).get("changes") or [])} if isinstance(st.get("held"), dict) else set()
        st["pending"] = [x for x in news_clean(st["pending"] + site) if x.lower() not in heldnow][-30:]   # what is held is never queued again
        st["pending_pages"] = pages[:10]
    if head:
        st["news_sha"] = head
        t = _git("log", "-1", "--format=%cI", head).stdout.strip()
        try: st["news_at"] = datetime.datetime.fromisoformat(t).astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        except Exception: pass
    held = st.get("held") if isinstance(st.get("held"), dict) else None
    ev = {"mode": mode, "state": note, "pending": len(st["pending"]), "held": len((held or {}).get("changes") or []), "anchor": anchor}

    if catchup:
        if not held or not held.get("changes"):
            news_record(st, job, slot, t0, "skipped", "post the held backlog", "nothing is held", ev)
            news_persist(state_path, st); return "skipped"
        if (st.get("last_delivery") or {}).get("slot") == "catchup:" + str(held.get("found")):
            news_record(st, job, slot, t0, "skipped", "post the held backlog", "this backlog was already posted", ev)
            news_persist(state_path, st); return "skipped"
        ch = held["changes"]; more = max(0, int(held.get("total") or len(ch)) - 12)
        since = str(held.get("since") or "")[:10]
        title = "What changed on the site lately" if not since else "What changed on the site since " + datetime.datetime.strptime(since, "%Y-%m-%d").strftime("%b %-d")
        return deliver(st, state_path, job, "catchup:" + str(held.get("found")), t0, ch, list(held.get("pages") or []), title, more)

    if not digest:
        news_record(st, job, slot, t0, "held" if unfinished else "collected", "read what changed on the site since the last note",
                    "an unfinished send was found and its batch is held, not resent" if unfinished else f"{len(st['pending'])} waiting for the daily note, {ev['held']} held", ev)
        return "collected" if news_persist(state_path, st) else "unsaved"

    kofi_week(st)
    if unfinished:
        news_record(st, job, slot, t0, "uncertain", "post the day's site changes", "the last send has no recorded outcome: its batch is held for a person and was not sent again", ev, "delivery_uncertain")
        news_persist(state_path, st); return "uncertain"
    if (st.get("last_delivery") or {}).get("slot") == slot:
        news_record(st, job, slot, t0, "skipped", "post the day's site changes", "today's note already went out; anything newer waits for tomorrow", ev)
        news_persist(state_path, st); return "skipped"
    if not st["pending"]:
        news_record(st, job, slot, t0, "held" if (mode != "bookmark" and ev["held"]) else "skipped", "post the day's site changes",
                    f"nothing new to post; {ev['held']} older changes are held for review" if ev["held"] else "nothing changed that visitors can see", ev)
        news_persist(state_path, st); return "skipped"
    return deliver(st, state_path, job, slot, t0, list(st["pending"]), list(st["pending_pages"]))

def news_preview(state_path):
    """Prints what the daily note and the held backlog would say. Sends nothing and saves nothing."""
    st, note = news_load(state_path) if os.path.exists(state_path) else ({}, "missing")
    held = st.get("held") if isinstance(st.get("held"), dict) else {}
    ch = news_clean(held.get("changes")); more = max(0, int(held.get("total") or len(ch)) - 12)
    since = str(held.get("since") or "")[:10]
    title = "What changed on the site lately" if not since else "What changed on the site since " + datetime.datetime.strptime(since, "%Y-%m-%d").strftime("%b %-d")
    print(json.dumps({"state": note, "daily_note": digest_embed(news_clean(st.get("pending"))) if news_clean(st.get("pending")) else None,
                      "held_backlog": digest_embed(ch, title, more) if ch else None, "held_total": int(held.get("total") or len(ch)),
                      "held_reasons": held.get("reasons") or []}, indent=1, ensure_ascii=False))

SHOTS = os.environ.get("SHOTS_DIR", "")

def post_files(kind, files, embeds, once=False):
    """a webhook post with several pictures; each embed shows its own with attachment://name"""
    global LAST
    url = hooks().get(kind)
    if not url:
        LAST = {"status": "failed", "code": "no_destination"}; return False
    b = "----clubfm" + str(int(time.time() * 1000))
    body = (f"--{b}\r\nContent-Disposition: form-data; name=\"payload_json\"\r\nContent-Type: application/json\r\n\r\n"
            + json.dumps({"allowed_mentions": {"parse": []}, "embeds": embeds[:10]}) + "\r\n").encode()
    for i, (fname, png) in enumerate(files[:10]):
        ct = "application/pdf" if fname.endswith(".pdf") else "image/png"
        body += (f"--{b}\r\nContent-Disposition: form-data; name=\"files[{i}]\"; filename=\"{fname}\"\r\nContent-Type: {ct}\r\n\r\n").encode() + png + b"\r\n"
    body += f"--{b}--\r\n".encode()
    req = urllib.request.Request(url + "?wait=true", body, {"Content-Type": "multipart/form-data; boundary=" + b, "User-Agent": "maplefm.gg"})
    for i in range(3):
        try:
            _delivered(urllib.request.urlopen(req, timeout=60).read()); return True
        except urllib.error.HTTPError as e:
            if e.code == 429:
                LAST = {"status": "failed", "code": 429}; time.sleep(2 + i * 3); continue
            LAST = {"status": "uncertain" if e.code >= 500 else "failed", "code": e.code}
            print("discord", kind, e.code, e.read()[:200]); return False
        except Exception as e:
            LAST = {"status": "uncertain", "code": type(e).__name__}
            # nobody answered the door: it can't have arrived
            if isinstance(getattr(e, "reason", None), (ConnectionRefusedError, socket.gaierror)): LAST["unsent"] = True
            else: LOST.append(kind)
            print("discord", kind, type(e).__name__)
            if once: return False
            time.sleep(2)
    return False

def digest_embed(pending, title=None, more=0):
    lines = ["• " + x for x in pending[:12]]
    if more > 0: lines.append(f"and {more} smaller change{'s' if more != 1 else ''}")
    return {"title": title or "What changed on the site today", "color": PURPLE, "url": SITE, "description": "\n".join(lines)[:1500]}

def digest_post(st, pending, pages, title=None, more=0):
    """The day's site changes as one post: the list, then a before and now picture of up to three pages that
    changed. Without a browser (or the shots folder) it is the list alone. Sent once: see deliver()."""
    import siteshots
    day = datetime.datetime.now(ET).date().isoformat()
    emb = digest_embed(pending, title, more)
    files, embeds = [], [emb]
    if SHOTS and pages:
        try:
            shots = siteshots.shoot(pages[:3])
            for name, png in shots.items():
                before = siteshots.latest(SHOTS, name, day)
                siteshots.keep(SHOTS, day, name, png)
                label = siteshots.PAGES[name][1]
                fn = f"{name}-{day}.png"
                files.append((fn, siteshots.before_after(before, png, label + " · " + day)))
                e = {"color": PURPLE, "title": label, "url": SITE + siteshots.PAGES[name][0], "image": {"url": "attachment://" + fn}}
                if len(embeds) == 1 and "image" not in emb: emb["image"] = e["image"]; emb.setdefault("fields", []).append({"name": "Pictured", "value": label, "inline": True})
                else: embeds.append(e)
        except Exception as e:
            print("shots", e)
    return post_files("site", files, embeds, once=True) if files else post("site", embeds=embeds, once=True)

def kofi_week(st):
    """Sunday's digest also leaves the week's update for Ko-fi in the shots folder: one picture of the pages that
    changed and the text. The Worker sends both to the owner to approve; nothing goes on Ko-fi by itself."""
    import siteshots
    now = datetime.datetime.now(ET)
    day = now.date().isoformat()
    if now.weekday() != 6 or not SHOTS or st.get("kofi_week") == day: return
    week = st.get("week") or []
    if not week: return
    shots, seenp = [], set()
    for w in reversed(week):
        for pg in w.get("pages") or []:
            f = os.path.join(SHOTS, w["day"], pg + ".png")
            if pg not in seenp and os.path.exists(f):
                seenp.add(pg); shots.append((siteshots.PAGES[pg][1], open(f, "rb").read()))
    changes = []
    for w in week:
        for c in [x for x in (w.get("changes") or []) if not PRIVATE.search(x) and not QUIET.search(x)]:
            if c.lower() not in {x.lower() for x in changes}: changes.append(c)
    start = (now.date() - datetime.timedelta(days=6)).strftime("%b %d").replace(" 0", " ")
    title = "Club FM this week: " + start + " to " + now.strftime("%b %d").replace(" 0", " ")
    text = ("Here's what changed on maplefm.gg this week, thanks to everyone scanning and supporting.\n\n"
            + "\n".join(f"{i + 1}. {c}" for i, c in enumerate(changes[:10]))
            + "\n\nEvery update with pictures is in #site-updates on the Club FM Discord.")
    png = siteshots.grid(shots, title) if shots else None
    if png: open(os.path.join(SHOTS, "kofi-week.png"), "wb").write(png)
    json.dump({"day": day, "title": title, "text": text, "png": bool(png)}, open(os.path.join(SHOTS, "kofi-week.json"), "w"))
    st["kofi_week"] = day
    st["week"] = []

# ---------------------------------------------------------------- mega deals
# The private #mega-deals channel gets the same flips the board's deal alert shows club members: a listing from
# the last few minutes, at least 25% under the item's typical price (an equip: under its own line), any size of flip
# on an item that sold 3+ times in the last week. More than 85% under is a misread or a spot holder and
# is skipped. Typical prices come from data/summary.json, which the board itself builds. One post per listing.
# Owner, Nov 29 2026: no mesos floor, any listing 25% or more under its typical (an equip: under its own line) posts.
# The flip must still be positive after the 5% fast-sale cut; PING_CAP and ITEM_CAP keep the channel from flooding.
DEAL_MIN, DEAL_OFF, DEAL_FAST, DEAL_WIN = 1, hold.DEAL_OFF, 0.05, hold.WIN_S     # 25% under, 12 minutes: worker/src/hold.js
PING_CAP = 12   # Mega Deals pings one scanner's catches can trigger per day
# Discord only pings a deal worth the trip (owner, Dec 1 2026, a stopgap until the new pricing sets the bar): at least
# 10,000 mesos of flip and 25% under typical. Smaller deals still go to the deal feed the board's Mega Deals tab
# reads, marked ping false, and never count toward the item or scanner caps.
PING_FLIP_MIN = 10000
ITEM_CAP = 3    # Mega Deals posts one item can get per day, all sellers together
ITEM_BEAT = 2   # ... and after those, only one with this many times the profit of the item's best post that day
EXTRA_DAYS = 35 # ... how long the record of those extra posts is kept
ONE_SET = re.compile(r"(throwing stars?|throwing knives|^wooden top)$", re.I)

def each_price(docs):
    """The scans with the price of one in "p", as the board's prices are: a shop row holds what the whole bundle costs, which
    stays in "ask". A set of stars or knives is one thing, however many are in it."""
    def one(r):
        q, p = int(r.get("q") or 1), int(r.get("p") or 0)
        if q <= 1: return r
        return dict(r, q=1, ask=p) if ONE_SET.search(str(r.get("i") or "")) else dict(r, p=max(1, round(p / q)), ask=p)
    return [(who, dict(d, rows=[one(r) for r in d["rows"]])) for who, d in docs]


def who_caught(docs, d):
    """The scanner whose watcher saw this exact listing, for the Caught by field."""
    s, p = str(d.get("s") or "").lower(), int(d.get("p") or 0)
    for who, doc in docs:
        for r in doc["rows"]:
            if str(r.get("s") or "").lower() == s and int(r.get("p") or 0) == p and r.get("x"): return who
    return "the board"

MEGA_WORD = {"sm": "smega", "m": "megaphone", "im": "item megaphone"}

def _gnorm(x):
    g = re.sub(r"\s+", " ", str(x or "").lower().strip(" ,"))
    # a copy's own line and the board's grade table name the same grades differently (Nov 30 2026: a failed Emerald
    # Earrings, "1 of 5 slots used, 0 passed", posted at 33K against a 75K line while the table had 8K from 18 sales)
    if re.match(r"\d+ of \d+ slots used, 0 passed", g) or g == "slots used, no gain": return "slots used, no gain"
    if g in ("clean, base stats", "base stats", "clean"): return "clean"
    return g.replace("clean, ", "").replace("clean ", "").strip(" ,")


def line_held(it, d):
    """A roll deal is held when its line's typical is over 1.5x what the board's own grade table says that grade sells
    for (3+ sales). Nov 28 2026: Emerald Earrings "+1 crit damage" deals claimed 870K and 445K lines while the grade table
    had 150K from 5 to 8 sales; scrolled copies had leaked into the line and five deals promised +887K to +988K flips."""
    g = _gnorm(d.get("grade"))
    if not g: return False
    best = None
    for row in (it.get("lad") or []):
        if not isinstance(row, (list, tuple)) or len(row) < 2: continue
        for e in row[1] or []:
            if isinstance(e, (list, tuple)) and len(e) >= 6 and _gnorm(e[0]) == g and (best is None or (e[5] or 0) > best[1]):
                best = (float(e[4] or 0), int(e[5] or 0))
    return bool(best and best[1] >= 3 and best[0] > 0 and float(d.get("typ") or 0) > 1.5 * best[0])


def at_base(k, x, b):
    """A copy's stat as its price line has it: a drop's own small wobble on HP, MP or avoid (20 HP rolling 22) is no line of
    its own, so it counts as the base. The same rule as wobble() in assets/board.js; tests/quick-deals.py holds them together."""
    v = x.get(k, 0)
    return b if k in ("HP", "MP", "AVOID") and b > 0 and x.get(k + "_b", b) == b and abs(v - b) <= max(1, math.ceil(b * 0.12)) else v


def lines_of(it, x):
    """The item's priced lines this copy's stats equal (hl, with the bases in hb): one when there is no doubt."""
    base = it.get("hb")
    if not isinstance(base, dict) or not isinstance(x, dict): return []
    return [e for e in it.get("hl") or [] if len(e) > 4 and e[1] == x.get("SLOTS") and e[2] == x.get("UP")
            and all(at_base(k, x, b) == (e[3] or {}).get(k, b) for k, b in base.items())]


def resale(typ, u, s, others, now):
    """What a deal bought at u may bring each, or None when nothing fresh says so (Dec 26 2026). 5% under typical, but no more
    than the cheapest other shop asks now (seen in the last 2 hours, just under it), and no more than what a quarter of the
    other sellers took or less in the last day, one vote a seller, when 3 or more sold. Neither known: no estimate.
    others: {(seller, price, sold): time} of the same item, for equipment of the same line."""
    asks, by = [], {}
    for (sl, p, so), t in others.items():
        if sl == s or p <= 0: continue
        if so: by.setdefault(sl, []).append(p)
        elif p >= u and now - t <= 7200 and others.get((sl, p, True), 0) < t: asks.append(p)
    votes = sorted(statistics.median(v) for v in by.values())
    low = votes[int((len(votes) - 1) / 4 + 0.5)] if len(votes) >= 3 else None
    if not asks and low is None: return None
    return min([typ * (1 - DEAL_FAST)] + ([min(asks) * 0.99] if asks else []) + ([low] if low is not None else []))


def who_is(s):
    """One seller, however the letters were read (Seller, SelIer): the same folding as holdSeller in worker/src/hold.js."""
    s = str(s or "").lower().replace("rn", "m").replace("vv", "w")
    return s.replace("l", "i").replace("|", "i").replace("t", "f").replace("v", "w")


class BySeller(dict):
    """A record whose keys begin with the seller ("seller|item" and so on), found again however a scan read the seller's letters:
    the same listing read as SelIer once and Seller the next time is not posted twice. n: the parts after the seller.
    A key stays as it was read, the newest spelling only, so what else reads the file (tools/dealcheck.py) sees no change."""
    def __init__(self, d, n): self.n, self.at = n, {}; super().__init__(); [self.__setitem__(k, v) for k, v in d.items()]
    def fold(self, k): s, *rest = str(k).rsplit("|", self.n); return "|".join([who_is(s)] + rest)
    def __setitem__(self, k, v):
        f = self.fold(k); self.pop(self.at.get(f), None); self.at[f] = k; super().__setitem__(k, v)
    def __contains__(self, k): return self.fold(k) in self.at
    def get(self, k, d=None): k = self.at.get(self.fold(k)); return d if k is None else super().get(k, d)
    def setdefault(self, k, d=None):
        if k not in self: self[k] = d
        return self.get(k)


class Others:
    """The shop rows of the last day, item by item, for resale(). Only from scanners who may call a deal: what can't make one
    can't take one away either."""
    def __init__(self, now): self.now, self.rows, self.last, self.pools = now, {}, {}, {}

    def add(self, r):
        t = int(r.get("t") or 0)
        if r.get("k") == "b" or r.get("spot") or not r.get("s") or self.now - t > 86400: return
        s = who_is(r["s"]); self.rows.setdefault(r.get("i"), []).append((s, t, r)); self.last[s] = max(self.last.get(s, 0), t)

    def pool(self, it, line):
        """{(seller, price, sold): (time, places)} of one item, for equipment of one line."""
        k = (it["item"], line)
        if k not in self.pools:
            pool, read = {}, {}
            for s, t, r in self.rows.get(it["item"], []):
                if line is not None:
                    fit = lines_of(it, r.get("x"))
                    if len(fit) != 1 or fit[0][4].get("k") != line: continue
                c = (s, int(r.get("p") or 0), bool(r.get("so"))); was = pool.get(c, (0, set())); pool[c] = (max(was[0], t), was[1] | {(r.get("r"), r.get("c"))})
                if not c[2]: read[s] = max(read.get(s, 0), t)
            # an ask counts as last read: gone when the shop was read again without it (the board's rule, 65 minutes), and an old
            # price is over once the same seller's item was read at another. Rows within 5 minutes are one look at one shop
            self.pools[k] = {c: v for c, v in pool.items() if c[2] or (self.last[c[0]] - v[0] <= 3900 and read[c[0]] - v[0] <= 300)}
        return self.pools[k]

    def back(self, it, line, typ, u, s, place):
        """line: for equipment, the copy's own; only copies of the same one are compared. None: the item has no lines. The same
        price in the same room and channel under nearly the same name is this very copy, its seller's name misread. A room holds
        many shops: under another name it is a neighbour, and a rival."""
        s = who_is(s)
        def same(c, at): return not c[2] and c[1] == u and all(place) and place in at and difflib.SequenceMatcher(None, s, c[0]).ratio() >= 0.7
        return resale(typ, u, s, {c: t for c, (t, at) in self.pool(it, line).items() if not same(c, at)}, self.now)


def quick_rolls(it, rows, sold, now):
    """Equipment deals the board hasn't been rebuilt for yet (Dec 22 2026). The board prices each copy's own line and
    lists the deals on it (rd), but only when it is rebuilt, so an equipment deal reached members 6 minutes after its scan
    on average. This holds a new listing against the same lines, saved with the last board (hl: price, slots left, scrolls
    passed, stats), and gives back entries in rd's shape for the same checks. It answers only when there is no doubt: an
    exact read by the partner or a checked FM Watcher read, slots and passed scrolls read, and every stat that can tell
    this item's lines apart (hb, with its base; at_base) equal to exactly one line. Anything else waits for the board, as before.
    rows: this item's fresh open shop rows as (scanner, row, exact)."""
    base, out = it.get("hb"), []
    if not isinstance(base, dict): return out
    typ = float(it.get("typ") or 0)
    for who, r, exact in rows:
        x, u, t = r.get("x"), int(r.get("p") or 0), int(r.get("t") or 0)
        if not exact or not isinstance(x, dict) or int(r.get("q") or 1) != 1 or u <= 0 or not 0 <= now - t <= DEAL_WIN: continue
        if not isinstance(x.get("SLOTS"), int) or not isinstance(x.get("UP"), int) or "g" in x or x.get("_dropped"): continue
        if not x.get("_ok") and not x["SLOTS"] and not x["UP"] and not any(x.get(k) for k in x if k not in ("SLOTS", "UP") and not str(k).startswith("_")): continue   # an unread popup, not a ruined copy (inbox.py blank_slots)
        if u < typ * 0.08: continue                                      # the board's own floor (floorOf): a misread price
        s = str(r.get("s") or "").lower()
        if not s or s == str(who).lower() or sold.get((s, r.get("i"), u), 0) >= t - 60: continue
        # a stat with no line in the popup is 0 where the item doesn't come with it, and a missed read where it does
        if any(not isinstance(x.get(k, None if b else 0), int) for k, b in base.items()): continue
        fit = lines_of(it, x)
        if len(fit) != 1: continue
        price, left, up, _, m = fit[0]
        out.append({"s": r.get("s"), "p": u, "q": 1, "g": m.get("g"), "slots": left, "up": up, "line": m.get("k"), "typ": price, "n": m.get("n"),
                    "who": m.get("who"), "grade": m.get("grade"), "by": who, "t": t, "r": r.get("r"), "c": r.get("c"), "quick": 1})
    return out


# When a deal's 10 minutes start (owner, Dec 22 2026: from the successful post). The rules are in worker/src/hold.js; this
# job only does what they say (tools/hold.py) and writes down what happened, one entry a deal in the deal feed:
#   start   when the listing's protection began. Nothing is posted later than 12 minutes after it (WIN_S), however
#           recently the listing was seen again.
#   sent    when members had it: Discord's own answer in Windia, the Worker's receipt in the other worlds (tools/zflush.py).
#   maybe   no clear answer: it may have arrived, so it is never sent twice, never counted as sent, and held as if it had.
#   tries   refused or no connection: not posted. Tried again by the next runs, DEAL_TRIES times at most, inside the 12
#           minutes. After that members keep it in their Mega Deals tab and no late post goes out.
#   oid, until   queued for another world's channel, and the last moment the Worker may post it.
# TAB_LAG: a small deal gets no post, only the members' tab, which has it within two minutes.
DEAL_TRIES, TAB_LAG = 40, 120

def job_deals(data_dir, summary_path, state_path):
    feed_path = os.path.join(os.path.dirname(state_path) or ".", "discord_dealfeed" + ("_" + WORLD.lower() if WORLD else "") + ".json")
    box_path = os.environ.get("DISCORD_OUTBOX") if WORLD else None
    if hold.journal(feed_path, [state_path, box_path], back=True): print("deals: the record was taken from the journal")
    st = load(state_path, {})
    seen = BySeller(st.get("deals_seen") or {}, 2)
    now = int(time.time())
    summ = load(summary_path, {})
    rows = {r["item"]: r for r in (summ.get("rows") or []) if isinstance(r, dict) and r.get("item")}
    if not rows: return
    # who may call a deal: scanners the board trusts (50+ sales caught, a stream, or the crew), and no more than
    # PING_CAP pings per scanner per day, so a flood of made-up asks under fresh shop names can't drain the channel
    trust = {str(w.get("name") or "").lower() for w in (summ.get("who") or []) if isinstance(w, dict) and (w.get("stream") or w.get("club") or int(w.get("sales") or 0) >= 50)}
    # quick_rolls answers for the board, which counts a scanner's sales over its own 7 days
    steady = {str(w.get("name") or "").lower() for w in (summ.get("who") or []) if isinstance(w, dict) and (w.get("stream") or w.get("club") or int(w.get("week") or 0) >= 50)}
    pinged = st.get("deals_by") or {}
    day = et_day(now)      # the daily limits are an Eastern day's (they were a UTC day's, so they started again at 7 PM Eastern)
    # the owner's partner is off the ladder (data/pay.json unpaid_tags) but scans for the club: trusted like the crew
    try: unpaid_tags = {str(t)[:4] for t in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "pay.json"))).get("unpaid_tags") or []}
    except Exception: unpaid_tags = set()
    for w0, d0 in scan_docs(data_dir):
        if str(d0.get("inbox") or "").replace("fast-", "")[:4] in unpaid_tags: trust.add(str(w0).lower())
    partner = partner_names(data_dir)
    def may_ping(who):
        k = f"{day}|{str(who).lower()}"
        # the partner has no daily cap (owner, Dec 1 2026): he is the main scanner and never paid, and his 12th deal at
        # 01:53 UTC left Mega Deals silent for the rest of the day
        if str(who).lower() in partner: return True
        return str(who).lower() in trust and pinged.get(k, 0) < PING_CAP
    # everyone asking for each item in the last day: a price 3+ other sellers also ask is the going rate, not a deal
    asks, docs, chats, fresh, sold = {}, [], [], {}, {}
    others = Others(now)
    for who, d in each_price(scan_docs(data_dir)):
        src = str(d.get("src", ""))
        # megaphones read off a stream count like a scanner's chat read: one more reader of the same post
        if src in ("watcher-chat", "stream-chat"): chats.append((who, d)); continue
        if not src.startswith("watcher"): continue
        docs.append((who, d))
        exact = str(who).lower() in partner
        for r in d["rows"]:
            if exact or str(who).lower() in trust: others.add(r)
            if r.get("so") and now - int(r.get("t") or 0) <= 86400:
                k = (str(r.get("s")).lower(), r.get("i"), int(r.get("p") or 0)); sold[k] = max(sold.get(k, 0), int(r.get("t") or 0))
            if r.get("so") or r.get("k") == "b" or now - int(r.get("t") or 0) > 86400: continue
            if now - int(r.get("t") or 0) <= DEAL_WIN and not r.get("spot") and isinstance(r.get("x"), dict):
                fresh.setdefault(r.get("i"), []).append((who, r, exact or (bool(r["x"].get("_ok")) and str(who).lower() in steady)))
            asks.setdefault(str(r.get("i")), {})[str(r.get("s")).lower()] = int(r.get("p") or 0)
    # trade chat sell posts count too: the seller's name is all anyone needs to whisper. Only when the name is sure:
    # the same seller has a shop we read exactly, or two scanners read the post with the same spelling
    sellers = {str(r.get("s")).lower() for _, d in docs for r in d["rows"] if r.get("s")}
    seenby = {}
    for who, d in chats:
        for r in d["rows"]:
            if r.get("k") == "b": continue
            seenby.setdefault((str(r.get("s")), str(r.get("i")), int(r.get("p") or 0)), set()).add(str(who).lower())
    chat_docs = []
    for who, d in chats:
        rows2 = [dict(r, chat=1) for r in d["rows"] if r.get("k") != "b" and not r.get("ns") and (str(r.get("s")).lower() in sellers or len(seenby.get((str(r.get("s")), str(r.get("i")), int(r.get("p") or 0)), ())) >= 2)]
        if rows2: chat_docs.append((who, dict(d, rows=rows2)))
    hot, weak = [], {}                                                    # weak: found, but with no estimate or no profit left
    for who, d in docs + chat_docs:
        for r in d["rows"]:
            t = int(r.get("t") or 0)
            if r.get("so") or r.get("k") == "b" or r.get("spot") or now - t > DEAL_WIN or "cut off" in str(r.get("i") or ""): continue
            it = rows.get(r.get("i"))
            if not firm(it): continue
            if it.get("equip"): continue                                   # equips are judged by roll below, never by name
            if it.get("nc") and int(r.get("q") or 1) > 1: continue         # the board's price may be a whole bundle's, this one is one piece's
            if it.get("basis") not in ("24h", "3d"): continue              # a typical that rests on 3+ sales in 3 days
            tw = [str(w).lower() for w in (it.get("typWho") or [])]
            if not tw or not may_ping(who): continue                       # a trusted price and a trusted caller
            if len(tw) == 1 and tw[0] == str(who).lower() and tw[0] not in partner: continue   # the one person who set the price can't also call the deal (the partner can)
            u, q, typ = int(r.get("p") or 0), int(r.get("q") or 1), float(it["typ"])
            if u <= 0: continue
            off = 1 - u / typ
            flip = (typ * (1 - DEAL_FAST) - u) * q
            if off < DEAL_OFF or off > 0.85 or flip < DEAL_MIN: continue
            near = [x for sl, x in asks.get(str(r.get("i")), {}).items() if sl != str(r.get("s")).lower() and x > 0 and abs(math.log(x / u)) < math.log(1.25)]
            if len(near) >= 3: continue
            key = f'{str(r.get("s")).lower()}|{str(r.get("i")).lower()}|{u}'
            if key in seen: continue
            b = others.back(it, None, typ, u, r.get("s"), (r.get("r"), r.get("c")))
            if b is None or (b - u) * q < DEAL_MIN: weak[key] = "noest" if b is None else "noprofit"; continue
            hot.append(((b - u) * q, off, r, it, who, key))
    # Equips: the board prices each roll from its own sales (two or more in two weeks) and lists the listings whose
    # stats were read and sit well under that. A 10 ATT Work Gloves at 11M against 15M for that roll is a ping;
    # a Work Gloves nobody hovered is not, whatever the price. New listings are held against the same lines at once.
    for it in rows.values():
        had = set()
        for d in (it.get("rd") or []) + (quick_rolls(it, fresh[it["item"]], sold, now) if it.get("equip") and it["item"] in fresh else []):
            if not isinstance(d, dict): continue
            t = int(d.get("t") or 0) // 1000 if int(d.get("t") or 0) > 10**11 else int(d.get("t") or 0)
            if now - t > DEAL_WIN: continue
            u, q, typ = int(d.get("p") or 0), int(d.get("q") or 1), float(d.get("typ") or 0)
            if u <= 0 or typ <= 0: continue
            off = 1 - u / typ
            flip = (typ * (1 - DEAL_FAST) - u) * q
            if off < DEAL_OFF or off > 0.85 or flip < DEAL_MIN: continue
            if line_held(it, d): continue                                  # the line disagrees with the board's own grade price
            key = f'{str(d.get("s")).lower()}|{str(it.get("item")).lower()}|{u}'
            if key in seen or key in had: continue
            had.add(key)
            rw = [str(w).lower() for w in (d.get("who") or [])]
            by = str(d.get("by") or "")
            if not rw or not may_ping(by): continue
            if len(rw) == 1 and rw[0] == by.lower() and rw[0] not in partner: continue   # same person priced the roll and caught the deal (the partner can)
            g = d.get("g") if isinstance(d.get("g"), (int, float)) else 0
            roll = (f'{d.get("k")} {d.get("v")}' if d.get("k") and d.get("v") is not None else ("average roll" if not g else "roll"))
            roll += f' ({"+" if g > 0 else ""}{int(g)})' if g else ""
            if d.get("slots") is not None: roll += f', {int(d["slots"])} slots left'
            if d.get("grade"): roll = str(d["grade"])[:60]          # the copy's own line ("clean, +1 crit rate"), priced from its own sales
            b = others.back(it, d.get("line") or "?", typ, u, d.get("s"), (d.get("r"), d.get("c")))
            if b is None or (b - u) * q < DEAL_MIN: weak[key] = "noest" if b is None else "noprofit"; continue
            flip = (b - u) * q
            r = {"i": it["item"], "s": d.get("s"), "p": u, "ask": int(d.get("ask") or u), "q": q, "r": d.get("r"), "c": d.get("c"), "t": t, "x": True, "roll": roll, "rolln": int(d.get("n") or 0), "line": bool(d.get("line"))}
            hot.append((flip, off, r, dict(it, typ=typ), d.get("by") or who_caught(docs, d), key))
    hot.sort(key=lambda x: -x[0])
    # Repeats: the fast lane runs this every 15 seconds, so "one per item per run" let one seller's three copies of an
    # item post in 18 seconds and a repriced listing post again. Now one post per seller and item a day, again only
    # when the price drops another 25% or more, and at most ITEM_CAP posts per item a day across all sellers.
    last = BySeller(st.get("deals_last") or {}, 1)
    per_item = st.get("deals_item") or {}
    # why a deal found was not posted, kept a day so the counts add up (tools/dealcheck.py): repeat (this seller's item was
    # posted today), cap (the item's posts for the day), late (its 12 minutes were over)
    skips = st.get("deals_skip") or {}
    topped = st.get("deals_top") or {}      # the best profit posted for an item today
    extra = st.get("deals_extra") or []
    def repeat(r, flip):
        k2 = f'{str(r.get("s")).lower()}|{str(r.get("i")).lower()}'
        was = last.get(k2)
        if was and now - int(was[0]) < 86400 and int(r.get("p") or 0) > int(was[1]) * 0.75: return "repeat"
        ik = f'{day}|{str(r.get("i")).lower()}'
        # no best known (posts from before it was kept): the plain limit
        return "cap" if per_item.get(ik, 0) >= ITEM_CAP and not (topped.get(ik) and flip >= ITEM_BEAT * topped[ik]) else ""
    items_done = set()
    raw = load(feed_path, [])
    feed, was = (hold.deals(raw), hold.report(raw)) if isinstance(raw, list) else ([], None)
    before = json.dumps(feed)
    # what the feed says went out is never posted again, even if the state file missed it (a run cut off half way)
    for d in feed:
        if d.get("sent") or d.get("maybe") or d.get("oid"): seen.setdefault(str(d.get("key")), int(d.get("t") or now))
    # when each one's protection began, and whether there is still time to post it. No answer: nothing goes out this run
    try: plan = hold.ask("post", [{"s": r.get("s"), "i": r.get("i"), "p": int(r.get("ask") or r["p"]), "q": int(r.get("q") or 1), "t": int(r.get("t") or now), "line": "roll" in r} for _, _, r, *_ in hot], summ, raw, now)
    except Exception as e: print("deals: no answer from the hold policy, nothing posted:", e); hot, plan = [], []
    for (flip, off, r, it, who, key), when in zip(hot, plan):
        if key in seen: continue
        if not when["ok"]: skips.setdefault(key, [now, "late"]); continue
        why = repeat(r, flip)
        if flip < PING_FLIP_MIN:
            if not why:
                q0 = int(r.get("q") or 1)
                feed.append({"t": now, "key": key, "item": r.get("i"), "s": r.get("s"), "p": int(r["p"]), "q": q0, "where": spot(r).strip(), "flip": int(flip), "off": round(off, 3), "typ": int(it["typ"]), "roll": r.get("roll") or "", "by": who, "ping": False, "start": when["start"], "sent": now + TAB_LAG})
                if r.get("ask") and r["ask"] != r["p"]: feed[-1]["ask"] = r["ask"]
            else: skips[key] = [now, why]
            seen[key] = now; continue
        if len(items_done) >= 6 or str(r.get("i")).lower() in items_done: continue   # one ping per item per run
        if why: seen[key] = now; skips[key] = [now, why]; continue
        items_done.add(str(r.get("i")).lower())
        ik = f'{day}|{str(r.get("i")).lower()}'; pk = f"{day}|{str(who).lower()}"
        q = int(r.get("q") or 1)
        where = spot(r)
        roll = (f"\nSold {r['rolln']} in 14 days: **{plain(r['roll'], 60)}**, median {mz(int(it['typ']))}" if r.get("line")
                else f" · **{plain(r['roll'], 40)}**, typical for this grade from {r['rolln']} sales" if r.get("roll") else "")
        line = (f'**{plain(shown(r.get("i")), 64)}**' + (f" ×{q}" if q > 1 else "") + f" listed at **{meso(int(r['p']))}** {coin()}" + (" each" if q > 1 else "")
                + f"\nEst. profit before fees **{meso(int(flip))}** {coin()} · {int(round(off * 100))}% under " + ("its line" if r.get("line") else f"{'Sells for' if (it.get('v2') or {}).get('live') else 'typical'} {mz(int(it['typ']))}") + roll)
        mgw = MEGA_WORD.get(r.get("mg") or "") if r.get("chat") else None
        if r.get("chat"):
            where = (mgw.capitalize() if mgw else "Trade chat") + ((", CH " + str(int(r["c"]))) if str(r.get("c") or "").isdigit() else "")
            line += "\nPosted " + ("by " + mgw if mgw else "in trade chat") + ": whisper the seller in game."
        lid = link_code()
        emb = {"title": "Mega deal" + ((" by " + mgw) if mgw else " in trade chat" if r.get("chat") else ""), "description": line, "color": GREEN,
               "fields": [{"name": "Seller", "value": ("`" + plain(r.get("s"), 24) + "`") if r.get("chat") else plain(r.get("s"), 24), "inline": True},
                          {"name": "Spot", "value": where.strip() or "?", "inline": True},
                          {"name": "Caught by", "value": plain(who, 24), "inline": True}],
               "url": board_link("mega", r.get("i"), t=now, code=lid),
               "footer": {"text": "Profit: 5% under typical, or what other shops ask or got if that is less. Listed in the last 12 minutes; it may already be gone."}}
        ic = icon_url(r.get("i"))
        if ic: emb["thumbnail"] = {"url": ic}
        LAST.clear()
        done = post("mega_deals", embeds=[emb], thread=deal_title(shown(r.get("i")), int(r["p"]), q, flip), once=True, until=when["start"] + DEAL_WIN)
        how = "failed" if LAST.get("unsent") else LAST.get("status") or ("delivered" if done else "failed")
        # the public deal feed: the Worker reads it to DM Mega Deals holders watching the item
        e = next((x for x in feed if isinstance(x, dict) and x.get("tries") and seen.fold(x.get("key")) == seen.fold(key)), None)
        if e is None:
            e = {"t": now, "key": key, "item": r.get("i"), "s": r.get("s"), "p": int(r["p"]), "q": q, "where": where.strip(), "flip": int(flip), "off": round(off, 3), "typ": int(it["typ"]), "roll": r.get("roll") or "", "by": who}
            feed.append(e)
        e["start"], e["lid"] = when["start"], lid
        if how in ("failed", "uncertain"): e["why"] = str(LAST.get("code") or "")[:40]
        else: e.pop("why", None)
        if r.get("ask") and r["ask"] != r["p"]: e["ask"] = r["ask"]      # p is the price each here; the hold goes by the price asked
        e.setdefault("scan", int(r.get("t") or now))      # when a scanner read it: "sent" less this is the members' wait (tools/dealcheck.py)
        if how == "delivered": e["sent"] = int(time.time())
        elif how == "uncertain": e["maybe"] = int(time.time())
        elif how == "queued": e["oid"], e["until"] = LAST.get("id"), when["start"] + DEAL_WIN
        save(feed_path, hold.sign(feed, was, summ, int(time.time()), True)); hold.journal(feed_path, [box_path])     # written down post by post
        if how == "failed":
            e["tries"] = int(e.get("tries") or 0) + 1
            if e["tries"] < DEAL_TRIES: continue       # not seen yet: the next run tries again
        e.pop("tries", None)
        seen[key] = now
        last[f'{str(r.get("s")).lower()}|{str(r.get("i")).lower()}'] = [now, int(r.get("p") or 0)]
        # one past the limit, on record with its profit and the best before it (tools/dealcheck.py counts them)
        if per_item.get(ik, 0) >= ITEM_CAP and how != "failed": extra.append([now, str(r.get("i")), int(r["p"]), int(flip), int(topped.get(ik, 0))])
        if per_item.get(ik, 0) == 0 or ik in topped: topped[ik] = max(int(flip), topped.get(ik, 0))
        per_item[ik] = per_item.get(ik, 0) + 1; pinged[pk] = pinged.get(pk, 0) + 1
    done = hold.sign(feed, was, summ, int(time.time()), json.dumps(feed) != before)
    if done: save(feed_path, done)
    cutoff = now - 86400
    # looked at again on every run while the listing is fresh: another shop or sale may turn up. Posted later: no longer skipped
    for k, w in weak.items():
        if k not in seen: skips[k] = [now, w]
    for k in [k for k in skips if skips[k][1] in ("noest", "noprofit") and k in seen]: del skips[k]
    st["deals_seen"] = {k: v for k, v in seen.items() if v >= cutoff}
    st["deals_skip"] = {k: v for k, v in skips.items() if int(v[0]) >= cutoff}
    st.setdefault("deals_full", now)      # from here on the record above is whole (tools/dealcheck.py compares the two)
    st["deals_by"] = {k: v for k, v in pinged.items() if k.startswith(day)}
    st["deals_last"] = {k: v for k, v in last.items() if int(v[0]) >= cutoff}
    st["deals_item"] = {k: v for k, v in per_item.items() if k.startswith(day)}
    st["deals_top"] = {k: v for k, v in topped.items() if k.startswith(day)}
    st["deals_extra"] = [x for x in extra if int(x[0]) >= now - EXTRA_DAYS * 86400]
    save(state_path, st)
    hold.journal(feed_path, [state_path, box_path])

# ---------------------------------------------------------------- weekly digest
def job_weekly(report_path, ranks_path, state_path):
    """Sunday evening: the week on one card. Index and category moves over 7 days, the busiest items, the biggest
    sale, the scanners who caught the most this week, new supporters. Posts to the digest hook, else site-updates."""
    st = load(state_path, {})
    rep, ranks = load(report_path, {}), load(ranks_path, {})
    today = datetime.datetime.now(ET).date()
    wk = today.isoformat()
    if st.get("weekly") == wk or not rep.get("market"): return
    def week_chg(series):
        pts = [p for p in (series or []) if p and p[1]]
        if len(pts) < 2: return None
        ago = (today - datetime.timedelta(days=7)).isoformat()
        base = next((p[1] for p in pts if p[0] >= ago), pts[0][1])
        return pts[-1][1] / base - 1 if base else None
    m = rep["market"]; mc = week_chg(m.get("series"))
    idx_on = rep.get("index_shown") is True and m.get("value") is not None   # CF-054: see job_report
    fields = [{"name": "FM index, 7 days", "value": f'{m.get("value", 0):.2f} ({pct(mc)})' if mc is not None else f'{m.get("value", 0):.2f}', "inline": True}] if idx_on else []
    days = rep.get("days") or {}
    week_days = [d for d in days if d >= (today - datetime.timedelta(days=6)).isoformat()]
    sales = sum(int((days[d].get("stats") or {}).get("sales") or 0) for d in week_days)
    vol = sum(int((days[d].get("stats") or {}).get("volume") or 0) for d in week_days)
    floor = rep.get("unread_counts") is True and any((days[d].get("stats") or {}).get("unread") for d in week_days)
    # "at least" right before the amount, the count of sales with an unknown quantity apart; that count is itself a floor
    # when a day of the week was stored without it
    unk = sum(int((days[d].get("stats") or {}).get("unread") or 0) for d in week_days)
    unk_part = any("unread" not in (days[d].get("stats") or {}) or (days[d].get("stats") or {}).get("unread_days_missing") for d in week_days)
    unk_line = (f"\nQuantity unknown for {'at least ' if unk_part else ''}{unk:,} sale{'' if unk == 1 else 's'}" if unk else "\nQuantity unknown for some sales") if floor else ""
    if sales: fields.append({"name": "Sales recorded", "value": f"{sales:,} for {'at least ' if floor else ''}{vol / 1e6:,.0f}M meso{unk_line}", "inline": True})
    cats = [(c["name"], week_chg(c.get("series"))) for c in (rep.get("categories") or []) if c.get("series")] if idx_on else []
    cats = [(n, c) for n, c in cats if c is not None]
    if cats:
        up = max(cats, key=lambda x: x[1]); dn = min(cats, key=lambda x: x[1])
        fields.append({"name": "Categories", "value": f'Up most: {up[0]} {pct(up[1])} · Down most: {dn[0]} {pct(dn[1])}', "inline": False})
    big, big_day = None, None
    for d in week_days:
        b = (days[d].get("biggest_sale") or {})
        if b.get("price") and (not big or b["price"] > big["price"]): big, big_day = b, d
    if big: fields.append({"name": "Biggest sale of the week", "value": f'{plain(shown(big["item"]), 64)}{stack_note(big, rep)} for {mz(big["price"])}' + (f' by {plain(big["seller"], 24)}' if big.get("seller") else ""), "inline": False})
    # scanners: sales caught this week, from the ranks file's per-day tallies
    week_by, alias = {}, {"yinisera": "Yint"}   # one scanner under an older name, as the board folds them
    for who, dd in (ranks.get("who") or {}).items():
        n = sum(a[0] for d, a in dd.items() if d >= week_days[0]) if week_days else 0
        who = alias.get(str(who).lower(), who)
        if n: week_by[who] = week_by.get(who, 0) + n
    folded, shown_as = {}, {}
    for who, n in week_by.items():                          # AlkaidSC and alkaidsc are one scanner; keep the capitalized spelling
        k = str(who).lower(); folded[k] = folded.get(k, 0) + n
        if k not in shown_as or (str(who)[:1].isupper() and not shown_as[k][:1].isupper()): shown_as[k] = str(who)
    top = sorted(((shown_as[k], n) for k, n in folded.items()), key=lambda kv: -kv[1])[:5]
    if top: fields.append({"name": "Top scanners this week", "value": " · ".join(f'**{plain(w, 20)}** {n:,}' for w, n in top), "inline": False})
    try:
        sup = json.load(urllib.request.urlopen(urllib.request.Request(f"{WORKER}/public/supporters", headers={"User-Agent": "clubfm"}), timeout=20))
        names = [plain(x.get("ign") or "", 20) for x in (sup if isinstance(sup, list) else sup.get("supporters") or []) if x.get("ign")]
        if names: fields.append({"name": "Supporters on Ko-fi", "value": ", ".join(names[:12]) + (" and more" if len(names) > 12 else ""), "inline": False})
    except Exception: pass
    emb = {"title": f"The week on the Free Market · {wk}", "color": PURPLE, "fields": fields, "url": f"{SITE}/report.html?ref={ref('weekly')}",
           "description": "Prices come from sales our scanners saw. Run FM Watcher while you shop and your name lands on this card.",
           "footer": {"text": "Counts only part of the sales our scanners saw, not market totals. Full report at maplefm.gg/report.html · ranks at maplefm.gg"}}
    ic = icon_url(big["item"]) if big else None
    if ic: emb["thumbnail"] = {"url": ic}
    if post("digest" if hooks().get("digest") else "site", embeds=[emb]):
        st["weekly"] = wk; save(state_path, st)

def job_note(title, text, image=""):
    """A hand-written note to #site-updates, with an optional picture from the repository (NOTE_IMAGE)."""
    emb = {"title": title or "Club FM", "description": text.replace("\\n", "\n")[:3900], "color": PURPLE, "url": SITE}
    image = image or os.environ.get("NOTE_IMAGE", "")
    if image and os.path.isfile(image):
        fn = os.path.basename(image)
        emb["image"] = {"url": "attachment://" + fn}
        return post_files("site", [(fn, open(image, "rb").read())], [emb])
    post("site", embeds=[emb])

# ---------------------------------------------------------------- members' weekly market recap
# The recap goes out without "Rising" and "Falling" for now. MEMBERS_MOVERS=1 brings them back.
MEMBERS_MOVERS = os.environ.get("MEMBERS_MOVERS") == "1"

def job_members(summary_path, feed_path, state_path):
    """Sunday: the item-level week for members (signed-in site members hold the Members role): the best deals scanners
    caught, and the biggest movers by typical price over 7 days (when they are on). Nothing about contributor pay."""
    st = load(state_path, {})
    wk = datetime.datetime.now(ET).date().isoformat()
    if st.get("members_week") == wk: return
    sm = load(summary_path, {}); feed = load(feed_path, [])
    moves = []
    for r in (sm.get("rows") or []) if MEMBERS_MOVERS else []:
        if not isinstance(r, dict) or (r.get("salesN") or 0) < 8 or r.get("equip") or not firm(r): continue
        d = [x for x in (r.get("daily") or []) if x and x[1]]
        if len(d) < 4 or not d[0][1]: continue
        ch = d[-1][1] / d[0][1] - 1
        if abs(ch) >= 0.05: moves.append((ch, r))
    moves.sort(key=lambda x: x[0])
    def line(ch, r): return f"{plain(shown(r['item']), 48)} · {mz(int(r['typ']))} ({'+' if ch > 0 else ''}{int(round(ch * 100))}%)"
    up = [line(c, r) for c, r in reversed(moves[-5:]) if c > 0]
    dn = [line(c, r) for c, r in moves[:5] if c < 0]
    now = time.time(); week = [f for f in (feed if isinstance(feed, list) else []) if isinstance(f, dict) and f.get("t", 0) >= now - 7 * 86400]
    week.sort(key=lambda f: -(f.get("flip") or 0))
    best = [f"{plain(shown(f.get('item')), 40)} at {mz(int(f.get('p') or 0))} · {int(round((f.get('off') or 0) * 100))}% under, +{mz(int(f.get('flip') or 0))}" for f in week[:5]]
    fields = []
    if up: fields.append({"name": "Rising", "value": "\n".join(up)[:1000], "inline": False})
    if dn: fields.append({"name": "Falling", "value": "\n".join(dn)[:1000], "inline": False})
    if best: fields.append({"name": "Best deals caught", "value": "\n".join(best)[:1000], "inline": False})
    if not fields: return
    emb = {"title": "The week in the FM", "color": PURPLE, "fields": fields, "url": f"{SITE}/?w={wl()}&ref={ref('members')}",
           "description": ("Typical prices over the last 7 days from watched sales. " if up or dn else "") + "Every listing behind these is on the board for Mega Deals holders.",
           "footer": {"text": "Club FM · Mega Deals weekly recap"}}
    if post("mega_deals", embeds=[emb], thread="The week in the FM · " + wk):
        st["members_week"] = wk; save(state_path, st)

# ---------------------------------------------------------------- coverage map, every two hours
def post_file(kind, png, fname, embeds):
    """a webhook post with one picture attached; the embed shows it with attachment://fname. Keeps LAST like post()"""
    global LAST
    url = hooks().get(kind)
    if not url:
        LAST = {"status": "failed", "code": "no_destination"}; return False
    b = "----clubfm" + str(int(time.time() * 1000))
    payload = json.dumps({"allowed_mentions": {"parse": []}, "embeds": embeds[:10]})
    body = (f"--{b}\r\nContent-Disposition: form-data; name=\"payload_json\"\r\nContent-Type: application/json\r\n\r\n{payload}\r\n"
            f"--{b}\r\nContent-Disposition: form-data; name=\"files[0]\"; filename=\"{fname}\"\r\nContent-Type: image/png\r\n\r\n").encode() + png + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(url + "?wait=true", body, {"Content-Type": "multipart/form-data; boundary=" + b, "User-Agent": "maplefm.gg"})
    for i in range(3):
        try:
            _delivered(urllib.request.urlopen(req, timeout=30).read()); return True
        except urllib.error.HTTPError as e:
            if e.code == 429:
                LAST = {"status": "failed", "code": 429}; time.sleep(2 + i * 3); continue
            # a 5xx is Discord failing part way: the picture may still have landed
            LAST = {"status": "uncertain" if e.code >= 500 else "failed", "code": e.code}
            print("discord", kind, e.code, e.read()[:200]); return False
        except Exception as e:
            LAST = {"status": "uncertain", "code": type(e).__name__}
            if isinstance(getattr(e, "reason", None), (ConnectionRefusedError, socket.gaierror)): LAST["unsent"] = True
            else: LOST.append(kind)
            print("discord", kind, e); time.sleep(2)
    return False

COV_BANDS = [(30 * 60, (87, 242, 135), "last 30 min"), (2 * 3600, (46, 160, 98), "30 min to 2 h"), (None, (40, 80, 62), "earlier today")]
COV_EMPTY = (52, 54, 61)


def cov_band(age):
    """which shade a spot read this long ago gets: 0 last 30 minutes, 1 up to 2 hours, 2 earlier today"""
    for i, (lim, _, _) in enumerate(COV_BANDS):
        if lim is None or age <= lim: return i
    return len(COV_BANDS) - 1


def covmap_png(last, now, now_label):
    """FM rooms down the side, channels across, shaded by how long ago each spot was read today (last: spot -> time)."""
    from PIL import Image, ImageDraw, ImageFont
    cw, chh, left, top = 22, 22, 56, 44
    W, H = left + CHANNELS * cw + 12, top + ROOMS * chh + 64
    bg, ink, dim = (30, 31, 36), (235, 236, 240), (150, 152, 160)
    im = Image.new("RGB", (W, H), bg); d = ImageDraw.Draw(im)
    try:
        f = ImageFont.truetype("DejaVuSans-Bold.ttf", 12); fs = ImageFont.truetype("DejaVuSans.ttf", 11); ft = ImageFont.truetype("DejaVuSans-Bold.ttf", 14)
    except Exception:
        f = fs = ft = ImageFont.load_default()
    d.text((left, 10), "FM coverage  " + now_label, fill=ink, font=ft)
    for c in range(1, CHANNELS + 1):
        if c == 1 or c % 5 == 0: d.text((left + (c - 1) * cw + 4, top - 16), str(c), fill=dim, font=fs)
    n = [0] * (len(COV_BANDS) + 1)
    for r in range(1, ROOMS + 1):
        y = top + (r - 1) * chh
        d.text((8, y + 4), f"FM{r}", fill=ink, font=f)
        for c in range(1, CHANNELS + 1):
            t = last.get((f"FM{r}", c))
            b = cov_band(now - t) if t else len(COV_BANDS)
            n[b] += 1
            col = COV_BANDS[b][1] if b < len(COV_BANDS) else COV_EMPTY
            x = left + (c - 1) * cw + (2 if c > 20 else 0)
            d.rounded_rectangle([x + 1, y + 1, x + cw - 2, y + chh - 2], radius=4, fill=col)
    ly = top + ROOMS * chh + 12
    keys = [(b[1], b[2]) for b in COV_BANDS] + [(COV_EMPTY, "not today")]
    for i, (col, lab) in enumerate(keys):
        x = left + (i % 2) * 200; yy = ly + (i // 2) * 22
        d.rounded_rectangle([x, yy, x + 14, yy + 14], radius=3, fill=col); d.text((x + 20, yy), f"{lab}  ({n[i]})", fill=dim, font=fs)
    import io
    buf = io.BytesIO(); im.save(buf, "PNG", optimize=True); return buf.getvalue()

def job_covmap(data_dir, state_path):
    st = load(state_path, {})
    now = time.time()
    if now - (st.get("covmap_at") or 0) < 100 * 60: return
    today_s = datetime.datetime.now(ET).date().isoformat()
    last, by = {}, {}
    for who, d in scan_docs(data_dir):
        if "chat" in str(d.get("src", "")): continue
        try: at = datetime.datetime.fromisoformat(d["at"]).timestamp()
        except Exception: continue
        for r in d["rows"]:
            t = int(r.get("t") or at)
            if et_day(t) != today_s: continue
            room = str(r.get("r") or "")
            if not (room.startswith("FM") and room[2:].isdigit() and 1 <= int(room[2:]) <= ROOMS): continue
            try: c = int(r.get("c") or 0)
            except Exception: continue
            if not 1 <= c <= CHANNELS: continue
            last[(room, c)] = max(last.get((room, c), 0), t)
            if now - t <= 30 * 60: by.setdefault(who, set()).add((room, c))
    today = set(last)
    fresh = {k for k, t in last.items() if now - t <= 30 * 60}
    recent = {k for k, t in last.items() if now - t <= 2 * 3600}
    if not today: return
    total = ROOMS * CHANNELS
    label = datetime.datetime.now(ET).strftime("%b %d, %I:%M %p ET").replace(" 0", " ")
    try: png = covmap_png(last, now, label)
    except Exception as e: print("covmap image", e); return
    rooms = {}
    for r, c in today: rooms[r] = rooms.get(r, 0) + 1
    gaps = [f"FM{n}" for n in range(1, ROOMS + 1) if rooms.get(f"FM{n}", 0) < CHANNELS // 4]
    sp = lambda n: f"{n} spot" + ("" if n == 1 else "s")
    desc = (f"**{sp(len(fresh))}** read in the last 30 minutes, {len(recent)} in the last 2 hours, **{len(today)} of {total}** today ({len(today) * 100 // total}%).")
    fields = []
    top = sorted(by.items(), key=lambda kv: -len(kv[1]))[:6]
    if top: fields.append({"name": "Last 30 minutes", "value": "\n".join(f"{plain(w, 24)} · {sp(len(s))}" for w, s in top)[:1000], "inline": True})
    if gaps:
        if len(gaps) <= 12: need = ", ".join(gaps)
        else:
            # most of the market is dark: point at whole channels nobody has opened today, the easiest place to start
            seen = {c for _, c in today}
            empty = [c for c in range(1, CHANNELS + 1) if c not in seen]
            need = ("Most of the market. " if len(gaps) == ROOMS else f"{len(gaps)} of {ROOMS} rooms. ") + \
                   (f"No reads yet on channels {', '.join(str(c) for c in empty[:8])}" + (" and more" if len(empty) > 8 else "") + "." if empty else "Every channel has a few reads; fill in the dark rooms.")
        fields.append({"name": "Needs scanning", "value": need[:1000], "inline": True})
    emb = {"title": "Coverage map", "description": desc, "color": BLUE, "fields": fields, "image": {"url": "attachment://coverage.png"},
           "url": f"{SITE}/contribute.html", "footer": {"text": "Pick a dark spot and run FM Watcher there."}}
    if post_file("covmap", png, "coverage.png", [emb]):
        st["covmap_at"] = int(now); save(state_path, st)


# ---------------------------------------------------------------- price of the day
def job_potd(summary_path, state_path):
    """One item a day in the market close channel: a well-traded equip or scroll with a real price story, linked to
    its page. No item twice in three weeks."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from itempages import slug, shown as pshown
    st = load(state_path, {})
    day = datetime.datetime.now(ET).strftime("%Y-%m-%d")
    if st.get("day") == day:
        return
    rows = [r for r in (load(summary_path, {}).get("rows") or []) if isinstance(r, dict) and r.get("kind") == "sale"
            and (r.get("salesN") or 0) >= 15 and (r.get("typ") or 0) >= 20000 and r.get("item") and firm(r)]
    recent = {x for x in st.get("seen", [])[-21:]}
    def week(r):
        d = [x for x in (r.get("daily") or []) if x and x[1]]
        return d[-1][1] / d[max(0, len(d) - 8)][1] - 1 if len(d) >= 5 else 0
    pool = [r for r in rows if r["item"] not in recent]
    if not pool:
        return
    # the most traded item that moved the most this week leads; ties go to more sales
    pool.sort(key=lambda r: -((r.get("salesN") or 0) ** 0.5 * (1 + min(abs(week(r)), 1.5))))
    r = pool[0]; w = week(r); nm = pshown(r["item"])
    rng = f'{meso(r["lo"])} to {mz(r["hi"])}' if r.get("hi") and r.get("lo") and meso(r["lo"]) != meso(r["hi"]) else mz(r["typ"])
    fields = [{"name": "Typical", "value": mz(r["typ"]), "inline": True},
              {"name": "Most sales", "value": rng, "inline": True},
              {"name": "This week", "value": pct(w) if abs(w) >= 0.01 else "steady", "inline": True},
              {"name": "Sales seen", "value": f'{r.get("salesN") or 0:,}', "inline": True}]
    url = f'{SITE}/item/{slug(r["item"])}/?w={wl()}&ref={ref("potd")}'
    emb = {"title": f"{WORLD or 'Windia'} price of the day · {nm}", "url": url, "color": GOLD, "fields": fields,
           "description": f"[Price history, live listings and drops]({url})",
           **({"thumbnail": {"url": icon_url(r["item"])}} if icon_url(r["item"]) else {}), "footer": {"text": "From sales players watched happen · maplefm.gg"}}
    if post("market_close", embeds=[emb]):
        st["day"] = day; st["seen"] = (st.get("seen", []) + [r["item"]])[-60:]
        save(state_path, st)


# Loud mode (Dec 22 2026), for jobs whose workflow writes down a failed post and fails in a last step that always runs
# (POSTS_LOUD=1: report.yml, covmap.yml, itemguide.yml, world.yml). Every other caller keeps the old end code 0.
# A post Discord refused, or nobody answered, ends the job with 4. A post Discord may have taken without a clear answer
# (a 5xx, a lost answer) counts as done, so the job records it and a second start never posts it again, and the job
# still ends with 4 once so somebody looks. A later post of the same kind that lands clears an earlier failed try (the
# Market Close without its PDF). A post handed to the Zenith outbox is the server's to send and isn't counted.
# The end line names posts by kind and never the members' deals (those stay members' until their time is up).
LOUD = os.environ.get("POSTS_LOUD") == "1"
FAILED, UNCLEAR = [], []
NOTES = []      # (kind, what happened, which post) of every post, loud or not: tell() leaves those that didn't simply land with the run
def _counted(f):
    def g(kind, *a, **k):
        global LAST
        if LOUD and not WORLD: LAST = {}      # an older post's record must not speak for this one
        LOST.clear()
        ok = f(kind, *a, **k)
        if WORLD: return ok
        same = json.dumps(k.get("embeds") or (a[-1] if a else ""), sort_keys=True, default=str)      # the same post sent another way has the same card
        unclear = not ok and (bool(LOST) or (LAST.get("status") == "uncertain" and not LAST.get("unsent")))
        if ok:
            # only this very post's earlier refusal is over (the Market Close without its PDF), never another post's
            NOTES[:] = [x for x in NOTES if x[0] != kind or x[2] != same or x[1] not in ("refused", "not reached")]; NOTES.append((kind, "landed", same))
        else: NOTES.append((kind, "unknown" if unclear else "not reached" if LAST.get("unsent") else "refused", same))
        if len(LOST) + bool(ok) > 1: NOTES.append((kind, "maybe sent twice", same))
        if not LOUD: return ok
        if ok: FAILED[:] = [x for x in FAILED if x != kind]; return ok
        if unclear: UNCLEAR.append(kind); return True
        FAILED.append(kind); return ok
    return g
post, post_file, post_files = _counted(post), _counted(post_file), _counted(post_files)

# One line per post that didn't simply land, as a note GitHub keeps with this start of the job, also when the job ends green
# or a second start does better. tools/postwatch.py reads them into the health check's list. The words:
#   refused            Discord said no
#   not reached        nobody answered at all, so it can't have arrived
#   unknown            no clear answer: it may be there
#   maybe sent twice   an answer got lost and it was sent again
#   dropped            refused or not reached, and nothing sends it again (ONCE)
# Never a word about a Mega Deal. The live pump tries the rest again every pass, so there only the third refusal in a row counts.
LABELS = {"report": "Market Close", "potd": "price of the day", "coverage": "coverage text", "covmap": "coverage map", "note": "site note",
          "weekly": "weekly card", "members": "members' recap", "sales": "big sale", "wrap": "daily wrap", "ranks": "ranks", "news": "site update",
          "digest": "site update", "catchup": "site update", "gamenews": "game news"}
ONCE = ("note", "sales", "ranks")      # these are marked done whether Discord took them or not
def tell(job):
    try:
        keep = os.path.join(os.environ["RUNNER_TEMP"], "posts-told.json") if os.environ.get("RUNNER_TEMP") else ""
        was = load(keep, {}) if keep else {}
        told, row, need = was.get("told") or [], was.get("row") or {}, 3 if os.environ.get("GITHUB_WORKFLOW") == "Live pump" else 1
        for kind, what, _ in NOTES:
            if job not in LABELS or (kind == "mega_deals" and job != "members"): continue
            post_ = LABELS[job]
            if what == "landed": row[post_] = 0; continue
            if what in ("refused", "not reached"):
                if job in ONCE: what = "dropped"
                else:
                    row[post_] = row.get(post_, 0) + 1
                    if row[post_] < need: continue
            line = post_ + ": " + what
            if line not in told: told.append(line); print("::warning title=Discord post::" + line)
        if keep: save(keep, {"told": told, "row": row})
    except Exception as e: print("posts note:", type(e).__name__)      # a note must never stop a post
    NOTES.clear()


if __name__ == "__main__":
    job, a = sys.argv[1], sys.argv[2:]
    if job == "preview": news_preview(a[0]); sys.exit(0)
    if not hooks() and not (WORLD and os.environ.get("DISCORD_OUTBOX")):
        print("DISCORD_HOOKS not set, skipping"); sys.exit(0)
    if job in ("news", "digest", "catchup"):
        try: out = job_news(a[0], a[1] if job == "news" and len(a) > 1 else None, job == "digest", job == "catchup")
        finally: tell(job)
        sys.exit(NEWS_OUTCOMES.get(out, 3))
    else:
        try: {"sales": job_sales, "wrap": job_wrap, "deals": job_deals, "ranks": job_ranks, "report": job_report, "coverage": job_coverage, "news": job_news, "note": job_note, "weekly": job_weekly, "members": job_members, "covmap": job_covmap, "potd": job_potd}[job](*a)
        finally: tell(job)
        said = lambda l: ", ".join(sorted({k for k in l if k != "mega_deals"})) or "a post"
        if UNCLEAR: print("::error::Discord gave no clear answer for %s: recorded as sent, look in the channel" % said(UNCLEAR))
        if FAILED: print("::error::Discord did not take %s" % said(FAILED))
        if FAILED or UNCLEAR: sys.exit(4)
