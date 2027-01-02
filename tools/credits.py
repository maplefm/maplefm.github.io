"""Contributor credits: verified sales caught, by the rules in the Contributor Pay design.

  python3 tools/credits.py DATA_DIR OUT.json [POOL_JSON] [ITEMDB_JSON] [LINKS_JSON] [LEDGER_JSON]

LEDGER_JSON is the lasting all-time count of verified sales per scanner, kept across runs: the inbox only holds
two weeks, so without it "all-time" would mean "the last fourteen days". Days inside the inbox window are
recomputed every run; older days keep the count they had.

LINKS_JSON is the accounts service's /public/links: scanner tag -> in-game name. Keys that start with
"stream:" are streamers who verified their Twitch account on the site; their stream captures earn like
a watcher's scans. Other streams only witness.

One credit = one sale a watcher saw go from open to sold, where someone else also saw that listing:
another contributor's watcher or a Twitch stream capture. A sale nobody else saw (most of them while
the scanner base is small: sold slots already sitting in a shop when the watcher walks in) earns
SELF_RATE of a credit, and the week's flags call out a scanner whose sellers nobody else ever sees. Only watcher
shop scans earn (streams witness, never earn). Sales under MIN_PRICE and beyond SHOP_CAP credits from
one seller's shop in a day earn nothing. Credits go to whoever saw the sale first, as the ranks do.
Weeks run Monday 00:00 Eastern.

Trial mode: this publishes numbers so the rules can be watched against real scanning before anyone is
paid. POOL_JSON, if given, holds the settings the owner sets by hand:
  {"rate_per_100": 0.50, "daily_cap": 10, "weekly_cap": 50, "weekly_budget": 250, "min_payout": 5}
Everyone earns rate_per_100 for each 100 verified sales, at most daily_cap a day and weekly_cap a week;
if the week's total would still pass the budget, the rate scales down for that week so the budget
holds, and the page says so.
"""
import sys, os, re, json, glob, hashlib, datetime, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import quietlog; quietlog.install()   # public job logs: no exception messages
from zoneinfo import ZoneInfo
try:
    from zoneinfo import ZoneInfo
    ET = ZoneInfo("America/New_York")
except Exception:
    ET = datetime.timezone(datetime.timedelta(hours=-4))
MIN_PRICE = 20             # a sale earns only above what an NPC shop pays for the item, or above this when no NPC price is known
VEND = {}                  # item name (lower) -> NPC vendor price, from itemdb.json when given
TAGS = {}                  # scanner display name -> public tag (first 4 of the hashed inbox id), for account links
EARN_STREAMS = set()       # "stream:<twitch login>" of streamers who verified their Twitch account; they earn, others witness
SHOP_CAP = 20            # credits one seller's shop can yield per day, all contributors together
REOPEN_GAP = 30 * 60     # a drop in sold slots after this long means the shop was reopened
SELF_RATE = 0.5          # what an unwitnessed sale earns, the trial setting while few people scan
OWNER = {"maya"}
ALIAS = {"yinisera": "Yint"}   # one scanner under an older name: history folds into the current one         # the owner's scans are tracked but excluded from the pool
NAMES = {"watcher.json": "Maya", "watcher-2.json": "Jack", "watcher-3.json": "Matt", "watcher-4.json": "Jimmy"}
OWNH = {"a4959daa", "bd22ad91", "6d3b4a44", "5b5738ce", "7528a716"}   # club members' own shops, never credited
KNOWN = set()              # item names (lower) from itemdb.json; when given, only real items earn (no OCR scraps)
LINKS = {}                 # scanner tag -> in-game name of the account that linked it; two watchers on one account are one person
RECEIVED = {}              # (inbox tag, day) -> when that day's upload last arrived, to clamp claimed times

def own(name):
    x = 0x811c9dc5
    for c in ("clubfm:" + name.lower()).encode():
        x ^= c; x = (x * 0x01000193) & 0xffffffff
    return format(x, "08x") in OWNH

def load(path, default):
    try: return json.load(open(path, encoding="utf-8"))
    except Exception: return default

def week_start(dt):
    d = dt.astimezone(ET)
    monday = (d - datetime.timedelta(days=d.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    return monday

HOVERS = {}                # listing key -> (t, scanner) of the first stats capture (an equip hovered in game)
HOVERS_REAL = {}           # listing key -> (t, scanner) of the first real equipment read: an equip with slots, read with
                           # its slots and a stat. From HOVER_EQUIP_FROM on, only these earn (Nov 30 2026 audit: scroll
                           # success rates and potions were earning hover credit)
EQUIP = set()              # items that are equipment with upgrade slots (itemdb)
HOVER_INFO = {}            # (hover key, t) -> (world, spot actually read or None, stats) of the read HOVERS/HOVERS_REAL hold
SPELL_GAP = 1800           # (seconds) one shop's seller read under two spellings: the reads come within this of each other
# letters the screen reader is known to confuse in seller names (in lower case, as listing keys hold them: capital I and
# small l, small h and n). Only these join; digits and any other letter never do
LOOKALIKE = ({"i", "l"}, {"h", "n"})
# no changes to past weeks. Reads before the week of Dec 21 2026 keep the old rule (no join, and a
# listing hovered in both worlds stays one)
SPELL_FROM = int(datetime.datetime(2026, 12, 21, tzinfo=ET).timestamp())
SHOP_ROWS = collections.defaultdict(list)   # (world, room and channel read, seller lower) -> [(t, (item, price, bundle))]
SPELL_SHARED = 2           # other listings the two spellings' shops must both show, at the same price and bundle, to be one
                           # shop: two honest sellers with look-alike names and identical gear keep both credits

def misread_apart(a, b):
    """Two different seller names of the same length that differ only where one has a letter the reader confuses with
    the other's (i/l, h/n). Hero12 and Hero13 are two sellers; so are names a letter longer or shorter."""
    if a == b or len(a) != len(b): return False
    return all(x == y or {x, y} in LOOKALIKE for x, y in zip(a, b))

def repeat_reads(hovers):
    """The (hover key, t) reads among hovers that repeat an earlier read under a misread spelling of the seller
    (same_read_twice): each such read is credited once, to its first spelling."""
    groups = collections.defaultdict(list)
    for key, (t, who) in hovers: groups[key[1:]].append((t, key, who))
    out = set()
    for g in groups.values():
        if len(g) < 2: continue
        g.sort()
        for i, (t, key, who) in enumerate(g):
            if same_read_twice(key, t, who, [(k2, t2, w2) for t2, k2, w2 in g[:i]]): out.add((key, t))
    return out

def same_read_twice(key, t, who, earlier):
    """An equipment read that is the same listing as one already credited to the same person, read under a misread
    spelling of the seller (misread_apart): the same known world, the same room and channel actually read, item,
    price, bundle and stats, within SPELL_GAP. Anything unsure (no room read, world unknown) stays two credits."""
    w, spot, x = HOVER_INFO.get((key, t), (None, None, None))
    if w not in WORLDS or not spot or t < SPELL_FROM: return False
    for k2, t2, w2 in earlier:
        w_2, spot2, x2 = HOVER_INFO.get((k2, t2), (None, None, None))
        if k2[1:] == key[1:] and person(w2) == person(who) and abs(t - t2) <= SPELL_GAP and w_2 == w and spot2 == spot \
                and x2 == x and misread_apart(seller_of(k2), seller_of(key)) \
                and len(shared_listings(w, spot, seller_of(k2), t2, seller_of(key), t) - {tuple(key[1:4])}) >= SPELL_SHARED:
            return True
    return False

def shared_listings(w, spot, a, ta, b, tb):
    """the listings (item, price, bundle) that seller a's shop showed around ta and seller b's around tb, in one world,
    room and channel: one shop read under two spellings shows the same other listings, two honest shops rarely do"""
    near = lambda s, t: {l for t2, l in SHOP_ROWS.get((w, spot, s), ()) if abs(t2 - t) <= SPELL_GAP}
    return near(a, ta) & near(b, tb)

WORLDS = ("windia", "zenith")

def world_of(fname, row):
    """the world of a watcher row: its file (the pump files rows by world), unless the row's own world field says
    another; then unknown. A row from any other file has only its own field (never Windia by default)"""
    rw = str(row.get("w") or "").lower()
    if fname == "inbox.json": return "windia" if rw in ("", "windia") else None
    if fname == "inbox-zenith.json": return "zenith" if rw in ("", "zenith") else None
    return rw if rw in WORLDS else None

def seller_of(key):
    """the seller part of a hover key (a key read in two worlds carries "|world" on the non-Windia copy)"""
    return key[0].split("|")[0]

def stats_of(x):
    """a read's stats, compared between two reads: "UP": 0 (no upgrades used) is sometimes read and sometimes left
    out, and "_" fields are the reader's own notes"""
    return json.dumps({k: v for k, v in x.items() if not str(k).startswith("_") and not (k == "UP" and v == 0)}, sort_keys=True)

def split_worlds(firsts):
    """{(key, world): (t, scanner, spot, stats)} -> {hover key: (t, scanner)}, filling HOVER_INFO. Worlds stay apart: a
    listing hovered in Windia and in Zenith is two listings, and the non-Windia copy's seller gets "|world". A key read
    in one world keeps its plain key (one credit, as before). A read whose world is unknown never joins another world's:
    beside one known world it stays with that key (one credit), beside two it is left out (no third credit)."""
    worlds = collections.defaultdict(set)
    for key, w in firsts: worlds[key].add(w)
    out = {}
    for (key, w), (t, who, spot, x) in firsts.items():
        known = worlds[key] - {None}
        if len(known) > 1 and t >= SPELL_FROM:
            if w is None: continue
            k = key if w == "windia" else (key[0] + "|" + w,) + key[1:]
        else: k = key
        if k in out and out[k][0] <= t: continue
        out[k] = (t, who); HOVER_INFO[(k, t)] = (w, spot, x)
    return out
HOVER_EQUIP_FROM = 0       # pay.json hover_equip_from (a date)

def full_read(x):
    return isinstance(x, dict) and "SLOTS" in x and any(isinstance(v, (int, float)) and k not in ("SLOTS", "UP") and not str(k).startswith("_") for k, v in x.items())
HOVER_RATE = 0.1           # credit for being the first to capture an equip's stats; the owner sets it in pay.json
HOVER_MIN = 0              # a hovered listing must be priced at least this (pay.json hover_min_price), so junk gear can't farm it
WITNESS_RATE = 0.25        # credit for confirming someone else's sale (max WITNESS_MAX witnesses per sale); streams get none
WITNESS_MAX = 2
SELF_TO_BAR = 0.25         # an unverified sale counts this much toward the unlock bar (pay for it stays SELF_RATE)

def observations(data_dir):
    """Every look at a shop listing by a watcher: key -> [(t, scanner, sold, open)]"""
    obs = collections.defaultdict(list); away, home = collections.defaultdict(list), set()
    TAGS.clear(); WHO.clear(); AWAY.clear(); HOVERS.clear(); HOVERS_REAL.clear(); SPOTS.clear(); KEYSPOT.clear(); HOVER_INFO.clear(); SHOP_ROWS.clear()
    hov, real = {}, {}                       # (key, world) -> (t, scanner, spot, stats) of the first such read
    for f in sorted(glob.glob(os.path.join(data_dir, "*.json"))):
        b = os.path.basename(f)
        if b not in NAMES and b not in ("inbox.json", "inbox-zenith.json", "relisted.json", "streams.json", "streams-vods.json"): continue
        stream = b.startswith("streams")
        docs = load(f, [])
        if not isinstance(docs, list): continue
        for d in docs:
            if not isinstance(d, dict) or not isinstance(d.get("rows"), list): continue
            src = str(d.get("src") or "")
            if "chat" in src or (not stream and not src.startswith("watcher")): continue
            who = ("stream:" + str(d.get("by") or "")) if stream else (NAMES.get(b) or str(d.get("who") or d.get("inbox") or "Guest")[:24])
            who = ALIAS.get(who.lower(), who)
            if not stream and d.get("inbox"): TAGS[who] = str(d["inbox"])[:4]; WHO[TAGS[who]] = who
            try: at = int(datetime.datetime.fromisoformat(d["at"]).timestamp())
            except Exception: continue
            look = collections.defaultdict(lambda: [0, 0])
            for r in d["rows"]:
                s = str(r.get("s") or "")
                if not s or own(s) or r.get("k") == "b": continue
                p = int(r.get("p") or 0)
                item = str(r.get("i") or "").lower()
                if KNOWN and item not in KNOWN: continue                   # a name the game doesn't have is a misread, not a sale
                key = (s.lower(), item, p, int(r.get("q") or 1))
                t = int(r.get("t") or at)
                if t > at: t = at                                         # a row cannot be newer than the upload it came in
                if r.get("so") and r.get("ss") and t < int(r["ss"]) - 1800:   # claimed sold long before the pump first saw it sold
                    t = int(r["ss"]) - 1800                               # the pump runs every 5 minutes; half an hour of slack
                look[(key, t, "" if stream else str(r.get("w") or ""))][1 if r.get("so") else 0] += 1
                spot = None
                if not stream and re.match(r"^FM\d+$", str(r.get("r") or "")) and r.get("c") and not r.get("ri"):   # a room actually read: a misread or an inferred room is no spot
                    spot = (str(r["r"]), int(r["c"])); SPOTS[spot].append((t, who)); KEYSPOT[key] = spot
                    if t >= SPELL_FROM: SHOP_ROWS[(world_of(b, r), spot, key[0])].append((t, key[1:4]))
                if not stream and not unpaid(who) and isinstance(r.get("x"), dict) and r["x"]:
                    hk = (key, world_of(b, r))
                    if hk not in hov or t < hov[hk][0]: hov[hk] = (t, who, spot, stats_of(r["x"]))
                    if item in EQUIP and full_read(r["x"]) and (hk not in real or t < real[hk][0]): real[hk] = (t, who, spot, stats_of(r["x"]))
            for (key, t, w), (u, sld) in look.items():
                (away[(key, w)] if w else obs[key]).append((t, who, sld, u))
                if not stream and not w: home.add(key)
    HOVERS.update(split_worlds(hov)); HOVERS_REAL.update(split_worlds(real))
    # worlds stay apart: the same listing read in Windia and in another world is two listings, and neither confirms the
    # other. A stream's look has no world, so it still counts for a listing read in one world only
    for (key, w), looks in away.items():
        if key not in home: AWAY[key] = w.lower()
        obs[(key[0] + "|" + w.lower(),) + key[1:] if key in home else key] += looks
    return obs

def price_ok(item, price):
    v = VEND.get(item)
    return price > v if v else price >= MIN_PRICE

def person(who):
    """Who a scanner really is: the in-game name of the account that linked the watcher, else the scanner name.
    Two watchers linked to one account are one person and never verify each other."""
    if who.startswith("stream:"): return who.lower()
    tag = TAGS.get(who)
    return LINKS[tag].lower() if tag and LINKS.get(tag) else who.lower()

WITNESS_WINDOW = 24 * 3600   # a witness counts when they saw the listing within a day of the sale, not ever
SPOTS = collections.defaultdict(list)   # (room, channel) -> [(t, who)]: every look at every spot
KEYSPOT = {}                            # listing key -> the spot it was last seen in
COLD_GAP = 24 * 3600                    # a spot nobody else has read in a day is cold
COLD_BONUS = 0.5                        # extra credit on a verified sale caught in a cold spot

GAP_MULT = 1.0                          # pay.json gap_mult: credits for a hover or a sale in a spot and hour that usually
GAP_MIN = 5                             # goes unread (unread that hour on GAP_MIN of the last 7 days, covhours.json) are multiplied
GAPS = {}                               # "room|channel" -> 24 counts of days unread at that Eastern hour
GAP_FROM = 0                            # pay.json gap_from (a date): never applied to anything earned before it
GAP_UNTIL = 0                           # pay.json gap_until (a date): never applied to anything earned from it on (0: no end).
                                        # the owner ended the 1.5x on Nov 30 2026; weeks before keep what they earned
ROOMNUM = re.compile(r"^FM(\d{1,2})$")

def is_gap(key, t):
    """The sale's spot usually goes unread at this hour: overnight and weekday-morning holes in the map."""
    if t < GAP_FROM or (GAP_UNTIL and t >= GAP_UNTIL): return False
    spot = KEYSPOT.get(key)
    m = ROOMNUM.match(spot[0]) if spot else None
    g = GAPS.get(m.group(1) + "|" + str(spot[1])) if m else None
    return bool(g) and g[datetime.datetime.fromtimestamp(t, ZoneInfo("America/Detroit")).hour] >= GAP_MIN

def is_cold(key, t, who):
    """Nobody but this scanner read the listing's spot in the day before: a room the regulars skip."""
    spot = KEYSPOT.get(key)
    if not spot: return False
    me = person(who)
    for t2, w in SPOTS.get(spot, ()):
        if t - COLD_GAP <= t2 < t and person(w) != me: return False
    return True

PROOF_FROM = 0              # pay.json proof_from (a date): sales from it on stay proven once they were (0: off, no sale is remembered)
PROVEN = {}                 # sale_id -> [[t, the other scanners who saw it, first seen first, whose sale, 1 while its room looked cold]]: kept in the private ledger as "proven"
WHO = {}                    # install tag -> the name it goes by now

AWAY = {}                   # listings read in another world only -> that world: their key names it only while Windia has the same one

def sale_id(key):
    """one listing in one world, for the ledger (no names in it): the same id whether or not the other world has it too"""
    if key in AWAY: key = (key[0] + "|" + AWAY[key],) + tuple(key[1:])
    return hashlib.sha256(json.dumps(list(key)).encode()).hexdigest()[:20]

def mark(who):
    """a scanner as the ledger remembers it: its install tag, because its name changes when it is linked to an account"""
    return "#" + TAGS[who] if TAGS.get(who) and not who.startswith("stream:") else who

def unmark(m):
    """the name a remembered scanner goes by now, also when none of its scans are here any more"""
    if not m.startswith("#"): return m
    who = WHO.get(m[1:]) or "Guest-" + m[1:]
    TAGS.setdefault(who, m[1:])
    return who

def keep_proof(sales):
    """Sales, as (id, row) with row as credits() returns it, with the proof each one ever had. A file keeps only its latest
    look at a listing, so the look that proved a sale (someone else saw it sold too) can be gone on the next run, and the
    credit went with it. Each proof counts for one sale of the same listing by the same person, within a day and in the
    same week, so nothing is credited that wasn't proven at some run."""
    if not PROOF_FROM: return [row for _, row in sales]
    groups = collections.defaultdict(list)
    for i, (sid, row) in enumerate(sales):
        if row[0] >= PROOF_FROM: groups[sid].append(i)
    out = [row for _, row in sales]
    week = lambda t: week_start(datetime.datetime.fromtimestamp(t, ET))
    for sid, idx in groups.items():
        free = list(PROVEN.get(sid) or [])
        have = {e[0] for e in free}                                 # a sale takes the proof remembered at its own time first, then the sales proven now, then the rest
        idx.sort(key=lambda i: (out[i][0] not in have, not out[i][5], out[i][0]))
        for i in idx:
            t, who, seller, price, others, proven, wit, cold = out[i]
            me = person(who); now = sorted(others, key=lambda w: (person(w) not in wit, person(w)))
            near = [e for e in free if abs(e[0] - t) <= WITNESS_WINDOW and week(e[0]) == week(t) and person(unmark(e[2])) == me]
            e = min(near, key=lambda e: abs(e[0] - t)) if near else None
            if e is None:
                if not proven: continue
                e = [t, [], mark(who), cold & 1]; PROVEN.setdefault(sid, []).append(e)
            else:
                free.remove(e)
                if not proven and e[1] and all(person(unmark(w)) == me for w in e[1]): continue   # two scanners now known to be one person never prove each other's sales
            e[3] &= cold                     # the other looks that made its room no cold one can be gone as well: once not cold, never cold
            e[0] = t; e[1] = e[1] + [m for m in map(mark, now) if m not in e[1]]
            seen = [w for w in map(unmark, e[1]) if person(w) != me]
            paid = list(dict.fromkeys(person(w) for w in seen if not w.startswith("stream:") and not unpaid(w)))[:WITNESS_MAX]
            out[i] = (t, who, seller, price, set(seen), True, paid, cold & 2 | e[3])
    return out

def credits(obs, start, end):
    """Sales credited in [start, end): list of (t, scanner, seller, price, witnesses, consistent)
    A witness is a different person (not another watcher on the same account) who saw the same listing within a
    day of the sale. consistent is true when the crediting scanner saw the listing open before it sold, or another
    party saw it sold too: a sale they watched happen, not a sold slot found in a shop (or copied from public data)."""
    out = []
    for key, looks in obs.items():
        seller, item, price, qty = key
        looks.sort()
        cur, hi_t, first_open, sold_by = 0, 0, {}, {}
        for t, who, sld, u in looks:
            if who.startswith("stream:") and who.lower() not in EARN_STREAMS: continue   # unverified streams witness, they don't earn
            if unpaid(who): continue                     # paid outside Club FM: witnesses, never earns
            if u and who not in first_open: first_open[who] = t
            if sld < cur and t - hi_t > REOPEN_GAP: cur = 0
            if sld > cur:
                n = sld - cur; cur = sld
                if start <= t < end and price_ok(item, price):
                    me = person(who)
                    others = {w for (t2, w, s2, u2) in looks if person(w) != me and abs(t2 - t) <= WITNESS_WINDOW}
                    saw_open = who in first_open and first_open[who] < t
                    saw_sold = any(person(w) != me and s2 >= sld and abs(t2 - t) <= WITNESS_WINDOW for (t2, w, s2, u2) in looks)
                    wit = sorted({person(w) for (t2, w, s2, u2) in looks if not w.startswith("stream:") and not unpaid(w) and person(w) != me and abs(t2 - t) <= WITNESS_WINDOW})[:WITNESS_MAX]
                    cold = (1 if is_cold(key, t, who) else 0) + (2 if GAP_MULT != 1 and is_gap(key, t) else 0)   # bit 1 cold room, bit 2 gap hour
                    for _ in range(n): out.append((sale_id(key) if PROOF_FROM else "", (t, who, seller, price, others, saw_open or saw_sold, wit, cold)))
            if sld >= cur: hi_t = t
    out = keep_proof(out)
    out.sort()
    # one seller's shop yields at most SHOP_CAP credits a day
    per_day = collections.Counter(); kept = []
    for row in out:
        t, seller = row[0], row[2]
        day = datetime.datetime.fromtimestamp(t, ET).date().isoformat()
        if per_day[(seller, day)] >= SHOP_CAP: continue
        per_day[(seller, day)] += 1
        kept.append(row)
    return kept

def lifetime_verified(kept, ledger, window_start):
    """All-time verified sales per person: the bar a contributor clears before credits turn into pay.
    Days inside the inbox window are recomputed from what is there; older days keep the ledger's count."""
    days = collections.defaultdict(collections.Counter)
    for t, who, seller, price, others, consistent, wit, cold in kept:
        if STRICT and not consistent: continue
        day = datetime.datetime.fromtimestamp(t, ET).date().isoformat()
        days[person(who)][day] += 1 if others else SELF_TO_BAR
    cut = datetime.datetime.fromtimestamp(window_start, ET).date().isoformat()
    for p, old in (ledger.get("days") or {}).items():
        for day, n in old.items():
            if day < cut: days[p][day] = max(days[p][day], float(n))
    ledger["days"] = {p: {d: round(v, 2) for d, v in dd.items()} for p, dd in days.items()}
    return collections.Counter({p: sum(d.values()) for p, d in days.items()})

DIRECT = set()               # people paid by hand, not through PayPal (pay.json direct_pay)
# pay.json unpaid_tags: inbox tags of scanners the owner pays outside Club FM. Their scans still witness other
# people's sales and count for the board, but they never take a credit: a sale or hover they saw first goes to the
# next scanner who saw it, they hold no witness slot, and they are left off the Earn list.
UNPAID = set()
def unpaid(who): return bool(UNPAID) and TAGS.get(who) in UNPAID
KOFI = {}                    # /public/kofi-income from the Worker: {"total": dollars over 28 days}
STRICT = False   # pay only for sales the scanner watched happen (saw it open first, or someone else saw it sold too)

def tally(kept, obs, start, end, life=None, own=None):
    """own: a dict to fill with every install's own credits, {tag: {day: credits}}."""
    life = life or {}
    def mine(who, day, v):
        tag = who.lower() if who.startswith("stream:") else TAGS.get(who)
        if own is not None and tag and v: own.setdefault(tag, collections.Counter())[day] += v
    by = collections.defaultdict(lambda: {"verified": 0, "self": 0, "dropped": 0, "hovers": 0, "witnessed": 0, "cold": 0, "credits": 0.0, "days": collections.Counter(), "sellers": collections.Counter(), "witnesses": collections.Counter(), "hours": set(), "volume": 0, "names": set()})
    # the first scanner to hover an equip and capture its stats: the work behind every roll price on the board
    hov_day = collections.Counter()
    hovers = [(k, v) for k, v in HOVERS.items() if not (HOVER_EQUIP_FROM and v[0] >= HOVER_EQUIP_FROM)]
    hovers += [(k, v) for k, v in HOVERS_REAL.items() if HOVER_EQUIP_FROM and v[0] >= HOVER_EQUIP_FROM]
    twice = repeat_reads(hovers)
    for key, (t, who) in hovers:
        if not (start <= t < end) or not price_ok(key[1], key[2]) or key[2] < HOVER_MIN: continue
        if (key, t) in twice: continue                    # the same read under a misread spelling of the seller: credited once
        day = datetime.datetime.fromtimestamp(t, ET).date().isoformat()
        if hov_day[(key[0], day)] >= SHOP_CAP: continue
        hov_day[(key[0], day)] += 1
        hv = HOVER_RATE * (GAP_MULT if GAP_MULT != 1 and is_gap(key, t) else 1)
        c = by[person(who)]; c["names"].add(who); c["hovers"] += 1; c["credits"] += hv; c["days"][day] += hv; mine(who, day, hv)
        if hv != HOVER_RATE: c["gap"] = c.get("gap", 0) + 1
    for t, who, seller, price, others, consistent, wit, cold in kept:
        c = by[person(who)]; c["names"].add(who); day = datetime.datetime.fromtimestamp(t, ET).date().isoformat()
        if STRICT and not consistent:
            c["dropped"] += 1
            continue
        if cold & 1 and consistent:                      # the cold-room bounty: a watched sale from a spot nobody else reads
            c["cold"] += 1; c["credits"] += COLD_BONUS; c["days"][day] += COLD_BONUS; mine(who, day, COLD_BONUS)
        gm = GAP_MULT if cold & 2 else 1                 # the gap-hour multiplier: a spot and hour the map usually misses
        if gm != 1: c["gap"] = c.get("gap", 0) + 1
        for w in wit:                                   # the people whose watcher confirmed this sale
            wc = by[w]; wc["names"].add(w); wc["witnessed"] += 1; wc["credits"] += WITNESS_RATE; wc["days"][day] += WITNESS_RATE
            if own is not None:                         # wit names people; the credit goes to the install that saw it
                it = sorted(o for o in others if person(o) == w and not o.startswith("stream:") and not unpaid(o))
                if it: mine(it[0], day, WITNESS_RATE)
        if others:
            c["verified"] += 1; c["credits"] += gm; c["days"][day] += gm; mine(who, day, gm); c["volume"] += price; c["sellers"][seller] += 1
            for o in others: c["witnesses"][o] += 1
        else:
            c["self"] += 1; c["credits"] += SELF_RATE * gm; c["days"][day] += SELF_RATE * gm; mine(who, day, SELF_RATE * gm); c["volume"] += price; c["sellers"][seller] += 1
    seen_by = collections.defaultdict(set)
    for key, looks in obs.items():
        for t, who, sld, u in looks:
            seen_by[key[0]].add(person(who))
            if start <= t < end and not who.startswith("stream:") and person(who) in by: by[person(who)]["hours"].add(t // 3600)
    for who, c in by.items():
        sellers = list(c["sellers"])
        c["ghost"] = sum(1 for sl in sellers if seen_by[sl] <= {who}) / len(sellers) if sellers else 0
    rows = []
    rates = [c["credits"] / max(1, len(c["hours"])) for c in by.values() if c["credits"]]
    typical = sorted(rates)[len(rates) // 2] if rates else 0
    for who, c in by.items():
        flags = []
        hrs = len(c["hours"]); rate = c["credits"] / max(1, hrs)
        if c["credits"] >= 20 and typical and rate > 3 * typical: flags.append("credits per hour far above others")
        if c["credits"] >= 10 and c["sellers"] and c["sellers"].most_common(1)[0][1] > 0.4 * c["credits"]: flags.append("over 40% of credits from one seller")
        if c["verified"] >= 10 and len(c["witnesses"]) == 1: flags.append("one witness for every verified sale")
        if c["credits"] >= 20 and c["ghost"] > 0.6: flags.append("%d%% of their sellers were never seen by anyone else" % round(c["ghost"] * 100))
        names = sorted(c["names"], key=lambda n: (n.startswith("stream:"), n)) or [who]
        shown = next((LINKS[TAGS[n]] for n in names if TAGS.get(n) and LINKS.get(TAGS[n])), names[0])
        if shown.startswith("stream:"): shown = shown[7:]
        tag = TAGS.get(names[0]) or names[0].lower()
        # every scanner of this person, also one with nothing credited yet this week (a fresh download), each ending in
        # its tag: the Worker finds a signed-in scanner's row by those last four characters (Dec 2 2026: smurp's new
        # scanner showed 0 on Earn because only the old one was listed)
        have = {n.lower() for n in names}; tl = {k.lower(): v for k, v in TAGS.items()}
        mine = names + sorted(n for n in TAGS if n.lower() not in have and not n.startswith("stream:") and person(n) == who)
        mine = [n if not tl.get(n.lower()) or n.lower().endswith(tl[n.lower()].lower()) else n + "-" + tl[n.lower()] for n in mine]
        rows.append({"name": shown, "person": who, "tag": tag, "watchers": mine, "credits": round(c["credits"], 1), "hovers": c["hovers"], "witnessed": c["witnessed"], "cold": c["cold"], "gap": c.get("gap", 0), "days": {d: round(v, 1) for d, v in c["days"].items()}, "verified": c["verified"], "self": c["self"], "dropped": c["dropped"], "hours": hrs, "hourset": sorted(c["hours"]),
                     "volume": c["volume"], "top_seller": c["sellers"].most_common(1)[0][0] if c["sellers"] else None,
                     "witnesses": len(c["witnesses"]), "ghost": round(c["ghost"], 2), "flags": flags, "owner": shown.lower() in OWNER or any(n.lower() in OWNER for n in names),
                     "lifetime_verified": int(life.get(who, 0)), "bar": round(float(life.get(who, 0)), 1)})
    rows.sort(key=lambda r: (-r["credits"], r["name"].lower()))
    return rows

def cap_on(pool):
    """The weekly cap holds until Ko-fi support reaches uncap_kofi_month (dollars over the last 28 days)."""
    line = float(pool.get("uncap_kofi_month") or 0)
    return not (line and KOFI.get("total") is not None and float(KOFI.get("total") or 0) >= line)

def keep_own(own, ledger, window_start):
    """What each scanner earned itself, by Eastern day, kept in the private ledger as "own". A day the inbox still holds is counted again; older days stay as they were."""
    cut = datetime.datetime.fromtimestamp(window_start, ET).date().isoformat(); start = ledger.setdefault("own_from", cut)
    days = {t: {d: round(float(v), 2) for d, v in dd.items() if d >= start} for t, dd in own.items()}   # the day before the first one is only seen in part
    for t, old in (ledger.get("own") or {}).items():
        for d, v in old.items():
            if d < cut: days.setdefault(t, {})[d] = max(days.get(t, {}).get(d, 0), float(v))
    ledger["own"] = {t: dd for t, dd in days.items() if dd}

def balances(all_rows, ledger, window_start, pool, life, payouts):
    """What each person is owed: every credit they've earned, all time, at the posted rate (weekly cap while it
    holds, scaled down for a week that would pass the budget), less what has been paid out. A payout sends the
    whole balance, so it goes back to 0 and builds again. Pay unlocks once, when the bar reaches unlock_verified."""
    rate = float(pool.get("rate_per_100") or 0); wcap = float(pool.get("weekly_cap") or 0) if cap_on(pool) else 0.0
    budget = float(pool.get("weekly_budget") or 0); unlock = int(pool.get("unlock_verified") or 0)
    kb = pool.get("kofi_budget") or {}
    if kb and KOFI.get("total") is not None:
        try: budget = max(budget, min(float(kb.get("max") or 1000), max(0.0, float(KOFI.get("total") or 0)) * float(kb.get("share", 1.0))))
        except (TypeError, ValueError): pass
    minp = float(pool.get("min_payout") or 5)
    cut = datetime.datetime.fromtimestamp(window_start, ET).date().isoformat()
    days = collections.defaultdict(dict); meta = {}
    for r in all_rows:
        meta[r["person"]] = r
        for d, v in r["days"].items(): days[r["person"]][d] = v
    for p, old in (ledger.get("cred") or {}).items():
        for d, v in old.items():
            if d < cut: days[p][d] = max(days[p].get(d, 0), float(v))
    ledger["cred"] = {p: {d: round(v, 2) for d, v in dd.items()} for p, dd in days.items()}
    def wk(d): dt = datetime.date.fromisoformat(d); return (dt - datetime.timedelta(days=dt.weekday())).isoformat()
    owners = {p for p, r in meta.items() if r.get("owner")}
    per = collections.defaultdict(lambda: collections.defaultdict(float))     # person -> week -> dollars
    for p, dd in days.items():
        for d, v in dd.items():
            if meso_week(wk(d)): continue      # weeks paid in mesos never add to the dollar balance
            per[p][wk(d)] += v / 100 * rate
    weeks = sorted({w for p in per for w in per[p]})
    for w in weeks:
        if wcap:
            for p in per:
                if w in per[p]: per[p][w] = min(per[p][w], wcap)
        tot = sum(per[p].get(w, 0) for p in per if p not in owners)
        if budget and tot > budget:
            f = budget / tot
            for p in per:
                if w in per[p]: per[p][w] *= f
    paid_map = {str(k).lower(): v for k, v in (payouts or {}).items()}
    # pay stays unlocked once the bar first reaches the unlock line (owner Dec 24 2026): a recount that lowers the bar
    # never locks it again. Kept in this private ledger as "unlocked": {person: {"at": first day, "w": install tags}},
    # added the first time the bar is at the line, never removed here. A person whose installs include every install of
    # a kept person (a re-link: two keys became one) keeps that unlock; a key split off with only some of them does
    # not; the copy names the keys it came from ("from"). The owner's undo: "unlock_revoked": [person] in the same
    # ledger, an old key or the new one; the 500 bar then applies to them again.
    # Only the unlock is kept: credits, the bar, earned and owed are always the recount's.
    kept = {str(q): e for q, e in (ledger.get("unlocked") or {}).items() if isinstance(e, dict)}
    revoked = {str(x).lower() for x in (ledger.get("unlock_revoked") or [])}
    today = datetime.datetime.now(ET).date().isoformat()
    def tags_of(p): return {str(t).lower() for n, t in TAGS.items() if t and person(n) == p}
    def undone(q, e): return q.lower() in revoked or any(str(f).lower() in revoked for f in (e.get("from") or []))
    def kept_for(p, tags):
        if p.lower() in revoked: return None
        if p in kept: return None if undone(p, kept[p]) else kept[p]
        for q, e in sorted(kept.items()):
            w = set(e.get("w") or [])
            if w and w <= tags and not undone(q, e): return dict(e, **{"from": sorted({q} | set(e.get("from") or []))})
        return None
    out = []
    # everyone with a credit, not only those with a dollar week: the all-time bar (and so the unlock for meso weeks)
    # must count for a scanner who started after pay moved to mesos too; with no dollar week, earned stays 0
    for p in days:
        r = meta.get(p, {"name": p, "tag": p.lower(), "owner": p.lower() in OWNER})
        earned = round(sum(per[p].values()), 2) if p in per else 0.0
        hist = paid_map.get(p.lower()) or paid_map.get(str(r.get("name", "")).lower()) or paid_map.get(str(r.get("tag", "")).lower()) or []
        paid = round(sum(float(x.get("amount") or 0) for x in hist), 2)
        owed = round(max(0.0, earned - paid), 2)
        # the bar is every credit earned, all time: it keeps counting past the unlock as a lifetime record, and payouts never lower it
        bar = round(sum(days[p].values()), 1); unlocked = bar >= unlock
        tags = tags_of(p); k = kept_for(p, tags) if unlock > 0 else None
        if unlock > 0 and p.lower() not in revoked and (unlocked or k):
            e = kept.get(p) or {"at": (k or {}).get("at") or today, "from": (k or {}).get("from")}
            kept[p] = {"at": e.get("at") or today, "w": sorted(set(e.get("w") or []) | tags)}
            if e.get("from"): kept[p]["from"] = e["from"]      # the keys it came from: undoing any of them undoes this one
        held = bool(k) and not unlocked          # unlocked only because it was reached before
        unlocked = unlocked or bool(k)
        # paid by hand outside PayPal (pay.json direct_pay): still counted and owed, never in the PayPal batch
        direct = p.lower() in DIRECT or str(r.get("name", "")).lower() in DIRECT
        out.append({"name": r.get("name", p), "person": p, "tag": r.get("tag"), "owner": bool(r.get("owner")), "earned": earned, "paid": paid, "owed": owed,
                    "bar": bar, "unlocked": unlocked, "payable": (not r.get("owner")) and unlocked and owed >= minp and not direct, "direct": direct,
                    "last_paid": max((x.get("date") for x in hist), default=None), "unlock_kept": (k or {}).get("at") if held else None})
    if unlock > 0: ledger["unlocked"] = kept
    out.sort(key=lambda x: (-x["owed"], x["name"].lower()))
    return out

MESO = {}                     # pay.json "meso": weeks from "from" are paid in mesos (Nov 30 2026): their own rate and cap
KEPT_UNLOCK = {}              # person -> first day at the unlock line, for people unlocked only by a kept unlock (balances())
EARNERS = None                # tags of set-up scanners (Worker /public/earners); from meso "earners_from" only they earn
def meso_week(start): return bool(MESO.get("from")) and str(start) >= str(MESO["from"])
def pay_over(start):
    """pay.json meso "to" is the last day whose scans are paid (a Sunday, the last day of its week). A week that starts
    after it still counts credits and pays nothing. It stays a meso week, so it never falls back to the dollar rate."""
    return meso_week(start) and bool(MESO.get("to")) and str(start) > str(MESO["to"])

def payout(rows, pool, start=None):
    rate = float(pool.get("rate_per_100") or 0)
    dcap, wcap = float(pool.get("daily_cap") or 0), float(pool.get("weekly_cap") or 0)
    if not cap_on(pool): wcap = 0.0
    budget = float(pool.get("weekly_budget") or 0)
    meso = start is not None and meso_week(start)
    if meso:
        # mesos: the meso rate and weekly most, worked out in dollar terms only to turn into mesos on the server.
        # The weekly budget (Ko-fi led, the owner Nov 30 2026: at most $250 worth of mesos a week until support grows) is
        # reported here but applied by the Worker at payday, across scanning and crew pay together.
        rate, wcap, dcap = float(MESO.get("rate_per_100") or 0), float(MESO.get("weekly_cap") or 0), 0.0
        if pay_over(start): rate = 0.0
        gate = MESO.get("earners_from") and str(start) >= str(MESO["earners_from"]) and EARNERS is not None
        for r in rows:
            r["setup"] = (not gate) or str(r.get("tag") or "") in EARNERS or any(str(w)[-4:] in EARNERS for w in r.get("watchers") or [])
    # the budget follows Ko-fi support once support passes it: the last 4 weeks of income, times "share" (1.0 pays
    # out everything that came in over those weeks each week; 0.25 pays out a week's worth)
    kb = pool.get("kofi_budget") or {}
    if kb and KOFI.get("total") is not None:
        try: follow = min(float(kb.get("max") or 1000), max(0.0, float(KOFI.get("total") or 0)) * float(kb.get("share", 1.0)))
        except (TypeError, ValueError): follow = 0.0
        if follow > budget: budget = round(follow, 2)
    unlock = int(pool.get("unlock_verified") or 0)
    for r in rows:
        r["unlocked"] = r.get("bar", r["lifetime_verified"]) >= unlock or r.get("person") in KEPT_UNLOCK
        if r["unlocked"] and r.get("bar", r["lifetime_verified"]) < unlock: r["unlock_kept"] = KEPT_UNLOCK.get(r.get("person"))
    def paid(r): return not r["owner"] and r["unlocked"] and r.get("setup", True)
    def earn(r, rt):
        days = [min(v / 100 * rt, dcap) if dcap else v / 100 * rt for v in r["days"].values()]
        w = sum(days)
        return min(w, wcap) if wcap else w
    total = sum(r["credits"] for r in rows if not r["owner"])
    bill = sum(earn(r, rate) for r in rows if paid(r))
    scaled = budget > 0 and bill > budget and not meso
    eff = rate
    if scaled:                       # bring the rate down until the capped bill fits the budget
        lo, hi = 0.0, rate
        for _ in range(40):
            eff = (lo + hi) / 2
            if sum(earn(r, eff) for r in rows if paid(r)) > budget: hi = eff
            else: lo = eff
        eff = lo
    for r in rows:
        r["uncapped"] = round(r["credits"] / 100 * eff, 2)   # the owner line shows what the rules would pay; he does not take it
        r["pays"] = round(earn(r, eff), 2) if paid(r) else 0
        r["capped"] = paid(r) and r["pays"] < r["uncapped"] - 0.005
    paying = sum(r["pays"] for r in rows)
    return {"rate_per_100": rate, "effective_rate": round(eff, 4), "daily_cap": dcap, "weekly_cap": wcap, "weekly_budget": budget, "kofi_28d": KOFI.get("total"),
            "bill": round(bill, 2), "paying": round(paying, 2), "scaled": scaled, "total_credits": total,
            "min_payout": float(pool.get("min_payout") or 5), "unlock_verified": unlock, "cap_on": cap_on(pool), "uncap_kofi_month": float(pool.get("uncap_kofi_month") or 0), "mesos": meso}

if __name__ == "__main__":
    data_dir, out = sys.argv[1], sys.argv[2]
    pool = load(sys.argv[3], {}) if len(sys.argv) > 3 else {}
    if len(sys.argv) > 4:
        for r in (load(sys.argv[4], {}).get("items") or []):
            if r[6]: VEND[str(r[0]).lower()] = max(VEND.get(str(r[0]).lower(), 0), int(r[6]))
    if len(sys.argv) > 5:
        for k, v in (load(sys.argv[5], {}) or {}).items():
            if str(k).startswith("stream:"): EARN_STREAMS.add(str(k).lower())
            if isinstance(v, str) and v: LINKS[str(k)] = v
    # pay.json same_person: scanner tags the owner has confirmed are one person, for scanners not linked to one account
    for k, v in (pool.get("same_person") or {}).items():
        if isinstance(v, str) and v: LINKS.setdefault(str(k)[:4], v)
    if len(sys.argv) > 4:
        _db = load(sys.argv[4], {}); _kinds = _db.get("kinds") or []
        for r in (_db.get("items") or []):
            KNOWN.add(str(r[0]).lower())
            k = _kinds[r[5]] if len(r) > 5 and isinstance(r[5], int) and r[5] < len(_kinds) else ""
            if str(k).startswith("Equip:") and len(r) > 7 and isinstance(r[7], dict) and (r[7].get("SLOTS") or 0) > 0: EQUIP.add(str(r[0]).lower())
    MESO.update(pool.get("meso") or {})
    if os.environ.get("EARNERS_JSON") and os.path.exists(os.environ["EARNERS_JSON"]):
        _e = load(os.environ["EARNERS_JSON"], {}) or {}
        if isinstance(_e.get("tags"), dict): EARNERS = set(str(k)[:4] for k in _e["tags"])
    STRICT = bool(pool.get("strict"))
    if pool.get("hover_equip_from"): HOVER_EQUIP_FROM = int(datetime.datetime.fromisoformat(str(pool["hover_equip_from"])).replace(tzinfo=ET).timestamp())
    if "hover_credit" in pool: HOVER_RATE = float(pool.get("hover_credit") or 0)
    if "hover_min_price" in pool: HOVER_MIN = int(pool.get("hover_min_price") or 0)
    DIRECT.update(str(x).lower() for x in (pool.get("direct_pay") or []))
    UNPAID.update(str(x).lower()[:4] for x in (pool.get("unpaid_tags") or []) if re.fullmatch(r"[0-9a-f]{4,16}", str(x).lower()))
    if "witness_credit" in pool: WITNESS_RATE = float(pool.get("witness_credit") or 0)
    if "self_to_bar" in pool: SELF_TO_BAR = float(pool.get("self_to_bar") or 0)
    if "cold_bonus" in pool: COLD_BONUS = float(pool.get("cold_bonus") or 0)
    GAP_MULT = float(pool.get("gap_mult") or 1)
    if GAP_MULT != 1:
        GAP_FROM = int(datetime.datetime.fromisoformat(str(pool.get("gap_from") or "2999-01-01")).replace(tzinfo=ZoneInfo("America/Detroit")).timestamp())
        GAP_MIN = int(pool.get("gap_min_days") or GAP_MIN)
        if pool.get("gap_until"): GAP_UNTIL = int(datetime.datetime.fromisoformat(str(pool["gap_until"])).replace(tzinfo=ZoneInfo("America/Detroit")).timestamp())
        GAPS.update({k: v.get("m") or [] for k, v in (load(os.path.join(data_dir, "covhours.json"), {}).get("spots") or {}).items()})
    if pool.get("proof_from"): PROOF_FROM = int(datetime.datetime.fromisoformat(str(pool["proof_from"])).replace(tzinfo=ET).timestamp())
    ledger_path = sys.argv[6] if len(sys.argv) > 6 else None
    if len(sys.argv) > 7: KOFI = load(sys.argv[7], {}) or {}
    ledger = load(ledger_path, {}) if ledger_path else {}
    now = datetime.datetime.now(ET)
    this_wk = week_start(now); last_wk = this_wk - datetime.timedelta(days=7)
    obs = observations(data_dir)
    window_start = int((now - datetime.timedelta(days=12)).timestamp())   # the inbox keeps 14 days; trust the last 12 as complete
    end_all = int((this_wk + datetime.timedelta(days=7)).timestamp())
    if PROOF_FROM:                                       # a sale older than the inbox can't be worked out again: its proof goes
        PROVEN.update({k: [e for e in v if e[0] >= window_start - 7 * 86400] for k, v in (ledger.get("proven") or {}).items()})
    kept_all = credits(obs, 0, end_all)
    life = lifetime_verified(kept_all, ledger, window_start)
    # what has been paid out, per person: data/payouts.json next to pay.json, {"Name": [{"date": "2026-11-02", "amount": 12.5}]}
    payouts = load(sys.argv[8] if len(sys.argv) > 8 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "payouts.json"), {})
    own = {} if pool.get("own_from") and now.astimezone(ET).date().isoformat() >= str(pool["own_from"]) else None      # from that day on, see keep_own
    bal = balances(tally(kept_all, obs, 0, end_all, life, own), ledger, window_start, pool, life, payouts)
    life = collections.Counter({b["person"]: b["bar"] for b in bal})   # weekly rows show the same all-time credit bar
    KEPT_UNLOCK.update({b["person"]: b["unlock_kept"] for b in bal if b.get("unlock_kept")})
    if own is not None: keep_own(own, ledger, window_start)
    if ledger_path:
        if PROOF_FROM: ledger["proven"] = {k: v for k, v in PROVEN.items() if v}
        ledger["updated"] = now.isoformat()
        json.dump(ledger, open(ledger_path, "w", encoding="utf-8"), separators=(",", ":"), sort_keys=True)
    weeks = []
    for a, b in ((this_wk, this_wk + datetime.timedelta(days=7)), (last_wk, this_wk)):
        kept = credits(obs, int(a.timestamp()), int(b.timestamp()))
        rows = tally(kept, obs, int(a.timestamp()), int(b.timestamp()), life)
        weeks.append({"start": a.date().isoformat(), "end": (b - datetime.timedelta(days=1)).date().isoformat(),
                      "current": a == this_wk, "math": payout(rows, pool, a.date().isoformat()), "rows": rows})
    json.dump({"generated": now.isoformat(), "trial": bool(pool.get("trial", False)),
               "rules": {"min_price": MIN_PRICE, "vendor_floor": bool(VEND), "shop_cap_per_day": SHOP_CAP, "self_rate": SELF_RATE, "witnesses": "another person's watcher or a stream capture, within a day of the sale", "earns": "watcher shop scans only", "strict": STRICT, "known_items_only": bool(KNOWN), "hover_credit": HOVER_RATE, "hover_min_price": HOVER_MIN, "witness_credit": WITNESS_RATE, "self_to_bar": SELF_TO_BAR, "cold_bonus": COLD_BONUS, "gap_mult": GAP_MULT if not (GAP_UNTIL and datetime.datetime.now().timestamp() >= GAP_UNTIL) else 1.0, "gap_min_days": GAP_MIN},
               "weeks": weeks, "balances": bal}, open(out, "w", encoding="utf-8"), separators=(",", ":"))
    w = weeks[0]
    print("week of %s: %d contributors, %d credits" % (w["start"], len(w["rows"]), w["math"]["total_credits"]))
    print("  %d contributors flagged for a look" % sum(1 for r in w["rows"] if r.get("flags")))   # counts only: job logs are public
    print("  %d kept pay unlocks, %d of them under the bar now" % (len((ledger.get("unlocked") or {})), sum(1 for b in bal if b.get("unlock_kept"))))   # counts only
