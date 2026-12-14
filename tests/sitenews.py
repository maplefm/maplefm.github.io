"""Tests for the daily site note (tools/discord.py: news, digest, catchup, preview). No network: Discord is a fake,
and every repository here is a throwaway made in a temp folder.

  python3 tests/sitenews.py
"""
import os, sys, json, io, shutil, tempfile, subprocess, datetime, urllib.error
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
os.environ["DISCORD_HOOKS"] = json.dumps({"site": "https://discord.invalid/api/webhooks/1/not-a-real-address"})
os.environ.pop("NEWS_PERSIST", None); os.environ.pop("SHOTS_DIR", None); os.environ.pop("DISCORD_WORLD", None)
import discord as D

log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:400]))
    if not cond: fails.append(name)

HERE = os.getcwd()
ENV = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t")
def git(*a, date=None, cwd=None):
    e = dict(ENV)
    if date: e["GIT_AUTHOR_DATE"] = e["GIT_COMMITTER_DATE"] = date
    r = subprocess.run(["git", *a], capture_output=True, text=True, env=e, cwd=cwd)
    assert r.returncode == 0, (a, r.stderr)
    return r.stdout.strip()

NOW = datetime.datetime.now(datetime.timezone.utc)
def ago(days=0, hours=0): return (NOW - datetime.timedelta(days=days, hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
TODAY = datetime.datetime.now(D.ET).date().isoformat()

def repo():
    d = tempfile.mkdtemp(prefix="news"); os.chdir(d)
    git("init", "-q", "-b", "main"); os.makedirs("tools"); os.makedirs("download")
    commit("start", {"index.html": "a"}, ago(30))
    return d

def commit(msg, files, date=None):
    for f, c in files.items():
        os.makedirs(os.path.dirname(f) or ".", exist_ok=True); open(f, "w").write(c + msg)
    git("add", "-A"); git("commit", "-q", "-m", msg, date=date or ago(hours=1))
    return git("rev-parse", "HEAD")

class Discord:
    """Stands in for urlopen. plan is a list of answers, one per call: "ok", an HTTP status, or "timeout"."""
    def __init__(self, plan=("ok",)): self.plan, self.calls, self.bodies = list(plan), 0, []
    def __call__(self, req, timeout=None):
        self.calls += 1; self.bodies.append(req.data)
        a = self.plan.pop(0) if self.plan else "ok"
        if a == "ok": return io.BytesIO(json.dumps({"id": "9%05d" % self.calls, "channel_id": "777", "timestamp": "2026-12-14T10:00:00+00:00"}).encode())
        if a == "timeout": raise TimeoutError("timed out")
        raise urllib.error.HTTPError(req.full_url, a, "x", {}, io.BytesIO(b'{"message":"no"}'))
    def text(self): return b"".join(self.bodies).decode("utf-8", "replace")

def run(mode, state, plan=("ok",), **kw):
    fake = Discord(plan); D.urllib.request.urlopen = fake; D.time.sleep = lambda s: None
    out = D.job_news(state, None, mode == "digest", mode == "catchup", **kw)
    st = json.load(open(state)) if os.path.exists(state) else None
    return out, st, fake

def state(d, obj=None):
    p = os.path.join(tempfile.mkdtemp(prefix="st"), "news.json")
    if obj is not None: json.dump(obj, open(p, "w"))
    return p

# ---------------------------------------------------------------- A. the ordinary day
d = repo(); mark = git("rev-parse", "HEAD")
commit("Board: prices line up on a phone", {"index.html": "b"})
commit("Tooling only", {"tools/x.py": "c"})
commit("Earn page: new payout wording", {"earn.html": "d"})
commit("item pages: daily refresh", {"item/a.html": "e"})
commit("Item pages on a phone: the range has its own line", {"item/b.html": "f"})
s = state(d, {"news_sha": mark, "pending": [], "week": []})
out, st, fake = run("news", s)
ok("A collect: the two visible changes wait, nothing is posted", out == "collected" and fake.calls == 0 and st["pending"] == ["Board: prices line up on a phone", "Item pages on a phone: the range has its own line"], st["pending"])
ok("A collect: pay wording and tooling stay out", not any("payout" in x.lower() or "tooling" in x.lower() for x in st["pending"]))
ok("A collect: the daily rebuild is skipped but a real 'Item pages' change is news", "Item pages on a phone: the range has its own line" in st["pending"])
ok("A collect: the bookmark now carries a commit and its time", st["news_sha"] == git("rev-parse", "HEAD") and st["news_at"].endswith("Z"), st.get("news_at"))
out, st, fake = run("digest", s)
ok("A digest: delivered once", out == "delivered" and fake.calls == 1, (out, fake.calls))
ok("A digest: Discord's message id is the evidence", st["last_delivery"]["id"] == "900001" and st["last_delivery"]["slot"] == TODAY and st["runs"][-1]["evidence"]["discord"]["id"] == "900001", st["last_delivery"])
ok("A digest: the queue is empty and the day is recorded", st["pending"] == [] and st["week"][-1]["day"] == TODAY and "sending" not in st, st)
ok("A digest: the run record has every standard field", all(k in st["runs"][-1] for k in ("job", "run_id", "slot", "started", "finished", "duration_ms", "intended", "verified", "evidence", "error", "retries", "commit", "intervention", "status")), sorted(st["runs"][-1]))
ok("A the saved state never holds the webhook address", "discord.invalid" not in open(s).read() and "webhooks" not in open(s).read())

# ---------------------------------------------------------------- G. duplicate execution
out, st, fake = run("digest", s)
ok("G second digest the same day: skipped, nothing sent", out == "skipped" and fake.calls == 0, out)
commit("Quests: finder is faster", {"quests.html": "g"})
out, st, fake = run("digest", s)
ok("G a newer change the same day waits for tomorrow, no second note", out == "skipped" and fake.calls == 0 and st["pending"] == ["Quests: finder is faster"], (out, st["pending"]))

# ---------------------------------------------------------------- F. an empty period
d = repo(); s = state(d, {"news_sha": git("rev-parse", "HEAD"), "pending": [], "week": []})
commit("Tooling only", {"tools/x.py": "c"})
out, st, fake = run("digest", s)
ok("F nothing visible changed: skipped, a success, nothing sent", out == "skipped" and fake.calls == 0 and D.NEWS_OUTCOMES[out] == 0 and st["runs"][-1]["status"] == "skipped", st["runs"][-1])

# ---------------------------------------------------------------- B. the real failure: the saved commit no longer exists
d = repo()
commit("Old change before the last note", {"index.html": "h"}, ago(12))
commit("Change one after the last note", {"index.html": "i"}, ago(8))
commit("Change two after the last note", {"quests.html": "j"}, ago(3))
last_day = (datetime.datetime.now(D.ET) - datetime.timedelta(days=10)).date().isoformat()
BROKEN = {"news_sha": "50c812b7d3fddc2c4222e91bfa5d21d2c26e01ce", "pending": ["Queued before the break", "Earn: payout rate shown"],
          "pending_pages": ["board"], "week": [{"day": last_day, "changes": ["x"], "pages": []}], "kofi_week": "2026-11-29"}
s = state(d, BROKEN)
r = subprocess.run(["git", "log", "50c812b7d3fddc2c4222e91bfa5d21d2c26e01ce..HEAD"], capture_output=True, text=True)
ok("B fixture reproduces the production error (git exit 128 on the saved commit)", r.returncode == 128, r.returncode)
out, st, fake = run("news", s)
ok("B recovery: nothing is posted", fake.calls == 0, fake.calls)
ok("B recovery: only changes after the last accepted note are found", [c for c in st["held"]["changes"] if "after the last note" in c] == ["Change one after the last note", "Change two after the last note"] and "Old change before the last note" not in st["held"]["changes"], st["held"])
ok("B recovery: the old queue joins the backlog, minus anything the filters refuse", "Queued before the break" in st["held"]["changes"] and not any("payout" in c.lower() for c in st["held"]["changes"]), st["held"]["changes"])
ok("B recovery: the daily queue is empty and the bookmark is repaired", st["pending"] == [] and st["news_sha"] == git("rev-parse", "HEAD") and "bookmark_missing" in st["held"]["reasons"], st)
out, st, fake = run("digest", s)
ok("B the scheduled digest does not post the backlog", out == "skipped" and fake.calls == 0 and len(st["held"]["changes"]) == 3, (out, fake.calls))
commit("Fresh change after the repair", {"index.html": "k"})
out, st, fake = run("digest", s)
ok("B the next digest posts only what is new", out == "delivered" and fake.calls == 1 and "Fresh change after the repair" in fake.text() and "after the last note" not in fake.text(), fake.text()[:300])
ok("B the backlog is still held after a normal digest", len(st["held"]["changes"]) == 3)

# ---------------------------------------------------------------- C. a history rewrite, for real
d = repo(); commit("Before rewrite", {"index.html": "l"}, ago(5)); old = git("rev-parse", "HEAD")
s = state(d, {"news_sha": old, "news_at": ago(5), "pending": [], "week": []})
git("checkout", "-q", "--orphan", "clean"); git("commit", "-q", "-m", "start again", date=ago(6)); git("branch", "-D", "main"); git("branch", "-m", "main")
git("reflog", "expire", "--expire=now", "--all"); git("gc", "-q", "--prune=now")
commit("After rewrite", {"quests.html": "m"}, ago(1))
ok("C after the rewrite the saved commit is really gone", subprocess.run(["git", "cat-file", "-e", old + "^{commit}"], capture_output=True).returncode != 0)
out, st, fake = run("digest", s)
ok("C rewrite: recovered by the saved time, held, nothing posted", fake.calls == 0 and st["held"]["changes"] == ["After rewrite"] and st["news_sha"] == git("rev-parse", "HEAD"), (out, st.get("held")))
d2 = repo(); a1 = commit("On a side branch", {"index.html": "n"}); git("reset", "-q", "--hard", "HEAD~1"); commit("Main moved on", {"index.html": "o"})
s2 = state(d2, {"news_sha": a1, "pending": [], "week": []})
out, st, fake = run("news", s2)
ok("C a commit that exists but is no longer part of main is not trusted either", st["news_sha"] == git("rev-parse", "HEAD") and fake.calls == 0 and st["runs"][-1]["evidence"]["mode"] == "baseline", st["runs"][-1])

# ---------------------------------------------------------------- D. missing state, E. corrupted state
d = repo(); commit("Something recent", {"index.html": "p"})
for label, s in (("no file", state(d)), ("empty object", state(d, {}))):
    out, st, fake = run("digest", s)
    ok(f"D missing state ({label}): starts from now, no backlog, nothing posted", fake.calls == 0 and st["pending"] == [] and "held" not in st and st["news_sha"] == git("rev-parse", "HEAD"), st)
for label, junk in (("not JSON", "{oops"), ("a list", "[1,2]"), ("wrong types", json.dumps({"pending": "x"}))):
    s = state(d); open(s, "w").write(junk)
    out, st, fake = run("digest", s)
    ok(f"E corrupted state ({label}): kept aside, starts from now, nothing posted", fake.calls == 0 and open(s + ".corrupt").read() == junk and st["pending"] == [] and st["runs"][-1]["evidence"]["state"] == "corrupt", st)

# ---------------------------------------------------------------- M. changes cannot be determined
nog = tempfile.mkdtemp(prefix="nogit"); os.chdir(nog)
s = state(nog, {"news_sha": "a" * 40, "news_at": ago(2), "pending": ["Waiting"], "week": []})
out, st, fake = run("digest", s)
ok("M no readable history: undetermined, a failure, nothing posted, bookmark untouched", out == "undetermined" and D.NEWS_OUTCOMES[out] == 2 and fake.calls == 0 and st["news_sha"] == "a" * 40 and st["pending"] == ["Waiting"], (out, st))

# ---------------------------------------------------------------- I. Discord refuses
d = repo(); mark = git("rev-parse", "HEAD"); commit("A change", {"index.html": "q"})
s = state(d, {"news_sha": mark, "pending": [], "week": []})
out, st, fake = run("digest", s, plan=(400,))
ok("I refused (400): failed, the change stays queued, no intent left behind", out == "failed" and D.NEWS_OUTCOMES[out] == 3 and st["pending"] == ["A change"] and "sending" not in st and "last_delivery" not in st, st)
ok("I refused: the record says delivery failed, not success", st["runs"][-1]["status"] == "failed" and st["runs"][-1]["error"] == "delivery_failed" and st["runs"][-1]["evidence"]["discord"]["code"] == 400, st["runs"][-1])
out, st, fake = run("digest", s, plan=(429, "ok"))
ok("I a rate limit is retried and then delivered once", out == "delivered" and fake.calls == 2 and st["pending"] == [], (out, fake.calls))
d = repo(); mark = git("rev-parse", "HEAD"); commit("A change", {"index.html": "q"}); s = state(d, {"news_sha": mark, "pending": [], "week": []})
for i in range(3): out, st, fake = run("digest", s, plan=(403,))
out, st, fake = run("digest", s, plan=("ok",))
ok("I after three refusals in one day it stops trying", out == "failed" and fake.calls == 0 and st["runs"][-1]["error"] == "retries_exhausted", st["runs"][-1])
os.environ["DISCORD_HOOKS"] = json.dumps({"news": "https://discord.invalid/x"})
d = repo(); mark = git("rev-parse", "HEAD"); commit("A change", {"index.html": "q"}); s = state(d, {"news_sha": mark, "pending": [], "week": []})
out, st, fake = run("digest", s)
ok("L nowhere to send it: failed, not a silent success", out == "failed" and fake.calls == 0 and st["runs"][-1]["evidence"]["discord"]["code"] == "no_destination", st["runs"][-1])
os.environ["DISCORD_HOOKS"] = json.dumps({"site": "https://discord.invalid/api/webhooks/1/not-a-real-address"})

# ---------------------------------------------------------------- K. no clear answer
for label, plan in (("timeout", ("timeout",)), ("503", (503,))):
    d = repo(); mark = git("rev-parse", "HEAD"); commit("Unsure change", {"index.html": "r"}); s = state(d, {"news_sha": mark, "pending": [], "week": []})
    out, st, fake = run("digest", s, plan=plan)
    ok(f"K {label}: uncertain, sent exactly once, never retried blind", out == "uncertain" and D.NEWS_OUTCOMES[out] == 4 and fake.calls == 1 and "sending" in st, (out, fake.calls))
    out, st, fake = run("digest", s)
    ok(f"K {label}: the next run does not send it again; the batch is held for a person", fake.calls == 0 and out == "uncertain" and st["held"]["changes"] == ["Unsure change"] and st["pending"] == [] and "sending" not in st and "delivery_uncertain" in st["held"]["reasons"], (out, st))
    commit("Later change", {"index.html": "s"})
    out, st, fake = run("digest", s)
    ok(f"K {label}: the run after that is back to normal", out == "delivered" and fake.calls == 1 and "Later change" in fake.text() and "Unsure change" not in fake.text(), out)

# ---------------------------------------------------------------- H. interrupted between sending and saving
d = repo(); mark = git("rev-parse", "HEAD"); commit("Batch change", {"index.html": "t"}); commit("Newer change", {"quests.html": "u"})
s = state(d, {"news_sha": mark, "pending": ["Batch change"], "week": [],
              "sending": {"job": "site-updates", "slot": TODAY, "batch": "abc", "at": ago(hours=2), "changes": ["Batch change"], "pages": []}})
out, st, fake = run("news", s)
ok("H an unfinished send found while collecting: its batch is held, the rest queues", fake.calls == 0 and st["held"]["changes"] == ["Batch change"] and st["pending"] == ["Newer change"] and st["runs"][-1]["status"] == "held", st)

# ---------------------------------------------------------------- J. delivered, then the save fails
d = repo(); mark = git("rev-parse", "HEAD"); commit("Saved badly", {"index.html": "v"}); s = state(d, {"news_sha": mark, "pending": [], "week": []})
durable = s + ".durable"; counter = s + ".n"
script = os.path.join(os.path.dirname(s), "persist.sh")
open(script, "w").write(f'#!/bin/sh\nn=$(cat "{counter}" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "{counter}"\n[ $n -ge 2 ] && exit 1\ncp "{s}" "{durable}"\n')
os.chmod(script, 0o755); os.environ["NEWS_PERSIST"] = script
out, st, fake = run("digest", s)
ok("J delivered but the record could not be saved: reported as unsaved, a failure", out == "unsaved" and D.NEWS_OUTCOMES[out] == 5 and fake.calls == 1, (out, fake.calls))
os.environ.pop("NEWS_PERSIST")
ok("J even unsaved, the local record agrees with itself: delivered, queue empty, day recorded", st["pending"] == [] and st["last_delivery"]["id"] and st["week"][-1]["changes"] == ["Saved badly"] and "sending" not in st, st)
ok("J the durable copy still holds the unfinished intent", "sending" in json.load(open(durable)) and "last_delivery" not in json.load(open(durable)))
shutil.copy(durable, s)
out, st, fake = run("digest", s)
ok("J the next run, from the durable copy, does not post it a second time", fake.calls == 0 and st["held"]["changes"] == ["Saved badly"] and out == "uncertain", (out, fake.calls, st.get("held")))
d = repo(); mark = git("rev-parse", "HEAD"); commit("Never sent", {"index.html": "w"}); s = state(d, {"news_sha": mark, "pending": [], "week": []})
open(script, "w").write("#!/bin/sh\nexit 1\n"); os.environ["NEWS_PERSIST"] = script
out, st, fake = run("digest", s)
os.environ.pop("NEWS_PERSIST")
ok("J if the intent cannot be saved first, nothing is sent at all", out == "failed" and fake.calls == 0 and st["runs"][-1]["error"] == "state_not_saved" and st["pending"] == ["Never sent"], (out, fake.calls))

# ---------------------------------------------------------------- O. the held backlog goes out only by hand, once
d = repo(); os.chdir(d)
many = [f"Backlog change number {i}" for i in range(1, 31)]
s = state(d, {"news_sha": git("rev-parse", "HEAD"), "news_at": ago(1), "pending": [], "week": [],
              "held": {"changes": many + ["Earn: payout budget raised", "Watchdog alert wording"], "total": 45, "pages": [], "since": "2026-12-04T05:00:00Z", "found": "2026-12-14T10:00:00Z", "reasons": ["bookmark_missing"]}})
buf = io.StringIO(); old = sys.stdout; sys.stdout = buf; D.news_preview(s); sys.stdout = old
pv = json.loads(buf.getvalue())
ok("O preview shows the backlog and sends nothing", pv["held_backlog"]["title"] == "What changed on the site since Dec 4" and pv["held_backlog"]["description"].count("•") == 12 and "and 33 smaller changes" in pv["held_backlog"]["description"], pv)
ok("O preview and backlog drop anything the privacy filters refuse, even if it was saved earlier", "payout" not in buf.getvalue().lower() and "watchdog" not in buf.getvalue().lower())
ok("O preview changes nothing", "runs" not in json.load(open(s)))
out, st, fake = run("digest", s)
ok("O a scheduled digest never posts the backlog", fake.calls == 0 and len(st["held"]["changes"]) == 30)
out, st, fake = run("catchup", s)
ok("O catchup: one post, twelve lines and a count, then the backlog is cleared", out == "delivered" and fake.calls == 1 and fake.text().count("\\u2022") + fake.text().count("•") == 12 and "held" not in st, (out, fake.calls, fake.text()[:200]))
out, st, fake = run("catchup", s)
ok("O catchup again: skipped, nothing sent", out == "skipped" and fake.calls == 0, out)

# ---------------------------------------------------------------- Q. limits
d = repo()
for i in range(55): commit(f"Bulk change {i}", {"index.html": str(i)}, ago(2))
commit("Ancient change", {"index.html": "old"}, ago(2))  # committed now-2d; the anchor below is 90 days back
s = state(d, {"news_sha": "b" * 40, "news_at": ago(90), "pending": [], "week": []})
out, st, fake = run("news", s)
ok("Q a large backlog is capped at 40 kept lines, with the true count", len(st["held"]["changes"]) == 40 and st["held"]["total"] == 56 and fake.calls == 0, (len(st["held"]["changes"]), st["held"]["total"]))
ok("Q a recovery never looks further back than the limit", st["held"]["since"] >= ago(D.NEWS_MAX_AGE_DAYS + 1), st["held"]["since"])
ok("Q run history is capped", len(st["runs"]) <= 40)

# ---------------------------------------------------------------- P. watcher releases
d = repo(); mark = git("rev-parse", "HEAD")
commit("FM Watcher 2026.12.20.1", {"download/version.json": json.dumps({"version": "2026.12.20.1", "notes": "Reads faster."})})
open("download/version.json", "w").write(json.dumps({"version": "2026.12.20.1", "notes": "Reads faster."})); git("add", "-A"); git("commit", "-q", "-m", "fix version file")
s = state(d, {"news_sha": mark, "pending": [], "week": []})
out, st, fake = run("news", s)
ok("P a watcher release posts once", fake.calls == 1 and "2026.12.20.1" in fake.text() and st["rel_ver"] == "2026.12.20.1", fake.calls)
s = state(d, {"news_sha": "c" * 40, "news_at": ago(1), "pending": [], "week": []})
out, st, fake = run("news", s)
ok("P a release found during a recovery is old news and is not posted", fake.calls == 0 and st["rel_ver"] == "2026.12.20.1", fake.calls)

# ---------------------------------------------------------------- T. the command line and its exit codes
os.chdir(d); commit("CLI change", {"index.html": "z"})
s = state(d, {"news_sha": "d" * 40, "news_at": ago(1), "pending": [], "week": []})
env = dict(os.environ, DISCORD_HOOKS=json.dumps({"site": "http://127.0.0.1:9/none"}))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "discord.py"), "digest", s], capture_output=True, text=True, env=env, cwd=d)
ok("T cli: a recovery run exits 0 and says what it did", r.returncode == 0 and "RESULT site-updates held: nothing new to post; 1 older changes are held for review" in r.stdout, r.stdout + r.stderr)
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "discord.py"), "digest", s], capture_output=True, text=True, env=env, cwd=nog)
ok("T cli: undetermined exits 2", r.returncode == 2 and "RESULT site-updates undetermined" in r.stdout, (r.returncode, r.stdout))
commit("CLI change two", {"index.html": "zz"})
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "discord.py"), "digest", s], capture_output=True, text=True, env=env, cwd=d)
ok("T cli: a send with no clear answer exits 4 and is not called success", r.returncode == 4 and "RESULT site-updates uncertain" in r.stdout, (r.returncode, r.stdout[-300:]))
ok("T cli: output never prints the webhook address", "127.0.0.1:9" not in r.stdout + r.stderr, (r.stdout + r.stderr)[-300:])
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "discord.py"), "preview", s], capture_output=True, text=True, env={k: v for k, v in os.environ.items() if k != "DISCORD_HOOKS"}, cwd=d)
ok("T cli: preview works with no Discord settings at all", r.returncode == 0 and '"held_backlog"' in r.stdout, r.stdout[:200])

os.chdir(HERE)
print("\n".join(log)); print(f"{len(log) - len(fails)} of {len(log)} passed")
sys.exit(1 if fails else 0)
