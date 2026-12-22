"""Tests for tools/qawatch.py (QA outcome watch, report only). Synthetic GitHub answers, no network.

  python3 tests/qawatch.py          (exit 1 on any failed check)

Each planted fault must be caught by the check named for it, for the reason named; a crash never counts as a catch.
"""
import json, os, sys, time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import qawatch  # noqa: E402

fails = 0
NOW = time.mktime(time.strptime("2026-12-20T22:00:00", "%Y-%m-%dT%H:%M:%S")) - time.timezone


def ok(name, cond, detail=""):
    global fails
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(detail) if detail else ""))
    if not cond:
        fails += 1


def iso(h_ago):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(NOW - h_ago * 3600))


def world(**kw):
    """A synthetic GitHub: every report-only workflow has one green run with one green job and no annotations;
    Smoke has a daily scheduled run 5 h ago and a weekly one 2 days ago."""
    w = {"runs": {}, "jobs": {}, "ann": {}, "sched": [], "status": {}, "cancelled": []}
    rid = 100
    for wf in qawatch.REPORT_ONLY:
        rid += 1
        w["runs"][wf] = [{"id": rid, "event": "schedule", "head_branch": "main", "name": wf.split(".")[0], "status": "completed", "conclusion": "success"}]
        w["jobs"][rid] = [{"id": rid * 10, "name": "job", "conclusion": "success"}]
        w["ann"][rid * 10] = [{"annotation_level": "warning", "message": "Node.js 20 is deprecated. The following actions..."}]
    w["sched"] = [{"id": 900, "event": "schedule", "created_at": iso(5), "status": "completed"},
                  {"id": 901, "event": "schedule", "created_at": iso(48), "status": "completed"}]
    w["jobs"][900] = [{"name": "smoke", "conclusion": "success"}, {"name": "qa-faults", "conclusion": "skipped"}]
    w["jobs"][901] = [{"name": "smoke", "conclusion": "skipped"}, {"name": "qa-faults", "conclusion": "success"}]
    w.update(kw)
    return w


def gh_for(w):
    def gh(path):
        if path in w["status"]:
            return w["status"][path], {}
        if "event=schedule" in path:
            return 200, {"workflow_runs": w["sched"]}
        if "status=cancelled" in path:
            return 200, {"workflow_runs": w["cancelled"]}
        if path.startswith("/actions/workflows/"):
            wf = path.split("/")[3]
            return (200, {"workflow_runs": w["runs"][wf]}) if wf in w["runs"] else (404, {})
        if path.startswith("/actions/runs/"):
            rid = int(path.split("/")[3])
            return 200, {"jobs": w["jobs"].get(rid, [])}
        if path.startswith("/check-runs/"):
            return 200, w["ann"].get(int(path.split("/")[2]), [])
        return 404, {}
    return gh


def item(recs, key):
    return [r for r in recs if r["key"] == key][0]


# 1. a healthy world: both checks ok, deprecation warnings are not findings
recs, loud = qawatch.run(gh_for(world()), NOW, None)
ok("healthy: no report-only finding (a deprecation warning is not one)", item(recs, "report-only-findings")["ok"] is True, item(recs, "report-only-findings")["detail"])
ok("healthy: both QA schedules on time", item(recs, "qa-schedules")["ok"] is True, item(recs, "qa-schedules")["detail"])
ok("healthy: method and sample size are in the detail", "jobs read" in item(recs, "report-only-findings")["detail"] and "method" in item(recs, "qa-schedules")["detail"])
ok("first sight of every item is printed once", sorted(loud) == ["main-tests-stopped", "qa-schedules", "report-only-findings"], loud)

# 2. planted: the ledger-vs-vault comparison fails inside a green Scan vault run (Dec 20 2026, run 50642998527)
w = world()
rid = w["runs"]["scanvault.yml"][0]["id"]
w["ann"][rid * 10] = [{"annotation_level": "failure", "message": "Process completed with exit code 1."}]
recs2, loud2 = qawatch.run(gh_for(w), NOW, recs)
f = item(recs2, "report-only-findings")
ok("planted: a failed report-only step in a green run is found, named by workflow and run", f["ok"] is False and "scanvault" in f["detail"] and str(rid) in f["detail"], f["detail"])
ok("planted: only that check turns, the schedules stay ok", item(recs2, "qa-schedules")["ok"] is True)
ok("a new finding is printed", loud2 == ["report-only-findings"], loud2)

# 2b. planted: a whole job marked continue-on-error fails while its run stays green (Smoke's live-market, the scan
# vault's "Ledger vs backup" job from the Finding L fix)
w2 = world()
rid2 = w2["runs"]["smoke.yml"][0]["id"]
w2["jobs"][rid2] = w2["jobs"][rid2] + [{"id": rid2 * 10 + 1, "name": "live-market", "conclusion": "failure"}]
r2b, _ = qawatch.run(gh_for(w2), NOW, None)
f = item(r2b, "report-only-findings")
ok("planted: a failed report-only job inside a green run is found by its job name", f["ok"] is False and "live-market" in f["detail"], f["detail"])

# 2c. the resale monitor (job "Resale predictions" in the scan vault workflow, continue-on-error): a night that exits 1
# (a new flag) or 2 (could not finish), and one that runs past its time limit, are all found
for concl in ("failure", "timed_out"):
    w2 = world()
    rid2 = w2["runs"]["scanvault.yml"][0]["id"]
    w2["jobs"][rid2] = w2["jobs"][rid2] + [{"id": rid2 * 10 + 1, "name": "Resale predictions", "conclusion": concl}]
    f = item(qawatch.run(gh_for(w2), NOW, None)[0], "report-only-findings")
    ok("planted: the resale monitor's job %s inside a green scan vault run is found by name" % concl.replace("_", " "),
       f["ok"] is False and "Resale predictions" in f["detail"] and "scanvault" in f["detail"], f["detail"])
w2 = world()
rid2 = w2["runs"]["scanvault.yml"][0]["id"]
w2["jobs"][rid2] = w2["jobs"][rid2] + [{"id": rid2 * 10 + 1, "name": "Resale predictions", "conclusion": "skipped"}]
ok("the resale job skipped (switched off) is not a finding", item(qawatch.run(gh_for(w2), NOW, None)[0], "report-only-findings")["ok"] is True)

# 2d. a newer green run of a test branch (a manual rehearsal) never hides a failed job of main's latest run
w2 = world()
rid2 = w2["runs"]["scanvault.yml"][0]["id"]
w2["jobs"][rid2] = w2["jobs"][rid2] + [{"id": rid2 * 10 + 1, "name": "Resale predictions", "conclusion": "failure"}]
w2["runs"]["scanvault.yml"].insert(0, {"id": 777, "event": "workflow_dispatch", "head_branch": "claude/resale-monitor", "status": "completed", "conclusion": "success"})
w2["jobs"][777] = [{"id": 7770, "name": "save", "conclusion": "skipped"}, {"id": 7771, "name": "Resale predictions", "conclusion": "success"}]
f = item(qawatch.run(gh_for(w2), NOW, None)[0], "report-only-findings")
ok("a newer green run on another branch does not hide main's failed job", f["ok"] is False and str(rid2) in f["detail"] and "777" not in f["detail"], f["detail"])

# 3. the same finding 15 minutes later: kept, first seen carried over, not printed again
recs3, loud3 = qawatch.run(gh_for(w), NOW + 900, recs2)
ok("the same finding again is not printed again (one note per incident)", loud3 == [], loud3)
ok("first seen is kept across runs, last seen moves", item(recs3, "report-only-findings")["first_seen"] == item(recs2, "report-only-findings")["first_seen"]
   and item(recs3, "report-only-findings")["last_seen"] == int(NOW + 900))

# 4. it clears: printed once as back to ok
recs4, loud4 = qawatch.run(gh_for(world()), NOW + 1800, recs3)
ok("cleared: printed once as ok again", loud4 == ["report-only-findings"] and item(recs4, "report-only-findings")["ok"] is True, loud4)

# 5. planted: the daily Smoke stopped starting (last daily 40 h ago)
w = world()
w["sched"][0]["created_at"] = iso(40)
r5, _ = qawatch.run(gh_for(w), NOW, None)
q = item(r5, "qa-schedules")
ok("planted: a daily QA run that stopped starting is late", q["ok"] is False and "13 8 * * *" in q["detail"] and "40 h ago" in q["detail"], q["detail"])

# 6. planted: the weekly planted-fault run is gone (only daily runs)
w = world()
w["sched"] = w["sched"][:1]
r6, _ = qawatch.run(gh_for(w), NOW, None)
q = item(r6, "qa-schedules")
ok("planted: no weekly run among the scheduled runs is reported", q["ok"] is False and "qa-faults" in q["detail"] and "none among" in q["detail"], q["detail"])

# 7. planted: the weekly run is 9 days old
w = world()
w["sched"][1]["created_at"] = iso(9 * 24)
r7, _ = qawatch.run(gh_for(w), NOW, None)
ok("planted: a weekly run older than 8 days 10 h is late", item(r7, "qa-schedules")["ok"] is False and "216 h ago" in item(r7, "qa-schedules")["detail"], item(r7, "qa-schedules")["detail"])

# 8. planted: the daily run started but its smoke job was skipped
w = world()
w["jobs"][900] = [{"name": "smoke", "conclusion": "skipped"}, {"name": "qa-faults", "conclusion": "skipped"}]
r8, _ = qawatch.run(gh_for(w), NOW, None)
ok("planted: a daily run whose smoke job was skipped is reported", item(r8, "qa-schedules")["ok"] is False and "skipped" in item(r8, "qa-schedules")["detail"], item(r8, "qa-schedules")["detail"])

# 9. a run still going is on time, not late and not skipped
w = world()
w["sched"].insert(0, {"id": 902, "event": "schedule", "created_at": iso(0.2), "status": "in_progress"})
w["jobs"][902] = [{"name": "smoke", "conclusion": None}, {"name": "qa-faults", "conclusion": "skipped"}]
r9, _ = qawatch.run(gh_for(w), NOW, None)
ok("a daily run still going counts as on time", item(r9, "qa-schedules")["ok"] is True, item(r9, "qa-schedules")["detail"])

# 10. GitHub not answering is unknown, never ok and never a finding
w = world(status={"/actions/workflows/smoke.yml/runs?per_page=20&event=schedule": 502})
w["status"]["/actions/workflows/scanvault.yml/runs?branch=main&per_page=10&exclude_pull_requests=true&status=success"] = 502
r10, _ = qawatch.run(gh_for(w), NOW, None)
ok("GitHub not answering for the schedules: unknown (None), not ok", item(r10, "qa-schedules")["ok"] is None, item(r10, "qa-schedules")["detail"])
ok("GitHub not answering for one workflow: unknown, and says which", item(r10, "report-only-findings")["ok"] is None and "scanvault.yml" in item(r10, "report-only-findings")["detail"], item(r10, "report-only-findings")["detail"])

# 10b. planted: a test run on main was cancelled (a waiting job dropped by GitHub); a pull request's older run is normal
cut = lambda i, ev, h, b="main": {"id": i, "head_branch": b, "event": ev, "created_at": iso(h), "status": "completed", "conclusion": "cancelled"}
m = item(qawatch.run(gh_for(world(cancelled=[cut(950, "push", 3), cut(951, "pull_request", 1), cut(952, "push", 60)])), NOW, None)[0], "main-tests-stopped")
ok("planted: a cancelled test run on main is reported, and only that one", m["ok"] is False and m["count"] == 1 and "950" in m["detail"], m["detail"])
m = item(qawatch.run(gh_for(world(cancelled=[cut(951, "pull_request", 1), cut(952, "push", 60), cut(953, "workflow_dispatch", 2, "stack-b")])), NOW, None)[0], "main-tests-stopped")
ok("a pull request's stopped run, an old one and one by hand on another branch are not findings", m["ok"] is True, m["detail"])
w = world(status={"/actions/workflows/smoke.yml/runs?per_page=50&branch=main&status=cancelled": 502})
ok("GitHub not answering about stopped runs: unknown, not ok", item(qawatch.run(gh_for(w), NOW, None)[0], "main-tests-stopped")["ok"] is None)

# 11. a broken answer never crashes the caller
def boom(path):
    raise RuntimeError("synthetic")
r11, _ = qawatch.run(boom, NOW, None)
ok("a crash inside the watch is reported as could-not-run, never raised", all(x["ok"] is None and "could not run" in x["detail"] for x in r11), r11)

# 12. the watchdog keeps it out of "failing" (no DM, no repair) and publishes it under "qa"
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "watchdog.py")).read()
ok("watchdog: failing is built from checks only, qa is published separately",
   'failing = sorted(c["name"] for c in checks if not c["ok"])' in src and '"qa": qa' in src and "qawatch.run(" in src)
wf = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".github", "workflows", "watchdog.yml")).read()
ok("watchdog workflow copies qawatch.py next to the watchdog and may read annotations", "tools/qawatch.py > /tmp/qawatch.py" in wf and "checks: read" in wf)

# 13. the public stream-worlds file (finding M): written recently, version 2, hashes only (report only)
def sw(at_h_ago=0.2, v=2, wh=("10673cff1f1a9e",), zh=("1b0d5b7708c830",), pw=(), px=(), status=200, raw=None):
    doc = {"v": v, "at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(NOW - at_h_ago * 3600)),
           "wh": list(wh), "zh": list(zh), "pw": list(pw), "px": list(px)}
    body = raw if raw is not None else json.dumps(doc)
    return lambda url: (status, body if status == 200 else "", 5)


def swi(get):
    recs, _ = qawatch.run(gh_for(world()), NOW, None, get=get)
    return item(recs, "stream-worlds")


r = swi(sw())
ok("stream worlds: a fresh v2 file of hashes is ok, with method and counts", r["ok"] is True and "method" in r["detail"] and "1 Windia" in r["detail"], r["detail"])
r = swi(sw(at_h_ago=5))
ok("planted: a file not rewritten for 5 h is reported (the pump step fails silently)", r["ok"] is False and "5.0 h ago" in r["detail"], r["detail"])
r = swi(sw(status=404))
ok("planted: the file missing from the live branch is reported", r["ok"] is False and "missing" in r["detail"], r["detail"])
r = swi(sw(v=1))
ok("planted: a version-1 file is reported (the board reads it as no decision)", r["ok"] is False and "not 2" in r["detail"], r["detail"])
r = swi(sw(pw=("10961c495a04c2", "Some Channel|someseller")))
ok("planted: a name in the public file is reported as not a hash (privacy)", r["ok"] is False and "1 pw entries are not hashes" in r["detail"], r["detail"])
r = swi(sw(raw="{not json"))
ok("planted: an unreadable file is reported", r["ok"] is False and "not readable" in r["detail"], r["detail"])
r = swi(sw(status=0))
ok("the file host not answering is unknown (None), not ok and not a finding", r["ok"] is None, r["detail"])
r = swi(lambda url: (_ for _ in ()).throw(RuntimeError("synthetic")))
ok("a crash in the stream-worlds check is could-not-run, never raised", r["ok"] is None and "could not run" in r["detail"], r["detail"])
recs, _ = qawatch.run(gh_for(world()), NOW, None)
ok("without a file reader (older watchdog) the stream-worlds item is simply absent", all(x["key"] != "stream-worlds" for x in recs))
ok("watchdog passes its file reader to the watch", "get=get)" in src)

print("all passed" if not fails else "%d failed" % fails)
sys.exit(1 if fails else 0)
