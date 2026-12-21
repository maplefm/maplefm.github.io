#!/usr/bin/env python3
"""Price-label calibration, REPORT ONLY (Cycle 8 section 9, Dec 21 2026): does each trust label the board puts beside a
typical price ("Verified", "Watched", "Lead") still earn its place, measured against what sold the next day?

  python3 tools/labelcalib.py SUMMARY.json STATE.json          (the pump: every 15 passes, each world, private archive)

1. Keeps one snapshot per UTC day of every non-equipment item's typical price, its label (conf) and its basis
   (24h / 3d / old / ask). The last run of a day replaces that day's snapshot, so a day's snapshot is the board as it
   stood at the end of that day. Nine days are kept.
2. Scores each snapshot against the middle sale of the NEXT whole UTC day (the board's own daily medians in the
   summary rows), once that day is over: the share within 10%, 25% and 50%, and the middle error. Thread 07's method
   (dev-cycle-8/07/08-MANIPULATION-AND-LABELS.md), here on the live board as it runs.
3. Judges the last 7 scored days per label, with 50+ scored items before a label is judged:
   - overstated: a label under its floor within 25% (Verified 80%, Watched 60%, Lead 40%; thread 07's proposed
     Reliable / Good guide / Rough steps);
   - inverted: Verified scores more than 5 points under Watched (the stronger word promises less than the weaker one).
   Status "warn" for either, "ok" when every judged label holds, "too_few" while nothing has 50 scored items.

Equipment rows are left out on purpose: an equipment row's typical is the clean copy's price while the day's middle
sale mixes every version, so that comparison would blame the label for the version mix. The exact-stat engine's own
lines are scored by thread 07's replay instead.

Private: STATE.json holds item names and prices that are already public, plus the label; it stays in the archive and is
never copied to the public branch. It changes no price, label or listing. The log line is counts only.
Rollback: remove this file on main (the pump step is guarded by [ -f ]).
"""
import json, os, sys, time

DAY = 86400000
KEEP_DAYS = 9
JUDGE_DAYS = 7
MIN_POINTS = 50
FLOOR = {"verified": 0.80, "watched": 0.60, "lead": 0.40}
INVERT_GAP = 0.05


def load(p, default):
    try:
        with open(p, encoding="utf-8") as fh: return json.load(fh)
    except Exception: return default


def num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and x == x and abs(x) != float("inf")


def stats(errs):
    if not errs: return None
    e = sorted(errs); n = len(e)
    return {"points": n, "within10": round(sum(1 for x in e if x <= 0.10) / n, 4), "within25": round(sum(1 for x in e if x <= 0.25) / n, 4),
            "within50": round(sum(1 for x in e if x <= 0.50) / n, 4), "middle": round(e[n // 2], 4)}


def snapshot(rows):
    out = {}
    for r in rows:
        if not isinstance(r, dict) or r.get("equip") or r.get("lad"): continue
        typ, conf = r.get("typ"), r.get("conf")
        if not r.get("item") or not num(typ) or typ <= 0 or conf not in FLOOR: continue
        out[r["item"]] = [round(typ, 2), conf, str(r.get("basis") or "")]
    return out


def run(summary, state, now_ms):
    rows = [r for r in (summary or {}).get("rows") or [] if isinstance(r, dict)]
    today = now_ms // DAY
    snaps = {int(k): v for k, v in ((state or {}).get("snaps") or {}).items() if str(k).lstrip("-").isdigit() and isinstance(v, dict)}
    snap = snapshot(rows)
    if snap: snaps[today] = snap
    snaps = {d: v for d, v in snaps.items() if today - d < KEEP_DAYS}
    daily = {}
    for r in rows:
        if r.get("item"):
            daily[r["item"]] = {int(d[0]) // DAY: d[1] for d in (r.get("daily") or []) if isinstance(d, list) and len(d) >= 2 and num(d[0]) and num(d[1]) and d[1] > 0}
    errs, errs_basis, days = {}, {}, {}
    for d in sorted(snaps):
        target = d + 1
        if (target + 1) * DAY > now_ms or today - target > JUDGE_DAYS: continue      # the next day isn't over, or too old
        for item, (typ, conf, basis) in snaps[d].items():
            tgt = daily.get(item, {}).get(target)
            if not tgt: continue
            e = abs(typ / tgt - 1)
            errs.setdefault(conf, []).append(e)
            errs_basis.setdefault(conf + "/" + basis, []).append(e)
            days.setdefault(target, 0); days[target] += 1
    labels = {k: stats(v) for k, v in sorted(errs.items())}
    flags = []
    for conf, s in labels.items():
        if s["points"] >= MIN_POINTS and s["within25"] < FLOOR[conf]:
            flags.append({"flag": "overstated", "label": conf, "within25": s["within25"], "floor": FLOOR[conf], "points": s["points"]})
    v, w = labels.get("verified"), labels.get("watched")
    if v and w and v["points"] >= MIN_POINTS and w["points"] >= MIN_POINTS and v["within25"] < w["within25"] - INVERT_GAP:
        flags.append({"flag": "inverted", "label": "verified", "within25": v["within25"], "watched_within25": w["within25"], "points": v["points"]})
    judged = [k for k, s in labels.items() if s["points"] >= MIN_POINTS]
    status = "warn" if flags else "ok" if judged else "too_few"
    report = {"at": now_ms, "status": status, "method": "each label's typical vs the next UTC day's middle sale, last %d scored days, %d+ items to judge; floors within 25%%: %s"
              % (JUDGE_DAYS, MIN_POINTS, ", ".join("%s %d%%" % (k, v * 100) for k, v in FLOOR.items())),
              "days_scored": len(days), "labels": labels, "by_basis": {k: stats(v) for k, v in sorted(errs_basis.items())}, "flags": flags}
    return {"snaps": {str(d): v for d, v in sorted(snaps.items())}, "report": report}


def main(summary_p, state_p, now_ms=None):
    now = int(now_ms) if now_ms else int(time.time() * 1000)
    out = run(load(summary_p, {}), load(state_p, {}), now)
    tmp = state_p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh: json.dump(out, fh, separators=(",", ":"))
    os.replace(tmp, state_p)
    r = out["report"]
    print("label calibration: %s, %d days scored, %d labels judged, %d flags" % (r["status"], r["days_scored"],
          sum(1 for s in r["labels"].values() if s["points"] >= MIN_POINTS), len(r["flags"])))   # counts only: job logs are public


if __name__ == "__main__":
    if len(sys.argv) < 3: sys.exit(__doc__)
    main(*sys.argv[1:4])
