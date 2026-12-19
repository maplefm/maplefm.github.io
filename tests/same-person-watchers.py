"""A person's second scanner is listed on their credits row even with nothing credited yet (Dec 2 2026).

dunmore re-downloaded FM Watcher: the new scanner (tag b2b2, named "dunmore") was linked to Discord, the credits sat on the
old one (b1b1). The Worker finds a signed-in scanner's row by the last four characters of the row's tag or of a name in
its "watchers", so the row has to list every scanner of the person, each ending in its tag.
Run: python3 tests/same-person-watchers.py"""
import datetime, json, os, subprocess, sys, tempfile
from zoneinfo import ZoneInfo
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
ET = ZoneInfo("America/Detroit"); fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails += 1
now = datetime.datetime.now(ET); wk = (now - datetime.timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
d = tempfile.mkdtemp()
json.dump({"kinds": ["Equip:Glove"], "items": [["Work Gloves", 1, 0, 0, 0, 0, 10, {"SLOTS": 5, "WDEF": 2}]]}, open(os.path.join(d, "itemdb.json"), "w"))
pay = json.load(open(os.path.join(ROOT, "data", "pay.json")))
pay.update({"same_person": {"b1b1": "dunmore", "b2b2": "dunmore"}, "unlock_verified": 0, "unpaid_tags": [], "direct_pay": []})
pay.pop("meso", None)
json.dump(pay, open(os.path.join(d, "pay.json"), "w"))
def doc(who, tag, at, rows): return {"who": who, "inbox": tag + "xxxx", "src": "watcher-shop", "at": datetime.datetime.fromtimestamp(at, ET).isoformat(), "rows": rows}
R = lambda s, i, p, t, **k: dict({"s": s, "i": i, "p": p, "q": 1, "t": t, "c": 3, "r": "FM2"}, **k)
t0 = int((wk + datetime.timedelta(hours=1)).timestamp()); docs = []
for k in range(12):
    s = "S%d" % k; t = t0 + k * 900
    docs.append(doc("dunmore-b1b1", "b1b1", t + 60, [R(s, "Work Gloves", 900000 + k, t), R(s, "Work Gloves", 900000 + k, t + 300, so=1)]))
    docs.append(doc("Other", "ccc3", t + 120, [R(s, "Work Gloves", 900000 + k, t + 30), R(s, "Work Gloves", 900000 + k, t + 320, so=1)]))
docs.append(doc("dunmore", "b2b2", t0 + 13 * 900, []))          # the fresh download: has checked in, nothing credited
for f, v in (("inbox.json", docs), ("links.json", {"b2b2": "dunmore"}), ("ledger.json", {})): json.dump(v, open(os.path.join(d, f), "w"))
json.dump({}, open(os.path.join(d, "payouts.json"), "w"))  # empty payout record: credits.py stops without one
out = os.path.join(d, "credits.json")
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "credits.py"), d, out, os.path.join(d, "pay.json"), os.path.join(d, "itemdb.json"), os.path.join(d, "links.json"), os.path.join(d, "ledger.json"), "", os.path.join(d, "payouts.json")], capture_output=True, text=True)
ok("credits.py runs", r.returncode == 0, r.stderr[-500:])
cur = next(w for w in json.load(open(out))["weeks"] if w["current"])
rows = [x for x in cur["rows"] if x["name"].lower() == "dunmore"]
ok("one row for the person", len(rows) == 1, [x["name"] for x in cur["rows"]])
row = rows[0] if rows else {}
ends = {str(w)[-4:] for w in row.get("watchers") or []}
ok("the row lists both scanners, each ending in its tag", ends == {"b1b1", "b2b2"}, row.get("watchers"))
ok("the credits are the old scanner's, counted once", row.get("credits", 0) > 0 and row.get("verified") == 12, (row.get("credits"), row.get("verified")))
other = next((x for x in cur["rows"] if x["name"].lower().startswith("other")), {})
ok("someone else's row lists only their own scanner", [str(w)[-4:] for w in other.get("watchers") or []] == ["ccc3"] and len(other["watchers"]) == 1, other.get("watchers"))
# the Worker's rowsFor, the same rule in Python: an account whose only scanner is the new one finds the row
tags = {"b2b2"}
hit = [x for x in cur["rows"] if str(x.get("tag") or "") in tags or any(str(w)[-4:] in tags for w in x.get("watchers") or [])]
ok("an account linked to the new scanner finds the row", hit == rows and len(hit) == 1, [x["name"] for x in hit])
sys.exit(1 if fails else 0)
