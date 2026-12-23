"""A Discord post that didn't go out turns its job red, after the rest of the job has run (Dec 22 2026).
With POSTS_LOUD=1 (report.yml, covmap.yml, itemguide.yml, world.yml) tools/discord.py ends with 4 when Discord refused a
post or nobody answered; a post with no clear answer counts as sent (never posted again by a second start) and ends with 4
too. Those workflows write down which post and fail in a last step that always runs. Every other caller ends as before.
Made-up webhook on this machine.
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

def note(code, hooks=HOOKS, image="", loud="1"):
    ANSWER["code"] = code; SEEN.clear()
    env = dict(os.environ, DISCORD_HOOKS=hooks, NOTE_IMAGE=image, POSTS_LOUD=loud); env.pop("DISCORD_WORLD", None)
    return subprocess.run([sys.executable, "-I", os.path.join(ROOT, "tools", "discord.py"), "note", "Made-up note", "text"], env=env, capture_output=True, text=True, timeout=120)

r = note(200); ok("Discord takes the post: the job ends well", r.returncode == 0 and len(SEEN) == 1, (r.returncode, r.stdout[-200:], r.stderr[-300:]))
r = note(400); ok("Discord refuses it: ends with 4 and says which post", r.returncode == 4 and "::error::Discord did not take site" in r.stdout, (r.returncode, r.stdout[-200:], r.stderr[-300:]))
r = note(503); ok("no clear answer (503): sent once, said as maybe arrived, ends with 4", r.returncode == 4 and len(SEEN) == 1 and "no clear answer for site: recorded as sent" in r.stdout and "did not take" not in r.stdout, (r.returncode, len(SEEN), r.stdout[-200:]))
r = note(400, loud=""); ok("not loud (every other workflow, weekly.yml, the pump): a refused post still ends well, as before", r.returncode == 0, (r.returncode, r.stdout[-200:]))
r = note(200, json.dumps({"site": "http://127.0.0.1:9/hook"})); ok("nobody answers: ends with 4", r.returncode == 4, (r.returncode, r.stdout[-200:]))
png = tempfile.mktemp(suffix=".png"); open(png, "wb").write(b"\x89PNG made up")
r = note(400, image=png); ok("a post with a picture refused: ends with 4 as well", r.returncode == 4, (r.returncode, r.stdout[-200:]))
r = note(200, image=png); ok("and taken: ends well", r.returncode == 0, (r.returncode, r.stderr[-300:]))
env = dict(os.environ); env.pop("DISCORD_HOOKS", None)
r = subprocess.run([sys.executable, "-I", os.path.join(ROOT, "tools", "discord.py"), "note", "x", "y"], env=env, capture_output=True, text=True)
ok("no webhooks at all (a fork, a test run): still ends well, as before", r.returncode == 0 and "skipping" in r.stdout, r.returncode)
sys.path.insert(0, os.path.join(ROOT, "tools")); os.environ["DISCORD_HOOKS"] = HOOKS; os.environ.pop("DISCORD_WORLD", None); os.environ["POSTS_LOUD"] = "1"
import discord as D
ANSWER["code"] = 400; D.FAILED.clear(); D.post_file("covmap", b"png", "c.png", [{}]); D.post_files("market_close", [("a.pdf", b"%PDF")], [{}])
ok("the coverage map's and Market Close's own senders count too", D.FAILED == ["covmap", "market_close"], D.FAILED)
# the Market Close's PDF refused (413), the plain post taken: no alarm for a post that arrived
D.FAILED.clear(); ANSWER["code"] = 413; D.post_files("market_close", [("a.pdf", b"%PDF")], [{}]); ANSWER["code"] = 200; D.post("market_close", embeds=[{}])
ok("the PDF refused, the plain post taken: nothing left to warn about", D.FAILED == [], D.FAILED)
# a post with no clear answer is reported as sent, so the job saves it and a second start doesn't post it again
D.FAILED.clear(); D.UNCLEAR.clear(); ANSWER["code"] = 503; got = D.post("site", embeds=[{}])
ok("no clear answer: the caller is told sent, and it is listed as unclear", got is True and D.UNCLEAR == ["site"] and D.FAILED == [], (got, D.UNCLEAR, D.FAILED))
# the coverage map's picture taken with no clear answer (503): sent, so it is recorded and never sent again
D.FAILED.clear(); D.UNCLEAR.clear(); ANSWER["code"] = 503; got = D.post_file("covmap", b"png", "c.png", [{}])
ok("a picture with no clear answer (post_file): told sent, listed as unclear", got is True and D.UNCLEAR == ["covmap"] and D.FAILED == [], (got, D.UNCLEAR, D.FAILED))
# nobody at the address: it can't have arrived, so it is a failure, not a maybe
D.UNCLEAR.clear(); hooks = D.HOOKS if hasattr(D, "HOOKS") else None
os.environ["DISCORD_HOOKS"] = json.dumps({"site": "http://127.0.0.1:9/hook"})
try:
    import importlib; D2 = importlib.reload(D); D2.FAILED.clear(); D2.UNCLEAR.clear(); got = D2.post("site", embeds=[{}])
    ok("nobody at the address: failed, not unclear", got is False and D2.FAILED == ["site"] and D2.UNCLEAR == [], (got, D2.FAILED, D2.UNCLEAR))
finally:
    os.environ["DISCORD_HOOKS"] = HOOKS; D = importlib.reload(D)
# Discord can't be reached at all: the Market Close's PDF post (post_files) and the picture (post_file) are failures, so the
# plain post is tried and the day isn't recorded
os.environ["DISCORD_HOOKS"] = json.dumps({"market_close": "http://127.0.0.1:9/hook", "covmap": "http://127.0.0.1:9/hook"}); D = importlib.reload(D)
got = D.post_files("market_close", [("a.pdf", b"%PDF")], [{}], once=True); got2 = D.post_file("covmap", b"png", "c.png", [{}])
ok("Discord unreachable: the PDF post and the picture count as not sent", got is False and got2 is False and D.FAILED == ["market_close", "covmap"] and D.UNCLEAR == [], (got, got2, D.FAILED, D.UNCLEAR))
os.environ["DISCORD_HOOKS"] = HOOKS; D = importlib.reload(D)
# a post handed to the Zenith outbox is the server's to send: never counted
os.environ["DISCORD_WORLD"] = "Zenith"; D = importlib.reload(D); D.FAILED.clear(); ANSWER["code"] = 400
try: D.post("site", embeds=[{}])
except Exception: pass
ok("a Zenith post (the server's outbox) isn't counted", D.FAILED == [] and D.UNCLEAR == [], (D.FAILED, D.UNCLEAR))
os.environ.pop("DISCORD_WORLD", None); D = importlib.reload(D)
# the end line never names the members' deals, nor counts them
ANSWER["code"] = 400
src = open(os.path.join(ROOT, "tools", "discord.py")).read().split("if __name__ ==")[-1]
ns = {"FAILED": ["mega_deals"], "UNCLEAR": ["mega_deals", "site"], "sys": type("S", (), {"exit": staticmethod(lambda c: None)})}
out = []; ns["print"] = lambda *a: out.append(" ".join(map(str, a)))
tail = src[src.rindex("\n", 0, src.index("said = ")) + 1:]; tail = "\n".join(l[8:] for l in tail.splitlines()[:4])
exec(tail, ns)
ok("the end line never names the members' deals", out and not any("mega" in l for l in out) and any("site" in l for l in out), out)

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
        ok(wf + ": every post went out: the last step passes", r.returncode == 0, r.returncode)
        open(os.path.join(tmp, "posts-failed"), "w").write("first\n"); subprocess.run(["bash", "-c", "set -e\n" + l.strip()], env=e, capture_output=True, text=True, cwd=tmp)
        got = open(os.path.join(tmp, "posts-failed")).read().split()
        ok(wf + ": " + name + " refused after another: both written down (appended)", got[:1] == ["first"] and len(got) >= 2, got); shutil.rmtree(tmp)
    ok(wf + ": every Discord post in it is loud", all("POSTS_LOUD=1" in l for l in lines), [l for l in lines if "POSTS_LOUD=1" not in l])
# the smoke job runs this test
ok("smoke.yml runs this test", "tests/posts-failed.py" in open(os.path.join(ROOT, ".github", "workflows", "smoke.yml")).read())
# the pump and weekly.yml stay quiet: no loud post there (the pump's log is public, and the deals are members' first)
for wf in ("pump.yml", "weekly.yml"):
    t = open(os.path.join(ROOT, ".github", "workflows", wf)).read()
    ok(wf + ": nothing loud", "POSTS_LOUD" not in t)

if os.environ.get("FAULTS"):
    FAULTS = [("discord.py never ends with 4", "tools/discord.py", "if FAILED or UNCLEAR: sys.exit(4)", "pass"),
              ("post_file isn't counted", "tools/discord.py", "post, post_file, post_files = _counted(post), _counted(post_file), _counted(post_files)", "post, post_files = _counted(post), _counted(post_files)"),
              ("an unclear post counted as failed (posted again at the second start)", "tools/discord.py", 'if LAST.get("status") == "uncertain" and not LAST.get("unsent"): UNCLEAR.append(kind); return True', "pass"),
              ("nobody at the address counted as unclear", "tools/discord.py", ' and not LAST.get("unsent")', ""),
              ("loud everywhere", "tools/discord.py", 'LOUD = os.environ.get("POSTS_LOUD") == "1"', "LOUD = True"),
              ("a landed post doesn't clear the failed try", "tools/discord.py", "if ok: FAILED[:] = [x for x in FAILED if x != kind]; return ok", "if ok: return ok"),
              ("the end line names the deals", "tools/discord.py", 'if k != "mega_deals"', "if k"),
              ("post_file keeps no record of a 503", "tools/discord.py", '            # a 5xx is Discord failing part way: the picture may still have landed\n            LAST = {"status": "uncertain" if e.code >= 500 else "failed", "code": e.code}\n', ''),
              ("post_files never says unsent", "tools/discord.py", '            # nobody answered the door: it can\'t have arrived\n            if isinstance(getattr(e, "reason", None), (ConnectionRefusedError, socket.gaierror)): LAST["unsent"] = True\n            print("discord", kind, type(e).__name__)', '            print("discord", kind, type(e).__name__)'),
              ("Zenith posts counted", "tools/discord.py", "if WORLD or not LOUD: return ok", "if not LOUD: return ok"),
              ("> instead of >>", ".github/workflows/report.yml", '/tmp/market-close.pdf || echo "Market Close" >> "$RUNNER_TEMP/posts-failed"', '/tmp/market-close.pdf || echo "Market Close" > "$RUNNER_TEMP/posts-failed"'),
              ("report.yml hides the Market Close again", ".github/workflows/report.yml", '/tmp/market-close.pdf || echo "Market Close" >> "$RUNNER_TEMP/posts-failed"', "/tmp/market-close.pdf || true"),
              ("covmap's last step only on success", ".github/workflows/covmap.yml", "        if: always()\n", ""),
              ("world.yml's last step looks at another file", ".github/workflows/world.yml", 'if [ -s "$RUNNER_TEMP/posts-failed" ]', 'if [ -s "$RUNNER_TEMP/post-failed" ]')]
    for name, f, a, b in FAULTS:
        d = tempfile.mkdtemp(); shutil.copytree(os.path.join(ROOT, "tools"), d + "/tools"); shutil.copytree(os.path.join(ROOT, ".github"), d + "/.github")
        for x in ("data", "worker"): os.path.isdir(os.path.join(ROOT, x)) and os.symlink(os.path.join(ROOT, x), d + "/" + x)
        p = os.path.join(d, f); s = open(p).read()
        if s.count(a) != 1: ok("planted: " + name + " (the line to change was found)", False, s.count(a)); continue
        open(p, "w").write(s.replace(a, b))
        r = subprocess.run([sys.executable, os.path.abspath(__file__)], env=dict(os.environ, ROOT=d, FAULTS=""), capture_output=True, text=True, timeout=600)
        fails = [l for l in r.stdout.splitlines() if l.startswith("FAIL")]
        ok("planted: " + name + " is caught" + ("" if fails else " (exit %d)" % r.returncode), bool(fails) and "Traceback" not in r.stderr, (r.returncode, r.stderr[-300:]))
        shutil.rmtree(d)
print("all passed" if not bad else "%d failed" % bad); sys.exit(1 if bad else 0)
