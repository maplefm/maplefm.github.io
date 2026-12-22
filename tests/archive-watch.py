"""tools/archivewatch.py and the watchdog's "Private archive" check, with made-up GitHub answers and a made-up token. No network."""
import contextlib, io, json, os, re, sys, tempfile, time, urllib.error, urllib.request
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); sys.path.insert(0, os.path.join(ROOT, "tools"))
import archivewatch as A
fails = 0
def ok(n, c, x=""):
    global fails; fails += not c; print(("ok   " if c else "FAIL ") + n, "| " + str(x) if x != "" else "")
NOW = 1797920000.0
iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))
def gh(st=200, push=True, ends=None, save=300, copy=3600, commits=200):
    def ask(path):
        if not path: return st, ({"permissions": {"push": push}} if st == 200 else None), ends
        if commits != 200: return commits, None, None
        age = save if "summary" in path else copy
        return 200, ([] if age is None else [{"commit": {"committer": {"date": iso(NOW - age)}}}]), ends
    return ask
v = lambda **k: A.verdict(gh(**k), NOW)
day = lambda d: time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime(NOW + d * 86400 + 60))
ok("healthy, no end date", v()[0] and "no end date" in v()[1], v()[1])
ok("healthy, ends in 200 days", v(ends=day(200))[0] and "ends in 200 days" in v(ends=day(200))[1])
ok("ends in 31 days: still fine", v(ends=day(31))[0])
ok("ends in 29 days: red, with the days", not v(ends=day(29))[0] and "29 days" in v(ends=day(29))[1], v(ends=day(29))[1])
ok("an offset in the end date is read", v(ends="2029-01-02 03:04:05 -0500")[0])
ok("an unreadable end date is red, never fine", not v(ends="soon")[0])
ok("refused token: red", not v(st=401)[0], v(st=401)[1])
ok("archive not visible: red", not v(st=404)[0] and not v(st=403)[0])
ok("may read but not save: red", not v(push=False)[0])
ok("no save for 2 h 5 min: red", not v(save=7500)[0], v(save=7500)[1])
ok("no save for 1 h 50 min: fine", v(save=6600)[0])
ok("second copy 6 hours old: red", not v(copy=21600)[0], v(copy=21600)[1])
ok("nothing ever saved: red", not v(save=None)[0])
ok("GitHub not answering is not called a token fault", v(st=0)[0] and "did not answer" in v(st=0)[1])
ok("two faults are both named", v(push=False, save=9000)[1].count(";") == 1)

# the whole program: the token goes to GitHub only, and never into the log or the file, whatever GitHub answers
TOK = "made-up-token-0123456789"; sent = []
class Resp(io.BytesIO):
    status = 200; headers = {"github-authentication-token-expiration": day(200)}
class Op:
    def __init__(self, code): self.code = code
    def open(self, req, timeout=0):
        sent.append((req.full_url, req.get_header("Authorization")))
        if self.code != 200: raise urllib.error.HTTPError(req.full_url, self.code, TOK, {}, io.BytesIO(TOK.encode()))
        return Resp(json.dumps({"permissions": {"push": True}, "note": TOK} if "commits" not in req.full_url else [{"commit": {"committer": {"date": iso(time.time() - 60)}, "message": TOK}}]).encode())
real, slp = urllib.request.build_opener, time.sleep; time.sleep = lambda s: None
for code in (200, 401, 404, 500):
    urllib.request.build_opener = lambda *a, c=code: Op(c); os.environ["ARCHIVE_TOKEN"] = TOK
    f = os.path.join(tempfile.mkdtemp(), "o.json"); b = io.StringIO()
    with contextlib.redirect_stdout(b): A.main(f)
    ok("status %d: no token in the log or the file" % code, TOK not in b.getvalue() + open(f).read(), json.load(open(f))["ok"])
urllib.request.build_opener, time.sleep = real, slp
ok("the token was sent to api.github.com only", sent and all(u.startswith("https://api.github.com/repos/maplefm/clubfm-archive") and a == "Bearer " + TOK for u, a in sent))
del os.environ["ARCHIVE_TOKEN"]; f = os.path.join(tempfile.mkdtemp(), "o.json")
with contextlib.redirect_stdout(io.StringIO()): A.main(f)
ok("no token set: red", json.load(open(f))["ok"] is False)

# the watchdog's side: a missing or old answer is a failure, never read as fine
src = open(os.path.join(ROOT, "tools", "watchdog.py"), encoding="utf-8").read()
ns = {"json": json, "os": os, "NOW": NOW}; exec(re.search(r"def private_archive\(.*?(?=\n\n\n)", src, re.S).group(0), ns); w = ns["private_archive"]
d = tempfile.mkdtemp(); p = os.path.join(d, "a.json"); put = lambda **k: json.dump(k, open(p, "w"))
ok("watchdog: no answer file is red", w(p)[0] is False)
put(at=NOW - 60, ok=True, detail="x"); ok("watchdog: a fresh good answer is green", w(p) == (True, "x"))
put(at=NOW - 60, ok=False, detail="y"); ok("watchdog: a bad answer is red with its words", w(p) == (False, "y"))
put(at=NOW - 4000, ok=True, detail="x"); ok("watchdog: an hour-old answer is red", w(p)[0] is False)
ok("watchdog: the check is made on every run", 'check("Private archive", *private_archive())' in src)
yml = open(os.path.join(ROOT, ".github", "workflows", "watchdog.yml"), encoding="utf-8").read()
ok("the archive token reaches exactly one step of the watchdog, and not the browser or repair steps",
   yml.count("secrets.ARCHIVE_TOKEN") == 1 and "archivewatch.py /tmp/private_archive.json" in yml.split("secrets.ARCHIVE_TOKEN")[1].split("- name:")[0])
print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
