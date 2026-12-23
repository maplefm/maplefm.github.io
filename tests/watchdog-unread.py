"""The health check never says a fault is over because it couldn't look (Dec 23 2026). The real lines of tools/watchdog.py with made-up
answers: what isn't answered is marked unknown, which the server reads as neither a fault nor an end (tests/watchdog-message.mjs).

    python3 tests/watchdog-unread.py            WATCHDOG=<planted copy> runs it against another watchdog.py"""
import calendar, json, os, re, sys, tempfile, time
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
src = open(os.environ.get("WATCHDOG", os.path.join(ROOT, "tools", "watchdog.py")), encoding="utf-8").read(); NOW = time.time(); fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300])); fails += not c
def cut(a, b): i = src.index(a); return src[i:src.index(b, i)]
def run(block, **ns):
    got = {}; ns = dict({"json": json, "calendar": calendar, "time": time, "NOW": NOW, "ms": 1, "check": lambda n, o, detail="", ms=None, fix=None, alert=None, unknown=False: got.update({n: (bool(o), bool(unknown), detail)})}, **ns)
    exec(compile(block, "watchdog.py", "exec"), ns); return got
RED, FINE, UNKNOWN = (False, False), (True, False), (True, True)

# every scheduled job by itself: the lines from the list of jobs to "Jobs on schedule"
jobs = "if True:\n" + cut("    late, failing_now, unread, unjudged = ", "    # 4c. ")
stamp = lambda h: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(NOW - h * 3600))
def still(*answers):
    """answers: for each job, a list of (conclusion, branch), newest first, or None when GitHub doesn't answer"""
    a = dict(zip(("a.yml", "b.yml"), answers))
    def gh(path):
        x = a[re.search(r"workflows/([^/]+)/", path).group(1)]
        return (0, {}) if x is None else (200, {"workflow_runs": [{"name": "Job", "status": "completed" if c else "in_progress", "conclusion": c, "head_branch": b, "event": "schedule", "updated_at": stamp(i + 1)} for i, (c, b) in enumerate(x)]})
    return run(jobs, gh=gh, EVERY={k: 34 for k in a})["Jobs still failing"]
S, F, C, N = ("success", "main"), ("failure", "main"), ("cancelled", "main"), (None, "main")
for n, a, want in (("a job that failed", ([F, S], [S]), RED), ("all green", ([S, F], [S]), FINE), ("its next run is under way", ([N, F, S], [S]), RED), ("its next run was cancelled", ([C, F, S], [S]), RED),
                   ("a green try on a working branch", ([("success", "try"), F], [S]), RED), ("a red try on a working branch", ([("failure", "try"), S], [S]), FINE), ("only cancelled runs on file", ([C], [S]), UNKNOWN), ("no runs on file", ([], [S]), UNKNOWN),
                   ("only green tries on working branches", ([("success", "try")] * 8, [S]), UNKNOWN), ("only cancelled runs, another job failed", ([C] * 8, [F]), RED),
                   ("GitHub doesn't answer for any job", (None, None), UNKNOWN), ("it doesn't answer for one, the rest is green", (None, [S]), UNKNOWN), ("it doesn't answer for one, another failed", (None, [F]), RED)):
    x = still(*a); ok("jobs: " + n, x[:2] == want, x)

# the private archive: what archivewatch.py found, with something GitHub didn't answer
f = cut("def private_archive(", "\ndef "); p = os.path.join(tempfile.mkdtemp(), "a.json"); lines = cut("_ok, _detail, archive_read = private_archive(_read)", "# 4c4.")
def archive(ok_, missed, read=NOW - 900, at=NOW):
    json.dump({"at": at, "ok": ok_, "detail": "made up", "missed": missed}, open(p, "w")); ns = {"json": json, "NOW": NOW}; exec(compile(f, "watchdog.py", "exec"), ns)
    return run(lines, _read=read, private_archive=lambda r: ns["private_archive"](r, p))["Private archive"]
for n, a, want in (("all read and fine", (True, []), FINE), ("refused", (False, []), RED), ("GitHub doesn't answer", (True, ["archive"]), UNKNOWN), ("nor for over 6 hours", (True, ["archive"], NOW - 7 * 3600), RED), ("the step didn't run", (True, [], NOW, NOW - 7200), RED)):
    x = archive(*a); ok("archive: " + n, x[:2] == want, x)

# the pump's health file, with its comparison of the Mega Deals
health = cut("try:\n    hj = json.loads(body)", "# 4. ")
for n, b, want in (("fine", {"at": NOW * 1000, "deals": {"flags": []}}, FINE), ("a fault", {"at": NOW * 1000, "deals": {"flags": ["made up"]}}, RED), ("not in the file", {"at": NOW * 1000}, UNKNOWN), ("no file", None, UNKNOWN)):
    x = run(health, body=json.dumps(b) if b else "").get("Mega Deals list", (None, None, "no line")); ok("Mega Deals: " + n, x[:2] == want, x)
print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
