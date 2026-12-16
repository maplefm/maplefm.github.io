#!/usr/bin/env python3
"""Tests for refguard.py. No network and no real repository: git is a stand-in. Run: python3 tests/refguard.py"""
import os, sys, subprocess
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools")); import refguard as G
P = F = 0
def ok(n, c, d=""):
    global P, F
    if c: P += 1; print("ok  ", n)
    else: F += 1; print("FAIL", n, "|", d)
A, B_, C_ = "a" * 40, "b" * 40, "c" * 40
class Git:
    """Knows three commits (A is an ancestor of B) and two remote branches."""
    def __init__(s): s.remote = {"refs/heads/work": A, "refs/heads/main": B_}; s.calls = []; s.down = False
    def __call__(s, args):
        s.calls.append(args)
        if args[0] == "rev-parse": cid = args[-1].split("^")[0]; m = [x for x in (A, B_, C_) if x.startswith(cid)]; return m[0] if len(m) == 1 else None
        if args[0] == "ls-remote": return None if s.down else "\n".join(f"{v}\t{k}" for k, v in s.remote.items() if k == args[2])
        if args[0] == "merge-base": return "0" if (args[2], args[3]) in ((A, B_), (A, A), (B_, B_)) else "1"
def refused(fn):
    try: fn(); return False
    except G.Refused: return True
g = Git()
# the Dec 15 case, exactly: an empty commit id in a push
ok("REGRESSION Dec 15: an empty commit id never becomes a delete refspec", refused(lambda: G.push_spec("", "work", git=g)) and not any(c[0] == "ls-remote" for c in g.calls), g.calls)
for bad in ("", " ", None, "  work", "work ", "refs/heads/work", "a..b", "a//b", "-x", "x.lock", "wo rk", "x@{1}", "deadbeef", "a" * 40, "x;rm -rf", "$(x)", "x\n", ":work", "work:main"):
    ok(f"branch name {bad!r} is refused", refused(lambda: G.branch(bad)))
for good in ("work", "stage5-site", "fix/partner-new-items", "a.b_c-1"):
    ok(f"branch name {good!r} is accepted", G.branch(good) == "refs/heads/" + good)
for bad in ("", " ", None, "xyz", "abc", "a" * 41, "A" * 40, "aaaaaaa ", "HEAD", "main"):
    ok(f"commit id {bad!r} is refused", refused(lambda: G.commit(bad, g)))
ok("a short id that matches one commit resolves to the full id", G.commit("bbbbbbb", g) == B_)
ok("a commit that does not exist here is refused", refused(lambda: G.commit("d" * 40, g)))
ok("main and live are refused by name unless said in so many words", refused(lambda: G.push_spec(B_, "main", git=g)) and refused(lambda: G.push_spec(B_, "live", git=g)) and G.push_spec(B_, "main", allow_protected=True, git=g) == B_ + ":refs/heads/main")
ok("a plain step forward gives the full refspec", G.push_spec(B_, "work", git=g) == B_ + ":refs/heads/work")
ok("a push that is not a step forward is refused without --expect", refused(lambda: G.push_spec(C_, "work", git=g)))
ok("with --expect it is allowed only when the remote is exactly there", G.push_spec(C_, "work", expect=A, git=g) == C_ + ":refs/heads/work" and refused(lambda: G.push_spec(C_, "work", expect=B_, git=g)))
ok("an empty --expect is refused, not treated as no expectation", refused(lambda: G.push_spec(C_, "work", expect="", git=g)))
ok("--new refuses a branch that exists and allows one that does not", refused(lambda: G.push_spec(B_, "work", new=True, git=g)) and G.push_spec(B_, "fresh", new=True, git=g) == B_ + ":refs/heads/fresh")
g.down = True; ok("when the remote cannot be asked, nothing is prepared", refused(lambda: G.push_spec(B_, "work", git=g))); g.down = False
ok("delete: refused without the name twice", refused(lambda: G.delete_cmd("work", "", A, g)) and refused(lambda: G.delete_cmd("work", "wrok", A, g)))
ok("delete: refused when the branch is not at the inspected commit", refused(lambda: G.delete_cmd("work", "work", B_, g)))
ok("delete: refused for an empty name, a missing branch, and a protected one", refused(lambda: G.delete_cmd("", "", A, g)) and refused(lambda: G.delete_cmd("gone", "gone", A, g)) and refused(lambda: G.delete_cmd("main", "main", B_, g)))
ok("delete: even when everything matches it only prints a command for a person", G.delete_cmd("work", "work", A, g).startswith("git push origin --delete work") and "a person runs this" in G.delete_cmd("work", "work", A, g))
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "refguard.py")
r = subprocess.run([sys.executable, here, "push", "", "work"], capture_output=True, text=True)
ok("from the command line: an empty commit id exits 3 and prints no refspec", r.returncode == 3 and r.stdout.strip() == "" and "REFUSED" in r.stderr, (r.returncode, r.stdout))
r = subprocess.run([sys.executable, here, "delete", "work"], capture_output=True, text=True)
ok("from the command line: a bare delete exits 3", r.returncode == 3 and r.stdout.strip() == "")
# ---- Stage 6: tools/safepush.sh, the one way to push by hand: the guard first, then git. A throwaway repository.
import tempfile, subprocess as SP
_d = tempfile.mkdtemp(prefix="sp"); _git = lambda *a, cwd=None: SP.run(["git", "-c", "user.name=t", "-c", "user.email=t@t"] + list(a), cwd=cwd, capture_output=True, text=True)
_git("init", "-q", "--bare", _d + "/remote.git"); _git("clone", "-q", _d + "/remote.git", _d + "/work"); _w = _d + "/work"
_git("commit", "-q", "--allow-empty", "-m", "one", cwd=_w); _git("push", "-q", "origin", "HEAD:refs/heads/feature", cwd=_w); _c1 = _git("rev-parse", "HEAD", cwd=_w).stdout.strip()
_git("commit", "-q", "--allow-empty", "-m", "two", cwd=_w); _c2 = _git("rev-parse", "HEAD", cwd=_w).stdout.strip()
_sp = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "safepush.sh")
def _push(*a): return SP.run(["bash", _sp] + list(a), cwd=_w, capture_output=True, text=True).returncode
def _remote(b="feature"): return _git("ls-remote", "origin", "refs/heads/" + b, cwd=_w).stdout.split("\t")[0]
def _count(): return len(_git("ls-remote", "origin", "refs/heads/*", cwd=_w).stdout.strip().splitlines())
for label, args in (("an empty commit id", ("", "feature", "--expect", _c1)), ("an empty branch name", (_c2, "", "--expect", _c1)), ("a branch name with a leading colon", (_c2, ":feature", "--expect", _c1)),
                    ("an expectation the remote does not meet", (_c2, "feature", "--expect", _c2)), ("main", (_c2, "main", "--new")), ("live", (_c2, "live", "--new")),
                    ("--new for a branch that exists", (_c2, "feature", "--new")), ("no expectation at all", (_c2, "feature")), ("a commit that does not exist", ("0" * 40, "feature", "--expect", _c1))):
    rc = _push(*args)
    ok(f"safepush refuses {label}, and the remote is untouched", rc != 0 and _remote() == _c1 and _count() == 1, (rc, _remote()[:10], _count()))
ok("safepush sends a good push, and only that", _push(_c2, "feature", "--expect", _c1) == 0 and _remote() == _c2 and _count() == 1, (_remote()[:10], _count()))
ok("safepush creates a new branch when told it must be new", _push(_c2, "second", "--new") == 0 and _remote("second") == _c2 and _count() == 2)
_src = open(_sp).read()
ok("safepush has no force and no delete in it", "--force" not in _src and " -f " not in _src and "--delete" not in _src and "push -q origin \"$spec\"" in _src)

print(f"{P} passed, {F} failed"); sys.exit(1 if F else 0)
