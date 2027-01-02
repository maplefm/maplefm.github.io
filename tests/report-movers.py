"""Top gainers and losers leave weapons and armor out (Dec 22 2026).

The market report's price of an item for a day is the middle of every shop price seen that day: asking and sold,
clean and scrolled copies together. For equipment that made the lists wrong: a day with more scrolled copies on sale
read as a rise (Red Shouldermail +196% in a week while clean copies sold about 10% lower). Until movers compare clean
sales with clean sales, weapons and armor stay out of the gainers and losers. Everything else still shows.

Checks, on synthetic shops (no real sellers):
1. An armor piece whose clean copies get cheaper while scrolled copies fill the shops is not named a gainer.
2. A weapon that drops the same way is not named a loser.
3. An ore that really rises is still a gainer, and a scroll that really falls is still a loser (the lists keep working).
4. The week range follows the same rule.
5. Planted fault: the same run with the rule taken out names the armor, so check 1 can fail.
6. The count of items that rose and fell compares with the price saved for the day before, not with that day's stored
   rows: those are cut to 16,000 a scanner once the day is past, sold rows first, so what is left is cheaper.
7. An item without a fair saved price for the day before is not counted, and nothing is after a missed night.
8. A saved price is never replaced by one worked out from cut rows.
9. The day's gainers and losers come from the sales record alone: the true size of a rise and a fall, also after a missed
   night; asking prices, too few sales, a middle that tips between two usual prices and sales of the last 30 minutes name
   nothing. A day made this way carries its own mark; a day without the record has no lists and no mark.
10. Planted faults: without each of these rules the checks above fail.
11. Switched off: no lists, no mark, the ranges keep theirs.
12. The 72 hours and the week come from the sales record too: their first two days against their last two. The month and
   longer are as they were. Without the record the two name nothing and say so.
Run: python3 tests/report-movers.py   (exit 1 on any failure)"""
import sys, os, json, time, tempfile, shutil, subprocess, datetime
from zoneinfo import ZoneInfo

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)

ET = ZoneInfo("America/New_York")
DB = os.path.join(ROOT, "data", "itemdb.json")
names = {r[0] for r in json.load(open(DB, encoding="utf-8"))["items"]}
ARMOR, WEAPON, ORE, SCROLL = "Red Shouldermail", "Korean Fan", "Iron Ore", "Shoes Jump Scroll: Lesser"
ok("test items exist in the item list", all(n in names for n in (ARMOR, WEAPON, ORE, SCROLL)), [n for n in (ARMOR, WEAPON, ORE, SCROLL) if n not in names])

TODAY = datetime.date(2026, 12, 15)   # the nights below run just after midnight on this day and the one before
def noon(days_ago):
    d = TODAY - datetime.timedelta(days=days_ago)
    return datetime.datetime(d.year, d.month, d.day, 12, 0, tzinfo=ET).timestamp()

def rows(item, prices, t, sold_every=3):
    return [{"s": "Shop%02d" % i, "i": item, "p": p, "q": 1, "t": t + i * 60, "so": i % sold_every == 0, "_o": 0} for i, p in enumerate(prices)]

# a week ago and yesterday (the week range), the day before and yesterday (the day list)
def record(tmp, by_ago, late=()):
    """the sales record (tools/salesledger): by_ago: days ago -> item -> list of sold prices. late: (item, price) seen sold at
    11:50 PM yesterday and in the record since 11:55"""
    day_of = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d"); out = {}
    def put(item, price, t, pas):
        d = day_of(t); f = os.path.join(tmp, "data", "ledger", "Windia", d[:7], d, "%d-aaaaaa.jsonl" % pas)
        out.setdefault(f, []).append({"r": "obs", "id": "%016x" % (len(out) * 10 ** 6 + len(out.get(f, []))), "i": item, "p": price, "q": 1, "x": None, "sk": "aa", "s": [[int(t), "bb"]]})
    for ago, items in by_ago.items():
        for item, prices in items.items():
            for k, p in enumerate(prices): put(item, p, noon(ago) + k * 60, noon(ago) + 7200)
    for item, p in late: put(item, p, noon(1) + 11.8 * 3600, noon(1) + 11.9 * 3600)
    for f, rows_ in out.items():
        os.makedirs(os.path.dirname(f), exist_ok=True); open(f, "w").write("".join(json.dumps(x) + "\n" for x in rows_))

docs = []
for ago in (8, 7, 2, 1):
    t = noon(ago); late = ago <= 1
    r = []
    # armor: clean copies 16,000 then 14,000; yesterday most copies in the shops are scrolled ones at 50,000+
    r += rows(ARMOR, [16000] * 36 if not late else [14000] * 12 + [52000] * 24, t)
    # weapon: clean 300,000 then 220,000, but on the early days scrolled copies at 900,000 fill the shops
    r += rows(WEAPON, [300000] * 12 + [900000] * 24 if not late else [220000] * 36, t)
    # ore: a real rise, 120 then 180 a piece
    r += rows(ORE, [120] * 36 if not late else [180] * 36, t)
    # scroll: a real fall, 6,000 then 4,000
    r += rows(SCROLL, [6000] * 36 if not late else [4000] * 36, t)
    docs.append({"at": datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(), "src": "watcher-shop", "who": "Tester", "inbox": "aaaa", "rows": r})

LISTS = True   # REPORT_DAILY_LISTS; check 11 switches it off
CLOCK = """import datetime, sys, runpy
T = datetime.datetime.fromtimestamp(float(sys.argv[1]), datetime.timezone.utc); R = datetime.datetime
class D(R):
    @classmethod
    def now(c, tz=None): return T.astimezone(tz) if tz else T.astimezone().replace(tzinfo=None)
datetime.datetime = D
sys.argv = sys.argv[2:]; sys.path.insert(0, sys.argv[0].rsplit("/", 1)[0])
runpy.run_path(sys.argv[0], run_name="__main__")
"""
def night(tools_dir, tmp, rows_of, ago, items=(ARMOR, WEAPON, ORE, SCROLL), hour=0):
    """One run of the report at 7 minutes past the hour, `ago` days before TODAY, on the rows stored at that moment."""
    data = os.path.join(tmp, "data"); os.makedirs(data, exist_ok=True); os.makedirs(os.path.join(tmp, "out"), exist_ok=True)
    open(os.path.join(tmp, "clock.py"), "w").write(CLOCK)
    json.dump(rows_of, open(os.path.join(data, "watcher.json"), "w"))
    json.dump({"rows": [{"item": n, "kind": "sale", "typ": 1000, "salesN": 20, "conf": "watched", "flags": []} for n in items]}, open(os.path.join(data, "summary.json"), "w"))
    d = TODAY - datetime.timedelta(days=ago); at = datetime.datetime(d.year, d.month, d.day, hour, 7, tzinfo=ET).timestamp()
    out = os.path.join(tmp, "out", "report.json")
    p = subprocess.run([sys.executable, os.path.join(tmp, "clock.py"), str(at), os.path.join(tools_dir, "report.py"), data, DB, out], capture_output=True, text=True,
                       env=dict(os.environ, REPORT_DAILY_LISTS="1" if LISTS else "0"))
    return p, json.load(open(out)) if p.returncode == 0 and os.path.isfile(out) else {}

def run(tools_dir):
    """The night before, then the night that closes yesterday."""
    tmp = tempfile.mkdtemp()
    record(tmp, {8: {ARMOR: [16000] * 24, WEAPON: [300000] * 24, ORE: [120] * 24, SCROLL: [6000] * 24},
                 2: {ARMOR: [16000] * 24, WEAPON: [300000] * 24, ORE: [120] * 20, SCROLL: [6000] * 20},
                 1: {ARMOR: [14000] * 6 + [52000] * 18, WEAPON: [220000] * 24, ORE: [180] * 60, SCROLL: [4000] * 60}})   # most of the last two days at the new price, so the week shows it too
    night(tools_dir, tmp, docs[:-1], 1); r = night(tools_dir, tmp, docs, 0)
    shutil.rmtree(tmp, ignore_errors=True)
    return r

def named(lst): return [x.get("item") for x in lst or []]

p, rep = run(os.path.join(ROOT, "tools"))
ok("report runs", p.returncode == 0 and rep, (p.stderr or "")[-300:])
g, l = named(rep.get("gainers")), named(rep.get("losers"))
ok("1. armor filled with scrolled copies is not a gainer", ARMOR not in g + l, g)
ok("2. weapon is not a loser", WEAPON not in g + l, l)
ok("3a. a real rise still shows", ORE in g, g)
ok("3b. a real fall still shows", SCROLL in l, l)
wk = (rep.get("ranges") or {}).get("week") or {}
wg, wl = named(wk.get("gainers")), named(wk.get("losers"))
ok("4. the week range leaves equipment out too", ARMOR not in wg + wl and WEAPON not in wg + wl, (wg, wl))
ok("4b. the week range still names the ore", ORE in wg, wg)

# 5. planted fault: the rule taken out
ft = tempfile.mkdtemp(); os.makedirs(os.path.join(ft, "tools")); os.makedirs(os.path.join(ft, "worker", "src"))
src = open(os.path.join(ROOT, "tools", "report.py"), encoding="utf-8").read()
ok("5a. the rule is there to take out", 'MOVER_SKIP = {"Weapon", "Armor"}' in src)
open(os.path.join(ft, "tools", "report.py"), "w").write(src.replace('MOVER_SKIP = {"Weapon", "Armor"}', "MOVER_SKIP = set()"))
shutil.copy(os.path.join(ROOT, "tools", "hold.py"), os.path.join(ft, "tools")); shutil.copy(os.path.join(ROOT, "tools", "streamworld.py"), os.path.join(ft, "tools"))
shutil.copytree(os.path.join(ROOT, "tools", "salesledger"), os.path.join(ft, "tools", "salesledger")); shutil.copy(os.path.join(ROOT, "worker", "src", "hold.js"), os.path.join(ft, "worker", "src"))
p2, rep2 = run(os.path.join(ft, "tools"))
ok("5b. without the rule the armor is named (the check can fail)", p2.returncode == 0 and ARMOR in named(rep2.get("gainers")), (p2.stderr or "")[-200:] or named(rep2.get("gainers")))
shutil.rmtree(ft, ignore_errors=True)

# 6 to 11. the day before is cut by the time the report runs: of 30 prices a day the 10 sold ones stay, and they are cheaper
STEADY, UP, DOWN, NEW, ASKS = "Mithril Ore", "Iron Ore", "Shoes Jump Scroll: Lesser", "Silver Ore", "Gold Ore"
FEW, TIP, LATE = "Bronze Ore", "Steely Throwing Knives", "Adamantium Ore"
ALL = (STEADY, UP, DOWN, NEW, ASKS, FEW, TIP, LATE)
ok("6a. test items exist", all(n in names for n in ALL), [n for n in ALL if n not in names])
def day(ago, prices, only=None):
    """prices: item -> (asking, sold). 20 asking and 10 sold rows of each; only="sold" keeps what a cut day keeps."""
    t = noon(ago); r = []
    for n, (ask, sold) in prices.items():
        for i in range(30):
            so = i >= 20
            if only == "sold" and not so: continue
            r.append({"s": "Shop%02d" % i, "i": n, "p": sold if so else ask, "q": 1, "t": t + i * 60, "so": so, "_o": 0})
    return {"at": datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(), "src": "watcher-shop", "who": "Tester", "inbox": "aaaa", "rows": r}
BEFORE = {STEADY: (200, 120), UP: (200, 120), DOWN: (6000, 3600), ASKS: (1000, 800)}
AFTER = {STEADY: (200, 120), UP: (300, 180), DOWN: (4500, 2700), NEW: (900, 500), ASKS: (1600, 800)}
# the record holds more sales than the stored rows do: 24 a day. TIP sells at 900 and 1,000 on both days, a few more at
# 1,000 on the second; LATE needs its last sales, which are too fresh to use
SOLD = {2: {STEADY: [120] * 24, UP: [120] * 24, DOWN: [3600] * 24, ASKS: [800] * 24, FEW: [100] * 24, TIP: [900] * 13 + [1000] * 11, LATE: [50] * 24},
        1: {STEADY: [120] * 24, UP: [180] * 24, DOWN: [2700] * 24, ASKS: [800] * 24, NEW: [500] * 24, FEW: [150] * 19, TIP: [900] * 11 + [1000] * 13, LATE: [75] * 18}}
def nights(tools_dir, missed=False, kept=True):
    """The night before, last night, and the later run that morning. missed: no run the night before. kept: is there a
    sales record."""
    tmp = tempfile.mkdtemp(); path = os.path.join(tmp, "out", "report-store.json")
    store = lambda: json.load(open(path)) if os.path.isfile(path) else {}
    if kept: record(tmp, SOLD, [(LATE, 75)] * 3)
    if not missed: night(tools_dir, tmp, [day(3, BEFORE), day(2, BEFORE)], 1, ALL)
    was = store()
    left = [day(3, BEFORE, "sold"), day(2, BEFORE, "sold"), day(1, AFTER)]
    p, rep = night(tools_dir, tmp, left, 0, ALL); now = store()
    p2, rep2 = night(tools_dir, tmp, left, 0, ALL, hour=7)
    shutil.rmtree(tmp, ignore_errors=True)
    return p, rep, was, now, rep2
P, Y = ((TODAY - datetime.timedelta(days=k)).isoformat() for k in (2, 1))
chg = lambda lst: {x["item"]: round(x["chg"], 2) for x in lst or []}
both = lambda r: named(r.get("gainers")) + named(r.get("losers"))
true = lambda r: chg(r.get("gainers")) == {UP: 0.5} and chg(r.get("losers")) == {DOWN: -0.25}
moved = lambda r: ((r.get("market") or {}).get("rose"), (r.get("market") or {}).get("fell"))
px = lambda st, n: ((st.get("px") or {}).get(n) or {}).get(P)
marks = lambda r: {d: x.get("lists") for d, x in (r.get("days") or {}).items() if x.get("lists")}
TOOLS = os.path.join(ROOT, "tools")
p, rep, was, now, rep2 = nights(TOOLS)
ok("6b. both nights run", p.returncode == 0 and rep.get("day") == Y, (p.stderr or "")[-300:] or rep.get("day"))
ok("6c. two items rose and one fell, and the later run that morning says the same", moved(rep) == moved(rep2) == (2, 1), (moved(rep), moved(rep2)))
ok("8. the price saved for the day before stays, although as many sales are left", px(was, STEADY) == [200, 30] and px(now, STEADY) == [200, 30], (px(was, STEADY), px(now, STEADY)))
ok("9a. a real rise and a real fall show with their true size and nothing else is named", true(rep), (chg(rep.get("gainers")), chg(rep.get("losers"))))
ok("9b. the later run that morning says the same, and adds what sold in the last minutes of the day", chg(rep2.get("gainers")) == {UP: 0.5, LATE: 0.5} and rep2.get("losers") == rep.get("losers"), both(rep2))
ok("9c. a row gives the day's price, the price before and the day's sales", [(x["price"], x["was"], x["seen"]) for x in rep.get("gainers") or []] == [(180, 120, 24)], rep.get("gainers"))
ok("9d. a day made from the record carries its mark, also among the saved days", rep.get("lists") == "sales" and marks(rep).get(Y) == "sales", marks(rep))
p, rep, was, now, rep2 = nights(TOOLS, missed=True)
ok("7. after a missed night nothing is counted, that night or later that morning", p.returncode == 0 and moved(rep) == moved(rep2) == (0, 0), (p.stderr or "")[-200:] or (moved(rep), moved(rep2)))
ok("9e. the lists are right after a missed night too", true(rep), both(rep))
p, rep, *_ = nights(TOOLS, kept=False)
ok("9f. without the record: no lists, no mark", p.returncode == 0 and not both(rep) and not rep.get("lists") and not marks(rep), (both(rep), marks(rep)))

def planted(name, a, b, how=None, **kw):
    ft = tempfile.mkdtemp(); os.makedirs(os.path.join(ft, "tools")); os.makedirs(os.path.join(ft, "worker", "src"))
    ok("10. %s: the line is there to change" % name, src.count(a) == 1, src.count(a))
    open(os.path.join(ft, "tools", "report.py"), "w").write(src.replace(a, b))
    for f in ("hold.py", "streamworld.py"): shutil.copy(os.path.join(ROOT, "tools", f), os.path.join(ft, "tools"))
    shutil.copytree(os.path.join(ROOT, "tools", "salesledger"), os.path.join(ft, "tools", "salesledger")); shutil.copy(os.path.join(ROOT, "worker", "src", "hold.js"), os.path.join(ft, "worker", "src"))
    r = (how or nights)(os.path.join(ft, "tools"), **kw); shutil.rmtree(ft, ignore_errors=True); return r
p, rep, *_ = planted("cut rows", "if now.timestamp() < cut_from(p):\n        v = daily", "if True:\n        v = daily")
ok("10a. counted from the cut rows, everything rose", p.returncode == 0 and moved(rep) != (2, 1), moved(rep))
p, rep, was, now, rep2 = planted("saved price guard", '< ((tot.get(d) or {}).get("listings") or 0)', "< 0")
ok("10b. without the guard the saved price is lost", p.returncode == 0 and px(now, STEADY) != [200, 30], px(now, STEADY))
p, rep, was, now, rep2 = planted("late mark", "late[d] = 1", "pass", missed=True)
ok("10c. without the mark a late price is used that morning", p.returncode == 0 and moved(rep2) != (0, 0), moved(rep2))
for k, (name, a, b, who) in enumerate((("enough sales", "SALES_MIN = 20", "SALES_MIN = 19", FEW), ("prices beside the middle", "if (low - was[2]) * c <= 0 or (high - was[3]) * c <= 0: continue", "pass", TIP),
                                       ("the last half hour", "QUIET = 30 * 60", "QUIET = 0", LATE))):
    p, rep, *_ = planted(name, a, b)
    ok("10%s. without the rule on %s one more item is named" % ("def"[k], name), p.returncode == 0 and set(both(rep)) == {UP, DOWN, who}, both(rep))
# 11. switched off: no list for a day, the ranges keep theirs, the day still counts risers and fallers
LISTS = False
p, rep, *_ = nights(TOOLS)
ok("11a. a day names nothing and carries no mark", p.returncode == 0 and not both(rep) and not marks(rep) and not any(both(x) for x in rep["days"].values()), both(rep))
ok("11b. it still counts risers and fallers", moved(rep) == (2, 1), moved(rep))
w = run(TOOLS)[1]["ranges"]["week"]
ok("11c. the week keeps its lists", ORE in named(w.get("gainers")) and SCROLL in named(w.get("losers")), both(w))
LISTS = True
# 12. the prices in the shops say the opposite of the sales: only the record may speak for the 72 hours and the week
NEAR = {n: [p] * 12 for n, p in ((STEADY, 120), (UP, 180), (DOWN, 2700), (ASKS, 800))}
OLD = {STEADY: [120] * 12, UP: [120] * 12, DOWN: [3600] * 12, ASKS: [800] * 12, FEW: [100] * 12, TIP: [900] * 7 + [1000] * 5}
WEEK = {8: OLD, 7: OLD, 4: {**OLD, UP: [150] * 12}, 3: {**OLD, UP: [150] * 12}, 5: {FEW: [500] * 40},
        2: {**NEAR, FEW: [150] * 10, TIP: [900] * 5 + [1000] * 7}, 1: {**NEAR, FEW: [150] * 9, TIP: [900] * 5 + [1000] * 7}}
SHOPS = lambda k: {n: (p * k, p * k) for n, p in ((STEADY, 200), (UP, 200), (DOWN, 200), (ASKS, 200))}
def ranges(tools_dir, kept=True):
    tmp = tempfile.mkdtemp()
    if kept: record(tmp, WEEK)
    p, rep = night(tools_dir, tmp, [day(a, {**SHOPS(1 if a > 2 else 2), UP: (400, 400) if a > 2 else (100, 100)}) for a in (8, 7, 4, 3, 2, 1)], 0, ALL)
    shutil.rmtree(tmp, ignore_errors=True); return p, rep.get("ranges") or {}
p, rg = ranges(TOOLS); w, t, m = (rg.get(k) or {} for k in ("week", "3d", "month"))
ok("12a. the week: a true rise and a true fall, nothing else", p.returncode == 0 and chg(w.get("gainers")) == {UP: .5} and chg(w.get("losers")) == {DOWN: -.25}, (p.stderr or "")[-200:] or (chg(w.get("gainers")), chg(w.get("losers"))))
ok("12b. the 72 hours start later, so the same rise is smaller", chg(t.get("gainers")) == {UP: .2} and chg(t.get("losers")) == {DOWN: -.25}, (chg(t.get("gainers")), chg(t.get("losers"))))
ok("12c. a row gives both prices and the sales of the last two days", [(x["price"], x["was"], x["seen"]) for x in w.get("gainers") or []] == [(180, 120, 24)], w.get("gainers"))
ok("12d. both carry their mark, the month doesn't", w.get("lists") == t.get("lists") == "sales" and m and "lists" not in m, (w.get("lists"), t.get("lists"), m.get("lists")))
p, no = ranges(TOOLS, kept=False)
ok("12e. without the record the two name nothing and say so", p.returncode == 0 and not both(no["week"]) and not both(no["3d"]) and no["week"]["lists"] == no["3d"]["lists"] == "none", (p.stderr or "")[-200:] or both(no["week"]))
ok("12f. the month and longer don't use the record", both(m) and all(no[k] == rg[k] for k in ("month", "quarter", "year", "all")), both(m))
for k, (name, a, b, who) in enumerate((("enough sales", "SALES_MIN = 20", "SALES_MIN = 19", FEW), ("prices beside the middle", "if (low - was[2]) * c <= 0 or (high - was[3]) * c <= 0: continue", "pass", TIP))):
    _, r, *_ = planted(name, a, b, how=ranges)
    ok("12%s. without the rule on %s the week names one more" % ("gh"[k], name), set(both(r["week"])) == {UP, DOWN, who}, both(r["week"]))
_, r, *_ = planted("sales ranges", 'SALES_RANGES = {"3d", "week"}', "SALES_RANGES = set()", how=ranges)
ok("12i. made from the shops' prices again, the week says the opposite", UP in named(r["week"]["losers"]), both(r["week"]))
sys.exit(1 if fails else 0)
