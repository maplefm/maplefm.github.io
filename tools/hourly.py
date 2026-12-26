"""The hourly sales behind the equip price charts: data/hourly-windia.json and data/hourly-zenith.json.

The board keeps only a few dozen sales of a busy item, most of them from one or two scans a day, so a chart drawn from it
stacks its dots in columns. The sales ledger (tools/salesledger) holds every sale the scanners saw, for nearly every hour.
Once an hour tools/snapshot.py, with the finished board open in its browser, asks this for the file:

  {"at", "from", "to" (ms, whole hours, 7 days apart), "world",
   "items": {name: {"c": the copies counted ("clean", "usual" or "all", the board's lineBasis),
                    "h": [hours from "from" to the first point, then from each point to the next],
                    "m": [middle sale price in that hour], "l": [middle sale price of the 24 hours around it, 0 = too few],
                    "b": [points where the line starts again]}}}

What counts: only sales, never asking prices, never one under half of what an NPC pays, and only the copies the item's
headline rests on (board.js fmLineCopies). An
item gets in with sales in 24 or more hours on 5 or more days; the others keep the chart drawn from the board. Nothing is filled in: an hour without a sale has no point.
The line starts again after the scanning stopped (3 hours or more without one sale of any item in the world) and after 24
hours without a sale of the item, and never counts sales from the other side of such a break.

What it can't show: the file names no seller, no shop and no number of sales, and holds nothing that happened or reached the pump
in the last 30 minutes. A held deal is held 25 minutes at the longest (worker/src/hold.js MAX_S), and it is an open listing,
which this never reads.
"""
import bisect, collections, json, os, sys, time

HOUR, DAYS = 3600, 7
QUIET = 1800              # nothing newer than this, by either clock; longer than any head start (tests/hourly.py checks it)
MIN_HOURS, MIN_DAYS = 24, 5
HALF, MIN_LINE = 12, 5    # the line: 12 hours each way, 5 sales or more
SHORT = 12                # a stretch of line shorter than this many hours says nothing and is left out
STOPPED, APART = 3, 24    # hours without any sale in the world; hours without a sale of the item


def median(v):
    v = sorted(v); n = len(v)
    return v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2


def window(now):
    """the last 7 days up to the newest hour that ended QUIET seconds ago or earlier, as hours since 1970"""
    to = int(now - QUIET) // HOUR
    return to - DAYS * 24, to


def rows(root, world, now):
    """every sale first seen inside the window: (hour, item, price each, stats read or None)"""
    from salesledger import ledger
    a, z = window(now)
    # two days more than the window, so a sale first seen just before it is not taken for a new one
    day = time.strftime("%Y-%m-%d", time.gmtime((a - 48) * HOUR))
    return [(e["fs"] // HOUR, e["i"], e["p"] / max(1, e["q"] or 1), e["x"]) for e in
            ledger.read(root, world, since=a * HOUR, until=z * HOUR - 1, count="min", from_day=day, before=now - QUIET)
            if isinstance(e.get("p"), (int, float)) and e["p"] > 0]


def stops(hours, a, z):
    """the first hour after each stretch of STOPPED or more hours without a sale of anything"""
    seen, out, last = sorted(set(hours)), [], a - 1
    for h in seen + [z]:
        if h - last > STOPPED: out.append(h)
        last = h
    return out


def series(sales, a, stopped):
    """one item's points from its counted sales [(hour, price)]; None when there are too few"""
    by = collections.defaultdict(list)
    for h, p in sales: by[h].append(p)
    hs = sorted(by)
    if len(hs) < MIN_HOURS or len({h // 24 for h in hs}) < MIN_DAYS: return None
    seg, segs = [hs[0]], []
    for p, h in zip(hs, hs[1:]):
        if h - p > APART or bisect.bisect_right(stopped, h) > bisect.bisect_right(stopped, p): segs.append(seg); seg = []
        seg.append(h)
    segs.append(seg)
    line, brk, k = [], [], 0
    for s in segs:
        if k: brk.append(k)
        for h in s:
            near = [p for g in s[bisect.bisect_left(s, h - HALF):bisect.bisect_right(s, h + HALF)] for p in by[g]]
            line.append(round(median(near)) if len(near) >= MIN_LINE else 0)
        k += len(s)
    run = []                       # no line where it would be a stub: a run of points, broken by a 0 or a new stretch
    for j in range(len(hs) + 1):
        if run and (j == len(hs) or not line[j] or j in brk):
            if hs[run[-1]] - hs[run[0]] < SHORT:
                for r in run: line[r] = 0
            run = []
        if j < len(hs) and line[j]: run.append(j)
    if not any(line): return None
    return {"h": [hs[0] - a] + [y - x for x, y in zip(hs, hs[1:])], "m": [round(median(by[h])) for h in hs], "l": line, "b": brk}


def make(sales, clean, ask, world, now):
    """the file from the window's sales. clean: raw name -> the board's name; ask(q): board.js fmLineCopies"""
    a, z = window(now)
    by, kinds = collections.defaultdict(list), collections.defaultdict(dict)
    for h, i, p, x in sales:
        n = clean.get(i, i); key = json.dumps(x, sort_keys=True)
        by[n].append((h, p, kinds[n].setdefault(key, len(kinds[n]))))
    ans, stopped, items = ask({n: [json.loads(k) for k in kinds[n]] for n in by}), stops([s[0] for s in sales], a, z), {}
    for n, g in ans.items():
        s = series([(h, p) for h, p, k in by[n] if g["k"][k] == "1" and p >= g["min"]], a, stopped)
        if s: items[n] = dict(s, c=g["c"])
    return {"at": int(now * 1000), "from": a * HOUR * 1000, "to": z * HOUR * 1000, "world": world, "items": items}


def build(pg, root, world, out, now=None):
    """called by tools/snapshot.py with the finished public board open; returns a line for its log"""
    now = now or time.time()
    try: old = json.load(open(out, encoding="utf-8"))
    except Exception: old = {}
    if old.get("to") == window(now)[1] * HOUR * 1000: return "hourly sales: this hour's file is there"
    t = time.time(); sales = rows(root, world, now)
    names = pg.evaluate("window.fmNames ? window.fmNames() : {}")
    clean = {k: v["n"] for k, v in names.items() if isinstance(v, dict) and v.get("n")}
    doc = make(sales, clean, lambda q: pg.evaluate("q => window.fmLineCopies(q)", q), world, now)
    if not doc["items"]: return "hourly sales: nothing to draw, the last file stays"
    tmp = out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f: json.dump(doc, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, out)
    return "hourly sales (%s): %d items, %d bytes, %d s" % (world, len(doc["items"]), os.path.getsize(out), time.time() - t)
