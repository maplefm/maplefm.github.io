"""Deploy ownership and recovery verification: the reviewer's two findings and the cases around them.
Stand-ins only; every id is made up; the real adapter is blocked from the network.   python3 tests/workerdeploy_races.py

Written first against the unchanged tool at 60852bc493 to reproduce the failures, then kept as the regression suite.
Section numbers follow the owner's development cycle 1 directive, section 20.
  R1  a newer deployment appears while health checks are failing
  R2  a newer deployment appears while health checks are passing
  R3  a newer deployment appears immediately before the put-back (before and inside the unavoidable window)
  R4  the provider accepts a put-back or rollback without restoring the earlier version
  R5  interrupted or ambiguous provider answers
  R6  a hand rollback based on out-of-date production information
"""
import os, sys, json, inspect
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import workerdeploy as W
def _no_network(*a, **k): raise RuntimeError("a request was attempted")
W.urllib.request.urlopen = _no_network                    # nothing in this file may reach the network

log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:500]))
    if not cond: fails.append(name)

C = {n: (c * 40) for n, c in (("c1", "1"), ("c2", "2"), ("c3", "3"))}
MODS = {"index.js": 'import { a } from "./market.js";\nexport default { async fetch(req, env) { return new Response(env.SITE + a(env.ACCOUNTS)); } };\n', "market.js": "export function a(k) { return k ? 1 : 0; }\n"}
EXP = {"verified": True, "worker": "clubfm-accounts", "main_module": "index.js", "module_dir": "worker/src", "compatibility_date": "2026-10-22", "compatibility_flags": [],
       "keep_kinds": ["kv_namespace", "secret_text", "plain_text", "d1"], "required_checks": ["smoke"], "approval_environment": "production-worker",
       "health": [{"url": "https://example.invalid/me", "expect": 200}, {"url": "https://example.invalid/admin", "expect": 403}],
       "bindings": [{"name": "ACCOUNTS", "kind": "kv_namespace"}, {"name": "SITE", "kind": "plain_text"}]}
GOOD = lambda u: 200 if u.endswith("/me") else 403
BAD = lambda u: 500
LIVE = {}
def BROKEN_V1(u):
    """Fails only while v1, the new release, is live: what a broken release looks like."""
    return 500 if LIVE["acct"].deps[-1]["version"] == "v1" else GOOD(u)

class FGit:
    def __init__(self): self.head = C["c2"]; self.parents = {C["c2"]: C["c1"], C["c3"]: C["c2"]}
    def main_head(self): return self.head
    def modules(self, sha, d): return dict(MODS)
    def is_ancestor(self, old, new):
        while new:
            if new == old: return True
            new = self.parents.get(new)
        return False
class FGH:
    def checks(self, sha): return {"smoke": "success"}
    def environment(self, name): return {"reviewers": True}

class Acct:
    """A stand-in Workers account. Deployments are kept oldest first; the last one is live.
    hooks: before_promote(acct, version, message) runs at the start of every promote, before it takes effect;
           promote_mode: None | 'ignore' (answer ok, nothing changes) | 'lost' (takes effect, answer lost)
                         | 'none' (answer carries no id, nothing changes) | 'lost-ignore' (answer lost, nothing changes)
           mode_for: 'all' or 'put-back' or 'rollback' limits promote_mode to those promotions
           active_error_after: active() raises after this many calls"""
    def __init__(self, running="c1"):
        self.worker = "clubfm-accounts"; self.calls = []; self.n = 0; self.active_calls = 0
        self.versions = {"v0": W.MARK + C[running]}
        self.deps = [{"id": "d0", "version": "v0", "message": W.MARK + C[running]}]
        self.before_promote = None; self.promote_mode = None; self.mode_for = "all"; self.active_error_after = None
    def visible_workers(self): return ["clubfm-accounts"]
    def reach(self): return [], []
    def settings(self): return {"bindings": [{"name": "ACCOUNTS", "kind": "kv_namespace"}, {"name": "SITE", "kind": "plain_text"}], "compatibility_date": "2026-10-22", "compatibility_flags": []}
    def active(self):
        self.active_calls += 1
        if self.active_error_after is not None and self.active_calls > self.active_error_after: raise ConnectionError("read failed")
        d = self.deps[-1]; return {"deployment": d["id"], "version": d["version"], "message": d["message"]}
    def history(self): return [{"deployment": d["id"], "version": d["version"], "message": d["message"]} for d in self.deps]
    def upload(self, modules, meta):
        self.n += 1; v = "v%d" % self.n; self.versions[v] = meta["annotations"]["workers/message"]; self.calls.append("upload " + v); return v
    def land(self, version="vX", message=None):
        """Someone else (a browser deploy, another tool) promotes a newer release."""
        if version not in self.versions: self.versions[version] = message or (W.MARK + C["c3"])
        self.deps.append({"id": "dX%d" % len(self.deps), "version": version, "message": message or (W.MARK + C["c3"] + " by someone else")})
    def promote(self, version, message):
        self.calls.append("promote " + version)
        if self.before_promote: self.before_promote(self, version, message)
        kind = "put-back" if message.startswith(W.PUT_BACK) else "rollback" if message.startswith(W.ROLLED) else "deploy"
        mode = self.promote_mode if self.mode_for in ("all", kind) else None
        if mode in ("ignore", "none", "lost-ignore"):
            if mode == "lost-ignore": raise ConnectionError("answer lost")
            return None if mode == "none" else "d-accepted-%d" % len(self.deps)
        d = {"id": "d%d" % len(self.deps), "version": version, "message": message}; self.deps.append(d)
        if mode == "lost": raise ConnectionError("answer lost")
        return d["id"]

def deploy(acct, status=GOOD, git=None):
    LIVE["acct"] = acct; recs = []; code = W.deploy(EXP, C["c2"], git or FGit(), FGH(), acct, recs.append, approved=True, check=lambda n, s: True, status=status, wait=lambda s: None)
    return code, recs[-1]
def live(acct): return acct.deps[-1]["version"]
def promotes_after(acct, marker):
    i = acct.calls.index(marker) if marker in acct.calls else len(acct.calls); return [c for c in acct.calls[i + 1:] if c.startswith("promote")]

def status_that(fn_at, base):
    """A health probe that calls fn_at(n) on every probe (n counts from 1) before answering."""
    st = {"n": 0}
    def s(u):
        st["n"] += 1; fn_at(st["n"]); return base(u)
    return s

# ---- R1: newer deployment during FAILING health checks --------------------------------------------------------------
a = Acct()
code, rec = deploy(a, status_that(lambda n: a.land() if n == 1 else None, BROKEN_V1))
ok("R1 failing checks, newer release lands: the newer release is still live afterwards", live(a) == "vX", [d["version"] for d in a.deps])
ok("R1 failing checks, newer release lands: no promotion of any kind after it landed", not [c for c in a.calls[a.calls.index("promote v1") + 1:] if c.startswith("promote")], a.calls)
ok("R1 failing checks, newer release lands: reported as superseded, needs a person, exit 4", code == 4 and rec.get("result") == "superseded", (code, rec.get("result"), rec.get("why")))

# ---- R2: newer deployment during PASSING health checks --------------------------------------------------------------
a = Acct()
code, rec = deploy(a, status_that(lambda n: a.land() if n == 1 else None, GOOD))
ok("R2 passing checks, newer release lands mid-round: not reported as deployed", rec.get("result") != "deployed" and code != 0, (code, rec.get("result")))
ok("R2 passing checks, newer release lands mid-round: reported as superseded, exit 4", code == 4 and rec.get("result") == "superseded", (code, rec.get("result"), rec.get("why")))
ok("R2 passing checks, newer release lands mid-round: the newer release is untouched", live(a) == "vX" and len(a.deps) == 3, [d["version"] for d in a.deps])
a = Acct()
code, rec = deploy(a, status_that(lambda n: a.land() if n == 2 else None, GOOD))
ok("R2 passing checks, newer release lands on the last probe of the round: not reported as deployed", code == 4 and rec.get("result") == "superseded", (code, rec.get("result")))

# ---- R3: newer deployment immediately before the put-back -----------------------------------------------------------
a = Acct()
code, rec = deploy(a, status_that(lambda n: a.land() if n == 6 else None, BROKEN_V1))       # the last probe of the third failing round
ok("R3 newer release lands after the last failed check, before any put-back: the earlier version is not put back over it", live(a) == "vX" and not promotes_after(a, "promote v1"), (a.calls, [d["version"] for d in a.deps]))
ok("R3 newer release lands after the last failed check: superseded, exit 4", code == 4 and rec.get("result") == "superseded", (code, rec.get("result"), rec.get("why")))
# Dec 18 cycle 2 (changed): there is no automatic put-back any more, so there is no put-back window to land in.
a = Acct()
code, rec = deploy(a, BROKEN_V1)
ok("R3 (cycle 2) failed checks: no put-back is attempted, so no window exists in which a newer release could be overwritten", len([c for c in a.calls if c.startswith("promote")]) == 1 and code == 4, (code, a.calls))
ok("R3 (cycle 2) failed checks: needs a person, the failed version is named as live", rec.get("result") == "needs-a-person" and live(a) == "v1", (code, rec.get("result"), rec.get("why")))

# the same window on the way forward: a newer release lands between the second look and this run's promotion
a = Acct()
a.before_promote = lambda acct, v, m: acct.land() if m.startswith(W.MARK) and v == "v1" else None
code, rec = deploy(a, GOOD)
ok("R3 forward window: a newer release landing between the second look and promotion is found afterwards and reported as overwritten, exit 4", code == 4 and rec.get("result") == "needs-a-person" and "overwr" in (rec.get("why") or ""), (code, rec.get("result"), rec.get("why")))
ok("R3 forward window: no put-back or other promotion follows", len([c for c in a.calls if c.startswith("promote")]) == 1, a.calls)

# ---- R4: provider accepts a put-back or rollback and does not do it -------------------------------------------------
def lid(acct): return acct.deps[-1]["id"]                # cycle 2: a hand rollback names the live DEPLOYMENT
WAITLESS = {"wait": lambda s: None} if "wait" in inspect.signature(W.rollback).parameters else {}
a = Acct(); a.promote_mode = "ignore"; a.mode_for = "put-back"
code, rec = deploy(a, BROKEN_V1)
ok("R4 failed checks: never reported as put back", rec.get("result") != "put-back" and code != 3, (code, rec.get("result")))
ok("R4 failed checks: needs a person, exit 4, says the new version is still live and was not put back", code == 4 and rec.get("result") == "needs-a-person" and "not" in (rec.get("why") or ""), (code, rec.get("result"), rec.get("why")))
a = Acct(); code, rec = deploy(a, GOOD); a.promote_mode = "ignore"; a.mode_for = "rollback"; out = []
rb = W.rollback(EXP, "v0", a, out.append, approved=True, status=GOOD, expect_active=lid(a), **WAITLESS)
ok("R4 hand rollback accepted but not done: not reported as rolled back, exit 4", rb == 4 and out[-1]["result"] != "rolled-back" and live(a) == "v1", (rb, out[-1]))
a = Acct(); a.promote_mode = "none"; a.mode_for = "rollback"; deploy(a, GOOD); out = []
rb = W.rollback(EXP, "v0", a, out.append, approved=True, status=GOOD, expect_active=lid(a), **WAITLESS)
ok("R4 hand rollback answered with no id and not done: needs a person, exit 4", rb == 4 and out[-1].get("result") == "needs-a-person" and live(a) == "v1", (rb, out[-1].get("result"), out[-1].get("why")))

# ---- R5: interrupted or ambiguous answers ---------------------------------------------------------------------------
a = Acct(); a.promote_mode = "lost"; a.mode_for = "deploy"
code, rec = deploy(a, GOOD)
ok("R5 promotion happened, answer lost: found by its own mark and verified, exit 0", code == 0 and rec.get("result") == "deployed" and live(a) == "v1", (code, rec.get("result"), rec.get("why")))
a = Acct(); a.promote_mode = "none"; a.mode_for = "deploy"
code, rec = deploy(a, GOOD)
ok("R5 (cycle 2) promotion answered with no id and nothing changed: not visible after re-reading, but it may still land, so never 'unchanged': needs a person, exit 4", code == 4 and "unchanged" not in (rec.get("why") or "") and live(a) == "v0", (code, rec.get("result"), rec.get("why")))
a = Acct(); a.promote_mode = "lost"; a.mode_for = "deploy"
a.before_promote = lambda acct, v, m: None
orig = a.promote
def lost_then_newer(version, message):
    try: return orig(version, message)
    finally:
        if not message.startswith((W.PUT_BACK, W.ROLLED)): a.land()
a.promote = lost_then_newer
code, rec = deploy(a, GOOD)
ok("R5 promotion happened, answer lost, and a newer release landed right after: not reported as 'production unchanged'", "unchanged" not in (rec.get("why") or "") and code == 4 and rec.get("result") == "superseded", (code, rec.get("result"), rec.get("why")))
a = Acct(); deploy(a, GOOD); a.promote_mode = "lost"; a.mode_for = "rollback"; out = []
rb = W.rollback(EXP, "v0", a, out.append, approved=True, status=GOOD, expect_active=lid(a), **WAITLESS)
ok("R5 hand rollback happened, answer lost: confirmed by reading production, exit 0", rb == 0 and out[-1].get("result") == "rolled-back" and live(a) == "v0", (rb, out[-1].get("result"), out[-1].get("why")))
a = Acct(); deploy(a, GOOD); a.promote_mode = "lost-ignore"; a.mode_for = "rollback"; out = []
rb = W.rollback(EXP, "v0", a, out.append, approved=True, status=GOOD, expect_active=lid(a), **WAITLESS)
ok("R5 hand rollback answer lost and nothing happened: needs a person, exit 4, the version still live is named", rb == 4 and out[-1].get("result") == "needs-a-person" and live(a) == "v1", (rb, out[-1].get("result"), out[-1].get("why")))
a = Acct(); a.active_error_after = 3
code, rec = deploy(a, BROKEN_V1)
ok("R5 production cannot be read after promotion: no blind put-back, needs a person, exit 4", code == 4 and rec.get("result") == "needs-a-person" and not promotes_after(a, "promote v1"), (code, rec.get("result"), a.calls))

# ---- R6: hand rollback on out-of-date information -------------------------------------------------------------------
has_expect = "expect_active" in inspect.signature(W.rollback).parameters
a = Acct(); deploy(a, GOOD)                                                              # v1 live and verified by this tool
a.land("v2", W.MARK + C["c3"])                                                           # a newer verified release goes live after the operator looked
out = []
if has_expect: rb = W.rollback(EXP, "v0", a, out.append, approved=True, status=GOOD, expect_active="d1", **WAITLESS)
else: rb = W.rollback(EXP, "v0", a, out.append, approved=True, status=GOOD)
ok("R6 hand rollback: the tool lets the operator state which version they believe is live", has_expect, "rollback() takes no expected-live argument")
ok("R6 hand rollback: refused when production has moved since the operator looked, and the newer release stays", rb == 2 and live(a) == "v2", (rb, out[-1] if out else None, [d["version"] for d in a.deps]))
a = Acct(); deploy(a, GOOD); out = []
a.before_promote = lambda acct, v, m: acct.land("v2", W.MARK + C["c3"]) if m.startswith(W.ROLLED) else None
rb = W.rollback(EXP, "v0", a, out.append, approved=True, status=GOOD, expect_active=lid(a), **WAITLESS)
ok("R6 hand rollback: a newer release landing inside the window is detected afterwards and reported, exit 4", rb == 4 and "overwr" in (out[-1].get("why") or ""), (rb, out[-1]))
a = Acct(); deploy(a, GOOD); out = []
rb = W.rollback(EXP, "v0", a, out.append, approved=True, status=GOOD, expect_active=lid(a), **WAITLESS)
ok("R6 hand rollback: with correct information it still works and is verified, exit 0", rb == 0 and live(a) == "v0" and out[-1]["result"] == "rolled-back", (rb, out[-1]))

# ---- the real adapter's reading of the deployment list (no network: its request function is replaced) ----------------
real = W.Cloudflare("acct", "tok", "clubfm-accounts")
listing = {"deployments": [{"id": "old", "created_on": "2026-12-01T00:00:00Z", "versions": [{"version_id": "va"}], "annotations": {"workers/message": "a"}},
                           {"id": "new", "created_on": "2026-12-02T00:00:00Z", "versions": [{"version_id": "vb"}], "annotations": {"workers/message": "b"}}]}
real._ = lambda method, path, body=None, ctype=None: listing
ok("adapter: the live deployment is the newest by its own timestamp, whatever order the list comes in", real.active()["deployment"] == "new" and [h["deployment"] for h in real.history()] == ["old", "new"], (real.active(), real.history()))
ok("adapter: history carries deployment ids, so a run can tell its own deployment from someone else's", all("deployment" in h for h in real.history()))

# ---- the ordinary path must still be ordinary ------------------------------------------------------------------------
a = Acct(); code, rec = deploy(a, GOOD)
ok("plain deploy with nobody else around: deployed, exit 0", code == 0 and rec["result"] == "deployed" and live(a) == "v1", (code, rec))
a = Acct(); code, rec = deploy(a, BROKEN_V1)
ok("plain failed deploy with nobody else around (cycle 2): not put back, needs a person, exit 4, the earlier verified version is named", code == 4 and rec["result"] == "needs-a-person" and live(a) == "v1" and (rec.get("earlier_verified") or {}).get("version") == "v0", (code, rec))
ok("audit records never carry anything but ids, versions, times and reasons", all(k in ("action", "at", "commit", "result", "why", "steps", "facts", "version", "previous_version", "run", "refusals", "deployment", "to", "expect_active", "superseded_by", "overwrote", "live", "earlier_verified", "next_step", "answer") for k in rec), sorted(rec))

print("\n".join(log)); print("\n%d checks, %d failed" % (len(log), len(fails)))
sys.exit(1 if fails else 0)
