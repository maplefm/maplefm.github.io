"""A scanner's day over the row limit keeps the newest rows and some of every item, not the first to arrive (Dec 7 2026:
the partner's day filled in two hours and the other 22 were dropped)."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
import inbox
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)
rows = {"b%d" % i: {"i": "Busy", "t": 1000 + i, **({"so": True} if i % 3 == 0 else {})} for i in range(900)}
rows.update({"rare%d" % i: {"i": "Rare", "t": i} for i in range(3)})
rows.update({"z%d" % i: {"i": "Busy", "w": "Zenith", "t": 10 + i} for i in range(20)})
got = inbox.trim_day(rows, 100, 8)
ok("cut to the limit", len(got) == 100, len(got))
ok("the newest row stays", "b899" in got)
ok("the oldest busy rows go", "b0" not in got and "b500" not in got)
ok("a rare item is never crowded out", all("rare%d" % i in got for i in range(3)))
ok("each world keeps its own copies", sum(r.get("w") == "Zenith" for r in got.values()) >= 8)
ok("same rows in, same rows out", list(got) == list(inbox.trim_day(dict(reversed(list(rows.items()))), 100, 8)))
ok("a day under the limit is untouched", inbox.trim_day(rows, 5000) is rows)
sys.exit(1 if fails else 0)
