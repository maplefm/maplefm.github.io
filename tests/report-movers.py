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

def noon(days_ago):
    d = datetime.datetime.now(ET).date() - datetime.timedelta(days=days_ago)
    return datetime.datetime(d.year, d.month, d.day, 12, 0, tzinfo=ET).timestamp()

def rows(item, prices, t, sold_every=3):
    return [{"s": "Shop%02d" % i, "i": item, "p": p, "q": 1, "t": t + i * 60, "so": i % sold_every == 0, "_o": 0} for i, p in enumerate(prices)]

# a week ago and yesterday (the week range), the day before and yesterday (the day list)
docs = []
for ago in (8, 7, 2, 1):
    t = noon(ago); late = ago <= 1
    r = []
    # armor: clean copies 16,000 then 14,000; yesterday most copies in the shops are scrolled ones at 50,000+
    r += rows(ARMOR, [16000] * 12 if not late else [14000] * 4 + [52000] * 8, t)
    # weapon: clean 300,000 then 220,000, but on the early days scrolled copies at 900,000 fill the shops
    r += rows(WEAPON, [300000] * 4 + [900000] * 8 if not late else [220000] * 12, t)
    # ore: a real rise, 120 then 180 a piece
    r += rows(ORE, [120] * 12 if not late else [180] * 12, t)
    # scroll: a real fall, 6,000 then 4,000
    r += rows(SCROLL, [6000] * 12 if not late else [4000] * 12, t)
    docs.append({"at": datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(), "src": "watcher-shop", "who": "Tester", "inbox": "aaaa", "rows": r})

board = {"rows": [{"item": n, "kind": "sale", "typ": 1000, "salesN": 20, "conf": "watched", "flags": []} for n in (ARMOR, WEAPON, ORE, SCROLL)]}

def run(tools_dir):
    tmp = tempfile.mkdtemp(); data = os.path.join(tmp, "data"); os.makedirs(data)
    json.dump(docs, open(os.path.join(data, "watcher.json"), "w"))
    json.dump(board, open(os.path.join(data, "summary.json"), "w"))
    out = os.path.join(tmp, "out", "report.json"); os.makedirs(os.path.dirname(out))
    p = subprocess.run([sys.executable, os.path.join(tools_dir, "report.py"), data, DB, out], capture_output=True, text=True)
    rep = json.load(open(out)) if os.path.isfile(out) else {}
    shutil.rmtree(tmp, ignore_errors=True)
    return p, rep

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
shutil.copy(os.path.join(ROOT, "worker", "src", "hold.js"), os.path.join(ft, "worker", "src"))
p2, rep2 = run(os.path.join(ft, "tools"))
ok("5b. without the rule the armor is named (the check can fail)", p2.returncode == 0 and ARMOR in named(rep2.get("gainers")), (p2.stderr or "")[-200:] or named(rep2.get("gainers")))
shutil.rmtree(ft, ignore_errors=True)
sys.exit(1 if fails else 0)
