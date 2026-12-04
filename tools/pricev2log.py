"""Shadow week for the new pricing (the owner OK'd Dec 1 2026; plan: project doc claude/typical-price-2026-12-01.md).

Every 15 pump passes, after the board:

  python3 tools/pricev2log.py data/summary.json data/pricev2-log.json data/pricev2-report.json

1. Logs, for every busy item (5+ sales behind its typical), today's Typical and the new Sells for (summary rows' "v2",
   worked out by assets/board.js priceV2 and kept private).
2. Scores each logged point against the middle sale of the next whole day (the summary's own daily medians), once
   that day is over: how far off each method was. Same target for both, so the comparison is fair. Equip grades
   (Clean, +1 Crit Rate...) are logged and scored the same way against the grade's own next-day middle sale.
3. Writes the report: per target day, points, the share within 10%, the middle error and the worst 5%, old and new.

Both files stay in the private archive. The log keeps 9 days.
"""
import json, os, sys, time

DAY = 86400000


def load(p, default):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return default


def stats(errs):
    if not errs: return None
    e = sorted(errs); n = len(e)
    return {"within10": round(sum(1 for x in e if x <= 0.10) / n, 4), "middle": round(e[n // 2], 4), "worst5": round(e[min(n - 1, int(n * 0.95))], 4)}


def main(summary_p, log_p, report_p, now_ms=None):
    now = now_ms or int(time.time() * 1000)
    s = load(summary_p, {})
    rows = [r for r in (s.get("rows") or []) if isinstance(r, dict)]
    pts = {}
    for r in rows:
        v = r.get("v2") or {}
        if r.get("equip") or not v.get("sf") or not r.get("typ") or (r.get("salesN") or 0) < 5: continue
        # after the switch (Dec 2 2026) the price shown is the new one; the old method's number rides along as typOld
        pts[r["item"]] = [round(r.get("typOld") or r["typ"], 2), v["sf"]]
    # equips (Dec 2 2026): each grade with a new price ("v2e" rolls), against the grade's old middle sale (what Price by
    # stat shows today), keyed "item|grade id"
    epts, edaily = {}, {}
    for r in rows:
        for gid, o in ((r.get("v2e") or {}).get("rolls") or {}).items():
            k = r["item"] + "|" + gid
            edaily[k] = {int(d[0]) // DAY: d[1] for d in (o.get("days") or []) if isinstance(d, list) and len(d) >= 2}
            if o.get("sf") and o.get("old") and (o.get("n") or 0) >= 5: epts[k] = [o["old"], o["sf"]]
    log = load(log_p, {"pts": []})
    log["pts"] = [p for p in log.get("pts", []) if now - p[0] <= 9 * DAY]
    if pts: log["pts"].append([now, pts])
    log["epts"] = [p for p in log.get("epts", []) if now - p[0] <= 9 * DAY]
    if epts: log["epts"].append([now, epts])
    # the middle sale of each whole UTC day, per item, from the board's own daily medians
    daily = {r["item"]: {int(d[0]) // DAY: d[1] for d in (r.get("daily") or []) if isinstance(d, list) and len(d) >= 2} for r in rows}
    by_day = {}
    for t, items in log["pts"]:
        target_day = t // DAY + 1
        if now < (target_day + 1) * DAY: continue        # that day isn't over yet
        for name, (old, new) in items.items():
            tgt = daily.get(name, {}).get(target_day)
            if not tgt: continue
            d = by_day.setdefault(target_day, {"old": [], "new": []})
            d["old"].append(abs(old / tgt - 1)); d["new"].append(abs(new / tgt - 1))
    report = {"at": now, "logged": len(log["pts"]), "days": []}
    for day in sorted(by_day):
        d = by_day[day]
        report["days"].append({"day": time.strftime("%Y-%m-%d", time.gmtime(day * DAY / 1000)), "points": len(d["old"]), "old": stats(d["old"]), "new": stats(d["new"])})
    allo = [x for d in by_day.values() for x in d["old"]]; alln = [x for d in by_day.values() for x in d["new"]]
    report["all"] = {"points": len(allo), "old": stats(allo), "new": stats(alln)}
    eo, en = [], []
    for t, items in log["epts"]:
        target_day = t // DAY + 1
        if now < (target_day + 1) * DAY: continue
        for k, (old, new) in items.items():
            tgt = edaily.get(k, {}).get(target_day)
            if not tgt: continue
            eo.append(abs(old / tgt - 1)); en.append(abs(new / tgt - 1))
    report["equips"] = {"points": len(eo), "old": stats(eo), "new": stats(en)}
    for p, obj in ((log_p, log), (report_p, report)):
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh: json.dump(obj, fh, separators=(",", ":"))
        os.replace(tmp, p)
    print("pricev2: logged %d items and %d equip grades, %d and %d scored points" % (len(pts), len(epts), len(allo), len(eo)))


if __name__ == "__main__":
    main(*sys.argv[1:4])
