"""Start scheduled jobs on time from the always-running pump.

GitHub runs these crons 6 to 8 hours late, and the Worker's job starter (GH_JOBS in worker/src/index.js) has no
GH_DISPATCH token, so it never starts anything. The pump calls this every 10 minutes: a job whose Eastern start time
has passed today, inside its window, with no run of that workflow created since that time, gets started once.
Runs started by GitHub's own cron count too, so nothing runs twice for the same slot.

The frequent jobs in EVERY (GitHub drops most of their cron runs: 12 hours between maintenance checks on Dec 1, 2, 3
and 7, 2026) are started whenever their last run, however it was started, is older than the hours given.

Dec 14 2026: the daily and weekly jobs that GitHub was starting 6 to 11 hours late are listed here too. Each has one
logical slot: its Eastern start time on its day. Whatever starts the job first, this script, GitHub's own cron or a
person, fills the slot, and nothing else starts it again for that slot. A slot that was missed while the pump was
down is started late, inside its window, and never after the window closes.

  python3 tools/jobstart.py OWNER/REPO [--dry]
"""
import datetime, json, subprocess, sys
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
# wf, Eastern start (hour, minute), hours the window stays open, weekday (Mon=0) or None for every day,
# inputs for the start, and which kinds of earlier run fill the slot (None = any run of that workflow)
JOBS = [
    ("report.yml", (0, 0), 10, None, {}, None),    # market close, right after midnight; report.py closes the day before until noon
    ("seo.yml", (7, 0), 6, 0, {}, None),           # Monday search check
    # daily builds and checks, at the Eastern times their crons were written for
    ("sitecheck.yml", (2, 41), 12, None, {}, None),
    ("itemdb.yml", (4, 17), 12, None, {}, None),
    ("scanvault.yml", (4, 23), 12, None, {}, None),    # yesterday's scans to R2; safe to start late, it saves any day not yet saved
    ("itemguide.yml", (4, 41), 12, None, {}, None),
    ("itempages.yml", (5, 29), 12, None, {}, None),    # also runs on merges; any run that day fills the slot
    ("world.yml", (5, 41), 12, None, {}, None),
    ("speedwatch.yml", (9, 23), 10, None, {}, None),
    # the daily site note: only a scheduled or hand-started run fills the slot, since every merge also runs this
    # workflow just to collect changes. The note itself posts at most once per Eastern day.
    ("news.yml", (17, 5), 6, None, {"mode": "digest"}, ("schedule", "workflow_dispatch")),
    # weekly
    ("weekly.yml", (17, 23), 6, 6, {}, None),          # Sunday card
    ("weeklyrecap.yml", (20, 3), 3, 6, {}, None),      # Sunday evening recap files
    ("partners.yml", (8, 17), 10, 0, {}, None),        # Monday partner link check
    ("factcheck.yml", (8, 17), 10, 1, {}, None),       # Tuesday fact check
]

# wf, hours since its last run
EVERY = [
    ("maintenance.yml", 2),        # Nexon maintenance notices and Maple News
    ("icons.yml", 6),              # icon shards
]


def list_runs(repo, wf):
    out = subprocess.run(["gh", "run", "list", "-R", repo, "--workflow", wf, "--json", "createdAt,event", "--limit", "30"],
                         capture_output=True, text=True, timeout=60)
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip()[:200])
    return json.loads(out.stdout or "[]")


def runs_since(repo, wf, since, events=None, lister=list_runs):
    """True when the slot that opened at `since` is already filled. If the run list cannot be read this raises, and
    the caller starts nothing: not knowing is never treated as 'not run yet'."""
    for r in lister(repo, wf):
        t = datetime.datetime.fromisoformat(r["createdAt"].replace("Z", "+00:00"))
        if t >= since and (events is None or r.get("event") in events):
            return True
    return False


def due(now):
    for wf, (hour, minute), span, dow, inputs, events in JOBS:
        # a window may run past midnight (the Sunday recap), so yesterday's slot is looked at too
        for back in (0, 1):
            day = now - datetime.timedelta(days=back)
            start = day.replace(hour=hour, minute=minute, second=0, microsecond=0)
            if dow is not None and start.weekday() != dow:
                continue
            if start <= now < start + datetime.timedelta(hours=span):
                yield wf, start, inputs, events
                break
    for wf, hrs in EVERY:
        yield wf, now.astimezone(datetime.timezone.utc) - datetime.timedelta(hours=hrs), {}, None


def main(argv=None, now=None, lister=list_runs, starter=None):
    argv = argv or sys.argv
    repo, dry = argv[1], "--dry" in argv
    now = now or datetime.datetime.now(ET)
    started = []
    for wf, start, inputs, events in due(now):
        try:
            if runs_since(repo, wf, start.astimezone(datetime.timezone.utc), events, lister):
                continue
            print("jobstart: starting", wf, "for slot", start.isoformat(), "(dry run)" if dry else "")
            started.append((wf, start.isoformat(), dict(inputs)))
            if not dry:
                cmd = ["gh", "workflow", "run", wf, "--ref", "main", "-R", repo]
                for k, v in inputs.items(): cmd += ["-f", f"{k}={v}"]
                (starter or (lambda c: subprocess.run(c, timeout=60, check=False)))(cmd)
        except Exception as e:
            print("jobstart:", wf, "not started, could not read its runs:", str(e)[:120])
    return started


if __name__ == "__main__":
    main()
