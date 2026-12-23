"""The Maple News step of the maintenance job, run the way the job runs it: the step's own commands from the workflow
file, in a fresh copy of the live branch, with a made-up news feed and a made-up Discord. Nothing leaves this machine.
  python3 tests/maplenews-job.py
"""
import json, os, re, shutil, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WF = os.path.join(ROOT, ".github", "workflows", "maintenance.yml")
fails = 0
def ok(name, cond, extra=""):
    global fails
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else "  " + str(extra)[-600:]))
    fails += 0 if cond else 1

def step(name):
    """the commands of one named step, or None when the job has no such step"""
    parts = open(WF, encoding="utf-8").read().split("- name: " + name + "\n", 1)
    if len(parts) < 2: return None
    part = parts[1]
    part = re.split(r"\n      - ", part, maxsplit=1)[0]
    m = re.search(r"^( +)run: (\|\n)?", part, re.M)
    body = part[m.end():]
    return "\n".join(l[len(m.group(1)) + 2:] for l in body.split("\n")) if m.group(2) else body.split("\n")[0].strip().strip('"')

# every web request the job makes ends here
FAKE = '''
import io, json, os, urllib.error, urllib.request
class R(io.BytesIO):
    status = 200
    def __enter__(self): return self
    def __exit__(self, *a): return False
def urlopen(req, data=None, timeout=None):
    url = req if isinstance(req, str) else req.full_url
    if url.startswith("https://discord.test/"):
        said = (req.data or data).decode()
        if os.environ.get("LOST") and os.environ["LOST"] in said and os.environ["LOSS"] == "nobody": raise urllib.error.URLError(ConnectionRefusedError())
        if os.environ.get("LOST") and os.environ["LOST"] in said:      # it arrives, but Discord's answer doesn't say so
            open(os.environ["SENT"], "a").write(said + "\\n")
            if os.environ["LOSS"] == "503": raise urllib.error.HTTPError(url, 503, "late", {}, io.BytesIO(b"{}"))
            raise TimeoutError("no answer")
        if os.environ.get("REFUSE") and os.environ["REFUSE"] in said: raise urllib.error.HTTPError(url, 400, "no", {}, io.BytesIO(b"{}"))
        open(os.environ["SENT"], "a").write(said + "\\n"); return R(b'{"id": "1"}')
    if os.environ.get("FEED") == "down": raise OSError("no answer")
    if os.environ.get("FEED") in ("503", "429"): raise urllib.error.HTTPError(url, int(os.environ["FEED"]), "busy", {}, io.BytesIO(b""))
    if os.environ.get("FEED") == "page": return R(b"<html>We'll be back soon</html>")
    if os.environ.get("FEED") == "gone": raise urllib.error.HTTPError(url, 404, "gone", {}, io.BytesIO(b""))
    if url.endswith("/news"): return R(json.dumps(([{"id": 5, "isMSCW": True, "category": "sale", "name": "Second post", "publishedAt": "9"}] if os.environ.get("FEED") in ("two", "broken") else []) +
        [{"id": 1, "isMSCW": True, "category": "update", "name": "Old post"},
        {"id": 2, "isMSCW": True, "category": "sale", "name": "New post"}, {"id": 3, "isMSCW": False, "category": "sale", "name": "Other game"}]).encode())
    if url.endswith("/5") and os.environ.get("FEED") == "broken": return R(b'{"body": 5}')      # nothing like a page: the program stops on it
    return R(b'{"body": "<p>What is new.</p>"}')
urllib.request.urlopen = urlopen
'''

def job(feed="up", spoil=None, refuse="", known=(1,), lost="", loss="503", starts=1):
    """(news posts, what the job remembers, exit code of the last step, output)"""
    d = tempfile.mkdtemp()
    try:
        git = lambda *a, at=None: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *a], cwd=at, check=True, capture_output=True)
        o = os.path.join(d, "origin"); os.makedirs(os.path.join(o, "data"))
        git("init", "-q", "-b", "live", at=o)
        json.dump({"posted": list(known)}, open(os.path.join(o, "data", "nexon_news.json"), "w")); git("add", ".", at=o); git("commit", "-qm", "live", at=o)
        git("checkout", "-q", "--orphan", "main", at=o); git("rm", "-rqf", ".", at=o)
        for p in ("tools", os.path.join("worker", "src")): shutil.copytree(os.path.join(ROOT, p), os.path.join(o, p), ignore=shutil.ignore_patterns("__pycache__"))
        if spoil: os.remove(os.path.join(o, spoil))
        git("add", ".", at=o); git("commit", "-qm", "main", at=o)
        work = os.path.join(d, "work"); git("clone", "-q", "--depth", "1", "-b", "live", "file://" + o, work); git("fetch", "-q", "origin", "main", at=work)   # the job's first step does this
        site = os.path.join(d, "site"); os.makedirs(site); open(os.path.join(site, "sitecustomize.py"), "w").write(FAKE)
        tmp = os.path.join(d, "tmp"); os.makedirs(tmp); sent = os.path.join(d, "sent")
        env = dict(os.environ, PYTHONPATH=site, SENT=sent, FEED=feed, REFUSE=refuse, LOST=lost, LOSS=loss, DISCORD_HOOKS=json.dumps({"news": "https://discord.test/x"})); env.pop("DISCORD_WORLD", None)
        run = lambda s: subprocess.run(["bash", "-e", "-c", s.replace("/tmp/", tmp + "/")], cwd=work, env=env, capture_output=True, text=True)
        news, last = step("Maple News from Nexon"), step("The news went out")
        if news is None or last is None: return [], [], None, None, "a step is missing from maintenance.yml"
        for _ in range(starts):          # a job that ends red is started again by the health check, in the same folder here
            if os.path.exists(os.path.join(tmp, "news-failed")): os.remove(os.path.join(tmp, "news-failed"))
            shutil.rmtree(os.path.join(tmp, "main"), ignore_errors=True)
            a, b = run(news), run(last)
        posts = [json.loads(l)["embeds"][0]["title"] for l in open(sent)] if os.path.exists(sent) else []
        kept = json.load(open(os.path.join(work, "data", "nexon_news.json")))["posted"]
        if posts and not os.path.exists(os.path.join(tmp, "changed")): kept = "never saved: the job wasn't told that something changed"
        return posts, kept, a.returncode, b.returncode, a.stdout + a.stderr + b.stdout + b.stderr
    finally: shutil.rmtree(d, ignore_errors=True)

posts, known, a, b, out = job()
ok("the new game news is posted, once, and nothing else", posts == ["New post"], (posts, out))
ok("it is remembered", known == [1, 2], (known, out))
ok("both steps pass", (a, b) == (0, 0), (a, b, out))
posts, known, a, b, out = job(feed="down")
ok("Nexon not answering: nothing posted, nothing forgotten", posts == [] and known == [1], (posts, known, out))
ok("and the job doesn't fail over it", (a, b) == (0, 0), (a, b, out))
for f, what in (("503", "down"), ("429", "busy"), ("page", "showing a maintenance page")):
    posts, known, a, b, out = job(feed=f)
    ok("Nexon %s: nothing posted, nothing forgotten, and the job stays green" % what, posts == [] and known == [1] and (a, b) == (0, 0) and "did not answer" in out, (posts, known, a, b, out))
posts, known, a, b, out = job(feed="gone")
ok("Nexon's news list gone for good: the job says so", a == 0 and b not in (0, None), (a, b, out))
posts, known, a, b, out = job(spoil=os.path.join("tools", "hold.py"))
ok("a program that can't start lets the rest of the job go on", a == 0 and posts == [], (a, posts, out))
ok("and fails the job at the end, so somebody hears of it", b not in (0, None), (b, out))
posts, known, a, b, out = job(feed="two", refuse="Second post")
ok("a post Discord refuses: the other one goes out and is remembered", posts == ["New post"] and known == [1, 2], (posts, known, out))
ok("and the job fails at the end", a == 0 and b not in (0, None), (a, b, out))
posts, known, a, b, out = job(feed="broken")
ok("the program stops half way: what went out is remembered, so it isn't posted again", posts == ["New post"] and known == [1, 2] and "Traceback" in out, (posts, known, out))
ok("the rest of the job goes on, and the job fails at the end", a == 0 and b not in (0, None), (a, b, out))
for loss in ("503", "timeout"):
    posts, known, a, b, out = job(lost="New post", loss=loss)
    ok("no clear answer from Discord (%s): sent once, remembered, and the job fails so somebody looks" % loss, posts == ["New post"] and known == [1, 2] and a == 0 and b not in (0, None), (posts, known, a, b, out))
    posts, known, a, b, out = job(lost="New post", loss=loss, starts=2)
    ok("and started again it isn't sent a second time (%s)" % loss, posts == ["New post"] and (a, b) == (0, 0), (posts, a, b, out))
posts, known, a, b, out = job(lost="New post", loss="nobody")
ok("nobody at the address: it can't have arrived, so it is kept for the next run", posts == [] and known == [1] and b not in (0, None), (posts, known, b, out))
posts, known, a, b, out = job(feed="two", refuse="Second post", starts=2)
ok("a refused post: started again, the one that went out isn't sent twice", posts == ["New post"] and b not in (0, None), (posts, b, out))
posts, known, a, b, out = job(known=())
ok("a first run posts what is there and remembers it", sorted(posts) == ["New post", "Old post"] and known == [1, 2], (posts, known, out))
print("all good" if not fails else "%d failed" % fails)
sys.exit(1 if fails else 0)
