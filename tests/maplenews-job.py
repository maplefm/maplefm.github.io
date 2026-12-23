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
    """the commands of one named step"""
    part = open(WF, encoding="utf-8").read().split("- name: " + name + "\n", 1)[1]
    part = re.split(r"\n      - ", part, maxsplit=1)[0]
    m = re.search(r"^( +)run: (\|\n)?", part, re.M)
    body = part[m.end():]
    return "\n".join(l[len(m.group(1)) + 2:] for l in body.split("\n")) if m.group(2) else body.split("\n")[0]

# every web request the job makes ends here
FAKE = '''
import io, json, os, urllib.request
class R(io.BytesIO):
    status = 200
    def __enter__(self): return self
    def __exit__(self, *a): return False
def urlopen(req, data=None, timeout=None):
    url = req if isinstance(req, str) else req.full_url
    if url.startswith("https://discord.test/"):
        open(os.environ["SENT"], "a").write((req.data or data).decode() + "\\n"); return R(b'{"id": "1"}')
    if os.environ.get("FEED") == "down": raise OSError("no answer")
    if url.endswith("/news"): return R(json.dumps([{"id": 1, "isMSCW": True, "category": "update", "name": "Old post"},
        {"id": 2, "isMSCW": True, "category": "sale", "name": "New post"}, {"id": 3, "isMSCW": False, "category": "sale", "name": "Other game"}]).encode())
    return R(b'{"body": "<p>What is new.</p>"}')
urllib.request.urlopen = urlopen
'''

def job(feed="up", spoil=None):
    """(news posts, what the job remembers, exit code of the last step, output)"""
    d = tempfile.mkdtemp()
    try:
        git = lambda *a, at=None: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *a], cwd=at, check=True, capture_output=True)
        o = os.path.join(d, "origin"); os.makedirs(os.path.join(o, "data"))
        git("init", "-q", "-b", "live", at=o)
        json.dump({"posted": [1]}, open(os.path.join(o, "data", "nexon_news.json"), "w")); git("add", ".", at=o); git("commit", "-qm", "live", at=o)
        git("checkout", "-q", "--orphan", "main", at=o); git("rm", "-rqf", ".", at=o)
        for p in ("tools", os.path.join("worker", "src")): shutil.copytree(os.path.join(ROOT, p), os.path.join(o, p), ignore=shutil.ignore_patterns("__pycache__"))
        if spoil: os.remove(os.path.join(o, spoil))
        git("add", ".", at=o); git("commit", "-qm", "main", at=o)
        work = os.path.join(d, "work"); git("clone", "-q", "--depth", "1", "-b", "live", "file://" + o, work); git("fetch", "-q", "origin", "main", at=work)   # the job's first step does this
        site = os.path.join(d, "site"); os.makedirs(site); open(os.path.join(site, "sitecustomize.py"), "w").write(FAKE)
        tmp = os.path.join(d, "tmp"); os.makedirs(tmp); sent = os.path.join(d, "sent")
        env = dict(os.environ, PYTHONPATH=site, SENT=sent, FEED=feed, DISCORD_HOOKS=json.dumps({"news": "https://discord.test/x"})); env.pop("DISCORD_WORLD", None)
        run = lambda s: subprocess.run(["bash", "-e", "-c", s.replace("/tmp/", tmp + "/")], cwd=work, env=env, capture_output=True, text=True)
        a, b = run(step("Maple News from Nexon")), run(step("The news program starts"))
        posts = [json.loads(l)["embeds"][0]["title"] for l in open(sent)] if os.path.exists(sent) else []
        return posts, json.load(open(os.path.join(work, "data", "nexon_news.json")))["posted"], a.returncode, b.returncode, a.stdout + a.stderr + b.stdout + b.stderr
    finally: shutil.rmtree(d, ignore_errors=True)

posts, known, a, b, out = job()
ok("the new game news is posted, once, and nothing else", posts == ["New post"], (posts, out))
ok("it is remembered", known == [1, 2], (known, out))
ok("both steps pass", (a, b) == (0, 0), (a, b, out))
posts, known, a, b, out = job(feed="down")
ok("Nexon not answering: nothing posted, nothing forgotten", posts == [] and known == [1], (posts, known, out))
ok("and the job doesn't fail over it", (a, b) == (0, 0), (a, b, out))
posts, known, a, b, out = job(spoil=os.path.join("tools", "hold.py"))
ok("a program that can't start lets the rest of the job go on", a == 0 and posts == [], (a, posts, out))
ok("and fails the job at the end, so somebody hears of it", b != 0, (b, out))
print("all good" if not fails else "%d failed" % fails)
sys.exit(1 if fails else 0)
