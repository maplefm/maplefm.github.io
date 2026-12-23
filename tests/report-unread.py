"""Daily report: sales whose count wasn't read (REPORT_UNREAD_COUNTS switch, off by default).

A stackable item sold with a count of 1 that nobody confirmed adds only one item's price to "Most traded" and the day's
volume. With the switch on, the report marks those sales, the page says "at least", and the biggest sale says when it
was a stack. Throwing stars are left out (their price is for the whole set). The marks live in the store's own "volu"
key, so code without them still reads the store. Off, report.json and the store are exactly as before. Planted faults
at the end must each make a check fail. Synthetic shops and items only.
"""
import ast, json, os, re, shutil, subprocess, sys, tempfile, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ITEMS = [["Test Star", 2070005, 0, 0, 0],        # throwing star: sold in sets, the price is for the set
         ["Test Ore", 4010000, 0, 0, 0],         # ore: stacks
         ["Test Gem", 4020000, 0, 0, 0],         # gem: stacks
         ["Steel Slain", 1472030, 0, 0, 0],      # equipment: never a stack
         ["Test Chair", 3010000, 0, 0, 0]]       # setup item: one per slot

def at(day, m=0):
    return datetime.datetime(2026, 12, day, 17, 0, tzinfo=datetime.timezone.utc) + datetime.timedelta(minutes=m)   # noon Eastern
def rows(day, item, p, n, q=1, s="Synth", m0=0):
    return [{"s": "%s%d" % (s, i), "i": item, "p": p, "q": q, "so": 1, "t": at(day, m0 + i).timestamp()} for i in range(n)]
NOREAD = {"who": "Partner"}   # how a scan whose counts weren't read is marked in the raw data

SCANS = [
    # Dec 21: two ore sales with no count, one counted ore stack of 10 from the same source, our watcher's counted ore
    dict(NOREAD, at=at(21).isoformat(), src="watcher-shop",
         rows=rows(21, "Test Star", 900000, 2) + rows(21, "Steel Slain", 2000000, 3) + rows(21, "Test Chair", 500000, 2)
         + rows(21, "Test Ore", 40000, 2, s="SynthN") + rows(21, "Test Ore", 400000, 1, q=10, s="SynthTen")),
    {"at": at(21, 5).isoformat(), "src": "watcher-shop",
     "rows": rows(21, "Test Ore", 40000, 3, q=1, m0=5) + rows(21, "Test Ore", 2400000, 1, q=20, s="SynthBig", m0=9)},
    # Dec 20: the biggest sale is a gem sale whose count wasn't read
    dict(NOREAD, at=at(20).isoformat(), src="watcher-shop", rows=rows(20, "Test Gem", 3000000, 2) + rows(20, "Test Ore", 40000, 2)),
    # Dec 19: the biggest sale is a counted set of 700 stars
    {"at": at(19).isoformat(), "src": "watcher-shop", "rows": rows(19, "Test Star", 2600000, 2, q=700) + rows(19, "Test Ore", 40000, 2)},
]
SUMMARY = {"rows": [{"item": n, "kind": "sale", "typ": 1, "salesN": 5, "conf": "watched"} for n, *_ in ITEMS]}
# a day stored before the switch existed: no marks, so a month row for ore can only say "at least"
OLD = "2026-12-01"
SEED = {"px": {"Test Ore": {OLD: [40000, 5]}}, "vol": {OLD: {"Test Ore": [5, 200000]}}, "tot": {OLD: {"sales": 5, "volume": 200000, "listings": 9, "items": 1}}, "big": {}}

def run(on, tools=os.path.join(ROOT, "tools"), seed=SEED):
    with tempfile.TemporaryDirectory() as d:
        data = os.path.join(d, "data"); os.makedirs(data)
        json.dump({"scans": SCANS}, open(os.path.join(data, "inbox.json"), "w"))
        json.dump(SUMMARY, open(os.path.join(data, "summary.json"), "w"))
        db = os.path.join(d, "db.json"); json.dump({"items": ITEMS}, open(db, "w"))
        out = os.path.join(d, "out", "report.json"); os.makedirs(os.path.dirname(out))
        json.dump(seed, open(os.path.join(d, "out", "report-store.json"), "w"))
        env = dict(os.environ, REPORT_UNREAD_COUNTS="1" if on else "0")
        p = subprocess.run([sys.executable, os.path.join(tools, "report.py"), data, db, out], env=env,
                           stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, cwd=tools)
        if p.returncode: return None, None
        return json.load(open(out)), json.load(open(os.path.join(os.path.dirname(out), "report-store.json")))

def checks(on, son, off, soff):
    res = []
    def check(name, got, want): res.append((name, got == want, got, want))
    if not on or not off:
        check("the report runs", False, True); return res
    r = on["days"]["2026-12-21"]
    mt = {x["item"]: x for x in r["most_traded"]}
    check("on: two ore sales without a count are marked", r["stats"].get("unread"), 2)
    check("on: the ore row says so", mt["Test Ore"].get("unread"), 2)
    check("on: a counted stack of 10 from the same source is not marked", r["stats"].get("unread"), 2)
    check("on: star sets are never 'no count' (the price is for the set)", mt["Test Star"].get("unread"), None)
    check("on: equipment is never 'no count'", mt["Steel Slain"].get("unread"), None)
    check("chairs and other setup items stay out of the report", "Test Chair" in mt, False)
    check("on: biggest sale is the counted stack of 20 ore", (r["biggest_sale"] or {}).get("qty"), 20)
    check("on: biggest sale whose count wasn't read is marked", (on["days"]["2026-12-20"]["biggest_sale"] or {}).get("unread"), True)
    b19 = on["days"]["2026-12-19"]["biggest_sale"] or {}
    check("on: a counted star set is a set, not a stack", (b19.get("qty"), b19.get("set")), (700, True))
    wk = on["ranges"]["week"]; wmt = {x["item"]: x for x in wk["most_traded"]}
    check("on: week range carries the count", wk["stats"].get("unread"), 6)
    check("on: week row carries the count", wmt["Test Ore"].get("unread"), 4)
    check("on: week has no day stored without marks", (wk["stats"].get("unread_days_missing"), wmt["Test Ore"].get("unread_days_missing")), (0, None))
    mo = on["ranges"]["month"]; mmt = {x["item"]: x for x in mo["most_traded"]}
    check("on: month says one day was stored without marks", mo["stats"].get("unread_days_missing"), 1)
    check("on: month ore row knows its count is only a floor", (mmt["Test Ore"].get("unread"), mmt["Test Ore"].get("unread_days_missing")), (4, 1))
    check("on: the store keeps the marks in their own key", son.get("volu", {}).get("2026-12-21"), {"Test Ore": 2})
    check("on: store rows stay [sales, mesos] (older code still reads them)", len(son["vol"]["2026-12-21"]["Test Ore"]), 2)
    check("on: report says the switch is on", on.get("unread_counts"), True)
    def keys(x):
        if isinstance(x, dict): return set(x) | set().union(*(keys(v) for v in x.values()))
        if isinstance(x, list): return set().union(*(keys(v) for v in x)) if x else set()
        return set()
    check("off: no new fields anywhere in report.json", sorted(keys(off) & {"unread", "qty", "set", "unread_days_missing", "unread_counts"}), [])
    check("off: no marks key in the store", "volu" in soff, False)
    check("off: store rows stay [sales, mesos]", soff["vol"]["2026-12-21"]["Test Ore"], son["vol"]["2026-12-21"]["Test Ore"])
    check("off: same volume as on", off["days"]["2026-12-21"]["stats"]["volume"], r["stats"]["volume"])
    return res

def wording(root):
    """the posts and the page: "at least", the set/stack note, and nothing while the switch is off"""
    res = []
    def check(name, got, want): res.append((name, got == want, got, want))
    src = open(os.path.join(root, "tools", "discord.py"), encoding="utf-8").read()
    fn = next(n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name == "stack_note")
    g = {}; exec(compile(ast.Module([fn], []), "discord.py", "exec"), g)
    ON = {"unread_counts": True}
    check("Discord: stack note", g["stack_note"]({"qty": 1500}, ON), ", a stack of 1,500")
    check("Discord: set note", g["stack_note"]({"qty": 800, "set": True}, ON), ", a set of 800")
    check("Discord: count not read", g["stack_note"]({"unread": True}, ON), ", count not read")
    check("Discord: a single sale says nothing", g["stack_note"]({}, ON), "")
    check("Discord: nothing once the switch is off", g["stack_note"]({"unread": True, "qty": 5}, {}), "")
    check("Discord Market Close: 'at least' on the volume", '{"at least " if s.get("unread") and rep.get("unread_counts") is True else ""}' in src, True)
    check("Discord weekly card: 'at least' on the volume", "{'at least ' if floor else ''}" in src and 'floor = rep.get("unread_counts") is True and' in src, True)
    page = open(os.path.join(root, "report.html"), encoding="utf-8").read()
    check("page: the volume says 'At least'", '"At least: "' in page and '"At least: some sales had no count"' in page, True)
    check("page: Most traded says 'at least'", '? "at least" : "volume"' in page, True)
    check("page: marks only while the switch is on", "var on = R.unread_counts === true;" in page, True)
    check("page: one sale reads 'count not read'", '", count not read"' in page and "its with" not in page, True)
    return res

# switching off (or going back to code without the marks) reads a store written with the switch on
on1, son1 = run(True)
back, _ = run(False, seed=son1) if son1 else (None, None)
switched = [("off after on: the report still runs on the store", back is not None, back is not None, True)]
if back:
    m = back["ranges"]["month"]["stats"]
    switched.append(("off after on: month totals unchanged", (m["sales"], m["volume"]) == (on1["ranges"]["month"]["stats"]["sales"], on1["ranges"]["month"]["stats"]["volume"]), (m["sales"], m["volume"]), "same as on"))

fails = 0
for name, ok, got, want in checks(on1, son1, *run(False)) + switched + wording(ROOT):
    fails += not ok
    print(("ok   " if ok else "FAIL ") + "%s: %s (want %s)" % (name, got, want))

# planted faults: each must make at least one check fail (a crash does not count)
FAULTS = [
    ("a sale with a count above 1 is marked", "and qn == 1 and stacks(name)", "and stacks(name)"),
    ("star sets marked again", ' and category(name) != "Stars"', ""),
    ("range rows lose the marks", "if d in volu: x[2] += volu[d].get(name, 0)", "if d in volu: pass"),
    ("days stored without marks never said", "elif UNREAD_COUNTS and stacks(name): x[3] += 1", "elif False: pass"),
    ("biggest sale never marked", 'elif b[6]: x["unread"] = True', "elif False: pass"),
    ("set called a stack", 'if category(b[0]) == "Stars": x["set"] = True', "pass"),
]
for label, a, b in FAULTS:
    tmp = tempfile.mkdtemp(); t = os.path.join(tmp, "tools"); shutil.copytree(os.path.join(ROOT, "tools"), t)
    os.makedirs(os.path.join(tmp, "worker", "src")); shutil.copy(os.path.join(ROOT, "worker", "src", "hold.js"), os.path.join(tmp, "worker", "src"))
    src = open(os.path.join(t, "report.py"), encoding="utf-8").read()
    if src.count(a) != 1:
        fails += 1; print("FAIL planted fault '%s': the line to change is not there" % label); continue
    open(os.path.join(t, "report.py"), "w", encoding="utf-8").write(src.replace(a, b))
    on, son = run(True, t); off, soff = run(False, t)
    res = checks(on, son, off, soff)
    crashed = on is None or off is None
    caught = not crashed and any(not ok for _, ok, *_ in res)
    fails += not caught
    print(("ok   " if caught else "FAIL ") + "planted fault caught: %s%s" % (label, " (crashed: does not count)" if crashed else ""))
    shutil.rmtree(tmp)
for label, f, a, b in [("'at least' removed from Market Close", "tools/discord.py", '{"at least " if s.get("unread") and', '{"" if s.get("unread") and'),
                       ("'at least' removed from the weekly card", "tools/discord.py", "{'at least ' if floor else ''}", "{''}"),
                       ("'at least' removed from the page", "report.html", '? "at least" : "volume"', '? "volume" : "volume"'),
                       ("marks shown after the switch is off", "tools/discord.py", 'if rep.get("unread_counts") is not True: return ""', "pass")]:
    tmp = tempfile.mkdtemp(); os.makedirs(os.path.join(tmp, "tools"))
    for x in ("tools/discord.py", "report.html"): shutil.copy(os.path.join(ROOT, x), os.path.join(tmp, x))
    s = open(os.path.join(tmp, f), encoding="utf-8").read()
    if s.count(a) != 1:
        fails += 1; print("FAIL planted fault '%s': the text to change is not there" % label); continue
    open(os.path.join(tmp, f), "w", encoding="utf-8").write(s.replace(a, b))
    caught = any(not ok for _, ok, *_ in wording(tmp))
    fails += not caught
    print(("ok   " if caught else "FAIL ") + "planted fault caught: " + label)
    shutil.rmtree(tmp)
sys.exit(1 if fails else 0)
