"""Independent deploy of the Club FM server (Dec 16 2026). PREPARED, NOT ACTIVE: nothing calls this, and it holds no
credential. It exists so a server deploy no longer needs the owner's computer and a browser signed in by hand.

  python3 tools/workerdeploy.py plan --commit SHA            offline: what would be uploaded, and every refusal that applies
  python3 tools/workerdeploy.py deploy --commit SHA          upload as a new version, verify, promote, verify, or put it back
  python3 tools/workerdeploy.py rollback --to VERSION_ID     back to a version this tool made live and did not take back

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
The three outside systems (git, GitHub, Cloudflare) are reached through small adapters so the whole flow can be
rehearsed with stand-ins: tests/workerdeploy.py. The real Cloudflare adapter below has NOT been run against Cloudflare.
"""
import os, re, sys, json, time, hashlib, subprocess, urllib.request, urllib.error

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
    def active(self):
        d = (self._("GET", "/scripts/%s/deployments" % self.worker) or {}).get("deployments") or []
        if not d: return None
        v = d[0].get("versions") or []
        return {"deployment": d[0].get("id"), "version": v[0].get("version_id") if len(v) == 1 else None, "message": (d[0].get("annotations") or {}).get("workers/message", "")}
    def history(self):
        """Past deployments, oldest first: which version each made live and the note it carried."""
        d = (self._("GET", "/scripts/%s/deployments" % self.worker) or {}).get("deployments") or []
        return [{"version": (x.get("versions") or [{}])[0].get("version_id"), "message": (x.get("annotations") or {}).get("workers/message", "")} for x in reversed(d)]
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

def deploy(exp, commit, git, gh, cf, audit, approved=False, first_run=False, check=node_check, status=http_status, wait=time.sleep):
    rec = {"action": "deploy", "at": int(time.time()), "commit": commit, "result": "refused", "steps": []}
    def done(result, code, why=None):
        rec["result"] = result; rec["why"] = why; audit(rec); return code
    try:
        modules, R, facts = plan(exp, commit, git, gh, cf, check, first_run); rec["facts"] = facts
        if not approved: R.append(("not-approved", "this run was not started through the approval environment"))
        if R: rec["refusals"] = R; return done("refused", 2, R[0][1])
        before = facts["before"]; prev = (before or {}).get("version")
        version = cf.upload(modules, {"main_module": exp["main_module"], "compatibility_date": exp["compatibility_date"], "keep_bindings": exp["keep_kinds"], "annotations": {"workers/message": MARK + commit}})
        if not version: return done("refused", 2, "the upload returned no version")
        rec["steps"].append("uploaded " + version); rec["version"] = version; rec["previous_version"] = prev
        # nothing is live yet. Look again: is this still main's newest commit, and has anyone else deployed meanwhile?
        if git.main_head() != commit: return done("abandoned", 2, "main moved while this run was working; the uploaded version was not promoted")
        if (cf.active() or {}).get("deployment") != (before or {}).get("deployment"): return done("abandoned", 2, "another deploy happened while this run was working; the uploaded version was not promoted")
        try: cf.promote(version, MARK + commit)
        except Exception as e:
            # the answer was lost. Ask what production is serving before deciding anything
            if (cf.active() or {}).get("version") != version: return done("interrupted", 2, "the promotion did not happen (%s); production is unchanged" % type(e).__name__)
        rec["steps"].append("promoted")
        for _ in range(3):
            bad = healthy(exp, cf, version, facts["live_bindings"], status)
            if not bad: return done("deployed", 0)
            wait(5)
        rec["steps"].append("failed after promotion: " + "; ".join(bad))
        if not prev: return done("needs-a-person", 4, "the new version failed its checks and there is no earlier version to return to")
        try: cf.promote(prev, PUT_BACK); rec["steps"].append("put back " + prev)
        except Exception as e: return done("needs-a-person", 4, "the new version failed its checks and putting the earlier one back was refused: " + type(e).__name__)
        return done("put-back", 3, "; ".join(bad))
    except Refuse as e: return done("refused" if not rec["steps"] else "needs-a-person", 2 if not rec["steps"] else 4, e.msg)
    except Exception as e:
        # an interruption. If nothing was promoted, production is untouched; otherwise a person must look
        return done("interrupted" if "promoted" not in rec["steps"] else "needs-a-person", 2 if "promoted" not in rec["steps"] else 4, type(e).__name__)

PUT_BACK, ROLLED = "clubfm-put-back", "clubfm-rollback"
def verified_versions(history):
    """Versions this tool made live and did not have to take back: the only ones a rollback may return to."""
    good = set()
    for i, h in enumerate(history):
        nxt = history[i + 1]["message"] if i + 1 < len(history) else ""
        if commit_of(h["message"]) and not nxt.startswith(PUT_BACK): good.add(h["version"])
        if h["message"].startswith((PUT_BACK, ROLLED)): good.add(h["version"])
    return good

def rollback(exp, to, cf, audit, approved=False, status=http_status):
    rec = {"action": "rollback", "at": int(time.time()), "to": to, "result": "refused"}
    def done(result, code, why=None): rec["result"] = result; rec["why"] = why; audit(rec); return code
    if not approved: return done("refused", 2, "this run was not started through the approval environment")
    if cf.worker != exp["worker"]: return done("refused", 2, "the target is not the Club FM server")
    if cf.visible_workers() != [exp["worker"]]: return done("refused", 2, "the credential must see exactly one server, the Club FM server")
    if to not in verified_versions(cf.history()): return done("refused", 2, "that version is not one this tool made live and kept")
    try:
        before = sorted((b["name"], b["kind"]) for b in cf.settings()["bindings"]); cf.promote(to, ROLLED)
    except Exception as e: return done("refused", 2, "the provider would not return to that version (%s). Production is unchanged" % type(e).__name__)
    bad = healthy(exp, cf, to, before, status)
    return done("rolled-back", 0) if not bad else done("needs-a-person", 4, "; ".join(bad))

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
    if a[0] == "rollback": return rollback(exp, arg("--to"), cf, audit, approved)
    return deploy(exp, arg("--commit"), git, GitHub(os.environ.get("GITHUB_REPOSITORY", ""), os.environ.get("GITHUB_TOKEN", "")), cf, audit, approved, "--first-run" in a)

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
