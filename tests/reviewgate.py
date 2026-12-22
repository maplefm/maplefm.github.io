"""tools/reviewgate.py (owner decision CF-050, development only): a review counts only for the exact version reviewed.

Made-up repositories in a temporary folder; no network. Each case states what the gate must say.
  python3 tests/reviewgate.py"""
import os, subprocess, sys, tempfile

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
    R = lambda kind="independent-engineering", builder="thread 01", reviewer="thread 02", verdict="pass", visitor=False, pr=7: \
        rg.record(store, pr, d, "main", "pr", kind, builder, reviewer, verdict, "dev-cycle-8/02/reviews/pr7/", visitor)
    C = lambda visitor=False: rg.check(store, 7, d, "main", "pr", visitor)

    fp, files = rg.fingerprint(d, "main", "pr")
    ok("the fingerprint covers exactly the changed files", [p for p, _ in files] == ["a.js", "new.js"], files)
    good, lines = C()
    ok("no record: not reviewed", not good and "missing: independent-engineering" in lines[0], lines)

    # what never counts
    R(kind="ai-review", reviewer="another AI session")
    R(kind="automated-tests", reviewer="GitHub Actions")
    good, lines = C()
    ok("an AI review and passing tests alone are not an independent engineering review", not good, lines)
    ok("  and the report lists them under their own kinds", any(l.startswith("ai-review") for l in lines) and any(l.startswith("automated-tests") for l in lines), lines)
    R(reviewer="thread 01")
    good, lines = C()
    ok("a review by the thread that built the change does not count", not good and any("the reviewer built the change" in l for l in lines), lines)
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
    R(kind="human-usability", reviewer="owner")
    good, lines = C(visitor=True)
    ok("  and passes with one", good, lines)

    # main moves on without touching the reviewed files: the review still counts
    sh(d, "checkout", "-q", "main"); write(d, "c.js", "c2\n"); commit(d, "main moves on")
    sh(d, "checkout", "-q", "pr"); sh(d, "-c", "user.name=t", "-c", "user.email=t@example.org", "merge", "-q", "--no-edit", "main")
    good, lines = C()
    ok("merging main that touches none of the reviewed files keeps the review", good, lines)

    # any later change to a reviewed file voids it
    write(d, "a.js", "a3\n"); commit(d, "a later change")
    good, lines = C()
    ok("a later change to a reviewed file voids the review", not good and any("no longer counts" in l for l in lines), lines)
    sh(d, "reset", "-q", "--hard", "HEAD~1")
    good, _ = C()
    ok("  (going back to the reviewed content restores it)", good)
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

print("%d failed" % fails if fails else "all passed")
sys.exit(1 if fails else 0)
