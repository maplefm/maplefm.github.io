"""Daily report: identical copies in one shop are separate items (finding O, Dec 21 2026).

Three copies of one item at one price in one shop (_o 0, 1, 2) are three observations; the same copy seen again
in a later scan within the hour is still one. Synthetic seller names only. Runs tools/report.py's reading part
on a throwaway data folder.
"""
import json, os, sys, tempfile, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = open(os.path.join(ROOT, "tools", "report.py"), encoding="utf-8").read()
CUT = SRC.index("# ---- each item's price per day")

def obs_for(scans):
    with tempfile.TemporaryDirectory() as d:
        json.dump({"scans": scans}, open(os.path.join(d, "inbox.json"), "w"))
        db = os.path.join(d, "db.json")
        json.dump({"items": [["Steel Slain", 1472030, 0, 0, 0]]}, open(db, "w"))
        argv = sys.argv
        sys.argv = ["report.py", d, db, os.path.join(d, "out.json")]
        try:
            g = {"__name__": "report_reader", "__file__": os.path.join(ROOT, "tools", "report.py")}
            exec(compile(SRC[:CUT], "report.py", "exec"), g)
        finally:
            sys.argv = argv
        return g["obs"].get("Steel Slain", [])

at = datetime.datetime(2026, 12, 21, 15, 0, tzinfo=datetime.timezone.utc)
iso = lambda m: (at + datetime.timedelta(minutes=m)).isoformat()
row = lambda o, **k: dict({"s": "SynthShop", "i": "Steel Slain", "p": 1900000, "q": 1, "_o": o}, **k)
fails = 0
def check(name, got, want):
    global fails
    ok = got == want
    fails += not ok
    print(("ok   " if ok else "FAIL ") + "%s: %s (want %s)" % (name, got, want))

check("three copies at one price in one shop", len(obs_for([{"at": iso(0), "rows": [row(0), row(1), row(2)]}])), 3)
check("the same three copies seen again 10 minutes later",
      len(obs_for([{"at": iso(0), "rows": [row(0), row(1), row(2)]}, {"at": iso(10), "rows": [row(0), row(1), row(2)]}])), 3)
check("one copy, no _o (older rows)", len(obs_for([{"at": iso(0), "rows": [{"s": "SynthShop", "i": "Steel Slain", "p": 1900000}]}])), 1)
check("two copies, one sold", sorted(o[2] for o in obs_for([{"at": iso(0), "rows": [row(0), row(1, so=1)]}])), [False, True])
# the report names the seller of the biggest sale, so a name the stream reader wasn't sure of stays out (row flag su)
check("a sale's seller, the second name not read for certain", [o[4] for o in obs_for([{"at": iso(0), "rows": [row(0, so=1), row(1, s="SynthMisread", so=1, su=1)]}])], ["SynthShop", ""])
sys.exit(1 if fails else 0)
