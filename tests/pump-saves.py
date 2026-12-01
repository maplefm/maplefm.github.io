"""Mega Deals posted twice (Nov 30 2026): the pump's fast lane saved which deals it had posted, but its push failed
("cannot pull with rebase: You have unstaged changes", 60 times in one run), the next pass reset the archive, and the
same deal was posted again a few minutes later. Every pull before a push in the pump must stash what it can't commit.
Also replays the failure in a scratch repo: a commit with other files left changed still reaches the remote.
Run: python3 tests/pump-saves.py"""
import os, re, subprocess, sys, tempfile
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
y = open(os.path.join(root, ".github/workflows/pump.yml")).read()
pulls = re.findall(r"git pull --rebase[^&]*", y)
fails = 0
def ok(n, c, x=None):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x))); fails += 0 if c else 1
ok("every pull before a push stashes unstaged files", pulls and all("--autostash" in p for p in pulls), pulls)
t = tempfile.mkdtemp(); g = lambda d, *a: subprocess.run(["git", "-C", d, "-c", "user.name=t", "-c", "user.email=t@t"] + list(a), capture_output=True, text=True)
subprocess.run(["git", "init", "-q", "--bare", "-b", "live", t + "/remote"]); subprocess.run(["git", "clone", "-q", t + "/remote", t + "/a"], capture_output=True)
os.makedirs(t + "/a/data"); open(t + "/a/data/deals.json", "w").write("{}"); open(t + "/a/data/other.json", "w").write("{}")
g(t + "/a", "checkout", "-q", "-b", "live"); g(t + "/a", "add", "-A"); g(t + "/a", "commit", "-q", "-m", "start"); g(t + "/a", "push", "-q", "origin", "live")
subprocess.run(["git", "clone", "-q", "-b", "live", t + "/remote", t + "/b"], capture_output=True)
open(t + "/b/data/x.json", "w").write("1"); g(t + "/b", "add", "-A"); g(t + "/b", "commit", "-q", "-m", "someone else"); g(t + "/b", "push", "-q", "origin", "live")
open(t + "/a/data/deals.json", "w").write('{"posted": 1}'); open(t + "/a/data/other.json", "w").write('{"changed": 1}')
g(t + "/a", "add", "data/deals.json"); g(t + "/a", "commit", "-q", "-m", "Pump: fast deals")
pull = pulls[0] if pulls else "git pull --rebase -q origin live"
env = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t")   # CI has no git name
r = subprocess.run("cd " + t + "/a && " + pull.strip() + " && git push -q origin HEAD:live", shell=True, capture_output=True, text=True, env=env)
log = g(t + "/remote", "log", "--format=%s", "live").stdout
ok("a posted deal's record reaches the archive even with other files changed", "Pump: fast deals" in log, r.stderr)
sys.exit(1 if fails else 0)
