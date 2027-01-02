"""Earn in mesos (Nov 30 2026), through tools/credits.py on made-up scans:
1. Weeks from pay.json meso.from use the meso rate and weekly most (in dollar terms, turned into mesos on the server).
2. Those weeks never add to the dollar balance; the week before still does, at the old rate.
4. meso.to is the last paid day: a week after it keeps its credits and pays 0, never the dollar rate; its own week still pays.
3. From meso.earners_from, only scanners on the Worker's /public/earners list (EARNERS_JSON) earn; the rest earn 0.
Run: python3 tests/meso-credits.py"""
import datetime, json, os, subprocess, sys, tempfile
from zoneinfo import ZoneInfo
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
ET = ZoneInfo("America/Detroit"); fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails += 1
now = datetime.datetime.now(ET); this_wk = (now - datetime.timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
last_wk = this_wk - datetime.timedelta(days=7)
d = tempfile.mkdtemp()
db = {"kinds": ["Equip:Glove"], "items": [["Work Gloves", 1, 0, 0, 0, 0, 10, {"SLOTS": 5, "WDEF": 2}]]}
json.dump(db, open(os.path.join(d, "itemdb.json"), "w"))
pay = json.load(open(os.path.join(ROOT, "data", "pay.json")))
pay.update({"same_person": {}, "unlock_verified": 0, "unpaid_tags": [], "direct_pay": [],
            "meso": {"from": this_wk.date().isoformat(), "rate_per_100": 0.25, "weekly_cap": 25, "earners_from": this_wk.date().isoformat()}})
json.dump(pay, open(os.path.join(d, "pay.json"), "w"))
def doc(who, tag, at, rows): return {"who": who, "inbox": tag + "xxxx", "src": "watcher-shop", "at": datetime.datetime.fromtimestamp(at, ET).isoformat(), "rows": rows}
R = lambda s, i, p, t, **k: dict({"s": s, "i": i, "p": p, "q": 1, "t": t, "c": 3, "r": "FM2"}, **k)
docs = []
for wk in (last_wk, this_wk):
    t0 = int((wk + datetime.timedelta(hours=12)).timestamp())
    for k in range(40):   # 40 sales each seen by both A and C: verified for both
        s = "S%d" % k; t = t0 + k * 900
        docs.append(doc("A", "aaa1", t + 60, [R(s, "Work Gloves", 900000 + k, t), R(s, "Work Gloves", 900000 + k, t + 300, so=1)]))
        docs.append(doc("C", "ccc3", t + 120, [R(s, "Work Gloves", 900000 + k, t + 30), R(s, "Work Gloves", 900000 + k, t + 320, so=1)]))
json.dump(docs, open(os.path.join(d, "inbox.json"), "w")); json.dump({}, open(os.path.join(d, "links.json"), "w")); json.dump({}, open(os.path.join(d, "ledger.json"), "w"))
json.dump({"from": this_wk.date().isoformat(), "tags": {"aaa1": True}}, open(os.path.join(d, "earners.json"), "w"))   # the Worker sends true, no names (Dec 21 2026)
out = os.path.join(d, "credits.json")
env = dict(os.environ, EARNERS_JSON=os.path.join(d, "earners.json"))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "credits.py"), d, out, os.path.join(d, "pay.json"), os.path.join(d, "itemdb.json"), os.path.join(d, "links.json"), os.path.join(d, "ledger.json"), "", os.path.join(d, "payouts.json")], capture_output=True, text=True, env=env)
ok("credits.py runs", r.returncode == 0, r.stderr[-500:])
c = json.load(open(out))
cur = next(w for w in c["weeks"] if w["current"]); old = next(w for w in c["weeks"] if not w["current"])
ok("the meso week says so and uses the meso rate and most", cur["math"].get("mesos") and cur["math"]["rate_per_100"] == 0.25 and cur["math"]["weekly_cap"] == 25, cur["math"])
ok("the week before stays in dollars at the old rate", not old["math"].get("mesos") and old["math"]["rate_per_100"] == pay["rate_per_100"], old["math"])
a = {x["name"].upper(): x for x in cur["rows"]}
ok("a set-up scanner earns in the meso week", (a.get("A") or {}).get("pays", 0) > 0 and (a.get("A") or {}).get("setup") is True, a.get("A"))
ok("a scanner that isn't set up earns nothing from earners_from", (a.get("C") or {}).get("pays") == 0 and (a.get("C") or {}).get("setup") is False, a.get("C"))
cr = (a.get("A") or {}).get("credits", 0)
ok("meso week pay is credits x 0.25 per 100, at most 25", abs((a.get("A") or {}).get("pays", 0) - min(25, cr / 100 * 0.25)) < 0.02, (cr, (a.get("A") or {}).get("pays")))
b = {x["name"]: x for x in c["balances"]}
oa = {x["name"]: x for x in old["rows"]}.get("A") or {}
ok("the dollar balance counts only the week before", abs((b.get("A") or {}).get("earned", 0) - oa.get("pays", -1)) < 0.05, ((b.get("A") or {}).get("earned"), oa.get("pays")))
# the last paid day: the same scans, run again with the day set to last week's Sunday, then to this week's
def again(**m):
    p2 = json.loads(json.dumps(pay)); p2["meso"].update(m); json.dump(p2, open(os.path.join(d, "pay.json"), "w")); json.dump({}, open(os.path.join(d, "ledger.json"), "w"))
    q = subprocess.run(r.args, capture_output=True, text=True, env=env); ok("credits.py runs with " + str(m), q.returncode == 0, q.stderr[-500:]); return json.load(open(out))
DAY = datetime.timedelta(days=1); iso = lambda x: x.date().isoformat()
def rows(c, now_): return {x["name"].upper(): x for w in c["weeks"] if bool(w["current"]) == now_ for x in w["rows"]}
z = again(**{"from": iso(last_wk), "earners_from": iso(last_wk), "to": iso(this_wk - DAY)}); zc, zo = rows(z, True)["A"], rows(z, False)["A"]
ok("a week after the last paid day keeps its credits and pays nothing", zc["credits"] == cr and cr > 0 and zc["pays"] == 0 and zc["uncapped"] == 0 and not zc["capped"], zc)
ok("... it stays a meso week, at rate 0, and adds nothing to the dollar balance", all(w["math"]["mesos"] and w["math"]["paying"] == 0 and w["math"]["rate_per_100"] == 0 for w in z["weeks"] if w["current"]) and not {x["name"]: x for x in z["balances"]}.get("A", {}).get("earned"), z["balances"])
ok("... and the last paid week itself still pays in full", zo["pays"] > 0 and abs(zo["pays"] - min(25, zo["credits"] / 100 * 0.25)) < 0.02, zo)
y = again(to=iso(this_wk + 6 * DAY)); ok("a last day this Sunday changes nothing this week", y["weeks"] == c["weeks"] and y["balances"] == c["balances"])
sys.exit(1 if fails else 0)
