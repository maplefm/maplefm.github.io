#!/usr/bin/env python3
"""Lifetime totals for the front page: listings scanned, shops visited, sales caught, items priced, hours scanned.

   python3 tools/lifetime.py DATA_DIR PRIVATE.json PUBLIC.json [ITEMS_SEED.json]

Counting rules (the owner approved them on Nov 28 2026):
  listings  one per listing, per scanner, per day it was seen (Eastern days). The same listing seen again the same
            day counts once; seen by two scanners, or on two days, it counts each time.
  shops     one per shop visit: a seller's shop in one scanner's upload.
  sales     one per sold listing, per scanner, per day, the same way as listings.
  items     every item in the game's item list that has ever had a price on the board (a typical price), counted
            once. Records start Oct 23 2026, from the public price file's history sampled every 3 hours (287 copies,
            data/lifetime-seed.json); earlier days can't be added, and an item priced only between two samples was
            missed until it's priced again.
  hours     clock hours (Eastern) in which anything was scanned. Hour-by-hour records start Oct 24 2026.
Every scanner counts, the owner's partner included (he's left off the ladder, not out of the totals). A day already
counted keeps the bigger of its old and new counts, as the ladder does, so a trimmed file never lowers a total.
One scan counts once, whatever name it stands under (Dec 27 2026): a row left behind by a corrected name, another
spelling, a "Name-tag", a ladder name or a stream's other name is joined to the row it belongs to, the bigger count of
each day staying (one_row, channels). Only taking such a double count out makes a total go down.

PRIVATE.json keeps the per-scanner days, the item names and the hours (it stays in the private archive);
PUBLIC.json has the totals only, with no seller or scanner names.
"""
import sys, os, re, json, glob, datetime, itertools

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ranks   # the same tally the ladder uses, so the two never disagree on what a scan is


ZEN_FILE = "inbox-zenith.json"


def load(p, default):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return default


def names_now(data_dir):
    """Install tag -> the name that scanner sends now, from the small per-scanner files of the inbox's state (tools/statefile.py)."""
    out = {}
    for p in glob.glob(os.path.join(glob.escape(data_dir), "inbox_state", "ids", "*.json")):
        j = load(p, None); me = j.get("me") if isinstance(j, dict) else None
        if isinstance(me, dict) and me.get("nm") and me.get("tag") != "none": out[me.get("tag") or os.path.basename(p)[:4]] = str(me["nm"])
    return out


def move(led, old, to):
    for day, v in led.pop(old).items(): ranks.bigger(led, to, day, v)


def one_row(led, past, kept, as_names):
    """The rows of one scanner become one row, before this pass's scans go in. Same scans, so each day keeps its bigger
    count, never the sum."""
    row = lambda n: next((w for w in led if w.lower() == n.lower()), n)
    for old, to in as_names.items():           # a scanner whose scans moved to a ladder name left its first days behind
        old, to = row(old), row(to)
        if old != to and old in led: move(led, old, to)
    for k in [k for k in led if re.search(r".-[0-9a-f]{4}$", k)]:          # "Name-tag": a second scanner under one name
        if any(k.lower() == n.lower() for n, _ in ranks.FILED.values()): continue      # its scans still come under this name: moved, they would come in again
        base, _, tag = k.rpartition("-"); base = row(base); to = ranks.OWNER.get(tag)
        # nobody knows whose it is now, or somebody else's: a day that also stands under the bare name is counted there once
        side = k if not to else base if to.lower() != base.lower() else None
        if side:
            for day in [d for d, v in led[k].items() if led.get(base, {}).get(d) == v]: del led[side][day]
            if side in led and not led[side]: del led[side]
        if to: move(led, k, row(to))
    ranks.renamed(led, past, kept)
    ranks.one_spelling(led)


SAME_DAYS, SAME_ROWS = 3, 5     # on the real ledger two different streams never agreed on more than one such day


def channels(led, streams, same):
    """A stream's feed can change the name it gives a channel and file the kept days under the new one again. Two streams
    whose sales, shops and rows are all equal on 3 or more days are one channel. The names found stay in `same`, so an
    old name that comes back for a day or two is still known."""
    for old, to in list(same.items()):
        old, to = ranks.spelled(old), ranks.spelled(to)
        if old in led and old != to: move(led, old, to)
    by = {}
    for n, days in led.items():
        if n.lower() in streams:
            for day, v in days.items():
                if v[2] >= SAME_ROWS: by.setdefault((day, tuple(v)), []).append(n)
    pairs = {}
    for ns in by.values():
        for p in itertools.combinations(sorted(ns), 2): pairs[p] = pairs.get(p, 0) + 1
    shared = lambda p: sum(d in led[p[1]] for d in led[p[0]])          # and on at least half the days both have: small numbers agree by chance
    for p in sorted(p for p, n in pairs.items() if n >= SAME_DAYS and 2 * n >= shared(p)):
        a, b = (ranks.spelled(same.get(n, n)) for n in p)
        if a == b: continue
        old, to = sorted((a, b), key=lambda n: (len(led[n]), n))       # the longer record keeps its name
        move(led, old, to)
        for n in [n for n, t in same.items() if t == old]: same[n] = to
        same[old] = to; same.pop(to, None)


def main():
    data_dir, priv_p, pub_p = sys.argv[1], sys.argv[2], sys.argv[3]
    seed_p = sys.argv[4] if len(sys.argv) > 4 else ""
    st = load(priv_p, None)
    if not isinstance(st, dict) or st.get("v") != 1:
        # first run: the ladder's ledger holds every scanner's days since launch, except the partner's, which are all
        # still in the inbox (he started Nov 27) and come in with the tally below
        led = load(os.path.join(data_dir, "ranks.json"), {}).get("who") or {}
        st = {"v": 1, "who": {w: dict(d) for w, d in led.items()}, "items": [], "hours": []}
        seed = load(seed_p, {}) if seed_p else {}
        st["items"] = sorted(set(seed.get("items") or []))
        print("seeded:", len(st["who"]), "scanners,", len(st["items"]), "items")
    # this pass's scans, everyone included, one world at a time: Windia from every file but inbox-zenith.json, Zenith
    # from inbox-zenith.json only (each world is its own economy, so its own totals; owner's call, Nov 28 2026)
    ranks.OFF_TAGS, ranks.OFF_NAMES = set(), set()
    ranks.OWNER.update(names_now(data_dir))
    files = dict(ranks.FILES)
    ranks.FILES = {f: n for f, n in files.items() if f != ZEN_FILE}
    win = ranks.tally(data_dir); wfiled = ranks.FILED
    ranks.FILES = {ZEN_FILE: files.get(ZEN_FILE)}; ranks.FILED = {}
    zen = ranks.tally(data_dir); zfiled = ranks.FILED
    ranks.FILES = files
    if "zen" not in st:
        # once: until Nov 28 2026 Zenith scans were counted in Windia's totals. Those days are all still in the inbox,
        # so Windia's count for them is redone from Windia's scans alone (bigger-of would keep the mixed count)
        for who, days in zen.items():
            for day in days:
                c = win.get(who, {}).get(day)
                if c: st["who"].setdefault(who, {})[day] = [c["s"], len(c["h"]), c["r"]]
                else: st["who"].get(who, {}).pop(day, None)
        st["zen"] = {"who": {}, "hours": []}
    if st.get("tz") != "America/New_York":
        ranks.retz(st["who"], win); ranks.retz(st["zen"]["who"], zen); st["tz"] = "America/New_York"
    # one scanner, one row: what the ranks know about names, plus the names this ledger met itself (private, like the ledger)
    ladder = load(os.path.join(data_dir, "ranks.json"), {})
    past = ranks.past_names(data_dir)
    for tag, ns in (st.get("names") or {}).items(): past[tag] = past.get(tag, []) + [n for n in ns if n not in past.get(tag, [])]
    streams = {str(n).lower() for n in set(ladder.get("stream") or []) | ranks.STREAMS}
    kept = streams | {str(n).lower() for n in list(files.values()) + list(ranks.RANK_AS.values()) if n}
    as_names = {k: v for k, v in {**(ladder.get("as") or {}), **ranks.AS_NAMES}.items() if v in ranks.RANK_AS.values()}
    for led, scans, filed, same in ((st["who"], win, wfiled, st.setdefault("same", {})), (st["zen"]["who"], zen, zfiled, st["zen"].setdefault("same", {}))):
        ranks.FILED = filed
        one_row(led, past, kept, as_names); ranks.one_look(scans)
        for tag, (now, _) in filed.items():
            if now not in past.setdefault(tag, []): past[tag].append(now)
        for who, days in scans.items():
            w = led.setdefault(who, {})
            for day, c in days.items():
                new = [c["s"], len(c["h"]), c["r"]]
                w[day] = [max(a, b) for a, b in zip(w.get(day, [0, 0, 0]), new)]
        channels(led, streams, same)
    st["names"] = past
    # Zenith's hours, from its own rows (the pulse is Windia's)
    zh = set(st["zen"].get("hours") or [])
    zdocs = ranks.hold.public_docs(load(os.path.join(data_dir, ZEN_FILE), []), data_dir, "Zenith")
    for d in zdocs if isinstance(zdocs, list) else []:
        for r in (d.get("rows") or []) if isinstance(d, dict) else []:
            if isinstance(r.get("t"), (int, float)):
                x = datetime.datetime.fromtimestamp(r["t"], ranks.ET); zh.add(x.date().isoformat() + "|" + str(x.hour))
    st["zen"]["hours"] = sorted(zh)
    # Zenith's items priced: from Zenith's own board (summary-zenith.json, from Nov 28 2026), the game list's names only
    zi = set(st["zen"].get("items") or [])
    zi |= {r["item"] for r in load(os.path.join(data_dir, "summary-zenith.json"), {}).get("rows") or [] if isinstance(r, dict) and r.get("item") and r.get("typ")}
    st["zen"]["items"] = sorted(zi)
    # items with a typical price on the board right now
    summ = load(os.path.join(data_dir, "summary.json"), {})
    items = set(st.get("items") or [])
    items |= {r["item"] for r in summ.get("rows") or [] if isinstance(r, dict) and r.get("item") and r.get("typ")}
    # only names in the game's item list: a name the reader cut short or misread ("Arc Statt") is not an item
    db = load(os.path.join(data_dir, "itemdb.json"), {}).get("items") or []
    known = {str(x[0]).lower() for x in db if x}
    if known: items = {i for i in items if i.lower() in known}
    if known: st["zen"]["items"] = sorted(i for i in st["zen"]["items"] if i.lower() in known)
    st["items"] = sorted(items)
    # hours with any scan, from the pulse's hour-by-hour record
    hours = set(st.get("hours") or [])
    for day, d in (load(os.path.join(data_dir, "pulse.json"), {}).get("days") or {}).items():
        for h, v in (d.get("hours") or {}).items():
            if isinstance(v, dict) and v.get("n"): hours.add(day + "|" + str(h))
    st["hours"] = sorted(hours)
    days = sorted({d for w in st["who"].values() for d in w})
    tot = lambda i: sum(v[i] for w in st["who"].values() for v in w.values())
    zdays = sorted({d for w in st["zen"]["who"].values() for d in w})
    ztot = lambda i: sum(v[i] for w in st["zen"]["who"].values() for v in w.values())
    pub = {"updated": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
           "since": days[0] if days else "", "listings": tot(2), "shops": tot(1), "sales": tot(0),
           "items": len(items), "items_since": "2026-10-23", "hours": len(hours),
           "hours_since": min(hours).split("|")[0] if hours else "",
           # Zenith's items priced count from when its own board started (Nov 28 2026)
           "zenith": {"since": zdays[0] if zdays else "", "listings": ztot(2), "shops": ztot(1), "sales": ztot(0),
                      "items": len(st["zen"]["items"]), "items_since": "2026-11-28",
                      "hours": len(zh), "hours_since": min(zh).split("|")[0] if zh else ""}}
    old = load(pub_p, {})
    json.dump(st, open(priv_p, "w", encoding="utf-8"), separators=(",", ":"), sort_keys=True)
    if {k: v for k, v in old.items() if k != "updated"} != {k: v for k, v in pub.items() if k != "updated"}:
        json.dump(pub, open(pub_p, "w", encoding="utf-8"), separators=(",", ":"))
    print("lifetime:", {k: v for k, v in pub.items() if k != "updated"})


if __name__ == "__main__":
    main()
