"""Full-day sales, private comparison (two weeks): what the sales ledger holds for each Eastern day against what the
market report recorded. Nothing public reads it and nothing public changes.

    python3 tools/fullday.py LEDGER_DIR ITEMDB REPORT_STORE OUT_DIR [--days 14] [--now UNIX]

LEDGER_DIR    the archive's data/ledger (one folder per world)
ITEMDB        the site's data/itemdb.json (names to item ids)
REPORT_STORE  the archive's data/report-store.json (the report's recorded figure per day; Windia only)
OUT_DIR       a folder in the private archive; writes fullday-<newest day>.json and status.json there

Privacy: the job log of the workflow that runs this is public. This tool prints one fixed line and nothing else, never
a count, a name or a price, also when it fails (then only the error's kind). Everything it finds goes to OUT_DIR.
The trial runs for TRIAL_DAYS Eastern days from the first day a run writes (kept in OUT_DIR/start.json), so the two
approved weeks start when it goes live, not on a date fixed beforehand; a trial not started by LAST_START never starts.

Per world and Eastern day (the day of a sale's first sold sighting):
  sales       sale events derived from the ledger's sightings (its own rule: a sold sighting starts a sale when it is
              the first, follows a relist, or comes over 24 h after the last); "min" leaves out the ambiguous
              over-24-hour ones
  merged      events that are one sale read under two names (an item renamed): same seller, same item id, same price and
              stats, first seen within 30 minutes of each other. Counted once. (One listing seen by several scanners is
              already one record in the ledger.)
  possible_repeats  events like that under the same name, seen by different scanners only: either two copies in one
              shop or one listing read two ways. Kept as sales (never hide a real one) and counted here.
  volume      the sum of the listing prices of the sales (a floor where a quantity is unknown)
  unknown_qty sales of an item sold in stacks whose quantity was read as 1 (not confirmed): counted apart
  unmapped    sales whose item name isn't in the item list (counted; such a name is its own item)
  coverage    hours of the day with any sighting, the hours without (gaps) and the longest, and per source the sold
              sightings and hours.
              A day with under 22 hours or a gap over 2 hours is "inadequate" and listed apart.
  report      the market report's recorded sales and volume for the day (Windia), and the ratio
Weeks (Monday to Sunday) and months are added up from the days and checked against a second count made straight from
the events; any difference is written down as not reconciled.
"""
import argparse, collections, datetime, json, os, re, sys, time, contextlib, io

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "salesledger"))

TRIAL_DAYS = 14                # Eastern days a run may write, the first day included (the approval: two weeks)
LAST_START = "2027-01-31"      # no first run after this: the fixed Eastern offset below holds in winter only
MERGE_SECONDS = 30 * 60
MIN_HOURS, MAX_GAP_H = 22, 2
ET = datetime.timezone(datetime.timedelta(hours=-5))   # Eastern standard time: the trial runs in winter only


def norm(s):
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def eday(t):
    return datetime.datetime.fromtimestamp(t, ET).date().isoformat()


def load_items(path):
    items = json.load(open(path, encoding="utf-8"))["items"]
    by = {}
    for r in items: by.setdefault(norm(r[0]), r)
    return by


def kind(row):
    """'stack' for items sold in stacks, 'set' for throwing stars and bullets (a price for the whole set), 'one' for
    equipment and setup items. The market report's own rule."""
    if not row: return None
    i = row[1]
    if i // 10000 in (207, 233): return "set"
    if i >= 2000000 and not 3000000 <= i < 4000000: return "stack"
    return "one"


def events(L, wdir, first_day, last_day):
    """sale events with the scanners that saw them: every sighting in every day file (a sale's earlier sightings and late
    sightings can sit in other days' files), retractions applied. The ledger's own read() rule."""
    fields, sold, opens, gone, hours = {}, {}, {}, set(), collections.defaultdict(set)
    src_hours = collections.defaultdict(lambda: collections.defaultdict(set)); src_sold = collections.defaultdict(collections.Counter)
    for day in L._days(wdir):
        for line in L._day_lines(wdir, day):
            rec = json.loads(line)
            if rec.get("r") == "obs":
                k = rec["id"]
                for t, s in rec.get("s") or ():
                    d = eday(t)
                    if first_day <= d <= last_day:
                        h = datetime.datetime.fromtimestamp(t, ET).hour
                        hours[d].add(h); src_hours[d][s].add(h); src_sold[d][s] += 1
                for t in rec.get("o") or ():
                    d = eday(t)
                    if first_day <= d <= last_day: hours[d].add(datetime.datetime.fromtimestamp(t, ET).hour)
                if rec.get("s"):
                    if k not in fields: fields[k] = {f: rec.get(f) for f in ("i", "p", "q", "x", "sk")}
                    sold.setdefault(k, set()).update((t, s) for t, s in rec["s"])
                if rec.get("o"): opens.setdefault(k, set()).update(rec["o"])
            elif rec.get("r") == "retract": gone.add(rec["e"])
    out = []
    for k, S in sold.items():
        f = fields[k]
        for ev in L.derive(S, opens.get(k, ())):
            e = L.event_id(k, ev["first"])
            if e in gone: continue
            d = eday(ev["first"])
            if first_day <= d <= last_day:
                out.append(dict(f, fs=ev["first"], basis=ev["basis"], src=frozenset(ev["src"] - {None}), day=d))
    return out, hours, src_hours, src_sold


def merge(evs, items):
    """one sale read under two names of one item: same seller, item id, price and stats, first seen within 30 minutes.
    The same under one name, seen by different scanners only, is marked as a possible repeat and kept."""
    groups = collections.defaultdict(list)
    for e in evs:
        row = items.get(norm(e["i"]))
        e["item"] = row[1] if row else "?" + norm(e["i"])
        groups[(e.get("sk"), e["item"], e.get("p"), json.dumps(e.get("x"), sort_keys=True))].append(e)
    kept, merged = [], 0
    for g in groups.values():
        g.sort(key=lambda e: e["fs"])
        taken = []
        for e in g:
            near = [x for x in taken if e["fs"] - x["fs"] <= MERGE_SECONDS]
            twin = next((x for x in near if x["i"] != e["i"]), None)
            if twin is not None: merged += 1; twin["src"] = twin["src"] | e["src"]; continue
            e["repeat"] = any(x["i"] == e["i"] and not (x["src"] & e["src"]) for x in near)
            taken.append(e)
        kept += taken
    return kept, merged


def tally(evs, items):
    t = {"sales": 0, "min": 0, "volume": 0, "unknown_qty": 0, "unmapped": 0, "possible_repeats": 0}
    for e in evs:
        row = items.get(norm(e["i"]))
        t["sales"] += 1; t["min"] += e["basis"] != "gap>24h"; t["volume"] += int(e.get("p") or 0); t["possible_repeats"] += bool(e.get("repeat"))
        if not row: t["unmapped"] += 1
        elif kind(row) == "stack" and (e.get("q") or 1) == 1: t["unknown_qty"] += 1
    return t


def spans(hset):
    """the hours of the day with no sighting, as [first, last] runs"""
    out, run = [], None
    for h in range(24):
        if h in hset: run = None
        elif run is None: run = [h, h]; out.append(run)
        else: run[1] = h
    return out


def gap(hset):
    if not hset: return 24
    hs = sorted(hset); g = hs[0]                      # before the first hour seen
    for a, b in zip(hs, hs[1:]): g = max(g, b - a - 1)
    return max(g, 23 - hs[-1])


def trial_start(out):
    """The trial's first Eastern day: start.json, else the day after the oldest comparison already written (a lost
    start.json never starts the two weeks again), else None (not started)."""
    try: return json.load(open(os.path.join(out, "start.json"), encoding="utf-8"))["start"]
    except (OSError, ValueError, KeyError, TypeError): pass
    try: days = sorted(m.group(1) for m in (re.fullmatch(r"fullday-(\d{4}-\d\d-\d\d)\.json", n) for n in os.listdir(out)) if m)
    except OSError: days = []
    return (datetime.date.fromisoformat(days[0]) + datetime.timedelta(days=1)).isoformat() if days else None


def run(a):
    import ledger as L
    now = a.now or time.time()
    today = eday(now)
    start = trial_start(a.out)
    if start is None:
        if today > LAST_START: return {"skipped": "the trial was not started by " + LAST_START}
        start = today
    end = (datetime.date.fromisoformat(start) + datetime.timedelta(days=TRIAL_DAYS - 1)).isoformat()
    if today > end: return {"skipped": "the trial ended " + end}
    last = (datetime.date.fromisoformat(today) - datetime.timedelta(days=1)).isoformat()   # the newest closed day
    first = (datetime.date.fromisoformat(last) - datetime.timedelta(days=a.days - 1)).isoformat()
    items = load_items(a.itemdb)
    try: store = json.load(open(a.store, encoding="utf-8"))
    except (OSError, ValueError): store = {}
    tot = store.get("tot") or {}
    out = {"made": int(now), "trial": [start, end], "window": [first, last], "rules": {"merge_minutes": MERGE_SECONDS // 60, "min_hours": MIN_HOURS, "max_gap_hours": MAX_GAP_H, "eastern_offset": -5}, "worlds": {}}
    for world in sorted(os.listdir(a.ledger)):
        wdir = os.path.join(a.ledger, world)
        if not os.path.isfile(os.path.join(wdir, "index.json")): continue          # a world's store, not a work folder
        evs, hours, src_hours, src_sold = events(L, wdir, first, last)
        kept, _ = merge(evs, items)
        # the same day counts made again by the ledger's own reader: they must equal the events before merging
        again = collections.Counter(eday(r["fs"]) for r in L.read(a.ledger, world) if first <= eday(r["fs"]) <= last)
        by_day = collections.defaultdict(list)
        for e in kept: by_day[e["day"]].append(e)
        merged_day = collections.Counter(e["day"] for e in evs); kept_day = collections.Counter(e["day"] for e in kept)
        days, inadequate = {}, []
        d = datetime.date.fromisoformat(first)
        while d.isoformat() <= last:
            k = d.isoformat(); row = tally(by_day.get(k, []), items)
            row["merged"] = merged_day[k] - kept_day[k]
            row["ledger_reader_agrees"] = again[k] == merged_day[k]
            row["coverage"] = {"hours": len(hours.get(k, ())), "longest_gap_hours": gap(hours.get(k, set())), "gaps": spans(hours.get(k, set())),
                               "sources": {s[:8]: {"sold_sightings": src_sold[k][s], "hours": len(h)} for s, h in sorted(src_hours[k].items())}}
            row["adequate"] = row["coverage"]["hours"] >= MIN_HOURS and row["coverage"]["longest_gap_hours"] <= MAX_GAP_H
            if not row["adequate"]: inadequate.append(k)
            if world.lower() == "windia" and k in tot:
                r = tot[k]; row["report"] = {"sales": r.get("sales"), "volume": r.get("volume")}
                if r.get("sales"): row["report"]["ratio_sales"] = round(row["sales"] / r["sales"], 2)
                if r.get("volume"): row["report"]["ratio_volume"] = round(row["volume"] / r["volume"], 2)
            days[k] = row; d += datetime.timedelta(days=1)
        # weeks (Monday to Sunday) and months: added up from the days, then counted again straight from the events
        periods = {}
        for label, keyf in (("week", lambda s: (datetime.date.fromisoformat(s) - datetime.timedelta(days=datetime.date.fromisoformat(s).weekday())).isoformat()), ("month", lambda s: s[:7])):
            sums = collections.defaultdict(lambda: collections.Counter()); direct = collections.defaultdict(list)
            for k, row in days.items():
                sums[keyf(k)].update({f: row[f] for f in ("sales", "min", "volume", "unknown_qty", "unmapped", "possible_repeats", "merged")})
                sums[keyf(k)]["days"] += 1; sums[keyf(k)]["inadequate_days"] += not row["adequate"]
                if "report" in row: sums[keyf(k)]["report_sales"] += row["report"]["sales"] or 0; sums[keyf(k)]["report_volume"] += row["report"]["volume"] or 0
            for e in kept: direct[keyf(e["day"])].append(e)
            for p, s in sums.items():
                again = tally(direct.get(p, []), items)
                s = dict(s); s["reconciled"] = all(again[f] == s.get(f, 0) for f in ("sales", "min", "volume", "unknown_qty", "unmapped", "possible_repeats"))
                periods.setdefault(label, {})[p] = s
        out["worlds"][world] = {"days": days, "inadequate_days": inadequate, **periods}
    return out


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("ledger"); p.add_argument("itemdb"); p.add_argument("store"); p.add_argument("out")
    p.add_argument("--days", type=int, default=14); p.add_argument("--now", type=float)
    a = p.parse_args(argv)
    status = os.path.join(a.out, "status.json")
    sink = io.StringIO()
    try:
        with contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):   # nothing the work prints reaches the log
            res = run(a)
            os.makedirs(a.out, exist_ok=True)
            if "skipped" not in res:
                json.dump(res, open(os.path.join(a.out, "fullday-%s.json" % res["window"][1]), "w"), separators=(",", ":"))
                if not os.path.exists(os.path.join(a.out, "start.json")):
                    json.dump({"start": res["trial"][0]}, open(os.path.join(a.out, "start.json"), "w"))
            json.dump({"at": int(time.time()), "ok": True, **({"skipped": res["skipped"]} if "skipped" in res else {})}, open(status, "w"))
        print("full-day comparison: " + ("trial over, nothing written" if "skipped" in res else "written privately"))
        return 0
    except Exception as e:
        try:
            os.makedirs(a.out, exist_ok=True)
            json.dump({"at": int(time.time()), "ok": False, "error": type(e).__name__, "detail": str(e)[:300]}, open(status, "w"))
        except Exception: pass
        print("full-day comparison: not written (%s)" % type(e).__name__)
        return 0      # the market report never fails because of the trial; status.json says what went wrong


if __name__ == "__main__":
    sys.exit(main())
