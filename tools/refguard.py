#!/usr/bin/env python3
"""Checks a branch name or commit id BEFORE any command that changes the remote repository. Stage 5, Dec 15 2026.

Why it exists: on Dec 15 a script built `git push origin $NEW:refs/heads/branch` with $NEW empty. Git reads
":refs/heads/branch" as "delete that branch". The request had no effect that day; this makes sure it is never sent.

  refguard.py branch <name>                      exit 0 and print refs/heads/<name>, or exit 3 with the reason
  refguard.py commit <id>                        exit 0 and print the full 40 character id, or exit 3
  refguard.py push <commit> <branch> [--expect <id the remote branch must be at now>] [--new]
        prints the exact refspec to push, only after: the commit exists locally, the branch name is plain, the branch is
        not protected by name, and (with --expect) the remote branch is at that id right now. --new says the branch must
        not exist yet. Nothing is pushed by this tool.
  refguard.py delete <branch> --confirm <branch> --at <id>
        ALWAYS refuses unless the same name is given twice and the remote branch is at exactly that id; and even then
        it only prints the command. Deleting is never done for you, and never in a loop.
An empty, missing, whitespace or ambiguous value fails before git is asked anything."""
import re, subprocess, sys
PROTECTED = {"main", "live", "master", "gh-pages"}
NAME = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9._/-]{0,98}[A-Za-z0-9])?$")
class Refused(Exception): pass
def branch(name, allow_protected=False):
    if not isinstance(name, str) or name == "" or name.strip() != name: raise Refused("the branch name is empty or has spaces around it")
    if name.startswith("refs/"): raise Refused("give the plain branch name, not a refs/ path")
    if not NAME.match(name) or ".." in name or "//" in name or name.endswith(".lock") or "@{" in name: raise Refused("not a plain branch name")
    if re.fullmatch(r"[0-9a-f]{7,40}", name): raise Refused("a branch name that looks like a commit id is ambiguous")
    if name in PROTECTED and not allow_protected: raise Refused(f"{name} is protected by name; this tool does not prepare a push to it without --protected")
    return "refs/heads/" + name
def commit(cid, git=None):
    if not isinstance(cid, str) or cid == "" or cid.strip() != cid: raise Refused("the commit id is empty or has spaces around it")
    if not re.fullmatch(r"[0-9a-f]{7,40}", cid): raise Refused("not a commit id")
    out = (git or _git)(["rev-parse", "--verify", "--quiet", cid + "^{commit}"])
    if out is None or not re.fullmatch(r"[0-9a-f]{40}", out): raise Refused("no such commit here, or the short id matches more than one")
    return out
def remote_at(ref, remote="origin", git=None):
    out = (git or _git)(["ls-remote", remote, ref])
    if out is None: raise Refused("the remote could not be asked")
    ids = [l.split()[0] for l in out.splitlines() if l.strip().endswith(ref)]
    if len(ids) > 1: raise Refused("the remote answered with more than one match")
    return ids[0] if ids else None
def push_spec(cid, name, expect=None, new=False, allow_protected=False, git=None):
    ref = branch(name, allow_protected); full = commit(cid, git)
    now = remote_at(ref, git=git)
    if new and now is not None: raise Refused("the branch already exists on the remote")
    if expect is not None:
        want = commit(expect, git) if expect else None
        if want is None or now != want: raise Refused("the remote branch is not where it was expected to be")
    if not new and expect is None and now is not None and (git or _git)(["merge-base", "--is-ancestor", now, full, "--rc"]) != "0": raise Refused("the push would not be a plain step forward; say --expect to replace it deliberately")
    spec = full + ":" + ref
    if spec.startswith(":") or spec.endswith(":") or len(spec.split(":")) != 2: raise Refused("the refspec came out malformed")
    return spec
def delete_cmd(name, confirm, at, git=None):
    ref = branch(name)
    if confirm != name: raise Refused("the branch name must be given twice, exactly the same")
    want = commit(at, git); now = remote_at(ref, git=git)
    if now is None: raise Refused("the branch does not exist on the remote")
    if now != want: raise Refused("the remote branch is not at the commit that was inspected")
    return f"git push origin --delete {name}    # a person runs this; the branch was at {want[:11]}"
def _git(args):
    if args and args[-1] == "--rc": return str(subprocess.run(["git"] + args[:-1], capture_output=True).returncode)
    r = subprocess.run(["git"] + args, capture_output=True, text=True); return r.stdout.strip() if r.returncode == 0 else None
if __name__ == "__main__":
    a = sys.argv[1:]
    def opt(k): return a[a.index(k) + 1] if k in a and a.index(k) + 1 < len(a) else None
    try:
        if len(a) == 2 and a[0] == "branch": print(branch(a[1]))
        elif len(a) == 2 and a[0] == "commit": print(commit(a[1]))
        elif len(a) >= 3 and a[0] == "push": print(push_spec(a[1], a[2], expect=opt("--expect"), new="--new" in a, allow_protected="--protected" in a))
        elif len(a) >= 2 and a[0] == "delete":
            if opt("--confirm") is None or opt("--at") is None: raise Refused("a delete needs --confirm <the same name> and --at <the commit it is at>")
            print(delete_cmd(a[1], opt("--confirm"), opt("--at")))
        else: raise Refused("usage: branch <name> | commit <id> | push <commit> <branch> [--expect <id>] [--new] | delete <branch> --confirm <branch> --at <id>")
    except Refused as e:
        print("REFUSED:", e, file=sys.stderr); sys.exit(3)
