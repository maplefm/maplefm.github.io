"""Equipment price integrity (tools/equipintegrity.py, through tools/priceintegrity.py; Cycle 5, Dec 19 2026).

Every equipment check fires on a planted problem for the right reason and stays quiet on a clean board. Made-up items,
shops and senders, except the Work Gloves price record from the public Cycle 4 board (prices and counts only), used
to replay the independent reviewer's experiment. Every attack value from 1 to 15 is tested, and 16, 20, 25 and 40 to
show there is no built-in maximum.
Run: python3 tests/equip-integrity.py"""
import copy, json, os, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import priceintegrity as PI
import equipintegrity as EI

fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400]))
    if not c: fails += 1

NOW = 1_800_000_000_000
T = NOW / 1000
VALUES = list(range(1, 16)) + [16, 20, 25, 40]
ITEMDB = {"items": [["Test Gauntlets", 1, 10, 0, 0, 7, 1000, {"WDEF": 3, "CRIT": 1, "SLOTS": 5}],
                    ["Practice Blade", 2, 30, 0, 0, 1, 5000, {"ATT": 40, "SLOTS": 7}],
                    ["Plain Cap", 3, 10, 0, 0, 7, 500, {"WDEF": 5, "SLOTS": 7}]]}
def price(v): return 1000 * 2 ** v                          # each extra attack doubles the price: separate markets
def G(name, mid, sold=2, asks=1, basis="sold"): return [name, basis, int(mid * 0.9), int(mid * 1.1), int(mid), sold, asks, 0]
CLEAN = [G("Clean", 2000, 30, 10), G("Clean, +1 Crit Rate", 900000, 5, 2), G("Slots used, no gain", 900, 2, 0)]
def exact_ladder(values=VALUES): return [["ATT", CLEAN + [G("+%d ATT" % v, price(v)) for v in values]]]
def squeezed_ladder():                                      # what board.js squeeze(list, 3) does: three grades, the rest "or more"
    return [["ATT", CLEAN + [G("+1 ATT", price(1)), G("+2 ATT", price(2)), G("+3 ATT", price(3)), G("+4 ATT or more", price(4), sold=2 * (len(VALUES) - 3))]]]
def gaunt(lad, **k):
    r = {"item": "Test Gauntlets", "typ": 2000, "lo": 1800, "hi": 2200, "kind": "sale", "conf": "verified", "cat": "Equips", "equip": True,
         "salesN": 60, "n": 90, "lad": lad, "daily": []}
    r.update(k); return r
def blade(lad): return {"item": "Practice Blade", "typ": 50000, "lo": 45000, "hi": 55000, "kind": "sale", "conf": "verified", "cat": "Weapons",
                        "equip": True, "salesN": 20, "n": 30, "lad": lad, "daily": []}
BLADE_LAD = [["ATT", [G("Clean 39 ATT or less", 40000), G("Clean 40 ATT", 50000, 10), G("Clean 41 ATT or more", 60000),
                      G("Scrolled 45 ATT", 200000), G("Scrolled 46 ATT or more", 400000)]]]
def board(rows, at=NOW - 60000): return {"world": "Testland", "at": at, "rows": rows}
def L(i, p, x, so=True, s="Shop", t=T - 3600, fs=None): return {"s": s, "i": i, "p": p, "q": 1, "t": t, "fs": fs or t, "so": so, "x": x}
def gaunt_rows(values=VALUES):
    out = [L("Test Gauntlets", 2000, {"WDEF": 3, "CRIT": 1, "SLOTS": 5, "UP": 0}, s="Clean%d" % k) for k in range(30)]
    for v in values:
        for k in range(2): out.append(L("Test Gauntlets", price(v), {"ATT": v, "WDEF": 3, "CRIT": 1, "SLOTS": 0, "UP": 5}, s="Att%d-%d" % (v, k)))
    return out
BLADE_ROWS = [L("Practice Blade", 50000, {"ATT": 40, "SLOTS": 7, "UP": 0}, s="B%d" % k) for k in range(10)] + \
             [L("Practice Blade", 200000, {"ATT": 45, "SLOTS": 3, "UP": 3}, s="BS%d" % k) for k in range(2)]
def inbox(rows, who="sender-one"): return [{"who": who, "src": "watcher-shop", "rows": rows}]
def run(summary, prev=None, public=None, ib=None, itemdb=ITEMDB):
    return PI.check(summary, prev=prev, public=public, inbox=ib, now=NOW, itemdb=itemdb)
def st(R, n): return R.checks.get(n, {}).get("status")
def held(R, c): return [q for q in R.quarantine if q["check"] == c]
EQ = [k for k in ("equip_spot_rule_hides", "equip_variant_vanished", "equip_public_ladder", "equip_sale_not_findable", "equip_variants_collapsed",
                  "equip_grade_hides_values", "equip_digit_misread", "equip_unknown_as_clean", "equip_stat_sanity", "equip_unread_by_source", "equip_listing_conflict", "equip_stat_plausible")]

# 0. grade names: every value parses, one and two digits, "or more" and "or less", weapons' totals
ok("grade names: +1 to +40 ATT each parse to their own value", all(EI.parse_grade("+%d ATT" % v) == ("gain", "ATT", v, v) for v in VALUES))
ok("grade names: '+4 ATT or more' covers 4 and up, without an upper limit", EI.parse_grade("+4 ATT or more") == ("gain", "ATT", 4, EI.INF))
ok("grade names: 'Clean 39 ATT or less' and 'Scrolled 46 ATT or more' are weapon totals",
   EI.parse_grade("Clean 39 ATT or less") == ("clean", "ATT", -EI.INF, 39) and EI.parse_grade("Scrolled 46 ATT or more") == ("scrolled", "ATT", 46, EI.INF))
ok("grade names: Crit Rate, Weapon Defense and Accuracy map to scan keys",
   [EI.parse_grade(n)[1] for n in ("+3 Crit Rate", "+2 Weapon Defense", "+7 Accuracy or more")] == ["CRIT", "WDEF", "ACC"])

# 1. an exact ladder (every value its own grade) with every value from 1 to 40 sold: nothing to report
full = board([gaunt(exact_ladder()), blade(BLADE_LAD)])
R = run(full, prev=copy.deepcopy(full), public=copy.deepcopy(full), ib=inbox(gaunt_rows() + BLADE_ROWS))
ok("exact ladder, values 1-15, 16, 20, 25, 40: every equipment check ok except the placeholder rule",
   all(st(R, k) == "ok" for k in EQ if k != "equip_spot_rule_hides"), {k: R.checks[k] for k in EQ if st(R, k) != "ok"})
# the made-up prices double per attack point, so from 12 ATT up the board's 1,000x placeholder rule would hide these real
# scrolled copies: the check must name exactly those
spotv = sorted({q["evidence"]["stats"]["ATT"] for q in held(R, "equip_spot_rule_hides")})
m2 = sorted({q["evidence"]["lower_middle"] for q in held(R, "equip_spot_rule_hides")})
ok("exact ladder: the placeholder rule would hide the doubling made-up prices from 12 ATT up (over 1,000x the lower-middle), and the check names exactly those",
   len(m2) == 1 and spotv == [v for v in VALUES if price(v) > m2[0] * 1000] and spotv[0] == 12, (spotv, m2))
ok("exact ladder: the high values (16, 20, 25, 40) are not treated as impossible", st(R, "equip_stat_sanity") == "ok" and not held(R, "equip_sale_not_findable"))

# 2. today's design, squeezed to three grades and "or more": every value from 4 up is collapsed, and the high ones are hidden
sq = board([gaunt(squeezed_ladder()), blade(BLADE_LAD)])
R = run(sq, ib=inbox(gaunt_rows() + BLADE_ROWS))
coll = getattr(R, "collapsed", {}).get("Test Gauntlets", [])
ok("squeezed ladder: values 4-40 reported as collapsed into '+4 ATT or more'", st(R, "equip_variants_collapsed") == "warn" and
   any(c.startswith("ATT +4 ATT or more: 4,5,6,7,8,9,10,11,12,13,14,15,16,20,25,40") for c in coll), coll)
hid = held(R, "equip_grade_hides_values")
hv = sorted(int(v[2]) for q in hid for v in q["evidence"]["values"])
ok("squeezed ladder: copies of 6 ATT and up (4x+ above the grade's middle) are reported as hidden, 4 and 5 are not",
   st(R, "equip_grade_hides_values") == "suspect" and hv == [v for v in VALUES if v >= 6], hv)
ok("squeezed ladder: every sale is still covered by some grade (nothing lost, only merged)", st(R, "equip_sale_not_findable") == "ok", R.checks.get("equip_sale_not_findable"))

# 3. a value missing from the ladder: a 12 ATT copy sold and no grade covers 12
lad12 = exact_ladder([v for v in VALUES if v != 12])
R = run(board([gaunt(lad12), blade(BLADE_LAD)]), ib=inbox(gaunt_rows() + BLADE_ROWS))
miss = held(R, "equip_sale_not_findable")
ok("missing 12 ATT grade: the sold 12 ATT copies are reported, and only they", st(R, "equip_sale_not_findable") == "suspect" and
   miss and all(q["evidence"]["values"] == {"ATT": 12} for q in miss) and len(miss) == 2, miss)
for v in (9, 10, 11, 15, 40):
    lv = exact_ladder([u for u in VALUES if u != v])
    R = run(board([gaunt(lv)]), ib=inbox(gaunt_rows()))
    ok("missing %d ATT grade: reported" % v, [q["evidence"]["values"] for q in held(R, "equip_sale_not_findable")] == [{"ATT": v}] * 2)
old = [L("Test Gauntlets", price(12), {"ATT": 12, "WDEF": 3, "CRIT": 1, "SLOTS": 0, "UP": 5}, t=T - 9 * 86400)]
R = run(board([gaunt(lad12)]), ib=inbox(gaunt_rows([v for v in VALUES if v != 12]) + old))
ok("a 12 ATT sale older than the board's 7-day window is not expected in the ladder", st(R, "equip_sale_not_findable") == "ok", held(R, "equip_sale_not_findable"))
amb = [L("Test Gauntlets", 50000, {"ATT": 3, "CRIT": 2, "WDEF": 3, "SLOTS": 0, "UP": 5})]
R = run(board([gaunt(exact_ladder([1, 2]))]), ib=inbox(gaunt_rows([1, 2]) + amb))
ok("a copy that also gained a stat the item has a base for (CRIT 1 -> 2) is not judged", st(R, "equip_sale_not_findable") == "ok", held(R, "equip_sale_not_findable"))

# 4. the independent reviewer's experiment, on the real Work Gloves record: the top ATT grade removed, the typical kept
fx = json.load(open(os.path.join(ROOT, "tests", "fixtures", "work-gloves-c4-public.json")))
wg = fx["row"]; cut = copy.deepcopy(wg)
dict((l, t) for l, t in cut["lad"])["ATT"].pop()
ok("fixture: the record's top ATT grade is '+4 ATT or more' and the cut copy keeps the typical",
   wg["lad"][0][1][-1][0] == "+4 ATT or more" and cut["typ"] == wg["typ"])
at = fx["at"]
R = run(board([wg], at=at), public=board([cut], at=at))
ok("reviewer case, public copy: the missing grade is suspect (the old checker said ok)", st(R, "equip_public_ladder") == "suspect" and
   any(q["item"] == "Work Gloves" and q["evidence"]["grade"] == "+4 ATT or more" for q in held(R, "equip_public_ladder")), R.checks.get("equip_public_ladder"))
R = run(board([cut], at=at), prev=board([wg], at=at - 300000))
ok("reviewer case, next update: the vanished grade is suspect", st(R, "equip_variant_vanished") == "suspect" and
   [q["evidence"]["grade"] for q in held(R, "equip_variant_vanished")] == ["+4 ATT or more"], R.checks.get("equip_variant_vanished"))
R = run(board([wg], at=at), public=board([copy.deepcopy(wg)], at=at), prev=board([copy.deepcopy(wg)], at=at - 300000))
ok("reviewer case, control: the untouched record raises neither", st(R, "equip_public_ladder") == "ok" and st(R, "equip_variant_vanished") == "ok")
pubheld = copy.deepcopy(wg); pubheld["lad"][0][1][-1][6] -= 3                  # held asks leave the public copy: counts only
R = run(board([wg], at=at), public=board([pubheld], at=at))
ok("held deals: a public grade with fewer asks is not a missing grade", st(R, "equip_public_ladder") == "ok", R.checks.get("equip_public_ladder"))
R = run(board([wg], at=at), public=board([cut], at=at + 1))
ok("two different builds: a missing grade is only worth a look (warn)", st(R, "equip_public_ladder") == "warn")

# 5. regrouping is not a loss: "+4 ATT or more" splitting into "+4 ATT" and "+5 ATT or more" covers the same values
before = [["ATT", CLEAN + [G("+2 ATT", price(2)), G("+3 ATT", price(3)), G("+4 ATT or more", price(4), 9)]]]
after = [["ATT", CLEAN + [G("+3 ATT", price(3)), G("+4 ATT", price(4)), G("+5 ATT or more", price(5), 7)]]]
R = run(board([gaunt(after)]), prev=board([gaunt(before)]))
ok("regrouping: +2 ATT going is reported, the split of '+4 or more' is not", [q["evidence"]["grade"] for q in held(R, "equip_variant_vanished")] == ["+2 ATT"],
   held(R, "equip_variant_vanished"))
R = run(board([gaunt(None)]), prev=board([gaunt(before)]))
ok("a whole ladder disappearing from a busy item is reported", any(q["why"].startswith("the item's whole price ladder") for q in held(R, "equip_variant_vanished")))

# 6. a dropped digit: one listing read as 11 and as 1, or 12 and 2, or 10 and 1
for a, b in ((11, 1), (12, 2), (10, 1), (15, 1)):
    two = [L("Test Gauntlets", 777777, {"ATT": a, "SLOTS": 0, "UP": 5}, s="Twice", fs=T - 7200), L("Test Gauntlets", 777777, {"ATT": b, "SLOTS": 0, "UP": 5}, s="Twice", fs=T - 7200)]
    R = run(board([gaunt(exact_ladder())]), ib=inbox(gaunt_rows()) + inbox(two, who="sender-two"))
    ok("dropped digit %d read as %d: suspect" % (a, b), st(R, "equip_digit_misread") == "suspect" and held(R, "equip_digit_misread")[0]["evidence"]["values"] == sorted([a, b]))
same = [L("Test Gauntlets", 777777, {"ATT": 11, "SLOTS": 0, "UP": 5}, s="Twice", fs=T - 7200)] * 2 + [L("Test Gauntlets", 777777, {"ATT": 7, "SLOTS": 0, "UP": 5}, s="Other", fs=T - 7200)]
R = run(board([gaunt(exact_ladder())]), ib=inbox(gaunt_rows() + same))
ok("two reads that agree, or different listings, are not a misread", st(R, "equip_digit_misread") == "ok")

# 7. unread stats must never become clean
blind = [dict(L("Plain Cap", 500, None, s="U%d" % k)) for k in range(6)]
cap = {"item": "Plain Cap", "typ": 500, "lo": 450, "hi": 550, "kind": "sale", "cat": "Equips", "equip": True, "salesN": 6, "n": 6, "daily": [],
       "lad": [["WDEF", [G("Clean", 500, 6, 0)]]]}
R = run(board([cap]), ib=inbox(blind))
ok("a Clean grade priced from sales whose stats were never read: suspect", st(R, "equip_unknown_as_clean") == "suspect")
R = run(board([cap]), ib=inbox(blind + [L("Plain Cap", 500, {"WDEF": 5, "SLOTS": 7, "UP": 0})]))
ok("one known clean sale behind it: ok", st(R, "equip_unknown_as_clean") == "ok")
R = run(board([cap]), ib=inbox(blind + [L("Plain Cap", 500, {"WDEF": 5, "UP": 0})]))
ok("a read missing its slots line is not known clean", st(R, "equip_unknown_as_clean") == "suspect")
R = run(board([cap]), ib=inbox(blind + [L("Plain Cap", 500, {"SPEED": 1})]))
ok("a stray stat with no slots line is not known clean", st(R, "equip_unknown_as_clean") == "suspect")
R = run(board([cap]), ib=inbox(blind + [L("Plain Cap", 500, {"WDEF": 5, "SLOTS": 5, "UP": 0})]))
ok("slots read but two short with no UP (failed scrolls) is not known clean", st(R, "equip_unknown_as_clean") == "suspect")

# 7b. one listing, two sources, different stats: a note for a person (Dec 20 2026, the two Aqua Braces)
mine = [L("Test Gauntlets", 3469696, {"ATT": 12, "SLOTS": 0, "UP": 4}, s="Kits", so=False), L("Test Gauntlets", 10469696, {"ATT": 14, "SLOTS": 0, "UP": 5}, s="Kits", so=False)]
theirs = [L("Test Gauntlets", 3469696, {"ATT": 14, "SLOTS": 0, "UP": 5}, s="Kits", so=False), L("Test Gauntlets", 10469696, {"ATT": 12, "SLOTS": 0, "UP": 4}, s="Kits", so=False)]
R = run(board([gaunt(exact_ladder())]), ib=inbox(gaunt_rows() + mine) + inbox(theirs, who="sender-two"))
ok("one listing read with different stats by two sources: warn", st(R, "equip_listing_conflict") == "warn" and R.checks["equip_listing_conflict"]["count"] == 2)
ok("the note names the item and never a shop or sender", all(q["item"] == "Test Gauntlets" and "Kits" not in json.dumps(q) and "sender" not in json.dumps(q) for q in held(R, "equip_listing_conflict")), held(R, "equip_listing_conflict"))
R = run(board([gaunt(exact_ladder())]), ib=inbox(gaunt_rows() + mine) + inbox(mine + [L("Test Gauntlets", 3469696, {"ATT": 12, "SLOTS": 0}, s="Kits", so=False)], who="sender-two"))
ok("two sources that agree (one missing a line) are no conflict", st(R, "equip_listing_conflict") == "ok")

# 8. sanity: impossible combinations are only noted, and a high attack never is
R = run(board([gaunt(exact_ladder())]), ib=inbox(gaunt_rows() + [L("Test Gauntlets", 5, {"ATT": -3, "SLOTS": 0, "UP": 5}), L("Test Gauntlets", 5, {"ATT": 2, "SLOTS": 5, "UP": 4})]))
ok("a negative stat or 9 slots on a 5-slot item: warn, never suspect", st(R, "equip_stat_sanity") == "warn" and R.checks["equip_stat_sanity"]["count"] == 2)
R = run(board([gaunt(exact_ladder())]), ib=inbox(gaunt_rows() + [L("Test Gauntlets", price(40), {"ATT": 60, "SLOTS": 0, "UP": 5})]))
ok("60 ATT on a 5-slot glove is not a sanity warning (no cap on stats)", st(R, "equip_stat_sanity") == "ok")

# 9. a source that mostly fails to read equipment; the report never names it
noisy = [L("Test Gauntlets", 2000, None, s="N%d" % k, t=T - 600) for k in range(25)] + [L("Test Gauntlets", 2000, {"WDEF": 3, "CRIT": 1, "SLOTS": 5, "UP": 0}, s="M%d" % k, t=T - 600) for k in range(5)]
R = run(board([gaunt(exact_ladder())]), ib=inbox(gaunt_rows()) + inbox(noisy, who="Secret Sender Name"))
out = json.dumps({"checks": R.checks, "quarantine": R.quarantine})
ok("a source with 25 of 30 equipment rows unread: warn", st(R, "equip_unread_by_source") == "warn" and "25 of 30" in out)
half = [L("Test Gauntlets", 2000, {"SPEED": 1}, s="H%d" % k, t=T - 600) for k in range(25)] + [L("Test Gauntlets", 2000, {"WDEF": 3, "CRIT": 1, "SLOTS": 5, "UP": 0}, s="M%d" % k, t=T - 600) for k in range(5)]
R2 = run(board([gaunt(exact_ladder())]), ib=inbox(gaunt_rows()) + inbox(half, who="Other Sender"))
ok("rows with a stray stat and no slots line count as unread too", st(R2, "equip_unread_by_source") == "warn", R2.checks.get("equip_unread_by_source"))
ok("the report names no source and no shop", "Secret Sender Name" not in out and "sender-one" not in out and not any(s in out for s in ('"Clean0"', '"Att12-0"', "Twice")))

# 10. weapons: totals, and a copy with failed scrolls (slots used, none passed) is a scrolled copy
fail = [L("Practice Blade", 400000, {"ATT": 47, "SLOTS": 5, "UP": 0})]
TOPLESS = [["ATT", [G("Clean 39 ATT or less", 40000), G("Clean 40 ATT", 50000, 10), G("Clean 41 ATT", 60000), G("Scrolled 45 ATT", 200000), G("Scrolled 46 ATT or more", 400000)]]]
R = run(board([blade(TOPLESS)]), ib=inbox(BLADE_ROWS + fail))
ok("weapon: 47 ATT with 2 slots used and none passed falls in 'Scrolled 46 ATT or more'", st(R, "equip_sale_not_findable") == "ok", held(R, "equip_sale_not_findable"))
R = run(board([blade([["ATT", BLADE_LAD[0][1][:3]]])]), ib=inbox(BLADE_ROWS + fail))
ok("weapon: without scrolled grades, a scrolled sale is reported", st(R, "equip_sale_not_findable") == "suspect")

# 10b. the placeholder rule must not hide a copy whose stats were read (Zenith's 11 ATT Work Gloves at 80M, thread 03)
cheap = [L("Test Gauntlets", 20000, {"WDEF": 3, "CRIT": 1, "SLOTS": 5, "UP": 0}, so=False, s="C%d" % k) for k in range(20)]
rare = [L("Test Gauntlets", 80_000_000, {"ATT": 11, "WDEF": 3, "CRIT": 1, "SLOTS": 0, "UP": 5}, so=False, s="Rare")]
R = run(board([gaunt(exact_ladder())]), ib=inbox(cheap + [L("Test Gauntlets", 80_000_000, {"WDEF": 3, "CRIT": 1, "SLOTS": 5, "UP": 0}, so=False, s="Joke")]))
ok("a clean copy at 4,000x is a placeholder, not reported", st(R, "equip_spot_rule_hides") == "ok")
R = run(board([gaunt(exact_ladder())]), ib=inbox(cheap + [L("Test Gauntlets", 77_777_777, {"ATT": 9, "WDEF": 3, "CRIT": 1, "SLOTS": 0, "UP": 5}, so=False, s="Joke")]))
ok("a scrolled copy at a one-digit joke price (77,777,777) is not reported", st(R, "equip_spot_rule_hides") == "ok")
R = run(board([gaunt(exact_ladder())]), ib=inbox(cheap + rare))
ok("a read 11 ATT copy at 80M against a 20K lower-middle (cutoff 20M) is reported as hidden by the placeholder rule",
   st(R, "equip_spot_rule_hides") == "suspect" and held(R, "equip_spot_rule_hides")[0]["evidence"]["stats"].get("ATT") == 11)
R = run(board([gaunt(exact_ladder())]), ib=inbox(cheap + [dict(rare[0], x=None)]))
ok("an unread copy at 80M is not reported (it may be a placeholder)", st(R, "equip_spot_rule_hides") == "ok")
R = run(board([gaunt(exact_ladder())]), ib=inbox(cheap + [dict(rare[0], p=19_000_000)]))
ok("a read copy under the cutoff is not reported", st(R, "equip_spot_rule_hides") == "ok")

# 10c. stat plausibility by source (Cycle 8 section 9): rules from the item's own base stats, never a cap, never a drop.
# Test Gauntlets: WDEF 3, CRIT 1, 5 slots; drop band 1 on each.
def GX(x, s): return L("Test Gauntlets", 3000, x, so=False, s=s)
good = [GX({"WDEF": 3, "CRIT": 1, "SLOTS": 5, "UP": 0}, "G%d" % k) for k in range(20)]
def plaus(rows, who="sender-two"): return run(board([gaunt(exact_ladder())]), ib=inbox(rows, who))
def pdet(R): return " ".join(R.checks["equip_stat_plausible"].get("items") or [])
R = plaus(good + [GX({"WDEF": 2, "CRIT": 2, "SLOTS": 5, "UP": 0}, "N1"), GX({"WDEF": 4, "CRIT": 1, "SLOTS": 5, "UP": 0}, "N2")] * 3)
ok("stat plausibility: natural rolls inside the band are fine", st(R, "equip_stat_plausible") == "ok", R.checks.get("equip_stat_plausible"))
R = plaus(good + [GX({"WDEF": 28, "CRIT": 1, "SLOTS": 0, "UP": 5}, "S%d" % k) for k in range(5)] + [GX({"WDEF": 3, "CRIT": 26, "ATT": 40, "SLOTS": 0, "UP": 5}, "S9")])
ok("stat plausibility: a 5-slot copy with WDEF 28 (+25) or 40 ATT is fine (no cap on legit gains)", st(R, "equip_stat_plausible") == "ok", R.checks.get("equip_stat_plausible"))
R = plaus(good + [GX({"WDEF": 9, "CRIT": 1, "SLOTS": 5, "UP": 0}, "O%d" % k) for k in range(2)])
ok("stat plausibility: a never-scrolled copy outside the drop band (2 of 22) is a warning, kept as read",
   st(R, "equip_stat_plausible") == "warn" and "clean_off_band 2" in pdet(R) and len(held(R, "equip_stat_plausible")) == 2, R.checks.get("equip_stat_plausible"))
R = plaus(good + [GX({"WDEF": 1, "CRIT": 1, "SLOTS": 0, "UP": 5}, "B1"), GX({"WDEF": 15, "CRIT": 1, "SLOTS": 4, "UP": 1}, "B2")])
ok("stat plausibility: a stat under base minus band and a gain over 5 per used slot are both named",
   st(R, "equip_stat_plausible") == "warn" and "below_base 1" in pdet(R) and "over_gain 1" in pdet(R), pdet(R))
R = plaus(good + [GX({"CRIT": 1, "SLOTS": 5, "UP": 0}, "M%d" % k) for k in range(3)])
ok("stat plausibility: reads missing a line the item always has (3 of 23) are a warning, never read as a zero",
   st(R, "equip_stat_plausible") == "warn" and "3 miss a line" in pdet(R) and "(none)" in pdet(R), pdet(R))
R = plaus(good * 3 + [GX({"WDEF": 9, "CRIT": 1, "SLOTS": 5, "UP": 0}, "O1")])
ok("stat plausibility: 1 odd read in 61 stays ok (2% line)", st(R, "equip_stat_plausible") == "ok", pdet(R))
R = plaus(good[:10] + [GX({"WDEF": 9, "CRIT": 1, "SLOTS": 5, "UP": 0}, "O%d" % k) for k in range(5)])
ok("stat plausibility: under 20 full reads a source is not judged", st(R, "equip_stat_plausible") == "ok", pdet(R))
R = plaus([dict(r, t=T - 2 * 86400) for r in good + [GX({"WDEF": 9, "CRIT": 1, "SLOTS": 5, "UP": 0}, "O%d" % k) for k in range(5)]])
ok("stat plausibility: reads older than 24 hours are not judged", st(R, "equip_stat_plausible") == "ok", pdet(R))
R = plaus(good + [GX({"WDEF": 9, "CRIT": 1, "SLOTS": 5, "UP": 0}, "O%d" % k) for k in range(2)], who="Real Scanner Name")
ok("stat plausibility: the report names no source", "Real Scanner Name" not in json.dumps(R.checks) + json.dumps(R.quarantine) and EI.anon("Real Scanner Name") in pdet(R), pdet(R))
R = plaus(good + [GX({"WDEF": 9, "CRIT": 1, "SLOTS": 5, "UP": 0}, "O%d" % k) for k in range(40)])
ok("stat plausibility: at most 20 reads are held for review", len(held(R, "equip_stat_plausible")) == 20 and "clean_off_band 40" in pdet(R), len(held(R, "equip_stat_plausible")))

# 11. the command line: counts only in the log, and the report is written
tmp = os.path.join(os.environ.get("TMPDIR", "/tmp"), "equip-integrity-test"); os.makedirs(tmp, exist_ok=True)
def w(n, o): p = os.path.join(tmp, n); json.dump(o, open(p, "w")); return p
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "priceintegrity.py"), "--summary", w("s.json", sq), "--inbox", w("i.json", inbox(gaunt_rows())),
                    "--itemdb", w("db.json", ITEMDB), "--now", str(NOW), "--out", os.path.join(tmp, "o.json")], capture_output=True, text=True)
o = json.load(open(os.path.join(tmp, "o.json")))
ok("command line: exit 0, one log line of counts, equipment checks in the report", r.returncode == 0 and r.stdout.count("\n") == 1 and "Gauntlets" not in r.stdout
   and "equip_grade_hides_values" in o["checks"], (r.returncode, r.stdout, r.stderr[-300:]))

print("%d failed" % fails if fails else "all passed")
sys.exit(1 if fails else 0)
