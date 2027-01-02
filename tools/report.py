"""Daily market report, like an end-of-day stock market summary.

Reads every watcher and stream data file, works out each item's price for each day (Eastern time),
and builds a chained price index for the whole market (the Guild FM index) and for each category:
Commodity (ores, gems, drops), Scroll, Weapon, Armor, Potion (potions and food), Cosmetic (Cash Shop)
and Stars. Each index starts at 100 on its first day; a day's move is the geometric mean of the
day-over-day price change of every item seen on both days.

Usage: python3 report.py <data dir> <itemdb.json> <out report.json>
The output keeps its own history, so the index survives old raw data rolling off.
"""
import json, os, sys, glob, math, datetime, statistics
from zoneinfo import ZoneInfo
sys.path.append(os.path.dirname(os.path.abspath(__file__)))
import hold                 # the members' head start: this report is public, so it never counts a listing before its time
import streamworld          # which world each stream-read row belongs to: the board's rule, read from the same file

ET = ZoneInfo("America/New_York")
DATA, DB, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
CATS = ["Commodity", "Scroll", "Weapon", "Armor", "Potion", "Cosmetic", "Stars"]
BLURB = {"Commodity": "ores, gems and drops", "Scroll": "scrolls", "Weapon": "weapons", "Armor": "armor pieces",
         "Potion": "potions and foods", "Cosmetic": "Cash Shop cosmetics", "Stars": "stars and bullets"}

db = {}
for r in json.load(open(DB, encoding="utf-8"))["items"]:
    db.setdefault(r[0].lower(), r)

# The board's own verdict on each item (summary.json, built by the site): movers and the biggest sale only name items
# whose price the board is sure of. No board file means nothing is sure, so nothing is named.
try:
    _BOARD = {r.get("item"): r for r in json.load(open(os.path.join(DATA, "summary.json"), encoding="utf-8")).get("rows") or [] if isinstance(r, dict)}
except Exception:
    _BOARD = {}

def firm(name):
    it = _BOARD.get(name)
    return bool(it) and it.get("kind") == "sale" and bool(it.get("typ")) and not it.get("check") and it.get("conf") != "lead" \
        and not any(str(f).startswith("Rough price") for f in (it.get("flags") or [])) and (it.get("salesN") or 0) >= 3

# Sales whose count wasn't read: a stackable item sold with a count of 1 that nobody confirmed (a stack's price can then
# count as one item's). Off: the report adds up whole prices as before. On: each sale keeps a mark, "Most traded" and the
# day's volume say how many sales had no count, the page says "at least", and the biggest sale says when it was a stack.
# The marks live in their own store key ("volu"), so going back to code without them reads the store as before.
UNREAD_COUNTS = os.environ.get("REPORT_UNREAD_COUNTS", "0") == "1"

def stacks(name):
    """Items that sell in stacks: not equipment, not setup items (chairs, furniture), which hold one per slot, and not
    throwing stars and other thrown items, whose price is always for the whole set (a set counts as one sale)."""
    r = db.get(name.lower())
    return bool(r) and r[1] >= 2000000 and not (3000000 <= r[1] < 4000000) and category(name) != "Stars"

def category(name):
    r = db.get(name.lower())
    if not r:
        return None
    i, cash = r[1], r[4]
    t, sub = i // 1000000, i // 10000
    if t == 1:
        if cash or sub >= 170: return "Cosmetic"
        return "Weapon" if sub >= 130 else "Armor"
    if t == 2:
        if sub in (207, 233): return "Stars"
        if sub == 204: return "Scroll"
        if sub in (200, 201, 202): return "Potion"
        return None
    if t == 4: return "Commodity"
    if t == 5: return "Cosmetic"
    return None

# ---- every shop row, as (day, item, unit price, sold)
# The stream reader can't tell worlds apart, so a stream row counts only when it is placed in Windia (tools/streamworld.py,
# the same rule as the board); a row of a Zenith channel, or one whose world is unknown or stale, counts for no world here.
SW = streamworld.StreamWorlds(DATA)
obs = {}
left_out = {}   # day -> sold stream rows not placed in Windia, so a day saved before this rule can be worked out again
for f in glob.glob(os.path.join(DATA, "*.json")):
    b = os.path.basename(f)
    # another world's scans (inbox-zenith.json, Nov 18) are its own economy: never Windia's prices
    if any(x in b for x in ("icons", "sell", "maintenance", "report", "itemdb", "zenith")):
        continue
    try:
        scans = json.load(open(f, encoding="utf-8"))
    except Exception:
        continue
    if isinstance(scans, dict):
        scans = scans.get("scans") or []
    if isinstance(scans, list): scans = hold.public_docs(scans, DATA)
    seen = set()
    stream = b in streamworld.STREAM_FILES
    for s in scans if isinstance(scans, list) else []:
        if not isinstance(s, dict) or "chat" in (s.get("src") or ""):
            continue
        try:
            st = datetime.datetime.fromisoformat(s["at"]).timestamp()
        except Exception:
            st = None
        ch = str(s.get("by") or "")
        for r in s.get("rows") or []:
            if r.get("k") == "b" or not r.get("p") or r.get("w"):
                continue
            name = (r.get("i") or "").strip()
            cat = category(name)
            if not cat:
                continue
            t = r.get("t") or st
            if not t:
                continue
            # _o tells apart identical copies in one shop (finding O, Dec 21 2026): three at one price are three
            key = (r.get("s"), name, r["p"], r.get("q", 1), r.get("_o", 0), int(t // 3600))
            if key in seen:
                continue
            seen.add(key)
            q = 1 if cat == "Stars" else max(1, r.get("q") or 1)
            day = datetime.datetime.fromtimestamp(t, ET).date().isoformat()
            if stream and SW.row_world(ch, r.get("s")) != "Windia":
                if r.get("so") and SW.ok: left_out[day] = left_out.get(day, 0) + 1   # a stale file proves nothing
                continue
            # su: a stream reader wasn't sure of the seller's name, so the biggest sale is told without one
            qn = max(1, r.get("q") or 1)
            unread = s.get("who") == "Partner" and qn == 1 and stacks(name)
            obs.setdefault(name, []).append((day, r["p"] / q, bool(r.get("so")), r["p"], "" if r.get("su") else r.get("s") or "", t, qn, unread))

# ---- each item's price per day, junk and spot-holder prices left out
daily, sales = {}, {}
for name, rows in obs.items():
    med = statistics.median(u for _, u, *_ in rows)
    by = {}
    for day, u, so, p, s, t, qn, unread in rows:
        if med and (u > med * 5 or u < med / 5):
            continue
        by.setdefault(day, []).append(u)
        if so:
            sales.setdefault(day, []).append((name, u, p, s, t, qn, unread))
    daily[name] = {d: (statistics.median(v), len(v)) for d, v in by.items() if len(v) >= 2}

days = sorted({d for v in daily.values() for d in v})
if not days:
    print("no data"); sys.exit(0)

def prev_day(d):
    """The last earlier day with data, up to 4 days back (nobody may have scanned on a given day)."""
    for k in range(1, 5):
        p = (datetime.date.fromisoformat(d) - datetime.timedelta(days=k)).isoformat()
        if p in days:
            return p
    return (datetime.date.fromisoformat(d) - datetime.timedelta(days=1)).isoformat()

# ---- a lasting store of each item's daily price and each day's sales, so long ranges outlive the raw data
STORE = os.path.join(os.path.dirname(OUT) or ".", "report-store.json")
try:
    store = json.load(open(STORE, encoding="utf-8"))
except Exception:
    store = {}

now = datetime.datetime.now(ET)

def ended(d):
    return (datetime.datetime.fromisoformat(d) + datetime.timedelta(days=1)).replace(tzinfo=ET).timestamp()

def cut_from(d):
    """When tools/inbox.py starts to cut day d's stored rows to 16,000 a scanner (OLD_ROWS_DOC): 7 or 8 PM Eastern the day after."""
    return (datetime.datetime.fromisoformat(d) + datetime.timedelta(days=2)).replace(tzinfo=datetime.timezone.utc).timestamp()

def day_before(name, p):
    """(price, prices seen) of an item on the earlier day p, from all of that day's rows, or None when nothing fair is
    left to compare with. Cut rows are mostly sold ones, which are cheaper: compared with them the day before looked too
    cheap, rises too big and falls too small. So once a day's rows may be cut, only the price saved before that counts."""
    if now.timestamp() < cut_from(p):
        v = daily[name].get(p)
    elif ((store.get("saved") or {}).get(p) or 0) < ended(p) or (store.get("late") or {}).get(p):
        return None
    else:
        v = ((store.get("px") or {}).get(name) or {}).get(p)
    return v if v and v[0] > 0 else None

# ---- the day's own gainers and losers come from sales alone: the middle price of an item's recorded sales that day against
# the day before. The prices above mix asking and sold ones and rest on a part of the sales; the sales record (data/ledger,
# tools/salesledger) keeps every sale the scanners saw. Nothing that reached it in the last 30 minutes is used, as in
# tools/hourly.py. No record, or too few sales on one of the two days: the item isn't named. The lists of the 72 hours and the
# week are made the same way, from the first two days of the range against the last two. The month and longer keep the prices
# above: both their ends cover a week or more, and the record doesn't reach back far enough yet.
SALES_MIN = 20     # sales on each of the two days
SALES_MOVE = 0.02  # a smaller change counts as none
QUIET = 30 * 60
SALES_RANGES = {"3d", "week"}
pieces = {}        # item -> [(Eastern day, price a piece)] of the newest 9 days
sold = {}          # Eastern day -> item -> [middle price a piece, sales, a price a little below the middle, one a little above]
def middle(u):
    """of sales, each (price of one, pieces). The last figure: the share sold as more than one"""
    n = sum(q > 1 for _, q in u) / len(u); u = sorted(p for p, _ in u)
    return [round(statistics.median(u), 2), len(u), u[int(.35 * (len(u) - 1))], u[int(.65 * (len(u) - 1))], n]
def read_sales():
    """the days of the week's range. The day lists need only the newest and the day before them: an older day is kept as
    saved, or has no lists"""
    back = lambda n: (datetime.date.fromisoformat(days[-1]) - datetime.timedelta(days=n)).isoformat()
    first, near = (back(9), back(4)) if days else (None, None)
    root = os.path.join(DATA, "ledger")
    if not first or not os.path.isdir(os.path.join(root, "Windia")): return
    sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "salesledger"))
    import ledger
    # two days more than needed, so a sale first seen just before is not taken for a new one
    early = (datetime.date.fromisoformat(first) - datetime.timedelta(days=2)).isoformat()
    by = {}
    for r in ledger.read(root, "Windia", count="min", from_day=early, before=now.timestamp() - QUIET):
        name = (r["i"] or "").strip(); cat = category(name)
        if not cat or not r["p"]: continue
        d = datetime.datetime.fromtimestamp(r["fs"], ET).date().isoformat()
        if d >= first: by.setdefault(name, []).append((d, (r["p"], 1) if cat == "Stars" else (r["p"] / max(1, r["q"] or 1), r["q"] or 1)))
    pieces.update(by)
    for name, v in by.items():
        v = [x for x in v if x[0] >= near]
        if not v: continue
        med = statistics.median(u[0] for _, u in v); at = {}
        for d, u in v:
            if med / 5 <= u[0] <= med * 5: at.setdefault(d, []).append(u)
        for d, u in at.items():
            sold.setdefault(d, {})[name] = middle(u)

def by_sales(d):
    """(item, change, price, price the day before, sales) of every item the lists may name, lowest first; None when one of
    the two days has no sales on record"""
    return compare(sold.get((datetime.date.fromisoformat(d) - datetime.timedelta(days=1)).isoformat()), sold.get(d))

def range_by_sales(start, end):
    """the same over a range: its first two days against its last two; None when one end has no sales on record"""
    nxt = (datetime.date.fromisoformat(start) + datetime.timedelta(days=1)).isoformat()
    bef = (datetime.date.fromisoformat(end) - datetime.timedelta(days=1)).isoformat()
    a, b = {}, {}
    for name, v in pieces.items():
        v = [x for x in v if start <= x[0] <= end]
        if not v: continue
        med = statistics.median(u[0] for _, u in v); v = [x for x in v if med / 5 <= x[1][0] <= med * 5]
        for at, lo, hi in ((a, start, nxt), (b, bef, end)):
            u = [p for d, p in v if lo <= d <= hi]
            if u: at[name] = middle(u)
    return compare(a, b) if bef > nxt else None

def compare(a, b):
    if not a or not b: return None
    out = []
    for name, (u, n, low, high, counted) in b.items():
        was = a.get(name)
        if not was or min(n, was[1]) < SALES_MIN or not was[0] or not firm(name) or category(name) in MOVER_SKIP: continue
        if abs(counted - was[4]) > 0.25: continue      # one day's sales say how many were sold, the other's don't: no change
        c = u / was[0] - 1
        # sales at two usual prices can tip the middle from one to the other: the prices beside it must have moved that way too
        if (low - was[2]) * c <= 0 or (high - was[3]) * c <= 0: continue
        if abs(c) >= SALES_MOVE and 0.25 <= c + 1 <= 4: out.append((name, c, u, was[0], n))
    return sorted(out, key=lambda x: (x[1], x[0]))

# Each day made this way carries a mark of its own ("lists"), and the page shows only marked days' lists: the lists saved
# for earlier days were worked out from cut rows. REPORT_DAILY_LISTS=0 leaves a day's lists out of the page and the nightly
# post; the 72 hours, the week and longer ranges keep theirs either way, and the day still counts how many items rose and fell.
DAILY_LISTS = os.environ.get("REPORT_DAILY_LISTS", "1") == "1"
try: read_sales()
except Exception as e:
    sold, pieces = {}, {}; print("market report: the sales record could not be read, no gainers and losers:", type(e).__name__)
MOVER_MIN = 10   # prices seen at each end of a range before an item can be one of its top gainers or losers
# Weapons and armor are left out of the gainers and losers (Dec 22 2026): an item's day price here mixes clean and scrolled
# copies, asking and sold, so a day with more scrolled copies on sale read as a rise (Red Shouldermail +196% in a week
# while clean copies sold about 10% lower). They come back when movers compare clean sales with clean sales.
MOVER_SKIP = {"Weapon", "Armor"}

def move(d, cat=None):
    """Geometric mean of each item's change from the day before's saved price, and how many rose and fell."""
    p = prev_day(d); logs = []; rose = fell = 0
    for name, v in daily.items():
        if cat and category(name) != cat:
            continue
        was = day_before(name, p) if d in v else None
        if was:
            r = max(0.5, min(2.0, v[d][0] / was[0]))
            logs.append(math.log(r))
            if r > 1.02: rose += 1
            elif r < 0.98: fell += 1
    if not logs:
        return None
    return {"f": math.exp(sum(logs) / len(logs)), "n": len(logs), "rose": rose, "fell": fell}

try:
    old = json.load(open(OUT, encoding="utf-8"))
except Exception:
    old = {}
hist = old.get("history", {})       # day -> {index name -> value}

series = {}
for key in ["Market"] + CATS:
    cat = None if key == "Market" else key
    val = None; out = {}
    all_days = sorted(set(days) | {d for d, h in hist.items() if key in h})
    # a day already published stays as published: only the last two days are worked out again (yesterday may have been
    # partial when it ran), each chained from the stored day before. Dec 5 2026: the index was rebuilt from whatever raw
    # data was still in the window, so the posts read 22.69, 14.52, 10.36 on Dec 1 to 3 while saying +8.9%, +3.3%, -1.6%
    fresh = set(days[-2:])
    for d in all_days:
        m = move(d, cat) if d in days else None
        if d in hist and key in hist[d] and d not in fresh:
            val = hist[d][key]
        elif m and val is not None and prev_day(d) in out:      # chained from the previous day with data
            val = val * m["f"]
        elif val is None:
            val = 100.0
        out[d] = round(val, 2)
    series[key] = out

for d in sorted({d for s in series.values() for d in s}):
    hist[d] = {k: s[d] for k, s in series.items() if d in s}

# ---- one report per day with data; the newest is the headline (the job runs just before midnight Eastern)
def traded(name, v):
    """A "Most traded" row: sales seen and their mesos; with the switch on, how many of those sales had no count."""
    x = {"item": name, "sales": v[0], "volume": v[1], "cat": category(name)}
    if UNREAD_COUNTS and len(v) > 2 and v[2]:
        x["unread"] = v[2]
    if UNREAD_COUNTS and len(v) > 3 and v[3]:
        x["unread_days_missing"] = v[3]        # the count above is then only a floor
    return x

def biggest(b):
    x = {"item": b[0], "price": b[2], "seller": b[3]}
    if UNREAD_COUNTS:
        if b[5] > 1:                           # a stack (or a set of stars), its count read: the price is for all of them
            x["qty"] = b[5]
            if category(b[0]) == "Stars": x["set"] = True
        elif b[6]: x["unread"] = True         # count not read: most likely one, not confirmed
    return x

def make(today):
    def card(key):
        s = series[key]; ds = [d for d in sorted(s) if d <= today]
        cur = s.get(today); prv = s.get(prev_day(today))
        m = move(today, None if key == "Market" else key)
        n_items = sum(1 for name in daily if (key == "Market" or category(name) == key) and today in daily[name])
        return {"name": key, "value": cur, "chg": (cur / prv - 1) if cur and prv else None,
                "series": [[d, s[d]] for d in ds[-30:]], "rose": m["rose"] if m else 0, "fell": m["fell"] if m else 0,
                "items": n_items, "blurb": BLURB.get(key, "items")}
    named = by_sales(today) if DAILY_LISTS else None; movers = named or []
    fmt = lambda x: {"item": x[0], "chg": round(x[1], 4), "price": round(x[2]), "was": round(x[3]), "seen": x[4], "cat": category(x[0])}
    day_sales = sales.get(today, [])
    vol = {}
    for name, u, p, sl, t, qn, unread in day_sales:
        v = vol.setdefault(name, [0, 0, 0]); v[0] += 1; v[1] += p; v[2] += unread
    return dict({"lists": "sales"} if named is not None else {}, **{
        "day": today,
        "market": card("Market"),
        "categories": [card(c) for c in CATS],
        "gainers": [fmt(x) for x in movers[::-1][:8] if x[1] > 0],
        "losers": [fmt(x) for x in movers[:8] if x[1] < 0],
        "most_traded": [traded(k, v) for k, v in sorted(vol.items(), key=lambda kv: -kv[1][1])[:8]],
        "biggest_sale": (lambda b: biggest(b) if b else None)(max((x for x in day_sales if firm(x[0])), key=lambda x: x[2], default=None)),
        "stats": dict({"sales": len(day_sales), "volume": sum(x[2] for x in day_sales),
                       "listings": sum(1 for v in obs.values() for r in v if r[0] == today),
                       "items": sum(1 for v in daily.values() if today in v)},
                      **({"unread": sum(1 for x in day_sales if x[6])} if UNREAD_COUNTS else {})),
    })

# the day being closed: today in Eastern time, or yesterday when the run lands after midnight. GitHub often starts
# the 11:55 PM run hours late, so any run before noon closes the day before.
close = (now.date() - datetime.timedelta(days=1 if now.hour < 12 else 0)).isoformat()

# ---- the lasting store (read above): each item's daily price and each day's sales, so long ranges outlive the raw data
px = store.setdefault("px", {}); dv = store.setdefault("vol", {}); tot = store.setdefault("tot", {}); big = store.setdefault("big", {})
volu = store.setdefault("volu", {}) if UNREAD_COUNTS else store.get("volu", {})

past = old.get("days", {})
# A saved day is replaced only by a run that counts at least as many sales. The raw data a later run reads can hold fewer
# of a day's rows than the run that saved it. A day never saved before is always worked out.
def saved_sales(d):
    return max(((past.get(d) or {}).get("stats") or {}).get("sales") or 0, (tot.get(d) or {}).get("sales") or 0) if (d in past or d in tot) else None

# A day saved after it had ended that suddenly counts half as many sales again, or more, is more likely counted twice
# (the same rows in two files) than found again: it stays as saved, and the run says so. A day saved before its end
# (the run that also saves the day just begun, or a late or missed night) may still grow without limit.
saved_at = store.setdefault("saved", {})   # when each day's figures were saved (unix time)
DOUBLE = 1.5
store.pop("sold", None)                    # kept for a short while, read by nothing now
late = store.setdefault("late", {})        # days first saved when their rows may already have been cut: no fair price
made = {d: make(d) for d in days}
# days saved with stream rows placed by world. A day saved before that counted every stream row as Windia's: it is
# worked out again once without the rows now left out (they count in the comparison), unless it also lost rows
by_world = store.setdefault("sw", {})
sw_left = store["swLeft"] = {}   # this run's days first saved under the rule: the rows left out, for tools/reportdays.py
def stays(d):
    was, now_n = saved_sales(d), made[d]["stats"]["sales"]
    if was is None: return False
    if now_n + (0 if by_world.get(d) else left_out.get(d, 0)) < was: return True
    # as many sales but fewer listings: the day's rows were cut since, and its prices would rest on what is left
    if now_n >= was and now.timestamp() >= cut_from(d) and saved_at.get(d, 0) >= ended(d) and (by_world.get(d) or not SW.ok) and made[d]["stats"]["listings"] < ((tot.get(d) or {}).get("listings") or 0): return True
    if saved_at.get(d, 0) >= ended(d) and was >= 20 and now_n >= DOUBLE * was:
        print("market report: %s now counts %d sales against %d saved; kept as saved" % (d, now_n, was))
        return True
    return False
keep = {d for d in days if stays(d)}

for d in days:
    if d not in keep:
        past[d] = made[d]
latest = close if close in past else max(d for d in past if d <= close) if any(d <= close for d in past) else days[-1]

for name, v in daily.items():
    for d, (m, n) in v.items():
        if d not in keep:
            px.setdefault(name, {})[d] = [round(m, 2), n]
if SW.ok:   # a day worked out again without another world's rows drops the items only those rows had
    redo = {d for d in days if d not in keep and not by_world.get(d)}
    for name in list(px):
        for d in [d for d in px[name] if d in redo and d not in daily.get(name, {})]: del px[name][d]
        if not px[name]: del px[name]
for d in days:
    if d in keep:
        continue
    vol = {}
    for name, u, p, sl, t, qn, unread in sales.get(d, []):
        x = vol.setdefault(name, [0, 0, 0]); x[0] += 1; x[1] += p; x[2] += unread
    dv[d] = {k: v[:2] for k, v in vol.items()}
    if UNREAD_COUNTS:
        volu[d] = {k: v[2] for k, v in vol.items() if v[2]}
    tot[d] = past[d]["stats"]
    if saved_at.get(d, 0) < ended(d) and now.timestamp() >= cut_from(d): late[d] = 1
    saved_at[d] = int(now.timestamp())
    if SW.ok:
        if not by_world.get(d): sw_left[d] = left_out.get(d, 0)
        by_world[d] = 1
    big[d] = past[d]["biggest_sale"]
json.dump(store, open(STORE, "w", encoding="utf-8"), separators=(",", ":"))

RANGES = [("3d", "72 hours", 3), ("week", "Week", 7), ("month", "Month", 30), ("quarter", "Quarter", 91), ("year", "Year", 365), ("all", "All time", None)]
all_days = sorted(set(px_d for v in px.values() for px_d in v) | set(hist))
first = all_days[0] if all_days else latest

def at_or_before(series, d):
    ks = [k for k in sorted(series) if k <= d]
    return (ks[-1], series[ks[-1]]) if ks else (None, None)

def make_range(key, label, n):
    end = latest
    start = first if n is None else max(first, (datetime.date.fromisoformat(end) - datetime.timedelta(days=n)).isoformat())
    span = max(1, (datetime.date.fromisoformat(end) - datetime.date.fromisoformat(start)).days)
    edge = max(1, span // 4)       # the first and last quarter of the range set the start and end prices
    def card(k):
        s = series[k]; s0d, s0 = at_or_before(s, start); cur = s.get(end) or at_or_before(s, end)[1]
        if s0 is None: s0d, s0 = min(s), s[min(s)]
        ds = [d for d in sorted(s) if s0d <= d <= end]
        rose = fell = items = 0
        for name, v in px.items():
            if k != "Market" and category(name) != k: continue
            a = [v[d][0] for d in sorted(v) if start <= d <= end]
            if not a: continue
            items += 1
            if len(a) >= 2:
                if a[-1] > a[0] * 1.02: rose += 1
                elif a[-1] < a[0] * 0.98: fell += 1
        return {"name": k, "value": cur, "chg": (cur / s0 - 1) if cur and s0 else None, "series": [[d, s[d]] for d in ds],
                "rose": rose, "fell": fell, "items": items, "blurb": BLURB.get(k, "items")}
    movers = []
    for name, v in px.items():
        ds = sorted(d for d in v if start <= d <= end)
        if len(ds) < 2: continue
        lo_end = (datetime.date.fromisoformat(start) + datetime.timedelta(days=edge)).isoformat()
        hi_start = (datetime.date.fromisoformat(end) - datetime.timedelta(days=edge)).isoformat()
        a = [d for d in ds if d <= lo_end]; b = [d for d in ds if d >= hi_start and d not in a]
        if not a or not b: continue
        pa = statistics.median(v[d][0] for d in a); pb = statistics.median(v[d][0] for d in b)
        na = sum(v[d][1] for d in a); nb = sum(v[d][1] for d in b)
        if min(na, nb) < MOVER_MIN or not pa or not (0.25 <= pb / pa <= 4) or not firm(name) or category(name) in MOVER_SKIP: continue
        movers.append((name, pb / pa - 1, pb, pa, na + nb))
    # "lists": "sales" = made from recorded sales; "none" = the record couldn't be read, so none are shown
    lists = None
    if key in SALES_RANGES:
        named = range_by_sales(start, end); movers = named or []; lists = "none" if named is None else "sales"
    movers.sort(key=lambda x: x[1])
    fmt = lambda x: {"item": x[0], "chg": round(x[1], 4), "price": round(x[2]), "was": round(x[3]), "seen": x[4], "cat": category(x[0])}
    vol = {}
    for d in dv:
        if start < d <= end or (start == first and d == start):
            for name, (c, m) in dv[d].items():
                x = vol.setdefault(name, [0, 0, 0, 0]); x[0] += c; x[1] += m
                # a day stored without the marks can't say how many of a stackable item's sales had no count
                if d in volu: x[2] += volu[d].get(name, 0)
                elif UNREAD_COUNTS and stacks(name): x[3] += 1
    tdays = [d for d in tot if start < d <= end or (start == first and d == start)]
    bigs = [big[d] for d in tdays if big.get(d)]
    return {"key": key, "label": label, "start": start, "end": end, **({"lists": lists} if lists else {}),
            "market": card("Market"), "categories": [card(c) for c in CATS],
            "gainers": [fmt(x) for x in movers[::-1][:8] if x[1] > 0], "losers": [fmt(x) for x in movers[:8] if x[1] < 0],
            "most_traded": [traded(k, v) for k, v in sorted(vol.items(), key=lambda kv: -kv[1][1])[:8]],
            "biggest_sale": max(bigs, key=lambda b: b["price"]) if bigs else None,
            "stats": dict({"sales": sum(tot[d]["sales"] for d in tdays), "volume": sum(tot[d]["volume"] for d in tdays),
                      "listings": sum(tot[d]["listings"] for d in tdays),
                      "items": sum(1 for v in px.values() if any(start <= d <= end for d in v)), "days": len(tdays)},
                      # days stored before the switch have no count of unread sales: "at least" is then still true,
                      # but the number of unread sales is only a floor, so the page says "some" instead of a number
                      **({"unread": sum(tot[d].get("unread") or 0 for d in tdays),
                          "unread_days_missing": sum(1 for d in tdays if "unread" not in tot[d])} if UNREAD_COUNTS else {}))}

report = dict(past[latest])
report["generated"] = datetime.datetime.now(ET).isoformat(timespec="seconds")
report["history"] = hist
# A day page that is kept, or older than any run touches, still follows today's rule for which items the gainers and
# losers may name (weapons and armor are left out, Dec 22 2026)
for d, pg in past.items():
    for k in ("gainers", "losers"):
        if isinstance(pg.get(k), list):
            pg[k] = [x for x in pg[k] if (x.get("cat") or category(x.get("item") or "")) not in MOVER_SKIP]
report["days"] = {d: past[d] for d in sorted(past)[-45:]}
report["ranges"] = {k: make_range(k, lb, n) for k, lb, n in RANGES}
report["first"] = first
if UNREAD_COUNTS: report["unread_counts"] = True   # the page and posts show the marks only while the switch is on
# names read off the screen in the last 3 days that the item list does not know: new Nexon items the list has not
# caught up with, or misreads that keep coming back. Shown on the report so the owner notices either.
unk = {}
for f in glob.glob(os.path.join(DATA, "*.json")):
    b = os.path.basename(f)
    if any(x in b for x in ("icons", "sell", "maintenance", "report", "itemdb", "credits", "ranks", "summary", "discord", "inbox_state", "inbox_block", "names", "zenith")):
        continue
    try: scans = json.load(open(f, encoding="utf-8"))
    except Exception: continue
    if isinstance(scans, dict): scans = scans.get("scans") or []
    cut = (datetime.datetime.now(ET) - datetime.timedelta(days=3)).isoformat()
    for sc in scans if isinstance(scans, list) else []:
        if not isinstance(sc, dict) or "chat" in str(sc.get("src") or "") or str(sc.get("at") or "") < cut: continue
        for r in sc.get("rows") or []:
            n = str(r.get("i") or "").strip()
            if not n or n.lower() in db or n.endswith("…") or "cut off" in n or len(n) < 6: continue
            u = unk.setdefault(n, [0, set()]); u[0] += 1; u[1].add(str(r.get("s") or ""))
report["unknown"] = [{"item": k, "listings": v[0], "sellers": len(v[1])} for k, v in sorted(unk.items(), key=lambda kv: -len(kv[1][1])) if len(v[1]) >= 3][:25]
json.dump(report, open(OUT, "w", encoding="utf-8"), separators=(",", ":"))
print(latest, "market", report["market"]["value"], report["market"]["chg"], "items", report["stats"]["items"], "days", len(report["days"]))
for k, r in report["ranges"].items():
    print(" ", k, r["start"], "->", r["end"], "market", r["market"]["chg"], "sales", r["stats"]["sales"], "gainers", len(r["gainers"]), "top", r["gainers"][:1])
