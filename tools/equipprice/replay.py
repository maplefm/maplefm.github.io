"""Held-out next-day replay of the exact-stat engine (Cycle 6, section 6). Offline; reads a private sales ledger.

  python3 replay.py --ledger DIR --world Windia --itemdb data/itemdb.json --from 2026-12-08 --to 2026-12-18 --out r.json
                    [--registry slim.json --registry-code equip_registry.py]

For each day D in the range, the engine prices every item at D 00:00 UTC from the sales first seen BEFORE that moment
(nothing later can leak in: rows are cut at the pricing time and their last-seen time is clipped to it). The answer
is then compared with the sales first seen during the next 24 hours of the SAME exact line (or, for the per-stat
tables, the same stat value). The next day is never shown to the engine.

Compared on the same lines:
- engine: the engine's estimate (only where its evidence rule gives one; "no estimate" is counted, never scored)
- stat-blind: the median of every sale of the item in the same 14 days, ignoring stats (what a price that does not
  look at stats says). This is a reference point, not the live board, whose grade ladder runs in the browser.
Error = |estimate - next-day middle sale| / next-day middle sale. Reported: lines, share within 10% and 25%, median
error; by world, by major equipment group, by the engine's confidence word. Counts only; no seller data leaves.
"""
import argparse, datetime, json, os, statistics, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, "..", "salesledger"))
import engine, ledger  # noqa: E402

DAY = 86400
GROUPS = {"Glove": "Gloves", "Earrings": "Accessories", "Face Accessory": "Accessories", "Eye Decoration": "Accessories",
          "Ring": "Accessories", "Pet Equipment": "Accessories", "Cape": "Capes", "Shoes": "Shoes", "Shield": "Shields",
          "Hat": "Armour", "Top": "Armour", "Bottom": "Armour", "Overall": "Armour"}


def group(kind):
    return GROUPS.get(kind, "Weapons" if kind not in ("Cash", "Face", "Hair", "Head") else "Other")


def _utc(s):
    return int(datetime.datetime.fromisoformat(s).replace(tzinfo=datetime.timezone.utc).timestamp())


def _norm_rows(rows, itemdb, registry, now):
    out = []
    for r in rows:
        if engine.check_row(r, now): continue
        n = engine.normalize(r, itemdb.get(r["i"]), registry)
        if n and not n.get("check") and not n.get("bad"): out.append(n)
    return out


def read_events(path, world, count="best"):
    """recovered sale events (thread 07 schema) as engine rows. Every event is a seen-sold marker, never a confirmed
    trade; stats null = not read; seller is already a keyed hash; buy-side rows are left out like the ledger does."""
    import gzip
    out = []
    with (gzip.open(path, "rt") if path.endswith(".gz") else open(path)) as f:
        for line in f:
            e = json.loads(line)
            if e.get("w") != world or e.get("side") or e.get("cat") != "equipment": continue
            if count == "min" and e.get("basis") == "gap>24h": continue
            out.append({"i": e["item"], "p": e["price"], "q": e.get("q", 1), "so": True, "t": e["last_seen_t"],
                        "fs": e["sold_first_t"], "s": e.get("seller"), "x": e.get("stats_raw"), "e": e["eid"], "n": e.get("sightings", 1)})
    return sorted(out, key=lambda r: (r["fs"], r["e"]))


def score(est, target):
    return abs(est - target) / target


def summarize(pairs):
    def block(ps, key):
        es = [score(p[key], p["target"]) for p in ps if p.get(key) is not None]
        if not es: return {"lines": 0}
        return {"lines": len(es), "within_10pct": round(sum(e <= .10 for e in es) / len(es), 3),
                "within_25pct": round(sum(e <= .25 for e in es) / len(es), 3), "median_error": round(statistics.median(es), 3)}
    res = {"all": {"engine": block(pairs, "engine"), "stat_blind_same_lines": block([p for p in pairs if p.get("engine") is not None], "blind"),
                   "stat_blind_all_lines": block(pairs, "blind")}}
    for dim in ("group", "confidence", "kind_of_table"):
        res["by_" + dim] = {}
        for v in sorted({p[dim] for p in pairs}):
            ps = [p for p in pairs if p[dim] == v]
            res["by_" + dim][v] = {"engine": block(ps, "engine"), "stat_blind_same_lines": block([p for p in ps if p.get("engine") is not None], "blind")}
    return res


def replay(events, itemdb, world, days, registry=None, window_d=engine.WINDOW_D):
    pairs, coverage = [], {"next_day_sales": 0, "next_day_sales_on_lines_with_estimate": 0, "lines_with_next_day_sales": 0,
                           "lines_with_estimate": 0, "lines_without_estimate_by_reason": {}}
    for T in days:
        hist = [dict(e, t=min(e["t"], T - 1)) for e in events if e["fs"] < T]
        nxt = [e for e in events if T <= e["fs"] < T + DAY]
        doc = engine.build(hist, itemdb, world, T, window_d, registry)
        tgt_recs = _norm_rows([dict(e, t=e["fs"]) for e in nxt], itemdb, registry, T + DAY)
        hist_recs = _norm_rows(hist, itemdb, registry, T)
        blind = {}
        for r in hist_recs:
            if r["sold"] and r["t"] >= T - window_d * DAY: blind.setdefault(r["item"], []).append(r["u"])
        for name in sorted({r["item"] for r in tgt_recs}):
            info = itemdb[name]; it = doc["items"].get(name, {})
            # exact lines
            est_by_key = {}
            for L in it.get("lines", []):
                k = L.get("variant_key") or (tuple((x["stat"], x["value"]) for x in L["line"]), L["slots_left"], L["condition"])
                est_by_key[k] = L
            tl = {}
            for r in tgt_recs:
                if r["item"] == name and r["sold"]:
                    k = engine.line_key(r, info)
                    if k is not None: tl.setdefault(k, []).append(r["u"])
            for k, us in tl.items():
                L = est_by_key.get(k, {})
                coverage["next_day_sales"] += len(us); coverage["lines_with_next_day_sales"] += 1
                if L.get("estimate") is not None:
                    coverage["next_day_sales_on_lines_with_estimate"] += len(us); coverage["lines_with_estimate"] += 1
                else:
                    why = L.get("basis", "never seen before")
                    coverage["lines_without_estimate_by_reason"][why] = coverage["lines_without_estimate_by_reason"].get(why, 0) + 1
                pairs.append({"day": T, "item": name, "group": group(info["kind"]), "kind_of_table": "exact line",
                              "confidence": L.get("confidence", "no estimate") if L.get("estimate") is not None else "no estimate",
                              "target": statistics.median(us), "target_sales": len(us), "engine": L.get("estimate"),
                              "blind": statistics.median(blind[name]) if len(blind.get(name, [])) >= engine.SOLD_MIN else None})
            # per-stat tables (e.g. "9 ATT", whatever else differs)
            for stat, tab in it.get("stats", {}).items():
                ests = {v["value"]: v for v in tab["values"]}
                tv = {}
                for r in tgt_recs:
                    if r["item"] == name and r["sold"] and stat in (r["stats"] or {}): tv.setdefault(r["stats"][stat], []).append(r["u"])
                for val, us in tv.items():
                    v = ests.get(val, {})
                    pairs.append({"day": T, "item": name, "group": group(info["kind"]), "kind_of_table": "stat only: " + stat,
                                  "confidence": v.get("confidence", "no estimate") if v.get("estimate") is not None else "no estimate",
                                  "target": statistics.median(us), "target_sales": len(us), "engine": v.get("estimate"),
                                  "blind": statistics.median(blind[name]) if len(blind.get(name, [])) >= engine.SOLD_MIN else None})
    return pairs, coverage


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--ledger", help="a sales ledger folder (tools/salesledger)")
    ap.add_argument("--events", help="instead of --ledger: recovered sale events, one JSON a line (thread 07 schema, .jsonl.gz)")
    ap.add_argument("--count", choices=("best", "min"), default="best",
                    help="best = every event; min = leave out events whose only basis is a >24 h gap (may be one uncollected sale); --events and --ledger alike"); ap.add_argument("--world", required=True); ap.add_argument("--itemdb", required=True)
    ap.add_argument("--from", dest="frm", required=True); ap.add_argument("--to", required=True); ap.add_argument("--out", required=True)
    ap.add_argument("--registry"); ap.add_argument("--registry-code")
    ap.add_argument("--skip", help="comma-separated days not to score (e.g. a feed outage in the history)")
    a = ap.parse_args()
    db = engine.load_itemdb(a.itemdb)
    reg = engine.Registry(a.registry, a.registry_code) if a.registry else None
    if bool(a.ledger) == bool(a.events): ap.error("give exactly one of --ledger or --events")
    events = [e for e in (ledger.read(a.ledger, a.world, count=a.count) if a.ledger else read_events(a.events, a.world, a.count)) if e["i"] in db]
    skip = set(a.skip.split(",")) if a.skip else set()
    days = [d for d in range(_utc(a.frm), _utc(a.to) + 1, DAY) if datetime.datetime.utcfromtimestamp(d).strftime("%Y-%m-%d") not in skip]
    pairs, cov = replay(events, db, a.world, days, reg)
    exact = [p for p in pairs if p["kind_of_table"] == "exact line"]
    out = {"schema": "equipprice.replay/1", "world": a.world, "days": [datetime.datetime.utcfromtimestamp(d).strftime("%Y-%m-%d") for d in days], "equip_sale_events": len(events), "input": ("events:" if a.events else "ledger:") + a.count,
           "registry": reg.version if reg else None, "rules": engine.RULES, "coverage_exact_lines": cov,
           "exact_lines": summarize(exact), "stat_tables": summarize([p for p in pairs if p["kind_of_table"] != "exact line"])}
    json.dump(out, open(a.out, "w"), indent=1)
    e = out["exact_lines"]["all"]["engine"]
    print(f"{a.world}: {len(events)} equipment sales; exact lines scored {e.get('lines', 0)}, within 25%: {e.get('within_25pct')}")
