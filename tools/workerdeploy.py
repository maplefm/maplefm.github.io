"""Independent deploy of the Club FM server (Dec 16 2026). PREPARED, NOT ACTIVE: nothing calls this, and it holds no
credential. It exists so a server deploy no longer needs the owner's computer and a browser signed in by hand.

  python3 tools/workerdeploy.py plan --commit SHA            offline: what would be uploaded, and every refusal that applies
  python3 tools/workerdeploy.py deploy --commit SHA          upload as a new version, verify, promote, verify, or put it back
  python3 tools/workerdeploy.py rollback --to VERSION_ID --expect-active LIVE_VERSION_ID
                                                             back to a version this tool made live and did not take back,
                                                             only if LIVE_VERSION_ID is still what production serves

It never publishes unless ALL of this holds, and says which one failed:
  the commit is a full id and is the newest commit on main, at the start and again just before promotion
  the site checks passed on exactly that commit
  every module in worker/src at that commit is present, parses, and every module one of them imports is among them
  tools/worker-expected.json is marked verified, and production's settings match it by NAME and KIND: nothing missing,
    nothing unexpected, no kind this upload would drop, the same compatibility date
  every setting the code refers to is in that list
  the credential can see the Club FM server and nothing else
  the approval environment exists and requires a reviewer
  the version running now was built from an ancestor of this commit (an older commit never overwrites a newer one)
  nobody else deployed while this run was working

It keeps the settings production has (it sends no settings of its own), never deletes a version, and only ever calls
addresses under the one server's name. It never reads, prints or stores a secret's value. Every run writes one audit
record. Exit codes: 0 done, 2 refused before anything changed, 3 put back after a failed check, 4 needs a person.

Ownership (added Dec 18 2026, after the independent review): every promotion this tool makes carries a one-off run mark
in its deployment note, and the tool finds its own deployment by that mark, never by assuming. Before every health
round, after it, and immediately before any put-back it reads which deployment is live. If it is not this run's, the
run stops as "superseded" (exit 4): it never reports success for, or rolls back over, a release it does not own. A
put-back or rollback counts only when production is read back and shows the restored deployment, version, settings
and health. Cloudflare offers no "promote only if still X", so a newer release landing in the moment between the last
read and a promotion cannot be prevented; it is detected afterwards from the deployment history, reported as an
overwrite (exit 4), and nothing further is done automatically. See tests/workerdeploy_races.py.
A hand rollback must state the version the operator believes is live (--expect-active) and is refused if it is not.
The three outside systems (git, GitHub, Cloudflare) are reached through small adapters so the whole flow can be
rehearsed with stand-ins: tests/workerdeploy.py. The real Cloudflare adapter below has NOT been run against Cloudflare.
"""
import os, re, sys, json, time, secrets, hashlib, subprocess, urllib.request, urllib.error

class Refuse(Exception):
    def __init__(self, code, msg): super().__init__(msg); self.code, self.msg = code, msg

# ---- adapters: the only code that touches the outside ----------------------------------------------------------------
class Git:
    def __init__(self, repo): self.repo = repo
    def _(self, *a):
        r = subprocess.run(["git", "-C", self.repo] + list(a), capture_output=True, text=True)
        if r.returncode: raise Refuse("git", "git %s failed" % a[0])
        return r.stdout
    def main_head(self): self._("fetch", "-q", "origin", "main"); return self._("rev-parse", "origin/main").strip()
    def modules(self, sha, d):
        names = [l.split("/")[-1] for l in self._("ls-tree", "--name-only", sha, d + "/").split() if l.endswith(".js")]
        return {n: self._("show", "%s:%s/%s" % (sha, d, n)) for n in sorted(names)}
    def is_ancestor(self, old, new):
        return subprocess.run(["git", "-C", self.repo, "merge-base", "--is-ancestor", old, new], capture_output=True).returncode == 0

class GitHub:
    def __init__(self, repo, token): self.repo, self.token = repo, token
    def _(self, path):
        with urllib.request.urlopen(urllib.request.Request("https://api.github.com/repos/%s/%s" % (self.repo, path), headers={"Authorization": "Bearer " + self.token, "Accept": "application/vnd.github+json"}), timeout=30) as r: return json.load(r)
    def checks(self, sha): return {c["name"]: c.get("conclusion") for c in self._("commits/%s/check-runs?per_page=100" % sha).get("check_runs", [])}
    def environment(self, name):
        try: e = self._("environments/" + name)
        except Exception: return None
        return {"reviewers": any(r.get("type") == "required_reviewers" for r in e.get("protection_rules") or [])}

class Cloudflare:
    """Cloudflare's Workers API. NOT exercised against the real service: the paths and field names here follow the
    documentation read on Dec 16 2026 and must be confirmed by the first plan-only run before any deploy."""
    def __init__(self, account, token, worker): self.base, self.token, self.worker = "https://api.cloudflare.com/client/v4/accounts/%s/workers" % account, token, worker
    def _(self, method, path, body=None, ctype="application/json"):
        own = "/scripts/" + self.worker
        if ".." in path or not (path == "/scripts" or path == own or path.startswith(own + "/")): raise Refuse("scope", "this tool only ever calls the one server's own addresses")
        req = urllib.request.Request(self.base + path, data=body, method=method, headers={"Authorization": "Bearer " + self.token, "Content-Type": ctype})
        with urllib.request.urlopen(req, timeout=60) as r: return json.load(r).get("result")
    def visible_workers(self): return sorted(s.get("id") for s in self._("GET", "/scripts") or [])
    def settings(self):
        s = self._("GET", "/scripts/%s/settings" % self.worker) or {}
        return {"bindings": [{"name": b.get("name"), "kind": b.get("type")} for b in s.get("bindings") or []], "compatibility_date": s.get("compatibility_date"), "compatibility_flags": s.get("compatibility_flags") or []}
    def _deployments(self):
        """Newest first. ASSUMED from the documentation: the first entry is the live deployment; sorted by created_on
        when the answer carries it, so the order never rests on the list order alone. Confirm on the first plan run."""
        d = (self._("GET", "/scripts/%s/deployments" % self.worker) or {}).get("deployments") or []
        return sorted(d, key=lambda x: x.get("created_on") or "", reverse=True) if all(x.get("created_on") for x in d) else d
    def active(self):
        d = self._deployments()
        if not d: return None
        v = d[0].get("versions") or []
        return {"deployment": d[0].get("id"), "version": v[0].get("version_id") if len(v) == 1 else None, "message": (d[0].get("annotations") or {}).get("workers/message", "")}
    def history(self):
        """Past deployments, oldest first: the deployment id, the version it made live and the note it carried."""
        return [{"deployment": x.get("id"), "version": (x.get("versions") or [{}])[0].get("version_id"), "message": (x.get("annotations") or {}).get("workers/message", "")} for x in reversed(self._deployments())]
    def upload(self, modules, meta):
        bnd = "----clubfm" + hashlib.sha256(repr(sorted(modules)).encode()).hexdigest()[:16]; parts = []
        def part(name, content, ctype, fn=None): parts.append(("--%s\r\nContent-Disposition: form-data; name=\"%s\"%s\r\nContent-Type: %s\r\n\r\n" % (bnd, name, "; filename=\"%s\"" % fn if fn else "", ctype)).encode() + content.encode() + b"\r\n")
        part("metadata", json.dumps(meta), "application/json")
        for n, src in modules.items(): part(n, src, "application/javascript+module", n)
        return (self._("POST", "/scripts/%s/versions" % self.worker, b"".join(parts) + ("--%s--\r\n" % bnd).encode(), "multipart/form-data; boundary=" + bnd) or {}).get("id")
    def promote(self, version, message):
        return (self._("POST", "/scripts/%s/deployments" % self.worker, json.dumps({"strategy": "percentage", "versions": [{"version_id": version, "percentage": 100}], "annotations": {"workers/message": message}}).encode()) or {}).get("id")

def http_status(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "clubfm-deploy-check"}), timeout=20) as r: return r.status
    except urllib.error.HTTPError as e: return e.code
    except Exception: return 0

def node_check(name, src):
    p = "/tmp/_wd_%d_%s" % (os.getpid(), name.replace(".js", ".mjs")); open(p, "w").write(src)
    try: return subprocess.run(["node", "--check", p], capture_output=True).returncode == 0
    finally: os.remove(p)

# ---- the rules ---------------------------------------------------------------------------------------------------------
MARK = "clubfm-commit:"
def commit_of(message):
    m = re.search(MARK + r"([0-9a-f]{40})", message or ""); return m.group(1) if m else None
def digest(modules): return {n: hashlib.sha256(s.encode()).hexdigest() for n, s in modules.items()}

def reconcile(exp, live, modules):
    """Every reason production's settings and the expectation do not line up. Names and kinds only."""
    out = []; want = {b["name"]: b for b in exp["bindings"]}; have = {b["name"]: b["kind"] for b in live["bindings"]}
    for n, b in want.items():
        if n not in have and not b.get("optional"): out.append(("missing-binding", "production has no setting named %s" % n))
        elif n in have and b["kind"] == "unknown": out.append(("unverified-kind", "the expected kind of %s was never confirmed" % n))
        elif n in have and have[n] != b["kind"]: out.append(("kind-mismatch", "%s is a %s in production, expected a %s" % (n, have[n], b["kind"])))
    for n, k in have.items():
        if n not in want: out.append(("unexpected-binding", "production has a setting named %s that the expectation does not list. It is left alone and nothing is published until it is classified" % n))
        if k not in exp["keep_kinds"]: out.append(("unkept-kind", "%s is of a kind (%s) this upload would not carry over" % (n, k)))
    if live.get("compatibility_date") != exp["compatibility_date"]: out.append(("compatibility-date", "production runs %s, expected %s" % (live.get("compatibility_date"), exp["compatibility_date"])))
    if sorted(live.get("compatibility_flags") or []) != sorted(exp.get("compatibility_flags") or []): out.append(("compatibility-flags", "production's flags differ from the expectation"))
    used = set(re.findall(r"\benv\.([A-Z][A-Z0-9_]*)", "\n".join(modules.values())))
    for n in sorted(used - set(want)): out.append(("code-needs-unlisted", "the code refers to %s, which the expectation does not list" % n))
    return out

def check_modules(exp, modules, check=node_check):
    out = []
    if exp["main_module"] not in modules: out.append(("missing-module", "no %s at this commit" % exp["main_module"]))
    for n, src in modules.items():
        for imp in re.findall(r"""from\s+["']\./([\w.-]+\.js)["']""", src):
            if imp not in modules: out.append(("missing-module", "%s imports %s, which is not in %s at this commit" % (n, imp, exp["module_dir"])))
        if not check(n, src): out.append(("build-failed", "%s does not parse" % n))
    return out

def plan(exp, commit, git, gh=None, cf=None, check=node_check, first_run=False):
    """Everything that can be decided before anything changes. Returns (modules, refusals, facts)."""
    R, facts = [], {"commit": commit, "worker": exp["worker"]}
    if not re.fullmatch(r"[0-9a-f]{40}", commit or ""): return {}, [("commit", "the commit must be a full 40-character id")], facts
    head = git.main_head(); facts["main"] = head
    if head != commit: R.append(("not-main-head", "this is not the newest commit on main"))
    modules = git.modules(commit, exp["module_dir"]); facts["modules"] = digest(modules)
    R += check_modules(exp, modules, check)
    if not exp.get("verified"): R.append(("expectation-unverified", "tools/worker-expected.json has not been confirmed against production"))
    if gh is not None:
        ch = gh.checks(commit); bad = [c for c in exp["required_checks"] if ch.get(c) != "success"]
        if bad: R.append(("checks", "the site checks did not all pass on this commit: " + ", ".join(bad)))
        env = gh.environment(exp["approval_environment"])
        if not env or not env.get("reviewers"): R.append(("approval-unavailable", "the approval environment is missing or has no required reviewer"))
    if cf is not None:
        if cf.worker != exp["worker"]: R.append(("wrong-target", "the target is not the Club FM server"))
        seen = cf.visible_workers(); facts["credential_sees"] = len(seen)
        if seen != [exp["worker"]]: R.append(("credential-too-broad", "the credential can see %d servers; it must see exactly one, the Club FM server" % len(seen)))
        live = cf.settings(); facts["live_bindings"] = sorted((b["name"], b["kind"]) for b in live["bindings"]); R += reconcile(exp, live, modules)
        act = cf.active(); facts["before"] = act
        was = commit_of((act or {}).get("message"))
        if act and not act.get("version"): R.append(("split-deployment", "production is serving two versions at once; a person must settle that first"))
        if was and was != commit and not git.is_ancestor(was, commit): R.append(("stale-commit", "production runs a commit that is not an ancestor of this one: an older commit must not overwrite a newer one"))
        if act and not was and not first_run: R.append(("unknown-running-commit", "production's current version carries no commit record; the first run needs the owner's explicit first-run approval"))
    return modules, R, facts

PUT_BACK, ROLLED = "clubfm-put-back", "clubfm-rollback"
def run_id(): return secrets.token_hex(6)
def note(prefix, commit, run):
    """The deployment note: what kind of promotion, which commit the version was built from (when known), and this run's
    one-off mark. The mark is how a run recognises its own deployment even when the provider's answer was lost."""
    return "%s%s run:%s" % (prefix, (" " + MARK + commit) if commit and not prefix.startswith(MARK) else (commit or ""), run)

def find(history, message):
    """Index of the newest deployment carrying exactly this note, or None."""
    for i in range(len(history) - 1, -1, -1):
        if history[i].get("message") == message: return i
    return None

def settle(cf, message, prior):
    """After a promotion, whatever its answer said: read production and work out what actually happened.
    Returns (state, facts). state: 'missing' (no deployment carries our note), 'overwrote' (ours happened, but a deployment
    we never saw sits between the one we expected and ours: we replaced a newer release), 'found' (ours happened right
    after the one we expected). Whether ours is STILL live is decided by the ownership reads that follow."""
    hist = cf.history(); act = cf.active() or {}
    i = find(hist, message)
    if i is None: return "missing", {"live": act.get("deployment"), "live_version": act.get("version")}
    mine = hist[i]; f = {"deployment": mine.get("deployment"), "live": act.get("deployment"), "live_version": act.get("version")}
    j = next((k for k in range(len(hist)) if hist[k].get("deployment") == prior), None)
    if prior is not None and j is not None and j < i - 1: f["overwrote"] = [h.get("deployment") for h in hist[j + 1:i]]
    if f.get("overwrote"): return "overwrote", f
    return "found", f

def owned(cf, deployment):
    act = cf.active() or {}; return act.get("deployment") == deployment, act

def healthy(exp, cf, version, before, status=http_status):
    bad = []
    act = cf.active()
    if not act or act.get("version") != version: bad.append("production is not serving the version just promoted")
    now = sorted((b["name"], b["kind"]) for b in cf.settings()["bindings"])
    if now != before: bad.append("the settings changed during the deploy")
    for h in exp["health"]:
        s = status(h["url"])
        if s != h["expect"]: bad.append("%s answered %s, expected %s" % (h["url"].split("/", 3)[-1], s, h["expect"]))
    return bad

def restore(exp, cf, rec, target, message, prior, before, status, err=None):
    """Promote `target` back (already requested by the caller) and prove it. Returns (result, code, why)."""
    rec["steps"].append("asked to return to " + target + (" (answer: %s)" % err if err else ""))
    state, f = settle(cf, message, prior)
    rec.update({k: v for k, v in f.items() if k in ("superseded_by", "overwrote")})
    if state == "missing": return "needs-a-person", 4, "returning to %s was %s but did not happen: %s is still live, not the earlier version. Production was read back to check" % (target, "answered with an error" if err else "accepted by the provider", f.get("live_version"))
    if state == "overwrote": return "needs-a-person", 4, "the return to %s overwrote a newer deployment (%s) that landed in the moment before it. Cloudflare has no conditional promotion, so this window cannot be closed by reading first. Nothing more was done automatically" % (target, ", ".join(map(str, f["overwrote"])))
    bad = healthy(exp, cf, target, before, status)
    ok_now, act = owned(cf, f["deployment"])
    if not ok_now: rec["superseded_by"] = act.get("deployment"); return "superseded", 4, "deployment %s went live while the return to %s was being checked" % (act.get("deployment"), target)
    if bad: return "needs-a-person", 4, "%s is live again but is not healthy: %s" % (target, "; ".join(bad))
    rec["steps"].append("confirmed " + target + " live, settings unchanged, health addresses answering")
    return None, None, None

def deploy(exp, commit, git, gh, cf, audit, approved=False, first_run=False, check=node_check, status=http_status, wait=time.sleep):
    run = run_id()
    rec = {"action": "deploy", "at": int(time.time()), "commit": commit, "run": run, "result": "refused", "steps": []}
    def done(result, code, why=None):
        rec["result"] = result; rec["why"] = why; audit(rec); return code
    try:
        modules, R, facts = plan(exp, commit, git, gh, cf, check, first_run); rec["facts"] = facts
        if not approved: R.append(("not-approved", "this run was not started through the approval environment"))
        if R: rec["refusals"] = R; return done("refused", 2, R[0][1])
        before = facts["before"] or {}; prev = before.get("version"); prior = before.get("deployment")
        msg = note(MARK + commit, None, run)
        version = cf.upload(modules, {"main_module": exp["main_module"], "compatibility_date": exp["compatibility_date"], "keep_bindings": exp["keep_kinds"], "annotations": {"workers/message": MARK + commit}})
        if not version: return done("refused", 2, "the upload returned no version")
        rec["steps"].append("uploaded " + version); rec["version"] = version; rec["previous_version"] = prev
        # nothing is live yet. Look again: is this still main's newest commit, and has anyone else deployed meanwhile?
        if git.main_head() != commit: return done("abandoned", 2, "main moved while this run was working; the uploaded version was not promoted")
        if (cf.active() or {}).get("deployment") != prior: return done("abandoned", 2, "another deploy happened while this run was working; the uploaded version was not promoted")
        err = None
        try: cf.promote(version, msg)
        except Exception as e: err = type(e).__name__
        # whatever the answer said, read production and find this run's own deployment by its mark
        state, f = settle(cf, msg, prior)
        if state == "missing":
            if f.get("live") == prior: return done("interrupted", 2, "the promotion did not happen (%s); production was read back and is unchanged" % (err or "the provider accepted it but nothing changed"))
            rec["superseded_by"] = f.get("live"); return done("superseded", 4, "the promotion did not take effect and deployment %s went live meanwhile; nothing was done" % f.get("live"))
        rec["deployment"] = f["deployment"]; rec["steps"].append("promoted as deployment %s" % f["deployment"] + (" (answer lost: %s)" % err if err else ""))
        if state == "overwrote": rec["overwrote"] = f["overwrote"]; return done("needs-a-person", 4, "this run's promotion overwrote a newer deployment (%s) that landed after the second look. Cloudflare has no conditional promotion. Nothing more was done automatically" % ", ".join(map(str, f["overwrote"])))
        mine = f["deployment"]; bad = []
        for _ in range(3):
            bad = healthy(exp, cf, version, facts["live_bindings"], status)
            # read AFTER the round: success is claimed only if this run's own deployment was still the live one once
            # every probe had answered. After the last failing round this is also the last read before any put-back
            ok_after, act = owned(cf, mine)
            if not ok_after: rec["superseded_by"] = act.get("deployment"); return done("superseded", 4, "deployment %s went live during this run's health checks; no success is claimed and nothing is put back" % act.get("deployment"))
            if not bad: rec["steps"].append("verified: own deployment still live after every probe had answered"); return done("deployed", 0)
            wait(5)
        rec["steps"].append("failed after promotion: " + "; ".join(bad))
        if not prev: return done("needs-a-person", 4, "the new version failed its checks and there is no earlier version to return to")
        # the read just above found this run's deployment still live; anything landing from here to the promotion below
        # is the window Cloudflare gives no way to close. restore() finds it afterwards from the history
        pmsg = note(PUT_BACK, commit_of(before.get("message")), run); err = None
        try: cf.promote(prev, pmsg)
        except Exception as e: err = type(e).__name__
        result, code, why = restore(exp, cf, rec, prev, pmsg, mine, facts["live_bindings"], status, err)
        if result: return done(result, code, why)
        return done("put-back", 3, "; ".join(bad))
    except Refuse as e: return done("refused" if not rec["steps"] else "needs-a-person", 2 if not rec["steps"] else 4, e.msg)
    except Exception as e:
        # an interruption. If nothing was promoted, production is untouched; otherwise a person must look
        promoted = any(s.startswith(("promoted", "asked to return")) for s in rec["steps"])
        return done("interrupted" if not promoted else "needs-a-person", 2 if not promoted else 4, type(e).__name__ + (": production could not be read after promotion, so nothing was put back" if promoted else ""))

def verified_versions(history):
    """Versions this tool made live and did not have to take back: the only ones a rollback may return to."""
    good = set()
    for i, h in enumerate(history):
        nxt = history[i + 1]["message"] if i + 1 < len(history) else ""
        if commit_of(h["message"]) and not nxt.startswith(PUT_BACK): good.add(h["version"])
        if h["message"].startswith((PUT_BACK, ROLLED)): good.add(h["version"])
    return good

def rollback(exp, to, cf, audit, approved=False, status=http_status, expect_active=None):
    run = run_id()
    rec = {"action": "rollback", "at": int(time.time()), "to": to, "run": run, "expect_active": expect_active, "result": "refused", "steps": []}
    def done(result, code, why=None): rec["result"] = result; rec["why"] = why; audit(rec); return code
    if not approved: return done("refused", 2, "this run was not started through the approval environment")
    if cf.worker != exp["worker"]: return done("refused", 2, "the target is not the Club FM server")
    if cf.visible_workers() != [exp["worker"]]: return done("refused", 2, "the credential must see exactly one server, the Club FM server")
    if not expect_active: return done("refused", 2, "say which version you believe is live now (--expect-active); a rollback is never based on unstated information")
    hist = cf.history()
    if to not in verified_versions(hist): return done("refused", 2, "that version is not one this tool made live and kept")
    try:
        act = cf.active() or {}
        if expect_active not in (act.get("version"), act.get("deployment")): return done("refused", 2, "production has moved since you looked: %s is live, not %s. Nothing was changed" % (act.get("version"), expect_active))
        before = sorted((b["name"], b["kind"]) for b in cf.settings()["bindings"])
        src = next((h["message"] for h in reversed(hist) if h["version"] == to and commit_of(h["message"])), "")
        rmsg = note(ROLLED, commit_of(src), run); err = None
        try: cf.promote(to, rmsg)
        except Exception as e: err = type(e).__name__
        result, code, why = restore(exp, cf, rec, to, rmsg, act.get("deployment"), before, status, err)
        if result == "needs-a-person" and err and owned(cf, act.get("deployment"))[0] and find(cf.history(), rmsg) is None:
            return done("refused", 2, "the provider would not return to that version (%s). Production was read back and is unchanged" % err)
        if result: return done(result, code, why)
        return done("rolled-back", 0)
    except Exception as e: return done("needs-a-person", 4, type(e).__name__ + ": production could not be read; check what is live before doing anything else")

def main(a):
    if not a or a[0] not in ("plan", "deploy", "rollback"): print(__doc__); return 2
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); exp = json.load(open(os.path.join(root, "tools", "worker-expected.json")))
    arg = lambda k: a[a.index(k) + 1] if k in a else None
    git = Git(root); log = os.environ.get("DEPLOY_AUDIT", "worker-deploy-audit.json")
    def audit(rec):
        h = json.load(open(log)) if os.path.exists(log) else []; h.append(rec); json.dump(h, open(log, "w"), indent=1)
        print(json.dumps({k: rec[k] for k in ("action", "result", "why", "commit", "version", "previous_version", "steps") if k in rec}, indent=1))
    if a[0] == "plan":
        modules, R, facts = plan(exp, arg("--commit"), git)
        print(json.dumps({"would_upload": facts.get("modules"), "refusals_known_offline": R, "note": "production's settings and the credential's reach are checked only with a credential, in deploy"}, indent=1)); return 0 if not R else 2
    tok, acct = os.environ.get("CLOUDFLARE_API_TOKEN"), os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    if not tok or not acct: print("no credential in this environment: nothing was attempted"); return 2
    cf = Cloudflare(acct, tok, exp["worker"]); approved = os.environ.get("DEPLOY_APPROVED") == "environment:" + exp["approval_environment"]
    if a[0] == "rollback": return rollback(exp, arg("--to"), cf, audit, approved, expect_active=arg("--expect-active"))
    return deploy(exp, arg("--commit"), git, GitHub(os.environ.get("GITHUB_REPOSITORY", ""), os.environ.get("GITHUB_TOKEN", "")), cf, audit, approved, "--first-run" in a)

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
