"""Synthetic tests for the sales ledger. No real seller, shop or scanner data."""
import gzip, json, os, shutil, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import ledger  # noqa: E402

T0 = 1_800_000_000; H = 3600; D = 86400
SALT = "test-salt"
CANARY = "CanaryLedgerSeller42"


def row(p=10_000_000, s="seller-a", t=T0, so=True, att=9, o=0, ss=None, i="Work Gloves", src="w1", q=1):
    r = {"i": i, "p": p, "q": q, "s": s, "t": t, "_o": o, "x": {"ATT": att, "SLOTS": 5, "UP": 0}, "src": src, "sh": "Shop " + s, "r": "FM 1"}
    if so: r["so"] = True; r["ss"] = ss or t
    return r


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(); self.L = ledger.Ledger(self.dir, "Windia", SALT)

    def tearDown(self): shutil.rmtree(self.dir)

    def ingest(self, rows, now=None, L=None):
        L = L or self.L
        for r in rows: L.see(r, now or max(x["t"] for x in rows))
        L.finish(now or max(x["t"] for x in rows))

    def events(self, **kw): return ledger.read(self.dir, "Windia", **kw)


class Identity(Base):
    def test_resent_sale_is_one_event(self):
        self.ingest([row(t=T0 + k * H) for k in range(30)])        # a sold slot resent for 29 hours, every hour
        ev = self.events(); self.assertEqual(len(ev), 1); self.assertEqual(ev[0]["n"], 30)

    def test_reread_posts_add_nothing(self):
        rows = [row(t=T0), row(t=T0 + H), row(s="b", t=T0 + 2 * H)]
        self.ingest(rows); first = self.events()
        L2 = ledger.Ledger(self.dir, "Windia", SALT)                   # the next pump pass rereads the same posts
        self.ingest(rows, L=L2); L3 = ledger.Ledger(self.dir, "Windia", SALT); self.ingest(rows, L=L3)
        self.assertEqual(self.events(), first)

    def test_reread_after_a_crash_before_state_saved(self):
        rows = [row(t=T0), row(s="b", t=T0 + H)]
        for r in rows: self.L.see(r, T0 + H)                           # wrote the day file, then "crashed" (no finish)
        L2 = ledger.Ledger(self.dir, "Windia", SALT); self.ingest(rows, L=L2)
        self.assertEqual(len(self.events()), 2)

    def test_same_seller_price_stats_relisted_is_two_sales(self):
        self.ingest([row(t=T0), row(t=T0 + 2 * H, so=False), row(t=T0 + 3 * H, ss=T0 + 3 * H)])
        self.assertEqual(len(self.events()), 2)

    def test_same_key_after_24h_quiet_is_a_new_sale(self):
        self.ingest([row(t=T0), row(t=T0 + 26 * H)])
        self.assertEqual(len(self.events()), 2)

    def test_two_identical_items_side_by_side_are_two_sales(self):
        self.ingest([row(t=T0, o=0), row(t=T0, o=1)])
        self.assertEqual(len(self.events()), 2)

    def test_different_stats_or_price_or_seller_are_different_sales(self):
        self.ingest([row(t=T0), row(t=T0, att=10), row(t=T0, p=10_000_001), row(t=T0, s="b")])
        self.assertEqual(len(self.events()), 4)

    def test_seller_spelling_is_one_seller(self):
        self.ingest([row(t=T0, s="Seller A"), row(t=T0 + H, s=" seller   a ")])
        self.assertEqual(len(self.events()), 1)

    def test_long_chain_is_kept_once_and_marked_uncertain(self):
        self.ingest([row(t=T0 + k * 20 * H) for k in range(4)], now=T0 + 5 * D)   # 60 h end to end, each gap 20 h
        ev = self.events(); self.assertEqual(len(ev), 1); self.assertTrue(ev[0]["span_over_24h"])

    def test_open_listings_are_not_sales(self):
        self.ingest([row(t=T0, so=False), row(t=T0 + H, so=False, s="b")])
        self.assertEqual(self.events(), [])

    def test_future_and_bad_rows_skipped(self):
        self.L.see(row(t=T0 + 10 * D), T0); self.L.see(dict(row(), t="x"), T0); self.L.see(dict(row(), i=""), T0)
        self.L.finish(T0); self.assertEqual(self.events(), []); self.assertEqual(self.L.stats["skipped"], 3)


class Storage(Base):
    def test_one_file_per_day_and_old_days_frozen(self):
        rows = [row(t=T0 + d * D, s=f"s{d}") for d in range(5)]
        self.ingest(rows, now=T0 + 5 * D)
        files = sorted(f for _, _, fs in os.walk(os.path.join(self.dir, "Windia")) for f in fs if ".jsonl" in f)
        self.assertEqual(len(files), 5)
        self.assertTrue(all(f.endswith(".gz") for f in files[:3]), files)
        idx = json.load(open(os.path.join(self.dir, "Windia", "index.json")))
        self.assertEqual(sum(d["events"] for d in idx["days"].values()), 5)
        self.assertEqual(len(self.events()), 5)

    def test_frozen_day_never_rewritten(self):
        self.ingest([row(t=T0, s="a")], now=T0 + 5 * D)
        p = [os.path.join(r, f) for r, _, fs in os.walk(self.dir) for f in fs if f.endswith(".gz")][0]
        before = open(p, "rb").read()
        L2 = ledger.Ledger(self.dir, "Windia", SALT); self.ingest([row(t=T0, s="a")], now=T0 + 6 * D, L=L2)
        self.assertEqual(open(p, "rb").read(), before)

    def test_retraction_hides_an_event(self):
        self.ingest([row(t=T0), row(t=T0, s="b")]); e = self.events()[0]["e"]
        self.L.retract(e, "misread price", T0 + H); self.L.finish(T0 + H)
        self.assertEqual(len(self.events()), 1)

    def test_range_read(self):
        self.ingest([row(t=T0 + d * D, s=f"s{d}") for d in range(5)], now=T0 + 5 * D)
        self.assertEqual(len(self.events(since=T0 + D, until=T0 + 3 * D)), 3)

    def test_needs_a_salt(self):
        with self.assertRaises(ValueError): ledger.Ledger(self.dir, "Windia", "")


class Privacy(Base):
    def test_no_names_shops_or_rooms_stored(self):
        self.ingest([row(t=T0, s=CANARY), row(t=T0, s=CANARY, so=False, p=5)])
        blob = b""
        for r, _, fs in os.walk(self.dir):
            for f in fs:
                b = open(os.path.join(r, f), "rb").read(); blob += gzip.decompress(b) if f.endswith(".gz") else b
        for bad in (CANARY.encode(), CANARY.lower().encode(), b"Shop ", b"FM 1"): self.assertNotIn(bad, blob)

    def test_worlds_kept_apart(self):
        Z = ledger.Ledger(self.dir, "Zenith", SALT)
        self.ingest([row(t=T0)]); self.ingest([row(t=T0, s="z")], L=Z)
        self.assertEqual(len(ledger.read(self.dir, "Windia")), 1); self.assertEqual(len(ledger.read(self.dir, "Zenith")), 1)


class EngineReads(Base):
    def test_engine_prices_from_the_ledger(self):
        sys.path.insert(0, os.path.join(HERE, "..", "..", "equipprice"))
        import engine
        self.ingest([row(t=T0 + k * H, s=f"s{k}", p=20_000_000 + k) for k in range(3)])
        db = {"Work Gloves": {"id": 1082000, "kind": "Glove", "base": {"WDEF": 6, "CRIT": 1, "SLOTS": 5}}}
        d = engine.build(self.events(), db, "Windia", T0 + 3 * H)
        v = [x for x in d["items"]["Work Gloves"]["stats"]["ATT"]["values"] if x["value"] == 9][0]
        self.assertEqual((v["basis"], v["sales"], v["sale_sellers"]), ("sold", 3, 3))


if __name__ == "__main__":
    unittest.main()
