"""How soon the pump looks for new deals, and that what it posted is always saved (Dec 22 2026: a deal waited 6 minutes on
average, because nothing checked for deals during a pass). Runs the pump's own shell from .github/workflows/pump.yml,
two passes at 20 times the speed, with stand-ins for its tools and two scratch repositories. No network, no Discord.
Run: python3 tests/pump-fast.py            PUMP_YML=<file> checks another copy"""
import json, os, re, subprocess, sys, tempfile, textwrap
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPEED, FILES = 20, ["discord_deals", "discord_dealfeed", "discord_dealfeed_zenith", "discord_deals_zenith", "discord_zenith_out"]
y = open(os.environ.get("PUMP_YML") or os.path.join(ROOT, ".github/workflows/pump.yml"), encoding="utf-8").read()
loop = textwrap.dedent(re.search(r"- name: Loop\n.*?run: \|\n(.*?)\n      - name:", y, re.S).group(1))
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400])); fails += 0 if c else 1
class Rig:
    def __init__(s):
        s.t = t = tempfile.mkdtemp(); os.makedirs(t + "/bin"); os.makedirs(t + "/home")
        s.env = dict(os.environ, HOME=t + "/home", PATH=t + "/bin:" + os.environ["PATH"], T0=t, GITHUB_WORKSPACE=t + "/pub", GITHUB_REPOSITORY="x/y", INBOX_PULL_KEY="k", ARCHIVE_TOKEN="a")
        s.env.pop("GIT_INDEX_FILE", None)
        s.sh("git config --global user.name t; git config --global user.email t@t; git config --global init.defaultBranch live; "
             "git config --global url.file://%s/arch.git.insteadOf https://x-access-token:a@github.com/maplefm/clubfm-archive.git" % t)
        def tool(name, body): open(t + "/bin/" + name, "w").write("#!/bin/sh\n" + body); os.chmod(t + "/bin/" + name, 0o755)
        tool("sleep", 'exec /bin/sleep $(awk "BEGIN{print $1/%d}")' % SPEED)
        # the clock runs as fast as the sleeps
        tool("date", 'case "$1" in +%%s) n=$(/bin/date +%%s%%N); [ -f $T0/clock ] || echo $n > $T0/clock; echo $(( 1800000000 + (n - $(cat $T0/clock)) * %d / 1000000000 ));; +%%s%%3N) echo 1800000000000;; *) exec /bin/date "$@";; esac' % SPEED)
        tool("curl", 'while [ $# -gt 0 ]; do [ "$1" = -o ] && echo \'[{"rows":[1]}]\' > "$2"; shift; done')
        tool("gh", "exit 0"); tool("timeout", 'shift; exec "$@"')
        # the archive
        s.sh("git init -q --bare arch.git; git clone -q arch.git seed 2>/dev/null; mkdir seed/data; cd seed; for f in %s summary summary-zenith; do echo '{\"n\":0}' > data/$f.json; done; echo 1 > data/inbox_state.json; echo 0 > data/watcher.json; git add -A; git commit -qm start; git push -q origin HEAD:live" % " ".join(FILES))
        # the public repository, with stand-ins for the tools: each writes when it ran, and takes as long as the real one
        s.sh("git init -q --bare pub.git; git clone -q pub.git pubseed 2>/dev/null; mkdir pubseed/tools pubseed/data")
        real = {"inbox": 40, "snapshot": 51, "ranks": 5, "r2copy": 10}
        body = '''import json,os,sys,time,subprocess
T0=os.environ["T0"]; me=os.path.basename(sys.argv[0])[:-3]; a=sys.argv[1:]
now=int(subprocess.run(["date","+%%s"],capture_output=True,text=True).stdout)
w=os.environ.get("DISCORD_WORLD") or os.environ.get("SNAP_WORLD") or ""
open(T0+"/log","a").write(json.dumps([now,me,a[0] if me=="discord" else "",w,1 if os.environ.get("FAST_DOCS") else 0])+"\\n")
real=%r
if me=="inbox":
    open("data/inbox_state.json","w").write("half"); time.sleep(real[me]/%d); open("data/inbox_state.json","w").write(str(now)); open(a[0],"w").write(str(now)); open(a[0].replace(".json","-zenith.json"),"w").write(str(now))
elif me=="snapshot":
    time.sleep((17 if w else real[me])/%d); open(a[2],"w").write(json.dumps({"at":now}))
elif me=="discord" and a[0]=="deals":
    z="_zenith" if w else ""
    for f in ("discord_deals","discord_dealfeed"):
        p="data/"+f+z+".json"; j=json.load(open(p)); j["n"]+=1; j["at"]=now; open(p,"w").write(json.dumps(j))
    if z: open("data/discord_zenith_out.json","w").write(json.dumps({"n":j["n"]}))
else: time.sleep(real.get(me,0)/%d)
''' % (real, SPEED, SPEED, SPEED)
        for f in ("inbox", "snapshot", "discord", "zflush", "ranks", "r2copy", "pulse", "lifetime", "credits", "health", "jobstart"): open(t + "/pubseed/tools/%s.py" % f, "w").write(body)
        s.sh("cd pubseed; for f in itemdb; do echo 1 > data/$f.json; done; git add -A; git commit -qm start; git push -q origin HEAD:live HEAD:main; cd ..; git clone -q -b live pub.git pub; git -C pub fetch -q origin main:refs/remotes/origin/main")
    def sh(s, c, **k): return subprocess.run(c, shell=True, cwd=s.t, env=dict(s.env, **k), capture_output=True, text=True, executable="/bin/bash")
    def script(s, minutes=10): return loop.replace("/tmp/", s.t + "/").replace("330*60", "%d*60" % minutes)
    def archive(s, f): return s.sh("git -C arch.git show live:data/%s.json" % f).stdout.strip()

# 1. two whole passes
r = Rig(); open(r.t + "/loop.sh", "w").write(r.script()); p = r.sh("cd pub && bash -e ../loop.sh")
log = [json.loads(l) for l in open(r.t + "/log")] if os.path.exists(r.t + "/log") else []
ok("two passes run to the end", p.returncode == 0 and len([1 for l in log if l[1] == "inbox"]) >= 2, (p.returncode, p.stderr[-400:]))
for w, name in (("", "Windia"), ("Zenith", "Zenith")):
    at = [l[0] for l in log if l[1] == "discord" and l[2] == "deals" and l[3] == w]; gap = max([b - a for a, b in zip(at, at[1:])] or [999])
    ok(f"{name}: never more than 105 seconds between two deal checks, the board's build included", gap <= 105, f"{gap} s"); print(f"     {name}: {len(at)} checks, longest wait {gap} s, average {round((at[-1] - at[0]) / max(1, len(at) - 1))} s" if at else "")
snaps = [l[0] for l in log if l[1] == "snapshot" and l[3] == ""]
ok("passes don't start sooner than before (the archive grows by one commit each)", len(snaps) >= 2 and min(b - a for a, b in zip(snaps, snaps[1:])) >= 330, snaps)
builds = [(l[0], l[0] + 51 if not l[3] else l[0] + 17) for l in log if l[1] == "snapshot"]
ok("no deal check runs while a board is being rebuilt", not [l for l in log if l[2] == "deals" and any(a + 3 < l[0] < b - 3 for a, b in builds)])
for f in FILES[:4]:
    last = json.load(open(r.t + "/arch/data/%s.json" % f))["n"]; n = len([l for l in log if l[2] == "deals" and l[3] == ("Zenith" if "zenith" in f else "")])
    ok(f"{f}: every check is on record, none lost between passes", last == n and json.loads(r.archive(f) or '{"n":-1}')["n"] == n, (last, n, r.archive(f)))
ok("the pass's own files are saved too", r.archive("inbox_state").isdigit(), r.archive("inbox_state"))

# 2. saving, on its own
fn = re.search(r"^save_deals\(\).*?^\) \|\| true; \}\n", loop, re.S | re.M)
ok("the pump has a save step for deals", fn is not None)
if fn:
    setup = "".join(l + "\n" for l in loop.splitlines() if "merge.newest" in l or "info/attributes" in l)
    def rig():
        r = Rig(); r.sh("git clone -q --depth 5 -b live file://%s/arch.git arch" % r.t); r.sh(setup.replace("/tmp/", r.t + "/")); open(r.t + "/save.sh", "w").write(fn.group(0).replace("/tmp/", r.t + "/") + "save_deals\n"); return r
    def put(r, f, v): open(r.t + "/arch/data/%s.json" % f, "w").write(v)
    r = rig(); put(r, "discord_deals", '{"n":1}'); put(r, "inbox_state", "half written"); put(r, "summary", "staged"); r.sh("git -C arch add data/summary.json")
    r.sh("echo 7 > seed/data/watcher.json; cd seed; git commit -qam other; git push -q origin HEAD:live"); before = r.sh("git -C arch status --short; git -C arch rev-parse HEAD").stdout
    r.sh("bash -e save.sh")
    ok("a posted deal is saved while another job just pushed", r.archive("discord_deals") == '{"n":1}' and r.archive("watcher") == "7", r.archive("discord_deals"))
    ok("and nothing half written goes along, nor is this pass's own work touched", r.archive("inbox_state") == "1" and r.archive("summary") == '{"n":0}' and r.sh("git -C arch status --short; git -C arch rev-parse HEAD").stdout == before)
    n = r.sh("git -C arch.git rev-list --count live").stdout; r.sh("bash -e save.sh"); ok("nothing new, no commit", r.sh("git -C arch.git rev-list --count live").stdout == n)
    # the pass's own commit comes later, with a newer copy of the same file
    push = [l.strip() for l in loop.splitlines() if "git pull --rebase" in l][0]
    put(r, "discord_deals", '{"n":2}'); x = r.sh("cd arch && git add -A data && git commit -qm pass && " + push)
    ok("the pass's newer record then replaces it without a conflict", x.returncode == 0 and r.archive("discord_deals") == '{"n":2}' and r.archive("watcher") == "7", x.stderr)
    # only the deal files: where another job changed the same other file, its copy is never written over
    put(r, "watcher", "8"); put(r, "discord_deals", '{"n":3}'); r.sh("cd arch && git add -A data && git commit -qm pass; cd ../seed && git pull -q --rebase origin live && echo 9 > data/watcher.json && git commit -qam other && git push -q origin HEAD:live")
    x = r.sh("cd arch; set -e; " + push)
    ok("another job's change to any other file is never written over", r.archive("watcher") == "9" and x.returncode == 0, (r.archive("watcher"), x.stderr))
    put(r, "discord_deals", '{"n":4}'); x = r.sh("cd arch; set -e; git fetch -q origin live && git reset -q --hard origin/live; echo '{\"n\":4}' > data/discord_deals.json; git add -A data; git commit -qm next; " + push)
    ok("and the next pass saves again", r.archive("discord_deals") == '{"n":4}' and r.archive("watcher") == "9", x.stderr)
    r = rig(); put(r, "discord_deals", '{"n":1}'); r.sh("mv arch.git away.git"); x = r.sh("bash -e save.sh")
    ok("GitHub out of reach: the pump carries on", x.returncode == 0, x.stderr)
    r.sh("mv away.git arch.git; bash -e save.sh"); ok("and the next check saves it", r.archive("discord_deals") == '{"n":1}', r.archive("discord_deals"))
if not os.environ.get("PUMP_YML"):
    # planted faults: each must be named by a failing check above
    jobs = []
    def plant(name, a, b, want):
        s = y.replace(a, b); f = tempfile.mktemp(suffix=".yml"); open(f, "w", encoding="utf-8").write(s)
        jobs.append((name, want, s != y, subprocess.Popen([sys.executable, os.path.abspath(__file__)], env=dict(os.environ, PUMP_YML=f), stdout=subprocess.PIPE, text=True)))
    plant("no checks during a pass", "            quick_deals\n", "", "105 seconds")
    plant("the Zenith deal list isn't saved", "discord_dealfeed_zenith discord_deals_zenith", "discord_deals_zenith", "discord_dealfeed_zenith: every check")
    plant("the pass's record loses to the earlier one", "cp -f %B %A", "true", "newer record")
    plant("the pass wins every file", "--autostash -q origin", "--autostash -X theirs -q origin", "never written over")
    plant("a conflict is left half done", "git rebase --abort 2>/dev/null || true; ", "", "saves again")
    plant("passes start as soon as they can", "[ $q -lt 6 ] || [ $(( $(date +%s) - began )) -lt 345 ]", "[ $q -lt 1 ]", "sooner than before")
    for name, want, changed, j in jobs:
        o = j.communicate()[0]
        ok("planted: " + name, changed and "ok   two passes run" in o and any(l.startswith("FAIL") and want in l for l in o.splitlines()), o[-300:])
print("FAILED" if fails else "all passed"); sys.exit(1 if fails else 0)
