"""Independent deploy of the Club FM server (Dec 16 2026). PREPARED, NOT ACTIVE: nothing calls this, and it holds no
credential. It exists so a server deploy no longer needs the owner's computer and a browser signed in by hand.

  python3 tools/workerdeploy.py plan --commit SHA            offline: what would be uploaded, and every refusal that applies
  python3 tools/workerdeploy.py look --commit SHA            reads production with the credential and names every refusal; writes nothing
  python3 tools/workerdeploy.py deploy --commit SHA          upload as a new version, verify, promote ONCE, verify
  python3 tools/workerdeploy.py rollback --to VERSION_ID --expect-active LIVE_DEPLOYMENT_ID
                                                             a person's rollback to a version this tool made live and that
                                                             was not taken back, only if LIVE_DEPLOYMENT_ID is still live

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
  nobody else deployed while this run was working, and nobody else deployed in the 10 minutes before it started
  production is serving one version, not a split

It keeps the settings production has (it sends no settings of its own), never deletes a version, and only ever calls
addresses under the one server's name. It never reads, prints or stores a secret's value. Every run writes one audit
record. Exit codes: 0 done, 2 refused or definitely unchanged, 4 needs a person. (3, "put back", is no longer produced:
see cycle 2 below.)

Ownership (added Dec 18 2026, after the independent review): every promotion this tool makes carries a one-off run mark
in its deployment note, and the tool finds its own deployment by that mark, never by assuming. Before every health
round, after it, and immediately before any put-back it reads which deployment is live. If it is not this run's, the
run stops as "superseded" (exit 4): it never reports success for, or rolls back over, a release it does not own. A
put-back or rollback counts only when production is read back and shows the restored deployment, version, settings
and health. Cloudflare offers no "promote only if still X", so a newer release landing in the moment between the last
read and a promotion cannot be prevented; it is detected afterwards from the deployment history, reported as an
overwrite (exit 4), and nothing further is done automatically. See tests/workerdeploy_races.py.
A hand rollback must state the version the operator believes is live (--expect-active) and is refused if it is not.

Cycle 2 (Dec 18 2026, after the second independent review). Cloudflare's documentation (deployments API, rollbacks,
deployment management; read Dec 18) offers no conditional promotion, no deployment lock and no exclusive owner: any
account member, Workers Builds or another token can deploy at any moment. So the overwrite window cannot be closed
by this tool, and the tool now refuses to write into an uncertain state instead of trying:
  - it writes to production ONCE per run (its own promotion). There is no automatic put-back: a failed check leaves
    the new version live and returns "needs a person" (exit 4) with the live deployment and the earlier verified
    version, and the exact rollback a person can run.
  - an answer that is not a definite 4xx refusal is "unclear": production is read again up to 4 times; if the
    promotion is still not visible, it says it may still land (exit 4), never "unchanged".
  - an answer naming a deployment production does not show for this run is not trusted (exit 4).
  - a split production (two versions) is refused, before a deploy and before a rollback.
  - it will not start within 10 minutes of a deployment this pipeline did not make. This LOWERS the chance of two
    deploys at once; it does not rule it out.
  - a hand rollback must name the live DEPLOYMENT id: the same version can be redeployed, and only the id differs.
  - when the window is hit anyway (a release lands between the last read and the one write), the overwrite is found
    from the history, both deployments are recorded (ids, versions, times, how each was made; never an address), and
    nothing more is written. tests/workerdeploy_safety.py keeps prevention, detection and recovery counts apart.
The three outside systems (git, GitHub, Cloudflare) are reached through small adapters so the whole flow can be
rehearsed with stand-ins: tests/workerdeploy.py. The real Cloudflare adapter below has NOT been run against Cloudflare.
"""
import os, re, sys, json, time, secrets, hashlib, datetime, subprocess, urllib.request, urllib.error

class Refuse(Exception):
    def __init__(self, code, msg): super().__init__(msg); self.code, self.msg = code, msg
class Rejected(Exception):
    """Cloudflare answered a write with a definite refusal (HTTP 4xx): it did not happen."""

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
    # Places a key for one server has no business reaching. The same account holds an unrelated project, so a key that
    # opens any of these is refused. Asked with one-row lists; only the status is used, the answer is never read.
    ELSEWHERE = {"databases": "/d1/database", "key-value storage": "/storage/kv/namespaces", "file storage": "/r2/buckets", "Pages sites": "/pages/projects",
                 "queues": "/queues", "access rules": "/access/apps", "account members": "/members", "other keys": "/tokens"}
    def __init__(self, account, token, worker, read_only=False):
        self.account = "https://api.cloudflare.com/client/v4/accounts/%s" % account
        self.base, self.token, self.worker, self.read_only = self.account + "/workers", token, worker, read_only
    def _status(self, url):
        req = urllib.request.Request(url, headers={"Authorization": "Bearer " + self.token})
        try:
            with urllib.request.urlopen(req, timeout=30) as r: return r.status
        except urllib.error.HTTPError as e: return e.code
        except Exception: return 0
    def reach(self):
        """(what else this key opens, what could not be told). Refused means 401 or 403 and nothing else: an odd answer
        is never taken for a no. It cannot prove a key is narrow, only find the listed rights: the list is what we ask."""
        opens, unclear = [], []
        for name, path in self.ELSEWHERE.items():
            st = self._status(self.account + path + "?per_page=1")
            if st == 200: opens.append(name)
            elif st not in (401, 403): unclear.append(name)
        # web addresses: Cloudflare answers 200 with an empty list when the key has none, so here the count decides
        req = urllib.request.Request("https://api.cloudflare.com/client/v4/zones?per_page=5", headers={"Authorization": "Bearer " + self.token})
        try:
            with urllib.request.urlopen(req, timeout=30) as r: n = json.load(r).get("result")
            if n: opens.append("web addresses")
            elif n is None: unclear.append("web addresses")
        except urllib.error.HTTPError as e:
            if e.code not in (401, 403): unclear.append("web addresses")
        except Exception: unclear.append("web addresses")
        return opens, unclear
    def _(self, method, path, body=None, ctype="application/json"):
        if self.read_only and method != "GET": raise Refuse("read-only", "a look never writes")
        own = "/scripts/" + self.worker
        if ".." in path or not (path == "/scripts" or path == own or path.startswith(own + "/")): raise Refuse("scope", "this tool only ever calls the one server's own addresses")
        req = urllib.request.Request(self.base + path, data=body, method=method, headers={"Authorization": "Bearer " + self.token, "Content-Type": ctype})
        try:
            with urllib.request.urlopen(req, timeout=60) as r: return json.load(r).get("result")
        except urllib.error.HTTPError as e:
            if 400 <= e.code < 500 and method != "GET": raise Rejected("HTTP %d" % e.code)
            raise
    def visible_workers(self): return sorted(s.get("id") for s in self._("GET", "/scripts") or [])
    def settings(self):
        s = self._("GET", "/scripts/%s/settings" % self.worker) or {}
        return {"bindings": [{"name": b.get("name"), "kind": b.get("type")} for b in s.get("bindings") or []], "compatibility_date": s.get("compatibility_date"), "compatibility_flags": s.get("compatibility_flags") or []}
    def _deployments(self):
        """Newest first. ASSUMED from the documentation: the first entry is the live deployment; sorted by created_on
        when the answer carries it, so the order never rests on the list order alone. Confirm on the first plan run."""
        d = (self._("GET", "/scripts/%s/deployments" % self.worker) or {}).get("deployments") or []
        return sorted(d, key=lambda x: x.get("created_on") or "", reverse=True) if all(x.get("created_on") for x in d) else d
    @staticmethod
    def _one(x):
        """One deployment as the tool sees it. Never the author's address. A deployment of more than one version, or of
        one version at under 100%, is 'split' and has no single version."""
        v = x.get("versions") or []; a = x.get("annotations") or {}
        split = len(v) != 1 or float(v[0].get("percentage", 100) or 100) < 100
        return {"deployment": x.get("id"), "version": None if split else v[0].get("version_id"), "split": split, "message": a.get("workers/message", ""),
                "created_on": x.get("created_on"), "triggered_by": a.get("workers/triggered_by") or x.get("source")}
    def active(self):
        d = self._deployments()
        return self._one(d[0]) if d else None
    def history(self):
        """Past deployments, oldest first: the deployment id, the version it made live and the note it carried."""
        return [self._one(x) for x in reversed(self._deployments())]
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

def plan(exp, commit, git, gh=None, cf=None, check=node_check, first_run=False, now=None):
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
        opens, unclear = cf.reach(); facts["credential_opens"] = opens
        if opens: R.append(("credential-too-broad", "the credential also opens: %s. It must open the Club FM server and nothing else" % ", ".join(opens)))
        if unclear: R.append(("credential-reach-unknown", "could not tell whether the credential also opens: " + ", ".join(unclear)))
        live = cf.settings(); facts["live_bindings"] = sorted((b["name"], b["kind"]) for b in live["bindings"]); R += reconcile(exp, live, modules)
        act = cf.active(); facts["before"] = act
        was = commit_of((act or {}).get("message"))
        if act and (act.get("split") or not act.get("version")): R.append(("split-deployment", "production is serving two versions at once; a person must settle that first"))
        age = age_s(act.get("created_on"), now or time.time()) if act and act.get("created_on") else None
        if act and not ours(act.get("message")) and age is not None and age < QUIET_S:
            R.append(("recent-foreign-deployment", "someone else deployed %d minutes ago and may still be working; wait %d minutes. This lowers the chance of two deploys at once; it cannot rule it out" % (age // 60, QUIET_S // 60)))
        if was and was != commit and not git.is_ancestor(was, commit): R.append(("stale-commit", "production runs a commit that is not an ancestor of this one: an older commit must not overwrite a newer one"))
        if act and not was and not first_run: R.append(("unknown-running-commit", "production's current version carries no commit record; the first run needs the owner's explicit first-run approval"))
    return modules, R, facts

PUT_BACK, ROLLED = "clubfm-put-back", "clubfm-rollback"     # PUT_BACK: notes written by the Dec 16-18 versions only
SETTLE_TRIES, SETTLE_WAIT = 4, 5       # after an unclear answer: read production up to 4 more times, 5 s apart
QUIET_S = 600                          # refuse to start within 10 minutes of a deployment this pipeline did not make
def run_id(): return secrets.token_hex(6)
def note(prefix, commit, run):
    """The deployment note: what kind of promotion, which commit the version was built from (when known), and this run's
    one-off mark. The mark is how a run recognises its own deployment even when the provider's answer was lost."""
    return "%s%s run:%s" % (prefix, (" " + MARK + commit) if commit and not prefix.startswith(MARK) else (commit or ""), run)
def ours(message): return " run:" in (message or "")
def describe(d):
    """What is kept about a deployment as evidence: ids, version, time and how it was made. Never an author address."""
    d = d or {}; return {k: d.get(k) for k in ("deployment", "version", "created_on", "triggered_by", "split") if d.get(k) is not None} | ({"pipeline": True} if ours(d.get("message")) else {})
def age_s(created_on, now):
    try: return now - datetime.datetime.strptime(created_on[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=datetime.timezone.utc).timestamp()
    except Exception: return None

def find(history, message):
    """Index of the newest deployment carrying exactly this note, or None."""
    for i in range(len(history) - 1, -1, -1):
        if history[i].get("message") == message: return i
    return None

def settle(cf, message, prior, unclear=False, wait=time.sleep):
    """After a promotion, whatever its answer said: read production and work out what actually happened.
    When the answer was unclear (an error other than a definite refusal, no id, or an id production does not show),
    production is read again up to SETTLE_TRIES times, because a promotion can land after its answer was lost.
    Returns (state, facts). state: 'missing' (no deployment carries our note), 'overwrote' (ours happened, but a deployment
    we never saw sits between the one we expected and ours: we replaced a newer release), 'found'."""
    for attempt in range(1 + (SETTLE_TRIES if unclear else 0)):
        if attempt: wait(SETTLE_WAIT)
        hist = cf.history(); act = cf.active() or {}
        i = find(hist, message)
        if i is not None: break
    f = {"live": describe(act), "reads": attempt + 1}
    if i is None: return "missing", f
    f["deployment"] = hist[i].get("deployment")
    j = next((k for k in range(len(hist)) if hist[k].get("deployment") == prior), None)
    if prior is not None and j is not None and j < i - 1: f["overwrote"] = [describe(h) for h in hist[j + 1:i]]
    return ("overwrote" if f.get("overwrote") else "found"), f

def owned(cf, deployment):
    act = cf.active() or {}; return act.get("deployment") == deployment and not act.get("split"), act

def healthy(exp, cf, version, before, status=http_status):
    bad = []
    act = cf.active()
    if not act or act.get("version") != version or act.get("split"): bad.append("production is not serving the version just promoted")
    now = sorted((b["name"], b["kind"]) for b in cf.settings()["bindings"])
    if now != before: bad.append("the settings changed during the deploy")
    for h in exp["health"]:
        s = status(h["url"])
        if s != h["expect"]: bad.append("%s answered %s, expected %s" % (h["url"].split("/", 3)[-1], s, h["expect"]))
    return bad

def promote(cf, version, message):
    """One promotion. Returns (answer id or None, 'rejected' | 'unclear' | None). A definite 4xx refusal means it did not
    happen; any other error, or an answer without an id, means it may or may not have, so production is read to decide."""
    try:
        rid = cf.promote(version, message); return rid, (None if rid else "unclear")
    except Rejected as e: return None, "rejected:" + str(e)[:80]
    except Exception as e: return None, "unclear:" + type(e).__name__

def deploy(exp, commit, git, gh, cf, audit, approved=False, first_run=False, check=node_check, status=http_status, wait=time.sleep, now=None):
    """Upload, promote once, verify. It never writes to production a second time: a failed check leaves the new
    version live and hands the owner the facts (Dec 18 2026, cycle 2: Cloudflare cannot make a write conditional, so
    an automatic put-back could overwrite a release that landed a moment earlier)."""
    run = run_id()
    rec = {"action": "deploy", "at": int(time.time()), "commit": commit, "run": run, "result": "refused", "steps": []}
    def done(result, code, why=None):
        rec["result"] = result; rec["why"] = why; audit(rec); return code
    try:
        modules, R, facts = plan(exp, commit, git, gh, cf, check, first_run, now=now); rec["facts"] = facts
        if not approved: R.append(("not-approved", "this run was not started through the approval environment"))
        if R: rec["refusals"] = R; return done("refused", 2, R[0][1])
        before = facts["before"] or {}; prev = before.get("version"); prior = before.get("deployment")
        rec["earlier_verified"] = describe(before) if prev else None
        msg = note(MARK + commit, None, run)
        version = cf.upload(modules, {"main_module": exp["main_module"], "compatibility_date": exp["compatibility_date"], "keep_bindings": exp["keep_kinds"], "annotations": {"workers/message": MARK + commit}})
        if not version: return done("refused", 2, "the upload returned no version")
        rec["steps"].append("uploaded " + version); rec["version"] = version; rec["previous_version"] = prev
        # nothing is live yet. Look again: is this still main's newest commit, and has anyone else deployed meanwhile?
        if git.main_head() != commit: return done("abandoned", 2, "main moved while this run was working; the uploaded version was not promoted")
        look = cf.active() or {}
        if look.get("deployment") != prior or look.get("split"): return done("abandoned", 2, "another deploy happened while this run was working; the uploaded version was not promoted")
        # ---- the one write. From the read just above to here is the window no provider feature closes -------------
        rec["steps"].append("asked to promote " + version)
        rid, problem = promote(cf, version, msg)
        if problem: rec["answer"] = problem
        state, f = settle(cf, msg, prior, unclear=not (problem or "").startswith("rejected"), wait=wait)
        rec["live"] = f["live"]
        if state == "missing":
            if f["live"].get("deployment") == prior and problem and problem.startswith("rejected"):
                return done("refused", 2, "the provider refused the promotion (%s). Production was read back and is unchanged" % problem[9:])
            if f["live"].get("deployment") == prior:
                return done("needs-a-person", 4, "the promotion %s and was not visible after %d reads; production still shows %s. It may still take effect, so nothing more was done: check before any other deploy or rollback" % ("was accepted" if not problem else "had an unclear answer (%s)" % problem, f["reads"], prior))
            rec["superseded_by"] = f["live"]; return done("superseded", 4, "the promotion did not take effect and deployment %s went live meanwhile; nothing more was done" % f["live"].get("deployment"))
        mine = f["deployment"]; rec["deployment"] = mine
        rec["steps"].append("promoted as deployment %s" % mine + (" (answer: %s)" % problem if problem else ""))
        if rid and rid != mine:
            return done("needs-a-person", 4, "the provider's answer named deployment %s, but production shows this run's promotion as %s. The answer cannot be trusted; nothing more was done" % (rid, mine))
        if state == "overwrote":
            rec["overwrote"] = f["overwrote"]
            return done("needs-a-person", 4, "this run's promotion overwrote a newer deployment (%s) that landed in the moment after the last check. Cloudflare has no conditional promotion, so this could not be prevented, only found. Nothing more was done automatically: the overwritten release is not put back by the tool" % ", ".join(str(o.get("deployment")) for o in f["overwrote"]))
        bad = []
        for _ in range(3):
            bad = healthy(exp, cf, version, facts["live_bindings"], status)
            # read AFTER the round: success is claimed only if this run's own deployment was still the live one once
            # every probe had answered
            ok_after, act = owned(cf, mine)
            rec["live"] = describe(act)
            if not ok_after: rec["superseded_by"] = describe(act); return done("superseded", 4, "deployment %s went live during this run's health checks; no success is claimed and nothing more is written" % act.get("deployment"))
            if not bad: rec["steps"].append("verified: own deployment still live after every probe had answered"); return done("deployed", 0)
            wait(5)
        rec["steps"].append("failed after promotion: " + "; ".join(bad))
        rec["next_step"] = ("a person decides. To go back: rollback --to %s --expect-active %s" % (prev, mine)) if prev else "a person decides; there is no earlier version to go back to"
        return done("needs-a-person", 4, "the new version failed its checks and is still live. It was NOT put back automatically: Cloudflare cannot make a put-back conditional, so it could overwrite a release that landed a moment earlier. " + "; ".join(bad))
    except Refuse as e: return done("refused" if not rec["steps"] else "needs-a-person", 2 if not rec["steps"] else 4, e.msg)
    except Exception as e:
        # an interruption. If nothing was promoted, production is untouched; otherwise a person must look
        promoted = any(s.startswith(("asked", "promoted")) for s in rec["steps"])
        return done("interrupted" if not promoted else "needs-a-person", 2 if not promoted else 4, type(e).__name__ + (": production could not be read after promotion, so nothing more was done" if promoted else ": nothing was written"))

def verified_versions(history):
    """Versions this tool made live and that were not taken back afterwards: the only ones a rollback may return to.
    The audit record stays the authority on which ones passed their checks (see the limitations in the docstring)."""
    good = set()
    for i, h in enumerate(history):
        nxt = history[i + 1]["message"] if i + 1 < len(history) else ""
        if commit_of(h["message"]) and not nxt.startswith((PUT_BACK, ROLLED)): good.add(h["version"])
    return good

def rollback(exp, to, cf, audit, approved=False, status=http_status, expect_active=None, wait=time.sleep):
    """A person's rollback. The operator names the DEPLOYMENT they believe is live; the tool refuses if production has
    moved, is split, or cannot be read; then promotes once and reports only what it reads back."""
    run = run_id()
    rec = {"action": "rollback", "at": int(time.time()), "to": to, "run": run, "expect_active": expect_active, "result": "refused", "steps": []}
    def done(result, code, why=None): rec["result"] = result; rec["why"] = why; audit(rec); return code
    try:
        if not approved: return done("refused", 2, "this run was not started through the approval environment")
        if cf.worker != exp["worker"]: return done("refused", 2, "the target is not the Club FM server")
        if cf.visible_workers() != [exp["worker"]]: return done("refused", 2, "the credential must see exactly one server, the Club FM server")
        if not expect_active: return done("refused", 2, "say which deployment you believe is live now (--expect-active DEPLOYMENT_ID); a rollback is never based on unstated information")
        hist = cf.history(); act = cf.active() or {}
        rec["live"] = describe(act)
        if act.get("split"): return done("refused", 2, "production is split across two versions; a person must settle that first. Nothing was changed")
        if expect_active != act.get("deployment"):
            if expect_active == act.get("version"): return done("refused", 2, "name the live DEPLOYMENT id, not the version: the same version can be redeployed by someone else, and only the deployment id tells them apart. Nothing was changed")
            return done("refused", 2, "production has moved since you looked: deployment %s (version %s) is live, not %s. Nothing was changed" % (act.get("deployment"), act.get("version"), expect_active))
        if to == act.get("version"): return done("refused", 2, "%s is already the live version. Nothing was changed" % to)
        if to not in verified_versions(hist): return done("refused", 2, "that version is not one this tool made live and kept")
        before = sorted((b["name"], b["kind"]) for b in cf.settings()["bindings"])
        src = next((h["message"] for h in reversed(hist) if h["version"] == to and commit_of(h["message"])), "")
        rmsg = note(ROLLED, commit_of(src), run)
        # ---- the one write; from the read above to here is the window no provider feature closes -------------------
        rid, problem = promote(cf, to, rmsg)
        if problem: rec["answer"] = problem
        rec["steps"].append("asked to return to " + to + (" (answer: %s)" % problem if problem else ""))
        state, f = settle(cf, rmsg, act.get("deployment"), unclear=not (problem or "").startswith("rejected"), wait=wait)
        rec["live"] = f["live"]
        if state == "missing":
            if f["live"].get("deployment") == act.get("deployment") and problem and problem.startswith("rejected"):
                return done("refused", 2, "the provider refused to return to that version (%s). Production was read back and is unchanged" % problem[9:])
            return done("needs-a-person", 4, "returning to %s %s but is not visible after %d reads: %s is live, not the earlier version. It may still take effect; check before doing anything else" % (to, "was accepted by the provider" if not problem else "had an unclear answer (%s)" % problem, f["reads"], f["live"].get("version")))
        mine = f["deployment"]; rec["deployment"] = mine
        if rid and rid != mine: return done("needs-a-person", 4, "the provider's answer named deployment %s, but production shows this rollback as %s. Nothing more was done" % (rid, mine))
        if state == "overwrote":
            rec["overwrote"] = f["overwrote"]
            return done("needs-a-person", 4, "the return to %s overwrote a newer deployment (%s) that landed in the moment before it. Cloudflare has no conditional promotion, so this could not be prevented, only found. Nothing more was done automatically" % (to, ", ".join(str(o.get("deployment")) for o in f["overwrote"])))
        bad = healthy(exp, cf, to, before, status)
        ok_now, act2 = owned(cf, mine); rec["live"] = describe(act2)
        if not ok_now: rec["superseded_by"] = describe(act2); return done("superseded", 4, "deployment %s went live while the return to %s was being checked" % (act2.get("deployment"), to))
        if bad: return done("needs-a-person", 4, "%s is live again but is not healthy: %s. Nothing more was done" % (to, "; ".join(bad)))
        rec["steps"].append("confirmed " + to + " live as deployment " + str(mine) + ", settings unchanged, health addresses answering")
        return done("rolled-back", 0)
    except Exception as e:
        wrote = bool(rec["steps"])
        return done("needs-a-person" if wrote else "refused", 4 if wrote else 2, type(e).__name__ + (": production could not be read after the rollback was asked for; check what is live before doing anything else" if wrote else ": production could not be read, so nothing was written"))

# What a look may find without anything being wrong with the key or the settings: each still stops a deploy
NOT_THE_KEY = ("expectation-unverified", "unknown-running-commit", "approval-unavailable", "checks", "not-main-head", "recent-foreign-deployment")
def look(exp, commit, git, gh, cf):
    """The first thing to run with a new credential: every check a deploy makes before it writes, and no write.
    Ids, times and counts only, and a setting's name when it is the reason for a refusal. 0 when the key and the settings are
    as they should be. Anything else that would stop a deploy today is listed, and does not fail the look."""
    try: modules, R, facts = plan(exp, commit, git, gh, cf)
    except Refuse as e: print(json.dumps({"action": "look", "refusals": [[e.code, e.msg]]}, indent=1)); return 2
    except Exception as e: print(json.dumps({"action": "look", "refusals": [["unreachable", "could not read production: " + type(e).__name__]]}, indent=1)); return 2
    fine = all(r[0] in NOT_THE_KEY for r in R)
    print(json.dumps({"action": "look", "changed": "nothing", "key_and_settings": "as they should be" if fine else "NOT as they should be: read the refusals", "commit": commit, "live": describe(facts.get("before")), "credential_sees": facts.get("credential_sees"), "credential_opens": facts.get("credential_opens"),
                      "settings": len(facts.get("live_bindings") or []), "refusals": R}, indent=1))
    return 0 if fine else 2

def main(a):
    if not a or a[0] not in ("plan", "look", "deploy", "rollback"): print(__doc__); return 2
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
    cf = Cloudflare(acct, tok, exp["worker"], read_only=a[0] == "look"); approved = os.environ.get("DEPLOY_APPROVED") == "environment:" + exp["approval_environment"]
    gh = GitHub(os.environ.get("GITHUB_REPOSITORY", ""), os.environ.get("GITHUB_TOKEN", ""))
    if a[0] == "look": return look(exp, arg("--commit"), git, gh, cf)
    if a[0] == "rollback": return rollback(exp, arg("--to"), cf, audit, approved, expect_active=arg("--expect-active"))
    return deploy(exp, arg("--commit"), git, gh, cf, audit, approved, "--first-run" in a)

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
