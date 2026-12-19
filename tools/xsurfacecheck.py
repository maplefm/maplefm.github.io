"""Cross-surface price check for the built site (Cycle 6, owner section 9). Report-only: it changes nothing.

Compares the numbers people read on the static surfaces with the board summary they were built from:
  1. item pages  item/<slug>/index.html  "Sells for / Typical" (id t2) and the Zenith Typical, against summary typ
  2. site search data/sitesearch.json    the item preview price (i[6]) against summary typ (firm prices only)
  3. public summary vs the private one    same typical for every item; no member-only fields in the public copy

Every displayed number is read back on its own (12.3K means 12,250 to 12,349): a page passes when the summary's typical
falls inside what the shown text can mean. That is the magnitude rule from Finding A: "1M" for 100M is caught.

    python3 tools/xsurfacecheck.py SUMMARY-PUBLIC.json SITE_DIR [--zenith Z.json] [--vault SUMMARY.json] [--out report.json]

Run it in the item-pages job right after tools/itempages.py, on the same /tmp/summary.json, so no time gap separates
the page from its source. Exit 0 = all agree, 1 = disagreements (listed), 2 = could not run (never a pass).
"""
import json, os, re, sys, glob, html as H, urllib.parse

FORBID = [k for k in os.environ.get("XS_FORBID", "").split(",") if k]   # top-level fields the public summary must not carry


def readback(t):
    """What a shown price can mean, as (lo, hi): '140' -> (139.5, 140.5); '12.3K' -> (12250, 12350); '1M' -> (0.5M, 1.5M)."""
    t = H.unescape(t).strip().replace(",", "")
    m = re.fullmatch(r"(\d+(?:\.(\d+))?)\s*([KMB]?)", t)
    if not m: return None
    v, dec, suf = float(m.group(1)), m.group(2) or "", m.group(3)
    mul = {"": 1, "K": 1e3, "M": 1e6, "B": 1e9}[suf]
    half = 0.5 * 10 ** (-len(dec)) * mul
    return (v * mul - half, v * mul + half)


def inside(t, x):
    r = readback(t)
    return r is not None and r[0] - 1e-6 <= x <= r[1] + 1e-6


def rows_of(path):
    d = json.load(open(path, encoding="utf-8"))
    return d, {r["item"]: r for r in d.get("rows", []) if isinstance(r, dict) and r.get("item")}


def firm(r):  # tools/sitesearch.py's rule, restated: a sale price the board is sure of
    return bool(r) and r.get("kind") == "sale" and bool(r.get("typ")) and not r.get("check") and r.get("conf") != "lead"


def main(a):
    if len(a) < 2: print(__doc__); return 2
    opt = {k: a[a.index(k) + 1] for k in ("--zenith", "--vault", "--out") if k in a}
    summ, site = a[0], a[1]
    try:
        S, W = rows_of(summ)
        Z = rows_of(opt["--zenith"])[1] if "--zenith" in opt else None
    except Exception as e:
        print("CANNOT RUN: summary unreadable: %s" % e); return 2
    bad, seen = {"page": [], "zenith": [], "search": [], "vault": [], "privacy": []}, {"pages": 0, "page_prices": 0, "zenith_prices": 0, "search_prices": 0}
    # 1. item pages
    pages = glob.glob(os.path.join(site, "item", "*", "index.html"))
    if not pages: print("CANNOT RUN: no item pages under %s" % site); return 2
    for f in pages:
        h = open(f, encoding="utf-8").read()
        m = re.search(r'"@type": "WebPage", "name": "(.*?) price"', h)
        if not m: continue
        name = json.loads('"' + m.group(1) + '"'); seen["pages"] += 1
        card = re.search(r'href="/#item=([^"]+)"', h)          # the live card it links to names the board's item ("... Scroll: Greater")
        key = urllib.parse.unquote(card.group(1)) if card else name
        r = W.get(key)
        t2 = re.search(r'<b id="t2" class="mz">([^<]*)</b>', h)
        if t2 and readback(t2.group(1)) is None:              # a worded state ("not sure yet"): fine unless the board is sure
            seen["page_withheld"] = seen.get("page_withheld", 0) + 1
            if firm(r) and r.get("conf") == "verified": seen["page_withheld_while_verified"] = seen.get("page_withheld_while_verified", 0) + 1
        elif t2:
            seen["page_prices"] += 1
            if not r or not r.get("typ"): bad["page"].append([name, t2.group(1), "summary has no typical"])
            elif not inside(t2.group(1), r["typ"]): bad["page"].append([name, t2.group(1), r["typ"]])
        if Z is not None:
            zt = re.search(r'in Zenith\. Typical <b class="mz">([^<]*)</b>', h)
            if zt:
                seen["zenith_prices"] += 1; zr = Z.get(key)
                if not zr or not zr.get("typ"): bad["zenith"].append([name, zt.group(1), "Zenith summary has no typical"])
                elif not inside(zt.group(1), zr["typ"]): bad["zenith"].append([name, zt.group(1), zr["typ"]])
    # 2. site search previews
    sp = os.path.join(site, "data", "sitesearch.json")
    if os.path.exists(sp):
        for it in json.load(open(sp, encoding="utf-8")).get("i", []):
            name, price = it[0], it[6] if len(it) > 6 else 0
            r = W.get(name)
            if price:
                seen["search_prices"] += 1
                if not firm(r): bad["search"].append([name, price, "no firm summary price"])
                elif abs(price - int(r["typ"])) > 0: bad["search"].append([name, price, int(r["typ"])])
    # 3. public summary vs vault, and member-only fields
    seen["public_top_level_fields"] = sorted(S.keys())
    for k in FORBID:
        if S.get(k): bad["privacy"].append(["public summary carries '%s'" % k])
    if "--vault" in opt:
        V = rows_of(opt["--vault"])[1]
        for n, r in V.items():
            p = W.get(n)
            if r.get("typ") and (not p or p.get("typ") != r.get("typ")): bad["vault"].append([n, r.get("typ"), p and p.get("typ")])
    n = sum(len(v) for v in bad.values())
    rep = {"summary_at": S.get("at"), "checked": seen, "disagreements": {k: len(v) for k, v in bad.items()}, "examples": {k: v[:20] for k, v in bad.items() if v}}
    if "--out" in opt: json.dump(rep, open(opt["--out"], "w"), indent=1)
    print(json.dumps({k: rep[k] for k in ("summary_at", "checked", "disagreements")}))
    for k, v in bad.items():
        for x in v[:8]: print("DISAGREE %-8s %s" % (k, x))
    return 1 if n else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
