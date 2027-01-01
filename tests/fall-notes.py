"""The Turkey and Moon Bunny pages: both events are over, and their items expire on January 6, 2027, 12:00 AM UTC (Nexon's
notes). The words turn from "expire" to "expired" by themselves at the first build after that. Builds the module's text with
the clock set to each side of the moment.  Run: python3 tests/fall-notes.py"""
import datetime, importlib, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
import worldpages
fails = []
def ok(n, c, note=""):
    print(("ok   " if c else "FAIL ") + n + (" | " + str(note) if note and not c else "")); c or fails.append(n)
REAL = datetime.datetime
def at(*t):
    """both notes as a build started at this moment (UTC) writes them"""
    class Clock(REAL):
        @classmethod
        def now(cls, tz=None): return REAL(*t, tzinfo=datetime.timezone.utc).astimezone(tz)
    datetime.datetime = Clock
    try: w = importlib.reload(worldpages).ONLY_WHERE
    finally: datetime.datetime = REAL
    return w["Turkey"], w["Moon Bunny"]
for when, t in (("today", (2026, 12, 27, 10, 29)), ("a second before", (2027, 1, 5, 23, 59, 59))):
    for n, s in zip(("Turkey", "Moon Bunny"), at(*t)): ok(f"{when}, {n}: the items expire, with the hour", "expire on January 6, 2027, at 12:00 AM UTC" in s and "expired" not in s, s)
for when, t in (("at the moment", (2027, 1, 6)), ("the build of January 6, 10:29 UTC", (2027, 1, 6, 10, 29)), ("a year on", (2028, 1, 1))):
    for n, s in zip(("Turkey", "Moon Bunny"), at(*t)): ok(f"{when}, {n}: the items expired", "expired on January 6, 2027" in s and "expire on" not in s, s)
T, B = at(2026, 12, 27)
ok("both pages say when the event ran and that it is over", "from November 18 to December 8, 2026 and is over" in T and "from November 18 to December 9, 2026 and is over" in B)
ok("nothing says turkeys still appear", "every hour" not in T and "appear" not in T, T)
ok("it is the Moon Bunny that gives no EXP, not the party quest", "The Moon Bunny itself gives no EXP" in B, B)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
