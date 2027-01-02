"""Watchdog: a trouble that lasts a day, and one that lasts a week, is told again. Runs the real functions of tools/watchdog.py on
made-up checks, and the Worker's own rule for a message (wdWorth in worker/src/index.js) on what they publish. Offline.
Run: python3 tests/watchdog-still-open.py     WATCHDOG=<changed copy> for the planted faults"""
import os, re, json, subprocess, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400]))
    if not c: fails += 1
src = open(os.environ.get("WATCHDOG", os.path.join(ROOT, "tools", "watchdog.py")), encoding="utf-8").read()
ns = {"__name__": "wd_test"}; exec(compile(src[:src.index("checks, repairs = [], []")], "watchdog.py", "exec"), ns)
still_open = ns["still_open"]; H = 3600; T0 = 1798740000
C = lambda name, good=False, detail="made-up": {"name": name, "ok": good, "detail": detail}
def go(steps, every=1, kept=None):
    """steps: [(from hour, checks)]. Runs once an hour as the job does, the state through JSON. Returns [(hour, failing names)], texts"""
    out, texts, end = [], {}, steps[-1][0]
    for h in range(0, end + 1, every):
        now = T0 + h * H; cs = [c for f, c in steps if f <= h][-1]
        extra, kept = still_open(cs, kept, now, hour=(h + 12) % 24); kept = json.loads(json.dumps(kept))
        out.append((h, [c["name"] for c in cs if not c["ok"]] + [n for n, _ in extra])); texts.update(dict(extra))
    return out, texts, kept
def told(out): # the Worker's rule, as shipped: a message when a name is new, or when nothing is left
    js = open(os.path.join(ROOT, "worker/src/index.js"), encoding="utf-8").read(); i = js.index("export function wdWorth"); f = js[i:js.index("\n}\n", i) + 2].replace("export ", "")
    r = subprocess.run(["node", "-e", f + ";const r=JSON.parse(require('fs').readFileSync(0));let p={failing:[]},o=[];for(const[h,f]of r){if(JSON.stringify(f)!==JSON.stringify(p.failing)&&wdWorth({failing:f},p))o.push([h,f]);p={failing:f}}console.log(JSON.stringify(o))"], input=json.dumps(out), capture_output=True, text=True)
    return json.loads(r.stdout)
job = lambda *j: [C("Jobs still failing", not j, ", ".join(j) or "none")]
o, t, _ = go([(0, job()), (1, job("Item pages")), (240, job("Item pages"))]); m = told(o)
ok("broken for ten days: told at the start, after a day, after a week, and no more", [x[0] for x in m] == [1, 25, 169], m)
d1 = still_open(job("Item pages"), {"Item pages job": {"since": T0 - 25 * H, "seen": T0 - H}}, T0, hour=12)[0]
ok("the message names the job, how long, and that somebody has to look", d1 == [("A day later still broken, Item pages job", "1 day, and nothing repaired it by itself. Somebody has to look. Its last run failed")] and "A week later still broken, Item pages job" in t, d1)
ok("after a week the day's name is gone", sum(n.startswith(("A day later", "A week later")) for n in o[-1][1]) == 1, o[-1])
o, _, _ = go([(0, job()), (1, job("Item pages")), (24, job()), (60, job())]); m = told(o)
ok("repaired within a day: the start and the all-clear only", [x[0] for x in m] == [1, 24], m)
o, _, _ = go([(0, job()), (1, job("Item pages")), (40, job()), (60, job())]); m = told(o)
ok("repaired after a day and a half: the all-clear comes at once", [x[0] for x in m] == [1, 25, 40] and not m[-1][1], m)
o, _, _ = go([(0, job()), (1, job("Fact check")), (100, job("Fact check", "Item pages")), (140, job("Fact check", "Item pages"))]); m = told(o)
ok("a job that has failed for days doesn't hide the next one", 124 in [x[0] for x in m] and "A day later still broken, Item pages job" in m[-1][1], m)
late = lambda j: [C("Jobs still failing", True, "none"), C("Jobs on schedule", False, "late: %s (last success 41h ago); Speed watch (last success never) (GitHub didn't answer for 2 jobs, checked next run)" % j)]
o, _, _ = go([(0, late("Item pages")), (26, late("Item pages"))])
ok("a late job counts as well, each by its name", [n for n in o[-1][1] if n.startswith(("A day later", "A week later"))] == ["A day later still broken, Item pages job", "A day later still broken, Speed watch job"], o[-1])
both = [C("Jobs still failing", False, "Item pages"), C("Jobs on schedule", False, "late: Item pages (last success 41h ago)")]
o, _, _ = go([(0, both), (26, both)]); ok("failing and late is one trouble", sum(n.startswith(("A day later", "A week later")) for n in o[-1][1]) == 1, o[-1])
o, _, _ = go([(0, job("Item pages")), (20, job()), (23, job("Item pages")), (30, job("Item pages"))]); ok("away for three hours, as while it runs again: the same trouble", o[24][1][-1].startswith(("A day later", "A week later")), o[24])
o, _, _ = go([(0, job("Item pages")), (20, job()), (28, job("Item pages")), (40, job("Item pages"))]); ok("away for eight hours: a new trouble", not any(n.startswith(("A day later", "A week later")) for _, f in o for n in f), o[-1])
# a trouble that comes and goes: the Worker tells every name that returns, so the extra line must not return (found in the review)
def often(name, f, most):
    seq = [(h, f(h)) for h in range(0, 24 * 12)]; o, _, _ = go(seq); base = [(h, [c["name"] for c in cs if not c["ok"]]) for h, cs in seq]
    a, b = len(told(o)), len(told(base)); ok("%s, 12 days: at most %d messages more than without this" % (name, most), a - b <= most, [b, a])
    return [n for _, fs in o for n in fs if n.startswith(("A day later", "A week later"))]
often("a small check, away every fourth hour", lambda h: [C("Search basics", h % 4 == 3)], 2 * 2)
often("an urgent check, away every fourth hour", lambda h: [C("Fresh prices", h % 4 == 3)], 2)
often("a late job that runs again every fourth hour", lambda h: [C("Jobs on schedule", h % 4 == 3, "late: Icons (last success %dh ago)" % h)], 2 * 2)
x = often("two failing jobs, one not answered for every fourth hour", lambda h: [C("Jobs still failing", False, "Icons" if h % 4 == 3 else "Icons, Item pages")], 2 * 2)
ok("both jobs were named, after a day and after a week", {"A day later still broken, Icons job", "A week later still broken, Icons job", "A day later still broken, Item pages job", "A week later still broken, Item pages job"} <= set(x), sorted(set(x)))
o, _, _ = go([(0, [C("Scanner health"), C("Accounts backup"), C("Accounts backup, still none today"), C("Discord feeds: market close refused"), C("Scheduled jobs")]), (200, [C("Scanner health"), C("Scheduled jobs")])])
ok("left out: scanner flags, the backup (own reminder), refused posts, a first failure", not any(n.startswith(("A day later", "A week later")) for _, f in o for n in f), o[-1])
x, k = still_open([C("Ledger vs backup")], {"Ledger vs backup": {"since": T0 - 25 * H, "seen": T0 - H, "step": 0}}, T0, hour=3); y, _ = still_open([C("Ledger vs backup")], k, T0 + 5 * H, hour=8)
ok("nothing new at night, then at 8 in the morning", not x and len(y) == 1, [x, y])
z, _ = still_open([C("Ledger vs backup")], {"Ledger vs backup": {"since": T0 - 30 * H, "seen": T0 - H, "step": 1}}, T0, hour=3); ok("what was told by day stays through the night", len(z) == 1, z)
for bad in (None, [], "x", {"Ledger vs backup": None}, {"Ledger vs backup": {"since": "x", "seen": 1}}, {"Ledger vs backup": {"since": float("inf"), "seen": 1}}):
    try: e, k = still_open([C("Ledger vs backup")], bad, T0, hour=12); good = not e and list(k) == ["Ledger vs backup"]
    except Exception as err: good, e = False, err
    ok("a damaged memory starts again and doesn't stop the health check: %r" % (bad,), good, e)
n, _ = still_open([C("!price (api.maplefm.gg)", False, "status 522: " + "y" * 900)], {"!price (api.maplefm.gg)": {"since": T0 - 30 * H, "seen": T0 - H}}, T0, hour=12)
ok("a long text is cut, and no name holds a colon (the Worker reads a name up to it)", len(n[0][1]) < 170 and ":" not in n[0][0], n)
ok("it comes first in the sorted list the message is made from", sorted(["Accounts backup", "!price", "Fresh prices", d1[0][0]]).index(d1[0][0]) == 1)
four = {n: {"since": T0 - 30 * H, "seen": T0 - H} for n in ("Fresh prices", "Ledger vs backup", "Price data", "Zenith listings")}; e, _ = still_open([C(n, False, "z" * 400) for n in four], four, T0, hour=12)
ok("four long troubles leave room in the message: no check's own words twice", sum(len(n) + len(d) for n, d in e) < 560 and "zz" not in str(e), e)
ok("the health check uses it: before the status is written, and its memory is kept", re.search(r"still, still_kept = still_open\(checks, old\.get\(\"open\"\), NOW\)\nfor _name, _detail in still: check\(_name, False, _detail\)[\s\S]*\nfailing = sorted", src) and '"open": still_kept' in src)
print("%d failed" % fails); sys.exit(1 if fails else 0)
