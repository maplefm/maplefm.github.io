"""Tests for tools/jobstatus.py: the public status records hold outcomes and counts, and nothing private.
python3 tests/jobstatus.py"""
import os, re, sys, json, tempfile, subprocess
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import jobstatus as J
log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:400]))
    if not cond: fails.append(name)
NOW = 1797242400
SECRET = "https://discord.com/api/webhooks/123/SECRET-TOKEN"
run = lambda job, slot, status, fin, **k: dict({"job": job, "slot": slot, "status": status, "finished": fin, "attempt": 1, "intervention": status in ("failed", "uncertain"),
      "evidence": {"message_id": "1449999999999999999", "batch": ["Private change title about Maya"], "hook": SECRET}, "verified": "Discord accepted the note and returned its message id", "intended": "post"}, **k)
STATE = {"pending": [{"t": "Secret pending change", "sha": "abc"}, {"t": "Another"}], "held": {"changes": [{"t": "Held one"}] * 40, "pages": ["/x"]}, "news_sha": "deadbeef", "kofi_week": "2026-W50",
         "runs": [run("site-updates-collect", "2026-12-13T15", "collected", "2026-12-13T15:02:00Z"), run("site-updates", "2026-12-13", "delivered", "2026-12-13T22:07:00Z"),
                  run("site-updates-collect", "2026-12-14T10", "collected", "2026-12-14T10:17:00Z"), run("site-updates", "2026-12-14", "uncertain", "2026-12-14T22:09:00Z"), "junk", {"job": "site-updates", "status": "made-up", "finished": "x"}]}
n = J.note(STATE, NOW)
ok("note: the last scheduled note and the last collect are told apart", n["note"]["status"] == "uncertain" and n["note"]["day"] == "2026-12-14" and n["collect"]["status"] == "collected", n)
ok("note: the last note that really went out is kept even when a later one did not", n["last_delivered"] == {"finished": "2026-12-13T22:07:00Z", "day": "2026-12-13"})
ok("note: waiting and held changes are counts", n["waiting"] == 2 and n["held"] == 40 and n["runs_on_record"] == 4)
ok("note: an outcome that needs a person says so", n["note"]["needs_a_person"] is True)
blob = json.dumps(n)
ok("note: no message text, message id, address, commit or title leaves the private state", not re.search(r"Secret|Maya|Held one|1449999999999999999|webhooks|SECRET|deadbeef|Private|batch|evidence|verified", blob), blob)
ok("note: the record has exactly the fields it documents", set(n) == {"checked", "runs_on_record", "collect", "note", "last_delivered", "waiting", "held"} and set(n["note"]) == {"finished", "status", "day", "attempt", "needs_a_person"})
e = J.note({}, NOW)
ok("note: an empty or damaged state gives an empty record, no error", e["note"] is None and e["collect"] is None and e["waiting"] == 0 and e["held"] == 0 and J.note({"runs": "x", "pending": 5, "held": []}, NOW)["runs_on_record"] == 0)
d = tempfile.mkdtemp(prefix="js"); os.makedirs(os.path.join(d, "weekly", "2026-12-07"))
for f in ("weekly/2026-12-07/recap.pdf", "weekly/2026-11-30.png", "weekly/status.json"): open(os.path.join(d, f), "w").write("x" * 10)
r = J.recap(os.path.join(d, "weekly"), NOW)
ok("recap: build time, file count and the newest week", r == {"built": "2026-12-14T10:00:00Z", "files": 2, "newest_week": "2026-12-07", "bytes": 20}, r)
ok("recap: an empty folder is zero files, not an error", J.recap(tempfile.mkdtemp(), NOW)["files"] == 0)
sp, op = os.path.join(d, "state.json"), os.path.join(d, "out.json"); json.dump(STATE, open(sp, "w"))
p = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "jobstatus.py"), "note", sp, op], capture_output=True, text=True)
ok("command line: writes the record and prints nothing private", p.returncode == 0 and json.load(open(op))["held"] == 40 and not re.search(r"Secret|SECRET|14499", p.stdout + p.stderr), p.stdout[:200])
wf = open(os.path.join(ROOT, ".github", "workflows", "news.yml")).read()
i = wf.index("- name: Public status record"); step = wf[i:]
ok("workflow: the status step runs whatever happened, cannot fail the job, and has the Discord and archive settings blanked", "if: always()" in step and "continue-on-error: true" in step and 'DISCORD_HOOKS: ""' in step and 'ARCHIVE_TOKEN: ""' in step)
ok("workflow: it comes after the note's own step and writes only the status file", wf.index("exit $code") < i and step.count("note-status.json") == 4 and "discord.py" not in step and "/tmp/arch" not in step)
print("\n".join(log)); print(f"{len(log) - len(fails)} of {len(log)} passed")
sys.exit(1 if fails else 0)
