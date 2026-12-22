"""Deploy safety, development cycle 2 (owner directive section 13). Stand-ins only; every id is made up; the real
adapter is blocked from the network.   python3 tests/workerdeploy_safety.py

Written first against the unchanged tool (11130a9af7) to record what it did, then kept as the regression suite.

Every check carries one category, and the totals are reported per category, never mixed:
  PREVENTION  the tool's behaviour guarantees it does not overwrite a newer release, or claim a success, in that
              scenario: it saw the other release and did not write, or it does not write at all at that point.
  DETECTION   the unavoidable case: a release lands in the moment between the tool's last read and its own
              promotion. The overwrite HAPPENS. The check only proves it is found, reported and not compounded.
              A detection check is never counted as prevention.
  RECOVERY    the provider misbehaves (ignores, delays, answers ambiguously, rejects, goes away) or a restored version
              is unhealthy: the tool reports only what production was read back to show, and never a false success.
"""
import os, sys, json, inspect, datetime
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import workerdeploy as W
def _no_network(*a, **k): raise RuntimeError("a request was attempted")
W.urllib.request.urlopen = _no_network                     # nothing in this file may reach the network

log, fails, cats = [], [], {"PREVENTION": [0, 0], "DETECTION": [0, 0], "RECOVERY": [0, 0]}
def ok(cat, name, cond, detail=""):
    cats[cat][0] += 1
    if not cond: cats[cat][1] += 1; fails.append(name)
    log.append(("ok  " if cond else "FAIL") + " [%s] " % cat + name + ("" if cond else "  " + str(detail)[:400]))
def guarded(cat, name, fn):
    """A scenario that crashes is a failed check, never a pass."""
    try: fn()
    except Exception as e: ok(cat, name + " (scenario crashed)", False, "%s: %s" % (type(e).__name__, e))

C = {n: (c * 40) for n, c in (("c1", "1"), ("c2", "2"), ("c3", "3"))}
MODS = {"index.js": 'import { a } from "./market.js";\nexport default { async fetch(req, env) { return new Response(env.SITE + a(env.ACCOUNTS)); } };\n', "market.js": "export function a(k) { return k ? 'ok' : 'no'; }\n"}
EXP = {"verified": True, "worker": "clubfm-accounts", "main_module": "index.js", "module_dir": "worker/src", "compatibility_date": "2026-10-22", "compatibility_flags": [],
       "keep_kinds": ["kv_namespace", "secret_text", "plain_text", "d1"], "required_checks": ["smoke"], "approval_environment": "production-worker",
       "health": [{"url": "https://example.invalid/me", "expect": 200}, {"url": "https://example.invalid/admin", "expect": 403}],
       "bindings": [{"name": "ACCOUNTS", "kind": "kv_namespace"}, {"name": "SITE", "kind": "plain_text"}]}
def iso(sec_ago): return (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=sec_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")
REJECTED = getattr(W, "Rejected", PermissionError)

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
    """A stand-in Workers account. Deployments oldest first; the last one is live. Every read (and every health probe,
    through deploy() below) counts in self.reads; land_at_read=k lands a newer release just before read k is answered.
    promote modes: None | 'ignore' (answers with an id, nothing happens) | 'reject' (a definite 4xx refusal)
      | 'lost' (happens, answer lost) | 'timeout-later' (answer lost, lands after `delay` more reads)
      | 'bogus-id' (happens, answers with someone else's id) | 'noid' (happens, answer carries no id)"""
    def __init__(self, first_age=86400, first_msg=None):
        self.worker = "clubfm-accounts"; self.calls = []; self.n = 0; self.reads = 0; self.land_at_read = None; self.landed = False
        self.deps = [self._d("d0", "v0", first_msg or (W.MARK + C["c1"] + " run:aaaaaaaaaaaa"), iso(first_age))]
        self.before_promote = None; self.mode = None; self.mode_for = "all"; self.delay = 2; self.pending = None; self.down_after = None
        self.split = False; self.bad_versions = set()
    def _d(self, i, v, m, t, trig="api", versions=None): return {"id": i, "version": v, "message": m, "created_on": t, "triggered_by": trig, "versions": versions or [v]}
    def _read(self):
        self.reads += 1
        if self.down_after is not None and self.reads > self.down_after: raise ConnectionError("control plane unavailable")
        if self.pending and self.reads >= self.pending[0]: self.deps.append(self.pending[1]); self.pending = None
        if self.land_at_read is not None and self.reads == self.land_at_read and not self.landed: self.land(); self.landed = True
    def land(self, version="vX", message=None, split=False, same_version=False):
        """Someone else (a browser deploy, another tool) makes a deployment."""
        if same_version: version = self.deps[-1]["version"]
        vs = [self.deps[-1]["version"], version] if split else [version]
        self.deps.append(self._d("dX%d" % len(self.deps), None if split else version, message or (W.MARK + C["c3"] + " by someone else"), iso(0), "dashboard", vs))
    def _pub(self, d):
        return {"deployment": d["id"], "version": d["version"], "message": d["message"], "created_on": d["created_on"], "triggered_by": d["triggered_by"], "split": len(d["versions"]) > 1}
    def visible_workers(self): self._read(); return ["clubfm-accounts"]
    def reach(self): return [], []
    def settings(self): self._read(); return {"bindings": [{"name": "ACCOUNTS", "kind": "kv_namespace"}, {"name": "SITE", "kind": "plain_text"}], "compatibility_date": "2026-10-22", "compatibility_flags": []}
    def active(self): self._read(); return self._pub(self.deps[-1])
    def history(self): self._read(); return [self._pub(d) for d in self.deps]
    def upload(self, modules, meta): self.n += 1; v = "v%d" % self.n; self.calls.append("upload " + v); return v
    def promote(self, version, message):
        self.calls.append("promote " + version)
        if self.before_promote: self.before_promote(self, version, message)
        kind = "rollback" if message.startswith(W.ROLLED) else "put-back" if message.startswith(W.PUT_BACK) else "deploy"
        mode = self.mode if self.mode_for in ("all", kind) else None
        if mode == "ignore": return "d-accepted"
        if mode == "reject": raise REJECTED("400 the provider refused this deployment")
        d = self._d("d%d" % len(self.deps), version, message, iso(0))
        if mode == "timeout-later": self.pending = (self.reads + self.delay, d); raise TimeoutError("no answer in time")
        self.deps.append(d)
        if mode == "lost": raise ConnectionError("answer lost")
        if mode == "bogus-id": return "d-someone-else"
        if mode == "noid": return None
        return d["id"]
    def live(self): return self.deps[-1]["version"]
    def live_id(self): return self.deps[-1]["id"]
    def promotes(self): return [c for c in self.calls if c.startswith("promote")]

def probe(acct, healthy_unless_live=()):
    def s(url):
        acct._read()
        if acct.deps[-1]["version"] in healthy_unless_live or acct.deps[-1]["version"] in acct.bad_versions: return 500
        return 200 if url.endswith("/me") else 403
    return s
def deploy(acct, broken=()):
    recs = []
    kw = dict(approved=True, check=lambda n, s: True, status=probe(acct, broken), wait=lambda s: None)
    code = W.deploy(EXP, C["c2"], FGit(), FGH(), acct, recs.append, **kw)
    return code, recs[-1]
HAS_EXPECT = "expect_active" in inspect.signature(W.rollback).parameters
def rollback(acct, to, expect, broken=()):
    out = []
    kw = dict(approved=True, status=probe(acct, broken))
    if HAS_EXPECT: kw["expect_active"] = expect
    if "wait" in inspect.signature(W.rollback).parameters: kw["wait"] = lambda s: None
    code = W.rollback(EXP, to, acct, out.append, **kw)
    return code, out[-1]
def why(rec): return rec.get("why") or ""

# =====================================================================================================================
# PREVENTION
# P1/P2: a newer release lands at EVERY read the tool makes, one scenario per read, with passing and with failing checks
def sweep(broken, label):
    base = Acct(); code0, rec0 = deploy(base, broken); total = base.reads
    pre = None
    a = Acct(); a.before_promote = lambda acct, v, m: None if hasattr(acct, "_pre") else setattr(acct, "_pre", acct.reads); deploy(a, broken); pre = getattr(a, "_pre", None)
    bad_pre, bad_post = [], []
    for k in range(1, total + 1):
        a = Acct(); a.land_at_read = k; code, rec = deploy(a, broken)
        mine = [c for c in a.promotes() if c == "promote v1"]
        if pre is not None and k <= pre:
            if mine or a.live() != "vX" or code == 0: bad_pre.append((k, code, rec.get("result"), a.promotes()))
        else:
            after = a.promotes()[1:] if mine else a.promotes()
            if after or a.live() != "vX" or code == 0 or rec.get("result") == "deployed": bad_post.append((k, code, rec.get("result"), a.promotes()))
    ok("PREVENTION", "P1 %s: a newer release seen at any of the %d reads before promotion: this run never promotes, the newer release stays, no success" % (label, pre or 0), pre is not None and not bad_pre, bad_pre[:3])
    ok("PREVENTION", "P2 %s: a newer release landing at any of the %d reads after promotion: no further write, the newer release stays live, never reported as deployed" % (label, total - (pre or 0)), not bad_post, bad_post[:3])
guarded("PREVENTION", "P1/P2 sweep with passing checks", lambda: sweep((), "passing checks"))
guarded("PREVENTION", "P1/P2 sweep with failing checks", lambda: sweep(("v1",), "failing checks"))

def p3():
    a = Acct(); code, rec = deploy(a, ("v1",))
    ok("PREVENTION", "P3 failed checks, nobody else around: no automatic put-back (no second promotion)", a.promotes() == ["promote v1"], a.promotes())
    ok("PREVENTION", "P3 failed checks: needs a person, exit 4", code == 4 and rec.get("result") != "put-back", (code, rec.get("result"), why(rec)))
    ok("PREVENTION", "P3 failed checks: the owner is given the live deployment and version and the earlier verified version", (rec.get("live") or {}).get("version") == "v1" and (rec.get("live") or {}).get("deployment") == a.live_id() and (rec.get("earlier_verified") or {}).get("version") == "v0", (rec.get("live"), rec.get("earlier_verified")))
guarded("PREVENTION", "P3", p3)

def p4():
    a = Acct(); deploy(a); mine = a.live_id(); a.land("v2", W.MARK + C["c3"])
    code, rec = rollback(a, "v0", mine)
    ok("PREVENTION", "P4 stale operator rollback (production moved after they looked): refused, nothing written, newer release stays", code == 2 and a.live() == "v2" and a.promotes() == ["promote v1"], (code, why(rec), a.promotes()))
guarded("PREVENTION", "P4", p4)

def p5():
    # (a) during verification: the same version is redeployed as a new deployment
    a = Acct(); calls = {"n": 0}
    orig = a.settings
    def settings_then_redeploy():
        r = orig(); calls["n"] += 1
        if calls["n"] == 2: a.land(same_version=True)          # the second settings read is inside the first health round
        return r
    a.settings = settings_then_redeploy
    code, rec = deploy(a)
    ok("PREVENTION", "P5 a new deployment of the SAME version during checks: identity changed, so no success is claimed and nothing is written", code == 4 and rec.get("result") != "deployed" and a.promotes() == ["promote v1"], (code, rec.get("result"), a.promotes()))
    # (b) a hand rollback that names only the version, after a same-version redeploy
    a = Acct(); deploy(a); a.land(same_version=True)
    code, rec = rollback(a, "v0", "v1")
    ok("PREVENTION", "P5 hand rollback naming only a version: refused, because a version alone cannot tell a redeploy apart", code == 2 and a.live_id().startswith("dX"), (code, why(rec)))
    # (c) a hand rollback naming the old deployment of the same version
    a = Acct(); deploy(a); old = a.live_id(); a.land(same_version=True)
    code, rec = rollback(a, "v0", old)
    ok("PREVENTION", "P5 hand rollback naming the earlier deployment of the same version: refused, nothing written", code == 2 and a.live_id().startswith("dX"), (code, why(rec)))
guarded("PREVENTION", "P5", p5)

def p6():
    a = Acct(); a.land("v9", split=True, message=W.MARK + C["c1"] + " run:bbbbbbbbbbbb")     # an ancestor commit, so only the split stops it
    a.deps[-1]["created_on"] = iso(86400)
    code, rec = deploy(a)
    ok("PREVENTION", "P6 production split across two versions before the run: refused, nothing written", code == 2 and not a.promotes(), (code, why(rec), a.promotes()))
    a = Acct(); calls = {"n": 0}; orig = a.settings
    def settings_then_split():
        r = orig(); calls["n"] += 1
        if calls["n"] == 2: a.land("v9", split=True)
        return r
    a.settings = settings_then_split
    code, rec = deploy(a)
    ok("PREVENTION", "P6 production split during checks: no success, no further write", code == 4 and rec.get("result") != "deployed" and a.promotes() == ["promote v1"], (code, rec.get("result"), a.promotes()))
    a = Acct(); deploy(a); a.land("v9", split=True)
    code, rec = rollback(a, "v0", a.live_id())
    ok("PREVENTION", "P6 hand rollback while production is split, even naming the live deployment: refused, nothing written", code == 2 and a.promotes() == ["promote v1"], (code, why(rec), a.promotes()))
guarded("PREVENTION", "P6", p6)

def p7():
    a = Acct(); a.down_after = 0
    code, rec = deploy(a)
    ok("PREVENTION", "P7 control plane unavailable from the start: nothing written, exit 2", code == 2 and not a.promotes(), (code, why(rec)))
    a = Acct(); deploy(a); mine = a.live_id(); a.down_after = a.reads
    code, rec = rollback(a, "v0", mine)
    ok("PREVENTION", "P7 control plane unavailable before a hand rollback: nothing written", a.promotes() == ["promote v1"] and code in (2, 4), (code, why(rec), a.promotes()))
guarded("PREVENTION", "P7", p7)

def p8():
    a = Acct(first_age=120, first_msg=W.MARK + C["c1"] + " deployed by hand")
    code, rec = deploy(a)
    ok("PREVENTION", "P8 someone else deployed 2 minutes ago (they may still be working): refused before anything is written", code == 2 and not a.promotes(), (code, why(rec)))
    a = Acct(first_age=120)
    code, rec = deploy(a)
    ok("PREVENTION", "P8 this pipeline's own deployment 2 minutes ago does not block the next run", code == 0, (code, why(rec)))
guarded("PREVENTION", "P8", p8)

# =====================================================================================================================
# DETECTION (the overwrite happens; only finding it is proven)
def d1():
    a = Acct(); a.before_promote = lambda acct, v, m: acct.land() if v == "v1" else None
    code, rec = deploy(a)
    ok("DETECTION", "D1 a newer release lands in the moment before this run's promotion: the overwrite is found and reported, exit 4", code == 4 and "overwr" in why(rec), (code, why(rec)))
    ok("DETECTION", "D1 no further write after the overwrite was found (the tool does not try to put the other release back)", a.promotes() == ["promote v1"], a.promotes())
    ev = rec.get("overwrote") or []
    ev0 = ev[0] if ev and isinstance(ev[0], dict) else {}
    ok("DETECTION", "D1 evidence of both deployments is kept: the overwritten one (id, version, time, how it was made) and this run's", ev0.get("version") == "vX" and ev0.get("created_on") and ev0.get("triggered_by") and (rec.get("live") or {}).get("version") == "v1", (ev, rec.get("live")))
    ok("DETECTION", "D1 the owner is told the live version and the earlier verified version", (rec.get("earlier_verified") or {}).get("version") == "v0", rec.get("earlier_verified"))
guarded("DETECTION", "D1", d1)

def d2():
    a = Acct(); deploy(a); mine = a.live_id()
    a.before_promote = lambda acct, v, m: acct.land("v2", W.MARK + C["c3"]) if m.startswith(W.ROLLED) else None
    code, rec = rollback(a, "v0", mine)
    ok("DETECTION", "D2 a newer release lands in the moment before a hand rollback's promotion: found and reported, exit 4", code == 4 and "overwr" in why(rec), (code, why(rec)))
    ok("DETECTION", "D2 no further write after it was found", a.promotes() == ["promote v1", "promote v0"], a.promotes())
    ev = rec.get("overwrote") or []
    ok("DETECTION", "D2 evidence of the overwritten deployment is kept", bool(ev) and isinstance(ev[0], dict) and ev[0].get("version") == "v2", ev)
guarded("DETECTION", "D2", d2)

# =====================================================================================================================
# RECOVERY (provider misbehaves; the tool reports only what it read back)
def r1():
    a = Acct(); a.mode = "ignore"; a.mode_for = "deploy"
    code, rec = deploy(a)
    ok("RECOVERY", "R1 promotion accepted with an id but ignored: never 'deployed', and never 'production unchanged' (it may still land): exit 4", code == 4 and rec.get("result") != "deployed" and "unchanged" not in why(rec) and a.live() == "v0", (code, rec.get("result"), why(rec)))
    a = Acct(); deploy(a); mine = a.live_id(); a.mode = "ignore"; a.mode_for = "rollback"
    code, rec = rollback(a, "v0", mine)
    ok("RECOVERY", "R1 hand rollback accepted but ignored: not reported as rolled back, exit 4", code == 4 and rec.get("result") != "rolled-back" and a.live() == "v1", (code, rec.get("result"), why(rec)))
guarded("RECOVERY", "R1", r1)

def r2():
    a = Acct(); a.mode = "timeout-later"; a.mode_for = "deploy"; a.delay = 2
    code, rec = deploy(a)
    ok("RECOVERY", "R2 delayed answer, the promotion lands a moment later: found by reading again, verified, deployed, exit 0", code == 0 and rec.get("result") == "deployed" and a.live() == "v1", (code, rec.get("result"), why(rec)))
    a = Acct(); a.mode = "timeout-later"; a.mode_for = "deploy"; a.delay = 50
    code, rec = deploy(a)
    ok("RECOVERY", "R2 delayed answer, the promotion lands only much later: never reported as 'unchanged', exit 4", code == 4 and "unchanged" not in why(rec), (code, rec.get("result"), why(rec)))
    a = Acct(); deploy(a); mine = a.live_id(); a.mode = "timeout-later"; a.mode_for = "rollback"; a.delay = 2
    code, rec = rollback(a, "v0", mine)
    ok("RECOVERY", "R2 delayed answer to a hand rollback that lands a moment later: found, verified, exit 0", code == 0 and a.live() == "v0", (code, rec.get("result"), why(rec)))
guarded("RECOVERY", "R2", r2)

def r3():
    a = Acct(); a.mode = "bogus-id"; a.mode_for = "deploy"
    code, rec = deploy(a)
    ok("RECOVERY", "R3 ambiguous success: the answer names a deployment production does not show for this run: needs a person, exit 4", code == 4 and rec.get("result") != "deployed", (code, rec.get("result"), why(rec)))
    a = Acct(); a.mode = "noid"; a.mode_for = "deploy"
    code, rec = deploy(a)
    ok("RECOVERY", "R3 success with no id but the promotion did happen: found by its mark, verified, exit 0", code == 0 and rec.get("result") == "deployed", (code, rec.get("result"), why(rec)))
guarded("RECOVERY", "R3", r3)

def r4():
    a = Acct(); a.mode = "reject"; a.mode_for = "deploy"
    code, rec = deploy(a)
    ok("RECOVERY", "R4 a definite refusal (4xx) of the promotion: read back, production unchanged, exit 2", code == 2 and a.live() == "v0" and not a.deps[-1]["id"].startswith("dX"), (code, why(rec)))
    a = Acct(); deploy(a); mine = a.live_id(); a.mode = "reject"; a.mode_for = "rollback"
    code, rec = rollback(a, "v0", mine)
    ok("RECOVERY", "R4 a definite refusal of a hand rollback: read back, unchanged, exit 2", code == 2 and a.live() == "v1", (code, why(rec)))
guarded("RECOVERY", "R4", r4)

def r5():
    a = Acct(); a.mode = "lost"; a.mode_for = "deploy"
    code, rec = deploy(a)
    ok("RECOVERY", "R5 promotion happened, answer lost: found by its own mark, verified, exit 0", code == 0 and rec.get("result") == "deployed", (code, rec.get("result"), why(rec)))
    a = Acct(); deploy(a); mine = a.live_id(); a.mode = "lost"; a.mode_for = "rollback"
    code, rec = rollback(a, "v0", mine)
    ok("RECOVERY", "R5 hand rollback happened, answer lost: confirmed by reading production, exit 0", code == 0 and rec.get("result") == "rolled-back" and a.live() == "v0", (code, rec.get("result"), why(rec)))
guarded("RECOVERY", "R5", r5)

def r6():
    b = Acct(); deploy(b); total = b.reads
    a = Acct(); a.down_after = total - 2
    code, rec = deploy(a)
    ok("RECOVERY", "R6 control plane unavailable after the promotion: no further write, needs a person, exit 4", code == 4 and a.promotes() == ["promote v1"], (code, rec.get("result"), a.promotes()))
guarded("RECOVERY", "R6", r6)

def r7():
    a = Acct(); deploy(a); mine = a.live_id(); a.bad_versions.add("v0")
    code, rec = rollback(a, "v0", mine)
    ok("RECOVERY", "R7 the earlier version is back after a hand rollback but fails its health checks: exit 4, not healthy, no further write", code == 4 and "not healthy" in why(rec) and a.promotes() == ["promote v1", "promote v0"], (code, why(rec), a.promotes()))
    a = Acct(); deploy(a); mine = a.live_id()
    code, rec = rollback(a, "v0", mine)
    ok("RECOVERY", "R7 an ordinary hand rollback is verified (version, settings, health) and reported, exit 0", code == 0 and rec.get("result") == "rolled-back" and a.live() == "v0", (code, why(rec)))
    a = Acct(); deploy(a); mine = a.live_id()
    code, rec = rollback(a, "v1", mine)
    ok("RECOVERY", "R7 a rollback 'to' the version already live is refused", code == 2 and a.promotes() == ["promote v1"], (code, why(rec)))
guarded("RECOVERY", "R7", r7)

def plain():
    a = Acct(); code, rec = deploy(a)
    ok("RECOVERY", "plain deploy with nobody else around: deployed, exit 0", code == 0 and rec["result"] == "deployed" and a.live() == "v1", (code, rec))
    allowed = {"action", "at", "commit", "result", "why", "steps", "facts", "version", "previous_version", "run", "refusals", "deployment", "to", "expect_active",
               "superseded_by", "overwrote", "live", "earlier_verified", "next_step", "answer"}
    a = Acct(); a.before_promote = lambda acct, v, m: acct.land() if v == "v1" else None; code, rec2 = deploy(a)
    s = json.dumps([rec, rec2])
    ok("RECOVERY", "audit records carry only ids, versions, times and reasons (no author address)", set(rec) <= allowed and set(rec2) <= allowed and "author" not in s and "@" not in s, (sorted(set(rec) | set(rec2)),))
guarded("RECOVERY", "plain", plain)

print("\n".join(log))
print()
for c, (n, f) in cats.items(): print("%-10s %d checks, %d failed" % (c, n, f))
print("\n%d checks, %d failed" % (sum(v[0] for v in cats.values()), len(fails)))
sys.exit(1 if fails else 0)
