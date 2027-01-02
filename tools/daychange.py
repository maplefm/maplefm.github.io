"""The 1, 3, 7 and 30 day price changes: data/daychange-windia.json and data/daychange-zenith.json.

One sum for the board, the item pages and the price bot: the middle price of an item's sales on the last full day against the
same on the day 1, 3, 7 or 30 days before it. A day runs midnight to midnight Eastern. Asking prices never count.

  {"world", "day": "2026-12-31" (the last full day), "items": {name: [1 day, 3 days, 7 days, 30 days]}}   null = no figure
  "mids": {name: [middle price of each of the last 8 full days, oldest first]}   null = under LEAST sales that day

No figure, never a guess, when:
  - one of the two days has fewer than LEAST sales of the item;
  - it is a weapon or a piece of armor: copies differ in stats, so a day with more scrolled ones would read as a rise;
  - it is arrows: most of their sales arrive without saying whether one arrow or a bundle was sold;
  - the middle moved but the prices just beside it didn't move the same way: the item sells at two usual prices and the middle
    tipped from one to the other (half of those "moves" are gone again in the other half of the same day's sales);
  - on one day the sales say how many were sold and on the other they don't: a stack's price beside one piece's is no change;
  - the price would be four times up or down: more likely a misread or a changed bundle size than a market.

tools/snapshot.py calls build() with the finished public board open, after the prices are written. The board of the next pass
takes its changes from the file. Each finished day's middle prices are kept in the private daymid-<world>.json, so a pass
reads only the newest days of the sales record (tools/salesledger), and 30 days need no old record. The public file names no
seller, no shop and no number of sales, and a day is used only once it ended QUIET seconds ago: longer than any head start.
"""
import collections, datetime, json, os, sys, time
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
LEAST, SAME, FAR = 5, 0.005, 4    # sales on each day; a smaller change is none; times up or down
COUNTED = 0.25                    # how far two days' shares of sales with a count above 1 may lie apart
GAPS, KEEP, LINE = (1, 3, 7, 30), 31, 8   # LINE: a day and the 7 before it
TOO_FEW = {"Zenith": (1, 3)}      # Zenith sells too little: a move over 1 or 3 days is undone the next day 3 to 4 times in 10
FIRST = 9                         # days read the first time: the pump's time is short. Older days fill up by themselves
QUIET = 1800
AGAIN = 6 * 3600                  # late uploads: a day's file is made again this often until the next day
BACK = 2                          # days read again each time; the sales record needs LEAD more days before them
LEAD = 2


def last_day(now):
    """the newest Eastern day that ended QUIET seconds ago or earlier"""
    return datetime.datetime.fromtimestamp(now - QUIET, ET).date() - datetime.timedelta(days=1)


def median(v):
    v = sorted(v); n = len(v)
    return v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2


def day_of(prices):
    """[middle, sales, a price a little below the middle, one a little above, the share sold as more than one] of a day's
    sales, each (price of one, pieces); joke prices left out"""
    m = median([p for p, _ in prices]); v = sorted(x for x in prices if m / 5 <= x[0] <= m * 5); at = lambda f: v[int(f * (len(v) - 1))][0]
    return [round(median([p for p, _ in v]), 2), len(v), round(at(.35), 2), round(at(.65), 2), round(sum(q > 1 for _, q in v) / len(v), 2)]


def change(was, now):
    if not was or not now or min(was[1], now[1]) < LEAST or was[0] <= 0: return None
    if abs(now[4] - was[4]) > COUNTED: return None
    c = now[0] / was[0] - 1
    if abs(c) < SAME: return 0
    if not 1 / FAR <= 1 + c <= FAR: return None
    if (now[2] - was[2]) * c <= 0 or (now[3] - was[3]) * c <= 0: return None
    return round(c, 4)


def days_from(sales, skip):
    """{day: {item: day_of}} from [(unix time first seen sold, item, price, pieces)]"""
    by = collections.defaultdict(lambda: collections.defaultdict(list))
    for t, i, p, q in sales:
        if not i or not p or i in skip: continue
        # stars and knives are sold as one set whatever the count says, as on the board
        each = (p, 1) if i.endswith(("Throwing Stars", "Throwing Knives")) else (p / max(1, q or 1), q or 1)
        by[datetime.datetime.fromtimestamp(t, ET).date().isoformat()][i].append(each)
    return {d: {i: day_of(v) for i, v in x.items()} for d, x in by.items()}


def make(mids, day, world):
    ago = lambda n: (day - datetime.timedelta(days=n)).isoformat()
    now, items = mids.get(ago(0)) or {}, {}
    for i, v in now.items():
        c = [None if g in TOO_FEW.get(world, ()) else change((mids.get(ago(g)) or {}).get(i), v) for g in GAPS]
        if any(x is not None for x in c): items[i] = c
    # the middle prices themselves, for the two dates and the small line beside a change: the last LINE days, oldest first.
    # Only items with enough sales on both days of a change over at most that long (also when no clear change came out, so
    # the page doesn't say they sell too little), and only days with enough sales
    enough = lambda i, n: (back[LINE - 1 - n].get(i) or (0, 0))[1] >= LEAST; gaps = [g for g in GAPS if g < LINE and g not in TOO_FEW.get(world, ())]
    back = [mids.get(ago(n)) or {} for n in range(LINE - 1, -1, -1)]; price = lambda v: int(v[0]) if v[0] == int(v[0]) else v[0]
    line = {i: [price(d[i]) if i in d and d[i][1] >= LEAST else None for d in back] for i in now if enough(i, 0) and any(enough(i, g) for g in gaps)}
    return {"world": world, "day": day.isoformat(), "items": items, "mids": line}


def no_figure(itemdb):
    """names of the items that never get one: those that carry stats (equipment that isn't a cash outfit), and arrows"""
    return {r[0] for r in json.load(open(itemdb, encoding="utf-8"))["items"] if (r[1] // 1000000 == 1 and not r[4] and r[1] // 10000 < 170) or r[1] // 10000 == 206}


def load(path):
    try: j = json.load(open(path, encoding="utf-8"))
    except (OSError, ValueError): return {}
    return j if isinstance(j, dict) else {}


def save(path, doc):
    with open(path + ".tmp", "w", encoding="utf-8") as f: json.dump(doc, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(path + ".tmp", path)


def build(root, world, clean, skip, folder, now=None):
    """clean: raw name -> the board's name. Returns a line for the pump's log"""
    now = now or time.time(); day = last_day(now); w = world.lower()
    out, kept = os.path.join(folder, "daychange-%s.json" % w), os.path.join(folder, "daymid-%s.json" % w)
    old = load(kept); mids = old.get("days") if isinstance(old.get("days"), dict) else {}
    mids = {d: x for d, x in mids.items() if all(len(v) == 5 for v in x.values())}      # days kept before the share was: read again
    if load(out).get("day") == day.isoformat() and now - (old.get("at") or 0) < AGAIN: return "day changes: made for %s" % day
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from salesledger import ledger
    have = all((day - datetime.timedelta(days=n)).isoformat() in mids for n in range(BACK, 8))
    first = day - datetime.timedelta(days=BACK - 1 if have else FIRST)
    sales = [(e["fs"], clean.get(e["i"], e["i"]), e["p"], e["q"]) for e in
             ledger.read(root, world, count="min", from_day=(first - datetime.timedelta(days=LEAD)).isoformat(), before=now - QUIET)]
    for d, x in days_from(sales, skip).items():
        if first.isoformat() <= d <= day.isoformat(): mids[d] = x
    low = (day - datetime.timedelta(days=KEEP)).isoformat()
    mids = {d: x for d, x in mids.items() if low <= d <= day.isoformat()}
    for d in [first + datetime.timedelta(days=n) for n in range((day - first).days + 1)]: mids.setdefault(d.isoformat(), {})
    doc = make(mids, day, world)
    save(kept, {"at": int(now), "days": mids}); save(out, doc)
    return "day changes (%s): %s, %d items" % (world, day, len(doc["items"]))
