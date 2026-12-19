"""MapleFM exact-stat equipment pricing engine (equipprice/1). Offline, parallel to the board's price ladder.

What it does
- Reads listing rows (the archive inbox format: i item, p price, q quantity, so seen sold, t last seen, fs first seen,
  s seller key, x stats) and the item list (itemdb.json: base stats, kind).
- Keeps every listing's exact stats. Groups listings by the exact value of each stat that matters, for example
  Work Gloves ATT = 9, and reports the evidence for that exact value only: sales seen, asks seen, cheapest current ask,
  last seen, number of sellers.
- Never folds values into "N or more". Never borrows a neighbouring value's price: a 10 ATT glove with no sale has no
  estimate, even when 8 ATT gloves sell every day. The neighbours are shown as context, labelled as such.
- A listing whose stats were not read is "unread": counted, never treated as clean or as 0 of anything.
- No upper limit on any stat. A value beyond what the item could plausibly reach (base + natural roll + every slot
  scrolled at a generous +5) is flagged "check" and kept out of prices, never dropped.
- Output never contains seller names or shop text: sellers are counted, not listed.

Price words (never percentages):
- "sold": 3+ sales of this exact value in the window from 2+ sellers. The estimate is their median.
- "few sales": 1 or 2 sales. The sales are shown as they are; no estimate.
- "asking only": no sale seen. Cheapest current ask and the middle ask are shown, labelled as asks; no estimate.
- "history only": nothing in the window; the last time it was seen and its last prices.
A "sale" here is a listing a scanner saw disappear from a shop (so=true): observed, not a confirmed transaction.
"""
import json, statistics, hashlib

SCHEMA = "equipprice/1"
DAY = 86400
PRIMARY = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "CRIT", "CRITDMG", "ACC", "AVOID", "SPEED", "JUMP"]
SECONDARY = ["WDEF", "MDEF", "HP", "MP"]
STATS = PRIMARY + SECONDARY
META = {"SLOTS", "UP", "SUCCESS"}
SOLD_MIN, SOLD_SELLERS = 3, 2
CURRENT_H = 24            # an ask seen in the last 24 hours counts as up now
WINDOW_D = 14
EQUIP_KIND = "Equip:"


def load_itemdb(path):
    db = json.load(open(path))
    kinds = db["kinds"]
    out = {}
    for r in db["items"]:
        if len(r) > 7 and isinstance(r[5], int) and 0 <= r[5] < len(kinds) and kinds[r[5]].startswith(EQUIP_KIND):
            out[r[0]] = {"id": r[1], "kind": kinds[r[5]][len(EQUIP_KIND):], "base": dict(r[7] or {})}
    return out


def seller_key(s):
    return hashlib.sha256(("eqp|" + str(s)).encode()).hexdigest()[:12] if s is not None else None


def normalize(r, item_info):
    """one row -> one listing record, or None when it isn't an equip listing"""
    if not item_info or not r.get("i") or r.get("b"): return None
    q = r.get("q") or 1
    try: p = float(r.get("p"))
    except (TypeError, ValueError): return None
    if p <= 0: return None
    x = r.get("x") or {}
    stats = {k: v for k, v in x.items() if k in STATS and isinstance(v, (int, float)) and not isinstance(v, bool)}
    read = bool(stats) or ("SLOTS" in x and isinstance(x.get("SLOTS"), int))
    rec = {"item": r["i"], "u": p / q, "sold": bool(r.get("so")), "t": int(r.get("t") or 0), "fs": int(r.get("fs") or r.get("t") or 0),
           "seller": seller_key(r.get("s")), "read": read, "stats": stats if read else None,
           "slots": x.get("SLOTS") if read and isinstance(x.get("SLOTS"), int) else None,
           "up": x.get("UP") if read and isinstance(x.get("UP"), int) else None}
    rec["full"] = bool(read and stats and rec["slots"] is not None)
    if read:
        base = item_info["base"]
        # The game shows no line for a stat at 0. Only on a fully read tooltip (slots and at least one stat line read)
        # does a missing line mean 0, and only for a stat the item has no base value for. A partial read fills nothing.
        if rec["full"]:
            for k in PRIMARY:
                if k not in rec["stats"] and not base.get(k): rec["stats"][k] = 0
        rec["check"] = sorted(k for k, v in rec["stats"].items() if v > plausible_max(item_info, k))
    return rec


def plausible_max(info, k):
    """a sanity bound for flagging misreads, never a display cap: base + natural roll + 5 per scroll slot"""
    b = info["base"].get(k, 0) or 0
    slots = info["base"].get("SLOTS", 7) or 7
    return b + max(5, int(b * 0.1) + 5) + 5 * slots


def dedupe(recs):
    """the same listing seen in many posts is one listing; keep the latest sighting and whether it was ever seen sold"""
    out = {}
    for r in recs:
        k = (r["item"], r["seller"], r["u"], json.dumps(r["stats"], sort_keys=True), r["fs"], r["slots"])
        o = out.get(k)
        if o is None: out[k] = dict(r)
        else:
            o["sold"] = o["sold"] or r["sold"]; o["t"] = max(o["t"], r["t"])
    return list(out.values())


def _med(v):
    return statistics.median(v) if v else None


def evidence(L, now, window_d=WINDOW_D):
    """the evidence for one exact value"""
    lo = now - window_d * DAY
    inw = [r for r in L if r["t"] >= lo]
    sold = sorted(r["u"] for r in inw if r["sold"])
    sellers_sold = {r["seller"] for r in inw if r["sold"]}
    cur = sorted(r["u"] for r in L if not r["sold"] and r["t"] >= now - CURRENT_H * 3600)
    asks = sorted(r["u"] for r in inw if not r["sold"])
    e = {"listings": len(L), "in_window": len(inw), "sales": len(sold), "asks": len(asks), "up_now": len(cur),
         "sellers": len({r["seller"] for r in L}), "last_seen": max(r["t"] for r in L) if L else None,
         "first_seen": min(r["fs"] or r["t"] for r in L) if L else None}
    if len(sold) >= SOLD_MIN and len(sellers_sold) >= SOLD_SELLERS:
        e.update(basis="sold", estimate=_med(sold), sold_low=sold[0], sold_high=sold[-1])
    elif sold:
        e.update(basis="few sales", estimate=None, sales_seen=sold)
    elif asks or cur:
        e.update(basis="asking only", estimate=None)
    else:
        last = sorted(L, key=lambda r: -r["t"])[:3]
        e.update(basis="history only", estimate=None, last_prices=[r["u"] for r in last])
    if cur: e.update(cheapest_now=cur[0])
    if asks: e.update(ask_middle=_med(asks))
    return e


def price_item(listings, info, now, window_d=WINDOW_D):
    """exact-value tables for every stat that varies on this item, plus the clean/enhanced/unread split"""
    read = [r for r in listings if r["read"]]
    unread = [r for r in listings if not r["read"]]
    ok = [r for r in read if not r["check"]]
    out = {"kind": info["kind"], "base": info["base"], "listings": len(listings), "unread": len(unread),
           "check": len(read) - len(ok), "stats": {}, "condition": {}}
    for k in STATS:
        vals = {}
        for r in ok:
            if k in r["stats"]: vals.setdefault(r["stats"][k], []).append(r)
        if len(vals) < 2 and not any(v != info["base"].get(k, 0) for v in vals): continue   # nothing varies
        out["stats"][k] = {"values": [dict(evidence(vals[v], now, window_d), value=v, neighbours=_neighbours(vals, v, now, window_d))
                                      for v in sorted(vals)]}
    # exact lines: the full set of stats that differ from the item's base (a 9 ATT, 2 Crit glove is one line)
    lines = {}
    for r in ok:
        if not r["full"]: continue
        key = tuple((k, r["stats"][k]) for k in PRIMARY if k in r["stats"] and r["stats"][k] != (info["base"].get(k) or 0))
        lines.setdefault(key, []).append(r)
    out["lines"] = [dict(evidence(L, now, window_d), line=[{"stat": k, "value": v} for k, v in key],
                         label=", ".join(f"{v} {k}" for k, v in key) or "base stats")
                    for key, L in sorted(lines.items(), key=lambda kv: -len(kv[1]))]
    cond = {"clean": [r for r in ok if r["up"] == 0], "enhanced": [r for r in ok if r["up"] and r["up"] > 0],
            "upgrades unknown": [r for r in ok if r["up"] is None], "unread": unread,
            "check": [r for r in read if r["check"]]}
    out["condition"] = {c: evidence(L, now, window_d) for c, L in cond.items() if L}
    by_slots = {}
    for r in ok:
        if r["slots"] is not None: by_slots.setdefault(r["slots"], []).append(r)
    out["slots_left"] = [dict(evidence(by_slots[s], now, window_d), slots=s) for s in sorted(by_slots)]
    return out


def _neighbours(vals, v, now, window_d):
    """context only: the nearest lower and higher values that have a sold estimate. Never used as this value's price."""
    ctx = {}
    for side, pick in (("below", [w for w in vals if w < v]), ("above", [w for w in vals if w > v])):
        for w in sorted(pick, reverse=(side == "below")):
            e = evidence(vals[w], now, window_d)
            if e["basis"] == "sold":
                ctx[side] = {"value": w, "estimate": e["estimate"]}; break
    return ctx


def build(rows, itemdb, world, now, window_d=WINDOW_D):
    recs = [n for n in (normalize(r, itemdb.get(r.get("i"))) for r in rows) if n]
    recs = dedupe(recs)
    by = {}
    for r in recs: by.setdefault(r["item"], []).append(r)
    items = {name: price_item(L, itemdb[name], now, window_d) for name, L in sorted(by.items())}
    return {"schema": SCHEMA, "world": world, "built_at": now, "window_days": window_d,
            "rules": {"sold_min": SOLD_MIN, "sold_sellers": SOLD_SELLERS, "current_hours": CURRENT_H},
            "items": items}


def rows_from_inbox(paths):
    for p in paths:
        for post in json.load(open(p)):
            for r in post.get("rows", []): yield r


if __name__ == "__main__":
    import argparse, gzip, time
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--itemdb", required=True); ap.add_argument("--world", required=True)
    ap.add_argument("--inbox", action="append", required=True, help="archive inbox file(s); repeat to add history snapshots")
    ap.add_argument("--now", type=int, default=None); ap.add_argument("--window-days", type=int, default=WINDOW_D)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    db = load_itemdb(a.itemdb)
    rows = list(rows_from_inbox(a.inbox))
    now = a.now or max((r.get("t") or 0) for r in rows) or int(time.time())
    doc = build(rows, db, a.world, now, a.window_days)
    with (gzip.open(a.out, "wt") if a.out.endswith(".gz") else open(a.out, "w")) as f:
        json.dump(doc, f, separators=(",", ":"), sort_keys=True)
    print(f"{a.world}: {len(doc['items'])} equip items priced by exact stat")
