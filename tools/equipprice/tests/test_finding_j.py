"""Reviewer finding J (Cycle 6 review): the public exact-stat copy lost the difference between exact equipment lines.

Six sold 9 ATT Work Gloves: three with 0 slots left (19M, 20M, 21M) and three with 2 slots left (40M, 41M, 42M). The
private engine had two exact lines (20M and 41M); the public copy (equipprice.public/1) kept only the pooled 9 ATT
middle, 30.5M, with no sign that it mixed two different goods, and the card showed it as an exact estimate.

These tests hold the public copy (equipprice.public/2) to: every exact line survives with its own evidence; a row that
pools lines or holds anything not fully read has no estimate and names the lines instead; exactness never comes from
anything but the line identity; no asks, sellers or held deals. Synthetic data only, made-up sellers.

Thread 04's registry runs the identity cases when EQUIP_REGISTRY and EQUIP_REGISTRY_CODE are set (the cases without it
use the engine's own key).
"""
import json, os, sys, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE)); sys.path.insert(0, HERE)
import engine, public  # noqa: E402
from test_contract import walk, FORBIDDEN_KEYS, MEMBER_ONLY  # noqa: E402

REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
NOW = 1_800_000_000
H = 3600
DB = {"Work Gloves": {"id": 1082000, "kind": "Glove", "base": {"WDEF": 6, "CRIT": 1, "SLOTS": 5}}}
REG = None
if os.environ.get("EQUIP_REGISTRY") and os.environ.get("EQUIP_REGISTRY_CODE"):
    REG = engine.Registry(os.environ["EQUIP_REGISTRY"], os.environ["EQUIP_REGISTRY_CODE"])
_n = [0]


def glove(p, slots=0, up=3, att=9, so=True, crit=1, hours_ago=10, seller=None, extra=None, read=True, fs=None, drop=()):
    """one listing row; a new made-up seller unless one is given. drop: stat lines the scanner did not read"""
    _n[0] += 1
    x = {"WDEF": 6, "CRIT": crit, "ATT": att, "SLOTS": slots, "UP": up}
    if extra: x.update(extra)
    for k in drop: x.pop(k, None)
    x = {k: v for k, v in x.items() if v is not None}
    t = NOW - hours_ago * H
    return {"i": "Work Gloves", "p": p, "q": 1, "so": so, "t": t, "fs": fs if fs is not None else t - H,
            "s": seller or f"synth-{_n[0]}", "x": x if read else None}


def reviewer():
    return [glove(19_000_000, 0, hours_ago=30), glove(20_000_000, 0, hours_ago=20), glove(21_000_000, 0, hours_ago=10),
            glove(40_000_000, 2, hours_ago=28), glove(41_000_000, 2, hours_ago=18), glove(42_000_000, 2, hours_ago=8)]


def pub(rows, now=NOW, reg=None):
    return json.loads(json.dumps(public.public_build(rows, DB, "Windia", now, registry=reg, test_only_without_registry=reg is None)))


def regs():
    return [None] + ([REG] if REG else [])


def row_of(p, k, v):
    return [r for r in p["items"]["Work Gloves"]["stats"][k] if r["value"] == v][0]


def lines_of(p):
    return {ln["key"]: ln for ln in p["items"]["Work Gloves"]["lines"]}


class ReviewerCase(unittest.TestCase):
    def test_two_exact_lines_survive_with_their_own_prices(self):
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                L = lines_of(pub(reviewer(), reg=reg))
                ex = sorted((ln["slots_left"], ln["estimate"], ln["sales"]) for ln in L.values() if ln["exact"])
                self.assertEqual(ex, [(0, 20_000_000, 3), (2, 41_000_000, 3)])
                for ln in L.values():
                    self.assertEqual(ln["comparison"], "exact"); self.assertEqual(ln["stats"]["ATT"], 9)

    def test_pooled_row_has_no_estimate_and_names_both_lines(self):
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                p = pub(reviewer(), reg=reg); r = row_of(p, "ATT", 9)
                self.assertIsNone(r["estimate"]); self.assertTrue(r["pooled"]); self.assertIsNone(r["exact_line"])
                self.assertEqual(r["comparison"], "stat only"); self.assertEqual(r["sale_lines"], 2)
                self.assertEqual(sorted(r["line_keys"]), sorted(lines_of(p)))
                self.assertEqual((r["sold_low"], r["sold_high"], r["sales"]), (19_000_000, 42_000_000, 6))

    def test_the_pooled_middle_appears_nowhere(self):
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                blob = json.dumps(pub(reviewer(), reg=reg))
                self.assertNotIn("30500000", blob); self.assertNotIn("3.05e7", blob)

    def test_v1_readers_refuse_the_new_copy(self):
        p = pub(reviewer())
        self.assertEqual(public.read_schema(p), ("equipprice.public", 2, 0))
        self.assertEqual(p["items"]["Work Gloves"]["sv"], 2)
        with self.assertRaises(ValueError): public.read_schema({"schema": "equipprice.public/1"})


class Distinctions(unittest.TestCase):
    def check_split(self, rows, k, v, n_lines):
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                p = pub(rows, reg=reg); r = row_of(p, k, v)
                self.assertIsNone(r["estimate"], "a row mixing different goods has no estimate")
                self.assertTrue(r["pooled"])
                self.assertEqual(len([ln for ln in p["items"]["Work Gloves"]["lines"] if ln["exact"] and ln["sales"]]), n_lines)

    def test_one_exact_line_keeps_its_estimate_on_the_stat_row(self):
        rows = [glove(p_, 2) for p_ in (40_000_000, 41_000_000, 42_000_000)]
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                p = pub(rows, reg=reg); r = row_of(p, "ATT", 9); L = lines_of(p)
                self.assertFalse(r["pooled"]); self.assertIn(r["exact_line"], L)
                self.assertEqual(r["estimate"], L[r["exact_line"]]["estimate"]); self.assertEqual(r["estimate"], 41_000_000)

    def test_different_secondary_stat_splits(self):
        self.check_split([glove(20_000_000 + i, 0) for i in range(3)] + [glove(30_000_000 + i, 0, crit=2) for i in range(3)], "ATT", 9, 2)

    def test_different_accuracy_splits(self):
        self.check_split([glove(20_000_000 + i, 0) for i in range(3)] + [glove(30_000_000 + i, 0, extra={"ACC": 3}) for i in range(3)], "ATT", 9, 2)

    def test_clean_versus_slots_used_splits(self):
        rows = [glove(2_000 + i, 5, up=0, att=None) for i in range(3)] + [glove(1_000 + i, 3, up=0, att=None) for i in range(3)] + reviewer()
        self.check_split(rows, "ATT", 0, 4)   # the two 0 ATT lines plus the reviewer's two 9 ATT lines

    def test_slots_not_read_never_pooled_and_never_exact(self):
        rows = [glove(20_000_000 + i, 0) for i in range(3)] + [glove(40_000_000 + i, drop=("SLOTS", "UP")) for i in range(3)]
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                p = pub(rows, reg=reg); r = row_of(p, "ATT", 9)
                self.assertIsNone(r["estimate"]); self.assertTrue(r["pooled"])
                for ln in p["items"]["Work Gloves"]["lines"]:
                    if ln["slots_left"] is None: self.assertFalse(ln["exact"]); self.assertIsNone(ln["estimate"])

    def test_only_unread_slot_sales_get_no_estimate(self):
        rows = [glove(40_000_000 + i, drop=("SLOTS", "UP")) for i in range(4)]
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                p = pub(rows, reg=reg); r = row_of(p, "ATT", 9)
                self.assertIsNone(r["estimate"]); self.assertTrue(r["pooled"]); self.assertIsNone(r["exact_line"])
                self.assertTrue(all(ln["estimate"] is None and not ln["exact"] for ln in p["items"]["Work Gloves"]["lines"]))

    def test_zero_attack_is_not_unread_attack(self):
        # a full read without an ATT line is 0 ATT; a partial read (no slots line) without one is unknown
        rows = [glove(1_000 + i, 5, up=0, att=None) for i in range(3)] + [glove(900_000 + i, att=None, drop=("SLOTS", "UP")) for i in range(3)] + reviewer()
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                p = pub(rows, reg=reg); r = row_of(p, "ATT", 0)
                self.assertEqual(r["sales"], 3, "unread attack never joins the 0 ATT row")
                self.assertFalse(r["pooled"]); self.assertEqual(r["estimate"], 1_001)

    def test_upgrade_count_not_read_does_not_split_when_the_stats_settle_it(self):
        if not REG: self.skipTest("needs thread 04's registry")
        rows = [glove(40_000_000, 2, up=3), glove(41_000_000, 2, up=None), glove(42_000_000, 2, up=3)]
        p = pub(rows, reg=REG); r = row_of(p, "ATT", 9)
        self.assertFalse(r["pooled"]); self.assertEqual(r["estimate"], 41_000_000)

    def test_a_stat_outside_the_identity_never_claims_exactness(self):
        if not REG: self.skipTest("needs thread 04's registry")
        rows = [glove(20_000_000 + i, 0, up=None) for i in range(3)] + [glove(20_500_000 + i, 0, up=None, extra={"WDEF": 7}) for i in range(3)]
        p = pub(rows, reg=REG)
        self.assertEqual(len(p["items"]["Work Gloves"]["lines"]), 1, "W.DEF is not priced on gloves: one exact line")
        for r in p["items"]["Work Gloves"]["stats"].get("WDEF", []):
            self.assertIsNone(r["exact_line"]); self.assertIsNone(r["estimate"])


    def test_condition_not_known_is_not_exact_without_the_registry(self):
        # the engine's own key: upgrades line not read and no registry to settle it -> the condition is "?", not exact
        rows = [glove(20_000_000 + i, 0, up=None) for i in range(3)]
        p = pub(rows); r = row_of(p, "ATT", 9)
        self.assertTrue(all(not ln["exact"] and ln["estimate"] is None for ln in p["items"]["Work Gloves"]["lines"]))
        self.assertIsNone(r["estimate"]); self.assertTrue(r["pooled"])

    def test_a_key_without_a_game_id_is_never_exact(self):
        # thread 04 (Cycle 7): id-less items once shared id 0, so "0|..." or "|..." could pool different items
        for key in ("0|enhanced|slots_left=2|ATT=9", "|enhanced|slots_left=2|ATT=9"):
            self.assertFalse(public.line_is_exact({"key": key, "comparison": "exact"}), key)
        self.assertTrue(public.line_is_exact({"key": "1082000|enhanced|slots_left=2|ATT=9", "comparison": "exact"}))


class RegistryRequired(unittest.TestCase):
    """thread 02 (Cycle 7): without the registry the engine's keys differ from the card's, so the public copy is never
    built without it, and it says which registry built it"""
    def test_build_refuses_without_registry(self):
        with self.assertRaises(public.RegistryRequired): public.public_build(reviewer(), DB, "Windia", NOW)
        with self.assertRaises(public.RegistryRequired): public.public_view(engine.build(reviewer(), DB, "Windia", NOW))

    def test_registry_version_on_the_file_and_every_item(self):
        doc = json.loads(json.dumps(engine.build(reviewer(), DB, "Windia", NOW)))
        doc["registry"] = {"classifier_version": "test-version-1"}
        p = public.public_view(doc)
        self.assertEqual(p["registry"], {"classifier_version": "test-version-1"})
        self.assertEqual({it["rv"] for it in p["items"].values()}, {"test-version-1"})

    def test_test_only_copy_carries_no_version(self):
        p = pub(reviewer())
        self.assertIsNone(p["registry"]["classifier_version"]); self.assertIsNone(p["items"]["Work Gloves"]["rv"])

    def test_real_registry_version(self):
        if not REG: self.skipTest("needs thread 04's registry")
        p = pub(reviewer(), reg=REG)
        self.assertEqual(p["items"]["Work Gloves"]["rv"], REG.version); self.assertTrue(REG.version)


class PrivacyAndHolds(unittest.TestCase):
    def test_no_member_or_seller_fields_in_lines(self):
        rows = reviewer() + [glove(55_000_000, 2, so=False, hours_ago=5, seller="CanarySellerName77")]
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                p = pub(rows, reg=reg); blob = json.dumps(p)
                self.assertEqual(sorted({pth for pth, k, _ in walk(p) if k in MEMBER_ONLY | FORBIDDEN_KEYS}), [])
                self.assertNotIn("CanarySellerName77", blob); self.assertNotIn("55000000", blob)

    def test_held_listing_changes_nothing_public(self):
        canary = 123_456_789
        held = glove(canary, 1, att=12, up=4, so=False, hours_ago=0, fs=NOW - 60)
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                with_held, without = pub(reviewer() + [held], reg=reg), pub(reviewer(), reg=reg)
                self.assertEqual(with_held, without, "a listing inside the members' head start changed the public copy")
                self.assertNotIn("123456789", json.dumps(with_held))
                later = pub(reviewer() + [held], now=NOW + public.HOLD_S + 1, reg=reg)
                self.assertNotIn("123456789", json.dumps(later))
                self.assertIn(12, [ln["stats"].get("ATT") for ln in later["items"]["Work Gloves"]["lines"]], "after the head start the line exists")
                twelve = [ln for ln in later["items"]["Work Gloves"]["lines"] if ln["stats"].get("ATT") == 12][0]
                self.assertEqual((twelve["basis"], twelve["estimate"]), ("asking only", None))

    def test_history_only_line_has_no_price(self):
        old = [glove(70_000_000, 1, att=13, up=4, hours_ago=24 * 20)]
        for reg in regs():
            with self.subTest(registry=bool(reg)):
                p = pub(reviewer() + old, reg=reg)
                ln = [l for l in p["items"]["Work Gloves"]["lines"] if l["stats"].get("ATT") == 13][0]
                self.assertEqual((ln["basis"], ln["estimate"]), ("history only", None))
                self.assertNotIn("70000000", json.dumps(p))


@unittest.skipUnless(REG, "set EQUIP_REGISTRY and EQUIP_REGISTRY_CODE to test with thread 04's registry")
class ThreadFourIdentityVectors(unittest.TestCase):
    """thread 04's 14 pairs (fixtures/finding-j-identity-vectors.json): the public copy's lines agree with classify()"""
    def test_vectors(self):
        if not os.path.exists(os.path.join(REPO, "data", "itemdb.json")): self.skipTest("needs the repository's data/itemdb.json")
        V = json.load(open(os.path.join(HERE, "fixtures", "finding-j-identity-vectors.json")))
        self.assertEqual(V["registry_classifier"], REG.version)
        db = engine.load_itemdb(os.path.join(REPO, "data", "itemdb.json"))
        for v in V["vectors"]:
            with self.subTest(v["label"]):
                def rows(side, price):
                    o = v[side]; x = {k: val for k, val in o["stats"].items()}
                    if o.get("slots_left") is not None: x["SLOTS"] = o["slots_left"]
                    if o.get("passed") is not None: x["UP"] = o["passed"]
                    return [{"i": v["item"], "p": price + j, "q": 1, "so": True, "t": NOW - (j + 1) * H, "fs": NOW - (j + 2) * H,
                             "s": f"vec-{side}-{j}", "x": dict(x)} for j in range(3)]
                d = json.loads(json.dumps(public.public_build(rows("a", 10_000_000) + rows("b", 20_000_000), db, "Windia", NOW, registry=REG)))
                L = {ln["key"]: ln for ln in d["items"][v["item"]]["lines"]}
                if v["same_exact_variant"]:
                    self.assertIn(v["key_a"], L); self.assertEqual(L[v["key_a"]]["sales"], 6)
                    self.assertEqual(L[v["key_a"]]["exact"], v["exact_line_allowed"])
                    self.assertEqual(L[v["key_a"]]["estimate"] is not None, v["exact_line_allowed"])
                else:
                    a = L.get(v["key_a"])
                    self.assertIsNotNone(a, "side a's exact line exists"); self.assertEqual(a["sales"], 3, "never pooled with side b")
                    self.assertEqual(a["exact"], "?" not in v["key_a"])
                    if v["key_b"] in L: self.assertEqual(L[v["key_b"]]["sales"], 3)
                    for r in (rr for rows_ in d["items"][v["item"]]["stats"].values() for rr in rows_):
                        if set(r["line_keys"]) >= {v["key_a"], v["key_b"]} and r["sales"] == 6: self.assertIsNone(r["estimate"])


if __name__ == "__main__":
    unittest.main()
