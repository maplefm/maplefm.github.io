"""A Discord post that didn't go out stays known: tell() in tools/discord.py leaves a note with the run, tools/postwatch.py keeps
it for 30 days and puts it in the next morning summary, whatever a second start or a later run does.
A made-up Discord on this machine and a made-up GitHub; nothing leaves it.   python3 tests/postwatch.py     FAULTS=1: planted faults too"""
import http.server, json, os, re, shutil, socket, subprocess, sys, tempfile, threading, time

HERE = os.path.abspath(os.path.dirname(__file__)); ROOT = os.environ.get("ROOT") or os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "tools"))
import postwatch as W  # noqa: E402

bad = 0
def ok(name, cond, saw=""):
    global bad
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | saw " + str(saw)[:600]))
    bad += not cond

# ---- the made-up Discord: answers with the codes it is given, one after another ("lost": takes the post, never answers)
CODES, GOT = [], []
class Discord(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0)); c = CODES.pop(0) if CODES else 200; GOT.append(c)
        if c == "lost": self.connection.shutdown(socket.SHUT_RDWR); self.close_connection = True; return
        self.send_response(c); self.end_headers(); self.wfile.write(b'{"id": "1"}' if c == 200 else b'{"message": "no"}')
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Discord); threading.Thread(target=srv.serve_forever, daemon=True).start()
HOOK = "http://127.0.0.1:%d/x" % srv.server_port
s = socket.socket(); s.bind(("127.0.0.1", 0)); DEAD = "http://127.0.0.1:%d/x" % s.getsockname()[1]; s.close()

def job(codes, loud=True, code='import discord as D; D.job_note("New quests", "one")', name="note", hook=HOOK, temp=None, workflow="Item guide", times=1):
    """one start of a job: a post through tools/discord.py, then what tell() leaves. (end code, notes, the whole log)"""
    CODES[:] = codes; GOT.clear(); t = temp or tempfile.mkdtemp(); logs = ""
    env = dict(os.environ, DISCORD_HOOKS=json.dumps({k: hook for k in ("site", "market_close", "covmap", "mega_deals", "ranks", "news", "digest", "big_sales")}), POSTS_LOUD="1" if loud else "",
               RUNNER_TEMP=t, GITHUB_WORKFLOW=workflow, no_proxy="*", PYTHONPATH=os.path.join(ROOT, "tools"))
    env.pop("DISCORD_WORLD", None); env.pop("DISCORD_OUTBOX", None)
    for _ in range(times):
        r = subprocess.run([sys.executable, "-c", "import time; time.sleep = lambda s: None\n" + code + "\nD.tell(%r)" % name], env=env, capture_output=True, text=True, cwd=t, timeout=120); logs += r.stdout + r.stderr
    if not temp: shutil.rmtree(t)
    return re.findall(r"^::warning title=Discord post::(.+)$", logs, re.M), logs

n, log = job([200]); ok("a post that lands leaves no note", n == [] and GOT == [200], (n, log))
n, log = job([400]); ok("a note about new quests that Discord refuses: dropped, nothing sends it again", n == ["site note: dropped"], (n, log))
n, log = job([], hook=DEAD); ok("  also when nobody answers at all", n == ["site note: dropped"], (n, log))
n, log = job([503]); ok("a 503: unknown, sent once, not called dropped", n == ["site note: unknown"] and GOT == [503], (n, GOT, log))
n, log = job(["lost", 200]); ok("an answer that gets lost, then a second try that lands: maybe sent twice", n == ["site note: maybe sent twice"] and len(GOT) == 2, (n, GOT, log))
n, log = job(["lost"] * 4); ok("four lost answers: unknown, and maybe sent twice, each by itself", sorted(n) == ["site note: maybe sent twice", "site note: unknown"], (n, GOT))
POTD = 'import discord as D; D.post("market_close", embeds=[{"title": "x"}])'
n, log = job([400], code=POTD, name="potd"); ok("a refused price of the day: refused, under its own name", n == ["price of the day: refused"], (n, log))
n, log = job([], code=POTD, name="potd", hook=DEAD); ok("nobody at the address: not reached", n == ["price of the day: not reached"], (n, log))
PDF = 'import discord as D; e = {"title": "x"}; D.post_files("market_close", [("a.pdf", b"x")], [e]) or D.post("market_close", embeds=[e])'
n, log = job([413, 200], code=PDF, name="report"); ok("the PDF refused, the plain Market Close taken: no note", n == [], (n, log))
n, log = job([400], code=POTD, name="potd", loud=False); ok("a job that isn't loud leaves its note too", n == ["price of the day: refused"], (n, log))
r = job([400], code='import discord as D; assert D.post("ranks", embeds=[{}]) is False', name="ranks", loud=False); ok("  and its program is told the truth as before", "Assertion" not in r[1], r[1])
MEGA = 'import discord as D; D.post("mega_deals", embeds=[{"title": "x"}])'
for lo in (True, False):
    n, log = job([400], code=MEGA, name="deals", loud=lo); ok("a refused Mega Deal: not a word (loud: %s)" % lo, n == [] and "mega" not in log.lower() and "deal" not in log.lower(), (n, log))
n, log = job([400], code=MEGA, name="sales"); ok("  whichever job posts it", n == [], (n, log))
TWO = 'import discord as D; [D.post(%r, embeds=[{"title": x}]) for x in ("one", "two")]'
n, log = job([400, 200], code=TWO % "big_sales", name="sales", loud=False, workflow="Live pump"); ok("two big sales, the first refused, the second taken: the first is told, at once, as dropped (nothing sends it again)", n == ["big sale: dropped"] and GOT == [400, 200], (n, log))
n, log = job([400, 200], code=TWO % "news", name="gamenews", loud=False, workflow="Maintenance check"); ok("  two game news posts: refused, by its right word", n == ["game news: refused"], (n, log))
n, log = job([400, 200], code=TWO % "site", name="digest", loud=False, workflow="Site updates"); ok("  two site updates", n == ["site update: refused"], (n, log))
n, log = job([400], code='import discord as D; D.post("ranks", embeds=[{"title": "x"}])', name="ranks", loud=False, workflow="Live pump"); ok("a refused ranks post: dropped, told at once", n == ["ranks: dropped"], (n, log))
t = tempfile.mkdtemp(); WRAP = 'import discord as D; D.post("big_sales", embeds=[{"title": "x"}])'
n, log = job([400, 400], code=WRAP, name="wrap", loud=False, workflow="Live pump", temp=t, times=2); ok("the live pump tries the daily wrap again every pass: two refusals are no news yet", n == [], (n, log))
n, log = job([200, 400, 400], code=WRAP, name="wrap", loud=False, workflow="Live pump", temp=t, times=3); ok("  one that lands starts the count again", n == [], (n, log))
n, log = job([400, 400, 400], code=WRAP, name="wrap", loud=False, workflow="Live pump", temp=t, times=3); ok("  three in a row are, and said once", n == ["daily wrap: refused"], (n, log)); shutil.rmtree(t)
# "dropped" is true: these jobs mark a post done before they know what Discord said, and the others only when it landed
src = open(os.path.join(ROOT, "tools", "discord.py")).read()
ok("the jobs called dropped are the ones that don't ask whether the post landed", 'ONCE = ("note", "sales", "ranks")' in src and '\n        post("big_sales", embeds=[emb])\n' in src and '\n        post("ranks", embeds=embeds)\n' in src
   and all(x in src for x in ('if post("big_sales", embeds=[emb]):', 'if post("mega_deals", embeds=[emb], thread="The week', 'if post("digest" if hooks()')))

# ---- the made-up GitHub
NOW = 1798000000
iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))
class GitHub:
    def __init__(self): self.runs, self.jobs, self.notes, self.down, self.asked = {}, {}, {}, set(), []
    def start(self, wf, rid, attempt, end, notes, at, name="Market report", steps=()):
        """one start of a run that has ended; a second start replaces how the run looks, as on GitHub"""
        L = self.runs.setdefault(wf, []); L[:] = [r for r in L if r["id"] != rid]
        L.insert(0, {"id": rid, "run_attempt": attempt, "status": "completed", "conclusion": end, "name": name, "event": "schedule", "updated_at": iso(at)})
        j = rid * 10 + attempt; self.jobs.setdefault(rid, []).append({"id": j, "run_attempt": attempt, "status": "completed", "conclusion": end, "completed_at": iso(at), "steps": list(steps)})
        self.notes[j] = [{"title": "Discord post", "message": x, "annotation_level": "warning"} if not x.startswith("Not posted") else {"title": "", "message": x, "annotation_level": "failure"} for x in notes]
    def __call__(self, path):
        self.asked.append(path)
        if any(x in path for x in self.down): return 0, {}
        p = path.split("?")[0].split("/")
        if p[2] == "workflows": return (200, {"workflow_runs": self.runs[p[3]]}) if p[3] in self.runs else (404, {})
        if p[2] == "runs": return 200, {"jobs": self.jobs.get(int(p[3]), []) if "filter=all" in path else self.jobs.get(int(p[3]), [])[-1:]}
        return 200, self.notes.get(int(p[2]), [])

g = GitHub(); g.start("report.yml", 1, 1, "failure", ["Market Close: unknown", "Not posted to Discord: Market Close"], NOW - 1800); g.start("report.yml", 1, 2, "success", [], NOW - 600)
keep, new, quiet = W.run(g, {}, NOW); name, fine, detail = W.check(keep, NOW)
ok("red, started again, green before anybody looked: the entry is there and tells", new == 1 and not fine and name == "Discord feeds: Market Close may not have arrived (Market report)", (keep, name))
ok("  it names the post, the outcome, the start and the run", [(e["post"], e["what"], e["try"], e["run"]) for e in keep["list"]] == [("Market Close", "unknown", 1, 1)] and "actions/runs/1" in detail, (keep, detail))
g.start("report.yml", 2, 1, "success", [], NOW + 3 * 3600); keep, new, quiet = W.run(g, json.loads(json.dumps(keep)), NOW + 4 * 3600); name, fine, detail = W.check(keep, NOW + 4 * 3600)
ok("a good run later the same day clears nothing, and nothing is counted twice", new == 0 and len(keep["list"]) == 1 and not fine, (new, keep["list"], name))
g.asked.clear(); W.run(g, keep, NOW + 4 * 3600); ok("a run already read isn't read again", not any("/actions/runs/" in x or "check-runs" in x for x in g.asked), g.asked)
ok("still told 24 hours after it was found: one 8:30 summary has it for sure", not W.check(keep, NOW + 24 * 3600)[1])
name, fine, detail = W.check(keep, NOW + 26 * 3600); ok("then the check is fine again and the list still has it", fine and "1 unknown" in detail and len(keep["list"]) == 1, (name, detail))
ok("29 days later it's still on the list, 31 days later it isn't", len(W.run(g, keep, NOW + 29 * 86400)[0]["list"]) == 1 and W.run(g, keep, NOW + 31 * 86400)[0]["list"] == [])

g = GitHub(); g.start("report.yml", 3, 1, "failure", ["Market Close: refused"], NOW - 900); k1, n1, _ = W.run(g, {}, NOW - 800)
g.start("report.yml", 3, 2, "failure", ["Market Close: refused"], NOW - 300); k2, n2, _ = W.run(g, k1, NOW); name = W.check(k2, NOW)[0]
ok("red twice: both starts are kept, the summary says it once", (n1, n2) == (1, 1) and [e["try"] for e in k2["list"]] == [1, 2] and name.count("Market Close") == 1, (k2["list"], name))
g = GitHub(); g.start("itemguide.yml", 4, 1, "failure", ["site note: dropped"], NOW - 900, "Item guide"); g.start("covmap.yml", 5, 1, "success", ["coverage map: maybe sent twice"], NOW - 900, "Coverage map")
g.start("weekly.yml", 6, 1, "success", ["weekly card: refused"], NOW - 900, "Weekly digest"); g.start("report.yml", 7, 1, "success", ["price of the day: not reached"], NOW - 900)
keep, new, _ = W.run(g, {}, NOW); name, fine, detail = W.check(keep, NOW)
ok("every kind is counted by itself", new == 4 and all(x in detail for x in ("1 refused", "1 not reached", "1 maybe sent twice", "1 dropped")) and "unknown" not in detail.split(" days: ")[1], detail)
ok("the summary's line stays short: three, then how many more", name.count(";") == 3 and name.endswith("and 1 more"), name)
g = GitHub(); g.start("maintenance.yml", 8, 1, "failure", [], NOW - 900, "Maintenance check", [{"name": W.NEWS_STEP, "conclusion": "failure"}]); g.start("report.yml", 9, 1, "failure", ["Not posted to Discord: Market Close, price of the day"], NOW - 900)
keep, new, _ = W.run(g, {}, NOW); ok("a program that stopped before it could leave a note: kept as stopped", sorted((e["post"], e["what"]) for e in keep["list"]) == [("Market Close", "stopped"), ("game news", "stopped"), ("price of the day", "stopped")], keep["list"])
for down in ("workflows/report.yml", "actions/runs/10", "check-runs"):
    g = GitHub(); g.start("report.yml", 10, 1, "failure", ["Market Close: refused"], NOW - 900); g.down = {down}; k, n0, q = W.run(g, {}, NOW); g.down = set(); k, n1, _ = W.run(g, k, NOW + 900)
    ok("GitHub doesn't answer (%s): it says so and finds it next time" % down.split("/")[0], q == ["report.yml"] and (n0, n1) == (0, 1), (q, n0, n1))

# ---- where it goes: the health check, and the server's morning summary
wd, wf = open(os.path.join(ROOT, "tools", "watchdog.py")).read(), open(os.path.join(ROOT, ".github", "workflows", "watchdog.yml")).read()
ok("the health check runs it before it counts what fails, saves the list and publishes a new entry at once", 0 < wd.index("postwatch.run(") < wd.index("failing = sorted(") and '"posts": posts' in wd and "bool(posts_new)" in wd)
ok("its job brings the program along", "FETCH_HEAD:tools/postwatch.py > /tmp/postwatch.py" in wf)
sv = open(os.path.join(ROOT, "worker", "src", "index.js")).read(); n = "Discord feeds: Market Close refused by Discord (Market report)"
later = re.search(r"const LATER = new Set\(\[(.+?)\]\)", sv, re.S).group(1); shown = re.search(r"const other = .+?filter\(\(x\) => /(\^\(.+?\))/i\.test", sv).group(1)
ok("the server keeps that name for the morning summary, and sends no message of its own at night", '"%s"' % n.split(":")[0].lower() in later and re.match(shown, n, re.I), (later, shown))
src = open(os.path.join(ROOT, "tools", "discord.py")).read(); ok("both programs use the same words", all('"%s"' % w in src for w in W.WORDS if w != "stopped") and set(W.SAID) == set(W.WORDS))
ok("smoke.yml runs this test", "tests/postwatch.py" in open(os.path.join(ROOT, ".github", "workflows", "smoke.yml")).read())

if os.environ.get("FAULTS"):
    D, P = "tools/discord.py", "tools/postwatch.py"
    for name, f, a, b in [
            ("only the last start is read", P, "jobs?filter=all&", "jobs?"),
            ("only runs that ended red are read", P, "            key = ", '            if r.get("conclusion") == "success": continue\n            key = '),
            ("a second start counted as already read", P, '"%s:%s:%s" % (r["id"], n, r.get("status"))', '"%s" % r["id"]'),
            ("told for 2 hours only", P, "KEEP_D, TELL_H, MOST = 30, 25", "KEEP_D, TELL_H, MOST = 30, 2"),
            ("kept for a week only", P, "KEEP_D, TELL_H, MOST = 30, 25", "KEEP_D, TELL_H, MOST = 7, 25"),
            ("the list forgets when a later run is good", P, 'for e in old.get("list") or []', "for e in []"),
            ("an unanswered question counts as read", P, "if whole: after.append(key)", "after.append(key)\n            if whole: pass"),
            ("refused and unknown thrown together", D, '"unknown" if unclear else', '"refused" if unclear else'),
            ("a lost note called refused", D, 'if job in ONCE: what = "dropped"', "if False: pass"),
            ("a second sending isn't noticed", D, "if len(LOST) + bool(ok) > 1", "if False"),
            ("a lost answer isn't noted", D, "        ok = f(kind, *a, **k)\n", "        ok = f(kind, *a, **k); LOST.clear()\n"),
            ("a Mega Deal is named", D, '(kind == "mega_deals" and job != "members")', "False"),
            ("quiet jobs leave no note", D, "        if WORLD: return ok\n        same", "        if WORLD or not LOUD: return ok\n        same"),
            ("the pump tells every refusal", D, '3 if os.environ.get("GITHUB_WORKFLOW") == "Live pump" else 1', "1"),
            ("a landed post doesn't clear the refused try", D, 'or x[1] not in ("refused", "not reached")]', "or True]"),
            ("a landed post clears another one's refusal", D, "or x[2] != same ", ""),
            ("a refused big sale waits for three in a row", D, '("note", "sales", "ranks")', '("note",)'),
            ("the health check doesn't save the list", "tools/watchdog.py", '"posts": posts, ', ""),
            ("the summary's name changed", "worker/src/index.js", '"jobs on schedule", "discord feeds"])', '"jobs on schedule"])')]:
        d = tempfile.mkdtemp()
        for x in ("tools", ".github"): shutil.copytree(os.path.join(ROOT, x), os.path.join(d, x))
        os.makedirs(d + "/worker/src"); [shutil.copy(os.path.join(ROOT, "worker/src", x), d + "/worker/src/") for x in ("index.js", "hold.js")]; os.symlink(os.path.join(ROOT, "data"), d + "/data")
        p = os.path.join(d, f); text = open(p).read()
        if text.count(a) != 1: ok("planted: " + name + " (the line to change was found)", False, text.count(a)); continue
        open(p, "w").write(text.replace(a, b)); r = subprocess.run([sys.executable, os.path.abspath(__file__)], env=dict(os.environ, ROOT=d, FAULTS=""), capture_output=True, text=True, timeout=300)
        fails = [x for x in r.stdout.splitlines() if x.startswith("FAIL")]; ok("planted: " + name + " is caught", bool(fails) and "Traceback" not in r.stderr, (r.stdout[-200:], r.stderr[-300:])); shutil.rmtree(d)
print("all passed" if not bad else "%d failed" % bad); sys.exit(1 if bad else 0)
