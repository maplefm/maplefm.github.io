"""Roll deals are held when their line disagrees with the board's own grade table (Nov 28 2026: Emerald Earrings
"+1 crit damage" deals against an 870K line while the grade table said 150K from 5 sales)."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import discord as dc
fails = 0
def ok(n, c):
    global fails
    print(("ok   " if c else "FAIL ") + n); fails += 0 if c else 1
lad = [["DEX", [["Clean", "sold", 7000, 11000, 8999, 40, 50, 1], ["Clean, +1 crit damage", "sold", 120000, 180000, 149999, 5, 9, 1]]]]
it = {"item": "Emerald Earrings", "typ": 8999, "lad": lad}
ok("870K line against a 150K grade from 5 sales is held", dc.line_held(it, {"grade": "+1 crit damage", "typ": 869999}))
ok("a line near the grade price posts", not dc.line_held(it, {"grade": "+1 crit damage", "typ": 160000}))
ok("a grade the table doesn't have posts", not dc.line_held(it, {"grade": "+2 crit damage", "typ": 900000}))
ok("a grade with under 3 sales can't hold anything", not dc.line_held({"lad": [["DEX", [["Clean, +1 crit damage", "sold", 1, 2, 100000, 2, 2, 1]]]]}, {"grade": "+1 crit damage", "typ": 900000}))
ok("no grade on the deal posts", not dc.line_held(it, {"typ": 900000}))
ok("broken ladder rows don't crash", not dc.line_held({"lad": [None, ["X"], ["X", [None, [1]]]]}, {"grade": "+1 crit damage", "typ": 5}))
sys.exit(1 if fails else 0)
