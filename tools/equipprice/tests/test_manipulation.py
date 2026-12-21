"""Cycle 8 (thread 07): price manipulation protection in the exact-stat engine. Synthetic sellers only.
One vote per known seller: a few sellers reporting many sales cannot set an exact line's price, and a market that
rests mostly on one seller cannot be called high or moderate confidence. Unusual prices are never thrown away."""
import os, sys, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.dirname(HERE))
import engine  # noqa: E402
from test_engine import DB, NOW, H, row, vals  # noqa: E402


def honest(n, price, att=9):
    return [row(p=price + k, att=att, so=True, s=f"honest-{k}", t=NOW - (2 + k) * H, fs=NOW - (30 + k) * H) for k in range(n)]


def fakes(sellers, each, price, att=9):
    return [row(p=price + 10 * s + k, att=att, so=True, s=f"ring-{s}", t=NOW - (1 + k) * H, fs=NOW - (20 + 3 * s + k) * H)
            for s in range(sellers) for k in range(each)]


class Manipulation(unittest.TestCase):
    def test_two_sellers_many_sales_cannot_inflate(self):
        v = vals(engine.build(honest(3, 10_000_000) + fakes(2, 4, 30_000_000), DB, "T", NOW))[9]
        self.assertEqual(v["basis"], "sold")
        self.assertLess(abs(v["estimate"] - 10_000_000), 0.1 * 10_000_000, f"2 sellers x 4 sales moved the price to {v['estimate']}")

    def test_two_sellers_many_sales_cannot_suppress(self):
        v = vals(engine.build(honest(3, 10_000_000) + fakes(2, 4, 3_000_000), DB, "T", NOW))[9]
        self.assertLess(abs(v["estimate"] - 10_000_000), 0.1 * 10_000_000, f"2 sellers x 4 sales pushed the price to {v['estimate']}")

    def test_genuine_rare_high_price_is_kept(self):
        v = vals(engine.build(honest(3, 80_000_000, att=14), DB, "T", NOW), k="ATT")[14]
        self.assertEqual(v["basis"], "sold"); self.assertEqual(v["estimate"], 80_000_001)

    def test_one_dominant_seller_is_not_high_confidence(self):
        rows = honest(4, 10_000_000) + fakes(1, 6, 10_000_000)
        v = vals(engine.build(rows, DB, "T", NOW))[9]
        self.assertIn(v["confidence"], ("limited", "insufficient evidence"), f"60% of sales from one seller got {v['confidence']}")

    def test_unnamed_sales_never_vote(self):
        rows = honest(3, 10_000_000) + [row(p=40_000_000 + k, att=9, so=True, s="", t=NOW - H, fs=NOW - (5 + k) * H) for k in range(5)]
        v = vals(engine.build(rows, DB, "T", NOW))[9]
        self.assertLess(abs(v["estimate"] - 10_000_000), 0.1 * 10_000_000)


if __name__ == "__main__":
    unittest.main()
