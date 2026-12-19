"""Nov 30 2026 payout audit fixes, run through tools/credits.py on made-up scans:
1. Hover pay is for equipment only: from pay.json hover_equip_from on, only the first real read of an equip with
   slots (its slots and a stat) earns; a scroll's success rate or a potion earns nothing. Before that date, as before.
2. pay.json same_person joins scanner tags the owner confirmed are one person: one name, and they never verify each other.
Run: python3 tests/pay-fixes.py"""
import datetime, json, os, subprocess, sys, tempfile
from zoneinfo import ZoneInfo
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
ET = ZoneInfo("America/Detroit"); fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails += 1
def ts(s): return int(datetime.datetime.fromisoformat(s).replace(tzinfo=ET).timestamp())
d = tempfile.mkdtemp()
db = {"kinds": ["Equip:Glove", "Use:Scroll"], "items": [["Work Gloves", 1, 0, 0, 0, 0, 10, {"SLOTS": 5, "WDEF": 2}], ["Scroll for Gloves for ATT 60%", 2, 0, 0, 0, 1, 10, {}]]}
json.dump(db, open(os.path.join(d, "itemdb.json"), "w"))
pay = json.load(open(os.path.join(ROOT, "data", "pay.json")))
pay.update({"same_person": {"aaa1": "Vanni", "bbb2": "Vanni"}, "hover_equip_from": "2026-11-30", "hover_credit": 2, "hover_min_price": 10000, "unpaid_tags": ["7dae"], "direct_pay": []})
json.dump(pay, open(os.path.join(d, "pay.json"), "w"))
def doc(who, tag, at, rows): return {"who": who, "inbox": tag + "xxxx", "src": "watcher-shop", "at": datetime.datetime.fromtimestamp(at, ET).isoformat(), "rows": rows}
R = lambda s, i, p, t, **k: dict({"s": s, "i": i, "p": p, "q": 1, "t": t, "c": 3, "r": "FM2"}, **k)
before, after = ts("2026-11-28T12:00:00"), ts("2026-11-30T12:00:00")
docs = [
    # before the date: a scroll hover still earns, as it did
    doc("A", "aaa1", before + 60, [R("S1", "Scroll for Gloves for ATT 60%", 50000, before, x={"SUCCESS": 60})]),
    # after: a scroll hover, a partial equip read, and a real equip read
    doc("A", "aaa1", after + 60, [R("S2", "Scroll for Gloves for ATT 60%", 50000, after, x={"SUCCESS": 60}),
                                  R("S3", "Work Gloves", 900000, after, x={"ATT": 3}),
                                  R("S4", "Work Gloves", 800000, after, x={"SLOTS": 0, "UP": 5, "ATT": 5})]),
    # a sale A caught, seen only by A's second scanner B: same person, so it stays unverified
    doc("A", "aaa1", after + 700, [R("S5", "Work Gloves", 700000, after + 600), R("S5", "Work Gloves", 700000, after + 650, so=1)]),
    doc("B", "bbb2", after + 900, [R("S5", "Work Gloves", 700000, after + 800, so=1)]),
]
json.dump(docs, open(os.path.join(d, "inbox.json"), "w")); json.dump({}, open(os.path.join(d, "links.json"), "w")); json.dump({}, open(os.path.join(d, "ledger.json"), "w"))
json.dump({}, open(os.path.join(d, "none2.json"), "w"))  # empty payout record: credits.py stops without one
out = os.path.join(d, "credits.json")
# credits.json lists only this week and last, so credits.py runs as if it were Dec 2 2026: the weeks checked below stay in it
clock = os.path.join(d, "at_dec2.py")
open(clock, "w").write("""import datetime, runpy, sys
class At(datetime.datetime):
    @classmethod
    def now(cls, tz=None): return cls.fromtimestamp(%d, tz)
datetime.datetime = At; sys.argv = sys.argv[1:]; runpy.run_path(sys.argv[0], run_name="__main__")
""" % ts("2026-12-02T12:00:00"))
r = subprocess.run([sys.executable, clock, os.path.join(ROOT, "tools", "credits.py"), d, out, os.path.join(d, "pay.json"), os.path.join(d, "itemdb.json"), os.path.join(d, "links.json"), os.path.join(d, "ledger.json"), os.path.join(d, "none.json"), os.path.join(d, "none2.json")], capture_output=True, text=True)
ok("credits.py runs", r.returncode == 0, r.stderr[-400:])
c = json.load(open(out)); rows = {x["name"]: x for w in c["weeks"] for x in w["rows"] if w["start"] == "2026-11-30"}
old = {x["name"]: x for w in c["weeks"] for x in w["rows"] if w["start"] == "2026-11-23"}
ok("two tags confirmed as one person show as one name", "Vanni" in rows and "A" not in rows and "B" not in rows, list(rows))
v = rows.get("Vanni", {})
ok("after the date only the real equipment read earns a hover", v.get("hovers") == 1, v.get("hovers"))
ok("one person's second scanner doesn't verify their own sale", v.get("verified") == 0 and v.get("self") == 1, (v.get("verified"), v.get("self")))
ok("before the date a scroll hover still counts as it did", (old.get("Vanni") or {}).get("hovers") == 1, old)
sys.exit(1 if fails else 0)
