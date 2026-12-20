"""Planted faults for archive separation (Cycle 8, R5): copies tools/ to a temp folder, changes one line of
tools/archsplit.py or tools/streamvault.py at a time, and runs tests/archsplit.py against the copy (ARCHSPLIT_DIR).
A fault counts as caught only when the check named for it fails and nothing crashes. The unchanged copy must pass."""
import os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SUITE = "tests/archsplit.py"

# (file, what the fault does, the line as it is, the line with the fault, a check that must fail because of it)
FAULTS = [
    ("archsplit.py", "verify does not notice the old branch moved",
     '    if head(old) != p["head"]: probs.append("the old branch no longer ends at the commit the seed copied (it moved or was rewritten)")',
     '    if False: probs.append("the old branch no longer ends at the commit the seed copied (it moved or was rewritten)")',
     "verify: the old branch moved after the seed copied it"),
    ("archsplit.py", "verify does not compare file contents",
     '    changed = [f for f in old_files if f in new_files and new_files[f] != old_files[f]]',
     '    changed = []',
     "verify: a seed whose file differs from the old last tree"),
    ("archsplit.py", "verify does not look for missing files",
     '    missing = set(old_files) - set(new_files)',
     '    missing = set()',
     "verify: a seed missing a file, or holding one the old tree lacks"),
    ("archsplit.py", "reading across periods counts the seed as a publish",
     '        if s: rng = ["%s..%s" % (s, end)]',
     '        pass',
     "log across periods: 35 publishes, the seed left out, oldest first"),
    ("archsplit.py", "seed writes into a repository that already has history",
     '        raise SystemExit("archsplit: %s already has a %s branch; a seed goes only into an empty repository" % (new, BRANCH))',
     '        pass',
     "seed: refuses a repository that already has a live branch"),
    ("archsplit.py", "the seed records no commit count",
     '          "previous": {"repo": old_repo, "branch": BRANCH, "head": h, "tree": tree, "commits": n}}',
     '          "previous": {"repo": old_repo, "branch": BRANCH, "head": h, "tree": tree}}',
     "seed: lineage names the old repository, its last commit and its commit count"),
    ("streamvault.py", "the stream copy carries over from any checkpoint, not only the old period's end",
     '            if not ln or (ln.get("previous") or {}).get("head") != after: raise Gone(after)',
     '            if not ln: raise Gone(after)',
     "stream copy behind the old period's end: stops and says so, reads nothing"),
    ("streamvault.py", "the stream copy reads the seed as a publish",
     '            rng = ["%s..%s" % (roots[0], BRANCH)]',
     '            rng = [BRANCH]',
     "stream copy across the boundary: carries on from the seed, reads only the 5 new publishes"),
    ("streamvault.py", "the stream copy does not follow the lineage at all",
     '            if not ln or (ln.get("previous") or {}).get("head") != after: raise Gone(after)',
     '            raise Gone(after)',
     "stream copy across the boundary: carries on from the seed, reads only the 5 new publishes"),
]


def main():
    tmp = tempfile.mkdtemp(prefix="archfaults-")
    try:
        tools = os.path.join(tmp, "tools")
        shutil.copytree(os.path.join(HERE, "tools"), tools, ignore=shutil.ignore_patterns("fonts", "__pycache__", "*.ttf", "*.woff*"))
        env = dict(os.environ, ARCHSPLIT_DIR=tools, PYTHONDONTWRITEBYTECODE="1")
        run = lambda: subprocess.run([sys.executable, os.path.join(HERE, SUITE)], capture_output=True, text=True, env=env, cwd=HERE, timeout=600)
        p = run()
        base_ok = p.returncode == 0 and "FAIL" not in p.stdout and "Traceback" not in p.stdout + p.stderr
        print("baseline (no fault): %s" % ("passes" if base_ok else "FAILS, so no fault result means anything"))
        if not base_ok: print((p.stdout + p.stderr)[-2000:]); return 1
        caught = 0
        for i, (fn, what, before, after, must) in enumerate(FAULTS, 1):
            path = os.path.join(tools, fn); src = open(os.path.join(HERE, "tools", fn)).read()
            n = src.count(before + "\n")
            if n != 1:
                print("%2d. %s: NOT PLANTED (line found %d times)" % (i, what, n)); continue
            open(path, "w").write(src.replace(before + "\n", after + "\n"))
            p = run(); out = p.stdout + p.stderr
            open(path, "w").write(src)
            crashed = "Traceback" in out
            fails = sorted(set(re.findall(r"^FAIL (.+?)(?: \| |$)", out, re.M)))
            ok = ("FAIL " + must) in out and not crashed and p.returncode != 0
            caught += ok
            print("%2d. %s: %s" % (i, what, "caught" if ok else "NOT CAUGHT" + (" (crashed)" if crashed else "")))
            print("      expected to fail: %s" % must)
            print("      failed: %d check(s): %s" % (len(fails), "; ".join(fails)[:400]))
        print("planted faults caught for the right reason: %d of %d" % (caught, len(FAULTS)))
        return 0 if caught == len(FAULTS) else 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
