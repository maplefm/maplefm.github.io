"""Compatibility tests for connected tools (Cycle 5 section 12). Synthetic data only.

1. The engine's own output (equipprice/1) keeps its shape: unknown is null, never 0, and no seller, shop or room
   text appears anywhere.
2. The public copy (equipprice.public/1) carries no asks, no cheapest ask, no up-now counts and nothing of a held deal.
3. Old readers of the price summary are unchanged when an exact-stat field is added beside the ladder: the Worker's
   ladTop (worker/src/market.js, deal alerts), the item pages' lad_top (tools/itempages.py) and the public summary's
   allowlist (tools/vault.py) are loaded from this repository's own files and run on rows with and without the field.
4. Readers refuse a new major version and accept a new minor one.
"""
import ast, json, os, re, shutil, subprocess, sys, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE)); sys.path.insert(0, HERE)
import engine, public  # noqa: E402
from test_engine import DB, NOW, H, CANARY_SELLER, row, gloves_ladder  # noqa: E402

REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
FORBIDDEN_KEYS = {"s", "seller", "sellers_list", "who", "sh", "shop", "r", "room", "x", "inbox"}
MEMBER_ONLY = {"cheapest_now", "ask_middle", "asks", "up_now", "sellers", "listings", "first_seen", "last_prices", "in_window"}


def walk(o, path=""):
    if isinstance(o, dict):
        for k, v in o.items():
            yield path + "/" + str(k), k, v
            yield from walk(v, path + "/" + str(k))
    elif isinstance(o, list):
        for i, v in enumerate(o): yield from walk(v, f"{path}[{i}]")


def py_func(path, name):
    """one top-level function from a repository file, without importing (and running) the rest of the file"""
    src = open(path, encoding="utf-8").read()
    for node in ast.parse(src).body:
        if isinstance(node, ast.FunctionDef) and node.name == name:
            ns = {}; exec(compile(ast.Module([node], []), path, "exec"), ns); return ns[name]
    raise AssertionError(f"{name} not found in {path}")


class EngineShape(unittest.TestCase):
    def setUp(self):
        rows = gloves_ladder() + [row(att=17, read=True, so=False, t=NOW - 40 * 24 * H, s=CANARY_SELLER), row(read=False, s=CANARY_SELLER)]
        self.doc = json.loads(json.dumps(engine.build(rows, DB, "Windia", NOW)))

    def test_schema_and_required_fields(self):
        self.assertEqual(public.read_schema(self.doc)[:2], ("equipprice", 1))
        for k in ("world", "built_at", "window_days", "rules", "items"): self.assertIn(k, self.doc)
        for v in self.doc["items"]["Work Gloves"]["stats"]["ATT"]["values"]:
            for k in ("value", "basis", "estimate", "sales", "listings", "last_seen"): self.assertIn(k, v)
            self.assertIsInstance(v["value"], int)
            self.assertIn(v["basis"], ("sold", "few sales", "asking only", "history only"))
            if v["basis"] != "sold": self.assertIsNone(v["estimate"], f"{v['value']}: no estimate without sales")

    def test_unknown_is_null_never_zero(self):
        it = self.doc["items"]["Work Gloves"]
        self.assertEqual(it["unread"], 1)
        self.assertNotIn(0, [v["value"] for v in it["stats"]["ATT"]["values"] if v["listings"] == 1 and v["basis"] == "history only"])

    def test_no_seller_text_anywhere(self):
        blob = json.dumps(self.doc)
        self.assertNotIn(CANARY_SELLER, blob)
        bad = [p for p, k, _ in walk(self.doc) if k in FORBIDDEN_KEYS]
        self.assertEqual(bad, [], "listing-level keys leaked into the output")


class PublicCopy(unittest.TestCase):
    def test_member_only_fields_dropped(self):
        one_sale = row(att=17, p=90_000_000, so=True, t=NOW - 5 * H, fs=NOW - 9 * H)
        pub = public.public_build(gloves_ladder() + [one_sale], DB, "Windia", NOW, test_only_without_registry=True)
        self.assertEqual(public.read_schema(pub)[:2], ("equipprice.public", 2))
        for v in pub["items"]["Work Gloves"]["stats"]["ATT"]:
            if v["basis"] != "sold": self.assertIsNone(v["estimate"], f"{v['value']} ATT: an estimate without 3 sales")
        leaked = sorted({p for p, k, _ in walk(pub) if k in MEMBER_ONLY})
        self.assertEqual(leaked, [], "member-only fields in the public copy")
        att = {v["value"]: v for v in pub["items"]["Work Gloves"]["stats"]["ATT"]}
        self.assertEqual(sorted(att), list(range(1, 16)) + [17], "every exact value stays discoverable")
        self.assertEqual(att[10]["basis"], "sold"); self.assertGreater(att[10]["estimate"], att[9]["estimate"])

    def test_held_deal_never_public(self):
        canary = 123_456_789
        held = row(att=19, p=canary, so=False, t=NOW - 60, fs=NOW - 60, s="fresh-seller")
        pub = public.public_build(gloves_ladder() + [held], DB, "Windia", NOW, test_only_without_registry=True)
        self.assertNotIn(str(canary), json.dumps(pub)); self.assertNotIn("123456789", json.dumps(pub))
        base = public.public_build(gloves_ladder(), DB, "Windia", NOW, test_only_without_registry=True)
        self.assertEqual(pub, base, "a listing inside the head start changed the public copy")
        # once the head start has passed it may count (its price still never appears: asks stay member-only)
        later = public.public_build(gloves_ladder() + [held], DB, "Windia", NOW + public.HOLD_S + 1, test_only_without_registry=True)
        self.assertNotIn("123456789", json.dumps(later))
        self.assertIn(19, [v["value"] for v in later["items"]["Work Gloves"]["stats"]["ATT"]], "after the head start it is discoverable")

    def test_a_sold_held_copy_is_a_sale_not_a_hold(self):
        sale = row(att=16, p=50_000_000, so=True, t=NOW - 60, fs=NOW - 60)
        pub = public.public_build(gloves_ladder() + [sale], DB, "Windia", NOW, test_only_without_registry=True)
        self.assertIn(16, [v["value"] for v in pub["items"]["Work Gloves"]["stats"]["ATT"]])


class Versions(unittest.TestCase):
    def test_minor_ok_major_refused(self):
        self.assertEqual(public.read_schema({"schema": "equipprice/1.3"}), ("equipprice", 1, 3))
        for s in ("equipprice/2", "equipprice/2.0", "somethingelse/1", "", None):
            with self.assertRaises(ValueError): public.read_schema({"schema": s})


SUMMARY_ROW = {"item": "Work Gloves", "typ": 3288, "equip": True, "basis": "clean", "n": 400, "lo": 2000, "hi": 5000,
               "lad": [["ATT", [["Clean", "sold", 2000, 5000, 3288, 265, 182, 1],
                                ["+2 ATT", "sold", 500000, 900000, 650000, 20, 7, 0],
                                ["+4 ATT or more", "sold", 1500000, 15000000, 3900000, 40, 12, 0]]]]}
EXACT = {"sv": 2, "lines": [], "stats": {"ATT": [{"value": 10, "basis": "asking only", "estimate": None, "sales": 0, "comparison": "stat only", "pooled": False, "exact_line": None, "line_keys": []}]}}


@unittest.skipUnless(os.path.exists(os.path.join(REPO, "tools", "vault.py")), "needs the repository's tools/")
class OldReaders(unittest.TestCase):
    """the summary's ladder readers, run on a row with and without a new exact-stat field beside lad"""
    def rows(self):
        a = json.loads(json.dumps(SUMMARY_ROW)); b = json.loads(json.dumps(SUMMARY_ROW)); b["ex"] = EXACT
        return a, b

    def test_item_pages_lad_top(self):
        f = py_func(os.path.join(REPO, "tools", "itempages.py"), "lad_top")
        a, b = self.rows()
        self.assertEqual(f(a.get("lad")), f(b.get("lad")))
        self.assertEqual(f(b.get("lad"))[4], 3288)

    def test_public_summary_allowlist_drops_new_fields(self):
        sys.path.insert(0, os.path.join(REPO, "tools"))
        try:
            import vault
        finally:
            sys.path.pop(0)
        a, b = self.rows()
        pa, pb = vault.public_summary({"rows": [a]}), vault.public_summary({"rows": [b]})
        self.assertEqual(pa, pb, "a new member-summary field reached the public summary without being added to KEEP")
        self.assertIn("lad", pb["rows"][0])

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_worker_deal_alert_ladtop(self):
        src = open(os.path.join(REPO, "worker", "src", "market.js"), encoding="utf-8").read()
        m = re.search(r"export function ladTop\(r\) \{.*?\n\}", src, re.S)
        self.assertIsNotNone(m, "ladTop not found in worker/src/market.js")
        js = m.group(0).replace("export ", "")
        a, b = self.rows()
        out = subprocess.run(["node", "-e", js + f"\nconsole.log(JSON.stringify([ladTop({json.dumps(a)}), ladTop({json.dumps(b)})]))"],
                             capture_output=True, text=True, timeout=30)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(json.loads(out.stdout), [3288, 3288])


if __name__ == "__main__":
    unittest.main()
