"""Synthetic tests for the exact-stat equipment pricing engine. No real seller, shop or scanner data."""
import gzip, json, os, sys, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import engine, compare  # noqa: E402

NOW = 1_800_000_000
H = 3600
DB = {"Work Gloves": {"id": 1082000, "kind": "Glove", "base": {"WDEF": 6, "CRIT": 1, "SLOTS": 5}},
      "Test Sword": {"id": 9990001, "kind": "One-Handed Sword", "base": {"ATT": 40, "SLOTS": 10}}}
CANARY_SELLER = "CanarySellerName77"


def row(i="Work Gloves", p=1000, att=None, so=False, t=NOW - H, s="seller-a", fs=None, crit=1, up=0, slots=5, read=True, extra=None, q=1):
    x = None
    if read:
        x = {"WDEF": 6, "CRIT": crit, "SLOTS": slots, "UP": up}
        if att: x["ATT"] = att
        if extra: x.update(extra)
    return {"i": i, "p": p, "q": q, "so": so, "t": t, "fs": fs or t, "s": s, "x": x}


def gloves_ladder():
    """for every ATT 1..15: three sales from two sellers, plus one ask up now; prices rise with ATT"""
    rows = []
    for a in range(1, 16):
        base = a * 1_000_000
        rows += [row(p=base + 1, att=a, so=True, s="s1", t=NOW - 2 * H, fs=NOW - 30 * H),
                 row(p=base + 2, att=a, so=True, s="s2", t=NOW - 3 * H, fs=NOW - 31 * H),
                 row(p=base + 3, att=a, so=True, s="s1", t=NOW - 4 * H, fs=NOW - 32 * H),
                 row(p=base * 2, att=a, so=False, s="s3", t=NOW - H, fs=NOW - 5 * H)]
    return rows


class _Vals(dict):
    """exact values by number; a missing value is a test FAILURE (AssertionError), never a KeyError crash"""
    def __missing__(self, key):
        raise AssertionError(f"value {key} is missing; present: {sorted(self)}")


def vals(doc, item="Work Gloves", k="ATT"):
    it = doc["items"].get(item)
    if not it or k not in it["stats"]: raise AssertionError(f"{item} has no {k} values")
    return _Vals({v["value"]: v for v in it["stats"][k]["values"]})


class ExactValues(unittest.TestCase):
    def test_every_att_1_to_15_is_its_own_value(self):
        v = vals(engine.build(gloves_ladder(), DB, "T", NOW))
        for a in range(1, 16):
            self.assertIn(a, v, f"{a} ATT missing")
            self.assertEqual(v[a]["basis"], "sold", f"{a} ATT should have its own sold estimate")
            self.assertEqual(v[a]["estimate"], a * 1_000_000 + 2, f"{a} ATT priced from something other than its own sales")
            self.assertEqual(v[a]["cheapest_now"], a * 2_000_000)

    def test_no_upper_limit(self):
        rows = [row(i="Test Sword", p=5_000_000 * k, att=a, so=True, s=f"s{k}", slots=10, crit=0, t=NOW - k * H, fs=NOW - 40 * H - k)
                for a in (41, 55, 75, 90) for k in (1, 2, 3)]
        v = vals(engine.build(rows, DB, "T", NOW), "Test Sword")
        for a in (41, 55, 75, 90):
            self.assertIn(a, v); self.assertEqual(v[a]["basis"], "sold")

    def test_double_digits_stay_double_digits(self):
        rows = [row(p=40_000_000 + k, att=12, s=f"s{k}", fs=NOW - 9 * H - k) for k in range(3)] + [row(p=500_000, att=2)]
        v = vals(engine.build(rows, DB, "T", NOW))
        self.assertEqual(v[12]["listings"], 3); self.assertNotIn(1, v); self.assertEqual(v[2]["listings"], 1)

    def test_implausible_value_is_kept_and_flagged_not_priced(self):
        rows = gloves_ladder() + [row(p=129_999, att=37, s="sx", fs=NOW - 7 * H)]
        d = engine.build(rows, DB, "T", NOW)
        self.assertNotIn(37, vals(d)); self.assertEqual(d["items"]["Work Gloves"]["check"], 1)
        self.assertEqual(d["items"]["Work Gloves"]["condition"]["check"]["listings"], 1)
        self.assertEqual(vals(d)[15]["basis"], "sold", "a misread must not hide a real top value")


class NoBorrowing(unittest.TestCase):
    def test_rare_value_without_sales_has_no_estimate(self):
        rows = [row(p=15_000_000 + k, att=8, so=True, s=f"s{k}", fs=NOW - 20 * H - k) for k in range(4)]
        rows += [row(p=45_000_000, att=10, s="s9", fs=NOW - 2 * H)]
        v = vals(engine.build(rows, DB, "T", NOW))
        self.assertEqual(v[10]["basis"], "asking only")
        self.assertIsNone(v[10]["estimate"], "10 ATT must not take 8 ATT's price")
        self.assertEqual(v[10]["cheapest_now"], 45_000_000)
        self.assertEqual(v[10]["neighbours"], {"below": {"value": 8, "estimate": 15_000_001.5}})

    def test_one_seller_three_sales_is_not_a_market(self):
        rows = [row(p=20_000_000 + k, att=9, so=True, s="only", fs=NOW - 10 * H - k) for k in range(3)]
        v = vals(engine.build(rows, DB, "T", NOW))
        self.assertEqual(v[9]["basis"], "few sales"); self.assertIsNone(v[9]["estimate"])
        self.assertEqual(v[9]["sales_seen"], [20_000_000, 20_000_001, 20_000_002])

    def test_old_value_keeps_history(self):
        old = NOW - 40 * 86400
        rows = gloves_ladder() + [row(p=99_000_000, att=17, t=old, fs=old, s="s7")]
        v = vals(engine.build(rows, DB, "T", NOW))
        self.assertEqual(v[17]["basis"], "history only"); self.assertEqual(v[17]["last_seen"], old)
        self.assertEqual(v[17]["last_prices"], [99_000_000])


class UnknownIsNotZero(unittest.TestCase):
    def test_unread_is_counted_never_clean_or_zero(self):
        rows = gloves_ladder() + [row(p=70_000_000, read=False, s=f"u{k}", fs=NOW - 2 * H - k) for k in range(5)]
        d = engine.build(rows, DB, "T", NOW)
        it = d["items"]["Work Gloves"]
        self.assertEqual(it["unread"], 5)
        self.assertNotIn(0, vals(d), "unread listings became 0 ATT")
        self.assertEqual(it["condition"]["unread"]["listings"], 5)
        self.assertEqual(it["condition"]["clean"]["listings"], 60)

    def test_partial_read_fills_nothing(self):
        r = row(p=1_000_000, att=None, s="p"); r["x"] = {"CRIT": 3}      # no SLOTS: a partial read
        d = engine.build([r, row(p=5_000_000, att=6, s="f")], DB, "T", NOW)
        self.assertNotIn(0, vals(d), "a partial read invented 0 ATT")
        self.assertEqual(sum(v["listings"] for v in vals(d).values()), 1)

    def test_full_read_without_att_line_is_zero_att(self):
        d = engine.build([row(p=2000, s=f"s{k}", fs=NOW - 2 * H - k) for k in range(2)] + [row(p=5_000_000, att=6)], DB, "T", NOW)
        self.assertEqual(vals(d)[0]["listings"], 2)


class Conditions(unittest.TestCase):
    def test_clean_enhanced_and_unknown_upgrades_are_separate(self):
        rows = [row(p=3000, up=0), row(p=6_000_000, att=6, up=2, slots=3, s="b"), row(p=4_000_000, att=6, s="c")]
        rows[2]["x"].pop("UP")
        c = engine.build(rows, DB, "T", NOW)["items"]["Work Gloves"]["condition"]
        self.assertEqual((c["clean"]["listings"], c["enhanced"]["listings"], c["upgrades unknown"]["listings"]), (1, 1, 1))

    def test_lines_keep_combinations_apart(self):
        rows = [row(p=22_000_000, att=9, s="a"), row(p=60_000_000, att=9, crit=3, s="b")]
        labels = {l["label"] for l in engine.build(rows, DB, "T", NOW)["items"]["Work Gloves"]["lines"]}
        self.assertEqual(labels, {"9 ATT · clean · 5 slots left", "9 ATT, 3 CRIT · clean · 5 slots left"})

    def test_slots_left_are_reported(self):
        rows = [row(p=9_000_000, att=6, slots=0, up=3), row(p=6_000_000, att=6, slots=2, up=2, s="b")]
        s = {x["slots"]: x["listings"] for x in engine.build(rows, DB, "T", NOW)["items"]["Work Gloves"]["slots_left"]}
        self.assertEqual(s, {0: 1, 2: 1})


class Records(unittest.TestCase):
    def test_same_listing_in_many_posts_counts_once_and_keeps_sold(self):
        r1 = row(p=8_000_000, att=7, so=False, t=NOW - 5 * H, fs=NOW - 9 * H)
        r2 = dict(r1, t=NOW - 2 * H, so=True)
        v = vals(engine.build([r1, r1, r2], DB, "T", NOW))
        self.assertEqual(v[7]["listings"], 1); self.assertEqual(v[7]["sales"], 1)

    def test_no_seller_names_in_output(self):
        d = engine.build(gloves_ladder() + [row(p=9_000_000, att=7, s=CANARY_SELLER)], DB, "T", NOW)
        self.assertNotIn(CANARY_SELLER, json.dumps(d))

    def test_huge_prices_are_kept(self):
        v = vals(engine.build([row(p=2_000_000_000, att=15)], DB, "T", NOW))
        self.assertEqual(v[15]["cheapest_now"], 2_000_000_000)

    def test_stack_price_is_per_unit(self):
        v = vals(engine.build([row(p=6_000_000, att=6, q=2)], DB, "T", NOW))
        self.assertEqual(v[6]["cheapest_now"], 3_000_000)


class CompareWithLadder(unittest.TestCase):
    def test_open_grade_lists_the_values_it_folds(self):
        d = engine.build(gloves_ladder(), DB, "T", NOW)
        summary = {"rows": [{"item": "Work Gloves", "equip": True, "lad": [["ATT", [["Clean", "sold", 1, 2, 3000, 9, 9, 1],
                                                                                   ["+4 ATT or more", "sold", 1, 2, 3_900_000, 29, 50, 0]]]]}]}
        c = compare.compare(summary, d)
        g = [x for x in c["grades"] if x["grade"] == "+4 ATT or more"][0]
        self.assertEqual(g["exact_values"], list(range(4, 16)))
        self.assertEqual(g["with_sold_estimate"], list(range(4, 16)))
        self.assertEqual((g["estimate_low"], g["estimate_high"]), (4_000_002, 15_000_002))
        self.assertEqual(c["items_with_open_grade"], 1); self.assertEqual(c["items_by_stat"], {"ATT": 1})


REG_JSON = os.environ.get("EQUIP_REGISTRY")          # thread 04's equip-registry.public.json
REG_CODE = os.environ.get("EQUIP_REGISTRY_CODE")     # its tools/gamedata/equip_registry.py


@unittest.skipUnless(REG_JSON and REG_CODE, "set EQUIP_REGISTRY and EQUIP_REGISTRY_CODE to test with thread 04's registry")
class WithRegistry(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.reg = engine.Registry(REG_JSON, REG_CODE)

    def build(self, rows):
        return engine.build(rows, DB, "T", NOW, registry=self.reg)

    def test_variant_key_is_the_line_identity(self):
        rows = [row(p=22_000_000, att=9, up=3, slots=2, s="a"), row(p=23_000_000, att=9, up=3, slots=2, s="b"),
                row(p=25_000_000, att=9, up=4, slots=1, s="c")]
        it = self.build(rows)["items"]["Work Gloves"]
        self.assertEqual(it["line_source"], "equip_registry.classify")
        keys = {l["variant_key"]: l["listings"] for l in it["lines"]}
        self.assertEqual(keys, {"1082000|enhanced|slots_left=2|ATT=9,MATT=0,ACC=0,CRIT=1": 2,
                                "1082000|enhanced|slots_left=1|ATT=9,MATT=0,ACC=0,CRIT=1": 1})

    def test_every_att_1_to_15_survives_the_registry(self):
        rows = [dict(r, x=dict(r["x"], UP=5, SLOTS=0)) for r in gloves_ladder()]
        v = vals(self.build(rows))
        for a in range(1, 16): self.assertEqual(v[a]["basis"], "sold", f"{a} ATT")

    def test_above_ceiling_is_flagged_not_priced(self):
        d = self.build(gloves_ladder() + [row(p=129_999, att=37, up=5, slots=0, s="m")])
        self.assertNotIn(37, vals(d)); self.assertEqual(d["items"]["Work Gloves"]["check"], 1)

    def test_unread_slots_make_condition_unknown_not_clean(self):
        r = row(p=3000, s="u"); r["x"].pop("SLOTS"); r["x"].pop("UP")
        c = self.build([r, row(p=3000, s="k")])["items"]["Work Gloves"]["condition"]
        self.assertEqual(c["clean"]["listings"], 1); self.assertEqual(c["unknown"]["listings"], 1)


if __name__ == "__main__":
    unittest.main()
