"""Start scheduled jobs on time from the always-running pump.

GitHub runs these crons 6 to 8 hours late, and the Worker's job starter (GH_JOBS in worker/src/index.js) has no
GH_DISPATCH token, so it never starts anything. The pump calls this every 10 minutes: a job whose Eastern start time
has passed today, inside its window, with no run of that workflow created since that time, gets started once.
Runs started by GitHub's own cron count too, so nothing runs twice for the same slot.

The frequent jobs in EVERY (GitHub drops most of their cron runs: 12 hours between maintenance checks on Dec 1, 2, 3
and 7, 2026) are started whenever their last run, however it was started, is older than the hours given.

Pilot, Dec 15 2026: the item list (SLOTTED) is started on time for its daily 4:17 AM Eastern slot, with the slot's
name passed in. The job writes the slot into its status file when the work is done (tools/slot.py), so a second start
for the same slot, from here or from GitHub's own late schedule, stops without doing the work twice. Only this one job
is run this way. Nothing here can start it when its status file cannot be read.

  python3 tools/jobstart.py OWNER/REPO [--dry]
"""
import datetime, json, os, subprocess, sys, time, urllib.request
from zoneinfo import ZoneInfo
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import slot as SLOT

ET = ZoneInfo("America/New_York")
# wf, Eastern start hour, hours the window stays open, weekday (Mon=0) or None for every day
JOBS = [
    ("report.yml", 0, 10, None),   # market close, right after midnight; report.py closes the day before until noon
    ("seo.yml", 7, 6, 0),          # Monday search check
]

# job name in tools/slot.py, workflow, status file on the data branch
SLOTTED = [("itemdb", "itemdb.yml", "data/itemdb-status.json")]

# wf, hours since its last run
EVERY = [
    ("maintenance.yml", 2),        # Nexon maintenance notices and Maple News
    ("icons.yml", 6),              # icon shards
    ("world.yml", 30),             # maps and training data, daily (it posts only when something changed)
    ("speedwatch.yml", 30),        # page speed, daily
]

# Dec 25 2026: a weekly check that could not reach a source is tried again while that part stays unchecked, at most
# once every RETRY_HOURS and for at most RETRY_DAYS after the part was first missed (then the weekly run takes over).
# The job itself decides "source down" against "facts wrong"; this only gives it another chance once the source is back.
# wf, status file on the data branch
RETRY = [("factcheck.yml", "data/factcheck.json")]
RETRY_HOURS, RETRY_DAYS = 6, 7


def runs_since(repo, wf, since):
    out = subprocess.run(["gh", "run", "list", "-R", repo, "--workflow", wf, "--json", "createdAt", "--limit", "10"],
                         capture_output=True, text=True, timeout=60)
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip()[:200])
    for r in json.loads(out.stdout or "[]"):
        t = datetime.datetime.fromisoformat(r["createdAt"].replace("Z", "+00:00"))
        if t >= since:
            return True
    return False


def due(now):
    for wf, hour, span, dow in JOBS:
        if dow is not None and now.weekday() != dow:
            continue
        start = now.replace(hour=hour, minute=0, second=0, microsecond=0)
        if start <= now < start + datetime.timedelta(hours=span):
            yield wf, start
    for wf, hrs in EVERY:
        yield wf, now.astimezone(datetime.timezone.utc) - datetime.timedelta(hours=hrs)


def slot_status(repo, path):
    """(status, readable). A file that is not there yet is readable and empty; anything else unreadable is not."""
    try:
        raw = urllib.request.urlopen(urllib.request.Request(f"https://raw.githubusercontent.com/{repo}/live/{path}?t={int(time.time())}", headers={"User-Agent": "maplefm.gg job starter"}), timeout=20).read()
        d = json.loads(raw.decode("utf-8")); return (d if isinstance(d, dict) else {}), isinstance(d, dict)
    except urllib.error.HTTPError as e:
        return {}, e.code == 404
    except Exception:
        return {}, False


def slot_runs(repo, wf):
    out = subprocess.run(["gh", "run", "list", "-R", repo, "--workflow", wf, "--json", "createdAt,status,conclusion,event", "--limit", "20"], capture_output=True, text=True, timeout=60)
    if out.returncode != 0: raise RuntimeError(out.stderr.strip()[:200])
    return json.loads(out.stdout or "[]")


def start_slotted(repo, dry):
    for job, wf, path in SLOTTED:
        try:
            status, readable = slot_status(repo, path)
            act, what = SLOT.plan(job, time.time(), status, slot_runs(repo, wf) if readable else [], readable)
            if act != "start":
                if what != "done": print("jobstart:", wf, "not started:", what)
                continue
            print("jobstart: starting", wf, "for slot", what)
            if not dry: subprocess.run(["gh", "workflow", "run", wf, "--ref", "main", "-R", repo, "-f", "slot=" + what], timeout=60, check=False)
        except Exception as e:
            print("jobstart:", wf, e)


def retry_plan(status, readable, runs, now):
    """("start" | "wait", why). now: unix seconds. runs: newest first, as slot_runs returns them."""
    if not readable: return "wait", "status file unreadable"
    if not status or status.get("verified") is not False: return "wait", "nothing unchecked"
    parts = status.get("parts") if isinstance(status.get("parts"), dict) else {}
    since = [p.get("since") for p in parts.values() if isinstance(p, dict) and p.get("checked") is False and isinstance(p.get("since"), (int, float))]
    if not since: return "wait", "nothing unchecked"
    if now - min(since) > RETRY_DAYS * 86400: return "wait", "unchecked for more than %d days: left to the weekly run" % RETRY_DAYS
    for r in runs:
        if r.get("status") in ("queued", "in_progress", "waiting", "pending", "requested"): return "wait", "a run is already going"
    if runs:
        t = datetime.datetime.fromisoformat(runs[0]["createdAt"].replace("Z", "+00:00")).timestamp()
        if now - t < RETRY_HOURS * 3600: return "wait", "tried less than %d hours ago" % RETRY_HOURS
    return "start", "a part is unchecked since %s" % datetime.datetime.fromtimestamp(min(since), ET).strftime("%b %d %H:%M ET")


def start_retries(repo, dry):
    for wf, path in RETRY:
        try:
            status, readable = slot_status(repo, path)
            act, why = retry_plan(status, readable, slot_runs(repo, wf) if readable else [], time.time())
            if act != "start": continue
            print("jobstart: starting", wf, "again:", why)
            if not dry: subprocess.run(["gh", "workflow", "run", wf, "--ref", "main", "-R", repo], timeout=60, check=False)
        except Exception as e:
            print("jobstart:", wf, e)


def main():
    repo, dry = sys.argv[1], "--dry" in sys.argv
    now = datetime.datetime.now(ET)
    start_slotted(repo, dry)
    start_retries(repo, dry)
    for wf, start in due(now):
        try:
            if runs_since(repo, wf, start.astimezone(datetime.timezone.utc)):
                continue
            print("jobstart: starting", wf, "for", start.isoformat())
            if not dry:
                subprocess.run(["gh", "workflow", "run", wf, "--ref", "main", "-R", repo], timeout=60, check=False)
        except Exception as e:
            print("jobstart:", wf, e)


if __name__ == "__main__":
    main()
