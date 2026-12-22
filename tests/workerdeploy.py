"""Rehearsal of the independent server deploy. Stand-ins replace git, GitHub and Cloudflare; every name, id and value is
made up; nothing leaves this machine.   python3 tests/workerdeploy.py"""
import os, sys, json, copy, subprocess
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import workerdeploy as W
def _no_network(*a, **k): raise RuntimeError("a request was attempted")
W.urllib.request.urlopen = _no_network                  # Dec 18: blocked from the first line, not only from case 13 on
log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:400]))
    if not cond: fails.append(name)
C = {n: (c * 40) for n, c in (("c1", "1"), ("c2", "2"), ("c3", "3"), ("side", "9"))}            # made-up commit ids; c1 <- c2 <- c3, side is on no line to them
MODS = {"index.js": 'import { a } from "./market.js";\nexport default { async fetch(req, env) { return new Response(env.SITE + a(env.ACCOUNTS)); } };\n', "market.js": "export function a(k) { return k ? 1 : 0; }\n"}
EXP = {"verified": True, "worker": "clubfm-accounts", "main_module": "index.js", "module_dir": "worker/src", "compatibility_date": "2026-10-22", "compatibility_flags": [],
       "keep_kinds": ["kv_namespace", "secret_text", "plain_text", "d1"], "required_checks": ["smoke", "market"], "approval_environment": "production-worker",
       "health": [{"url": "https://example.invalid/me", "expect": 200}, {"url": "https://example.invalid/admin", "expect": 403}],
       "bindings": [{"name": "ACCOUNTS", "kind": "kv_namespace"}, {"name": "SITE", "kind": "plain_text"}, {"name": "SESSION_SECRET", "kind": "secret_text"}, {"name": "OPTIONAL_KEY", "kind": "secret_text", "optional": True}]}
class FGit:
    def __init__(self, head="c2", mods=None): self.head, self.mods, self.parents = C[head], {C["c1"]: MODS, C["c2"]: MODS, C["c3"]: MODS, C["side"]: MODS}, {C["c2"]: C["c1"], C["c3"]: C["c2"]}; self.mods.update(mods or {})
    def main_head(self): return self.head
    def modules(self, sha, d): return dict(self.mods.get(sha, {}))
    def is_ancestor(self, old, new):
        while new: 
            if new == old: return True
            new = self.parents.get(new)
        return False
class FGH:
    def __init__(self, checks=None, env=True, reviewers=True): self.c, self.env, self.rev = checks, env, reviewers
    def checks(self, sha): return {"smoke": "success", "market": "success"} if self.c is None else self.c
    def environment(self, name): return {"reviewers": self.rev} if self.env else None
class FCF:
    """A stand-in account holding the Club FM server and one unrelated server. Records every call."""
    def __init__(self, worker="clubfm-accounts", sees=("clubfm-accounts",), running="c1", bindings=None):
        self.worker, self.sees, self.calls, self.n = worker, list(sees), [], 0
        self.b = bindings if bindings is not None else [{"name": "ACCOUNTS", "kind": "kv_namespace", "value": "SECRETVALUE-id"}, {"name": "SITE", "kind": "plain_text", "value": "SECRETVALUE-site"}, {"name": "SESSION_SECRET", "kind": "secret_text", "value": "SECRETVALUE-session"}]
        self.date, self.flags, self.versions, self.deps = "2026-10-22", [], {"v0": {"msg": W.MARK + C[running] if running else ""}}, [("d0", ["v0"])]
        self.other = {"fieldbook-tracker": "untouched"}; self.hook = {}; self.notes = {}
    def visible_workers(self): self.calls.append("list"); return sorted(self.sees)
    opens, unclear = [], []
    def reach(self): self.calls.append("reach"); return list(self.opens), list(self.unclear)
    def settings(self): self.calls.append("settings"); return {"bindings": [{"name": b["name"], "kind": b["kind"]} for b in self.b], "compatibility_date": self.date, "compatibility_flags": list(self.flags)}
    def active(self):                                    # the live DEPLOYMENT's note, as the real adapter reads it (Dec 18: was the version's)
        d, vs = self.deps[-1]; return {"deployment": d, "version": vs[0] if len(vs) == 1 else None, "message": self.notes.get(d, self.versions[vs[0]]["msg"])}
    def history(self): return [{"deployment": d, "version": vs[0], "message": self.notes.get(d, self.versions[vs[0]]["msg"])} for d, vs in self.deps]
    def upload(self, modules, meta):
        self.calls.append("upload"); self.meta = meta
        if self.hook.get("upload") == "error": raise ConnectionError("dropped")
        self.n += 1; v = "v%d" % self.n; self.versions[v] = {"msg": meta["annotations"]["workers/message"], "mods": dict(modules)}
        if callable(self.hook.get("upload")): self.hook["upload"](self)
        return v
    def promote(self, version, message):
        self.calls.append("promote " + version)
        if self.hook.get("promote") == "refuse": raise getattr(W, "Rejected", PermissionError)("provider refused (HTTP 400)")   # Dec 18 cycle 2: a definite 4xx
        if version not in self.versions: raise KeyError(version)
        self.deps.append(("d%d" % len(self.deps), [version])); self.notes[self.deps[-1][0]] = message
        if self.hook.get("promote") == "lost-answer": self.hook["promote"] = None; raise ConnectionError("answer lost")
        return self.deps[-1][0]
def run(git=None, gh=None, cf=None, exp=None, commit="c2", approved=True, status=None, first_run=False, check=lambda n, s: True):
    recs = []; git, gh, cf, exp = git or FGit(), gh or FGH(), cf or FCF(), exp or EXP
    code = W.deploy(exp, C.get(commit, commit), git, gh, cf, recs.append, approved=approved, first_run=first_run, check=check, status=status or (lambda u: 200 if u.endswith("/me") else 403), wait=lambda s: None)
    return code, recs[-1], cf
def reasons(rec): return [r[0] for r in rec.get("refusals", [])]
def untouched(cf): return not any(c.startswith(("upload", "promote")) for c in cf.calls) and cf.active()["version"] == "v0"

# 1. a correct deployment
code, rec, cf = run()
ok("1 correct: published, exit 0", code == 0 and rec["result"] == "deployed" and cf.active()["version"] == "v1", rec)
ok("1 correct: uploaded as a version first, promoted second", [c for c in cf.calls if c.startswith(("upload", "promote"))] == ["upload", "promote v1"], cf.calls)
ok("1 correct: it sends no settings of its own and asks to keep production's", "bindings" not in cf.meta and cf.meta["keep_bindings"] == EXP["keep_kinds"] and cf.meta["compatibility_date"] == "2026-10-22", cf.meta)
ok("1 correct: the version carries the commit it was built from", W.commit_of(cf.active()["message"]) == C["c2"])
ok("1 correct: the audit record names the commit, both versions and each module's checksum", rec["commit"] == C["c2"] and rec["version"] == "v1" and rec["previous_version"] == "v0" and set(rec["facts"]["modules"]) == {"index.js", "market.js"}, rec)
ok("1 correct: no setting's value reaches the audit record", "SECRETVALUE" not in json.dumps(rec))
ok("1 correct: the unrelated server was never touched", cf.other == {"fieldbook-tracker": "untouched"})
# 2. a missing module
code, rec, cf = run(git=FGit(mods={C["c2"]: {"index.js": MODS["index.js"]}}))
ok("2 missing module: an imported module that is not there is refused before anything changes", code == 2 and "missing-module" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run(git=FGit(mods={C["c2"]: {"market.js": MODS["market.js"]}}))
ok("2 missing module: no main module is refused", code == 2 and "missing-module" in reasons(rec) and untouched(cf), rec)
# 3. an incorrect commit
code, rec, cf = run(commit="2222222")
ok("3 incorrect commit: a short id is refused", code == 2 and reasons(rec) == ["commit"] and untouched(cf), rec)
code, rec, cf = run(commit="c1")
ok("3 incorrect commit: a commit that is not main's newest is refused", code == 2 and "not-main-head" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run(gh=FGH(checks={"smoke": "success", "market": "failure"}))
ok("3 incorrect commit: a commit whose checks did not pass is refused", code == 2 and "checks" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run(gh=FGH(checks={"smoke": "success"}))
ok("3 incorrect commit: a commit with a required check missing is refused", code == 2 and "checks" in reasons(rec) and untouched(cf), rec)
# 4. an older commit over a newer deployment
code, rec, cf = run(cf=FCF(running="c3"))
ok("4 older over newer: production already runs a later commit, so this one is refused", code == 2 and "stale-commit" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run(cf=FCF(running="side"))
ok("4 older over newer: production runs a commit that is not on this one's line: refused", code == 2 and "stale-commit" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run(cf=FCF(running="c2"))
ok("4 older over newer: deploying the same commit again is allowed", code == 0, rec)
code, rec, cf = run(cf=FCF(running=None))
ok("4 older over newer: production with no commit record is refused without the owner's first-run approval", code == 2 and "unknown-running-commit" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run(cf=FCF(running=None), first_run=True)
ok("4 older over newer: with first-run approval it proceeds, once", code == 0 and W.commit_of(cf.active()["message"]) == C["c2"], rec)
# 5. two deployments at once
def other_deploy(cf): cf.versions["vX"] = {"msg": W.MARK + C["c2"]}; cf.deps.append(("dX", ["vX"]))
cfa = FCF(); cfa.hook["upload"] = other_deploy
code, rec, cf = run(cf=cfa)
ok("5 two at once: the run that finds another deploy landed does not promote", code == 2 and rec["result"] == "abandoned" and cf.active()["version"] == "vX" and not any(c.startswith("promote") for c in cf.calls), (rec, cf.calls))
g = FGit(); cfb = FCF(); cfb.hook["upload"] = lambda cf: setattr(g, "head", C["c3"])
code, rec, cf = run(git=g, cf=cfb)
ok("5 two at once: main moving during the run stops the promotion", code == 2 and rec["result"] == "abandoned" and cf.active()["version"] == "v0", rec)
ok("5 two at once: the abandoned upload is left as an unused version, never deleted", "v1" in cf.versions)
# 6. a failed build
code, rec, cf = run(check=lambda n, s: n != "market.js")
ok("6 failed build: a module that does not parse is refused", code == 2 and "build-failed" in reasons(rec) and untouched(cf), rec)
ok("6 failed build: the real syntax check accepts good code and rejects broken code", W.node_check("a.js", MODS["market.js"]) and not W.node_check("b.js", "export function ( {"))
# 7. a missing setting
code, rec, cf = run(cf=FCF(bindings=[{"name": "ACCOUNTS", "kind": "kv_namespace"}, {"name": "SITE", "kind": "plain_text"}]))
ok("7 missing setting: a required setting absent from production is refused", code == 2 and "missing-binding" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run()
ok("7 missing setting: an optional one may be absent", code == 0)
# 8. an unexpected setting
extra = FCF(); extra.b.append({"name": "SOMETHING_NEW", "kind": "secret_text"})
code, rec, cf = run(cf=extra)
ok("8 unexpected setting: production holds a setting nobody listed: refused, and it is left in place", code == 2 and "unexpected-binding" in reasons(rec) and untouched(cf) and any(b["name"] == "SOMETHING_NEW" for b in cf.b), rec)
svc = FCF(); svc.b.append({"name": "OPTIONAL_KEY", "kind": "service"})
code, rec, cf = run(cf=svc)
ok("8 unexpected setting: a setting of a kind the upload would drop is refused", code == 2 and "unkept-kind" in reasons(rec) and untouched(cf), rec)
wrong = FCF(); wrong.b[1]["kind"] = "secret_text"
code, rec, cf = run(cf=wrong)
ok("8 unexpected setting: a setting of the wrong kind is refused", code == 2 and "kind-mismatch" in reasons(rec) and untouched(cf), rec)
d = FCF(); d.date = "2026-10-01"
code, rec, cf = run(cf=d)
ok("8 unexpected setting: a different compatibility date is refused", code == 2 and "compatibility-date" in reasons(rec) and untouched(cf), rec)
e2 = copy.deepcopy(EXP); e2["verified"] = False
code, rec, cf = run(exp=e2)
ok("8 unverified expectation: refused while the expectation is unconfirmed", code == 2 and "expectation-unverified" in reasons(rec) and untouched(cf), rec)
e3 = copy.deepcopy(EXP); e3["bindings"][1]["kind"] = "unknown"
code, rec, cf = run(exp=e3)
ok("8 unverified expectation: one unconfirmed kind is enough to refuse", code == 2 and "unverified-kind" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run(git=FGit(mods={C["c2"]: dict(MODS, **{"market.js": "export function a(k) { return globalThis.x; }\nexport const z = (env) => env.NOT_LISTED;\n"})}))
ok("8 code needs a setting the expectation does not list: refused", code == 2 and "code-needs-unlisted" in reasons(rec) and untouched(cf), rec)
# 9. verification fails after promotion
# Dec 18 cycle 2 (changed expectation): a failed check is NOT put back automatically any more. Cloudflare cannot make a
# write conditional, so a put-back could overwrite a release that landed a moment earlier. The new version stays live,
# the run asks for a person (exit 4) and hands over the live deployment and the earlier verified version.
def broken_v1(cfx):                                     # health fails only while the new version is live, as a broken release would
    return lambda u: 500 if cfx.active()["version"] == "v1" else (200 if u.endswith("/me") else 403)
cf9 = FCF(); code, rec, cf = run(cf=cf9, status=broken_v1(cf9))
ok("9 failed verification: needs a person, exit 4, and nothing is written after the one promotion (cycle 2)", code == 4 and rec["result"] == "needs-a-person" and [c for c in cf.calls if c.startswith("promote")] == ["promote v1"], (rec, cf.calls))
ok("9 failed verification: the run names the live deployment and the earlier verified version, and the rollback that would return to it", (rec.get("live") or {}).get("version") == "v1" and (rec.get("earlier_verified") or {}).get("version") == "v0" and "rollback --to v0" in rec.get("next_step", ""), rec)
code, rec, cf = run(status=lambda u: 500)
ok("9 failed verification: the failed version stays live until a person decides", code == 4 and cf.active()["version"] == "v1", rec)
ok("9 failed verification: the failed version is kept, not deleted", "v1" in cf.versions)
ch = FCF()
orig = ch.settings; state = {"n": 0}
def settings():
    state["n"] += 1
    if state["n"] == 2: ch.b.append({"name": "APPEARED", "kind": "secret_text"})
    return orig()
ch.settings = settings
code, rec, cf = run(cf=ch)
ok("9 failed verification: settings that changed during the deploy count as a failure", code == 4 and rec["result"] == "needs-a-person" and "settings" in rec["why"], rec)
ok("9 failed verification: and nothing is promoted after it", [c for c in cf.calls if c.startswith("promote")] == ["promote v1"], cf.calls)
# 10. an interrupted deployment
i1 = FCF(); i1.hook["upload"] = "error"
code, rec, cf = run(cf=i1)
ok("10 interrupted: a dropped upload leaves production untouched", code == 2 and rec["result"] == "interrupted" and cf.active()["version"] == "v0", rec)
i2 = FCF(); i2.hook["promote"] = "refuse"
code, rec, cf = run(cf=i2)
ok("10 interrupted: a promotion the provider definitely refused is read back and reported as not happened, exit 2", code == 2 and rec["result"] == "refused" and "unchanged" in rec["why"] and cf.active()["version"] == "v0", rec)
i3 = FCF(); i3.hook["promote"] = "lost-answer"
code, rec, cf = run(cf=i3)
ok("10 interrupted: a promotion whose answer was lost is found by asking production, then verified", code == 0 and rec["result"] == "deployed" and cf.active()["version"] == "v1", rec)
# 11 and 12. rollback. Cycle 2: the operator names the live DEPLOYMENT id (--expect-active), not a version
good = lambda u: 200 if u.endswith("/me") else 403
code, rec, cf = run(); out = []; live1 = cf.active()["deployment"]
code = W.rollback(EXP, "v0", cf, out.append, approved=True, status=good, expect_active=live1)
ok("11 rollback: back to the earlier version this tool had made live, verified, exit 0", code == 0 and out[-1]["result"] == "rolled-back" and cf.active()["version"] == "v0", out)
code = W.rollback(EXP, "v1", cf, out.append, approved=True, status=good, expect_active=cf.active()["deployment"])
ok("11 rollback: forward again to a version that was rolled back from is refused; a normal deploy re-verifies it (cycle 2)", code == 2 and cf.active()["version"] == "v0", out[-1])
code, rec, cf = run(); out = []
code = W.rollback(EXP, "v7", cf, out.append, approved=True, expect_active=cf.active()["deployment"])
ok("12 unsupported rollback: a version this tool never made live is refused", code == 2 and out[-1]["result"] == "refused" and cf.active()["version"] == "v1", out)
code, rec, cfx = run(status=lambda u: 500); out = []
W.rollback(EXP, "v0", cfx, out.append, approved=True, status=good, expect_active=cfx.active()["deployment"])
code = W.rollback(EXP, "v1", cfx, out.append, approved=True, status=good, expect_active=cfx.active()["deployment"])
ok("12 unsupported rollback: a version that failed its checks and was taken back can never be returned to", code == 2 and cfx.active()["version"] == "v0", (out, cfx.history()))
code, rec, cf = run(); cf.hook["promote"] = "refuse"; out = []
code = W.rollback(EXP, "v0", cf, out.append, approved=True, expect_active=cf.active()["deployment"])
ok("12 unsupported rollback: when the provider refuses, production is unchanged and it says so", code == 2 and "unchanged" in out[-1]["why"] and cf.active()["version"] == "v1", out)
code = W.rollback(EXP, "v0", cf, out.append, approved=False, expect_active=cf.active()["deployment"])
ok("12 rollback: refused without approval", code == 2 and cf.active()["version"] == "v1")
code = W.rollback(EXP, "v0", cf, out.append, approved=True)
ok("12 rollback: refused when the operator does not state which version is live (Dec 18)", code == 2 and "expect-active" in out[-1]["why"] and cf.active()["version"] == "v1", out[-1])
cf.hook = {}; cf.sees = ["clubfm-accounts", "fieldbook-tracker"]
code = W.rollback(EXP, "v0", cf, out.append, approved=True, expect_active=cf.active()["deployment"])
ok("12 rollback: refused when the credential reaches another server", code == 2 and cf.active()["version"] == "v1")
# 13. the wrong target
code, rec, cf = run(cf=FCF(worker="fieldbook-tracker", sees=("fieldbook-tracker",)))
ok("13 wrong target: a credential or run pointed at another server is refused", code == 2 and "wrong-target" in reasons(rec) and untouched(cf), rec)
real = W.Cloudflare("acct", "tok", "clubfm-accounts")
def _no_network(*a, **k): raise RuntimeError("a request was attempted")
W.urllib.request.urlopen = _no_network                  # this file never lets the real adapter reach the network
for path in ("/scripts/fieldbook-tracker/settings", "/scripts/fieldbook-tracker", "/dispatch/namespaces", "/scripts/clubfm-accounts-2/../fieldbook-tracker"):
    try: real._("GET", path); hit = "no refusal"
    except W.Refuse as e: hit = e.code
    except Exception as e: hit = "network attempted: " + type(e).__name__
    ok("13 wrong target: the real adapter refuses %s before any request is made" % path, hit == "scope", hit)
# 14. the credential reaches too much
code, rec, cf = run(cf=FCF(sees=("clubfm-accounts", "fieldbook-tracker")))
ok("14 scope: a credential that can also see the unrelated server is refused", code == 2 and "credential-too-broad" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run(cf=FCF(sees=()))
ok("14 scope: a credential that can see nothing is refused", code == 2 and "credential-too-broad" in reasons(rec) and untouched(cf), rec)
# 15. approval is not available
code, rec, cf = run(gh=FGH(env=False))
ok("15 approval: no approval environment: refused", code == 2 and "approval-unavailable" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run(gh=FGH(reviewers=False))
ok("15 approval: an environment with no required reviewer: refused", code == 2 and "approval-unavailable" in reasons(rec) and untouched(cf), rec)
code, rec, cf = run(approved=False)
ok("15 approval: a run not started through the environment: refused", code == 2 and "not-approved" in reasons(rec) and untouched(cf), rec)
sp = FCF(); sp.deps.append(("d1", ["v0", "v0b"])); sp.versions["v0b"] = {"msg": ""}
code, rec, cf = run(cf=sp)
ok("production serving two versions at once is refused for a person to settle", code == 2 and "split-deployment" in reasons(rec), rec)
# the files as shipped
exp = json.load(open(os.path.join(ROOT, "tools", "worker-expected.json")))
ok("shipped expectation: marked unverified, so nothing can publish yet", exp["verified"] is False)
ok("shipped expectation: names and kinds only, no value or id", all(set(b) <= {"name", "kind", "optional"} for b in exp["bindings"]) and not __import__("re").search(r"[0-9a-f]{32}", json.dumps(exp)))
skipped = []
if os.path.isdir(os.path.join(ROOT, "worker", "src")):
    src = "\n".join(open(os.path.join(ROOT, "worker", "src", f)).read() for f in sorted(os.listdir(os.path.join(ROOT, "worker", "src"))) if f.endswith(".js"))
    used = set(__import__("re").findall(r"\benv\.([A-Z][A-Z0-9_]*)", src))
    ok("shipped expectation: lists every setting the code on this branch refers to", used <= {b["name"] for b in exp["bindings"]}, sorted(used - {b["name"] for b in exp["bindings"]}))
    mods = {f: open(os.path.join(ROOT, "worker", "src", f)).read() for f in sorted(os.listdir(os.path.join(ROOT, "worker", "src"))) if f.endswith(".js")}
    ok("real modules: all present, all parse, every import resolves", W.check_modules(exp, mods) == [], W.check_modules(exp, mods))
else:   # the standalone review package carries no server code: these two need the repository and are NOT counted
    skipped = ["shipped expectation: lists every setting the code refers to", "real modules: all present, all parse, every import resolves"]
wf = open(os.path.join(ROOT, "tools", "worker-deploy.proposed.yml")).read() if os.path.exists(os.path.join(ROOT, "tools", "worker-deploy.proposed.yml")) else ""
ok("proposed job file: lives outside the workflows folder, so GitHub cannot run it", wf and not os.path.exists(os.path.join(ROOT, ".github", "workflows", "worker-deploy.yml")))
ok("proposed job file: by hand only, one at a time, through the approval environment", "workflow_dispatch" in wf and "schedule" not in wf and "\n  push" not in wf and "cancel-in-progress: false" in wf and "environment: production-worker" in wf)
ok("proposed job file: the credential is given to one step only", wf.count("secrets.CLOUDFLARE_API_TOKEN") == 1 and "\nenv:" not in wf)
print("\n".join(log + ["SKIP (needs the repository's worker/src) " + n for n in skipped])); print("\n%d checks, %d failed%s" % (len(log), len(fails), ", %d skipped: not run, not counted" % len(skipped) if skipped else ""))
sys.exit(1 if fails else 0)
