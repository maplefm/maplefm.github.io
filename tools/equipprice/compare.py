"""Side by side: the board's current price ladder (summary.json 'lad') against the exact-stat engine (equipprice/1).

For every open-ended grade on the current ladder ("+4 ATT or more", "Clean 27 ATT or less", "Scrolled 90 MATT or more")
it lists the exact values the engine sees inside that grade, how many of them have their own evidence, and how far
apart their prices are. One number for the whole grade hides that spread. Counts and prices only; no seller data.
"""
import json, re, gzip

LADNAME = {"ATT": "ATT", "MATT": "MATT", "STR": "STR", "DEX": "DEX", "INT": "INT", "LUK": "LUK", "Crit Rate": "CRIT",
           "Crit Damage": "CRITDMG", "Accuracy": "ACC", "Avoid": "AVOID", "Avoidability": "AVOID", "Speed": "SPEED",
           "Jump": "JUMP", "Weapon Defense": "WDEF", "Magic Defense": "MDEF", "HP": "HP", "MP": "MP"}
GRADE = re.compile(r"^(Clean |Scrolled )?(\+)?(\d+) (.+?) or (more|less)$")


def open_grades(lad):
    """(ladder stat, grade name, kind, stat key, value, more|less, sold, asks, price) for each open-ended grade"""
    for stat, grades in lad or []:
        for g in grades:
            m = GRADE.match(g[0])
            if not m: continue
            kind = (m.group(1) or "").strip().lower() or "any"
            key = LADNAME.get(m.group(4))
            if not key: continue
            yield {"ladder_stat": stat, "grade": g[0], "condition": kind, "stat": key, "gain": bool(m.group(2)),
                   "n": int(m.group(3)), "dir": m.group(5), "basis": g[1], "grade_price": g[4] or None,
                   "grade_sold": g[5], "grade_asks": g[6]}


def compare(summary, eng):
    items = {r["item"]: r for r in summary["rows"] if r.get("equip")}
    out = {"world": eng["world"], "items_with_ladder": 0, "items_with_open_grade": 0, "open_grades": 0,
           "open_grades_by_stat": {}, "items_by_stat": {}, "grades": []}
    for name, r in sorted(items.items()):
        if not r.get("lad"): continue
        out["items_with_ladder"] += 1
        gs = list(open_grades(r["lad"]))
        if not gs: continue
        out["items_with_open_grade"] += 1
        e = eng["items"].get(name)
        seen_stats = set()
        for g in gs:
            out["open_grades"] += 1
            out["open_grades_by_stat"][g["stat"]] = out["open_grades_by_stat"].get(g["stat"], 0) + 1
            if g["stat"] not in seen_stats:
                out["items_by_stat"][g["stat"]] = out["items_by_stat"].get(g["stat"], 0) + 1; seen_stats.add(g["stat"])
            row = dict(g, item=name)
            if e and g["stat"] in e["stats"]:
                base = e["base"].get(g["stat"], 0) or 0
                lim = base + g["n"] if g["gain"] else g["n"]
                inside = [v for v in e["stats"][g["stat"]]["values"]
                          if (v["value"] >= lim if g["dir"] == "more" else v["value"] <= lim) and v["in_window"] > 0]
                ests = [v["estimate"] for v in inside if v["estimate"]]
                asks = [v["cheapest_now"] for v in inside if v.get("cheapest_now")]
                row.update(exact_values=[v["value"] for v in inside],
                           with_sold_estimate=[v["value"] for v in inside if v["basis"] == "sold"],
                           asking_only=[v["value"] for v in inside if v["basis"] == "asking only"],
                           estimate_low=min(ests) if ests else None, estimate_high=max(ests) if ests else None,
                           cheapest_now_high=max(asks) if asks else None)
                # note: the grade's own clean/scrolled split is not re-applied here; exact values are any condition
            out["grades"].append(row)
    hid = [g for g in out["grades"] if len(g.get("exact_values", [])) >= 2]
    out["grades_hiding_2plus_values"] = len(hid)
    out["grades_hiding_values_with_own_evidence"] = sum(1 for g in hid if len(g["with_sold_estimate"]) + len(g["asking_only"]) >= 2)
    out["grades_spread_over_2x"] = sum(1 for g in hid if g["estimate_low"] and g["estimate_high"] and g["estimate_high"] >= 2 * g["estimate_low"])
    return out


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(); ap.add_argument("--summary", required=True); ap.add_argument("--engine", required=True); ap.add_argument("--out", required=True)
    a = ap.parse_args()
    s = json.load(open(a.summary)); e = json.load(gzip.open(a.engine, "rt") if a.engine.endswith(".gz") else open(a.engine))
    c = compare(s, e)
    json.dump(c, open(a.out, "w"), indent=1, sort_keys=True)
    print({k: v for k, v in c.items() if k != "grades"})
