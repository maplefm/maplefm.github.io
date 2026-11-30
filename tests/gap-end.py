"""The 1.5x gap-hour pay ended Nov 30 2026 (pay.json gap_until): nothing earned from that Monday on is multiplied,
weeks before keep what they earned, and the Earn page's rules stop showing the 1.5x line.
Run: python3 tests/gap-end.py"""
import datetime, importlib.util, json, os, sys
from zoneinfo import ZoneInfo
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
spec = importlib.util.spec_from_file_location("credits", os.path.join(ROOT, "tools", "credits.py")); C = importlib.util.module_from_spec(spec); spec.loader.exec_module(C)
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails += 1
pay = json.load(open(os.path.join(ROOT, "data", "pay.json")))
ok("pay.json ends the gap pay on Nov 30 2026", pay.get("gap_until") == "2026-11-30", pay.get("gap_until"))
ET = ZoneInfo("America/Detroit")
ts = lambda s: int(datetime.datetime.fromisoformat(s).replace(tzinfo=ET).timestamp())
C.GAP_MULT, C.GAP_FROM, C.GAP_MIN, C.GAP_UNTIL = 1.5, ts("2026-10-28"), 5, ts("2026-11-30")
C.KEYSPOT["k"] = ("FM3", 7); C.GAPS["3|7"] = [7] * 24
ok("a gap hour before Nov 30 still counts", C.is_gap("k", ts("2026-11-29T23:00:00")))
ok("from Nov 30 00:00 Eastern it doesn't", not C.is_gap("k", ts("2026-11-30T00:00:00")) and not C.is_gap("k", ts("2026-12-03T04:00:00")))
src = open(os.path.join(ROOT, "tools", "credits.py")).read()
ok("the page's rules show 1x once it has ended", "GAP_MULT if not (GAP_UNTIL and" in src)
sys.exit(1 if fails else 0)
