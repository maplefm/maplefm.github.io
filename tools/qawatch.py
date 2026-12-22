"""QA outcome watch (Cycle 8, section 9): does the monitoring itself still run, and does a green job hide a finding?

REPORT ONLY. The watchdog calls run() and stores the result under "qa" in data/watchdog.json. Nothing here is in the
watchdog's "failing" list, so nothing here sends a DM, re-runs or repairs anything. A finding is kept with the time it
was first and last seen, and the job log prints it only when it is new, worse or back (one line per incident, not one
every 15 minutes).

Why it exists (measured Dec 20 2026):
1. A report-only step (continue-on-error) that fails leaves its job, its step and its run all "success" in the API.
   Only the job's check-run annotations show "Process completed with exit code 1". The Scan vault run of Dec 20
   15:19 UTC was green while its ledger-vs-vault comparison had failed; nothing anywhere surfaced it.
2. Smoke's daily and weekly scheduled runs (Cycle 7 QA schedule) are in no lateness check, so if GitHub stopped
   starting them nobody would know.

Checks (method and sample size in every detail):
- "Report-only findings": in the latest successful run of each workflow that carries report-only steps or jobs, a job
  that failed (job-level continue-on-error) or a green job with a failure-level annotation (step-level
  continue-on-error). Sample = jobs read.
- "QA runs on schedule": the newest scheduled run of each QA schedule started within its window, and the job that
  schedule exists for was not skipped. A run still going counts as on time.
- "Main's tests never stopped": no Smoke run on main, on the clock or by hand was cancelled in the last 2 days. Since
  Dec 22 2026 the test jobs wait in line for 3 places (queue: max in smoke.yml). If GitHub ever dropped a waiting job
  instead, main would lose its check without a word.
- A lookup GitHub doesn't answer is "unknown" (ok=None), never "ok" and never "failing".

Run alone (needs GITHUB_TOKEN with actions:read and checks:read):  python3 tools/qawatch.py
Tests (no network): python3 tests/qawatch.py
"""
import calendar, json, os, re, sys, time

# workflows whose report-only steps can fail inside a green run; job names to read (None = every job)
REPORT_ONLY = {
    "scanvault.yml": None,          # ledger vs vault comparison (Finding L lives here)
    "smoke.yml": None,              # signed-in rig, rendered prices, formatters, defect register, crash watch, live market
    "itempages.yml": None,          # built-site price checker
    "maintenance.yml": None,
    "news.yml": None,
}
# QA schedules: (workflow, cron as written in the file, hours allowed between scheduled starts, job that must not skip)
SCHEDULES = [
    ("smoke.yml", "13 8 * * *", 34, "smoke"),          # daily: every Smoke job on main
    ("smoke.yml", "43 8 * * 0", 8 * 24 + 10, "qa-faults"),  # weekly planted faults
]
IGNORE = re.compile(r"Node\.js \d+ (is|actions are) deprecated|set-output|save-state", re.I)


def ts(s):
    return calendar.timegm(time.strptime(s, "%Y-%m-%dT%H:%M:%SZ"))


def hidden_findings(gh):
    """[(workflow, run id, [job name, ...])] for the latest successful run of each REPORT_ONLY workflow whose jobs carry
    failure annotations; plus the number of jobs read and the workflows GitHub didn't answer for."""
    found, jobs_read, unknown = [], 0, []
    for wf, only in REPORT_ONLY.items():
        s, d = gh(f"/actions/workflows/{wf}/runs?branch=main&per_page=10&exclude_pull_requests=true&status=success")
        if s == 404:
            continue
        if s != 200:
            unknown.append(wf)
            continue
        # main only: a green run of a test branch (a rehearsal) must never hide a failed run of the real job
        runs = [r for r in (d.get("workflow_runs") or []) if r.get("event") != "pull_request" and r.get("head_branch") == "main"]
        if not runs:
            continue
        run = runs[0]
        s, j = gh(f"/actions/runs/{run['id']}/jobs?per_page=50")
        if s != 200:
            unknown.append(wf)
            continue
        bad = []
        for job in j.get("jobs") or []:
            if only and job.get("name") not in only:
                continue
            if job.get("conclusion") in ("failure", "timed_out"):
                # a job marked continue-on-error at job level (e.g. Smoke's live-market, the scan vault's
                # "Ledger vs backup" and "Resale predictions") fails, or runs past its time limit, while the run
                # stays green
                bad.append(job.get("name"))
                continue
            if job.get("conclusion") != "success":
                continue
            s, ann = gh(f"/check-runs/{job['id']}/annotations?per_page=50")
            if s != 200:
                unknown.append(wf)
                break
            jobs_read += 1
            if any(a.get("annotation_level") == "failure" and not IGNORE.search(a.get("message") or "") for a in ann or []):
                bad.append(job.get("name"))
        if bad:
            found.append((wf, run["id"], run.get("name") or wf, sorted(set(bad))))
    return found, jobs_read, sorted(set(unknown))


def schedules(gh, now):
    """[(label, problem)] for QA schedules that did not start in time or skipped their job; plus unknown labels.
    A scheduled Smoke run belongs to the weekly schedule when its qa-faults job is not skipped, else to the daily one."""
    late, unknown = [], []
    cache = {}
    for wf, cron, hrs, job in SCHEDULES:
        label = "%s '%s' (%s)" % (wf, cron, job)
        if wf not in cache:
            s, d = gh("/actions/workflows/%s/runs?per_page=20&event=schedule" % wf)
            cache[wf] = (s, [r for r in (d.get("workflow_runs") or []) if r.get("event") == "schedule"] if s == 200 else [])
        s, runs = cache[wf]
        if s != 200:
            unknown.append(label)
            continue
        pick, read = None, 0
        for r in runs:                     # newest first
            s, j = gh("/actions/runs/%s/jobs?per_page=50" % r["id"])
            if s != 200:
                unknown.append(label)
                pick = "?"
                break
            read += 1
            js = {x.get("name"): x for x in j.get("jobs") or []}
            q = js.get("qa-faults")
            weekly = bool(q) and q.get("conclusion") != "skipped"
            if weekly == (job == "qa-faults") and job in js:
                pick = (r, js[job])
                break
        if pick == "?":
            continue
        if pick is None:
            late.append((label, "none among the last %d scheduled runs" % read))
            continue
        r, target = pick
        age = (now - ts(r["created_at"])) / 3600
        if age > hrs:
            late.append((label, "last scheduled start %.0f h ago (allowed %d h)" % (age, hrs)))
        elif r.get("status") == "completed" and target.get("conclusion") == "skipped":
            late.append((label, "its '%s' job was skipped" % job))
    return late, sorted(set(unknown))


STOPPED_H = 48


def stopped(gh, now):
    """[(run id, event)] of Smoke runs outside pull requests that ended cancelled lately; None: GitHub didn't answer"""
    s, d = gh("/actions/workflows/smoke.yml/runs?per_page=50&branch=main&status=cancelled")
    if s != 200: return None
    return [(r["id"], r["event"]) for r in d.get("workflow_runs") or [] if r.get("event") != "pull_request" and r.get("head_branch") == "main"
            and r.get("conclusion") == "cancelled" and now - ts(r["created_at"]) < STOPPED_H * 3600]


def merge(old, items, now):
    """Carry first_seen across runs. Returns (records, new_or_back) where new_or_back are keys to print."""
    prev = {x.get("key"): x for x in (old or []) if isinstance(x, dict) and x.get("key")}
    out, loud = [], []
    for it in items:
        p = prev.get(it["key"])
        rec = dict(it, first_seen=(p or {}).get("first_seen", int(now)), last_seen=int(now))
        if not p or p.get("ok") != it["ok"] or (it["ok"] is False and p.get("detail") != it["detail"] and it.get("worse")):
            loud.append(it["key"])
        out.append(rec)
    return out, loud


STREAM_WORLDS = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/stream-worlds-public.json"
STREAM_WORLDS_STALE_H = 3      # the pump rewrites it every 5th pass (a few minutes apart); its step ends in "|| true"
HASH = re.compile(r"^[0-9a-f]{6,20}$")


def stream_worlds(get, now):
    """(ok, detail) for the public stream-worlds file (finding M, PR 1001/1009). The pump's step that writes it can fail
    silently (|| true), and the board then leaves every stream row out: safe, but stream shops vanish unnoticed. The
    file is public, so it must hold hashes only. ok None: the file host didn't answer."""
    st, body = get(STREAM_WORLDS + "?t=%d" % int(now))[:2]
    if st == 0 or st >= 500: return None, "the file host didn't answer (%s)" % st
    if st == 404: return False, "missing from the live branch: the board leaves every stream row out"
    if st != 200: return None, "file host answered %s" % st
    try:
        d = json.loads(body)
    except ValueError:
        return False, "not readable JSON"
    if not isinstance(d, dict) or d.get("v") != 2: return False, "version %r, not 2: the board treats it as no decision" % (d.get("v") if isinstance(d, dict) else None)
    bad, n = [], 0
    for k in ("wh", "zh", "pw", "px"):
        v = d.get(k)
        if not isinstance(v, list): bad.append("%s is not a list" % k); continue
        n += len(v)
        m = sum(1 for x in v if not (isinstance(x, str) and HASH.match(x)))
        if m: bad.append("%d %s entries are not hashes" % (m, k))
    if bad: return False, "; ".join(bad) + " (a public file: hashes only)"
    try:
        at = calendar.timegm(time.strptime(str(d.get("at"))[:19], "%Y-%m-%dT%H:%M:%S"))
    except ValueError:
        return False, "no readable time stamp"
    age = (now - at) / 3600
    if age > STREAM_WORLDS_STALE_H:
        return False, "last written %.1f h ago (limit %d h): the pump's stream-worlds step may be failing" % (age, STREAM_WORLDS_STALE_H)
    return True, "written %.1f h ago; %d Windia and %d Zenith channels, %d entries, all hashes" % (age, len(d["wh"]), len(d["zh"]), n)


def run(gh, now=None, old=None, get=None):
    now = now or time.time()
    items = []
    try:
        found, n, unk = hidden_findings(gh)
        detail = ("; ".join("%s run %s: %s" % (name, rid, ", ".join(jobs)) for wf, rid, name, jobs in found)
                  or "none") + " (method: failed jobs or failure annotations in the latest green run; %d jobs read%s)" % (
                      n, ", GitHub didn't answer for " + ", ".join(unk) if unk else "")
        items.append({"key": "report-only-findings", "name": "Report-only findings", "ok": (None if unk and not found else not found),
                      "detail": detail, "count": len(found)})
    except Exception as e:      # this watch must never stop the watchdog
        items.append({"key": "report-only-findings", "name": "Report-only findings", "ok": None, "detail": "could not run: %s" % type(e).__name__})
    try:
        late, unk = schedules(gh, now)
        detail = ("; ".join("%s: %s" % x for x in late) or "all started in time") + " (method: newest scheduled run per schedule%s)" % (
            ", GitHub didn't answer for " + ", ".join(unk) if unk else "")
        items.append({"key": "qa-schedules", "name": "QA runs on schedule", "ok": (None if unk and not late else not late), "detail": detail, "count": len(late)})
    except Exception as e:
        items.append({"key": "qa-schedules", "name": "QA runs on schedule", "ok": None, "detail": "could not run: %s" % type(e).__name__})
    try:
        cut = stopped(gh, now)
        items.append({"key": "main-tests-stopped", "name": "Main's tests never stopped", "ok": None if cut is None else not cut, "count": len(cut or []),
                      "detail": ("GitHub didn't answer" if cut is None else "; ".join("run %s (%s) was cancelled" % x for x in cut) or "none cancelled") + " (method: cancelled Smoke runs on main, last %d h)" % STOPPED_H})
    except Exception as e:
        items.append({"key": "main-tests-stopped", "name": "Main's tests never stopped", "ok": None, "detail": "could not run: %s" % type(e).__name__})
    if get is not None:
        try:
            ok, detail = stream_worlds(get, now)
            items.append({"key": "stream-worlds", "name": "Stream worlds file", "ok": ok,
                          "detail": detail + " (method: the public file on the live branch: version, hashes only, age)"})
        except Exception as e:
            items.append({"key": "stream-worlds", "name": "Stream worlds file", "ok": None, "detail": "could not run: %s" % type(e).__name__})
    return merge(old, items, now)


if __name__ == "__main__":
    import urllib.request, urllib.error
    REPO = os.environ.get("GITHUB_REPOSITORY", "maplefm/maplefm.github.io")
    TOKEN = os.environ.get("GITHUB_TOKEN", "")

    def gh(path):
        req = urllib.request.Request("https://api.github.com/repos/" + REPO + path, headers={
            "Authorization": "Bearer " + TOKEN, "Accept": "application/vnd.github+json", "User-Agent": "clubfm-qawatch"})
        try:
            r = urllib.request.urlopen(req, timeout=25)
            return r.status, json.loads(r.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            return e.code, {}
        except Exception:
            return 0, {}
    def get(url):
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "clubfm-qawatch"}), timeout=25)
            return r.status, r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            return e.code, ""
        except Exception:
            return 0, ""
    recs, loud = run(gh, get=get)
    for r in recs:
        print(("  ok  " if r["ok"] else "  ??  " if r["ok"] is None else "  QA  ") + r["name"] + ": " + r["detail"])
