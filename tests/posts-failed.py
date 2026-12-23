"""A Discord post that didn't go out turns its job red, after the rest of the job has run (Dec 22 2026).
tools/discord.py ends with 4 when Discord refused or didn't answer a post; report.yml, covmap.yml, itemguide.yml and
world.yml write down which post and fail in a last step that always runs. Made-up webhook on this machine.
    python3 tests/posts-failed.py            FAULTS=1 also plants faults"""
import http.server, json, os, re, shutil, subprocess, sys, tempfile, threading, yaml
ROOT = os.environ.get("ROOT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
bad = 0
def ok(n, c, x=""):
    global bad; print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300])); bad += not c

ANSWER = {"code": 200}; SEEN = []
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0)); SEEN.append(self.path)
        c = ANSWER["code"]; self.send_response(c); self.send_header("Content-Type", "application/json"); self.end_headers()
        self.wfile.write(json.dumps({"id": "1", "channel_id": "2", "timestamp": "t"} if c == 200 else {"message": "no"}).encode())
    def log_message(self, *a): pass
srv = http.server.HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/hook" % srv.server_address[1]
HOOKS = json.dumps({"site": URL, "covmap": URL, "market_close": URL})

def note(code, hooks=HOOKS, image=""):
    ANSWER["code"] = code; SEEN.clear()
    env = dict(os.environ, DISCORD_HOOKS=hooks, NOTE_IMAGE=image); env.pop("DISCORD_WORLD", None)
    return subprocess.run([sys.executable, "-I", os.path.join(ROOT, "tools", "discord.py"), "note", "Made-up note", "text"], env=env, capture_output=True, text=True, timeout=120)

r = note(200); ok("Discord takes the post: the job ends well", r.returncode == 0 and len(SEEN) == 1, (r.returncode, r.stdout[-200:], r.stderr[-300:]))
r = note(400); ok("Discord refuses it: ends with 4 and says which post", r.returncode == 4 and "::error::Discord did not take 1 post (site)" in r.stdout, (r.returncode, r.stdout[-200:], r.stderr[-300:]))
r = note(503); ok("Discord fails part way: ends with 4, sent once", r.returncode == 4 and len(SEEN) == 1, (r.returncode, len(SEEN)))
r = note(200, json.dumps({"site": "http://127.0.0.1:9/hook"})); ok("nobody answers: ends with 4", r.returncode == 4, (r.returncode, r.stdout[-200:]))
png = tempfile.mktemp(suffix=".png"); open(png, "wb").write(b"\x89PNG made up")
r = note(400, image=png); ok("a post with a picture refused: ends with 4 as well", r.returncode == 4, (r.returncode, r.stdout[-200:]))
r = note(200, image=png); ok("and taken: ends well", r.returncode == 0, (r.returncode, r.stderr[-300:]))
env = dict(os.environ); env.pop("DISCORD_HOOKS", None)
r = subprocess.run([sys.executable, "-I", os.path.join(ROOT, "tools", "discord.py"), "note", "x", "y"], env=env, capture_output=True, text=True)
ok("no webhooks at all (a fork, a test run): still ends well, as before", r.returncode == 0 and "skipping" in r.stdout, r.returncode)
sys.path.insert(0, os.path.join(ROOT, "tools")); os.environ["DISCORD_HOOKS"] = HOOKS; os.environ.pop("DISCORD_WORLD", None)
import discord as D
ANSWER["code"] = 400; D.FAILED.clear(); D.post_file("covmap", b"png", "c.png", [{}]); D.post_files("market_close", [("a.pdf", b"%PDF")], [{}])
ok("the coverage map's and Market Close's own senders count too", D.FAILED == ["covmap", "market_close"], D.FAILED)

# the workflows: each Discord post writes itself down when it fails and the line goes on; a last step always runs and fails
JOBS = {"report.yml": ["Market Close", "coverage text", "price of the day"], "covmap.yml": ["coverage map"], "itemguide.yml": ["new quests note"], "world.yml": ["new maps note"]}
for wf, names in JOBS.items():
    d = yaml.safe_load(open(os.path.join(ROOT, ".github", "workflows", wf))); steps = list(d["jobs"].values())[0]["steps"]
    lines = [l for s in steps for l in str(s.get("run") or "").splitlines() if "discord.py" in l and not l.strip().startswith("#")]
    ok(wf + ": no Discord post hides its failure", lines and all("|| true" not in l and 'posts-failed"' in l for l in lines), [l for l in lines if 'posts-failed"' not in l or "|| true" in l])
    last = steps[-1]
    ok(wf + ": the last step always runs", last.get("if") == "always()" and "posts-failed" in str(last.get("run")), last)
    for l, name in zip(lines, names):
        tmp = tempfile.mkdtemp(); stub = os.path.join(tmp, "python3"); open(stub, "w").write("#!/bin/sh\nexit 4\n"); os.chmod(stub, 0o755)
        e = dict(os.environ, PATH=tmp + ":" + os.environ["PATH"], RUNNER_TEMP=tmp, GITHUB_WORKSPACE=tmp, new="x", ch="x")
        script = "set -e\n" + l.strip() + "\necho went-on\n"
        r = subprocess.run(["bash", "-c", script], env=e, capture_output=True, text=True, cwd=tmp)
        got = open(os.path.join(tmp, "posts-failed")).read() if os.path.exists(os.path.join(tmp, "posts-failed")) else ""
        ok(wf + ": " + name + " refused: written down, and the rest of the step still runs (bash -e, as Actions runs it)", r.returncode == 0 and "went-on" in r.stdout and got.strip() == name, (r.returncode, r.stdout, got))
        r = subprocess.run(["bash", "-e", "-c", str(last["run"])], env=e, capture_output=True, text=True)
        ok(wf + ": " + name + " refused: the job turns red and names it", r.returncode == 1 and "::error::Not posted to Discord: " + name in r.stdout, (r.returncode, r.stdout))
        os.path.exists(os.path.join(tmp, "posts-failed")) and os.remove(os.path.join(tmp, "posts-failed")); r = subprocess.run(["bash", "-e", "-c", str(last["run"])], env=e, capture_output=True, text=True)
        ok(wf + ": every post went out: the last step passes", r.returncode == 0, r.returncode); shutil.rmtree(tmp)

if os.environ.get("FAULTS"):
    FAULTS = [("discord.py never ends with 4", "tools/discord.py", "            sys.exit(4)", "            pass"),
              ("post_file isn't counted", "tools/discord.py", "post, post_file, post_files = _counted(post), _counted(post_file), _counted(post_files)", "post, post_files = _counted(post), _counted(post_files)"),
              ("a refused post counted only when nobody answered", "tools/discord.py", "if ok is False and not WORLD", "if ok is False and not WORLD and D_LAST_UNSENT()"),
              ("report.yml hides the Market Close again", ".github/workflows/report.yml", '/tmp/market-close.pdf || echo "Market Close" >> "$RUNNER_TEMP/posts-failed"', "/tmp/market-close.pdf || true"),
              ("covmap's last step only on success", ".github/workflows/covmap.yml", "        if: always()\n", ""),
              ("world.yml's last step looks at another file", ".github/workflows/world.yml", 'if [ -s "$RUNNER_TEMP/posts-failed" ]', 'if [ -s "$RUNNER_TEMP/post-failed" ]')]
    for name, f, a, b in FAULTS:
        d = tempfile.mkdtemp(); shutil.copytree(os.path.join(ROOT, "tools"), d + "/tools"); shutil.copytree(os.path.join(ROOT, ".github"), d + "/.github")
        for x in ("data", "worker"): os.path.isdir(os.path.join(ROOT, x)) and os.symlink(os.path.join(ROOT, x), d + "/" + x)
        p = os.path.join(d, f); s = open(p).read()
        if s.count(a) != 1: ok("planted: " + name + " (the line to change was found)", False, s.count(a)); continue
        if "D_LAST_UNSENT" in b: s = s.replace("FAILED = []", "FAILED = []\nD_LAST_UNSENT = lambda: bool(LAST.get('unsent'))")
        open(p, "w").write(s.replace(a, b))
        r = subprocess.run([sys.executable, os.path.abspath(__file__)], env=dict(os.environ, ROOT=d, FAULTS=""), capture_output=True, text=True, timeout=600)
        fails = [l for l in r.stdout.splitlines() if l.startswith("FAIL")]
        ok("planted: " + name + " is caught" + ("" if fails else " (exit %d)" % r.returncode), bool(fails) and "Traceback" not in r.stderr, (r.returncode, r.stderr[-300:]))
        shutil.rmtree(d)
print("all passed" if not bad else "%d failed" % bad); sys.exit(1 if bad else 0)
