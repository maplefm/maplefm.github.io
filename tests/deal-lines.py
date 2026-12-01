"""Mega Deals on failed-scroll copies (Nov 30 2026): Emerald Earrings and Work Gloves with "1 of 5 slots used, 0 passed"
posted at 33K and 30K against 75K and 48K lines, while the board's grade table had those copies at 8K and 7K. The
line check never matched the two names. Run: python3 tests/deal-lines.py"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
from discord import line_held
fails = 0
def ok(n, c, x=None):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x))); fails += 0 if c else 1
ee = {"item": "Emerald Earrings", "lad": [["LUK", [["Clean", "sold", 8999, 10999, 9999, 184, 81, 1], ["Clean, +1 Crit Damage", "sold", 139999, 150000, 149999, 19, 23, 0], ["Slots used, no gain", "sold", 5721, 9743, 7999, 18, 29, 0]]]]}
ok("a failed copy's 75K line is held against the table's 8K", line_held(ee, {"grade": "1 of 5 slots used, 0 passed, +0 LUK", "typ": 74999}))
ok("a fair failed-copy line still posts", not line_held(ee, {"grade": "1 of 5 slots used, 0 passed", "typ": 9000}))
ok("a base-stats line is checked against Clean", line_held(ee, {"grade": "clean, base stats", "typ": 30000}) and not line_held(ee, {"grade": "clean, base stats", "typ": 11000}))
ok("the crit line check still works", line_held(ee, {"grade": "clean, +1 crit damage", "typ": 870000}) and not line_held(ee, {"grade": "clean, +1 crit damage", "typ": 160000}))
sys.exit(1 if fails else 0)
