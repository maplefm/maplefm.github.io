"""The replay never shows the engine the day it is scored on. Synthetic sales only."""
import os, shutil, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE)); sys.path.insert(0, os.path.join(HERE, "..", "..", "equipprice"))
import ledger, replay  # noqa: E402

D = 86400; T = 1_800_000_000 - (1_800_000_000 % D)
DB = {"Work Gloves": {"id": 1082000, "kind": "Glove", "base": {"WDEF": 6, "CRIT": 1, "SLOTS": 5}}}


def sale(t, p, s, att=9):
    return {"i": "Work Gloves", "p": p, "q": 1, "s": s, "t": t, "so": True, "ss": t, "_o": 0, "x": {"WDEF": 6, "CRIT": 1, "SLOTS": 0, "UP": 5, "ATT": att}}


class Replay(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(); L = ledger.Ledger(self.dir, "Windia", "salt")
        rows = [sale(T - k * 3600 * 7, 10_000_000, f"s{k % 3}") for k in range(1, 9)]       # before the cut: 10M
        rows += [sale(T + k * 3600, 20_000_000, f"n{k}") for k in range(1, 4)]                 # the next day: 20M
        rows += [sale(T + k * 3600, 1_000_000, f"m{k}", att=3) for k in range(1, 4)]          # a line never seen before
        for r in sorted(rows, key=lambda r: r["t"]): L.see(r, T + 2 * D)
        L.finish(T + 2 * D, freeze=False)
        self.events = ledger.read(self.dir, "Windia")

    def tearDown(self): shutil.rmtree(self.dir)

    def test_next_day_is_held_out(self):
        pairs, cov = replay.replay(self.events, DB, "Windia", [T])
        p = [x for x in pairs if x["kind_of_table"] == "exact line" and x["target"] == 20_000_000][0]
        self.assertEqual(p["engine"], 10_000_000)                 # priced only from before the cut
        self.assertAlmostEqual(replay.score(p["engine"], p["target"]), 0.5)

    def test_a_line_never_seen_before_is_counted_not_scored(self):
        pairs, cov = replay.replay(self.events, DB, "Windia", [T])
        self.assertEqual(cov["lines_without_estimate_by_reason"].get("never seen before"), 1)
        self.assertEqual(cov["next_day_sales"], 6); self.assertEqual(cov["next_day_sales_on_lines_with_estimate"], 3)


if __name__ == "__main__":
    unittest.main()
