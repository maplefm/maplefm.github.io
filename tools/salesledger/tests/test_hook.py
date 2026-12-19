"""The pump hook: off by default, feeds only new posts, rebuilds its cache, logs counts only. Synthetic data."""
import contextlib, io, os, shutil, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(os.path.dirname(HERE)))
from salesledger import hook, ledger  # noqa: E402

T0 = 1_800_000_000
CANARY = "CanaryHookSeller77"


def row(s="a", t=T0, p=10_000_000, so=True, w=None):
    r = {"i": "Work Gloves", "p": p, "q": 1, "s": s, "t": t, "_o": 0, "x": {"ATT": 10, "SLOTS": 5}, "fs": t}
    if so: r["so"] = True; r["ss"] = t
    if w: r["w"] = w
    return r


class Hook(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        for k in ("SALES_LEDGER_DIR", "SALES_LEDGER_SALT"): os.environ.pop(k, None)

    def tearDown(self): shutil.rmtree(self.dir)

    def run_pass(self, posts, now):
        H = hook.PumpHook(self.dir, "salt", now)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            for h, arr, rows in posts:
                for r in rows: H.see(h, arr, r, now)
            H.finish(now)
        return H, buf.getvalue()

    def test_off_unless_both_settings_are_present(self):
        self.assertIsNone(hook.from_env())
        os.environ["SALES_LEDGER_DIR"] = self.dir; self.assertIsNone(hook.from_env())
        os.environ["SALES_LEDGER_SALT"] = "x"; self.assertIsNotNone(hook.from_env())

    def test_posts_already_read_are_not_fed_again(self):
        posts = [("h1", T0, [row("a"), row("b")])]
        H1, _ = self.run_pass(posts, T0 + 60)
        H2, _ = self.run_pass(posts + [("h1", T0 + 600, [row("c", t=T0 + 600)])], T0 + 660)
        self.assertEqual((H1.fed, H2.fed, H2.skipped_old), (2, 1, 2))
        self.assertEqual(len(ledger.read(self.dir, "Windia")), 3)

    def test_post_without_arrival_time_is_fed_and_not_double_counted(self):
        self.run_pass([("h1", 0, [row("a")])], T0 + 60); self.run_pass([("h1", 0, [row("a")])], T0 + 120)
        self.assertEqual(len(ledger.read(self.dir, "Windia")), 1)

    def test_worlds_go_to_their_own_ledger(self):
        self.run_pass([("h1", T0, [row("a"), row("z", w="Zenith"), row("q", w="Nowhere")])], T0 + 60)
        self.assertEqual((len(ledger.read(self.dir, "Windia")), len(ledger.read(self.dir, "Zenith"))), (2, 1))

    def test_fresh_runner_rebuilds_the_cache_and_counts_nothing_twice(self):
        self.run_pass([("h1", T0, [row("a")])], T0 + 60)
        os.remove(os.path.join(self.dir, "Windia", "state.sqlite")); os.remove(os.path.join(self.dir, "marks.json"))
        H, _ = self.run_pass([("h1", T0, [row("a")]), ("h1", T0 + 600, [row("a", t=T0 + 600)])], T0 + 660)
        evs = ledger.read(self.dir, "Windia")
        self.assertEqual((len(evs), evs[0]["n"]), (1, 2))

    def test_log_line_has_counts_only(self):
        _, out = self.run_pass([("h1", T0, [row(CANARY)])], T0 + 60)
        self.assertNotIn(CANARY, out); self.assertNotIn("Work Gloves", out); self.assertNotIn("10000000", out)
        self.assertRegex(out.strip(), r"^sales ledger: \d+ rows fed, \d+ new sales, \d+ rows from posts already read$")


if __name__ == "__main__":
    unittest.main()
