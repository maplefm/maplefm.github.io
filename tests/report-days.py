"""Market report: a saved day is never replaced by one with fewer sales (Dec 2026).

A later run can read fewer of a day's rows than the run that saved it. A saved day is now replaced only by a run that
counts at least as many sales; a day never saved before is still worked out.

Checks, on synthetic shops (no real sellers), two runs with the same saved report:
1. A day 10 days back whose rows are nearly gone keeps its saved sales, volume, day page and item price.
2. The same for a day 6 days back, and for a day 2 days back that lost half its rows.
3. A day 3 days back that gained rows is worked out again.
4. A day 8 days back that was never saved is worked out on the second run.
4b. A day saved after it ended that suddenly counts 1.5 times its saved sales or more (rows in two files) stays as saved.
4c. A day saved before it ended (a missed night) is worked out again however much it grew.
4d. Kept day pages, and older pages no run touches, name no weapons or armor in their gainers and losers.
5. The Month range adds up the kept days.
6. Planted faults, each caught: every day worked out again (the old code); no double-count guard; the guard also on days
   saved before they ended; kept pages not filtered; a kept day's volume per item replaced.
7. tools/reportdays.py, the daily check: quiet on a good run, red on the old code's run and on a vanished day.
Run: python3 tests/report-days.py   (exit 1 on any failure)"""
import sys, os, json, tempfile, shutil, subprocess, datetime
from zoneinfo import ZoneInfo

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)

ET = ZoneInfo("America/New_York")
DB = os.path.join(ROOT, "data", "itemdb.json")
ORE = "Iron Ore"
ok("test item exists in the item list", ORE in {r[0] for r in json.load(open(DB, encoding="utf-8"))["items"]})

def day(ago): return (datetime.datetime.now(ET).date() - datetime.timedelta(days=ago)).isoformat()
def noon(ago):
    d = datetime.date.fromisoformat(day(ago))
    return datetime.datetime(d.year, d.month, d.day, 12, 0, tzinfo=ET).timestamp()

def doc(ago, n, price):
    """n shops each selling one ore at price, plus n asking"""
    t = noon(ago)
    rows = [{"s": "Shop%03d" % i, "i": ORE, "p": price, "q": 1, "t": t + i * 30, "so": True, "_o": 0} for i in range(n)]
    rows += [{"s": "Ask%03d" % i, "i": ORE, "p": price, "q": 1, "t": t + i * 30, "so": False, "_o": 0} for i in range(n)]
    return {"at": datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(), "src": "watcher-shop", "who": "Tester", "inbox": "aaaa", "rows": rows}

FIRST = {11: 20, 10: 40, 9: 40, 7: 40, 6: 40, 5: 40, 4: 40, 3: 30, 2: 40, 1: 40}            # day 8 not saved on the first run
SECOND = {11: 40, 10: 2, 9: 40, 8: 30, 7: 40, 6: 2, 5: 40, 4: 40, 3: 40, 2: 20, 1: 40}       # days 10 and 6 nearly gone, 2 halved, 3 grew
PRICE = {a: 100 + a for a in range(12)}
SWORD = {"item": "Test Sword", "cat": "Weapon", "chg": 0.5, "price": 150, "was": 100, "seen": 30}
ORE_UP = {"item": ORE, "cat": "Commodity", "chg": 0.2, "price": 120, "was": 100, "seen": 30}

def between(out):
    """after the first run: day 11 was saved before it ended (the night after was missed), and two day pages, one kept
    and one older than any run touches, name a weapon among the gainers"""
    st = os.path.join(os.path.dirname(out), "report-store.json")
    s = json.load(open(st)); d = day(11)
    s["saved"][d] = int((datetime.datetime.fromisoformat(d) + datetime.timedelta(hours=20)).replace(tzinfo=ET).timestamp())
    json.dump(s, open(st, "w"))
    r = json.load(open(out))
    r["days"][day(10)]["gainers"] = [SWORD, ORE_UP]
    r["days"][day(30)] = dict(r["days"][day(9)], day=day(30), gainers=[SWORD, ORE_UP], losers=[dict(SWORD, chg=-0.5)])
    json.dump(r, open(out, "w"))
board = {"rows": [{"item": ORE, "kind": "sale", "typ": 100, "salesN": 20, "conf": "watched", "flags": []}]}

def run(tools_dir, work):
    data = os.path.join(work, "data"); out = os.path.join(work, "out", "report.json")
    os.makedirs(data, exist_ok=True); os.makedirs(os.path.dirname(out), exist_ok=True)
    json.dump(board, open(os.path.join(data, "summary.json"), "w"))
    reps = []
    for spec in (FIRST, SECOND):
        json.dump([doc(a, n, PRICE[a]) for a, n in spec.items()], open(os.path.join(data, "watcher.json"), "w"))
        # second run: day 5's rows also turn up in a second file, so the old code would count them twice
        json.dump([doc(5, 40, PRICE[5])] if spec is SECOND else [], open(os.path.join(data, "watcher-2.json"), "w"))
        p = subprocess.run([sys.executable, os.path.join(tools_dir, "report.py"), data, DB, out], capture_output=True, text=True)
        if p.returncode: print(p.stderr[-400:])
        reps.append((json.load(open(out)), json.load(open(os.path.join(os.path.dirname(out), "report-store.json")))))
        if spec is FIRST: between(out)
    return reps

def check(reps, tag=""):
    (r1, s1), (r2, s2) = reps
    t1, t2 = s1["tot"], s2["tot"]
    res = {}
    for a in (10, 6, 2):
        d = day(a)
        res[a] = (t2.get(d) == t1.get(d) and t1.get(d, {}).get("sales") == 40 and s2["px"][ORE].get(d) == s1["px"][ORE].get(d)
                  and s2["vol"].get(d) == s1["vol"].get(d)
                  and r2["days"].get(d, {}).get("stats") == r1["days"].get(d, {}).get("stats"))
    return res, t1, t2, r2

work = tempfile.mkdtemp()
reps = run(os.path.join(ROOT, "tools"), work)
res, t1, t2, r2 = check(reps)
ok("1. a day 10 days back keeps its saved sales, volume (also per item), day page and price", res[10], (t1.get(day(10)), t2.get(day(10))))
ok("2. a day 6 days back keeps them too", res[6], (t1.get(day(6)), t2.get(day(6))))
ok("2b. so does a day 2 days back that lost half its rows", res[2], (t1.get(day(2)), t2.get(day(2))))
ok("3. a day 3 days back that gained rows is worked out again", t2.get(day(3), {}).get("sales") == 40, t2.get(day(3)))
ok("4. a day never saved before is worked out", t2.get(day(8), {}).get("sales") == 30, t2.get(day(8)))
ok("4b. a day saved after it ended and now counted twice stays as saved", t2.get(day(5), {}).get("sales") == 40, t2.get(day(5)))
ok("4c. a day saved before it ended is worked out again, though it doubled", t2.get(day(11), {}).get("sales") == 40, t2.get(day(11)))
pages = lambda r: [(d, x["item"]) for d in (day(10), day(30)) for k in ("gainers", "losers") for x in r["days"].get(d, {}).get(k, [])]
gainers = lambda r: [[x["item"] for x in r["days"].get(d, {}).get("gainers", [])] for d in (day(10), day(30))]
ok("4d. kept and older day pages name no weapon, and keep the rest", "Test Sword" not in str(pages(r2)) and gainers(r2) == [[ORE], [ORE]], pages(r2))
month = r2["ranges"]["month"]["stats"]["sales"]
ok("5. the Month range adds up the kept days", month == sum(v["sales"] for v in t2.values()) and month == 40 * 9 + 30 + 40, month)
shutil.rmtree(work, ignore_errors=True)

# 6. planted fault: every day worked out again, as before
ft = tempfile.mkdtemp(); os.makedirs(os.path.join(ft, "tools")); os.makedirs(os.path.join(ft, "worker", "src"))
src = open(os.path.join(ROOT, "tools", "report.py"), encoding="utf-8").read()
rule = "keep = {d for d in days if stays(d)}"
ok("6a. the rule is there to take out", rule in src)
open(os.path.join(ft, "tools", "report.py"), "w").write(src.replace(rule, "keep = set()"))
shutil.copy(os.path.join(ROOT, "tools", "hold.py"), os.path.join(ft, "tools")); shutil.copy(os.path.join(ROOT, "tools", "streamworld.py"), os.path.join(ft, "tools"))
shutil.copy(os.path.join(ROOT, "worker", "src", "hold.js"), os.path.join(ft, "worker", "src"))
work = tempfile.mkdtemp()
res2, a1, a2, _ = check(run(os.path.join(ft, "tools"), work))
ok("6b. without the rule the day 10 days back is replaced (the check can fail)", not res2[10] and a2.get(day(10), {}).get("sales") == 2, a2.get(day(10)))

# 7. the daily check
sys.path.insert(0, os.path.join(ROOT, "tools")); import reportdays
ok("7a. the daily check is quiet on a good run", reportdays.problems({"tot": t1}, {"tot": t2}) == [], reportdays.problems({"tot": t1}, {"tot": t2}))
bad = reportdays.problems({"tot": a1}, {"tot": a2})
ok("7b. it flags the old code's run (days 10, 6 and 2 lost sales)", all(any(day(x) in p for p in bad) for x in (10, 6, 2)), bad)
gone = dict(t2); gone.pop(day(9))
ok("7c. it flags a saved day that disappeared", any(day(9) in p and "gone" in p for p in reportdays.problems({"tot": t2}, {"tot": gone})))
shutil.rmtree(work, ignore_errors=True)

def planted(label, pairs, caught):
    """run both runs with the changed code; the fault must be caught by a check, not by a crash"""
    t = src
    for a, b in pairs:
        if t.count(a) != 1: ok(label + " (the code to change is there)", False, a); return
        t = t.replace(a, b)
    open(os.path.join(ft, "tools", "report.py"), "w").write(t)
    w = tempfile.mkdtemp()
    try: reps = run(os.path.join(ft, "tools"), w)
    except Exception as e: ok(label + " (crashed: does not count)", False, e); return
    finally: shutil.rmtree(w, ignore_errors=True)
    ok(label, caught(reps))
planted("6d. without the guard the day counted twice is replaced (4b fails)",
        [("if saved_at.get(d, 0) >= ended(d) and was >= 20 and now_n >= DOUBLE * was:", "if False:")],
        lambda reps: reps[1][1]["tot"].get(day(5), {}).get("sales") == 80)
planted("6e. the guard on a day saved before it ended keeps the part (4c fails)",
        [("if saved_at.get(d, 0) >= ended(d) and was >= 20", "if was >= 20")],
        lambda reps: reps[1][1]["tot"].get(day(11), {}).get("sales") == 20)
planted("6f. kept pages not filtered: the weapon stays (4d fails)",
        [("not in MOVER_SKIP]\nreport[", "not in MOVER_SKIP or True]\nreport[")],
        lambda reps: ("Test Sword" in [x["item"] for x in reps[1][0]["days"][day(10)]["gainers"]]))
planted("6g. a kept day's volume per item replaced while its totals stay (1 fails)",
        [("    if d in keep:\n        continue\n", ""), ('    tot[d] = past[d]["stats"]', '    if d in keep: continue\n    tot[d] = past[d]["stats"]')],
        lambda reps: not check(reps)[0][10])
shutil.rmtree(ft, ignore_errors=True)
sys.exit(1 if fails else 0)
