"""Deal-level resale predictions for the resale monitor (tools/resalewatch.py). Methods, measures and pass rule: thread
07's pre-registered FINAL-SPEC-v1 (dev-cycle-8/07/results/resale-adaptive/, sha256 beca4f1e...a5a8a) and its amendment 1
(f36590c7...a839), frozen in tools/resalewatch.json "final_eval".

A deal is an item's FIRST new listing of a UTC day (counted once per world, item and day) of a non-equipment item whose
published row has kind sale and basis 24h or 3d, priced 25-85% under the typical the site published before that day
began (the Mega Deals rule).

Per deal, every method's resale price R uses only what was known when the deal was first seen:
  prod-fast-5     0.95 x typical (today's Mega Deals and board rule)
  flat-10         0.90 x typical
  var-5-15-true   0.95 x typical when typical < 100,000 and the item had 20+ true sales (sales ledger) in the 24 hours
                  before, else 0.85 x typical (withheld when the ledger could not say)
  safe            the lowest of 0.95 x typical; 0.99 x the cheapest other seller's ask open at the deal's first sighting
                  (within 10 minutes) and at or above the buy price; the 25th percentile of other sellers' sales in the
                  24 hours before (one vote per seller: that seller's median; at least 3 sellers). Terms without
                  evidence are skipped.
  safe-withhold   as safe, but no R (no profit shown) when there is neither a competing ask nor 3 recent sellers
Outcome: other sellers' sold markers in the 72 hours after the deal's first sighting (the deal's seller left out),
middle = the median of one vote per seller (each seller's median).
  over_high     R >= 1.10 x the middle (deals with at least one later sale by others)
  mid_le_buy    a profit was shown (R > buy) and the middle is at or below the buy price
  within25      R within 25% of the middle
  resold        another seller sold at or above R within 72 hours (no such sale = not resold)
  coverage      deals with a profit shown / all deals
  no_later      deals with no later sale by others: counted and reported, never scored as unsold

Listings and sales come from the scan vault's sightings copy (tools/scanvault.py: every row the watchers and partner
sent, by UTC day; stream rows are kept elsewhere and are not used, as in 07's study). A listing is (world, seller, item,
price, bundle, stats); a sale is a listing's first sold sighting (one per listing: a relisted copy sold twice counts
once, which can only under-count). Every sale is a scanner-seen sold marker, not a confirmed trade. Sellers are kept
only as a keyed hash (HMAC of INBOX_KEY), enough to tell "another seller", never a name.

Sealing time: a day's deals are sealed by the next nightly run, 16-43 hours after they were first seen, because the
vault saves a day only once it is finished. R is a fixed formula of inputs that all predate the deal (sealed with it, so
scoring recomputes R from them and refuses a file whose R disagrees); outcomes start at the deal's own first sighting.
"""
import datetime, hashlib, hmac, json, os, statistics

H, DAY = 3600, 86400


def _day(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d")
def _t(day): return int(datetime.datetime.fromisoformat(day + "T00:00:00+00:00").timestamp())
def _nx(day, n): return (datetime.date.fromisoformat(day) + datetime.timedelta(days=n)).isoformat()


def seller_key():
    k = os.environ.get("INBOX_KEY") or ""
    if not k: raise SystemExit("resale deals: seller hashes are keyed with INBOX_KEY, which is not set")
    return hmac.new(k.encode(), b"clubfm-resale-seller-v1", hashlib.sha256).digest()


def q(vals, p):
    """thread 07's quantile: the value at round(p x (n - 1)) of the sorted values"""
    if not vals: return None
    vals = sorted(vals)
    return vals[min(len(vals) - 1, max(0, int(round(p * (len(vals) - 1)))))]


def one_vote(sales):
    """one vote per seller: each seller's median unit price"""
    by = {}
    for s in sales: by.setdefault(s["s"], []).append(s["u"])
    return sorted(statistics.median(v) for v in by.values())


# ---------------------------------------------------------------- listings from vault rows
def day_listings(day, recs, cats, key):
    """{world: {identity: {i, s, u, first, last, sold}}} for one vault day. recs: the day's stored records
    ({"r": row, ...}; a bare row is read as its own record). Buy posts, incomplete rows and rows of worlds the site does
    not keep are left out. cats: item (lower) -> category, for Stars per stack."""
    out = {}
    for rec in recs or []:
        if "bad" in rec: continue
        r = rec.get("r") if isinstance(rec.get("r"), dict) else rec
        w = r.get("w") or "Windia"
        if w not in ("Windia", "Zenith") or r.get("k") == "b": continue
        s, i, p, t = r.get("s"), r.get("i"), r.get("p"), r.get("t")
        if not (isinstance(s, str) and s.strip() and isinstance(i, str) and i and isinstance(p, (int, float)) and p > 0
                and isinstance(t, (int, float)) and not isinstance(t, bool)): continue
        qn = r.get("q") or 1
        sh = hmac.new(key, s.strip().lower().encode(), hashlib.sha256).hexdigest()[:16]
        x = r.get("x")
        # stats only: "_" keys are reading flags ("_ok" and the like), which one copy can carry on one pass and not the
        # next. Keyed by them, one sold copy became two listings and two sales (thread 02, Dec 22). The ledger drops them too.
        st = {a: b for a, b in sorted(x.items()) if not str(a).startswith("_")} if isinstance(x, dict) else None
        ident = json.dumps([sh, i, p, qn, st or None], sort_keys=True)
        u = float(p) if cats.get(i.lower()) == "Stars" else p / qn
        L = out.setdefault(w, {})
        e = L.get(ident)
        if e is None: e = L[ident] = {"i": i, "s": sh, "u": u, "first": t, "last": t, "sold": None}
        e["first"] = min(e["first"], t); e["last"] = max(e["last"], t)
        if r.get("so"): e["sold"] = t if e["sold"] is None else min(e["sold"], t)
    return out


def merge(per_day):
    """one world's listings over several days: [(day, {identity: entry})] -> {identity: entry with "days"}"""
    out = {}
    for day, L in sorted(per_day, key=lambda x: x[0]):
        for ident, e in L.items():
            o = out.get(ident)
            if o is None: o = out[ident] = dict(e, days={day})
            else:
                o["first"] = min(o["first"], e["first"]); o["last"] = max(o["last"], e["last"]); o["days"].add(day)
                if e["sold"] is not None: o["sold"] = e["sold"] if o["sold"] is None else min(o["sold"], e["sold"])
    return out


def sales_of(L):
    """{item lower: [{t, u, s}]} sorted by time: one sale per listing, at its first sold sighting"""
    out = {}
    for e in L.values():
        if e["sold"] is not None: out.setdefault(e["i"].lower(), []).append({"t": e["sold"], "u": e["u"], "s": e["s"]})
    for v in out.values(): v.sort(key=lambda s: (s["t"], s["u"], s["s"]))
    return out


# ---------------------------------------------------------------- deals and their resale prices
def eligible(row, cfg):
    return (row.get("kind") == "sale" and not row.get("equip") and row.get("basis") in cfg["basis"]
            and isinstance(row.get("typ"), (int, float)) and row["typ"] > 0)


def resale(method, d):
    """R from a deal's sealed inputs, or None (withheld)"""
    typ = d["typ"]
    if method == "prod-fast-5": return round(0.95 * typ, 2)
    if method == "flat-10": return round(0.90 * typ, 2)
    if method == "var-5-15-true":
        if d.get("true24") is None: return None
        return round((0.95 if typ < 100000 and d["true24"] >= 20 else 0.85) * typ, 2)
    if method in ("safe", "safe-withhold"):
        c = 0.99 * d["comp_min"] if d.get("comp_min") else None
        r = d.get("recent_q25")
        if c is None and r is None and method == "safe-withhold": return None
        return round(min([0.95 * typ] + [v for v in (c, r) if v]), 2)
    raise ValueError("unknown deal method " + method)


def find_deals(world, day, summary_rows, L, cfg, true24=None):
    """the deals of one UTC day. L = listings over day-1 and day (day-1 tells new from carried over, and gives the 24 h of
    sales before an early deal). summary_rows = the summary published before the day began. true24(item, t0) = true
    sales (sales ledger) of the item in the 24 hours before t0, or None when the ledger cannot say."""
    rows = {r["item"].lower(): r for r in summary_rows if isinstance(r, dict) and r.get("item") and eligible(r, cfg)}
    T0, T1 = _t(day), _t(day) + DAY
    S = sales_of(L)
    first = {}
    for ident, e in L.items():
        it = e["i"].lower()
        if it not in rows or not (T0 <= e["first"] < T1) or _nx(day, -1) in e["days"]: continue   # new that day only
        typ = float(rows[it]["typ"]); off = 1 - e["u"] / typ
        if not (cfg["off_min"] <= off <= cfg["off_max"]): continue
        k = (e["first"], e["u"], ident)
        if it not in first or k < first[it][0]: first[it] = (k, ident, e)
    out = []
    for it, (_, ident, e) in sorted(first.items()):
        t0, a, sl = e["first"], e["u"], e["s"]
        comp = [x["u"] for x in L.values() if x["i"].lower() == it and x["s"] != sl and x["first"] <= t0 + cfg["near_s"]
                and x["last"] >= t0 - cfg["near_s"] and x["u"] >= a]
        rs = one_vote([s for s in S.get(it, ()) if t0 - cfg["recent_h"] * H < s["t"] <= t0 and s["s"] != sl])
        r = rows[it]
        d = {"i": r["item"], "c": r.get("cat"), "typ": float(r["typ"]), "basis": r.get("basis"), "sn": r.get("salesN"),
             "a": round(a, 4), "off": round(1 - a / float(r["typ"]), 4), "t0": int(t0), "s": sl,
             "comp_min": min(comp) if comp else None, "ncomp": len(comp),
             "recent_q25": q(rs, 0.25) if len(rs) >= cfg["recent_sellers_min"] else None, "recent_n": len(rs),
             "true24": true24(r["item"], t0) if true24 else None}
        d["R"] = {m["id"]: resale(m["id"], d) for m in cfg["methods"]}
        out.append(d)
    return out


def score_deal(d, sales, cfg):
    """measures for one sealed deal. sales: that item's sales (any seller) covering the 72 h after it."""
    t0 = d["t0"]
    after = [s for s in sales if t0 < s["t"] <= t0 + cfg["after_h"] * H and s["s"] != d["s"]]
    votes = one_vote(after)
    mid = statistics.median(votes) if votes else None
    o = {"n_after": len(after), "sellers_after": len(votes), "mid": mid, "m": {}}
    for mid_, R in d["R"].items():
        shown = R is not None and R > d["a"]
        o["m"][mid_] = {"shown": int(shown),
                        "resold": int(shown and any(s["u"] >= R for s in after)),
                        "over_high": (int(R * 10 >= mid * 11) if shown and mid else None),      # R >= 1.10 x middle, exactly
                        "within25": (int(abs(R - mid) * 4 <= mid) if shown and mid else None),
                        "mid_le_buy": (int(mid <= d["a"]) if shown and mid else None)}
    return o


def summarize(results):
    """rates over a list of per-deal method results"""
    n = len(results)
    shown = [r for r in results if r["shown"]]
    wa = [r for r in shown if r["over_high"] is not None]
    rate = lambda a, b: round(a / b, 4) if b else None
    return {"deals": n, "shown": len(shown), "coverage": rate(len(shown), n),
            "resold": rate(sum(r["resold"] for r in shown), len(shown)),
            "over_high": rate(sum(r["over_high"] for r in wa), len(wa)),
            "within25": rate(sum(r.get("within25") or 0 for r in wa), len(wa)),
            "mid_le_buy": rate(sum(r["mid_le_buy"] for r in wa), len(wa)), "with_later_sales": len(wa),
            "no_later_sale": len(shown) - len(wa)}


def final_eval(per_deal, spec, seed=1):
    """thread 07's pass rule for one world. per_deal: [{method: per-deal result}] for the window's deals. Bootstrap:
    resample deals (item-days) with a fixed seed, recompute both over-high rates, 95% interval of the difference."""
    import random
    base, cand = spec["baseline_method"], spec["candidate_method"]
    def rates(xs):
        out = {}
        for m in (base, cand):
            wa = [x[m] for x in xs if m in x and x[m]["shown"] and x[m]["over_high"] is not None]
            out[m] = (sum(r["over_high"] for r in wa) / len(wa) if wa else None,
                      sum(r["within25"] for r in wa) / len(wa) if wa else None)
        return out
    r = rates(per_deal)
    cov = summarize([x[cand] for x in per_deal if cand in x])["coverage"]
    res = {"deals": len(per_deal), "over_high": {m: r[m][0] for m in r}, "within25": {m: r[m][1] for m in r}, "coverage": cov}
    if not per_deal or any(v[0] is None for v in r.values()):
        res["result"] = "not enough data"; return res
    rng = random.Random(seed); diffs = []
    for _ in range(spec["bootstrap_draws"]):
        b = rates([per_deal[rng.randrange(len(per_deal))] for _ in per_deal])
        if b[base][0] is not None and b[cand][0] is not None: diffs.append(b[cand][0] - b[base][0])
    diffs.sort()
    lo, hi = diffs[int(0.025 * len(diffs))], diffs[min(len(diffs) - 1, int(0.975 * len(diffs)))]
    d = r[cand][0] - r[base][0]; w = r[cand][1] - r[base][1]
    res.update(over_high_diff=round(d, 4), interval95=[round(lo, 4), round(hi, 4)], within25_diff=round(w, 4))
    ok = d <= -spec["min_drop"] and hi < 0 and w >= -spec["max_within25_loss"] and cov is not None and cov >= spec["min_coverage"]
    res["result"] = "pass" if ok else "fail"
    return res


def alerts(world, summ, cfg):
    """[(measure, text)] for one world's 7-day production and candidate rates; [] when the sample is too small (the
    caller reports "not enough data", never "fine")"""
    A = cfg["alert"][world]
    out = []
    for mid, s in summ.items():
        if s["deals"] < A["min_deals"]: continue
        for name, key, above in (("over-high", "over_high", True), ("profit shown, later middle at or below buy", "mid_le_buy", True),
                                 ("resold at R within 72 h", "resold", False), ("coverage", "coverage", False)):
            v, lim = s[key], A[key]
            if v is None: continue
            if (v > lim) if above else (v < lim):
                out.append((key, "%s %s %.1f%% (alert %s %.1f%%, %d deals)" % (mid, name, v * 100, ">" if above else "<", lim * 100, s["deals"])))
    return out
