#!/usr/bin/env python3
"""Equipment price integrity (Dec 19 2026, Cycle 5; INACTIVE until the pump step is merged, then report-only).

Called by tools/priceintegrity.py. It checks that every equipment copy the scans saw can still be found in the board's
price ladders, and that the ladders did not lose a variant between updates or between the full and public boards.
It works from the raw scan rows (the evidence), not from the board's own grading, so it does not just repeat the
board's sums. It never changes a price, a ladder or a listing: every finding is a note in a private report.

Why it exists (independent review, Cycle 4): with the highest ATT grade taken out of the public Work Gloves ladder and
the typical left alone, the old checker said OK. A whole equipment variant could disappear and nobody would know.

Ladder grade names it reads (assets/board.js ladderOf, written to summary rows as "lad"):
  non-weapons: "Clean", "Clean, +1 Crit Rate", "Slots used, no gain", "+N STAT", "+N STAT or more" (a gain over base)
  weapons:     "Clean N ATT", "Scrolled N ATT", each optionally "or less"/"or more" (a total)
A grade is [name, basis, lo, hi, mid, sales used, asks, top].

Checks (status: ok, warn = worth a look, suspect = likely wrong, needs a person):
  equip_variant_vanished   suspect  a value a ladder priced last update is covered by no grade now (same item, stat)
  equip_public_ladder      suspect  a grade with sales on the full board is missing from the public copy
  equip_sale_not_findable  suspect  a scrolled copy sold in the last 6 days falls in no grade of any of its stats
  equip_digit_misread      suspect  one listing read with a two-digit stat and also with one of its digits (11 vs 1)
  equip_unknown_as_clean   suspect  a "Clean" grade has sales while the scans hold no known-clean sale of the item
  equip_grade_hides_values suspect  inside one grade, copies of one value price 4x+ above or below the grade's middle: the
                                    board sets such copies aside as outliers (assets/board.js finish(): "4 times above or
                                    below the grade's middle"), so a merged grade can hide a whole higher variant
  equip_spot_rule_hides    suspect  a scrolled copy (stats read, 1+ scroll passed) priced over 1,000x the item's lower-middle listing: the
                                    board's placeholder rule (board.js "l.u > gmed2 * 1000", equips included) hides it
                                    (thread 03: Zenith's 11 ATT Work Gloves at 80M against a 25M cutoff)
  equip_variants_collapsed warn     distinct observed values share one open-ended grade ("+4 ATT or more")
  equip_stat_sanity        warn     slots used plus slots left above the item's slots (+2 for hammers), or a negative stat
  equip_unread_by_source   warn     a source whose equipment rows mostly have no stats (20+ rows in 24 hours)
  equip_listing_conflict   warn     one listing (seller, item, price) read with different stats by two sources in 24 hours
  equip_stat_plausible     warn     a source whose full reads (24 hours, 20+) often break the item's own rules (Cycle 8 section 9,
                                    thread 03's section 6 rules): a never-scrolled copy outside base +- the drop band, a stat under
                                    base - band, a gain over 5 per used slot (not HP/MP); or that often miss a line the item always
                                    has. The band is the game's natRange(b) = min(floor(b/10)+1, 5). A note for a person: an odd read
                                    is kept and priced as read, never dropped or capped
Values are never capped: 16, 20 or 40 ATT are handled like 9.
"""
import collections, hashlib, re

DAY = 86400
WINDOW = 6 * DAY             # the board prices from its 7-day window (index.html #win default, board.js build); 6 keeps clear of its edge
NAME2KEY = {"ATT": "ATT", "MATT": "MATT", "STR": "STR", "DEX": "DEX", "INT": "INT", "LUK": "LUK", "HP": "HP", "MP": "MP",
            "Crit Rate": "CRIT", "Crit Damage": "CRITDMG", "Weapon Defense": "WDEF", "Magic Defense": "MDEF", "W.DEF": "WDEF",
            "M.DEF": "MDEF", "Accuracy": "ACC", "ACC": "ACC", "Avoidability": "AVOID", "AVOID": "AVOID", "Speed": "SPEED",
            "SPEED": "SPEED", "Jump": "JUMP", "JUMP": "JUMP"}
GRADE = re.compile(r"^(Clean |Scrolled )?\+?(-?\d+) (.+?)( or more| or less)?$")
INF = float("inf")


def parse_grade(name):
    """-> (kind, stat key, lo, hi) or None. kind: 'gain' (+N over base), 'clean'/'scrolled' (weapon totals)."""
    m = GRADE.match(name or "")
    if not m: return None
    pre, n, stat, end = m.group(1), int(m.group(2)), m.group(3), m.group(4)
    key = NAME2KEY.get(stat)
    if not key: return None
    kind = "clean" if pre == "Clean " else "scrolled" if pre == "Scrolled " else "gain"
    lo, hi = (n, INF) if end == " or more" else (-INF, n) if end == " or less" else (n, n)
    return kind, key, lo, hi


def grades_of(row):
    """every parsed grade of an item's ladder: list of (line, name, kind, key, lo, hi, sold, asks)"""
    out = []
    for line, tiers in row.get("lad") or []:
        for t in tiers:
            p = parse_grade(t[0])
            if p: out.append((line, t[0], p[0], p[1], p[2], p[3], t[5] if len(t) > 5 else 0, t[6] if len(t) > 6 else 0))
    return out


def covers(gs, kind, key, v):
    return [g for g in gs if g[2] == kind and g[3] == key and g[4] <= v <= g[5]]


def base_of(itemdb):
    """name -> base stat dict from data/itemdb.json ({"items": [[name, id, ..., stats], ...]})"""
    out = {}
    for it in (itemdb or {}).get("items") or []:
        if isinstance(it, list) and it and isinstance(it[-1], dict): out[it[0]] = it[-1]
    return out


def is_weapon(row):
    return row.get("cat") == "Weapons" or any(g[2] in ("clean", "scrolled") for g in grades_of(row))


def anon(who):
    return hashlib.sha1(str(who).lower().encode()).hexdigest()[:6]   # the private report names no source


def full_read(x):
    """a read that can price a copy: the slots line and at least one stat (the same test as tools/health.py)"""
    return isinstance(x, dict) and "SLOTS" in x and any(isinstance(v, (int, float)) and k not in ("SLOTS", "UP") and not str(k).startswith("_") for k, v in x.items())


def copies(inbox, since):
    """(source, row) for every equipment scan row at or after `since` (s) that names an item"""
    for d in inbox or []:
        who = d.get("who") or d.get("inbox") or "?"
        for r in d.get("rows") or []:
            if r.get("i") and (r.get("t") or 0) >= since: yield who, r


def check_equip(R, summary, prev=None, public=None, inbox=None, itemdb=None, now_ms=None):
    rows = [r for r in (summary or {}).get("rows") or [] if r.get("equip") or r.get("lad")]
    by = {r["item"]: r for r in rows}
    base = base_of(itemdb)
    now = (now_ms or (summary or {}).get("at") or 0) / 1000

    # 1. update to update: every value a ladder priced (2+ sales) must still be covered by some grade of that stat
    if prev is not None:
        gone, items = [], set()
        for p in (prev.get("rows") or []):
            if not p.get("lad"): continue
            cur = by.get(p["item"])
            if cur is None: continue                       # a whole item leaving is the missing_items check's job
            cg = grades_of(cur)
            for line, name, kind, key, lo, hi, sold, asks in grades_of(p):
                if sold < 2: continue
                v = lo if lo != -INF else hi               # an "or more" grade's floor, an "or less" grade's ceiling
                if not covers(cg, kind, key, v):
                    gone.append("%s: %s" % (p["item"], name)); items.add(p["item"])
                    R.hold(p["item"], "equip_variant_vanished", "the ladder priced %s last update (%d sales) and no grade covers it now" % (name, sold),
                           {"grade": name, "sales": sold})
            if not cur.get("lad") and (p.get("salesN") or 0) >= 5:
                gone.append("%s: whole ladder" % p["item"]); items.add(p["item"])
                R.hold(p["item"], "equip_variant_vanished", "the item's whole price ladder is gone", {})
        R.put("equip_variant_vanished", "suspect" if gone else "ok", len(gone), "ladder values priced last update that no grade covers now", sorted(items))

    # 2. full board vs public copy: the public copy may lose held asks, never a grade that has sales
    if public is not None:
        pub = {r.get("item"): r for r in public.get("rows") or []}
        miss, diff = [], []
        same = public.get("at") == (summary or {}).get("at")
        for item, r in by.items():
            if item not in pub or not r.get("lad"): continue
            pn = {(line, t[0]): t for line, tiers in pub[item].get("lad") or [] for t in tiers}
            for line, tiers in r.get("lad") or []:
                for t in tiers:
                    q = pn.get((line, t[0]))
                    if q is None and (t[5] if len(t) > 5 else 0) > 0:
                        miss.append(item); R.hold(item, "equip_public_ladder", "grade %s / %s has %d sales on the full board and is missing from the public copy" % (line, t[0], t[5]), {"grade": t[0]})
                    elif q is not None and same and len(t) > 5 and len(q) > 5 and q[5] != t[5]:
                        diff.append(item)
        # two different builds (a hand-made comparison, not the pump's) can differ for ordinary reasons: worth a look only
        R.put("equip_public_ladder", ("suspect" if same else "warn") if miss else "warn" if diff else "ok", len(set(miss)) + len(set(diff)),
              "grades with sales missing from the public copy (%d items); sale counts differing in the same build (%d items)%s" %
              (len(set(miss)), len(set(diff)), "" if same else "; the two files are different builds"), miss + diff)

    if inbox is None: return R
    since = now - WINDOW
    allrows = list(copies(inbox, since))

    # 3. the evidence: every scrolled copy sold in the window must fall in a grade of one of its stats
    lost, coll_vals, lost_items = [], collections.defaultdict(set), set()
    seen_vals = collections.defaultdict(set)           # (item, line, grade) -> distinct values inside it
    prices = collections.defaultdict(list)             # (item, line, grade, value) -> unit prices, sold and asked
    skipped = 0
    for who, r in allrows:
        it = by.get(r["i"]); x = r.get("x")
        if not it or not it.get("lad") or not isinstance(x, dict): continue
        gs = grades_of(it); b = base.get(r["i"], {})
        up = x.get("UP") or 0
        cands, ambiguous = [], False
        if is_weapon(it):
            # the board calls a weapon scrolled when any slot was used, passed or failed (Gold Titans 15 ATT, 0 passed, 2 used)
            used = up > 0 or (b.get("SLOTS") is not None and x.get("SLOTS") is not None and x["SLOTS"] < b["SLOTS"])
            kind = "scrolled" if used else "clean"
            for key in {g[3] for g in gs if g[2] in ("clean", "scrolled")}:
                if key in x: cands.append((kind, key, x[key]))
        elif up > 0:
            for key, v in x.items():
                if key in NAME2KEY.values() and isinstance(v, (int, float)) and not b.get(key) and v > 0:
                    cands.append(("gain", key, v))     # a stat the item has no base for: the total is the gain
                elif key in NAME2KEY.values() and b.get(key) and v != b[key]:
                    skipped += 1; ambiguous = True     # base and natural rolls make the gain ambiguous: not judged here
        if not cands: continue
        hit = [(c, covers(gs, *c)) for c in cands]
        for c, g in hit:
            for gg in g:
                seen_vals[(r["i"], gg[0], gg[1])].add(c[2])
                prices[(r["i"], gg[0], gg[1], c[2])].append(r["p"] / max(1, r.get("q") or 1))
        laddered = [c for c in cands if any(g[3] == c[1] for g in gs)]   # the item has a line for this stat (any kind)
        if r.get("so") and laddered and not ambiguous and not any(g for c, g in hit):
            lost.append(r); lost_items.add(r["i"])
            R.hold(r["i"], "equip_sale_not_findable", "a sold copy (%s) falls in no grade of its item's ladder" % ", ".join("%s %s" % (c[1], c[2]) for c in laddered),
                   {"values": {c[1]: c[2] for c in laddered}, "sold": True})
    R.put("equip_sale_not_findable", "suspect" if lost else "ok", len(lost),
          "copies sold in the last 6 days that no ladder grade covers (%d items; %d stat reads on a stat the item has a base for were not judged, nor were their copies)" % (len(lost_items), skipped), sorted(lost_items))
    for (item, line, grade), vals in seen_vals.items():
        if len(vals) > 1: coll_vals[item].add("%s %s: %s" % (line, grade, ",".join(str(int(v)) for v in sorted(vals))))
    nvals = sum(len(v) for v in coll_vals.values())
    R.put("equip_variants_collapsed", "warn" if coll_vals else "ok", len(coll_vals),
          "items where 2+ distinct observed values share one open-ended grade (%d grades); every value still needs its own price" % nvals,
          sorted(coll_vals))
    R.collapsed = {k: sorted(v) for k, v in coll_vals.items()}
    mids = {(item, line, t[0]): t[4] for item, row in by.items() for line, tiers in row.get("lad") or [] for t in tiers if len(t) > 4}
    hid = collections.defaultdict(list)
    for (item, line, grade, v), ps in prices.items():
        mid = mids.get((item, line, grade)) or 0
        if len(seen_vals[(item, line, grade)]) < 2 or mid <= 0 or len(ps) < 2: continue
        med = sorted(ps)[len(ps) // 2]
        if med >= mid * 4 or med <= mid / 4: hid[item].append((line, grade, v, len(ps), med, mid))
    for item, hs in hid.items():
        R.hold(item, "equip_grade_hides_values", "copies inside one grade price 4x+ off its middle, so the board sets them aside: " +
               "; ".join("%s %s, value %s: %d copies at %s vs middle %s" % (l, g, int(v), n, int(m), int(md)) for l, g, v, n, m, md in hs[:6]),
               {"values": [[l, g, v, n, round(m), round(md)] for l, g, v, n, m, md in hs]})
    R.put("equip_grade_hides_values", "suspect" if hid else "ok", len(hid),
          "items where one value's copies sit 4x+ from their grade's middle (%d values): those copies are set aside as outliers" % sum(len(h) for h in hid.values()),
          sorted(hid))

    # 3b. the placeholder rule: over 1,000x the lower-middle of all the item's prices in the window hides a listing, read
    #     stats or not. A copy whose stats were read is a real copy, not a placeholder.
    allp = collections.defaultdict(list)
    for who, r in allrows:
        if r["i"] in by and (r.get("q") or 1) == 1: allp[r["i"]].append(r["p"])
    spot = []
    for who, r in allrows:
        ps = allp.get(r["i"]); x = r.get("x")
        # a clean copy at 1,000x is a placeholder; a copy that passed scrolls may be a real rare variant
        # and a one-digit price (7,777,777, 99,999,999) is a joke price whatever the stats say
        if not ps or len(ps) < 2 or not isinstance(x, dict) or x.get("SLOTS") is None or not x.get("UP"): continue
        if len(str(int(r["p"]))) >= 6 and len(set(str(int(r["p"])))) == 1: continue
        m2 = sorted(ps)[(len(ps) - 1) // 2]
        if m2 > 0 and r["p"] > m2 * 1000:
            spot.append(r["i"]); R.hold(r["i"], "equip_spot_rule_hides", "a copy with read stats priced %sx the item's lower-middle price: the board hides it as a placeholder" % int(r["p"] / m2),
                                        {"price": r["p"], "lower_middle": m2, "stats": {k: v for k, v in x.items() if k in NAME2KEY.values()}})
    R.put("equip_spot_rule_hides", "suspect" if spot else "ok", len(spot), "scrolled copies (stats read, a scroll passed) over 1,000x the item's lower-middle price: hidden as placeholders", spot)

    # 4. one listing, two reads that differ by a dropped digit (11 read as 1, 12 as 2, 10 as 1 or 0)
    reads = collections.defaultdict(lambda: collections.defaultdict(set))
    for who, r in allrows:
        x = r.get("x")
        if not isinstance(x, dict): continue
        k = (str(r.get("s")).lower(), r["i"], r.get("p"), r.get("fs") or r.get("t"))
        for key, v in x.items():
            if key in NAME2KEY.values() and isinstance(v, int): reads[k][key].add(v)
    mis = []
    for k, stats in reads.items():
        for key, vs in stats.items():
            if any(a >= 10 and b < 10 and b in (a % 10, a // 10) for a in vs for b in vs):
                mis.append(k[1]); R.hold(k[1], "equip_digit_misread", "one listing read as %s %s" % (key, " and ".join(str(v) for v in sorted(vs))), {"stat": key, "values": sorted(vs)})
    R.put("equip_digit_misread", "suspect" if mis else "ok", len(mis), "listings read with a two-digit stat and also with one of its digits", mis)

    # 5. a Clean grade with sales needs known-clean sales behind it: unread stats must never count as clean
    cleanknown, unread = collections.Counter(), collections.Counter()
    for who, r in allrows:
        if not r.get("so") or r["i"] not in by: continue
        x = r.get("x"); bs = (base.get(r["i"]) or {}).get("SLOTS")
        # known clean: the slots line was read and shows every slot left (Dec 20 2026: a read missing its slots line, or
        # another item's popup on the row, used to count as known clean because it had no UP)
        if not full_read(x): unread[r["i"]] += 1
        elif not x.get("UP") and (not bs or x.get("SLOTS") == bs): cleanknown[r["i"]] += 1
    uac = []
    for item, row in by.items():
        if any(name.startswith("Clean") and sold > 0 for line, tiers in row.get("lad") or [] for name, sold in ((t[0], t[5] if len(t) > 5 else 0) for t in tiers)):
            if cleanknown[item] == 0 and unread[item] > 0:
                uac.append(item); R.hold(item, "equip_unknown_as_clean", "a Clean grade has sales but every sale in the scans has unread stats", {"unread_sales": unread[item]})
    R.put("equip_unknown_as_clean", "suspect" if uac else "ok", len(uac), "Clean grades priced while no sale with known clean stats exists", uac)

    # 6. stat sanity: never a cap on a stat, only impossible combinations, for review
    odd = []
    for who, r in allrows:
        x = r.get("x"); b = base.get(r["i"])
        if not isinstance(x, dict) or not b: continue
        neg = [k for k, v in x.items() if k in NAME2KEY.values() and isinstance(v, (int, float)) and v < 0]
        slots = (x.get("SLOTS") or 0) + (x.get("UP") or 0)
        if neg or (b.get("SLOTS") is not None and slots > b["SLOTS"] + 2): odd.append(r["i"])
    R.put("equip_stat_sanity", "warn" if odd else "ok", len(odd), "rows with a negative stat or more slots than the item has (+2 for hammers)", odd)

    # 7. a source whose equipment rows mostly come without stats (last 24 hours)
    eq = {n for n in by}
    tot, nox = collections.Counter(), collections.Counter()
    for who, r in allrows:
        if r["i"] in eq and (r.get("t") or 0) >= now - DAY:
            tot[who] += 1
            if not full_read(r.get("x")): nox[who] += 1
    bad = ["source %s: %d of %d" % (anon(w), nox[w], tot[w]) for w in tot if tot[w] >= 20 and nox[w] / tot[w] > 0.5]
    R.put("equip_unread_by_source", "warn" if bad else "ok", len(bad), "sources whose equipment rows mostly lack stats (24 hours, 20+ rows); sources are anonymised", bad)

    # 8. one listing, two sources, different stats (Dec 20 2026): two watchers and the partner read a seller's two Aqua
    # Braces (3,469,696 and 10,469,696) with each copy's crit and upgrades on the other price. One side put a popup on
    # the wrong row, and nothing here can tell which, so it's a note for a person, never a correction.
    seen = collections.defaultdict(list)
    for who, r in allrows:
        if r["i"] in eq and full_read(r.get("x")) and (r.get("t") or 0) >= now - DAY:
            seen[(str(r.get("s")).lower(), r["i"], r.get("p"), r.get("q") or 1)].append((who, r))
    conf = []
    for (sl, item, p, q), lst in seen.items():
        srcs = {}
        for who, r in lst:
            srcs.setdefault(who, []).append({k: v for k, v in r["x"].items() if isinstance(v, (int, float)) and not str(k).startswith("_") and not str(k).endswith("_b")})
        if len(srcs) < 2: continue
        ws = sorted(srcs)
        # a pair of sources conflicts when no read of one matches any read of the other on every stat both read
        def agree(a, b): return all(a[k] == b[k] for k in a if k in b)
        clash = [(a, b) for i, a in enumerate(ws) for b in ws[i + 1:] if not any(agree(u, v) for u in srcs[a] for v in srcs[b])]
        if clash:
            conf.append(item); R.hold(item, "equip_listing_conflict", "one listing read with different stats by %d sources" % len(srcs), {"price": p, "sources": len(srcs)})
    R.put("equip_listing_conflict", "warn" if conf else "ok", len(conf), "listings (seller, item, price) read with different stats by two sources in 24 hours; which read is right needs a person", conf)

    # 9. stat plausibility by source (Cycle 8 section 9, Dec 21 2026). A populated stat is not automatically a right one.
    # Thread 03 measured on Dec 20: partner 0 of 92,432 full reads break these rules, FM Watcher 2 of 178, stream reader
    # 60 of 750 (8%), and lines missing on 0.8%, 2.2% and 11.9%. A source getting worse is what this watches for.
    tot, odd, nol, hold_n = collections.Counter(), collections.Counter(), collections.Counter(), 0
    kinds = collections.defaultdict(collections.Counter)
    for who, r in allrows:
        x = r.get("x"); b = base.get(r["i"])
        if r["i"] not in eq or not b or (r.get("t") or 0) < now - DAY or not full_read(x): continue
        bs, sl, up = b.get("SLOTS") or 0, x.get("SLOTS"), x.get("UP")
        if not bs or not isinstance(sl, int): continue
        tot[who] += 1
        clean, used, why, missing = sl == bs and not up, bs - sl, [], False
        for k, bv in b.items():
            if k not in NAME2KEY.values() or not isinstance(bv, (int, float)) or bv <= 0: continue
            v = x.get(k)
            if not isinstance(v, (int, float)): missing = True; continue
            band = min(int(bv) // 10 + 1, 5)
            if clean and abs(v - bv) > band: why.append("clean_off_band")
            elif v < bv - band: why.append("below_base")
            elif k not in ("HP", "MP") and v > bv + band + 5 * max(used, 0): why.append("over_gain")
        if missing: nol[who] += 1
        if why:
            odd[who] += 1
            for w in set(why): kinds[who][w] += 1
            if hold_n < 20:
                hold_n += 1
                R.hold(r["i"], "equip_stat_plausible", "a read breaks the item's own rules (%s); kept as read" % ", ".join(sorted(set(why))),
                       {"source": anon(who), "stats": {k: v for k, v in x.items() if k in NAME2KEY.values() or k in ("SLOTS", "UP")}})
    flag = []
    for w in sorted(tot, key=anon):
        if tot[w] < 20: continue
        if odd[w] / tot[w] > 0.02 or nol[w] / tot[w] > 0.05:
            flag.append("source %s: %d of %d full reads break the rules (%s), %d miss a line" %
                        (anon(w), odd[w], tot[w], ", ".join("%s %d" % kv for kv in sorted(kinds[w].items())) or "none", nol[w]))
    R.put("equip_stat_plausible", "warn" if flag else "ok", len(flag),
          "sources (24 hours, 20+ full reads; sources anonymised) with over 2%% of reads breaking the item's rules or over 5%% missing a line; %d full reads judged" % sum(tot.values()), flag)
    return R
