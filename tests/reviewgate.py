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

print("%d failed" % fails if fails else "all passed")
sys.exit(1 if fails else 0)
