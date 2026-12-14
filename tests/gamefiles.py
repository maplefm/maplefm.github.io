"""Tests for tools/gamefiles.py, the read only game file monitor. No network: the source is a fake.

  python3 tests/gamefiles.py
"""
import os, sys, json, time, tempfile, subprocess, urllib.parse
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import gamefiles as G

T0 = 1797228000          # 2026-12-14 06:00:00 UTC, the start of a two hour slot
H2 = 7200
log, fails = [], []


def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:300]))
    if not cond: fails.append(name)


PATCH = {"patches": [{"version": "2.0.0", "equipment": {"Old Thing": {}}},
                     {"version": "3.0.0", "equipment": {"Kaiser": {"id": 1}, "Manhole Cover": {"id": 2}},
                      "mobs_new": {"King Clang": {}}, "maps_new": ["Rotting Shaft I"]}]}
WZ12 = [{"region": "GMS", "mapleVersionId": "83", "isReady": True}, {"region": "MCW", "mapleVersionId": "1", "isReady": True},
        {"region": "MCW", "mapleVersionId": "CBT2", "isReady": True}, {"region": "MCW", "mapleVersionId": "1.2", "isReady": True}]
WZ13 = WZ12 + [{"region": "MCW", "mapleVersionId": "1.3", "isReady": True}]


class Fake(G.Http):
    """wz: the version list (or an exception, or junk). have: names the search finds. bad: names whose search fails."""
    def __init__(self, wz=WZ12, have=("Pan Lid",), bad=(), boom=None):
        super().__init__(sleep=lambda s: None)
        self.wz, self.have, self.bad, self.boom, self.urls = wz, set(have), set(bad), boom, []

    def get(self, url):
        self.n += 1; self.urls.append(url)
        if self.boom: self.retries += G.TRIES - 1; raise G.Unavailable(self.boom, "fake")
        if url.endswith("/wz"):
            if isinstance(self.wz, Exception): raise self.wz
            return self.wz
        name = urllib.parse.unquote(url.split("searchFor=")[1].split("&")[0])
        if name in self.bad: raise G.Unavailable("timeout", "fake")
        return [{"id": 7, "name": name}, {"id": 8, "name": name + " (2)"}] if name in self.have else []


def fresh():
    d = tempfile.mkdtemp(prefix="gf")
    p = os.path.join(d, "gamepatch.json"); json.dump(PATCH, open(p, "w"))
    return os.path.join(d, "state.json"), p


def go(state, patch, fake, t, **kw):
    out = []
    code, rec = G.run(state, patch, http=fake, now=t, out=out.append, **kw)
    st = json.load(open(state)) if os.path.exists(state) else None
    return code, rec, st, out


# 1. first successful execution: a baseline, and no event
s, p = fresh()
code, rec, st, _ = go(s, p, Fake(), T0)
ok("1 first run succeeds", code == 0 and rec["status"] == "succeeded", rec)
ok("1 first run is a baseline with no event", st["events"] == [] and st["baseline_at"] == "2026-12-14T06:00:00Z", st["events"])
ok("1 versions exclude test server sets and other regions", st["last_good"]["obs"]["versions"] == ["1", "1.2"], st["last_good"])
ok("1 probes come from the newest patch in the patch record", sorted(st["last_good"]["obs"]["probes"]) == ["item:Kaiser", "item:Manhole Cover", "map:Rotting Shaft I", "mob:King Clang"], st["last_good"]["obs"]["probes"])
ok("1 run record has every standard field", all(k in rec for k in ("job", "run_id", "slot", "started", "finished", "duration_ms", "intended", "verified", "evidence", "error", "retries", "commit", "intervention", "status")), sorted(rec))
ok("1 times are UTC", rec["started"].endswith("Z") and rec["slot"] == "2026-12-14T06", rec)

# 2. no change
code, rec, st, _ = go(s, p, Fake(), T0 + H2)
ok("2 no change: succeeded, no event, no intervention", code == 0 and rec["status"] == "succeeded" and st["events"] == [] and rec["intervention"] is False, rec)

# 3. a newly available version: exactly one event
code, rec, st, _ = go(s, p, Fake(wz=WZ13), T0 + 2 * H2)
ok("3 new version: one event", rec["status"] == "changed" and [(e["kind"], e["detail"]) for e in st["events"]] == [("version_added", "1.3")], st["events"])
ok("3 the event is shadow and unsent", st["events"][0]["shadow"] is True and st["events"][0]["sent"] is False, st["events"])
ok("3 a change asks for a person", rec["intervention"] is True)
code, rec, st, _ = go(s, p, Fake(wz=WZ13), T0 + 3 * H2)
ok("3 the same input again adds no event", len(st["events"]) == 1 and rec["status"] == "succeeded", st["events"])

# 4. a previously missing probe becomes available
code, rec, st, _ = go(s, p, Fake(wz=WZ13, have=("Pan Lid", "Kaiser")), T0 + 4 * H2)
ok("4 probe found: one more event", [(e["kind"], e["detail"]) for e in st["events"]][1:] == [("probe_available", "item:Kaiser")], st["events"])
ok("4 evidence lists what is found", rec["evidence"]["found"] == ["item:Kaiser"], rec["evidence"])

# 5. partial availability: one probe request fails, the rest are read
code, rec, st, _ = go(s, p, Fake(wz=WZ13, have=("Pan Lid", "Kaiser", "King Clang"), bad=("Manhole Cover",)), T0 + 5 * H2)
ok("5 partial: recorded as partial, not as a failure", code == 0 and rec["partial"] is True and rec["evidence"]["unknown"] == ["item:Manhole Cover"], rec)
ok("5 partial: the readable change still raises its event", st["events"][-1]["detail"] == "mob:King Clang", st["events"][-1])
ok("5 partial: the unread probe keeps its last known answer", st["last_good"]["obs"]["probes"]["item:Manhole Cover"] is False, st["last_good"]["obs"]["probes"])
n_events = len(st["events"])

# 6. upstream timeout: failed, last good kept, bounded retries
before = json.dumps(st["last_good"], sort_keys=True)
code, rec, st, _ = go(s, p, Fake(boom="timeout"), T0 + 6 * H2)
ok("6 timeout: exit 3, status failed, category timeout", code == 3 and rec["status"] == "failed" and rec["error"] == "timeout", rec)
ok("6 timeout: the last trusted answer is untouched", json.dumps(st["last_good"], sort_keys=True) == before)
ok("6 timeout: never reported as unchanged", "could not check" in rec["verified"], rec["verified"])
ok("6 timeout: retries are bounded and counted", rec["retries"] == G.TRIES - 1, rec["retries"])

# 7. malformed response
code, rec, st, _ = go(s, p, Fake(wz={"oops": 1}), T0 + 7 * H2)
ok("7 malformed: failed, category malformed, last good kept", code == 3 and rec["error"] == "malformed" and json.dumps(st["last_good"], sort_keys=True) == before, rec)
code, rec, st, _ = go(s, p, Fake(wz=[{"region": "MCW"}, "x"]), T0 + 7 * H2, force=True)
ok("7 malformed entries are refused too", code == 3 and rec["error"] == "malformed", rec)

# 8. empty result: an empty list is not 'no versions', and a search that finds nothing at all is not 'nothing released'
s8, p8 = fresh(); go(s8, p8, Fake(have=("Pan Lid", "Kaiser")), T0)
code, rec, st8, _ = go(s8, p8, Fake(wz=[]), T0 + H2)
ok("8 empty version list: failed as empty, no version_removed event", code == 3 and rec["error"] == "empty" and st8["events"] == [], (rec, st8["events"]))
code, rec, st8, _ = go(s8, p8, Fake(have=()), T0 + 2 * H2)
ok("8 search finding nothing at all: failed as empty, no probe_lost event", code == 3 and rec["error"] == "empty" and st8["events"] == [], (rec, st8["events"]))
ok("8 the found probe is still remembered", st8["last_good"]["obs"]["probes"]["item:Kaiser"] is True)

# 9. missing state: handled as a first run (covered by 1); a dry run writes nothing
s9, p9 = fresh()
code, rec, st9, out = go(s9, p9, Fake(), T0, dry=True)
ok("9 dry run writes no state and says so", st9 is None and not os.path.exists(s9) and any("DRY RUN" in x for x in out), out)

# 10. corrupted state: set aside, new baseline, one event, nothing invented
for label, junk in (("not JSON", "{not json"), ("wrong shape", json.dumps({"schema": 1, "runs": "x"})), ("another file", json.dumps([1, 2, 3]))):
    s10, p10 = fresh(); open(s10, "w").write(junk)
    code, rec, st10, _ = go(s10, p10, Fake(wz=WZ13, have=("Pan Lid", "Kaiser")), T0)
    ok(f"10 corrupted state ({label}): kept aside, baseline, only a state_reset event",
       code == 0 and os.path.exists(s10 + ".corrupt") and open(s10 + ".corrupt").read() == junk and [e["kind"] for e in st10["events"]] == ["state_reset"], st10["events"])

# 11. repeated execution in one slot: the second start does nothing and writes nothing
s11, p11 = fresh(); go(s11, p11, Fake(), T0)
m = os.path.getmtime(s11); f = Fake()
code, rec, st11, _ = go(s11, p11, f, T0 + 600)
ok("11 same slot again: skipped, no request, state untouched", code == 0 and rec["status"] == "skipped" and f.n == 0 and os.path.getmtime(s11) == m and len(st11["runs"]) == 1, rec)
code, rec, st11, _ = go(s11, p11, Fake(), T0 + 900, force=True)
ok("11 --force checks anyway as attempt 2", rec["status"] == "succeeded" and rec["attempt"] == 2 and rec["run_id"].endswith(":2"), rec)
s11b, p11b = fresh(); go(s11b, p11b, Fake(boom="network"), T0)
code, rec, st, _ = go(s11b, p11b, Fake(), T0 + 600)
ok("11 a failed slot is tried again by the next start", rec["status"] == "succeeded" and rec["attempt"] == 2, rec)

# 12. concurrent execution: two processes, one state file, one simulated change: exactly one event
s12, p12 = fresh(); go(s12, p12, Fake(), T0)
child = r'''
import sys, urllib.parse; sys.path.insert(0, %r)
import gamefiles as G
WZ = [{"region": "MCW", "mapleVersionId": v, "isReady": True} for v in ("1", "1.2", "1.3")]
class F(G.Http):
    def get(self, url):
        self.n += 1
        if url.endswith("/wz"): return WZ
        n = urllib.parse.unquote(url.split("searchFor=")[1].split("&")[0])
        return [{"name": n}] if n == "Pan Lid" else []
G.run(sys.argv[1], sys.argv[2], http=F(), now=%d, force=True, out=lambda s: None)
''' % (os.path.join(ROOT, "tools"), T0 + H2)
ps = [subprocess.Popen([sys.executable, "-c", child, s12, p12]) for _ in range(4)]
rc = [q.wait() for q in ps]
st12 = json.load(open(s12))
ok("12 four concurrent checks: all finish, state is valid JSON", rc == [0, 0, 0, 0] and st12["schema"] == 1, rc)
ok("12 four concurrent checks: exactly one event for the one change", [(e["kind"], e["detail"]) for e in st12["events"]] == [("version_added", "1.3")], st12["events"])
ok("12 four concurrent checks: every run recorded once", len(st12["runs"]) == 5 and len({r["run_id"] for r in st12["runs"]}) == 5, [r["run_id"] for r in st12["runs"]])
ok("12 no lock or temp file left behind", sorted(os.listdir(os.path.dirname(s12))) == ["gamepatch.json", "state.json"], os.listdir(os.path.dirname(s12)))

# 13. upstream regression: a version disappears, a found probe disappears
s13, p13 = fresh(); go(s13, p13, Fake(wz=WZ13, have=("Pan Lid", "Kaiser")), T0)
code, rec, st13, _ = go(s13, p13, Fake(wz=WZ13, have=("Pan Lid",)), T0 + H2)
ok("13 a found probe disappearing raises probe_lost", [(e["kind"], e["detail"]) for e in st13["events"]] == [("probe_lost", "item:Kaiser")], st13["events"])
code, rec, st13, _ = go(s13, p13, Fake(wz=WZ12, have=("Pan Lid",)), T0 + 2 * H2)
ok("13 a version disappearing raises version_removed", st13["events"][-1]["kind"] == "version_removed" and st13["events"][-1]["detail"] == "1.3", st13["events"])
code, rec, st13, _ = go(s13, p13, Fake(wz=WZ13, have=("Pan Lid", "Kaiser")), T0 + 3 * H2)
kinds = [(e["kind"], e["detail"]) for e in st13["events"]]
ok("13 coming back after a regression is news again, once", kinds[-2:] == [("version_added", "1.3"), ("probe_available", "item:Kaiser")] and len(kinds) == 4, kinds)
ok("13 a version change alone never claims probes were lost", ("probe_lost", "item:Manhole Cover") not in kinds, kinds)

# 14. recovery after repeated failures
s14, p14 = fresh(); go(s14, p14, Fake(), T0)
for i in range(1, 5): code, rec, st14, _ = go(s14, p14, Fake(boom="network"), T0 + i * H2)
ok("14 three failures in a row raise one source_unreachable, the fourth adds none", [e["kind"] for e in st14["events"]] == ["source_unreachable"] and st14["fails"] == 4, st14["events"])
ok("14 a streak asks for a person", rec["intervention"] is True)
code, rec, st14, _ = go(s14, p14, Fake(), T0 + 5 * H2)
ok("14 recovery raises one source_recovered and clears the streak", [e["kind"] for e in st14["events"]] == ["source_unreachable", "source_recovered"] and st14["fails"] == 0, st14["events"])
code, rec, st14, _ = go(s14, p14, Fake(), T0 + 6 * H2)
ok("14 nothing further after recovery", len(st14["events"]) == 2)
s14b, p14b = fresh(); go(s14b, p14b, Fake(), T0); go(s14b, p14b, Fake(boom="network"), T0 + H2)
code, rec, st, _ = go(s14b, p14b, Fake(), T0 + 2 * H2)
ok("14 one transient failure that recovers raises nothing", st["events"] == [], st["events"])

# limits and hygiene
s15, p15 = fresh()
big = {"patches": [{"version": "9.0.0", "equipment": {"E%d" % i: {} for i in range(80)}}]}; json.dump(big, open(p15, "w"))
f = Fake(); code, rec, st, _ = go(s15, p15, f, T0)
ok("requests per run are capped", f.n <= G.MAX_REQUESTS and len(st["last_good"]["obs"]["probes"]) <= 25, f.n)
s16, p16 = fresh()
for i in range(G.KEEP_RUNS + 25): go(s16, p16, Fake(), T0 + i * H2)
st = json.load(open(s16))
ok("history is capped", len(st["runs"]) == G.KEEP_RUNS and os.path.getsize(s16) < 80_000, (len(st["runs"]), os.path.getsize(s16)))
ok("no request leaves maplestory.io", all(u.startswith("https://maplestory.io/api/") for u in f.urls), f.urls[:2])
src = open(os.path.join(ROOT, "tools", "gamefiles.py")).read().lower()
ok("the monitor never posts, pushes or writes game data", not any(w in src for w in ("discord", "webhook", "git push", "itemdb", "world.json", "urlopen(req, data")), "")
ok("no off limits source", "meow" not in src)
ok("bad patch record is a failure, not a silent empty probe list", go(*((lambda a: (a[0], a[0] + ".nope"))(fresh())), Fake(), T0)[1]["error"] == "patch_record")
ok("Eastern time for the owner", G.eastern("2026-12-14T06:00:00Z") == "Dec 14, 1:00 AM Eastern" and G.eastern("2026-07-04T16:30:00Z") == "Jul 4, 12:30 PM Eastern", G.eastern("2026-12-14T06:00:00Z"))

print("\n".join(log)); print(f"{len(log) - len(fails)} of {len(log)} passed")
sys.exit(1 if fails else 0)
