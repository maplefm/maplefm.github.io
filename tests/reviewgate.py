"""tools/reviewgate.py (owner decision CF-050, development only): a review counts only for the exact version reviewed.

Made-up repositories in a temporary folder; no network. Each case states what the gate must say.
  python3 tests/reviewgate.py"""
import json, os, subprocess, sys, tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
import reviewgate as rg

fails = 0


def ok(name, good, note=""):
    global fails
    fails += not good
    print(("ok   " if good else "FAIL ") + name + ("" if good else " | " + str(note)))


def sh(d, *a):
    return subprocess.run(["git", "-C", d] + list(a), check=True, capture_output=True, text=True).stdout.strip()


def write(d, path, text):
    os.makedirs(os.path.dirname(os.path.join(d, path)) or d, exist_ok=True)
    open(os.path.join(d, path), "w").write(text)


def commit(d, msg):
    sh(d, "add", "-A"); sh(d, "-c", "user.name=t", "-c", "user.email=t@example.org", "commit", "-q", "-m", msg)
    return sh(d, "rev-parse", "HEAD")


with tempfile.TemporaryDirectory() as t:
    d, store = os.path.join(t, "repo"), os.path.join(t, "reviews")
    os.makedirs(d); sh(d, "init", "-q", "-b", "main")
    write(d, "a.js", "a1\n"); write(d, "b.js", "b1\n"); write(d, "c.js", "c1\n"); commit(d, "base")
    sh(d, "checkout", "-q", "-b", "pr")
    write(d, "a.js", "a2\n"); write(d, "new.js", "n1\n"); head = commit(d, "the change")
    R = lambda kind="independent-engineering", builder="thread 01", reviewer="thread 02", verdict="pass", visitor=False, pr=7, rtype="ai": \
        rg.record(store, pr, d, "main", "pr", kind, builder, reviewer, verdict, "dev-cycle-8/02/reviews/pr7/", visitor, rtype)
    C = lambda visitor=False, ai=True: rg.check(store, 7, d, "main", "pr", visitor, ai)

    fp, files = rg.fingerprint(d, "main", "pr")
    ok("the fingerprint covers exactly the changed files", [p for p, _ in files] == ["a.js", "new.js"], files)
    good, lines = C()
    ok("no record: not reviewed", not good and "missing: independent-engineering" in lines[0], lines)

    # what never counts
    R(kind="ai-review", reviewer="another AI session")
    R(kind="automated-tests", reviewer="GitHub Actions", rtype="ai")
    good, lines = C()
    ok("an AI review and passing tests alone are not an independent engineering review", not good, lines)
    ok("  and the report lists them under their own kinds", any(l.startswith("ai-review") for l in lines) and any(l.startswith("automated-tests") for l in lines), lines)
    R(reviewer="Thread 1 ")
    good, lines = C()
    ok("a review by the thread that built the change does not count, however it is spelled ('Thread 1 ' = 'thread 01')", not good and any("the reviewer built the change" in l for l in lines), lines)
    R(reviewer="thread 03", verdict="changes")
    good, lines = C()
    ok("a review that asks for changes does not count", not good and any("asks for changes" in l for l in lines), lines)
    R(pr=8)
    good, lines = C()
    ok("a review of another pull request does not count", not good, lines)

    # the review that counts
    R()
    good, lines = C()
    ok("an independent engineering review of this exact version passes", good, lines)
    good, lines = C(visitor=True)
    ok("a visitor-facing change also needs a person's usability test", not good and "human-usability" in lines[0], lines)
    try: R(kind="human-usability", reviewer="an AI session", rtype="ai"); refused = False
    except SystemExit: refused = True
    ok("a usability test recorded as done by an AI is refused", refused)
    R(kind="human-usability", reviewer="owner", rtype="person")
    good, lines = C(visitor=True)
    ok("  and passes with a person's", good, lines)
    good, lines = C(ai=False)
    ok("if the owner's policy says an AI review is not enough, the AI's engineering review does not count", not good and "by a person" in lines[0], lines)
    ok("  and every report says who was an AI and who a person", any("thread 02, AI" in l for l in lines) and any("owner, a person" in l for l in lines), lines)
    R(reviewer="thread 03"); R(reviewer="thread 03")
    import glob
    ok("two records of the same kind for one version are both kept", len(glob.glob(store + "/7/*independent-engineering-thread-3-*")) == 3, os.listdir(store + "/7"))

    # main moves on without touching the reviewed files: the change is the same, but the released version is not
    sh(d, "checkout", "-q", "main"); write(d, "c.js", "c2\n"); commit(d, "main moves on (code the change may rely on)")
    sh(d, "checkout", "-q", "pr"); sh(d, "-c", "user.name=t", "-c", "user.email=t@example.org", "merge", "-q", "--no-edit", "main")
    good, lines = C()
    ok("after main moves, the old review alone is not enough: the exact version needs tests and a second look", not good and "main moved since the review" in lines[0], lines)
    R(kind="automated-tests", reviewer="GitHub Actions")
    good, lines = C()
    ok("  tests on the exact version are not enough without the second look", not good and "second look" in lines[0], lines)
    R(kind="ai-review", reviewer="thread 01")
    good, lines = C()
    ok("  a second look by the builder does not count", not good, lines)
    R(kind="ai-review", reviewer="thread 02")
    good, lines = C()
    ok("  with both, the merged version counts as reviewed", good, lines)
    merged = sh(d, "rev-parse", "HEAD")

    # any later change to a reviewed file voids it
    write(d, "a.js", "a3\n"); commit(d, "a later change")
    good, lines = C()
    ok("a later change to a reviewed file voids the review", not good and any("no longer counts" in l for l in lines), lines)
    sh(d, "reset", "-q", "--hard", "HEAD~1")
    good, _ = C()
    ok("  (going back to the reviewed content restores it)", good)
    os.chmod(os.path.join(d, "a.js"), 0o755); commit(d, "a.js made runnable")
    good, lines = C()
    ok("a mode change on a reviewed file (chmod +x) voids the review", not good and any("no longer counts" in l for l in lines), lines)
    sh(d, "reset", "-q", "--hard", "HEAD~1")
    write(d, "extra.js", "x\n"); commit(d, "a file added")
    good, lines = C()
    ok("a file added to the pull request voids the review", not good, lines)
    sh(d, "reset", "-q", "--hard", "HEAD~1")
    os.remove(os.path.join(d, "new.js")); commit(d, "a file dropped")
    good, lines = C()
    ok("a file dropped from the pull request voids the review", not good, lines)
    sh(d, "reset", "-q", "--hard", "HEAD~1")

    # main changes a file the pull request also changes: the merged content differs, so it needs a new look
    sh(d, "checkout", "-q", "main"); write(d, "a.js", "a1\nmain's line\n"); commit(d, "main edits a.js too")
    sh(d, "checkout", "-q", "pr")
    subprocess.run(["git", "-C", d, "-c", "user.name=t", "-c", "user.email=t@example.org", "merge", "-q", "--no-edit", "main"], capture_output=True, text=True)
    write(d, "a.js", "a2\nmain's line\n"); commit(d, "merge main, both edits of a.js kept")
    good, lines = C()
    ok("merging main that changes a reviewed file voids the review (the merged file is new content)", not good and any("no longer counts" in l for l in lines), lines)

    # labels, comments and descriptions are never read: a forged record with the right PR but a wrong fingerprint fails
    write(store + "/7", "forged-independent-engineering.json", '{"pr": 7, "fingerprint": "0000", "kind": "independent-engineering", "builder": "thread 01", "reviewer": "thread 02", "verdict": "pass", "head": "x"}')
    sh(d, "reset", "-q", "--hard", head)
    for f in os.listdir(store + "/7"):
        if not f.startswith("forged"): os.remove(os.path.join(store, "7", f))
    good, lines = C()
    ok("a record whose fingerprint is not this version's does not count", not good, lines)

    # automatic page refreshes (owner v08 section 9): only the item pages job's branch, by GitHub Actions, generated pages only
    G = lambda files, branch="item-pages-20261222-180012", author="github-actions[bot]": rg.refresh_only([(f, "x") for f in files], branch, author)
    ok("an item pages run that changes only generated pages is left out", G(["item/red-potion/index.html", "monster/snail/index.html", "sitemap.xml"]))
    ok("  not when it also changes a template or generator", not G(["item/red-potion/index.html", "tools/build_items.py"]))
    ok("  not when it changes the stylesheet", not G(["item/red-potion/index.html", "assets/site.css"]))
    ok("  not from another branch, even with only generated pages", not G(["item/red-potion/index.html"], branch="claude/item-tweak"))
    ok("  not when a person or thread opened it on a look-alike branch", not G(["item/red-potion/index.html"], author="maplefm"))
    ok("  not when nothing changed", not G([]))
    ok("  not a page the job does not write (assets/, tools/, worker/)", not G(["item/red-potion/index.html", "worker/src/index.js"]))
    ok("  generated output anywhere under the job's folders counts", G(["c/adamantium-ore/index.html", "i/2000000.png", "data/sitesearch.json", "index.html"]))
    ok("  but a data file the job does not write does not", not G(["data/sitesearch.json", "data/board.json"]))
    import yaml
    job = yaml.safe_load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".github", "workflows", "itempages.yml"), encoding="utf-8"))
    adds = [w for st in job["jobs"][next(iter(job["jobs"]))]["steps"] for line in str(st.get("run", "")).split("\n") if "git add -A " in line and "og" not in line.split("git add -A ")[1].split()[:1] for w in line.split("git add -A ")[1].split()]
    ok("the left-out paths are exactly what the item pages job commits", sorted(adds) == sorted(rg.REFRESH_DIRS + rg.REFRESH_FILES), sorted(set(adds) ^ set(rg.REFRESH_DIRS + rg.REFRESH_FILES)))
    good, lines = rg.check(store, 9, d, "main", "pr", False, True, "item-pages-20261222-180012", "github-actions[bot]")
    ok("a refresh-looking branch whose changes are code still needs a review", not good, lines)

    # the GitHub store, against a stand-in for the API: one record per name, a second create is refused, records read back
    class FakeAPI(rg.GitHubStore):
        def __init__(self): self.token, self.tree, self.refs, self.commits = "t", None, {}, {}
        def _api(self, method, path, body=None):
            if path == "/git/ref/heads/live": return 200, {"object": {"sha": "L"}}
            if method == "GET" and path.startswith("/git/commits/"):
                sha = path.rsplit("/", 1)[1]; return (200, {"tree": {"sha": "T"}, "message": self.commits.get(sha, "")}) if sha in self.commits or sha == "L" else (404, None)
            if method == "POST" and path == "/git/commits":
                sha = "c%d" % len(self.commits); self.commits[sha] = body["message"]; return 201, {"sha": sha}
            if method == "POST" and path == "/git/refs":
                if body["ref"] in self.refs: return 422, {"message": "Reference already exists"}
                self.refs[body["ref"]] = body["sha"]; return 201, {}
            if method == "GET" and path.startswith("/git/matching-refs/"):
                pre = "refs/" + path[len("/git/matching-refs/"):].split("?")[0]
                return 200, [{"ref": r, "object": {"sha": s}} for r, s in sorted(self.refs.items()) if r.startswith(pre)]
            return 404, None
    gs = FakeAPI()
    sh(d, "reset", "-q", "--hard", head)
    rg.record(gs, 7, d, "main", "pr", "independent-engineering", "thread 01", "thread 02", "pass", "x", False, "ai")
    ok("records written to the archive are read back and count", rg.check(gs, 7, d, "main", "pr", False, True)[0])
    ok("  under refs/reviews/site/7/, not on any branch", all(r.startswith("refs/reviews/site/7/") for r in gs.refs), list(gs.refs))
    try: gs.add(7, list(gs.refs)[0].rsplit("/", 1)[1], {}); twice = True
    except SystemExit: twice = False
    ok("  and a record name can never be written twice", not twice)
    ok("  another pull request's records are not read", not rg.check(gs, 70, d, "main", "pr", False, True)[0])

    # report-only: the command always succeeds but says what it found
    out = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "reviewgate.py"), "check", os.path.join(t, "empty"),
                          "--pr", "7", "--repo-dir", d, "--base", "main", "--head", "pr", "--ai-counts", "yes", "--report-only", "--json", os.path.join(t, "r.json")], capture_output=True, text=True)
    res = json.load(open(os.path.join(t, "r.json"))) if os.path.exists(os.path.join(t, "r.json")) else {}
    ok("report-only never fails the job, and writes what it found", out.returncode == 0 and res.get("reviewed") is False and res.get("pr") == 7, (out.returncode, out.stderr[-300:], res))

    # merge-time cutoff: a record written after the merge never counts for it (the weekly measure judges at the merge)
    sh(d, "reset", "-q", "--hard", head)
    st2 = os.path.join(t, "late"); rg.record(st2, 7, d, "main", "pr", "independent-engineering", "thread 01", "thread 02", "pass", "x", False, "ai")
    at = rg.store_of(st2).records(7)[0][1]["at"]
    ok("a review recorded before the merge counts", rg.check(st2, 7, d, "main", "pr", False, True, until="9999-01-01T00:00:00Z")[0])
    good, lines = rg.check(st2, 7, d, "main", "pr", False, True, until="2000-01-01T00:00:00Z")
    ok("  one recorded after the merge does not, and the report says so", not good and any("recorded after the merge" in l for l in lines), lines)

    # the weekly measure's six numbers, from made-up rows
    import reviewweek as rw
    row = lambda pr, reviewed, refresh=False, any_rev=False, stale=False, only_stale=False, author="maplefm", branch="claude/x": dict(
        pr=pr, title="t", merged_at="2026-12-23T01:00:00Z", head="h", branch=branch, author=author, files=1, areas=[], visitor_facing=False,
        refresh=refresh, reviewed=reviewed, reviewed_by_person_rule=False, lines=[], any_review_before_merge=any_rev, stale=stale, only_stale_engineering=only_stale)
    rows = [row(1, True), row(2, False), row(3, False, any_rev=True), row(4, False, any_rev=True, stale=True, only_stale=True),
            row(5, True, refresh=True, author="github-actions[bot]", branch="item-pages-20261223-010000"), row(6, False, author="github-actions[bot]", branch="item-pages-20261223-020000")]
    m, text = rw.summary(rows, "a", "b")
    ok("weekly measure: missed reviews", m["1 missed reviews"] == [2, 3, 4, 6], m["1 missed reviews"])
    ok("  accepted ones listed for a spot check", m["2 accepted, for a spot check"] == [1], m)
    ok("  blocked although a review was recorded", m["3 would be blocked although a review was recorded"] == [3, 4], m)
    ok("  reviewed files changed after the review", m["4 reviewed files changed after the review"] == [4], m)
    ok("  item pages merges: total, left out, would be blocked", m["5 item pages job merges (total / left out / would be blocked)"] == [2, 1, 1], m)
    ok("  merged with only an earlier version's review", m["6 merged with only an earlier version's engineering review"] == [4], m)
    ok("  a visitor change is told apart from a tool change", rw.visitor_facing([("assets/site.css", "x")]) and not rw.visitor_facing([("tools/x.py", "x")]) and not rw.visitor_facing([("item/a/index.html", "x")]))
    ok("sensitive areas: backups and payments are found, a test-only change is not", rg.areas([("worker-backup/src/index.js", "x"), ("worker/src/earn.js", "x")]) == ["backup-recovery", "payments"] and rg.areas([("tests/ci-queue.py", "x")]) == [], rg.areas([("worker-backup/src/index.js", "x"), ("worker/src/earn.js", "x")]))

print("%d failed" % fails if fails else "all passed")
sys.exit(1 if fails else 0)
