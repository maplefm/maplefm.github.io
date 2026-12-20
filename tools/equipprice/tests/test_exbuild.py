"""Windia-only exact-stat values on the summary rows (Development Cycle 8, R6/R17): tools/equipprice/exbuild.py.
Synthetic ledger and summary only; the real item list and thread 04's registry from the checkout. Run from the repo:
python3 -m unittest tools/equipprice/tests/test_exbuild.py"""
import copy, json, os, shutil, sys, tempfile, unittest
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tools")); sys.path.insert(0, os.path.join(ROOT, "tools", "equipprice"))
REG, CODE, ITEMDB = (os.path.join(ROOT, p) for p in ("data/equip-registry.json", "tools/gamedata/equip_registry.py", "data/itemdb.json"))
HAVE = all(os.path.exists(p) for p in (REG, CODE, ITEMDB, os.path.join(ROOT, "tools", "salesledger", "ledger.py")))
T0 = 1_800_000_000; H = 3600; D = 86400
CANARY = "CanaryExSeller42"


def sale(p, slots, up, seller, t, att=9, item="Work Gloves", so=True):
    r = {"i": item, "p": int(p), "q": 1, "s": seller, "t": t, "_o": 0, "x": {"ATT": att, "SLOTS": slots, "UP": up}, "src": "w1"}
    if so: r["so"] = True; r["ss"] = t
    return r


# the reviewer's finding J case: six 9 ATT Work Gloves, two exact versions
J = [sale(19e6, 0, 5, "seller-a", T0), sale(20e6, 0, 5, "seller-b", T0 + 600), sale(21e6, 0, 5, CANARY, T0 + 1200),
     sale(40e6, 2, 3, "seller-d", T0 + 1800), sale(41e6, 2, 3, "seller-e", T0 + 2400), sale(42e6, 2, 3, "seller-f", T0 + 3000)]


@unittest.skipUnless(HAVE, "needs data/itemdb.json, data/equip-registry.json, tools/gamedata/equip_registry.py and tools/salesledger")
class ExBuild(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import engine, exbuild
        from salesledger import ledger
        cls.E, cls.X, cls.L = engine, exbuild, ledger
        cls.reg = engine.Registry(REG, CODE)
        cls.itemdb = engine.load_itemdb(ITEMDB)

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="exbuild-"); self.addCleanup(shutil.rmtree, self.dir, True)

    def ingest(self, rows, world="Windia"):
        L = self.L.Ledger(self.dir, world, "synthetic-salt")
        now = max(r["t"] for r in rows) + 60
        for r in rows: L.see(r, now)
        L.finish(now)

    def build(self, now=T0 + D):
        return self.X.build_ex(self.dir, self.itemdb, self.reg, now)

    def summary(self):
        return {"at": 1, "rows": [{"item": "Work Gloves", "typ": 30500000, "lad": [[0, 1]], "n": 6},
                                  {"item": "Red Potion", "typ": 50, "n": 900}], "public": False}

    def test_exact_lines_survive_with_world_and_build_time(self):
        self.ingest(J)
        ex, doc = self.build()
        it = ex["Work Gloves"]
        self.assertEqual((it.get("w"), it.get("at"), it.get("sv"), it.get("rv")), ("Windia", T0 + D, 2, self.reg.version))
        est = sorted((ln["slots_left"], ln["estimate"]) for ln in it["lines"] if ln["exact"])
        self.assertEqual(est, [(0, 20e6), (2, 41e6)])
        pooled = it["stats"]["ATT"][0]
        self.assertEqual((pooled["value"], pooled["pooled"], pooled["estimate"]), (9, True, None))   # never the 30.5M middle
        self.assertNotIn(30.5e6, [ln.get("estimate") for ln in it["lines"]])

    def test_no_seller_ask_or_held_listing_in_ex(self):
        rows = J + [sale(1e6, 0, 5, "held-seller", T0 + 3500, so=False)]   # an open listing: never in the values
        self.ingest(rows)
        text = json.dumps(self.build()[0])
        for s in (CANARY, "seller-a", "held-seller", "synthetic-salt"): self.assertNotIn(s, text)
        for k in ('"ask', "cheapest", "sellers\""): self.assertNotIn(k, text)

    def test_ambiguous_long_chain_is_left_out(self):
        """a sale seen again 30 h later with nothing in between may be one sale re-read: count 'min' leaves it out"""
        rows = J[:3] + [sale(19e6, 0, 5, "seller-a", T0 + 30 * H)]
        self.ingest(rows)
        evs_best = self.L.read(self.dir, "Windia", count="best"); evs_min = self.L.read(self.dir, "Windia", count="min")
        self.assertEqual(len(evs_best) - len(evs_min), 1)
        ln = [x for x in self.build(T0 + 31 * H)[0]["Work Gloves"]["lines"] if x["slots_left"] == 0][0]
        self.assertEqual(ln["sales"], 3)

    def test_window_is_14_days(self):
        self.ingest(J)
        ex, _ = self.build(T0 + 20 * D)
        self.assertEqual(ex, {})

    def test_windia_only(self):
        self.ingest(J, "Zenith")
        with self.assertRaises(ValueError): self.X.build_ex(self.dir, self.itemdb, self.reg, T0 + D, world="Zenith")
        with self.assertRaises(self.X.NotBuilt): self.build()           # Zenith's sales never become Windia's values
        s = self.summary()
        self.assertEqual(self.X.attach(s, {"Work Gloves": {"sv": 2}}, world="Zenith"), s)
        self.assertIs(self.X.safe_attach(s, lambda: {"Work Gloves": {"sv": 2}}, world="Zenith", log=lambda m: None), s)

    def test_attach_touches_only_ex(self):
        self.ingest(J)
        ex, _ = self.build()
        s = self.summary(); before = copy.deepcopy(s)
        out = self.X.attach(s, ex)
        self.assertEqual(s, before)                                      # the input is not changed
        self.assertEqual(out["rows"][0]["ex"], ex["Work Gloves"])
        self.assertNotIn("ex", out["rows"][1])
        for r in out["rows"]: r.pop("ex", None)
        self.assertEqual(out, before)                                    # nothing else moved

    def test_fallback_leaves_the_summary_exactly_as_it_was(self):
        s = self.summary(); before = json.dumps(s, sort_keys=True); said = []
        def boom(): raise RuntimeError("planted")
        def no_reg(): return self.X.build_ex(self.dir, self.itemdb, None, T0 + D)[0]
        def no_ledger(): return self.X.build_ex(os.path.join(self.dir, "missing"), self.itemdb, self.reg, T0 + D)[0]
        for make in (boom, no_reg, no_ledger):
            out = self.X.safe_attach(s, make, log=said.append)
            self.assertEqual(json.dumps(out, sort_keys=True), before, make.__name__)
            self.assertNotIn("ex", json.dumps(out))
        self.assertTrue(all("not built" in m and "today's prices" in m for m in said), said)

    def test_torn_ledger_file_falls_back(self):
        self.ingest(J)
        seg = os.path.join(self.dir, "Windia", "2027-01", "2027-01-15")
        f = os.path.join(seg, sorted(os.listdir(seg))[0])
        with open(f, "a") as fh: fh.write("{torn\n")
        s = self.summary(); said = []
        out = self.X.safe_attach(s, lambda: self.build()[0], log=said.append)
        self.assertEqual(out, s); self.assertIn("not built", said[0])

    def test_requires_a_recent_reconciled_ledger(self):
        p = os.path.join(self.dir, "status.json")
        def st(**kw):
            d = {"schema": "ledger-compare/2", "at": T0, "result": "reconciled", "rows": [{"world": "Windia", "day": "2027-01-14", "state": "reconciled"}]}
            d.update(kw)
            with open(p, "w") as fh: json.dump(d, fh)
        st(); self.assertEqual(self.X.check_reconciled(p, T0 + H)["result"], "reconciled")
        for bad in ({"result": "discrepancy"}, {"result": "not_compared"}, {"schema": "ledger-compare/1"}, {"rows": []}):
            st(**bad)
            with self.assertRaises(self.X.NotBuilt): self.X.check_reconciled(p, T0 + H)
        st()
        with self.assertRaises(self.X.NotBuilt): self.X.check_reconciled(p, T0 + 37 * H)          # too old
        with self.assertRaises(self.X.NotBuilt): self.X.check_reconciled(p + ".missing", T0)

    def test_cli_end_to_end_and_fallback(self):
        import subprocess
        self.ingest(J)
        sp = os.path.join(self.dir, "summary.json")
        with open(sp, "w") as fh: json.dump(self.summary(), fh)
        args = [sys.executable, os.path.join(ROOT, "tools", "equipprice", "exbuild.py"), "--ledger", self.dir, "--itemdb", ITEMDB,
                "--registry", REG, "--registry-code", CODE, "--summary", sp, "--now", str(T0 + D)]
        r = subprocess.run(args + ["--out", sp + ".ok"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        with open(sp + ".ok") as fh: self.assertEqual(json.load(fh)["rows"][0].get("ex", {}).get("w"), "Windia")
        r = subprocess.run(args + ["--out", sp + ".held", "--require-reconciled", sp + ".nostatus"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        with open(sp + ".held") as fh: held = json.load(fh)
        with open(sp) as fh: self.assertEqual(held, json.load(fh))
        self.assertIn("not built", r.stdout)


if __name__ == "__main__":
    unittest.main()
