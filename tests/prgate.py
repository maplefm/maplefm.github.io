"""tools/prgate.py against a made-up GitHub: it merges only when every required check passed on the exact head.
Run: python3 tests/prgate.py"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
import prgate as G

bad = 0
def ok(name, cond, extra=""):
    global bad
    print(("  ok   " if cond else "  FAIL ") + name + ("" if cond else "  | " + str(extra)))
    bad += not cond

CHECKS = ["smoke", "market", "stability"]


class Fake:
    """a pull request on branch b; dispatching smoke.yml makes check runs appear on the head after `delay` polls"""
    def __init__(self, conclusions=None, behind=0, delay=2, merge_status=200, accepts_inputs=True, state="open",
                 app=G.ACTIONS_APP, stale=None, move_base_on_merge=0, never=None):
        self.head, self.state, self.behind = "h1" * 20, state, behind
        self.conclusions = conclusions or {c: "success" for c in CHECKS}
        self.delay, self.merge_status, self.accepts_inputs, self.app = delay, merge_status, accepts_inputs, app
        self.stale = stale or []          # old check runs already on the head (before the dispatch)
        self.move_base_on_merge, self.never = move_base_on_merge, never or set()
        self.calls, self.dispatched, self.polls, self.merged, self.t = [], [], 0, None, 1_800_000_000.0

    def now(self): return self.t
    def sleep(self, s): self.t += s

    def call(self, method, path, body=None):
        self.calls.append((method, path, body))
        if method == "GET" and path.startswith("pulls/"):
            return 200, {"state": self.state, "head": {"sha": self.head, "ref": "b"}, "base": {"ref": "main"}}
        if method == "GET" and path.startswith("compare/"):
            return 200, {"ahead_by": self.behind}
        if method == "PUT" and path.endswith("/update-branch"):
            self.head, self.behind = "h%d" % len(self.calls) * 20, 0
            return 202, {}
        if method == "POST" and path.endswith("/dispatches"):
            if body["inputs"] and not self.accepts_inputs: return 422, {"message": "Unexpected inputs provided"}
            self.dispatched.append((self.head, body["ref"], dict(body["inputs"]), self.t)); self.polls = 0
            return 204, None
        if method == "GET" and path.startswith("commits/"):
            sha = path.split("/")[1]
            self.polls += 1
            runs = list(self.stale)
            for head, _, _, t in self.dispatched:
                if head != sha: continue
                for i, c in enumerate(CHECKS):
                    if c in self.never: continue
                    done = self.polls >= self.delay
                    concl = self.conclusions[c]
                    if getattr(self, "cancel_once", False) and len(self.dispatched) > 1 and concl == "cancelled": concl = "success"
                    runs.append({"id": 100 + i, "name": c, "app": {"id": self.app}, "started_at": G.iso(t + 30),
                                 "status": "completed" if done else "in_progress", "conclusion": concl if done else None})
            return 200, {"check_runs": runs}
        if method == "PUT" and path.endswith("/merge"):
            if body.get("sha") != self.head: return 409, {"message": "Head branch was modified"}
            if self.move_base_on_merge:
                self.move_base_on_merge -= 1; self.behind = 1
                return 405, {"message": "Head branch is out of date"}
            if self.merge_status != 200: return self.merge_status, {"message": "nope"}
            self.merged = (body["sha"], body["merge_method"])
            return 200, {"merged": True, "sha": "m" * 40}
        return 404, {}


def run(f, dry=False, inputs=None, wait=3600, rounds=3):
    log = []
    rc = G.gate(f, 7, "smoke.yml", CHECKS, {"required_only": "true"} if inputs is None else inputs, wait, rounds, "squash",
                dry, now=f.now, sleep=f.sleep, say=log.append, poll=60)
    return rc, log


f = Fake(); rc, log = run(f)
ok("every check passed on the head: merged, squash, the head named", rc == 0 and f.merged == (f.head, "squash"), log)
ok("the checks were started on the PR's own branch, with the inputs", f.dispatched and f.dispatched[0][1] == "b" and f.dispatched[0][2] == {"required_only": "true"})

for c in CHECKS:
    f = Fake(conclusions=dict({x: "success" for x in CHECKS}, **{c: "failure"})); rc, log = run(f)
    ok("%s failed: nothing merged, exit 1" % c, rc == 1 and f.merged is None and any(c + "=failure" in l for l in log), log)

f = Fake(conclusions={"smoke": "success", "market": "cancelled", "stability": "success"}); rc, log = run(f)
ok("a check cancelled every round is never a pass: out of rounds, nothing merged", rc == 2 and f.merged is None and len(f.dispatched) == 3, log)
f = Fake(conclusions={"smoke": "success", "market": "cancelled", "stability": "success"}); f.cancel_once = True; rc, log = run(f)
ok("a check cancelled once (its slot taken): the checks start again and the head merges only once all three passed",
   rc == 0 and len(f.dispatched) == 2 and f.merged, log)
f = Fake(conclusions={"smoke": "failure", "market": "cancelled", "stability": "success"}); rc, _ = run(f)
ok("a failure next to a cancellation is a failure: nothing merged, exit 1", rc == 1 and f.merged is None and len(f.dispatched) == 1)
f = Fake(conclusions={"smoke": "success", "market": "skipped", "stability": "success"}); rc, _ = run(f)
ok("a skipped required check is not a pass", rc == 1 and f.merged is None)

f = Fake(never={"stability"}); rc, log = run(f, wait=600)
ok("a required check that never appears: timed out, nothing merged, exit 2", rc == 2 and f.merged is None, log)

f = Fake(app=99); rc, _ = run(f, wait=600)
ok("check runs from another app never count", rc == 2 and f.merged is None)

old = [{"id": 1, "name": c, "app": {"id": G.ACTIONS_APP}, "started_at": "2020-01-01T00:00:00Z", "status": "completed", "conclusion": "success"} for c in CHECKS]
f = Fake(stale=old, never={"market"}); rc, _ = run(f, wait=600)
ok("an old passing run from before the dispatch never stands in for a missing one", rc == 2 and f.merged is None)

f = Fake(behind=3); h0 = f.head; rc, log = run(f)
ok("main moved: the branch is brought up to date first, checked and merged at the NEW head",
   rc == 0 and f.merged and f.merged[0] != h0 and f.dispatched[0][0] == f.merged[0], log)

f = Fake(move_base_on_merge=1); rc, log = run(f)
ok("main moves while the checks run: GitHub refuses, next round updates, re-checks the new head, merges",
   rc == 0 and len(f.dispatched) == 2 and f.dispatched[1][0] == f.merged[0] and f.dispatched[0][0] != f.merged[0], log)

f = Fake(move_base_on_merge=5); rc, log = run(f, rounds=3)
ok("main keeps moving: out of rounds, nothing merged, exit 2", rc == 2 and f.merged is None, log)

f = Fake(accepts_inputs=False); rc, log = run(f)
ok("an older workflow without the input: started again without it, still checked before merging",
   rc == 0 and f.dispatched[0][2] == {} and f.merged, log)

f = Fake(); rc, log = run(f, dry=True)
ok("dry run: checks wait and pass, nothing merged, exit 0", rc == 0 and f.merged is None and any("would merge" in l for l in log), log)

f = Fake(state="closed"); rc, _ = run(f)
ok("a closed PR: nothing started, nothing merged", rc == 1 and not f.dispatched and f.merged is None)

f = Fake(merge_status=403); rc, _ = run(f)
ok("GitHub refuses the merge for another reason: exit 2, never retried as a pass", rc == 2 and f.merged is None)

print("%d failures" % bad)
sys.exit(1 if bad else 0)
