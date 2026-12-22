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
import json, math, os, re, statistics, hashlib, unicodedata

SCHEMA = "equipprice/1.1"
RULES = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "rules.json")))
DAY = 86400
PRIMARY = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "CRIT", "CRITDMG", "ACC", "AVOID", "SPEED", "JUMP"]
SECONDARY = ["WDEF", "MDEF", "HP", "MP"]
STATS = PRIMARY + SECONDARY
META = {"SLOTS", "UP", "SUCCESS"}
SOLD_MIN, SOLD_SELLERS = RULES["sold_min"], RULES["sold_sellers"]
CURRENT_H = RULES["current_hours"]   # an ask seen in the last 24 hours counts as up now
WINDOW_D = RULES["window_days"]
MIN_T, SKEW = RULES["min_time"], RULES["future_skew_seconds"]
CONF = RULES["confidence"]
EQUIP_KIND = "Equip:"
STAT_ONLY = "stat only: other stats, slots left and condition may differ"


def load_itemdb(path):
    db = json.load(open(path))
    kinds = db["kinds"]
    out = {}
    for r in db["items"]:
        if len(r) > 7 and isinstance(r[5], int) and 0 <= r[5] < len(kinds) and kinds[r[5]].startswith(EQUIP_KIND):
            out[r[0]] = {"id": r[1], "kind": kinds[r[5]][len(EQUIP_KIND):], "base": dict(r[7] or {})}
    return out


EXCLUDE_FLAGS = ("above_computed_ceiling", "slots_impossible", "passed_impossible", "not_a_number", "stat_this_item_cannot_have")


class Registry:
    """thread 04's equipment registry (clubfm.equip_registry/1) and its classify(): the exact-variant identity
    (id|condition|slots_left=N|ATT=9,...) and the flagging ceilings. Optional: without it the engine's own rules apply."""
    def __init__(self, reg_path, code_path):
        import importlib.util
        spec = importlib.util.spec_from_file_location("equip_registry", code_path)
        self.mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(self.mod)
        with open(reg_path) as fh: self.reg = json.load(fh)
        # the registry file and its code must be the same classifier version (thread 04's contract); a mismatch stops
        cv, fv = getattr(self.mod, "CLASSIFIER_VERSION", None), self.reg.get("classifier_version")
        if fv and cv and fv != cv: raise ValueError(f"registry file is classifier {fv}, code is {cv}")
        self.version = cv or fv
        # a name two items share (e.g. Blue Moon) can't be told apart from a listing: those go to the engine's own rules
        self.ambiguous = set(self.reg.get("ambiguous_names") or {})
        self.by_name = {r["name"]: r for r in self.reg["items"].values() if r["name"] not in self.ambiguous}

    def classify(self, name, x, full):
        rec = self.by_name.get(name)
        if not rec: return None
        ok = {k: v for k, v in x.items() if k in STATS and _int(v, 0, RULES["max_stat"]) is not None}
        obs = {"stats": ok, "slots_left": _int(x.get("SLOTS"), 0, RULES["max_slots"]),
               "passed": _int(x.get("UP"), 0, RULES["max_slots"]), "tooltip_complete": bool(full)}
        return self.mod.classify(rec, self.reg["categories"].get(rec["category"], {}), obs)


# The SAME rule runs in assets/equip-evidence.js (normSeller); tests/vectors.json holds both to it. Python's
# str.split()/casefold() and JS's /\s+/ and toLowerCase() disagree on some characters, so neither is used: NFKC,
# lowercase, sharp s as "ss" and final sigma as sigma (casefold's two common Latin/Greek cases; game names are ASCII),
# then this explicit list of spaces (thread 02's check, Dec 19 2026).
SPACES = re.compile("[\t\n\v\f\r \x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+")


PLACEHOLDER_SELLERS = {"unknown", "n/a", "na", "none", "null", "nil", "undefined", "nan", "anonymous", "unk"}


def norm_seller(s):
    """the seller's identity for counting: text, NFKC, lowercased (sharp s as ss), spaces collapsed. Anything else (missing, blank, a
    number, a list, a placeholder such as "?" or "unknown") is unknown, and an unknown seller never counts as a seller of its own."""
    if not isinstance(s, str): return None
    s = SPACES.sub(" ", unicodedata.normalize("NFKC", s).lower().replace("\u00df", "ss").replace("\u03c2", "\u03c3")).strip(" ")
    # a placeholder is not a person: no letter or digit at all ("?", "-", "..."), or a word that means "no name"
    if not any(c.isalnum() for c in s) or s in PLACEHOLDER_SELLERS: return None
    return s


def seller_key(s):
    n = norm_seller(s)
    return hashlib.sha256(("eqp|" + n).encode()).hexdigest()[:12] if n else None


def _int(v, lo, hi):
    """a whole number in [lo, hi]; a float is accepted only when it is a whole number (JSON may write 5.0)"""
    if isinstance(v, bool) or not isinstance(v, (int, float)): return None
    if isinstance(v, float):
        if not math.isfinite(v) or not v.is_integer(): return None
        v = int(v)
    return v if lo <= v <= hi else None


def check_row(r, now):
    """why a row can't be used, or None. Mirrors the pump's own limits (tools/inbox.py clean_row) plus time checks:
    a row seen after the moment we price at is in the future and never counts (this also keeps replays honest)."""
    if not isinstance(r, dict): return "not a row"
    if not isinstance(r.get("i"), str) or not r["i"].strip(): return "no item"
    if _int(r.get("p"), 1, RULES["max_price"]) is None: return "bad price"
    if _int(r.get("q", 1) if r.get("q") is not None else 1, 1, RULES["max_quantity"]) is None: return "bad quantity"
    t = _int(r.get("t"), MIN_T, 2 ** 40)
    if t is None: return "bad or missing time"
    if t > now + SKEW: return "seen after the pricing time"
    if r.get("fs") is not None:
        fs = _int(r.get("fs"), MIN_T, 2 ** 40)
        if fs is None: return "bad first-seen time"
        if fs > t + SKEW: return "first seen after last seen"
    if r.get("x") is not None and not isinstance(r.get("x"), dict): return "stats not an object"
    return None


def normalize(r, item_info, registry=None):
    """one checked row -> one listing record, or None when it isn't an equip listing"""
    if not item_info or r.get("b"): return None
    q = _int(r.get("q"), 1, RULES["max_quantity"]) if r.get("q") is not None else 1
    p = _int(r.get("p"), 1, RULES["max_price"])
    x = r.get("x") or {}
    stats, bad = {}, []
    for k, v in x.items():
        if k not in STATS: continue
        n = _int(v, 0, RULES["max_stat"])
        if n is None: bad.append(k)          # a malformed value is unknown, never 0 and never dropped silently
        else: stats[k] = n
    slots = _int(x.get("SLOTS"), 0, RULES["max_slots"]) if "SLOTS" in x else None
    up = _int(x.get("UP"), 0, RULES["max_slots"]) if "UP" in x else None
    if "SLOTS" in x and slots is None: bad.append("SLOTS")
    if "UP" in x and up is None: bad.append("UP")
    read = bool(stats) or slots is not None
    t = _int(r.get("t"), MIN_T, 2 ** 40)
    # finding O: the watcher numbers identical copies in one shop (_o 0, 1, 2...); each is its own listing. A row
    # without a usable _o is copy 0, as the pump stores it (tools/inbox.py ident()).
    rec = {"item": r["i"], "u": p / q, "sold": r.get("so") is True, "t": t, "fs": _int(r.get("fs"), MIN_T, 2 ** 40) or t,
           "copy": _int(r.get("_o"), 0, 999) or 0, "seller": seller_key(r.get("s")), "read": read, "stats": stats if read else None,
           "slots": slots if read else None, "up": up if read else None, "bad": sorted(bad)}
    # complete read: the slots line and at least one stat line, nothing malformed. Only then is a missing line a 0.
    rec["full"] = bool(read and stats and slots is not None and not bad)
    if read:
        base = item_info["base"]
        # The game shows no line for a stat at 0. Only on a fully read tooltip (slots and at least one stat line read)
        # does a missing line mean 0, and only for a stat the item has no base value for. A partial read fills nothing.
        if rec["full"]:
            for k in PRIMARY:
                if k not in rec["stats"] and not base.get(k): rec["stats"][k] = 0
        rec["check"] = sorted(k for k, v in rec["stats"].items() if v > plausible_max(item_info, k)) + (["malformed read"] if bad else [])
        c = registry.classify(r["i"], {k: v for k, v in x.items() if k not in bad}, rec["full"]) if registry else None
        if c:
            rec["stats"] = {k: v for k, v in c["stats"].items() if v is not None and k not in bad}   # unread stats stay out, never 0
            rec["condition"], rec["variant"], rec["flags"] = c["condition"], c["variant_key"], c["flags"]
            rec["check"] = sorted({f.split(":")[0] for f in c["flags"] if f.startswith(EXCLUDE_FLAGS)}) + (["malformed read"] if bad else [])
    return rec


def plausible_max(info, k):
    """a sanity bound for flagging misreads, never a display cap: base + natural roll + 5 per scroll slot"""
    b = info["base"].get(k, 0) or 0
    slots = info["base"].get("SLOTS", 7) or 7
    return b + max(5, int(b * 0.1) + 5) + 5 * slots


def dedupe(recs):
    """the same listing seen in many posts is one listing; keep the latest sighting and whether it was ever seen sold.
    Identical copies in one shop are told apart by their copy number (finding O), so they are never folded together."""
    out = {}
    for r in recs:
        k = (r["item"], r["seller"], r["u"], json.dumps(r["stats"], sort_keys=True), r["fs"], r["slots"], r.get("copy", 0))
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
    sold_rows = [r for r in inw if r["sold"]]
    sold = sorted(r["u"] for r in sold_rows)
    sellers_sold = {r["seller"] for r in sold_rows if r["seller"]}     # an unknown seller is never a second seller
    cur = sorted(r["u"] for r in L if not r["sold"] and r["t"] >= now - CURRENT_H * 3600)
    asks = sorted(r["u"] for r in inw if not r["sold"])
    e = {"listings": len(L), "in_window": len(inw), "sales": len(sold), "asks": len(asks), "up_now": len(cur),
         "sellers": len({r["seller"] for r in L if r["seller"]}), "sale_sellers": len(sellers_sold),
         "unknown_seller_sales": sum(1 for r in sold_rows if not r["seller"]),
         "last_seen": max(r["t"] for r in L) if L else None,
         "first_seen": min(r["fs"] or r["t"] for r in L) if L else None}
    if len(sold) >= SOLD_MIN and len(sellers_sold) >= SOLD_SELLERS:
        # PROTECTION (Cycle 8, proposed; mirrored in assets/equip-evidence.js): one vote per known seller. Each seller's sales are first reduced
        # to that seller's own median, and the price is the median of those votes. A seller who reports many sales
        # (or sells to their own second character again and again) counts once; sales with no seller name are kept in
        # the counts but carry no vote. Nothing is rejected for being unusual.
        byS = {}
        for r in sold_rows:
            if r["seller"]: byS.setdefault(r["seller"], []).append(r["u"])
        votes = sorted(_med(v) for v in byS.values())
        e.update(basis="sold", estimate=_med(votes), sold_low=sold[0], sold_high=sold[-1], seller_votes=len(votes))
        # concentration: the biggest seller's share of the named sales, and repeat sales (same seller, same price, same day)
        named = sum(len(v) for v in byS.values())
        top = max(len(v) for v in byS.values()) / named if named else 1.0
        uniq = len({(r["seller"], r["u"], int(r["t"] // DAY)) for r in sold_rows if r["seller"]})
        e.update(top_seller_share=round(top, 3), distinct_sales=uniq)
        c = confidence(votes, len(sellers_sold), max(r["t"] for r in sold_rows), now, n_sales=uniq)
        c["sales_per_day"] = round(len(sold) / WINDOW_D, 2)
        if top >= PROT["top_share_limited"] and c["confidence"] in ("high", "moderate"): c["confidence"] = "limited"; c["concentrated"] = True
        elif top >= PROT["top_share_moderate"] and c["confidence"] == "high": c["confidence"] = "moderate"; c["concentrated"] = True
        e.update(c)
    elif sold:
        e.update(basis="few sales", estimate=None, sales_seen=sold)
    elif asks or cur:
        e.update(basis="asking only", estimate=None)
    else:
        last = sorted(L, key=lambda r: -r["t"])[:3]
        e.update(basis="history only", estimate=None, last_prices=[r["u"] for r in last])
    if e["basis"] != "sold": e.update(confidence="insufficient evidence")
    if sold_rows: e.update(last_sale=max(r["t"] for r in sold_rows))
    if cur: e.update(cheapest_now=cur[0])
    if asks: e.update(ask_middle=_med(asks))
    return e


PROT = {"top_share_limited": 0.5, "top_share_moderate": 0.34}


def confidence(sold, n_sellers, last_sale, now, n_sales=None):
    """words, never percentages. Thresholds are in rules.json; whether they mean anything is measured by the replay
    (tools/equipprice/replay.py): each level's next-day error is reported separately."""
    q = statistics.quantiles(sold, n=4) if len(sold) >= 4 else [sold[0], statistics.median(sold), sold[-1]]
    spread = (q[2] - q[0]) / statistics.median(sold) if statistics.median(sold) else None
    age_d = (now - last_sale) / DAY
    h, m = CONF["high"], CONF["moderate"]
    if age_d > CONF["outdated_after_days"]: lvl = "potentially outdated"
    elif ((n_sales if n_sales is not None else len(sold)) >= h["sales"] and n_sellers >= h["sellers"] and age_d <= h["last_sale_days"]
          and spread is not None and spread <= h["max_spread"]): lvl = "high"
    elif (n_sales if n_sales is not None else len(sold)) >= m["sales"] and n_sellers >= m["sellers"]: lvl = "moderate"
    else: lvl = "limited"
    return {"confidence": lvl, "spread": round(spread, 3) if spread is not None else None, "sales_per_day": round(len(sold) / WINDOW_D, 2)}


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
        out["stats"][k] = {"comparison": STAT_ONLY,
                           "values": [_mixed(dict(evidence(vals[v], now, window_d), value=v, neighbours=_neighbours(vals, v, now, window_d)), vals[v], now, window_d, info)
                                      for v in sorted(vals)]}
    # exact lines: the full set of stats that differ from the item's base (a 9 ATT, 2 Crit glove is one line)
    lines = {}
    if any("variant" in r for r in ok):
        for r in ok:
            if "variant" in r: lines.setdefault(r["variant"], []).append(r)
        out["lines"] = [dict(evidence(L, now, window_d), variant_key=key, key=key, label=_variant_label(key, info),
                             comparison="exact" if "?" not in key else "exact where read; some parts unknown")
                        for key, L in sorted(lines.items(), key=lambda kv: -len(kv[1]))]
        out["line_source"] = "equip_registry.classify"
    else:
        for r in ok:
            k = line_key(r, info)
            if k: lines.setdefault(k, []).append(r)
        out["lines"] = [dict(evidence(L, now, window_d), key=_engine_key(info, st, sl, cond), line=[{"stat": k, "value": v} for k, v in st], slots_left=sl, condition=cond,
                             label=(", ".join(f"{v} {k}" for k, v in st) or "base stats") + f" · {cond} · {sl} slots left",
                             comparison="exact" if cond != "condition unknown" else "exact where read; condition unknown")
                        for (st, sl, cond), L in sorted(lines.items(), key=lambda kv: (-len(kv[1]), str(kv[0])))]
        out["line_source"] = "engine"
    if any("condition" in r for r in ok):
        cond = {}
        for r in ok: cond.setdefault(r.get("condition", "unknown"), []).append(r)
        cond.update({"unread": unread, "check": [r for r in read if r["check"]]})
    else:
        cond = {"clean": [r for r in ok if r["up"] == 0], "enhanced": [r for r in ok if r["up"] and r["up"] > 0],
                "upgrades unknown": [r for r in ok if r["up"] is None], "unread": unread,
                "check": [r for r in read if r["check"]]}
    out["condition"] = {c: evidence(L, now, window_d) for c, L in cond.items() if L}
    by_slots = {}
    for r in ok:
        if r["slots"] is not None: by_slots.setdefault(r["slots"], []).append(r)
    out["slots_left"] = [dict(evidence(by_slots[s], now, window_d), slots=s) for s in sorted(by_slots)]
    return out


def _line_of(r):
    if "variant" in r: return r["variant"]
    return (json.dumps(r["stats"], sort_keys=True), r["slots"], r["up"] == 0 if r["up"] is not None else None)


def _engine_key(info, st, sl, cond):
    """the engine's own exact-line key, written like thread 04's variant_key so one reader handles both:
    '<id>|<condition>|slots_left=<n>|ATT=9,...'. Only stats that differ from the item's base are listed (a missing stat
    is the base value). A condition the engine could not tell is '?', which makes the line not exact (finding J)."""
    c = cond if cond in ("clean", "enhanced") else "?"
    return f"{info.get('id', '')}|{c}|slots_left={sl if sl is not None else '?'}|" + ",".join(f"{k}={v}" for k, v in st)


def _line_id(r, info):
    """the key of the exact line a listing belongs to (the same string as that line's "key"), or None when it has none"""
    k = line_key(r, info)
    if k is None or isinstance(k, str): return k
    return _engine_key(info, *k)


def _mixed(e, L, now, window_d, info=None):
    """a stat-value row whose sales come from more than one exact line (say 9 ATT with 0 and with 2 slots left) is a
    broader comparison: it says how many lines its sales mix, and its confidence is never above "limited"; the exact
    lines carry the exact prices. Finding J (Cycle 7): it also names those lines (sale_line_keys) and counts the sales
    that belong to no exact line (sales_without_line), so the public copy can keep the lines apart"""
    lo = now - window_d * DAY
    sold = [r for r in L if r["sold"] and r["t"] >= lo]
    n = len({_line_of(r) for r in sold})
    e["sale_lines"] = n; e["comparison"] = STAT_ONLY
    if info is not None:
        ids = [_line_id(r, info) for r in sold]
        e["sale_line_keys"] = sorted({k for k in ids if k is not None})
        e["sales_without_line"] = sum(1 for k in ids if k is None)
    if n > 1 and e.get("basis") == "sold" and e.get("confidence") in ("high", "moderate"): e["confidence"] = "limited"
    return e


def _variant_label(key, info):
    """'1082000|enhanced|slots_left=2|ATT=9,MATT=0,ACC=0,CRIT=1' -> '9 ATT, 1 CRIT · enhanced · 2 slots left'"""
    try:
        _, cond, sl, st = key.split("|", 3)
    except ValueError:
        return key
    parts = []
    for kv in filter(None, st.split(",")):
        k, v = kv.split("=")
        if v == "?": parts.append(f"{k} unknown")
        elif v != "0": parts.append(f"{v} {k}")
    sl = sl.split("=")[1]
    return ", ".join(parts or ["no bonus stats"]) + f" · {cond} · " + ("slots left unknown" if sl == "?" else f"{sl} slots left")


def _neighbours(vals, v, now, window_d):
    """context only: the nearest lower and higher values that have a sold estimate. Never used as this value's price."""
    ctx = {}
    for side, pick in (("below", [w for w in vals if w < v]), ("above", [w for w in vals if w > v])):
        for w in sorted(pick, reverse=(side == "below")):
            e = evidence(vals[w], now, window_d)
            if e["basis"] == "sold":
                ctx[side] = {"value": w, "estimate": e["estimate"]}; break
    return ctx


def line_key(r, info):
    """the exact line a normalized listing belongs to: thread 04's variant key when the registry classified it, else
    the same stats AND the same slots left AND the same condition (finding F: two gloves with 9 ATT but 0 and 5 slots
    left are not the same item). None for a listing that is not fully read."""
    if "variant" in r: return r["variant"]
    if not r["full"]: return None
    cond = "clean" if r["up"] == 0 else "enhanced" if r["up"] else "condition unknown"
    st = tuple((k, r["stats"][k]) for k in PRIMARY if k in r["stats"] and r["stats"][k] != (info["base"].get(k) or 0))
    return (st, r["slots"], cond)


def build(rows, itemdb, world, now, window_d=WINDOW_D, registry=None):
    rejected, recs = {}, []
    for r in rows:
        why = check_row(r, now)
        if why:
            if not isinstance(r, dict) or r.get("i") in itemdb or why == "no item": rejected[why] = rejected.get(why, 0) + 1
            continue
        n = normalize(r, itemdb.get(r["i"]), registry)
        if n:
            recs.append(n)
            if n["bad"]: rejected["malformed stat (kept as unknown)"] = rejected.get("malformed stat (kept as unknown)", 0) + 1
    recs = dedupe(recs)
    by = {}
    for r in recs: by.setdefault(r["item"], []).append(r)
    items = {name: price_item(L, itemdb[name], now, window_d) for name, L in sorted(by.items())}
    return {"schema": SCHEMA, "world": world, "built_at": now, "window_days": window_d,
            "rules": {k: RULES[k] for k in ("schema", "sold_min", "sold_sellers", "current_hours", "window_days")},
            "rejected": dict(sorted(rejected.items())),
            "registry": {"schema": registry.reg.get("schema"), "classifier_version": registry.version, "slim": bool(registry.reg.get("slim")),
                         "generated_at": registry.reg.get("generated_at")} if registry else None,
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
    ap.add_argument("--registry", help="thread 04's equip-registry.public.json"); ap.add_argument("--registry-code", help="its equip_registry.py")
    a = ap.parse_args()
    db = load_itemdb(a.itemdb)
    reg = Registry(a.registry, a.registry_code) if a.registry else None
    rows = list(rows_from_inbox(a.inbox))
    now = a.now or max((r["t"] for r in rows if isinstance(r, dict) and isinstance(r.get("t"), int) and not isinstance(r.get("t"), bool)), default=0) or int(time.time())
    doc = build(rows, db, a.world, now, a.window_days, reg)
    with (gzip.open(a.out, "wt") if a.out.endswith(".gz") else open(a.out, "w")) as f:
        json.dump(doc, f, separators=(",", ":"), sort_keys=True)
    print(f"{a.world}: {len(doc['items'])} equip items priced by exact stat")
