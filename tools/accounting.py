"""How much market information Club FM collected, kept, rejected, held back and used, per source, world and UTC day
(Development Cycle 8, section 5; measures by thread 03). Counts only: no seller, item, channel or scanner names.

  python3 tools/accounting.py ARCHIVE_DIR [--days N] [--out FILE]     the N finished days before today (default 3)

Each day gets one private record, written to Cloudflare R2 as archive/accounting/<day>.json and, with --out, to FILE:

  {"schema": "market-accounting/1", "day", "at",
   "inbox":   {world: {collected_rows, collected_listings, retained_rows, retained_sold, rejected_rows, rejected_why,
                       quarantined_rows, used_rows, not_used_listings}},
   "streams": {world: {collected_listings, retained_rows, rejected_rows, quarantined_listings, used_listings}},
   "notes": [...]}

Inbox (the partner feed and the community FM Watchers):
  collected_rows      distinct rows the watchers sent that day (the sightings copy, tools/scanvault.py)
  collected_listings  distinct listings among the usable rows (seller, item, price, bundle, side), the working store's
                      own identity
  retained_rows       rows in the sightings copy: kept for good (equal to collected_rows when nothing was lost)
  retained_sold       sold sightings the sales ledger holds for the day (tools/salesledger), null when not read
  rejected_rows       rows the pump rejects (no seller, item, price or a bad quantity); rejected_why counts by field
  quarantined_rows    usable rows of a world the site does not keep, held back so they never mix into Windia
  used_rows           rows in the working store the board is built from (data/inbox*.json docs of that day)
  not_used_listings   collected_listings - used_rows when positive: listings the working store trimmed or replaced
                      (tools/inbox.py trim_day; kept in the sightings copy, not lost)
Streams (the stream reader's data/streams.json):
  collected_listings  distinct listings seen in publishes (thread 03's key: channel, src, day, seller, item, price, qty)
  retained_rows       distinct rows in the streams copy (tools/streamvault.py); null when that copy holds no such day
  rejected_rows       incomplete rows kept but never used; the reader's own "unsure" drops are not visible from here
  quarantined_listings  listings with no world placement (finding M: never counted for any world)
  used_listings       listings placed in this world, which the board, hunts, deals and pulse read
World placement of stream rows follows the rule the site runs today: tools/streamworld.py's StreamWorlds when it
exists (finding M, version 2), else the version 1 list (Zenith channels; every other channel counted as Windia, noted).
"""
import collections, datetime, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import inbox, scanvault, streamvault, streamworld
from salesledger import compare

SCHEMA = "market-accounting/1"
PRE = "archive/accounting/"


def _world(r):
    w = r.get("w")
    if not w or w == "Windia": return "Windia"
    return w if w in inbox.WORLDS else "other"


def inbox_day(recs, now):
    """counts of one day's sightings records, by world"""
    out = {}
    lists = collections.defaultdict(set)
    for x in recs:
        r = x.get("r") or {}
        w = _world(r)
        o = out.setdefault(w, {"collected_rows": 0, "retained_rows": 0, "rejected_rows": 0, "rejected_why": {}, "quarantined_rows": 0})
        o["collected_rows"] += 1; o["retained_rows"] += 1
        if "bad" in x:
            why = inbox.why_bad(r)
            if why == "?":          # every field usable: held back for its world (clean_row's world guard)
                o["quarantined_rows"] += 1
            else:
                o["rejected_rows"] += 1
                for part in why.split(", "): o["rejected_why"][part] = o["rejected_why"].get(part, 0) + 1
            continue
        c = inbox.clean_row(dict(r), now) or {}
        lists[w].add(inbox.ident(c))
    for w, o in out.items(): o["collected_listings"] = len(lists[w])
    return out


def used_rows(arch, day):
    """rows of the day in the working store the board is built from, by world"""
    out = {}
    for fn, world in (("inbox.json", "Windia"), ("inbox-zenith.json", "Zenith")):
        p = os.path.join(arch, "data", fn)
        if not os.path.exists(p): continue
        docs = json.load(open(p, encoding="utf-8"))
        n = sum(len(d.get("rows") or []) for d in docs if isinstance(d, dict) and (d.get("day") or str(d.get("at", ""))[:10]) == day)
        out[world] = out.get(world, 0) + n
    return out


def placer(arch):
    """(place(channel, row) -> "Windia" | "Zenith" | None, a note on the rule used). The finding M rule
    (streamworld.StreamWorlds, PR 1001): a row is a world's only when the public classification file is current and
    places its channel or seller there. Unknown, conflicting, stale or missing classification -> None, counted as
    quarantined, never as Windia."""
    data = os.path.join(arch, "data")
    sw = streamworld.StreamWorlds(data)
    if not sw.ok:
        return (lambda ch, r: None), "stream rows: no current world classification file, so every stream row is counted as quarantined (no world)"
    return (lambda ch, r: sw.row_world(ch, r.get("s"))), "stream rows placed by streamworld.StreamWorlds (finding M rule; today's classification applied to the day)"


def streams_day(recs, place, stored):
    out = {}
    blank = lambda: {"collected_listings": 0, "retained_rows": None, "rejected_rows": 0, "quarantined_listings": 0, "used_listings": 0}
    for x in recs:
        if "bad" in x: out.setdefault("none", blank())["rejected_rows"] += 1
    for (ch, src, day, s, i, p, q), e in streamvault.records(recs).items():
        w = place(ch, e["row"]) or "none"
        o = out.setdefault(w, blank())
        o["collected_listings"] += 1
        if w == "none": o["quarantined_listings"] += 1
        else: o["used_listings"] += 1
    if stored:
        by = collections.Counter(place(x.get("h"), x.get("r") or {}) or "none" for x in recs)
        for w, n in by.items(): out.setdefault(w, blank())["retained_rows"] = n
    return out


def day_record(day, arch, sight, ledger_root, streams, stream_stored, place, note, now):
    rec = {"schema": SCHEMA, "day": day, "at": now, "inbox": {}, "streams": {}, "notes": [note]}
    if sight is None: rec["notes"].append("inbox: no sightings copy for this day")
    else:
        rec["inbox"] = inbox_day(sight, now)
        used = used_rows(arch, day)
        for w, o in rec["inbox"].items():
            o["used_rows"] = used.get(w, 0) if w in ("Windia", "Zenith") else 0
            o["not_used_listings"] = max(0, o["collected_listings"] - o["used_rows"])
            o["retained_sold"] = None
        if ledger_root:
            for w in ("Windia", "Zenith"):
                try:
                    got, _ = compare.ledger_sold(ledger_root, w, {day})
                    if w in rec["inbox"]: rec["inbox"][w]["retained_sold"] = len(got.get(day) or {})
                except compare.NotCompared as e:
                    rec["notes"].append("inbox %s: the sales ledger could not be read (%s)" % (w, e))
    if streams is None: rec["notes"].append("streams: no publishes read for this day")
    else:
        rec["streams"] = streams_day(streams, place, stream_stored)
        if not stream_stored: rec["notes"].append("streams: not in the streams copy (counted from the archive's git history)")
    return rec


def main():
    args = sys.argv[1:]
    arch = args[0]
    n = int(args[args.index("--days") + 1]) if "--days" in args else 3
    outp = args[args.index("--out") + 1] if "--out" in args else None
    now = int(time.time())
    today = datetime.date.fromisoformat(streamvault.day_of(now))
    days = [(today - datetime.timedelta(days=k)).isoformat() for k in range(n, 0, -1)]
    place, note = placer(arch)
    sidx = json.loads(scanvault.get_file(scanvault.PRE_SIGHT + "index.json") or b"{}")
    tidx = json.loads(streamvault.S.get_file(streamvault.PRE + "index.json") or b"{}")
    ledger_root = os.path.join(arch, "data", "ledger") if os.path.isdir(os.path.join(arch, "data", "ledger")) else None
    out, problems = [], 0
    for day in days:
        sight = None
        e = sidx.get(day) or {}
        if e.get("sha1"):
            try: _, sight, _ = scanvault.open_sightings(day, scanvault.get_file(e["key"]), e)
            except scanvault.Bad as b: problems += 1; print("  problem inbox %s: the sightings copy %s" % (day, b))
        streams, stored = None, False
        te = tidx.get(day) or {}
        if te.get("sha1"):
            try: _, streams, _ = streamvault.S.open_sightings(day, streamvault.S.get_file(te["key"]), te); stored = True
            except streamvault.S.Bad as b: problems += 1; print("  problem streams %s: the streams copy %s" % (day, b))
        if streams is None and os.path.isdir(os.path.join(arch, ".git")):
            a = streamvault.utc_midnight(day)
            pubs = streamvault.publishes(arch, since=a, until=a + 86400 + 7200)
            streamvault.fetch_blobs(arch, [o for _, _, f in pubs for o in f.values()])
            got, _ = streamvault.read_rows(arch, pubs, want_day=day)
            streams = got.get(day)
        rec = day_record(day, arch, sight, ledger_root, streams, stored, place, note, now)
        body = json.dumps(rec, sort_keys=True, separators=(",", ":")).encode()
        scanvault.put_file(PRE + day + ".json", body)
        if scanvault.get_file(PRE + day + ".json") != body: problems += 1; print("  problem accounting %s: did not read back as written" % day)
        out.append(rec)
        for src in ("inbox", "streams"):
            for w, o in sorted(rec[src].items()):
                print("%s %s %s: %s" % (day, src, w, ", ".join("%s %s" % (k, v) for k, v in sorted(o.items()) if not isinstance(v, dict))))
        for x in rec["notes"][1:]: print("%s note: %s" % (day, x))
    print("accounting: %s" % note)
    if outp: json.dump(out, open(outp, "w"), indent=1, sort_keys=True)
    if problems: raise SystemExit("accounting: %d problem(s)" % problems)


if __name__ == "__main__":
    main()
