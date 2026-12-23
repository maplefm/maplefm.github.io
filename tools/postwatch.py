"""Discord posts that didn't go out, kept for 30 days (Dec 23 2026). The watchdog runs this every 15 minutes.

Why: a job whose post fails ends red and is started again by itself. When the second start ends green, or the next day's run
does, GitHub shows green and nothing says that a post is missing. So this reads every start of a job, also in runs that
ended green, and keeps what it finds in data/watchdog.json under "posts".

What it reads: the notes tools/discord.py leaves with a run ("Discord post", see tell() there), one per post and outcome:
  refused, not reached, unknown, maybe sent twice, dropped. A job that says a post failed but left no note stopped before
  it could: that is kept as "stopped".
Who hears: for 25 hours after it was found an entry is part of the "Discord feeds" check, so it is in the next morning
summary once at least, whatever later runs did. It sends nothing itself and posts nothing again.
Tests, no network: python3 tests/postwatch.py
"""
import calendar, re, time

JOBS = ["report.yml", "covmap.yml", "itemguide.yml", "world.yml", "weekly.yml", "news.yml", "maintenance.yml", "pump.yml"]
WORDS = ("refused", "not reached", "unknown", "maybe sent twice", "dropped", "stopped")
SAID = {"refused": "refused by Discord", "not reached": "not sent, Discord couldn't be reached", "unknown": "may not have arrived",
        "maybe sent twice": "maybe sent twice", "dropped": "not sent, and nothing sends it again", "stopped": "not sent, its program stopped"}
KEEP_D, TELL_H, MOST = 30, 25, 200
NEWS_STEP = "The news went out"      # maintenance.yml: its last step, red when a game news post didn't land


def ts(s):
    return calendar.timegm(time.strptime(s, "%Y-%m-%dT%H:%M:%SZ"))


def of_job(gh, job):
    """[(post, what)] one start of a job left behind, or None when GitHub didn't answer"""
    s, notes = gh("/check-runs/%s/annotations?per_page=50" % job["id"])
    if s != 200 or not isinstance(notes, list): return None
    out, failed = [], []
    for n in notes:
        text = str(n.get("message") or "")
        if n.get("title") == "Discord post":
            post, _, what = text.rpartition(": ")
            if post and what in WORDS: out.append((post[:40], what))
        m = re.match(r"Not posted to Discord: (.+)", text)
        if m: failed += [x.strip()[:40] for x in m.group(1).split(",")]
    if any(x.get("name") == NEWS_STEP and x.get("conclusion") == "failure" for x in job.get("steps") or []): failed.append("game news")
    if failed and not out: out = [(x, "stopped") for x in failed]
    return sorted(set(out))


def run(gh, old, now):
    """(what to keep, how many new entries, jobs GitHub didn't answer for)"""
    old = old if isinstance(old, dict) else {}
    seen, kept, new, quiet = dict(old.get("seen") or {}), [e for e in old.get("list") or [] if now - e.get("found", 0) < KEEP_D * 86400], 0, []
    have = {(e["run"], e["try"], e["post"], e["what"]) for e in kept}
    for wf in JOBS:
        s, d = gh("/actions/workflows/%s/runs?branch=main&per_page=12&exclude_pull_requests=true" % wf)
        if s == 404: continue
        if s != 200: quiet.append(wf); continue
        before, after = set(seen.get(wf) or []), []
        for r in d.get("workflow_runs") or []:
            n = r.get("run_attempt") or 1
            if r.get("status") != "completed" and n == 1: continue      # its first start is still going
            key = "%s:%s:%s" % (r["id"], n, r.get("status"))
            if key in before: after.append(key); continue
            if now - ts(r["updated_at"]) > 3 * 86400: continue          # older than this list
            # every start of it, the first one too: a second start hides the first everywhere else
            s, j = gh("/actions/runs/%s/jobs?filter=all&per_page=50" % r["id"])
            if s != 200: quiet.append(wf); continue
            whole = True
            for job in j.get("jobs") or []:
                if job.get("status") != "completed" or job.get("conclusion") == "skipped": continue
                got = of_job(gh, job)
                if got is None: whole = False; continue
                for post, what in got:
                    e = {"found": int(now), "at": job.get("completed_at") or r["updated_at"], "job": r.get("name") or wf, "run": r["id"], "try": job.get("run_attempt") or n, "post": post, "what": what}
                    k = (e["run"], e["try"], post, what)
                    if k not in have: have.add(k); kept.append(e); new += 1
            if whole: after.append(key)
            else: quiet.append(wf)
        seen[wf] = after
    return {"seen": seen, "list": kept[-MOST:]}, new, sorted(set(quiet))


def check(keep, now):
    """(name, ok, detail) for the watchdog. The name says which post, because the morning summary shows names only."""
    late = [e for e in keep["list"] if now - e["found"] < TELL_H * 3600]
    count = ", ".join("%d %s" % (n, w) for w, n in ((w, sum(e["what"] == w for e in keep["list"])) for w in WORDS) if n)
    kept = "last %d days: %s" % (KEEP_D, count or "none")
    if not late: return "Discord feeds: posts", True, "none failed in the last day; " + kept
    said = []
    for e in reversed(late):       # the newest first; two starts of one job that ended the same way are one line
        x = "%s %s (%s)" % (e["post"], SAID[e["what"]], e["job"])
        if x not in said: said.append(x)
    return ("Discord feeds: " + "; ".join(said[:3]) + ("; and %d more" % (len(said) - 3) if len(said) > 3 else ""), False,
            "; ".join("%s: %s, start %s of github.com/maplefm/maplefm.github.io/actions/runs/%s" % (e["post"], e["what"], e["try"], e["run"]) for e in reversed(late[-4:])) + "; " + kept)
