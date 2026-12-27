"""Market report: stream-read shops count for Windia only when they are placed in Windia.

The stream reader can't tell worlds apart. tools/report.py reads streams.json and streams-vods.json with the board's
rule (tools/streamworld.py StreamWorlds, the public stream-worlds file): a row counts when it is placed in Windia, and
a row of a Zenith channel, or of a channel whose world is unknown, or every stream row while the file is stale or
missing, counts for no world.

Checks, on synthetic shops and channels (no real sellers or channels):
1. Sales: the watcher's and the Windia channel's sold rows count; the Zenith and the unknown channel's don't.
2. Price: the day price stays the Windia price (the Zenith channel sells at three times it, in larger numbers).
3. A Zenith-only item read on a Zenith channel is not in Windia's report at all.
4. A stale public file (13 hours old) or none: every stream row stays out, the watcher's still count.
7. tools/reportdays.py accepts a first re-work that falls by no more than the rows left out, and nothing else.
5. Days saved before the rule (every stream row counted): the next run works them out again without the other
   world's rows (sales, price, the Zenith-only item gone); a day that also lost rows stays as saved; with a stale file
   every saved day stays as saved; a day worked out again under the rule keeps the saved-day guard on later runs.
6. Planted faults, each caught: stream rows read without the world rule; a stale file trusted; saved days never
   worked out again; the left-out rows counted again on every run; a stale file's rows counted as left out.
Run: python3 tests/report-stream-world.py   (exit 1 on any failure)"""
import sys, os, json, tempfile, shutil, subprocess, datetime
from zoneinfo import ZoneInfo

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(ROOT, "tools"))
import streamworld
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)

ET = ZoneInfo("America/New_York")
DB = os.path.join(ROOT, "data", "itemdb.json")
names = {r[0] for r in json.load(open(DB, encoding="utf-8"))["items"]}
ORE, ONLY_Z = "Iron Ore", "Mithril Ore"
ok("test items exist in the item list", ORE in names and ONLY_Z in names)
WIN, ZEN, UNK = "TestChannelW", "TestChannelZ", "TestChannelU"
DAYS = (1, 2, 3)

def noon(ago):
    d = datetime.datetime.now(ET).date() - datetime.timedelta(days=ago)
    return datetime.datetime(d.year, d.month, d.day, 12, 0, tzinfo=ET).timestamp()
def day(ago): return (datetime.datetime.now(ET).date() - datetime.timedelta(days=ago)).isoformat()
def iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat()

def rows(prefix, item, n, price, t):
    return [{"s": "%s%03d" % (prefix, i), "i": item, "p": price, "q": 1, "t": t + i * 30, "so": True, "_o": 0} for i in range(n)] + \
           [{"s": "%sA%03d" % (prefix, i), "i": item, "p": price, "q": 1, "t": t + i * 30, "so": False, "_o": 0} for i in range(n)]

def data_dir(work, public_age_h, watcher_n=None):
    d = os.path.join(work, "data"); os.makedirs(d, exist_ok=True)
    json.dump({"rows": [{"item": ORE, "kind": "sale", "typ": 100, "salesN": 20, "conf": "watched", "flags": []}]}, open(os.path.join(d, "summary.json"), "w"))
    json.dump([{"at": iso(noon(a)), "src": "watcher-shop", "who": "Tester", "inbox": "aaaa", "rows": rows("Shop", ORE, (watcher_n or {}).get(a, 20), 100, noon(a))} for a in DAYS],
              open(os.path.join(d, "watcher.json"), "w"))
    st = []
    for a in DAYS:
        t = noon(a) + 3600
        st.append({"at": iso(t), "src": "stream", "by": WIN, "rows": rows("Win", ORE, 10, 100, t)})
        st.append({"at": iso(t), "src": "stream", "by": ZEN, "rows": rows("Zen", ORE, 40, 300, t) + rows("ZenM", ONLY_Z, 10, 5000, t)})
        st.append({"at": iso(t), "src": "stream", "by": UNK, "rows": rows("Unk", ORE, 40, 500, t)})
    json.dump(st, open(os.path.join(d, "streams.json"), "w"))
    json.dump([], open(os.path.join(d, "streams-vods.json"), "w"))
    if public_age_h is not None:
        at = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=public_age_h)
        json.dump({"v": streamworld.VERSION, "at": at.isoformat(), "wh": [streamworld.public_key(WIN)], "zh": [streamworld.public_key(ZEN)], "pw": [], "px": []},
                  open(os.path.join(d, "stream-worlds-public.json"), "w"))
    return d

def run(tools, public_age_h):
    work = tempfile.mkdtemp()
    try:
        d = data_dir(work, public_age_h); out = os.path.join(work, "out", "report.json"); os.makedirs(os.path.dirname(out))
        p = subprocess.run([sys.executable, os.path.join(tools, "report.py"), d, DB, out], capture_output=True, text=True)
        if p.returncode: return {"error": p.stderr[-300:]}
        st = json.load(open(os.path.join(os.path.dirname(out), "report-store.json")))
        return {"sales": {a: (st.get("tot", {}).get(day(a)) or {}).get("sales") for a in DAYS},
                "px": {a: ((st.get("px", {}).get(ORE) or {}).get(day(a)) or [None])[0] for a in DAYS},
                "z": ONLY_Z in st.get("px", {}) or ONLY_Z in json.dumps(json.load(open(out)))}
    finally:
        shutil.rmtree(work, ignore_errors=True)

def store_of(work):
    st = json.load(open(os.path.join(work, "out", "report-store.json")))
    return {"sales": {a: (st.get("tot", {}).get(day(a)) or {}).get("sales") for a in DAYS},
            "px": {a: ((st.get("px", {}).get(ORE) or {}).get(day(a)) or [None])[0] for a in DAYS}, "z": ONLY_Z in st.get("px", {}), "raw": st}

def runs(steps):
    """steps: (tools dir, public file age in hours, watcher rows per day) run one after another on one data folder"""
    work = tempfile.mkdtemp(); out = os.path.join(work, "out", "report.json"); os.makedirs(os.path.dirname(out)); res = []
    try:
        for tools, age, wn in steps:
            for fn in ("stream-worlds-public.json",):
                if os.path.exists(os.path.join(work, "data", fn)): os.remove(os.path.join(work, "data", fn))
            d = data_dir(work, age, wn)
            p = subprocess.run([sys.executable, os.path.join(tools, "report.py"), d, DB, out], capture_output=True, text=True)
            if p.returncode: return [{"error": p.stderr[-300:]}]
            res.append(store_of(work))
        return res
    finally:
        shutil.rmtree(work, ignore_errors=True)

def check(tools, tag="", old=None):
    n0 = len(fails)
    r = run(tools, 0.5)
    ok(tag + "1. a run with a fresh file finishes", "error" not in r, r.get("error"))
    if "error" in r: return len(fails) > n0
    ok(tag + "1. sales: watcher 20 + Windia channel 10 a day; Zenith and unknown channels left out", all(r["sales"][a] == 30 for a in DAYS), r["sales"])
    ok(tag + "2. the day price stays Windia's 100", all(r["px"][a] == 100 for a in DAYS), r["px"])
    ok(tag + "3. an item read only on a Zenith channel is not in the report", not r["z"])
    for age, what in ((13, "a stale file (13 hours old)"), (None, "no file")):
        r = run(tools, age)
        ok(tag + "4. %s: every stream row stays out, the watcher's count" % what, "error" not in r and all(r["sales"][a] == 20 for a in DAYS), r)
    if old:
        r = runs([(old, 0.5, None), (tools, 0.5, None)])
        ok(tag + "5. the old rule saved 120 sales a day (Zenith and unknown rows counted)", "error" not in r[0] and all(r[0]["sales"][a] == 120 for a in DAYS), r[0])
        if "error" not in r[0]:
            ok(tag + "5a. the next run works the saved days out again: 30 sales, price 100, the Zenith-only item gone",
               all(r[1]["sales"][a] == 30 and r[1]["px"][a] == 100 for a in DAYS) and not r[1]["z"], {k: v for k, v in r[1].items() if k != "raw"})
            pr = reportdays.problems(r[0]["raw"], r[1]["raw"], note=lambda m: None)
            ok(tag + "5a. the daily saved-day check accepts that drop (it equals the rows left out)", pr == [], pr)
        r = runs([(old, 0.5, None), (tools, 0.5, {2: 12})])
        ok(tag + "5b. a saved day that also lost rows stays as saved; the others are worked out again",
           "error" not in r[0] and r[1]["sales"][2] == 120 and r[1]["sales"][1] == 30 and r[1]["sales"][3] == 30, r[-1])
        r = runs([(old, 0.5, None), (tools, 13, None)])
        ok(tag + "5c. with a stale file every saved day stays as saved", "error" not in r[0] and all(r[1]["sales"][a] == 120 for a in DAYS), r[-1])
        r = runs([(old, 0.5, None), (tools, 0.5, None), (tools, 0.5, {2: 12})])
        ok(tag + "5d. once worked out under the rule, a day that later loses rows stays as saved (30, not 22)",
           "error" not in r[0] and r[2]["sales"][2] == 30 and r[2]["sales"][1] == 30, r[-1])
    return len(fails) > n0

SRC_R = open(os.path.join(ROOT, "tools", "report.py"), encoding="utf-8").read()
SRC_W = open(os.path.join(ROOT, "tools", "streamworld.py"), encoding="utf-8").read()
NO_RULE = ("if stream and SW.row_world(ch, r.get(\"s\")) != \"Windia\":", "if False:")

def tools_copy(src):
    ft = tempfile.mkdtemp(); os.makedirs(os.path.join(ft, "tools")); os.makedirs(os.path.join(ft, "worker", "src"))
    for k, v in src.items(): open(os.path.join(ft, "tools", k), "w").write(v)
    shutil.copy(os.path.join(ROOT, "tools", "hold.py"), os.path.join(ft, "tools"))
    shutil.copy(os.path.join(ROOT, "worker", "src", "hold.js"), os.path.join(ft, "worker", "src"))
    return ft

ok("the old rule can be made for the saved-day checks", SRC_R.count(NO_RULE[0]) == 1)
MARK = "    if SW.ok:\n        if not by_world.get(d): sw_left[d] = left_out.get(d, 0)\n        by_world[d] = 1\n"
ok("the old rule's run saves no world mark", SRC_R.count(MARK) == 1)
OLD = tools_copy({"report.py": SRC_R.replace(*NO_RULE).replace(MARK, ""), "streamworld.py": SRC_W})   # the report before this rule
import reportdays
check(os.path.join(ROOT, "tools"), old=os.path.join(OLD, "tools"))
D = day(1)
ok("7a. the saved-day check still flags a first re-work that fell by more than the rows left out",
   reportdays.problems({"tot": {D: {"sales": 120}}}, {"tot": {D: {"sales": 30}}, "sw": {D: 1}, "swLeft": {D: 80}}, note=lambda m: None) != [])
ok("7b. ... and any later fall of a day already saved under the rule",
   reportdays.problems({"tot": {D: {"sales": 120}}, "sw": {D: 1}}, {"tot": {D: {"sales": 30}}, "sw": {D: 1}, "swLeft": {D: 90}}, note=lambda m: None) != [])
ok("7c. ... and a fall with no rows left out", reportdays.problems({"tot": {D: {"sales": 120}}}, {"tot": {D: {"sales": 30}}}, note=lambda m: None) != [])

# planted faults: a copy of the tools with one change each must fail a check
FAULTS = [("stream rows read without the world rule", "report.py") + NO_RULE,
          ("a stale file trusted", "streamworld.py", "self.ok = -600 <= age <= STALE_S", "self.ok = True"),
          ("saved days never worked out again", "report.py", "if now_n + (0 if by_world.get(d) else left_out.get(d, 0)) < was:", "if now_n < was:"),
          ("the left-out rows counted again on every run", "report.py", "if now_n + (0 if by_world.get(d) else left_out.get(d, 0)) < was:", "if now_n + left_out.get(d, 0) < was:"),
          ("a stale file's rows counted as left out", "report.py", "if r.get(\"so\") and SW.ok:", "if r.get(\"so\"):")]
for what, fn, a, b in FAULTS:
    src = {"report.py": SRC_R, "streamworld.py": SRC_W}
    if src[fn].count(a) != 1: ok("fault '%s' can be planted" % what, False); continue
    src[fn] = src[fn].replace(a, b)
    ft = tools_copy(src)
    n = len(fails); caught = check(os.path.join(ft, "tools"), "  [fault] ", old=os.path.join(OLD, "tools"))
    del fails[n:]
    shutil.rmtree(ft, ignore_errors=True)
    ok("planted fault caught: " + what, caught)

shutil.rmtree(OLD, ignore_errors=True)
print("%d checks failed" % len(fails) if fails else "all passed")
sys.exit(1 if fails else 0)
