#!/usr/bin/env python3
"""Price integrity check for one market update (Dec 19 2026, INACTIVE: no workflow runs it yet).

It reads what a pump pass just built and reports what looks wrong. It never changes a price, never deletes a row and
never hides a listing: a quarantine entry is a note for review. A low price is a bargain unless there is evidence that
it was read wrong, so a real bargain is never held back for being cheap.

  python3 tools/priceintegrity.py --summary data/summary.json [--prev old-summary.json] [--public summary-public.json]
         [--inbox inbox.json] [--other-inbox inbox-zenith.json] [--accuracy accuracy.json] [--itemdb itemdb.json] [--labels labelcalib.json]
         [--now MS] --out integrity.json

Equipment checks (tools/equipintegrity.py, Cycle 5) run on the same inputs: ladder variants that vanish between updates
or from the public copy, scrolled copies no grade covers, two-digit stats read as one digit, unread stats counted as
clean, open-ended grades that merge distinct values, impossible stat combinations and sources that mostly fail to read
equipment. Report only.
Price labels (Cycle 8 section 9, --labels: the state tools/labelcalib.py keeps): a trust label scoring under its floor
against next-day sales, Verified scoring under Watched, or the calibration not having run for 24 hours. Report only.

Output (counts and item names only: game items are public, sellers and scanners never appear):
  {"world", "at", "status": ok|warn|suspect|error, "checks": {name: {"status", "count", "note", "items"}},
   "quarantine": [{"item", "check", "why", "evidence"}]}
status per check: ok, warn (worth a look, nothing is wrong yet), suspect (likely an error, needs a person),
error (the update itself is unusable, e.g. no prices or a stale build).
"""
import argparse, json, math, statistics, sys, time, collections
try:
    import equipintegrity as EI
except ImportError:                      # run from another folder: tools/ is next to this file
    sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__))); import equipintegrity as EI

HOUR, DAY = 3600, 86400
STALE_MIN = 45                 # the watchdog's own stale limit for the board
JUMP = 4.0                     # Sells for moving 4x either way is what the board itself marks (v2.odd)
LOW = 0.10                     # a unit price at or under a tenth of typical is checked for a misread pattern
BIG = 1_000_000_000            # a lone ask at a billion or more is checked as a possible placeholder
CONC = 0.95                    # one sender carrying over 95% of a day's rows
RANK = {"ok": 0, "warn": 1, "suspect": 2, "error": 3}
EQUIP = {"Weapons", "Equips"}


def load(p, default=None):
    if not p: return default
    try:
        with open(p, encoding="utf-8") as f: return json.load(f)
    except (OSError, ValueError): return default


def num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


class Report:
    def __init__(self):
        self.checks, self.quarantine = {}, []

    def put(self, name, status, count=0, note="", items=()):
        self.checks[name] = {"status": status, "count": count, "note": note, "items": sorted(set(items))[:20]}

    def hold(self, item, check, why, evidence):
        self.quarantine.append({"item": item, "check": check, "why": why, "evidence": evidence})

    def status(self):
        return max((c["status"] for c in self.checks.values()), key=RANK.get, default="ok")


def rows_of(inbox, since):
    """(sender, row) for every shop row since `since` (seconds). The sender is kept only to count sources."""
    out = []
    for d in inbox or []:
        who = str(d.get("who") or "").lower()
        for r in d.get("rows") or []:
            if (r.get("t") or 0) >= since and num(r.get("p")) and r.get("i"): out.append((who, r))
    return out


def unit(r):
    return r["p"] / max(1, r.get("q") or 1)


def check(summary, prev=None, public=None, inbox=None, other=None, accuracy=None, now=None, itemdb=None, labels=None):
    R = Report()
    rows = (summary or {}).get("rows") or []
    at = (summary or {}).get("at") or 0
    now = now or time.time() * 1000
    # 1. the update itself: no prices, or a build older than the stale limit, makes everything below moot
    if not rows:
        R.put("update_usable", "error", 0, "no priced items in this update"); return R
    age = (now - at) / 60000 if at else None
    R.put("update_usable", "error" if age is None or age > STALE_MIN else "ok", len(rows),
          "built %s minutes ago" % (round(age) if age is not None else "?"))
    by = {r.get("item"): r for r in rows}
    # 2. impossible prices: not a number, zero or negative, or a range that does not hold its own middle
    bad = []
    for r in rows:
        t, lo, hi = r.get("typ"), r.get("lo"), r.get("hi")
        if not num(t) or t <= 0: bad.append(r.get("item")); continue
        if num(lo) and num(hi) and not (lo <= t * 1.0001 and t <= hi * 1.0001): bad.append(r.get("item"))
    for i in bad: R.hold(i, "impossible_price", "typical is not a positive number inside its own range", {})
    R.put("impossible_price", "suspect" if bad else "ok", len(bad), "typical missing, zero, negative or outside low-high", bad)
    # 2b. a placeholder ask priced as typical: an item with no sales and one to three asks, at a joke price (one digit
    # repeated, 8+ digits: 11,111,111 / 1,111,111,111 / 99,999,999) or a billion and up. The board's spot filter judges a
    # price against the item's other listings, so a lone placeholder has nothing to be judged against and becomes the
    # typical (QA-010: Black Swimming Cap at 1,111,111,111 in the Dec 15 recorded pack). Held for review, not removed.
    ph = []
    for r in rows:
        t = r.get("typ")
        if not num(t) or t <= 0 or (r.get("salesN") or 0) > 0 or (r.get("n") or 0) > 3: continue
        if r.get("basis") not in ("ask", "asknow", "asks") and r.get("kind") == "sale": continue
        d = str(int(round(t)))
        if (len(d) >= 8 and len(set(d)) == 1) or t >= BIG:
            ph.append(r.get("item")); R.hold(r.get("item"), "lone_placeholder_ask", "priced only from %d ask(s) at a placeholder-looking price" % (r.get("n") or 0), {"typ": t})
    R.put("lone_placeholder_ask", "suspect" if ph else "ok", len(ph), "items with no sales whose typical is 1-3 asks at a repeated-digit or billion+ price", ph)
    # 3. stack prices: a bundle size priced far from the single price, not already corrected by the board (v2.bundle)
    st = []
    for r in rows:
        v = r.get("v2") or {}
        sk = v.get("stacks") or []
        one = [q for q in sk if q[0] == 1]
        if not one or v.get("bundle") or not one[0][1]: continue
        for q in sk:
            if q[0] > 1 and q[1] and (q[1] > one[0][1] * 3 or q[1] < one[0][1] / 20):
                st.append(r.get("item")); R.hold(r.get("item"), "stack_unit_price", "a bundle's price each is far from a single's: a quantity may be misread",
                                                 {"bundle": q[0], "ratio": round(q[1] / one[0][1], 3)}); break
    R.put("stack_unit_price", "suspect" if st else "ok", len(st), "bundle price each vs single price", st)
    # 4. sudden moves the board did not mark itself
    jumps, thin = [], []
    if prev:
        pv = {r.get("item"): r for r in prev.get("rows") or []}
        for i, r in by.items():
            p = pv.get(i)
            if not p or not num(p.get("typ")) or not num(r.get("typ")) or p["typ"] <= 0 or r["typ"] <= 0: continue
            k = r["typ"] / p["typ"]
            if (k >= JUMP or k <= 1 / JUMP) and not r.get("check") and not (r.get("v2") or {}).get("odd"):
                # a thin item (a lead: old sales or asks only) swings on one sale; it is noted, a priced item is held
                if r.get("conf") == "lead": thin.append(i); continue
                jumps.append(i); R.hold(i, "unexplained_jump", "typical moved %sx since the last update and nothing marked it" % round(k, 2), {"ratio": round(k, 3)})
        # 5. history: a past day's middle sale should not change between two updates
        hist = []
        for i, r in by.items():
            p = pv.get(i)
            if not p: continue
            old = {int(d): m for d, m in p.get("daily") or []}; new = {int(d): m for d, m in r.get("daily") or []}
            last, first = (max(new), min(old)) if new and old else (0, 0)
            # today and yesterday still take late sales, and the oldest day is being trimmed out of the 7-day window
            ch = [d for d in old if d in new and first < d < last - DAY * 1000 and abs(new[d] - old[d]) > 0.005 * max(1, old[d])]
            if ch: hist.append(i)
        R.put("history_changed", "warn" if hist else "ok", len(hist), "a past day's middle sale changed between updates", hist)
        # 6. busy items that vanished
        gone = [i for i, p in pv.items() if (p.get("salesN") or 0) >= 5 and i not in by]
        R.put("missing_items", "warn" if gone else "ok", len(gone), "items with 5+ sales last update and none now", gone)
    R.put("unexplained_jump", "suspect" if jumps else "ok", len(jumps), "typical moved %sx+ with no mark from the board" % JUMP, jumps)
    R.put("thin_item_jump", "warn" if thin else "ok", len(thin), "items priced from thin evidence (a lead) that moved %sx+: shown with low confidence, not held" % JUMP, thin)
    # 7. the public copy says the same as the full board, except the items it leaves out on purpose
    if public is not None:
        pub = {r.get("item"): r for r in public.get("rows") or []}
        diff = [i for i, r in pub.items() if i in by and num(r.get("typ")) and num(by[i].get("typ")) and round(r["typ"]) != round(by[i]["typ"])]
        extra = [i for i in pub if i not in by]
        R.put("public_matches_board", "warn" if diff or extra else "ok", len(diff) + len(extra),
              "public typical differs from the full board (expected only while a deal is held), or the public copy has an item the board lacks", diff + extra)
    # raw rows: last 24 hours of this world's scans
    if inbox is not None:
        since = now / 1000 - DAY
        R1 = rows_of(inbox, since)
        # 8. one sender carrying nearly everything: the market goes stale if it stops
        src = collections.Counter(w for w, _ in R1)
        top = src.most_common(1)[0][1] / len(R1) if R1 else 0
        R.put("source_concentration", "warn" if top > CONC else "ok", len(src), "largest sender's share of the last 24 hours: %d%%" % round(top * 100))
        # 9. volume: senders deliver in bursts (one hour of 20,000 rows after a quiet one is normal), so this only asks
        #    whether rows are still arriving: none in the last two full hours after a busy day means a feed stopped
        hrs = collections.Counter(int(r["t"] // HOUR) for _, r in R1)
        h0 = int(now / 1000 // HOUR); last2 = hrs.get(h0 - 1, 0) + hrs.get(h0 - 2, 0); day = sum(hrs.values())
        R.put("listing_volume", "warn" if day >= 500 and last2 == 0 else "ok", last2,
              "rows in the last two full hours (%d in the last 24); bursts are normal, silence is not" % day)
        # 10. the same sale sent by two senders (counted twice would tilt a price)
        sales = collections.defaultdict(set)
        for w, r in R1:
            if r.get("so"): sales[(str(r.get("s")).lower(), r["i"], r["p"], r.get("q") or 1, int(r["t"] // HOUR))].add(w)
        dup = sum(1 for v in sales.values() if len(v) > 1)
        R.put("duplicate_sales", "warn" if sales and dup / len(sales) > 0.01 else "ok", dup, "sales seen by two senders in the same hour, of %d" % len(sales))
        # 11. low prices: a bargain unless a misread pattern explains it
        lows, kept = [], 0
        seller_items = collections.defaultdict(list)
        for w, r in R1: seller_items[(str(r.get("s")).lower(), r["i"])].append(r)
        for w, r in R1:
            it = by.get(r["i"])
            if not it or not num(it.get("typ")) or it["typ"] <= 0 or it.get("cat") in EQUIP: continue
            u, t = unit(r), it["typ"]
            if u > t * LOW: continue
            why = None
            if (r.get("q") or 1) > 1 and abs(r["p"] - t) <= 0.05 * t: why = "the price matches typical for one: a bundle priced as one each"
            elif any(abs(u * k - t) <= 0.05 * t for k in (10, 100, 1000)): why = "a dropped zero: ten, a hundred or a thousand times this is typical"
            elif (r.get("q") or 1) == r["p"]: why = "the price equals the quantity: the quantity was read as the price"
            elif any(o is not r and abs(unit(o) - t) <= 0.2 * t and abs(o["t"] - r["t"]) <= HOUR for o in seller_items[(str(r.get("s")).lower(), r["i"])]):
                why = "the same shop lists the same item at the usual price within the hour"
            if why:
                lows.append(r["i"]); R.hold(r["i"], "low_price_misread", why, {"price_vs_typical": round(u / t, 4), "sold": bool(r.get("so"))})
            else:
                kept += 1
        R.put("low_price_misread", "suspect" if lows else "ok", len(lows), "low prices with a misread pattern; %d low prices with none were left alone as bargains" % kept, lows)
        # 12. world: one seller in both worlds in the same hour (a character lives on one world)
        if other is not None:
            here = {(str(r.get("s")).lower(), int(r["t"] // HOUR)) for _, r in R1}
            there = {(str(r.get("s")).lower(), int(r["t"] // HOUR)) for _, r in rows_of(other, since)}
            both = len({s for s, h in here & there})
            R.put("world_assignment", "suspect" if both else "ok", both, "sellers seen in both worlds in the same hour")
    # 13. rejection rates the accuracy report already measures, against its own target
    if accuracy:
        tgt = accuracy.get("target") or 0.99
        low = [k for k, v in (accuracy.get("sources") or {}).items() if num(v.get("accuracy")) and v["accuracy"] < tgt]
        R.put("source_accuracy", "warn" if low else "ok", len(low), "sources under the %s accuracy target" % tgt)
    # 14. equipment: ladders, variants and stat reads (tools/equipintegrity.py)
    EI.check_equip(R, summary, prev, public, inbox, itemdb, now)
    # 15. price labels against next-day sales (tools/labelcalib.py state, Cycle 8 section 9): a label that promises more
    #     than it delivers, or a calibration that stopped running
    if labels is not None:
        rep = (labels or {}).get("report") or {}
        at = rep.get("at") if num(rep.get("at")) else 0
        ref = now or (summary or {}).get("at") or 0
        if not at or (ref and ref - at > 86400000):
            R.put("label_calibration", "warn", 1, "the label calibration has not run in the last 24 hours")
        elif rep.get("status") == "warn":
            fl = rep.get("flags") or []
            R.put("label_calibration", "warn", len(fl), "labels promising more than next-day sales bear out: " + "; ".join(
                "%s %s (%s within 25%%, %s items)" % (f.get("label"), f.get("flag"), f.get("within25"), f.get("points")) for f in fl[:5]))
        elif rep.get("status") == "ok":
            R.put("label_calibration", "ok", 0, "every label with 50+ scored items holds its floor (%s days scored)" % rep.get("days_scored"))
        else:
            R.put("label_calibration", "ok", 0, "not judged yet: no label has 50 scored items (%s days scored)" % rep.get("days_scored"))
    return R


def main(argv=None):
    a = argparse.ArgumentParser()
    for k in ("summary", "prev", "public", "inbox", "other-inbox", "accuracy", "itemdb", "labels", "out"): a.add_argument("--" + k)
    a.add_argument("--now", type=float)
    o = a.parse_args(argv)
    s = load(o.summary)
    R = check(s, load(o.prev), load(o.public), load(o.inbox), load(getattr(o, "other_inbox")), load(o.accuracy), o.now, load(o.itemdb),
              None if o.labels is None else load(o.labels, {}))
    out = {"world": (s or {}).get("world"), "at": (s or {}).get("at"), "status": R.status(), "checks": R.checks, "quarantine": R.quarantine}
    if o.out:
        with open(o.out, "w", encoding="utf-8") as f: json.dump(out, f, indent=1)
    print("price integrity: %s, %d checks, %d for review" % (out["status"], len(R.checks), len(R.quarantine)))   # counts only: job logs are public
    return 0 if out["status"] != "error" else 1


if __name__ == "__main__":
    sys.exit(main())
