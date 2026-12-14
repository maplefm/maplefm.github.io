"""Tests for tools/jobstart.py: one logical slot per job, filled by whatever starts it first. No network.

  python3 tests/jobstart.py
"""
import os, sys, datetime
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import jobstart as J
ET = J.ET
log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:300]))
    if not cond: fails.append(name)

def at(y, m, d, hh, mm): return datetime.datetime(y, m, d, hh, mm, tzinfo=ET)
def utc(dt): return dt.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

class World:
    """runs: {workflow: [(created, event)]}. Starting a job adds a workflow_dispatch run, as GitHub would."""
    def __init__(self, runs=None, broken=()): self.runs, self.cmds, self.broken, self.now = {k: list(v) for k, v in (runs or {}).items()}, [], set(broken), None
    def lister(self, repo, wf):
        if wf in self.broken: raise RuntimeError("HTTP 502")
        return [{"createdAt": c, "event": e} for c, e in self.runs.get(wf, [])]
    def starter(self, cmd):
        wf = cmd[3]; self.cmds.append(cmd); self.runs.setdefault(wf, []).append((utc(self.now), "workflow_dispatch"))
    def tick(self, now):
        self.now = now
        return [w for w, _, _ in J.main(["x", "o/r"], now=now, lister=self.lister, starter=self.starter)]

old = "2026-12-01T00:00:00Z"
BASE = {wf: [(old, "schedule")] for wf, *_ in J.JOBS}
BASE.update({wf: [("2099-01-01T00:00:00Z", "schedule")] for wf, _ in J.EVERY})   # keep the frequent jobs out of these tests

# Monday Dec 14 2026 is a Monday; Sunday is Dec 13; Tuesday Dec 15
w = World(BASE)
ok("before its time nothing starts", "itemdb.yml" not in w.tick(at(2026, 12, 16, 4, 10)))
got = w.tick(at(2026, 12, 16, 4, 20))
ok("at its time a daily job starts", "itemdb.yml" in got, got)
ok("ten minutes later the same slot is not started again", "itemdb.yml" not in w.tick(at(2026, 12, 16, 4, 30)))
ok("nor hours later", "itemdb.yml" not in w.tick(at(2026, 12, 16, 11, 0)))
ok("the next day is a new slot", "itemdb.yml" in w.tick(at(2026, 12, 17, 4, 20)))

w = World(dict(BASE, **{"itemdb.yml": [(utc(at(2026, 12, 16, 4, 18)), "schedule")]}))
ok("a run GitHub's own schedule started fills the slot", "itemdb.yml" not in w.tick(at(2026, 12, 16, 4, 30)))
w = World(dict(BASE, **{"itemdb.yml": [(utc(at(2026, 12, 16, 4, 0)), "schedule")]}))
ok("a run from before the slot opened does not fill it", "itemdb.yml" in w.tick(at(2026, 12, 16, 4, 30)))

w = World(BASE)
ok("a whole window missed: started late inside the window", "itemdb.yml" in w.tick(at(2026, 12, 16, 15, 0)))
w = World(BASE)
ok("after the window closes the slot is left alone, no backfill", "itemdb.yml" not in w.tick(at(2026, 12, 16, 16, 30)))

# the daily note: a merge's collect run must not fill the slot, a digest must, and the start carries mode=digest
w = World(dict(BASE, **{"news.yml": [(utc(at(2026, 12, 16, 17, 30)), "push")]}))
got = w.tick(at(2026, 12, 16, 17, 40))
ok("news: a merge after 5 PM does not count as the day's note", "news.yml" in got, got)
ok("news: started with mode=digest", any(c[3] == "news.yml" and c[-2:] == ["-f", "mode=digest"] for c in w.cmds), w.cmds)
ok("news: once started it is not started again", "news.yml" not in w.tick(at(2026, 12, 16, 17, 50)))
w = World(dict(BASE, **{"news.yml": [(utc(at(2026, 12, 16, 17, 6)), "schedule")]}))
ok("news: GitHub's own scheduled run fills the slot", "news.yml" not in w.tick(at(2026, 12, 16, 17, 40)))

# weekly jobs only on their day
w = World(BASE)
ok("weekly card: not on a Saturday", "weekly.yml" not in w.tick(at(2026, 12, 12, 17, 30)))
ok("weekly card: on Sunday evening", "weekly.yml" in w.tick(at(2026, 12, 13, 17, 30)))
ok("weekly card: once", "weekly.yml" not in w.tick(at(2026, 12, 13, 18, 30)))
ok("weekly recap: Sunday 8 PM", "weeklyrecap.yml" in w.tick(at(2026, 12, 13, 20, 10)))
ok("fact check: Tuesday only", "factcheck.yml" not in World(BASE).tick(at(2026, 12, 14, 9, 0)) and "factcheck.yml" in World(BASE).tick(at(2026, 12, 15, 9, 0)))
ok("partner check: Monday only", "partners.yml" in World(BASE).tick(at(2026, 12, 14, 9, 0)) and "partners.yml" not in World(BASE).tick(at(2026, 12, 15, 9, 0)))
w = World(BASE)
ok("a window that crosses midnight still belongs to its own day", "weeklyrecap.yml" in w.tick(at(2026, 12, 13, 22, 59)) and "weeklyrecap.yml" not in World(BASE).tick(at(2026, 12, 14, 23, 30)))

# not knowing is not 'not run'
w = World(BASE, broken={"itemdb.yml", "world.yml"})
got = w.tick(at(2026, 12, 16, 6, 0))
ok("if the run list cannot be read, that job is not started", "itemdb.yml" not in got and "world.yml" not in got and "itempages.yml" in got, got)

# the two older entries behave as before
w = World(BASE)
ok("market close still starts just after midnight", "report.yml" in w.tick(at(2026, 12, 16, 0, 5)))
ok("Monday search check unchanged", "seo.yml" in World(BASE).tick(at(2026, 12, 14, 7, 30)) and "seo.yml" not in World(BASE).tick(at(2026, 12, 15, 7, 30)))

# a full simulated week at ten minute ticks: every slot filled exactly once
w = World(BASE); t = at(2026, 12, 14, 0, 0); count = {}
for i in range(7 * 24 * 6):
    for wf in w.tick(t + datetime.timedelta(minutes=10 * i)): count[wf] = count.get(wf, 0) + 1
want = {"report.yml": 7, "seo.yml": 1, "sitecheck.yml": 7, "itemdb.yml": 7, "scanvault.yml": 7, "itemguide.yml": 7, "itempages.yml": 7, "world.yml": 7,
        "speedwatch.yml": 7, "news.yml": 7, "weekly.yml": 1, "weeklyrecap.yml": 1, "partners.yml": 1, "factcheck.yml": 1}
ok("a simulated week: each daily slot once a day, each weekly slot once", count == want, count)
ok("dry run starts nothing", J.main(["x", "o/r", "--dry"], now=at(2026, 12, 16, 6, 0), lister=World(BASE).lister, starter=lambda c: 1 / 0) != [])
ok("the pump is never in the list", not any(wf == "pump.yml" for wf, *_ in J.JOBS) and not any(wf == "pump.yml" for wf, _ in J.EVERY))

# the weekly card's own slot: a Sunday evening start and a Monday morning start are the same week
os.environ.setdefault("DISCORD_HOOKS", "{}")
import discord as D
d = datetime.date
ok("weekly card: Sunday and the Monday after share one slot", D.weekly_slot(d(2026, 12, 13)) == D.weekly_slot(d(2026, 12, 14)) == "2026-12-13")
ok("weekly card: Saturday belongs to the Sunday before, next Sunday is new", D.weekly_slot(d(2026, 12, 19)) == "2026-12-13" and D.weekly_slot(d(2026, 12, 20)) == "2026-12-20")

print("\n".join(log)); print(f"{len(log) - len(fails)} of {len(log)} passed")
sys.exit(1 if fails else 0)
