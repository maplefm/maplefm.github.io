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
Every scanner counts, the owner's partner included (he's left off the ladder, not out of the totals). Totals never
go down: a day already counted keeps the bigger of its old and new counts, as the ladder does.

PRIVATE.json keeps the per-scanner days, the item names and the hours (it stays in the private archive);
PUBLIC.json has the totals only, with no seller or scanner names.
"""
import sys, os, json, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ranks   # the same tally the ladder uses, so the two never disagree on what a scan is


ZEN_FILE = "inbox-zenith.json"


def load(p, default):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return default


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
    ranks.spelled = lambda who: who     # this ledger has each name as the feed wrote it: a day must not move to another spelling
    files = dict(ranks.FILES)
    ranks.FILES = {f: n for f, n in files.items() if f != ZEN_FILE}
    win = ranks.tally(data_dir)
    ranks.FILES = {ZEN_FILE: files.get(ZEN_FILE)}
    zen = ranks.tally(data_dir)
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
    for led, scans in ((st["who"], win), (st["zen"]["who"], zen)):
        for who, days in scans.items():
            w = led.setdefault(who, {})
            for day, c in days.items():
                new = [c["s"], len(c["h"]), c["r"]]
                w[day] = [max(a, b) for a, b in zip(w.get(day, [0, 0, 0]), new)]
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
