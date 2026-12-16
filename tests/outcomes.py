"""Tests for tools/outcomes.py. No network: outputs are fixtures, including the two real silent failures of
December 2026 and a copy of a healthy day.   python3 tests/outcomes.py"""
import os, sys, json, copy, tempfile, subprocess
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import outcomes as O
NOW = 1797242400      # 2026-12-14 10:00:00 UTC
H = 3600
log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:400]))
    if not cond: fails.append(name)

ROW = {"item": "Wooden Top", "last3": 250000, "n": 229}
def healthy():
    return {
        "summary-public.json": {"at": (NOW - 600) * 1000, "public": True, "rows": [dict(ROW) for _ in range(1800)], "kpi": {"last": (NOW - 700) * 1000}},
        "ranks.json": {"updated": "2026-12-14T09:35:21+00:00", "who": {str(i): 1 for i in range(1000)}},
        "watchdog.json": {"at": NOW - 1 * H, "ok": True, "checks": [{"name": "c%d" % i, "ok": True} for i in range(31)]},
        "report.json": {"day": "2026-12-13", "generated": "2026-12-14T00:43:49-05:00", "market": {"value": 9.8}, "days": {"2026-12-12": {}, "2026-12-13": {}}, "stats": {"sales": 17239, "items": 1509}},
        "world.json": {"at": NOW - 5 * H, "built": "2026-12-14", "wiki_built": "2026-12-14", "maps": {str(i): {} for i in range(337)}, "mobs": {str(i): {} for i in range(109)}},
        "itemguide.json": {"v": "2026-12-14T09:00:00Z", "items": {str(i): {} for i in range(1424)}, "quests": [{"id": i} for i in range(390)]},
        "itemguide-status.json": {"checked": "2026-12-14T09:01:00Z", "result": "full", "guide_built": "2026-12-14T09:00:00Z", "source_down_since": None, "failed_in_a_row": 0, "reason": None},
        "sitemap.xml": "".join("<url><loc>%d</loc><lastmod>2026-12-%02d</lastmod></url>" % (i, 14 if i < 5 else 1) for i in range(1500)),
        "gamefiles.json": {"fails": 0, "runs": [{"status": "succeeded", "finished": "2026-12-14T08:01:00Z"}]},
        "itemdb-status.json": {"job": "itemdb", "duplicates_stopped": 1, "last_good": {"finished": "2026-12-14T09:21:00Z", "items": 7623, "trigger": "pump", "slot": "itemdb:2026-12-14", "result": "unchanged"}},
        "note-status.json": {"checked": "2026-12-14T09:36:00Z", "note": {"finished": "2026-12-13T22:07:00Z", "status": "delivered", "day": "2026-12-13"}, "last_delivered": {"day": "2026-12-13"}, "waiting": 2, "held": 0},
        "weeklyrecap-status.json": {"built": "2026-12-14T06:10:00Z", "files": 12, "newest_week": "2026-12-07"},
    }
def world(drop=(), **over):
    f = healthy(); f.update(over)
    for k in drop: f.pop(k)
    def get(name, base=None):
        if name not in f: raise O.Missing(name)
        v = f[name]
        if isinstance(v, Exception): raise v
        return v
    return get
def by(res): return {O.key(r): r for r in res["outcomes"] if "evidence_from" in r}
def V(res): return {k: r["verdict"] for k, r in by(res).items()}
def one(job, drop=(), **over): return [r for r in O.run(now=NOW, get=world(drop, **over))["outcomes"] if r["job"] == job and r.get("evidence_from") != "ranks.json"][0]

# ---- a healthy day
res = O.run(now=NOW, get=world())
ok("healthy day: every checkable job is ok", set(V(res).values()) == {"ok"}, V(res))
ok("healthy day: nothing asks for a person", not any(r["intervention"] for r in res["outcomes"]))
ok("each record names what was intended and where the evidence came from", all(r.get("intended") and r.get("evidence_from") for r in res["outcomes"] if r["verdict"] != "unverifiable"))
ok("jobs with nothing public to check are unverifiable, with what to add, and are never counted as ok", sum(1 for r in res["outcomes"] if r["verdict"] == "unverifiable" and r["to_make_it_checkable"]) == len(O.UNVERIFIABLE) == 2 and res["counts"]["ok"] == len(O.CHECKS) == 11)

# ---- known failure 1: the item guide, green every day while keeping a Nov 29 guide (Nov 30 to Dec 14 2026)
OLD = {"v": "2026-11-29T18:16:41Z", "items": {str(i): {} for i in range(1424)}, "quests": [{"id": i} for i in range(390)]}
r = one("itemguide", drop=("itemguide-status.json",), **{"itemguide.json": OLD})
ok("item guide as it really was (no status file): stale, and asks for a person", r["verdict"] == "stale" and r["intervention"] and r["evidence"]["status_file"] is False, r)
ST = {"checked": "2026-12-14T09:01:00Z", "result": "fallback", "guide_built": OLD["v"], "source_down_since": "2026-11-30", "failed_in_a_row": 15, "reason": "HTTP 522"}
r = one("itemguide", **{"itemguide.json": OLD, "itemguide-status.json": ST})
ok("item guide with its status file: degraded, named, with since when, not a silent failure", r["verdict"] == "degraded" and r["degraded_since"] == "2026-11-30" and r["degraded_days"] == 14 and "HTTP 522" in r["degraded"] and r["intervention"] is False, r)
r = one("itemguide", **{"itemguide.json": OLD, "itemguide-status.json": dict(ST, source_down_since="2026-11-01")})
ok("a kept guide older than the limit asks for a person even though it is on purpose", r["verdict"] == "degraded" and r["intervention"] is True, r)
r = one("itemguide", **{"itemguide.json": OLD, "itemguide-status.json": dict(ST, checked="2026-12-10T09:00:00Z")})
ok("a status file that stopped being written is stale: the job itself has stopped", r["verdict"] == "stale" and r["intervention"], r)
r = one("itemguide", **{"itemguide-status.json": dict(healthy()["itemguide-status.json"], guide_built="2026-12-01T00:00:00Z")})
ok("a status that describes a different guide than the one published is implausible", r["verdict"] == "implausible" and "different guide" in r["problems"][0], r)
r = one("itemguide", **{"itemguide.json": {"v": "2026-12-14T09:00:00Z", "items": {"a": {}}, "quests": []}})
ok("a fresh guide that lost its items is implausible, not ok", r["verdict"] == "implausible" and len(r["problems"]) == 2, r)

# ---- known failure 2: a job that stamps a fresh time on nothing new
r = one("pump", **{"summary-public.json": dict(healthy()["summary-public.json"], kpi={"last": (NOW - 9 * H) * 1000})})
ok("board rebuilt on time but no scan for nine hours: degraded and named, not ok", r["verdict"] == "degraded" and "no new scan for 9 hours" in r["degraded"] and r["intervention"] is False, r)
r = one("pump", **{"summary-public.json": dict(healthy()["summary-public.json"], rows=[])})
ok("a fresh price file with no rows is implausible", r["verdict"] == "implausible" and r["intervention"], r)
r = one("pump", **{"summary-public.json": dict(healthy()["summary-public.json"], rows=[{"x": 1}] * 500)})
ok("fresh rows without a name or a price are implausible", r["verdict"] == "implausible", r)
r = one("pump", **{"summary-public.json": dict(healthy()["summary-public.json"], at=(NOW - 50 * 60) * 1000)})
ok("prices 50 minutes old are late, not ok and not yet stale", r["verdict"] == "late" and r["intervention"] is False, r)
r = one("pump", **{"summary-public.json": dict(healthy()["summary-public.json"], at=(NOW - 3 * H) * 1000)})
ok("prices three hours old are stale", r["verdict"] == "stale")
r = one("pump", **{"summary-public.json": dict(healthy()["summary-public.json"], at=(NOW + 2 * H) * 1000)})
ok("a result dated in the future is unknown, never ok", r["verdict"] == "unknown" and r["error"] == "ValueError", r)

# ---- the nightly close
r = one("report", **{"report.json": dict(healthy()["report.json"], day="2026-12-09")})
ok("a close written last night for a day five days ago is implausible", r["verdict"] == "implausible" and "2026-12-09" in r["problems"][0], r)
r = one("report", **{"report.json": dict(healthy()["report.json"], stats={"sales": 0, "items": 0})})
ok("a close for a day with no sales is degraded: explicit nothing to report, not a failure", r["verdict"] == "degraded" and r["intervention"] is False, r)
r = one("report", **{"report.json": dict(healthy()["report.json"], days={"2026-12-12": {}})})
ok("a close missing from its own day list is implausible", r["verdict"] == "implausible", r)

# ---- maps, pages, monitors
r = one("world", **{"world.json": dict(healthy()["world.json"], wiki_down_since="2026-12-05", wiki_built="2026-11-29")})
ok("maps built during the wiki outage: degraded, since Dec 5", r["verdict"] == "degraded" and r["degraded_since"] == "2026-12-05" and r["degraded_days"] == 9, r)
r = one("world", **{"world.json": dict(healthy()["world.json"], maps={"1": {}})})
ok("a fresh map file with one map is implausible", r["verdict"] == "implausible", r)
r = one("itempages", **{"sitemap.xml": "<url><loc>a</loc><lastmod>2026-12-10</lastmod></url>" * 1500})
ok("a sitemap whose newest date is four days old is stale", r["verdict"] == "stale", r)
r = one("itempages", **{"sitemap.xml": "<url><loc>a</loc><lastmod>2026-12-14</lastmod></url>" * 40})
ok("a sitemap with 40 pages is implausible", r["verdict"] == "implausible", r)
r = one("itempages")
ok("a page dated today is not read as the future", r["verdict"] == "ok" and r["age_h"] == 0, r)
r = one("gamefiles", **{"gamefiles.json": {"fails": 4, "fail_since": "2026-12-13T20:00:00Z", "runs": [{"status": "succeeded", "finished": "2026-12-13T20:00:00Z"}, {"status": "failed", "finished": "2026-12-14T08:00:00Z"}]}})
ok("the game file check counts only checks that really read the source", r["verdict"] == "stale" and r["evidence"]["last_status"] == "failed", r)
r = one("gamefiles", **{"gamefiles.json": {"runs": []}})
ok("a monitor that has never succeeded is unknown", r["verdict"] == "unknown")
r = one("watchdog", **{"watchdog.json": dict(healthy()["watchdog.json"], ok=False, checks=[{"name": "Fresh prices", "ok": False}] + [{"name": "c", "ok": True}] * 30)})
ok("the watchdog ran and found a fault: the job's own outcome is degraded and names it, it is not the job failing", r["verdict"] == "degraded" and "Fresh prices" in r["degraded"], r)
r = one("watchdog", **{"watchdog.json": dict(healthy()["watchdog.json"], at=NOW - 12 * H)})
ok("a watchdog file twelve hours old is stale", r["verdict"] == "stale")
# Dec 15 2026: the watchdog publishes hourly, so its absence shows within hours, not half a day
r = one("watchdog", **{"watchdog.json": dict(healthy()["watchdog.json"], at=NOW - 3 * H)})
ok("a watchdog file three hours old is late", r["verdict"] == "late", r["verdict"])
r = one("watchdog", **{"watchdog.json": dict(healthy()["watchdog.json"], at=NOW - 5 * H)})
ok("a watchdog file five hours old is stale", r["verdict"] == "stale", r["verdict"])
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "watchdog.py"), encoding="utf-8").read()
ok("the watchdog publishes its status about hourly even when nothing changed", "NOW - beat > 55 * 60" in src and "6 * 3600" not in src)
r = one("watchdog", **{"watchdog.json": dict(healthy()["watchdog.json"], checks=[{"name": "a", "ok": True}])})
ok("a watchdog that ran one check is implausible", r["verdict"] == "implausible")

# ---- Dec 15 2026: the item list, the daily note and the weekly recap, from their new status records
r = one("itemdb", **{"itemdb-status.json": {"last_good": {"finished": "2026-12-11T09:21:00Z", "items": 7623}}})
ok("item list not built for three days is stale", r["verdict"] == "stale" and r["intervention"])
r = one("itemdb", **{"itemdb-status.json": {"last_good": {"finished": "2026-12-14T09:21:00Z", "items": 40}}})
ok("an item list of 40 items is implausible", r["verdict"] == "implausible")
r = one("itemdb", **{"itemdb-status.json": {"runs": [{"result": "failed"}]}})
ok("an item list with only failed runs on record is unknown, never ok", r["verdict"] == "unknown")
r = one("itemdb", drop=("itemdb-status.json",))
ok("before its first run writes the record, the item list is unverifiable, not unknown and not ok", r["verdict"] == "unverifiable" and r["intervention"] is False and "not been written yet" in r["why"], r)
NS = healthy()["note-status.json"]
r = one("site-updates", **{"note-status.json": dict(NS, note={"status": "skipped", "day": "2026-12-13", "finished": "2026-12-13T22:07:00Z"})})
ok("daily note: a day with nothing to say is ok, an explicit no-change", r["verdict"] == "ok" and r["evidence"]["last_note"] == "skipped", r)
for bad in ("failed", "uncertain", "unsaved", "undetermined"):
    r = one("site-updates", **{"note-status.json": dict(NS, note={"status": bad, "day": "2026-12-13"})})
    ok(f"daily note: a last run that ended {bad} is implausible and asks for a person", r["verdict"] == "implausible" and r["intervention"] and bad in r["problems"][0], r)
r = one("site-updates", **{"note-status.json": dict(NS, note={"status": "delivered", "day": "2026-12-04"})})
ok("daily note, the real Dec 4 to 14 silence: the job keeps running green but its last note is ten days old: caught", r["verdict"] == "implausible" and "2026-12-04" in r["problems"][0], r)
r = one("site-updates", **{"note-status.json": dict(NS, held=40)})
ok("daily note: changes held for the owner are degraded and counted, not a failure", r["verdict"] == "degraded" and "40 changes are held" in r["degraded"] and r["intervention"] is False)
r = one("site-updates", **{"note-status.json": dict(NS, note=None)})
ok("daily note: no scheduled run on record yet is degraded, said plainly", r["verdict"] == "degraded" and "no scheduled daily note run" in r["degraded"])
r = one("site-updates", **{"note-status.json": dict(NS, checked="2026-12-10T09:00:00Z")})
ok("daily note: a status record that stopped being written is stale", r["verdict"] == "stale")
r = one("weeklyrecap", **{"weeklyrecap-status.json": {"built": "2026-12-01T06:10:00Z", "files": 12}})
ok("weekly recap not built for 13 days is stale", r["verdict"] == "stale")
r = one("weeklyrecap", **{"weeklyrecap-status.json": {"built": "2026-12-14T06:10:00Z", "files": 0}})
ok("a weekly recap with no files is implausible", r["verdict"] == "implausible")
ok("the note's status carries no message text, id or name", set(NS) <= {"checked", "runs_on_record", "collect", "note", "last_delivered", "waiting", "held"})

# ---- cannot read
res = O.run(now=NOW, get=world(**{"report.json": TimeoutError("x"), "world.json": {"built": "x"}}))
v = V(res)
ok("an output that cannot be read is unknown, never ok", v["report:report.json"] == "unknown" and v["world:world.json"] == "unknown", v)
ok("unknown asks for a person and names the error class only", all(r["intervention"] and r["error"] in ("TimeoutError", "ValueError") for r in res["outcomes"] if r["verdict"] == "unknown"))
ok("one unreadable output does not disturb the others", sum(1 for x in v.values() if x == "ok") == len(v) - 2, v)
res = O.run(now=NOW, get=world(drop=("ranks.json",)))
ok("a missing output is unknown", V(res)["pump:ranks.json"] == "unknown")
junk = {k: [1, 2, 3] if k != "sitemap.xml" else "" for k in healthy()}
ok("every output replaced by junk: all unknown, no exception", set(V(O.run(now=NOW, get=world(**junk))).values()) == {"unknown"}, V(O.run(now=NOW, get=world(**junk))))

# ---- the record kept for the shadow period
r1 = O.record(O.run(now=NOW, get=world()), {})
ok("first observation: one entry, no changes, the start is kept", len(r1["observations"]) == 1 and r1["changes"] == [] and r1["first_observation"] == "2026-12-14T10:00:00Z")
r2 = O.record(O.run(now=NOW + 2 * H, get=world(**{"summary-public.json": dict(healthy()["summary-public.json"], at=(NOW - 2 * H) * 1000)})), r1)
ok("a change of verdict is written down with from and to", [(c["check"], c["from"], c["to"]) for c in r2["changes"]][:1] == [("pump:summary-public.json", "ok", "stale")] and len(r2["observations"]) == 2, r2["changes"])
big = copy.deepcopy(r2); big["observations"] = [{"at": "2026-01-01T00:00:00Z", "verdicts": {}}] * 900
ok("the record is bounded", len(O.record(O.run(now=NOW, get=world()), big)["observations"]) == O.KEEP_OBS)
ok("one observation per two hour slot", O.same_slot(r1, NOW + 30 * 60) and not O.same_slot(r1, NOW + 2 * H) and not O.same_slot({}, NOW) and not O.same_slot({"observations": "x"}, NOW))
ok("times are UTC and the file says it is shadow", res["checked"] == "2026-12-14T10:00:00Z" and res["shadow"] is True)

# ---- command line, from a folder of files, sitemap aside
d = tempfile.mkdtemp(prefix="oc")
for k, v in healthy().items():
    if k != "sitemap.xml": json.dump(v, open(os.path.join(d, k), "w"))
out = os.path.join(d, "outcomes.json")
real_now = __import__("time").time()
f = healthy(); f["summary-public.json"]["at"] = real_now * 1000; f["summary-public.json"]["kpi"]["last"] = (real_now - 100) * 1000; json.dump(f["summary-public.json"], open(os.path.join(d, "summary-public.json"), "w"))
code = "import sys,runpy;sys.argv=['outcomes.py',%r,'--dir',%r,'--slot'];import outcomes as O;O.SITE='http://127.0.0.1:9';runpy.run_module('outcomes',run_name='__main__')" % (out, d)
p = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=os.path.join(ROOT, "tools"))
j = json.load(open(out)) if os.path.exists(out) else {}
ok("command line: writes its record and exits 0 even with stale and unreadable results", p.returncode == 0 and j.get("schema") == 2 and len(j["observations"]) == 1, p.stderr[-300:])
ok("command line: the price file in the folder was read", by(j)["pump:summary-public.json"]["verdict"] == "ok", by(j).get("pump:summary-public.json"))
p = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=os.path.join(ROOT, "tools"))
ok("command line: a second run in the same slot records nothing", p.returncode == 0 and "already on record" in p.stdout and len(json.load(open(out))["observations"]) == 1, p.stdout)

src = open(os.path.join(ROOT, "tools", "outcomes.py")).read()
ok("it only reads: no posting, no pushing, no credentials, no shell", not any(w in src for w in ("subprocess", "os.environ", "method=", "data=", "hooks(", "Authorization", "discord", "os.system")))
wf = open(os.path.join(ROOT, ".github", "workflows", "maintenance.yml")).read()
step = wf[wf.index("- name: Outcome checks (shadow, read only)"):wf.index("      - run: |", wf.index("- name: Outcome checks (shadow, read only)"))]
ok("workflow: the step cannot fail the job, cannot post, and writes only its own record", "continue-on-error: true" in step and 'DISCORD_HOOKS: ""' in step and "secrets." not in step and step.count("data/outcomes.json") == 3 and "git push" not in step and "curl" not in step, step)
ok("workflow: one observation per slot, read from the checkout", "--dir data --slot" in step)
ok("ms and second timestamps both read", O._ts(1797242042255) == 1797242042.255 and O._ts(1797214515) == 1797214515.0 and O._ts("2026-12-14") is not None and O._ts("nope") is None and O._ts(True) is None)

print("\n".join(log)); print(f"{len(log) - len(fails)} of {len(log)} passed")
sys.exit(1 if fails else 0)
