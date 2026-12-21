"""Writes tools/equipprice/tests/vectors.json. Rows are built here; every EXPECTED value is written by hand below,
never computed by either implementation."""
import json, sys
NOW = 1_800_000_000; H = 3600; D = 86400
ITEMS = {"Work Gloves": {"id": 1082000, "kind": "Glove", "base": {"WDEF": 6, "CRIT": 1, "SLOTS": 5}}}

def r(p, att=9, s="a", so=True, t=NOW - 2 * H, fs=None, q=1, x="def", **kw):
    o = {"i": "Work Gloves", "p": p, "q": q, "so": so, "t": t, "fs": fs if fs is not None else (t - H if isinstance(t, int) else None), "s": s,
         "x": {"WDEF": 6, "CRIT": 1, "SLOTS": 5, "UP": 0, "ATT": att} if x == "def" else x}
    o.update(kw); return o
NaN, INF = {"$": "NaN"}, {"$": "Infinity"}
three = lambda sellers, prices=(20e6, 21e6, 22e6), att=9: [r(int(p), att=att, s=s, t=NOW - (2 + i) * H) for i, (p, s) in enumerate(zip(prices, sellers))]
good = three("abc")
C = []
def case(name, rows, **expect): C.append({"name": name, "rows": rows, "expect": expect})
v9 = lambda **k: dict(stat="ATT", value=9, **k)

case("sold: three sales, three sellers", good, value=v9(basis="sold", estimate=21e6, sales=3, sale_sellers=3, confidence="limited"))
case("B: three sales from ONE seller is not a market", three("aaa"), value=v9(basis="few sales", estimate=None, sales=3, sale_sellers=1, confidence="insufficient evidence"))
for label, miss in (("missing", None), ("blank", ""), ("spaces", "   "), ("a number", 0), ("an object", {"x": 1}), ("a list", ["b"])):
    case(f"C: seller {label} is unknown, never a second seller", three(["a", "a", miss]),
         value=v9(basis="few sales", estimate=None, sales=3, sale_sellers=1, unknown_seller_sales=1))
case("C: one seller written three ways is one seller", three(["Seller A", "seller a ", "SELLER   A"]), value=v9(basis="few sales", sale_sellers=1))
case("B: a control character between words counts as a space on both sides", three(["Syn E", "Syn\x1fE", "syn  e"]), value=v9(basis="few sales", estimate=None, sale_sellers=1))
case("B: no-break and wide spaces count as spaces", three(["Seller\u00a0A", "Seller\u3000A", "seller a"]), value=v9(basis="few sales", estimate=None, sale_sellers=1))
case("B: full-width letters are the same seller (NFKC)", three(["\uff33\uff25\uff2c\uff2c\uff25\uff32", "seller", "Seller"]), value=v9(basis="few sales", estimate=None, sale_sellers=1))
for label, ph in (("question mark", "?"), ("unknown", "Unknown"), ("dash", "-"), ("n/a", "N/A"), ("dots", "...")):
    case(f"C: placeholder seller ({label}) is unknown, never a second seller", three(["Alpha", ph, ph]),
         value=v9(basis="few sales", estimate=None, sales=3, sale_sellers=1, unknown_seller_sales=2))
case("C: thread 01's case: Alpha, ? and unknown give no estimate", three(["Alpha", "?", "unknown"]),
     value=v9(basis="few sales", estimate=None, sales=3, sale_sellers=1, unknown_seller_sales=2))
case("C: a real short name with a digit still counts", three(["Alpha", "B2", "C"]), value=v9(basis="sold", estimate=21e6, sales=3, sale_sellers=3))
case("B: sharp s and SS are one seller on both sides", three(["Stra\u00dfe", "STRASSE", "stra\u00dfe"]),
     value=v9(basis="few sales", estimate=None, sales=3, sale_sellers=1))
case("D: partial read (no slots line) keeps missing ATT unknown",
     [r(5_000_000, x={"WDEF": 6}), r(6_000_000, att=6, s="b")], values=dict(stat="ATT", present=[6], absent=[0]))
case("D: complete read with no ATT line is 0 ATT",
     [r(3_000, x={"WDEF": 6, "CRIT": 1, "SLOTS": 5, "UP": 0}), r(6_000_000, att=6, s="b")], values=dict(stat="ATT", present=[0, 6]))
case("D: ATT as text is malformed: flagged, not 0, not priced",
     good + [r(1_000, att="9", s="d")], value=v9(basis="sold", estimate=21e6, sales=3), values=dict(stat="ATT", present=[9], absent=[0]),
     rejected={"malformed stat (kept as unknown)": 1})
bad = {
    "E: future-dated sale": (r(90_000_000, s="d", t=NOW + 5 * D), "seen after the pricing time"),
    "E: negative quantity": (r(30_000_000, s="d", q=-1), "bad quantity"),
    "E: zero quantity": (r(30_000_000, s="d", q=0), "bad quantity"),
    "E: fractional quantity": (r(30_000_000, s="d", q=0.5), "bad quantity"),
    "E: NaN price": (r(NaN, s="d"), "bad price"),
    "E: infinite price": (r(INF, s="d"), "bad price"),
    "E: negative price": (r(-30_000_000, s="d"), "bad price"),
    "E: price as text": (r("30,000,000", s="d"), "bad price"),
    "E: price above 100 billion": (r(100_000_000_001, s="d"), "bad price"),
    "E: missing time": (r(30_000_000, s="d", t=None, fs=None), "bad or missing time"),
    "E: time in 1970": (r(30_000_000, s="d", t=5, fs=1), "bad or missing time"),
    "E: time as text": (r(30_000_000, s="d", t="yesterday", fs=None), "bad or missing time"),
    "E: first seen after last seen": (r(30_000_000, s="d", t=NOW - 10 * H, fs=NOW - H), "first seen after last seen"),
    "E: stats as a list": (r(30_000_000, s="d", x=["ATT", 9]), "stats not an object"),
    "E: not a row": ("Work Gloves 9 ATT 30m", "not a row"),
    "E: no item": (dict(r(30_000_000, s="d"), i=""), "no item"),
}
for name, (row, why) in bad.items():
    case(name, good + [row], value=v9(basis="sold", estimate=21e6, sales=3, sale_sellers=3), rejected={why: 1})
for name, val in (("NaN", NaN), ("negative", -9), ("fractional", 9.5), ("true", True), ("huge", 100000)):
    case(f"E/D: ATT {name} flags the read; it is neither 0 nor priced", good + [r(30_000_000, att=val, s="d")],
         value=v9(basis="sold", estimate=21e6, sales=3), values=dict(stat="ATT", present=[9], absent=[0, -9]),
         rejected={"malformed stat (kept as unknown)": 1})
case("E/D: negative slots flags the read", good + [r(30_000_000, s="d", x={"WDEF": 6, "CRIT": 1, "SLOTS": -2, "UP": 0, "ATT": 9})],
     value=v9(sales=3, estimate=21e6), rejected={"malformed stat (kept as unknown)": 1})
case("E: the same sale seen in many posts counts once", good + [dict(good[0], t=good[0]["t"] + 600)], value=v9(sales=3, estimate=21e6))
case("E: whole-number float price and quantity are fine", [dict(x, p=float(x["p"]), q=1.0) for x in good], value=v9(basis="sold", estimate=21e6))
case("F: same ATT, different slots left and condition are different exact lines",
     [r(20_000_000, s="a"), r(25_000_000, s="b", x={"WDEF": 6, "CRIT": 1, "SLOTS": 0, "UP": 5, "ATT": 9})],
     lines=["9 ATT · clean · 5 slots left", "9 ATT · enhanced · 0 slots left"], values=dict(stat="ATT", present=[9]))
case("F: a stat-value row mixing two exact lines says so and is never above limited",
     [r(int(20e6 + i * 1e6), s=f"a{i}", x={"WDEF": 6, "CRIT": 1, "SLOTS": 0, "UP": 5, "ATT": 9}, t=NOW - (2 + i) * H) for i in range(3)]
     + [r(int(40e6 + i * 1e6), s=f"b{i}", x={"WDEF": 6, "CRIT": 1, "SLOTS": 2, "UP": 3, "ATT": 9}, t=NOW - (5 + i) * H) for i in range(3)],
     value=v9(basis="sold", sales=6, sale_lines=2, confidence="limited", estimate=31e6,
              comparison="stat only: other stats, slots left and condition may differ"),
     lines=["9 ATT · enhanced · 0 slots left", "9 ATT · enhanced · 2 slots left"])
case("confidence: high", [r(int(20e6 + i * 100_000), s="abcd"[i % 4], t=NOW - (2 + i) * H) for i in range(8)],
     value=v9(basis="sold", confidence="high", sales=8, sale_sellers=4, estimate=20_350_000))
case("confidence: moderate", [r(int(20e6 + i * 100_000), s="abc"[i % 3], t=NOW - (2 + i) * H) for i in range(5)],
     value=v9(basis="sold", confidence="moderate", sales=5, sale_sellers=3, estimate=20_200_000))
case("confidence: potentially outdated (last sale 9 days ago)", [dict(x, t=NOW - 9 * D - i * H, fs=NOW - 10 * D) for i, x in enumerate(good)],
     value=v9(basis="sold", confidence="potentially outdated"))
case("median of an even count is the middle two averaged", three("abcd", prices=(10e6, 20e6, 30e6, 90e6)),
     value=v9(basis="sold", estimate=25e6, sales=4))
case("big prices: 1 billion and 9.99 billion stay exact", three("abc", prices=(1_000_000_000, 5_000_000_000, 9_990_000_000)),
     value=v9(basis="sold", estimate=5_000_000_000, sold_low=1_000_000_000, sold_high=9_990_000_000))
# Cycle 8 manipulation protection (thread 07): one vote per known seller; concentration lowers confidence
case("M8-2: two sellers x four sales cannot set the price",
     [r(int(p), s=x, t=NOW - (3 + i) * H) for i, (p, x) in enumerate(((10e6, "a"), (10.1e6, "b"), (10.2e6, "c")))]
     + [r(30_000_000, s=x, t=NOW - (2 + k) * 600 - j * 60) for j, x in enumerate("xy") for k in range(4)],
     value=v9(basis="sold", estimate=10.2e6, sales=11, sale_sellers=5, confidence="moderate"))
case("M8-2: one seller with most of the sales is limited, not high",
     [r(10_000_000, s=x, t=NOW - (3 + i) * H) for i, x in enumerate("abcd")] + [r(10_000_000 + k, s="x", t=NOW - (2 + k) * 600) for k in range(6)],
     value=v9(basis="sold", estimate=10e6, sales=10, sale_sellers=5, confidence="limited"))
case("an ask is not a sale", [r(40_000_000, s=x, so=False, att=10) for x in "abc"],
     value=dict(stat="ATT", value=10, basis="asking only", estimate=None, sales=0, cheapest_now=40_000_000))
case("history only: seen 20 days ago", [r(40_000_000, s="a", so=False, att=11, t=NOW - 20 * D)],
     value=dict(stat="ATT", value=11, basis="history only", estimate=None, last_prices=[40_000_000]))
# Finding O (Cycle 8): the watcher numbers identical copies in one shop (_o). Each copy is its own listing; a copy seen
# again in a later post is the same listing. Expected values written by hand.
FS = NOW - 6 * H
case("O: three identical copies in one shop, first seen together, are three listings",
     [r(5_000_000, so=False, t=NOW - H, fs=FS, _o=i) for i in range(3)], value=v9(listings=3, up_now=3, asks=3, sales=0))
case("O: the same three copies seen again in a later post stay three listings",
     [r(5_000_000, so=False, t=NOW - k * H, fs=FS, _o=i) for k in (3, 1) for i in range(3)], value=v9(listings=3, up_now=3, asks=3))
case("O: two identical copies both seen sold are two sales",
     [r(5_000_000, t=NOW - H, fs=FS, _o=i) for i in range(2)], value=v9(listings=2, sales=2, sale_sellers=1, basis="few sales", estimate=None))
case("O: one copy seen three times with no copy number is one listing",
     [r(5_000_000, so=False, t=NOW - k * H, fs=FS) for k in (3, 2, 1)], value=v9(listings=1, up_now=1, asks=1))
case("O: copy numbers keep sold and unsold copies apart",
     [r(5_000_000, so=True, t=NOW - H, fs=FS, _o=0), r(5_000_000, so=False, t=NOW - H, fs=FS, _o=1)], value=v9(listings=2, sales=1, up_now=1))
json.dump({"schema": "equipprice.vectors/1", "now": NOW, "items": ITEMS, "cases": C}, open(sys.argv[1], "w"), indent=1)
print(len(C), "cases")
