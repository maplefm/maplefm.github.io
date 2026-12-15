"""Tests for the item list scheduling pilot: tools/slot.py, the job starter's plan, and the job's own script run in a
throwaway repository. No network.   python3 tests/slot.py"""
import os, re, sys, json, shutil, tempfile, subprocess, datetime
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import slot as S
log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:400]))
    if not cond: fails.append(name)
def T(iso): return datetime.datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()
ENV = {"GITHUB_RUN_ID": "501", "GITHUB_RUN_ATTEMPT": "1", "GITHUB_SHA": "abcdef0123456789"}
NOW = T("2026-12-15T09:20:00Z")            # 4:20 AM Eastern, three minutes into the Dec 15 slot
TODAY, YDAY = "itemdb:2026-12-15", "itemdb:2026-12-14"

# ---- slots and the clock
ok("a slot is named for its Eastern date and begins at 4:17 AM Eastern", S.slot_for("itemdb", T("2026-12-15T09:17:00Z"))[0] == TODAY and S.slot_for("itemdb", T("2026-12-15T09:16:59Z"))[0] == YDAY)
ok("just before midnight Eastern is still that day's slot; just after, the same slot until 4:17", S.slot_for("itemdb", T("2026-12-16T04:59:00Z"))[0] == TODAY and S.slot_for("itemdb", T("2026-12-16T05:01:00Z"))[0] == TODAY)
ok("clocks forward, Mar 14 2027: the slot starts at 4:17 daylight time, 08:17 UTC", S.slot_for("itemdb", T("2027-03-14T08:17:00Z"))[0] == "itemdb:2027-03-14" and S.slot_for("itemdb", T("2027-03-14T08:16:59Z"))[0] == "itemdb:2027-03-13")
ok("clocks forward: every day that week has exactly one slot", [S.slot_for("itemdb", T(f"2027-03-{d:02d}T12:00:00Z"))[0][-2:] for d in range(12, 17)] == ["12", "13", "14", "15", "16"])
ok("clocks back, Nov 1 2026: the repeated 1 AM hour belongs to the day before's slot, 4:17 standard time starts the new one", S.slot_for("itemdb", T("2026-11-01T05:30:00Z"))[0] == "itemdb:2026-10-31" and S.slot_for("itemdb", T("2026-11-01T06:30:00Z"))[0] == "itemdb:2026-10-31" and S.slot_for("itemdb", T("2026-11-01T09:17:00Z"))[0] == "itemdb:2026-11-01")
ok("clocks back: the 25 hour day still has one slot, and the next day's starts 24 hours of wall clock later", S.slot_for("itemdb", T("2026-11-02T09:16:59Z"))[0] == "itemdb:2026-11-01" and S.slot_for("itemdb", T("2026-11-02T09:17:00Z"))[0] == "itemdb:2026-11-02")
ok("GitHub's own schedule line (09:17 UTC) always falls inside that day's slot, winter and summer", S.slot_for("itemdb", T("2026-12-15T09:17:30Z"))[0] == TODAY and S.slot_for("itemdb", T("2027-07-04T09:17:30Z"))[0] == "itemdb:2027-07-04")
ok("a handed-in slot name is used only when it is this job's and today's or yesterday's", S.valid_slot("itemdb", TODAY, NOW) and S.valid_slot("itemdb", YDAY, NOW) and not S.valid_slot("itemdb", "itemdb:2026-12-10", NOW) and not S.valid_slot("itemdb", "itemdb:2026-12-16", NOW)
   and not S.valid_slot("itemdb", "world:2026-12-15", NOW) and not S.valid_slot("itemdb", "itemdb:2026-12-15; rm -rf /", NOW) and not S.valid_slot("itemdb", None, NOW))

# ---- what a run decides
E0 = {}
ok("normal start: the pump names the slot and the job builds", S.decide("itemdb", "workflow_dispatch", TODAY, E0, NOW)[:3] == ("build", TODAY, "pump"))
built = S.record("itemdb", E0, "built", TODAY, "pump", 7623, True, NOW, ENV)
ok("the finished build marks its slot done, with the run, the commit and the count", built["slots"][TODAY]["result"] == "built" and built["runs"][-1] == {"run": "501.1", "slot": TODAY, "trigger": "pump", "finished": "2026-12-15T09:20:00Z", "result": "built", "commit": "abcdef0123", "items": 7623, "changed": True}, built)
ok("delayed native start, hours later, same slot: stopped, nothing built", S.decide("itemdb", "schedule", "", built, T("2026-12-16T01:02:00Z"))[:3] == ("skip", TODAY, "github-schedule"))
ok("two sequential starts for one slot: the second is stopped", S.decide("itemdb", "workflow_dispatch", TODAY, built, NOW + 600)[:3] == ("skip", TODAY, "pump"))
dup = S.record("itemdb", built, "skipped-duplicate", TODAY, "github-schedule", now=T("2026-12-16T01:02:00Z"), env=dict(ENV, GITHUB_RUN_ID="777"))
ok("the stopped duplicate is written down and counted, and does not change who did the slot", dup["duplicates_stopped"] == 1 and dup["runs"][-1]["result"] == "skipped-duplicate" and dup["slots"][TODAY]["run"] == "501.1" and dup["last_good"]["run"] == "501.1")
ok("native start when the pump never ran: the slot is worked out from the clock and built", S.decide("itemdb", "schedule", "", E0, T("2026-12-16T01:02:00Z"))[:3] == ("build", TODAY, "github-schedule"))
ok("the next day's slot is not blocked by yesterday's", S.decide("itemdb", "workflow_dispatch", "itemdb:2026-12-16", dup, T("2026-12-16T09:20:00Z"))[:3] == ("build", "itemdb:2026-12-16", "pump"))
m = S.decide("itemdb", "workflow_dispatch", "", built, NOW + 3600)
ok("manual rebuild: always builds, is told apart, and names no slot", m[:3] == ("build", None, "manual"))
man = S.record("itemdb", E0, "built", None, "manual", 7623, True, NOW, ENV)
ok("a manual build fills no slot, so the day's scheduled build still happens once", man["slots"] == {} and man["runs"][-1]["trigger"] == "manual" and S.decide("itemdb", "schedule", "", man, NOW + 7200)[0] == "build")
ok("a build after a change to the builder always runs and fills no slot", S.decide("itemdb", "push", "", built, NOW)[:3] == ("build", None, "push"))
ok("a stale or foreign slot name is treated as a run by hand, never trusted", S.decide("itemdb", "workflow_dispatch", "itemdb:2026-12-01", built, NOW)[:3] == ("build", None, "manual") and S.decide("itemdb", "workflow_dispatch", "world:2026-12-15", built, NOW)[2] == "manual")
failed = S.record("itemdb", E0, "failed", TODAY, "pump", now=NOW, env=ENV)
ok("failed execution: the slot is not marked done", failed["slots"] == {} and failed["runs"][-1]["result"] == "failed" and "last_good" not in failed)
ok("failed then retry: the retry for the same slot builds", S.decide("itemdb", "workflow_dispatch", TODAY, failed, NOW + 900)[:3] == ("build", TODAY, "pump"))
retry = S.record("itemdb", failed, "unchanged", TODAY, "pump", 7623, False, NOW + 900, dict(ENV, GITHUB_RUN_ID="502"))
ok("the retry that finds nothing new still completes the slot", retry["slots"][TODAY]["result"] == "unchanged" and retry["last_good"]["run"] == "502.1" and [r["result"] for r in retry["runs"]] == ["failed", "unchanged"])
ok("interrupted execution (killed, nothing recorded): the slot stays open for the next start", S.decide("itemdb", "schedule", "", E0, NOW + 3600)[0] == "build")
junk = {"job": "itemdb", "slots": "x", "runs": [1, "a", None], "duplicates_stopped": "many"}
ok("a damaged status file never blocks a build", S.decide("itemdb", "schedule", "", junk, NOW)[0] == "build" and S.decide("itemdb", "schedule", "", {"slots": {TODAY: "done"}}, NOW)[0] == "build" and S.decide("itemdb", "schedule", "", {"slots": {TODAY: {"result": "failed"}}}, NOW)[0] == "build")
big = E0
for k in range(120): big = S.record("itemdb", big, "built", f"itemdb:2026-08-{1 + k % 28:02d}" if k < 28 else None, "manual", 1, True, NOW + k, ENV)
ok("the status file is bounded", len(big["runs"]) == S.KEEP_RUNS and len(big["slots"]) <= S.KEEP_SLOTS)
try: S.record("itemdb", E0, "great", TODAY, "pump"); ok("an unknown result is refused", False)
except ValueError: ok("an unknown result is refused", True)

# ---- what the pump's job starter does
run = lambda at, status, conclusion=None, event="workflow_dispatch": {"createdAt": at, "status": status, "conclusion": conclusion, "event": event}
ok("starter, normal: slot open, nothing running, it starts the job with the slot's name", S.plan("itemdb", NOW, E0, []) == ("start", TODAY))
ok("starter: slot done, nothing to do", S.plan("itemdb", NOW + 600, built, [run("2026-12-15T09:18:00Z", "completed", "success")]) == ("wait", "done"))
ok("starter, overlapping attempts: a run already queued or running means no second start", S.plan("itemdb", NOW, E0, [run("2026-12-15T09:18:00Z", "queued")])[0] == "wait" and S.plan("itemdb", NOW, E0, [run("2026-12-15T09:18:00Z", "in_progress")])[0] == "wait")
ok("starter: GitHub's own run in flight for the slot also counts", S.plan("itemdb", NOW, E0, [run("2026-12-15T09:19:00Z", "in_progress", None, "schedule")])[0] == "wait")
ok("starter, failed then retry: one failed try, it starts again", S.plan("itemdb", NOW + 900, failed, [run("2026-12-15T09:18:00Z", "completed", "failure")]) == ("start", TODAY))
ok("starter: three failed tries for a slot and it stops and says so", S.plan("itemdb", NOW + 3000, E0, [run(f"2026-12-15T09:{18 + 10 * k}:00Z", "completed", "failure") for k in range(3)])[0] == "wait" and "left for a person" in S.plan("itemdb", NOW + 3000, E0, [run(f"2026-12-15T09:{18 + 10 * k}:00Z", "completed", "failure") for k in range(3)])[1])
ok("starter: yesterday's failed runs do not count against today's slot", S.plan("itemdb", NOW, E0, [run("2026-12-14T15:00:00Z", "completed", "failure")] * 5) == ("start", TODAY))
ok("starter, missed slot recovery: the pump was down at 4:17 and comes back at 3 PM, the slot is still started", S.plan("itemdb", T("2026-12-15T20:00:00Z"), E0, []) == ("start", TODAY))
ok("starter: a slot missed for more than 20 hours is left to the next slot, not started late", S.plan("itemdb", T("2026-12-16T05:30:00Z"), E0, [])[0] == "wait")
ok("starter: when the status file cannot be read it starts nothing", S.plan("itemdb", NOW, E0, [], readable=False)[0] == "wait")
ok("starter: a manual build this morning does not stop the slot's own build", S.plan("itemdb", NOW + 7200, man, [run("2026-12-15T09:20:00Z", "completed", "success")]) == ("start", TODAY))
js = open(os.path.join(ROOT, "tools", "jobstart.py")).read()
ok("only the item list is run by slot", re.search(r'SLOTTED = \[\("itemdb", "itemdb\.yml", "data/itemdb-status\.json"\)\]', js) is not None)
ok("the starter passes the slot and nothing else", '"-f", "slot=" + what' in js and js.count('"-f"') == 1)

# ---- the job itself, in a throwaway repository
wf = open(os.path.join(ROOT, ".github", "workflows", "itemdb.yml")).read()
ok("workflow: it posts nothing and holds no Discord or outside secret", not re.search(r"discord|DISCORD|secrets\.(?!GITHUB_TOKEN)|curl ", wf))
ok("workflow: one run at a time, and a queued run is not cancelled", re.search(r"(?m)^concurrency: itemdb$", wf) is not None and "cancel-in-progress" not in wf)
ok("workflow: its triggers are a change to the builder or patch record, GitHub's schedule, and a start by hand or by the pump", set(re.findall(r"(?m)^  (\w+):", wf.split("concurrency:")[0])) == {"workflow_dispatch", "push", "schedule"})
import yaml
script = yaml.safe_load(wf)["jobs"]["build"]["steps"][1]["run"]
box = tempfile.mkdtemp(prefix="slotsim"); G = lambda *a, cwd=None: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "push.negotiate=false"] + list(a), cwd=cwd, capture_output=True, text=True)
G("init", "-q", "--bare", os.path.join(box, "origin.git")); seed = os.path.join(box, "seed"); os.makedirs(os.path.join(seed, "tools"))
G("init", "-q", cwd=seed); shutil.copy(os.path.join(ROOT, "tools", "slot.py"), os.path.join(seed, "tools", "slot.py"))
open(os.path.join(seed, "tools", "itemdb.py"), "w").write('import sys, json, os\nif os.environ.get("SIM_FAIL"): sys.exit(1)\njson.dump({"items": [["A", 1], ["B", 2]] + ([["C", 3]] if os.environ.get("SIM_NEW") else [])}, open(sys.argv[1], "w"))\n')
G("add", "-A", cwd=seed); G("commit", "-qm", "main", cwd=seed); G("branch", "-M", "main", cwd=seed); G("push", "-q", os.path.join(box, "origin.git"), "main", cwd=seed)
G("checkout", "-q", "--orphan", "live", cwd=seed); G("rm", "-rfq", ".", cwd=seed); os.makedirs(os.path.join(seed, "data"), exist_ok=True)
open(os.path.join(seed, ".gitignore"), "w").write("data/*.json\n!data/itemdb.json\n"); json.dump({"items": [["A", 1]]}, open(os.path.join(seed, "data", "itemdb.json"), "w"))
G("add", "-f", ".gitignore", "data/itemdb.json", cwd=seed); G("commit", "-qm", "live", cwd=seed); G("push", "-q", os.path.join(box, "origin.git"), "live", cwd=seed)
ws = os.path.join(box, "ws"); G("clone", "-q", os.path.join(box, "origin.git"), ws); G("checkout", "-q", "main", cwd=ws); G("config", "push.negotiate", "false", cwd=ws)
tmpd = os.path.join(box, "tmp"); os.makedirs(tmpd)
sh = os.path.join(box, "run.sh"); open(sh, "w").write(script.replace("/tmp/", tmpd + "/"))
n = [600]
def job(event, slot="", **env):
    n[0] += 1; shutil.rmtree(os.path.join(tmpd, "live"), ignore_errors=True); G("worktree", "prune", cwd=ws); shutil.rmtree(os.path.join(ws, "data"), ignore_errors=True)
    e = dict(os.environ, EVENT=event, SLOT_INPUT=slot, GITHUB_WORKSPACE=ws, GITHUB_RUN_ID=str(n[0]), GITHUB_RUN_ATTEMPT="1", GITHUB_SHA="feedface00", **env)
    r = subprocess.run(["bash", "-e", sh], cwd=ws, env=e, capture_output=True, text=True)
    st = G("show", "live:data/itemdb-status.json", cwd=os.path.join(box, "origin.git")).stdout
    return r.returncode, (json.loads(st) if st else {}), G("log", "live", "-1", "--format=%s", cwd=os.path.join(box, "origin.git")).stdout.strip(), len(json.loads(G("show", "live:data/itemdb.json", cwd=os.path.join(box, "origin.git")).stdout)["items"]), r.stdout + r.stderr
cur = S.slot_for("itemdb")[0]
c, st, msg, items, out = job("workflow_dispatch", cur)
ok("job, pump start: builds, publishes the list and the status together, slot done", c == 0 and items == 2 and st["slots"][cur]["trigger"] == "pump" and st["runs"][-1]["result"] == "built" and msg.startswith("Refresh item list"), (c, msg, out[-300:]))
c, st, msg, items, out = job("schedule")
ok("job, GitHub's late start for the same slot: stops before building, says so, list untouched", c == 0 and st["duplicates_stopped"] == 1 and st["runs"][-1]["result"] == "skipped-duplicate" and st["runs"][-1]["trigger"] == "github-schedule" and "already done" in msg and items == 2, (c, msg, out[-300:]))
c, st, msg, items, out = job("workflow_dispatch", cur)
ok("job, a second pump start for the same slot: stopped too", c == 0 and st["duplicates_stopped"] == 2 and st["slots"][cur]["run"] == "601.1")
c, st, msg, items, out = job("workflow_dispatch", "", SIM_NEW="1")
ok("job, by hand: builds and publishes although the slot is done, recorded as manual with no slot", c == 0 and items == 3 and st["runs"][-1]["trigger"] == "manual" and st["runs"][-1]["slot"] is None and st["runs"][-1]["changed"] is True, (c, msg))
c, st, msg, items, out = job("push", "", SIM_NEW="1")
ok("job, after a change to the builder with nothing new: recorded as unchanged, list not rewritten", c == 0 and st["runs"][-1] ["result"] == "unchanged" and st["runs"][-1]["trigger"] == "push" and "no change" in msg and items == 3)
before = len(st["runs"])
c, st2, msg, items, out = job("workflow_dispatch", "", SIM_FAIL="1")
ok("job, the build itself fails: the job fails, nothing is published, the good list and status stay", c != 0 and len(st2["runs"]) == before and items == 3, (c, out[-200:]))
c, st4, msg, items, out = job("workflow_dispatch", "")
ok("job, after that failure: the next start builds and publishes normally", c == 0 and len(st4["runs"]) == before + 1 and st4["runs"][-1]["result"] in ("built", "unchanged"), (c, out[-200:]))
print("\n".join(log)); print(f"{len(log) - len(fails)} of {len(log)} passed")
sys.exit(1 if fails else 0)
