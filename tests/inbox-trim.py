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
got = inbox.trim_day(rows, 100, (8, 8))
ok("cut to the limit", len(got) == 100, len(got))
ok("the newest row stays", "b899" in got)
ok("the oldest busy rows go", "b0" not in got and "b500" not in got)
ok("a rare item is never crowded out", all("rare%d" % i in got for i in range(3)))
ok("each world keeps its own copies", sum(r.get("w") == "Zenith" for r in got.values()) >= 8)
ok("same rows in, same rows out", list(got) == list(inbox.trim_day(dict(reversed(list(rows.items()))), 100, (8, 8))))
ok("a day under the limit is untouched", inbox.trim_day(rows, 5000) is rows)
# through merge: a past day that went over is cut to its sales; an ordinary scanner's past day stays whole
import datetime
now = datetime.datetime.now(datetime.timezone.utc); day = lambda n: (now - datetime.timedelta(days=n)).date().isoformat() + "|watcher-shop"
inbox.MAX_ROWS_DOC, inbox.OLD_ROWS_DOC = 300, 100
mk = lambda n: {"at": now.isoformat(), "rows": {str(i): {"i": "Busy", "t": i, "s": "a", "p": 1, "so": i % 2 == 0} for i in range(n)}}
st = inbox.merge({"slots0_cleaned": 1, "ids": {"busy": {"h": 1, "nm": "B", "docs": {day(0): mk(500), day(4): mk(500)}}, "calm": {"h": 1, "nm": "C", "docs": {day(4): mk(250)}}}}, [])
n = lambda w, d: len(st["ids"][w]["docs"][day(d)]["rows"])
ok("today keeps the full limit, a past day that went over the smaller one", (n("busy", 0), n("busy", 4)) == (300, 100), (n("busy", 0), n("busy", 4)))
ok("an ordinary scanner's past day stays whole", n("calm", 4) == 250, n("calm", 4))
ok("how many were sent is remembered", st["ids"]["busy"]["trim"][day(4)]["sent"] == 500)
old = st["ids"]["busy"]["docs"][day(4)]["rows"].values()
ok("a past day keeps sales before old listings", sum(bool(r["so"]) for r in old) == 99, sum(bool(r["so"]) for r in old))
st = inbox.merge(st, []); ok("a second pass changes nothing", (n("busy", 0), n("busy", 4), n("calm", 4)) == (300, 100, 250))
sys.exit(1 if fails else 0)
