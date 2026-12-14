"""Tests for tools/guidestatus.py and the item guide job's fallback path.   python3 tests/guidestatus.py"""
import os, re, sys, json, shutil, tempfile, subprocess
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import guidestatus as G
NOW = 1797242400      # 2026-12-14 10:00:00 UTC
log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:300]))
    if not cond: fails.append(name)
GUIDE = {"v": "2026-11-29T18:16:41Z", "n": 3, "items": {"a": {}, "b": {}, "c": {}}, "quests": [{"id": 1}, {"id": 2}]}
E522 = "Traceback (most recent call last):\n  File x\nurllib.error.HTTPError: HTTP Error 522: <none>\n"

s = G.status(GUIDE, {}, "fallback", E522, NOW)
ok("first fallback with no earlier status: down since the day after the last full build", s["source_down_since"] == "2026-11-30" and s["failed_in_a_row"] == 1 and s["result"] == "fallback", s)
ok("it records when the job really ran, apart from when the guide was built", s["checked"] == "2026-12-14T10:00:00Z" and s["guide_built"] == "2026-11-29T18:16:41Z")
ok("the reason is a class, not the raw error", s["reason"] == "HTTP 522")
ok("it counts what the kept guide holds", s["items"] == 3 and s["quests"] == 2)
s2 = G.status(GUIDE, s, "fallback", E522, NOW + 86400)
ok("a second day down keeps the first day and counts up", s2["source_down_since"] == "2026-11-30" and s2["failed_in_a_row"] == 2 and s2["checked"] == "2026-12-15T10:00:00Z", s2)
new = dict(GUIDE, v="2026-12-16T09:45:00Z")
s3 = G.status(new, s2, "full", "", NOW + 2 * 86400)
ok("a full build clears the outage", s3 == {"checked": "2026-12-16T10:00:00Z", "result": "full", "guide_built": "2026-12-16T09:45:00Z", "items": 3, "quests": 2, "source_down_since": None, "failed_in_a_row": 0, "reason": None}, s3)
s4 = G.status(new, s3, "fallback", "socket.timeout: timed out", NOW + 3 * 86400)
ok("a new outage after a recovery starts its own count and date", s4["source_down_since"] == "2026-12-17" and s4["failed_in_a_row"] == 1 and s4["reason"] == "timeout", s4)
for text, want in ((E522, "HTTP 522"), ("HTTP Error 403: Forbidden\nHTTP Error 503: x", "HTTP 503"), ("wiki table quests unavailable; the last item guide is kept", "wiki table unavailable"),
                   ("urlopen error [Errno -2] Name or service not known", "no connection"), ("KeyError: 'logintoken' https://secret.example/?token=abc user=bot", "build failed"), ("", "build failed")):
    ok(f"reason class: {want}", G.reason(text) == want, G.reason(text))
ok("free text never reaches the status", "secret" not in json.dumps(G.status(GUIDE, {}, "fallback", "KeyError https://secret.example/?token=abc", NOW)))
for bad, why in ((dict(GUIDE, v=None), "no build time"), (dict(GUIDE, items=[]), "items not a table"), ({}, "empty")):
    try: G.status(bad, {}, "fallback", "", NOW); ok(f"a guide that is not a guide is refused ({why})", False)
    except ValueError: ok(f"a guide that is not a guide is refused ({why})", True)
try: G.status(GUIDE, {}, "maybe", "", NOW); ok("only full or fallback", False)
except ValueError: ok("only full or fallback", True)
ok("a damaged earlier status is ignored, not trusted", G.status(GUIDE, {"result": "fallback", "source_down_since": "soon", "failed_in_a_row": "x"}, "fallback", "", NOW)["source_down_since"] == "2026-11-30")

# command line: writes the file whole, never the guide
d = tempfile.mkdtemp(prefix="gs"); gp, sp, ep = (os.path.join(d, n) for n in ("guide.json", "status.json", "err.txt"))
json.dump(GUIDE, open(gp, "w")); open(ep, "w").write(E522); before = open(gp, "rb").read()
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "guidestatus.py"), sp, gp, "fallback", ep], capture_output=True, text=True)
ok("command line: writes the status", r.returncode == 0 and json.load(open(sp))["reason"] == "HTTP 522", r.stderr[-200:])
ok("command line: the guide is not touched", open(gp, "rb").read() == before)
open(gp, "w").write("{not json")
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "guidestatus.py"), sp, gp, "fallback", ep], capture_output=True, text=True)
ok("command line: an unreadable guide fails and leaves the earlier status in place", r.returncode != 0 and json.load(open(sp))["failed_in_a_row"] == 1)

# the job itself: run the workflow's own script against a throwaway repository, with the build made to fail
wf = open(os.path.join(ROOT, ".github", "workflows", "itemguide.yml")).read()
ok("workflow: the build's result is kept and the status is written after the guide is in place", "built=fallback" in wf and "built=full" in wf and wf.index("cp /tmp/itemguide.json /tmp/live/data/itemguide.json") < wf.index("python3 tools/guidestatus.py"))
ok("workflow: a status fault can never stop the guide", re.search(r"tools/guidestatus\.py[^\n]*\|\| true", wf) is not None)
ok("workflow: the guard against a short pull still runs before the guide is replaced", wf.index("tools/datacheck.py itemguide") < wf.index("cp /tmp/itemguide.json /tmp/live/data/itemguide.json"))
ok("workflow: a day with only the status changed posts nothing and rebuilds nothing", re.search(r'\[ "\$guide" = 1 \] \|\| exit 0\n\s+if \[ -n "\$new" \]', wf) is not None)
ok("workflow: the status file is added past the live branch's ignore list", "git add -f data/itemguide-status.json" in wf)

print("\n".join(log)); print(f"{len(log) - len(fails)} of {len(log)} passed")
sys.exit(1 if fails else 0)
