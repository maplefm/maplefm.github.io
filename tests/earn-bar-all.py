"""The all-time credit bar counts every scanner with a credit, also one whose credits are all from weeks paid in
mesos: bar = credits, pay unlocks at 500, no dollar balance. Made-up scanners only; real credits.py, pay.json and
item list. Run: python3 tests/earn-bar-all.py [path/to/credits.py]   (exit 1 on any failure)"""
import json, time, datetime, os, subprocess, sys, tempfile, zoneinfo
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
CR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(R, "tools", "credits.py")
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x))); fails += 0 if c else 1
db = json.load(open(os.path.join(R, "data", "itemdb.json"))); K = db["kinds"]
eq = [r[0] for r in db["items"] if isinstance(r[5], int) and str(K[r[5]]).startswith("Equip:") and len(r) > 7 and isinstance(r[7], dict) and (r[7].get("SLOTS") or 0) > 0][:15]
def week_start():
    """when the running pay week began: weeks[0] holds only reads since then, so the made-up ones never lie before it"""
    n = datetime.datetime.now(zoneinfo.ZoneInfo("America/New_York")); return int((n - datetime.timedelta(days=n.weekday())).replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
def run(per_day, oldday=None):
    d = tempfile.mkdtemp(); now, week = int(time.time()), week_start(); docs = []
    for k in range(1, 4):
        t = max(week, now - k * 86400)
        docs.append({"at": datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(), "src": "watcher-shop", "who": "Guest-abcd", "inbox": "abcd1234",
                     "rows": [{"s": "s%d_%d" % (k, s), "i": i, "p": 50000 + s, "q": 1, "t": max(week, t - 9), "r": "FM1", "c": 1, "x": {"SLOTS": 7, "UP": 0, "WDEF": 5}} for s in range(per_day) for i in eq]})
    json.dump(docs, open(d + "/inbox.json", "w")); json.dump({"cred": {"guest-abcd": {oldday: 1.0}}} if oldday else {}, open(d + "/led.json", "w"))
    json.dump({"tags": {"abcd": 1}}, open(d + "/earn.json", "w")); json.dump({}, open(d + "/none.json", "w"))
    p = subprocess.run([sys.executable, CR, d, d + "/out.json", os.path.join(R, "data", "pay.json"), os.path.join(R, "data", "itemdb.json"), d + "/none.json", d + "/led.json", d + "/none.json", d + "/none.json"],
                       env=dict(os.environ, EARNERS_JSON=d + "/earn.json", PYTHONPATH=os.path.join(R, "tools")), capture_output=True, text=True)
    if p.returncode: return None, p.stderr[-400:]
    o = json.load(open(d + "/out.json")); return o, ""
o, err = run(12)
ok("credits.py runs", o is not None, err)
if o:
    r = o["weeks"][0]["rows"][0]; b = o["balances"]
    ok("a scanner with only credits since pay moved to mesos: the bar counts them", r["bar"] == r["credits"] and r["credits"] >= 500, (r["credits"], r["bar"]))
    ok("... and pay unlocks at 500", r["unlocked"] is True, r)
    ok("... with a balance row but no dollar balance", len(b) == 1 and b[0]["earned"] == 0 and b[0]["owed"] == 0 and not b[0]["payable"], b)
o, err = run(4)
if o:
    r = o["weeks"][0]["rows"][0]
    ok("under 500, all since mesos: counted, still locked", r["bar"] == r["credits"] and r["credits"] < 500 and r["unlocked"] is False, (r["credits"], r["bar"], r["unlocked"]))
o, err = run(12, "2026-11-25")
if o:
    r = o["weeks"][0]["rows"][0]
    ok("with one older dollar-week credit: the bar adds it, as before", r["bar"] == r["credits"] + 1 and r["unlocked"] is True, (r["credits"], r["bar"]))
print(fails, "failed"); sys.exit(1 if fails else 0)
