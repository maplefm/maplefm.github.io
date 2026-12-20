"""Archive separation by period (Development Cycle 8, R5): start a new archive repository for a new period from the
last state of the old one, without deleting or rewriting anything in the old one, and read across periods as one.

The old repository is never changed: no branch, commit or file is removed or rewritten. The new one starts with ONE
commit (the "seed") whose tree is exactly the old repository's last tree plus data/lineage.json:

  {"schema": "archive-lineage/1", "period": "2027", "previous": {"repo": "maplefm/clubfm-archive", "branch": "live",
   "head": <old last commit>, "tree": <its tree>, "commits": <count on the old branch>}, "at": <seed time>}

so every tool that reads the working files keeps working unchanged, and every tool that reads history (stream copy,
recovery, replay) follows "previous" back into the old repository.

  python3 tools/archsplit.py seed OLD_DIR NEW_DIR PERIOD OLD_REPO_NAME [SOURCE]
                                                                         write the seed commit into NEW_DIR (an empty
                                                                         repository) on branch live; pushes nothing.
                                                                         SOURCE (a URL) is where the last tree's file
                                                                         contents are fetched from, when OLD_DIR is a
                                                                         clone without them (blob-filtered): only the
                                                                         last commit's contents are fetched
  python3 tools/archsplit.py verify OLD_DIR NEW_DIR                      the seed holds the old last tree exactly, the
                                                                         old branch still ends where the seed says,
                                                                         and every old file reads the same in the new
  python3 tools/archsplit.py chain DIR [DIR ...]                         the periods, oldest first (counts only)

Reading across periods: chain(dirs) orders local clones by their lineage; log(chain, paths) lists every commit that
changed the paths, oldest first, across all periods, with each new period's seed left out (it is a copy, not a
change), and each commit tagged with the clone it lives in.
"""
import json, os, subprocess, sys, time

BRANCH = "live"
LINEAGE = "data/lineage.json"
SCHEMA = "archive-lineage/1"


def git(d, *a, inp=None, env=None):
    e = dict(os.environ, **(env or {}))
    return subprocess.run(["git", "-C", d] + list(a), input=inp, capture_output=True, check=True, env=e).stdout


def head(d, branch=BRANCH):
    return git(d, "rev-parse", branch).decode().strip()


def lineage(d, ref=BRANCH):
    """the lineage file at ref, or None for a repository that starts its own history"""
    try: return json.loads(git(d, "show", "%s:%s" % (ref, LINEAGE)))
    except subprocess.CalledProcessError: return None


def seed_commit(d):
    """the new period's first commit (the copy), or None"""
    ln = lineage(d)
    if not ln: return None
    roots = git(d, "rev-list", "--max-parents=0", BRANCH).decode().split()
    return roots[0] if len(roots) == 1 else None


def seed(old, new, period, old_repo, now=None, source=None):
    """write the seed commit into the empty repository new; returns its sha. old is only read."""
    if subprocess.run(["git", "-C", new, "rev-parse", "--verify", "-q", BRANCH], capture_output=True).returncode == 0:
        raise SystemExit("archsplit: %s already has a %s branch; a seed goes only into an empty repository" % (new, BRANCH))
    h = head(old)
    tree = git(old, "rev-parse", h + "^{tree}").decode().strip()
    n = int(git(old, "rev-list", "--count", h).decode())
    ln = {"schema": SCHEMA, "period": period, "at": int(now or time.time()),
          "previous": {"repo": old_repo, "branch": BRANCH, "head": h, "tree": tree, "commits": n}}
    # the old objects are copied in (nothing in old changes): the new repository must hold every blob of the last tree
    git(new, "fetch", "-q", "--no-tags", "--depth=1", source or ("file://" + os.path.abspath(old)), "%s:refs/archsplit/old" % h)
    if git(new, "rev-parse", "refs/archsplit/old^{tree}").decode().strip() != tree:
        raise SystemExit("archsplit: the source's copy of %s does not have the old repository's last tree" % h[:12])
    idx = os.path.join(new, ".git", "archsplit-index")
    env = {"GIT_INDEX_FILE": idx}
    git(new, "read-tree", tree, env=env)
    blob = git(new, "hash-object", "-w", "--stdin", inp=(json.dumps(ln, indent=1, sort_keys=True) + "\n").encode()).decode().strip()
    git(new, "update-index", "--add", "--cacheinfo", "100644,%s,%s" % (blob, LINEAGE), env=env)
    t2 = git(new, "write-tree", env=env).decode().strip()
    os.remove(idx)
    c = git(new, "commit-tree", t2, "-m", "Archive period %s starts from %s at %s (data/lineage.json)" % (period, old_repo, h[:12]),
            env={"GIT_AUTHOR_NAME": "maplefm", "GIT_AUTHOR_EMAIL": "maplefm@users.noreply.github.com",
                 "GIT_COMMITTER_NAME": "maplefm", "GIT_COMMITTER_EMAIL": "maplefm@users.noreply.github.com"}).decode().strip()
    git(new, "update-ref", "refs/heads/" + BRANCH, c)
    git(new, "update-ref", "-d", "refs/archsplit/old")
    sh = os.path.join(new, ".git", "shallow")          # the depth-1 fetch marked the old commit shallow; nothing uses it now
    if os.path.exists(sh) and open(sh).read().split() == [h]: os.remove(sh)
    return c


def verify(old, new):
    """[] when the seed is a faithful copy and the old repository is as the seed found it; else the problems"""
    probs = []
    ln = lineage(new)
    s = seed_commit(new)
    if not ln or ln.get("schema") != SCHEMA: return ["no lineage file in the new repository"]
    if not s: return ["the new repository does not start with a single seed commit"]
    p = ln["previous"]
    if head(old) != p["head"]: probs.append("the old branch no longer ends at the commit the seed copied (it moved or was rewritten)")
    if int(git(old, "rev-list", "--count", p["head"]).decode()) != p.get("commits"): probs.append("the old branch's commit count is not the one recorded")
    t_old = git(old, "rev-parse", p["head"] + "^{tree}").decode().strip()
    if t_old != p["tree"]: probs.append("the old last tree is not the one recorded")
    old_files = {l.split("\t", 1)[1]: l.split()[2] for l in git(old, "ls-tree", "-r", p["head"]).decode().splitlines()}
    new_files = {l.split("\t", 1)[1]: l.split()[2] for l in git(new, "ls-tree", "-r", s).decode().splitlines()}
    extra = set(new_files) - set(old_files) - {LINEAGE}
    missing = set(old_files) - set(new_files)
    changed = [f for f in old_files if f in new_files and new_files[f] != old_files[f]]
    if missing: probs.append("%d file(s) of the old last tree are missing from the seed" % len(missing))
    if changed: probs.append("%d file(s) differ between the old last tree and the seed" % len(changed))
    if extra: probs.append("%d file(s) in the seed that the old last tree does not have" % len(extra))
    # every file's content is present and reads back by its object name (a copy that lists a file it cannot open is no copy)
    if not missing and not changed:
        out = git(new, "cat-file", "--batch-check", inp=("\n".join(sorted(set(new_files.values()))) + "\n").encode()).decode()
        if " missing" in out: probs.append("the seed lists file contents the new repository does not hold")
    return probs


def chain(dirs):
    """local clones of the periods, oldest first, each linked to the one before by its lineage; raises on a gap"""
    by_head, firsts, info = {}, [], {}
    for d in dirs:
        ln = lineage(d)
        info[d] = ln
        if not ln: firsts.append(d)
    if len(firsts) != 1: raise SystemExit("archsplit: expected exactly one period with no lineage (the first), got %d" % len(firsts))
    order = [firsts[0]]
    left = [d for d in dirs if d != firsts[0]]
    while left:
        prev = order[-1]
        nxt = [d for d in left if info[d]["previous"]["head"] in _commits(prev)]
        if len(nxt) != 1: raise SystemExit("archsplit: the periods do not chain (no single successor of %s)" % prev)
        order.append(nxt[0]); left.remove(nxt[0])
    return order


def _commits(d):
    return set(git(d, "rev-list", BRANCH).decode().split())


def log(dirs, paths, since=None, until=None):
    """[(dir, sha, time)] of every commit that changed paths, oldest first, across the periods; a later period's seed
    is left out, and an earlier period is read only up to the commit its successor copied"""
    order = chain(dirs)
    out = []
    for i, d in enumerate(order):
        end = BRANCH
        if i + 1 < len(order): end = lineage(order[i + 1])["previous"]["head"]
        rng = [end]
        s = seed_commit(d) if i > 0 else None
        if s: rng = ["%s..%s" % (s, end)]
        extra = []
        if since is not None: extra.append("--since=@%d" % since)
        if until is not None: extra.append("--until=@%d" % until)
        for line in git(d, "log", "--reverse", "--format=%H %ct", *extra, *rng, "--", *paths).decode().splitlines():
            sha, ct = line.split(); out.append((d, sha, int(ct)))
    return out


def main():
    a = sys.argv[1:]
    if a[:1] == ["seed"]:
        print("seed commit: %s" % seed(a[1], a[2], a[3], a[4], source=a[5] if len(a) > 5 else None))
    elif a[:1] == ["verify"]:
        probs = verify(a[1], a[2])
        for p in probs: print("  problem: %s" % p)
        print("archive seed check: %d problem(s)" % len(probs))
        raise SystemExit(1 if probs else 0)
    elif a[:1] == ["chain"]:
        for d in chain(a[1:]):
            ln = lineage(d) or {}
            print("%s: period %s, %d commits" % (d, ln.get("period", "(first)"), int(git(d, "rev-list", "--count", BRANCH).decode())))
    else:
        print(__doc__); raise SystemExit(2)


if __name__ == "__main__":
    main()
