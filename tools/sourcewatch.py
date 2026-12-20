#!/usr/bin/env python3
"""Partner feed watch (Dec 19 2026, Cycle 7, REPORT ONLY). About 99% of Windia rows and all of Zenith's come from one
source, the owner's partner. On Dec 10-11 2026 it sent nothing for about 60 hours and nothing said so. This reads the
stored scans each pump pass already has and reports, privately, whether the partner feed is arriving, whether what
arrives looks right, and how often our own FM scanners can confirm it. It changes nothing: no price, no row, no
listing, and it posts nowhere.

  python3 tools/sourcewatch.py --inbox data/inbox.json [--other data/inbox-zenith.json] [--prev source-watch.json]
         [--now SECONDS] --out data/source-watch.json

The partner is found by the name his scans are filed under (Partner, or the older VioletScanner), never by an install
tag, so no tag is written here or in the report. Sellers and scanners never appear in the output: counts only.

Per world (Windia from --inbox, Zenith from --other):
  arrival   minutes since his newest row; quiet at 2 h, down at 6 h (Nov 28-Dec 18: Windia had 12 gaps of 2 h or more,
            5 of 6 h or more; the longest was 62 h from Dec 9). Our own scanners' newest row is shown beside it.
  quality   on his last 6 h:
            stats   share of rows with a stat read, on items he read stats for in the 7 days (a drop of 20 points or
                    more against the median of earlier passes)
            sold    share of rows marked sold (half or double the median of earlier passes)
            world   share of his sellers in this world seen only in the other world before (the Nov 28 mix-up)
            price   share of busy items whose middle price moved 5x or more either way
  overlap   listings both he and one of our scanners saw (same seller, item, price) in the 7 days: how many, and on
            equipment read by both, how many agree on every stat.
status: ok, quiet, down, wrong (a quality check failed), thin (too few of his rows to judge), unreadable.
Incidents: one record per spell, kept 30 days (first seen, last seen, worst state), so a long outage is one entry.
"""
import argparse, collections, json, os, statistics, sys, time

HOUR, DAY = 3600, 86400
PARTNER = {"Partner", "VioletScanner"}
QUIET_H, DOWN_H = 2, 6
RECENT_H, WINDOW_D = 6, 7
MIN_RECENT = 200            # fewer of his rows than this in 6 h: too few to judge quality
MIN_HISTORY = 24            # earlier passes needed before stats and sold are judged (about 12 h at every 5th pass)
STAT_DROP = 0.20
WORLD_SHARE = 0.15
PRICE_MOVE, PRICE_SHARE, PRICE_MIN_N = 5.0, 0.10, 5
KEEP_INCIDENTS_D = 30
RANK = {"ok": 0, "thin": 1, "quiet": 2, "wrong": 3, "down": 4, "unreadable": 5}


def load(p, default=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def rows_of(store):
    """(is_partner, row) for every row of a stored scans list (data/inbox.json shape)."""
    for doc in store if isinstance(store, list) else []:
        if not isinstance(doc, dict): continue
        p = str(doc.get("who") or "") in PARTNER
        for r in doc.get("rows") or []:
            if isinstance(r, dict) and isinstance(r.get("t"), (int, float)):
                yield p, r


def stat_read(r):
    return isinstance(r.get("x"), dict) and len(r["x"]) > 0


def world_report(store, other_store, now, history=None):
    if not isinstance(store, list):
        return {"status": "unreadable", "note": "the stored scans could not be read"}
    lo, recent = now - WINDOW_D * DAY, now - RECENT_H * HOUR
    last_p = last_o = 0
    rec, old = [], []
    other_sellers = set()
    for p, r in rows_of(store):
        t = r["t"]
        if t > now + 600: continue                      # a clock ahead of ours: not counted as arriving
        if p:
            last_p = max(last_p, t)
            if t >= recent: rec.append(r)
            elif t >= lo: old.append(r)
        else:
            last_o = max(last_o, t)
    for p, r in rows_of(other_store or []):
        if p and lo <= r["t"] < recent: other_sellers.add(str(r.get("s") or "").lower())
    out = {"partner_last_min": round((now - last_p) / 60) if last_p else None,
           "ours_last_min": round((now - last_o) / 60) if last_o else None,
           "partner_rows_6h": len(rec), "partner_rows_before": len(old), "checks": {}}
    age_h = (now - last_p) / HOUR if last_p else float("inf")
    if age_h >= DOWN_H: out["status"] = "down"
    elif age_h >= QUIET_H: out["status"] = "quiet"
    elif len(rec) < MIN_RECENT or len(old) < MIN_RECENT: out["status"] = "thin"
    else: out["status"] = "ok"
    if out["status"] in ("ok",):
        c = out["checks"]
        # stats and sold: his last 6 h against the same measure on earlier passes (history in the report), so the
        # store's own cuts (older days keep sales first) bias both sides alike
        statted = {r.get("i") for r in old if stat_read(r)}
        a = [r for r in rec if r.get("i") in statted]
        out["m"] = {"stats": round(sum(map(stat_read, a)) / len(a), 4) if len(a) >= 50 else None,
                    "sold": round(sum(1 for r in rec if r.get("so")) / len(rec), 4)}
        hist = [h for h in (history or []) if isinstance(h, dict)]
        for k in ("stats", "sold"):
            vals = [h[k] for h in hist if isinstance(h.get(k), (int, float))]
            v = out["m"][k]
            if v is None: continue
            if len(vals) < MIN_HISTORY:
                c[k] = {"now": v, "usual": None, "bad": False, "note": "learning (%d of %d earlier passes)" % (len(vals), MIN_HISTORY)}
                continue
            u = statistics.median(vals)
            bad = (u - v >= STAT_DROP) if k == "stats" else (u > 0.01 and (v < u / 2 or v > u * 2))
            c[k] = {"now": v, "usual": round(u, 4), "bad": bad}
        here_before = {str(r.get("s") or "").lower() for r in old}
        sellers = {str(r.get("s") or "").lower() for r in rec}
        if sellers:
            moved = sum(1 for s in sellers if s in other_sellers and s not in here_before)
            base = [s for s in here_before if s in other_sellers]
            c["world"] = {"now": round(moved / len(sellers), 3), "usual_both": round(len(base) / max(1, len(here_before)), 3),
                          "bad": moved / len(sellers) >= WORLD_SHARE}
        def mids(rows):
            by = collections.defaultdict(list)
            for r in rows:
                if isinstance(r.get("p"), (int, float)) and r["p"] > 0: by[r.get("i")].append(r["p"] / max(1, r.get("q") or 1))
            return {i: statistics.median(v) for i, v in by.items() if len(v) >= PRICE_MIN_N}
        ma, mb = mids(rec), mids(old)
        both = [i for i in ma if i in mb and mb[i] > 0]
        if len(both) >= 20:
            jumped = sum(1 for i in both if not (1 / PRICE_MOVE < ma[i] / mb[i] < PRICE_MOVE))
            c["price"] = {"items": len(both), "moved_5x": jumped, "bad": jumped / len(both) >= PRICE_SHARE}
        if any(v.get("bad") for v in c.values()): out["status"] = "wrong"
    return out


def overlap(store, now):
    """Listings seen by him and by one of our scanners in the window: same seller, item and price."""
    lo = now - WINDOW_D * DAY
    his, ours = {}, {}
    for p, r in rows_of(store):
        if r["t"] < lo: continue
        k = (str(r.get("s") or "").lower(), r.get("i"), r.get("p"))
        (his if p else ours).setdefault(k, r)
    both = [k for k in ours if k in his]
    eq = [k for k in both if stat_read(his[k]) and stat_read(ours[k])]
    agree = sum(1 for k in eq if all(his[k]["x"].get(s) == v for s, v in ours[k]["x"].items() if s in his[k]["x"]))
    n_ours = len(ours)
    return {"ours_listings": n_ours, "his_listings": len(his), "seen_by_both": len(both),
            "equip_read_by_both": len(eq), "stats_agree": agree,
            "partner_share": round(len(his) / max(1, len(his) + n_ours), 4)}


def incidents(prev, worlds, now):
    keep = [i for i in (prev or {}).get("incidents") or [] if isinstance(i, dict) and i.get("last", 0) >= now - KEEP_INCIDENTS_D * DAY]
    for w, rep in worlds.items():
        st = rep.get("status")
        open_ = next((i for i in keep if i.get("world") == w and i.get("open")), None)
        if RANK.get(st, 0) >= RANK["quiet"]:
            bad = sorted(k for k, v in (rep.get("checks") or {}).items() if v.get("bad"))
            if open_:
                open_["last"] = now
                if RANK.get(st, 0) > RANK.get(open_["worst"], 0): open_["worst"] = st
                open_["checks"] = sorted(set(open_.get("checks") or []) | set(bad))
            else:
                keep.append({"world": w, "open": True, "first": now, "last": now, "worst": st, "checks": bad})
        elif open_ and st in ("ok", "thin"):
            open_["open"] = False; open_["closed"] = now
    return keep


def main(a=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--inbox", required=True); ap.add_argument("--other"); ap.add_argument("--prev")
    ap.add_argument("--now", type=float); ap.add_argument("--out", required=True)
    a = ap.parse_args(a)
    now = a.now or time.time()
    win, zen = load(a.inbox), load(a.other) if a.other else None
    prev = load(a.prev or a.out, {}) or {}
    hist = prev.get("history") if isinstance(prev.get("history"), dict) else {}
    worlds = {"Windia": world_report(win, zen, now, hist.get("Windia"))}
    if a.other: worlds["Zenith"] = world_report(zen, win, now, hist.get("Zenith"))
    if isinstance(win, list): worlds["Windia"]["overlap"] = overlap(win, now)
    if isinstance(zen, list): worlds["Zenith"]["overlap"] = overlap(zen, now)
    for w, r in worlds.items():
        m = r.pop("m", None)
        h = [x for x in hist.get(w) or [] if isinstance(x, dict) and x.get("t", 0) >= now - WINDOW_D * DAY]
        if m: h.append(dict(m, t=int(now)))
        hist[w] = h[-400:]
    st = max((w.get("status", "ok") for w in worlds.values()), key=lambda s: RANK.get(s, 0))
    rep = {"at": int(now), "status": st, "worlds": worlds, "incidents": incidents(prev, worlds, now), "history": hist,
           "note": "report only: counts, never sellers or scanners; the store is cut at 40,000 rows per scanner per day"}
    tmp = a.out + ".tmp"
    with open(tmp, "w") as f:
        json.dump(rep, f, separators=(",", ":"))
    os.replace(tmp, a.out)
    print("source watch:", st, "|", "; ".join("%s %s, his newest %s min ago, ours %s min ago" % (
        w, r.get("status"), r.get("partner_last_min"), r.get("ours_last_min")) for w, r in worlds.items()))
    return rep


if __name__ == "__main__":
    main()
