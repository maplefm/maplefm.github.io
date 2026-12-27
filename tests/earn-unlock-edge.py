"""The all-time unlock at exactly 499, 500 and 501 credits, for an older scanner (credits from before pay moved to
mesos, which also carry dollars) and a newer one (credits only from meso weeks). 500 unlocks, 499 doesn't; credits,
earned and payable are kept apart. Made-up scanners only; real credits.py, pay.json and item list.
Run: python3 tests/earn-unlock-edge.py [path/to/credits.py]   (exit 1 on any failure)"""
import json, time, datetime, os, subprocess, sys, tempfile, zoneinfo
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
CR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(R, "tools", "credits.py")
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300])); fails += 0 if c else 1
db = json.load(open(os.path.join(R, "data", "itemdb.json"))); K = db["kinds"]
eq = [r[0] for r in db["items"] if isinstance(r[5], int) and str(K[r[5]]).startswith("Equip:") and len(r) > 7 and isinstance(r[7], dict) and (r[7].get("SLOTS") or 0) > 0][:1]
pay = json.load(open(os.path.join(R, "data", "pay.json")))
UNLOCK = int(pay.get("unlock_verified") or 0)
OLD_DAY, NEW_DAY = "2026-11-20", "2026-12-05"       # a dollar week, and a meso week older than the 12-day window
def week_start():
    """when the running pay week began: weeks[0] holds only reads since then, so the made-up ones never lie before it"""
    n = datetime.datetime.now(zoneinfo.ZoneInfo("America/New_York")); return int((n - datetime.timedelta(days=n.weekday())).replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
def run(old_credits, day):
    """one made-up scanner: old_credits on day in the ledger, plus one equipment read yesterday, or as the week began"""
    d = tempfile.mkdtemp(); week = week_start(); t = max(week, int(time.time()) - 86400)
    docs = [{"at": datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(), "src": "watcher-shop", "who": "Guest-abcd", "inbox": "abcd1111",
             "rows": [{"s": "seller1", "i": eq[0], "p": 50000, "q": 1, "t": max(week, t - 9), "r": "FM1", "c": 1, "x": {"SLOTS": 7, "UP": 0, "WDEF": 5}}]}]
    json.dump(docs, open(d + "/inbox.json", "w")); json.dump({"cred": {"guest-abcd": {day: old_credits}}}, open(d + "/led.json", "w"))
    json.dump({"tags": {"abcd": 1}}, open(d + "/earn.json", "w")); json.dump({}, open(d + "/none.json", "w"))
    p = subprocess.run([sys.executable, CR, d, d + "/out.json", os.path.join(R, "data", "pay.json"), os.path.join(R, "data", "itemdb.json"), d + "/none.json", d + "/led.json", d + "/none.json", d + "/none.json"],
                       env=dict(os.environ, EARNERS_JSON=d + "/earn.json", PYTHONPATH=os.path.join(R, "tools")), capture_output=True, text=True)
    if p.returncode: print(p.stderr[-500:]); return None, None
    o = json.load(open(d + "/out.json"))
    return o["weeks"][0]["rows"][0], o["balances"][0]
ok("pay.json's unlock line is 500", UNLOCK == 500, UNLOCK)
r0, _ = run(0, NEW_DAY); add = r0["credits"] if r0 else 0
ok("one read this week earns a known amount", r0 is not None and add > 0, r0)
for kind, day in (("older", OLD_DAY), ("newer", NEW_DAY)):
    for want in (UNLOCK - 1, UNLOCK, UNLOCK + 1):
        r, b = run(want - add, day)
        if r is None: ok("%s scanner at %d: credits.py runs" % (kind, want), False); continue
        ok("%s scanner at %d: bar %s" % (kind, want, b["bar"]), abs(b["bar"] - want) < 0.05 and abs(r["bar"] - want) < 0.05, (b["bar"], r["bar"]))
        ok("%s scanner at %d: %s" % (kind, want, "unlocked" if want >= UNLOCK else "locked"), b["unlocked"] is (want >= UNLOCK) and r["unlocked"] is (want >= UNLOCK), (b["unlocked"], r["unlocked"]))
        ok("%s scanner at %d: this week's credits are only this week's (%s)" % (kind, want, add), r["credits"] == add, r["credits"])
        ok("%s scanner at %d: this week pays only once unlocked" % (kind, want), (r["pays"] > 0) is (want >= UNLOCK), r["pays"])
        if kind == "older":
            ok("older scanner at %d: dollars earned on the old week whatever the unlock, payable only once unlocked and over the minimum" % want,
               b["earned"] > 0 and b["owed"] == b["earned"] and b["payable"] is (want >= UNLOCK and b["owed"] >= float(pay.get("min_payout") or 5)), b)
        else:
            ok("newer scanner at %d: no dollars earned or owed, never payable in dollars" % want, b["earned"] == 0 and b["owed"] == 0 and b["payable"] is False, b)
print(fails, "failed"); sys.exit(1 if fails else 0)
