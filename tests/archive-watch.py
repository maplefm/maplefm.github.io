"""tools/archivewatch.py and the watchdog's "Private archive" check, with made-up GitHub answers and a made-up token. No network."""
import base64, contextlib, io, json, os, re, sys, tempfile, time, urllib.error, urllib.request
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); sys.path.insert(0, os.path.join(ROOT, "tools"))
import archivewatch as A
fails = 0
def ok(n, c, x=""):
    global fails; fails += not c; print(("ok   " if c else "FAIL ") + n, "| " + str(x) if x != "" else "")
NOW = 1797920000.0
iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))
def gh(st=200, push=True, ends=None, save=300, copy=3600, commits=200):      # commits: the status of the two save reads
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
ok("the archive moved or was renamed: red", not v(st=301)[0] and not v(st=307)[0], v(st=301)[1])
def missed(**k): m = []; A.verdict(gh(**k), NOW, m); return m
ok("what could not be read is said, and only that", (missed(), missed(st=0), missed(commits=0)) == ([], ["archive"], ["last save", "last second copy"]), missed(commits=0))
ok("two faults are both named", v(push=False, save=9000)[1].count(";") == 1)

# the whole program: the token goes to GitHub only, and never into the log or the file, whatever GitHub answers
TOK = "made-up-token-0123456789"; sent = []
class Resp(io.BytesIO):
    status = 200; headers = {"github-authentication-token-expiration": day(200)}
class Op:
    def __init__(self, code, head=None, body=TOK): self.code, self.head, self.body = code, head or {}, body
    def open(self, req, timeout=0):
        sent.append((req.full_url, req.get_header("Authorization")))
        if self.code != 200: raise urllib.error.HTTPError(req.full_url, self.code, TOK, self.head, io.BytesIO(self.body.encode()))
        return Resp(json.dumps({"permissions": {"push": True}, "note": TOK} if "commits" not in req.full_url else [{"commit": {"committer": {"date": iso(time.time() - 60)}, "message": TOK}}]).encode())
real, slp = urllib.request.build_opener, time.sleep; time.sleep = lambda s: None
for code in (200, 401, 404, 500):
    urllib.request.build_opener = lambda *a, c=code: Op(c); os.environ["ARCHIVE_TOKEN"] = TOK
    f = os.path.join(tempfile.mkdtemp(), "o.json"); b = io.StringIO()
    with contextlib.redirect_stdout(b): A.main(f)
    ok("status %d: no token in the log or the file" % code, TOK not in b.getvalue() + open(f).read(), json.load(open(f))["ok"])
for name, op, want in (("no calls left", Op(403, {"x-ratelimit-remaining": "0"}), 0), ("asked to wait", Op(403, {"retry-after": "60"}), 0),
                       ("said in words", Op(403, {}, "You have exceeded a secondary RATE LIMIT. " + TOK), 0), ("a real refusal", Op(403, {"x-ratelimit-remaining": "4999"}, "Resource not accessible"), 403)):
    urllib.request.build_opener = lambda *a, o=op: o
    ok("403, %s: %s" % (name, "no answer" if want == 0 else "a refusal"), A.asker(TOK)("")[0] == want)
urllib.request.build_opener, time.sleep = real, slp
ok("the token was sent to api.github.com only", sent and all(u.startswith("https://api.github.com/repos/maplefm/clubfm-archive") and a == "Bearer " + TOK for u, a in sent))
del os.environ["ARCHIVE_TOKEN"]; f = os.path.join(tempfile.mkdtemp(), "o.json")
with contextlib.redirect_stdout(io.StringIO()): A.main(f)
ok("no token set: red", json.load(open(f))["ok"] is False)

# the watchdog's side: a missing or old answer is a failure, never read as fine
src = open(os.path.join(ROOT, "tools", "watchdog.py"), encoding="utf-8").read()
ns = {"json": json, "os": os, "NOW": NOW}; exec(re.search(r"def private_archive\(.*?(?=\n\n\n)", src, re.S).group(0), ns); full = ns["private_archive"]; w = lambda p, read=0: full(read, p)[:2]
d = tempfile.mkdtemp(); p = os.path.join(d, "a.json"); put = lambda **k: json.dump(k, open(p, "w"))
ok("watchdog: no answer file is red", w(p)[0] is False)
put(at=NOW - 60, ok=True, detail="x"); ok("watchdog: an answer that doesn't say what was missed is red", w(p)[0] is False)
put(at=NOW - 60, ok=True, detail="x", missed=["last save"])
ok("watchdog: not read for 5 hours is still fine, for 7 hours red", w(p, NOW - 5 * 3600)[0] and not w(p, NOW - 7 * 3600)[0], w(p, NOW - 7 * 3600)[1])
ok("watchdog: the clock runs on while things are missed, and starts at the first run", full(NOW - 7200, p)[2] == NOW - 7200 and full(None, p)[2] == NOW)
put(at=NOW - 60, ok=True, detail="x", missed=[]); ok("watchdog: everything read resets the clock", full(NOW - 9 * 3600, p) == (True, "x", NOW))
put(at=NOW - 60, ok=True, detail="x", missed=[]); ok("watchdog: a fresh good answer is green", w(p) == (True, "x"))
put(at=NOW - 60, ok=False, detail="y", missed=[]); ok("watchdog: a bad answer is red with its words", w(p) == (False, "y"))
put(at=NOW - 4000, ok=True, detail="x", missed=[]); ok("watchdog: an hour-old answer is red", w(p)[0] is False)
ok("watchdog: the check is made on every run", 'private_archive(_read)\ncheck("Private archive", _ok, _detail, unknown=_ok and archive_read != NOW)' in src and '"archive_read": int(archive_read)' in src)

# each world's listings by itself. Dec 22 2026: Zenith stopped at 5:58 AM Eastern, Windia went on, and nothing said so
rep = lambda st=200, at=NOW - 600, **w: (lambda path: (st, {"content": base64.b64encode(json.dumps({"at": at, "sellers": "made-up name", "worlds": {k: {"partner_last_min": v, "ours_last_min": 5, "note": "made-up name"} for k, v in w.items()}}).encode()).decode()}, None))
m = []; s = A.silence(rep(Windia=3, Zenith=148), m)
ok("scan report: only a time and one number per world are passed on", s == {"at": int(NOW - 600), "min": {"Windia": 3, "Zenith": 148}} and not m, s)
ok("scan report: GitHub not answering is missed, not a fault", A.silence(rep(st=0), m) is None and m == ["scan report"])
ok("scan report: missing or unreadable is said", A.silence(rep(st=404, at="x"), []) == A.silence(lambda p: (200, {"content": "%%%"}, None), []) == {"at": 0, "min": {}})
exec(re.search(r"def world_listings\(.*?(?=\n\n\n)", src, re.S).group(0), ns); L = lambda world, pumping=True: ns["world_listings"](world, pumping, p)
def day22(z, wi=3, at=600): put(at=NOW - 60, ok=True, detail="x", missed=[], scans={"at": NOW - at, "min": {"Windia": wi, "Zenith": z}})
day22(58); ok("Dec 22, one hour in: no alarm yet", L("Zenith")[0] and L("Windia")[0])
day22(118); ok("Dec 22, just under two hours: no alarm yet", L("Zenith")[0])
day22(148); ok("Dec 22, over two hours: Zenith is red, Windia is not", L("Zenith")[0] is False and L("Windia")[0] is True, L("Zenith")[1])
day22(2, wi=200); ok("and the other way round", L("Windia")[0] is False and L("Zenith")[0] is True)
day22(None); ok("nothing for a week: red", L("Zenith")[0] is False, L("Zenith")[1])
day22(5, at=4 * 3600); ok("an old report is red while prices are built, and no second alarm when they aren't", L("Zenith")[0] is False and L("Zenith", False)[0] is True)
put(at=NOW - 60, ok=True, detail="x", missed=[], scans={"at": NOW - 60, "min": {"Windia": 3}}); ok("a world missing from the report: red", L("Zenith")[0] is False)
put(at=NOW - 60, ok=True, detail="x", missed=["scan report"], scans=None); ok("GitHub busy once: not a fault", L("Zenith")[0] is True)
put(at=NOW - 4000, ok=True, detail="x", missed=[], scans={"at": NOW - 60, "min": {"Zenith": 3}}); ok("an hour-old answer, or none: red", L("Zenith")[0] is False and ns["world_listings"]("Zenith", True, "/none")[0] is False)
ok("watchdog: both worlds are checked on every run, each under its own name", 'for _w in ("Windia", "Zenith"): check(_w + " listings", *world_listings(_w, fresh))' in src)
srv = open(os.path.join(ROOT, "worker", "src", "index.js"), encoding="utf-8").read()
late = re.search(r"const LATER = new Set\(\[(.*?)\]", srv, re.S).group(1); alerts = srv[srv.index("async function watchdogAlert("):].split("\n}\n")[0]
own = "await worldAlert(env" in alerts and "ctx.waitUntil(watchdogAlert(env)" in srv      # the server's own alert per world, within minutes (tests/world-alert.mjs)
ok("the owner is told of a stopped world once, and at once: by the server's own alert, or by this check when the server has none",
   all((w + " listings" in late) == own for w in ("windia", "zenith")) and "price data" not in late and "scanner health" in late, "server's own alert: %s" % own)

# "Price data" reads both worlds' price files (Dec 22 2026: it read Windia's only, so Zenith's could stop unseen)
ns["time"] = time
for f in ("ask", "price_data"): exec(re.search(r"def %s\(.*?(?=\n\n\n)" % f, src, re.S).group(0), ns)
def P(w=(500, 5), z=(300, 5), pumping=False):          # (items, minutes old), or None: not readable
    def get(url, timeout=25):
        x = z if "zenith" in url else w
        return (200, json.dumps({"at": (NOW - x[1] * 60) * 1000, "rows": [{}] * x[0]}), 7) if x else (404, "", 7)
    return ns["price_data"](get, NOW, pumping, wait=lambda s: None)
ok("prices of both worlds fine", P()[0] is True and "Windia 500 items" in P()[1] and "Zenith 300 items" in P()[1] and P()[2] == 14, P()[1])
ok("Zenith's prices stop while Windia's go on: red, and it says which", P(z=(300, 70))[0] is False and P(z=(300, 70))[1] == "Zenith prices are 70 min old", P(z=(300, 70))[1])
ok("and the other way round", P(w=(500, 70))[0] is False and "Windia" in P(w=(500, 70))[1])
ok("the longest pause seen, 28 minutes, and 59: fine", P(z=(300, 28))[0] and P(z=(300, 59))[0])
ok("both old and no scans taken in: Fresh prices tells that, not this", P((500, 70), (300, 70))[0] is True)
both = P((500, 70), (300, 70), True); ok("both old while scans are taken in: the board isn't being built, red", both[0] is False and "Windia" in both[1] and "Zenith" in both[1], both[1])
ok("scans taken in and prices current: fine", P(pumping=True)[0] and P(z=(300, 59), pumping=True)[0])
ok("a file missing, or nearly empty: red, with the world", not P(z=None)[0] and "Zenith prices can't be read" in P(z=None)[1] and not P(w=None)[0] and not P(w=(99, 5))[0] and not P(z=(99, 5))[0] and P(z=(100, 5))[0])
ok("watchdog uses it", 'check("Price data", *price_data(get, NOW, fresh))' in src and "summary-public.json" not in src.replace(re.search(r"def price_data\(.*?(?=\n\n\n)", src, re.S).group(0), ""))

# GitHub's file host refuses one read now and then (Dec 24 and 25 2026): that is no fault of the prices, so it is asked again
def R(*first, world="Zenith", late=5):
    """first: what the host answers for this world's file before it answers properly. Returns the verdict, the waits and the addresses"""
    left, waits, urls = list(first), [], []
    def get(url, timeout=25):
        if ("zenith" in url) == (world == "Zenith"):
            urls.append(url)
            if left: x = left.pop(0); return (200, x, 7) if isinstance(x, str) else (x, "", 7)
        return 200, json.dumps({"at": (NOW - late * 60) * 1000, "rows": [{}] * 300}), 7
    return ns["price_data"](get, NOW, True, wait=waits.append), waits, urls
for w in ("Windia", "Zenith"):
    for name, first in (("a 503", (503,)), ("no connection", (0,)), ("half a file", ('{"at": 1, "ro',))):
        (o, d, _), waits, urls = R(*first, world=w); ok("%s: %s once, then the file: fine, and it says so" % (w, name), o and waits == [10] and w in d and "(read on try 2)" in d, (d, waits))
    (o, d, _), waits, urls = R(503, 503, world=w); ok("%s: refused twice, then the file: fine" % w, o and waits == [10, 30] and "(read on try 3)" in d, (d, waits))
    (o, d, _), waits, urls = R(503, 503, 503, world=w); ok("%s: refused three times: red, after 40 seconds" % w, not o and waits == [10, 30] and "%s prices can't be read (status 503, 3 tries)" % w in d, (d, waits))
    ok("%s: every try has its own address, so a remembered refusal isn't read again" % w, len(set(urls)) == 3, urls)
(o, d, _), waits, _u = R(); ok("answered at once: no waiting, no extra words", o and not waits and "try" not in d, (d, waits))
(o, d, _), waits, _u = R(503, late=70); ok("asked again and the prices are old: still red", not o and "70 min old" in d, d)
sig = src[src.index("# 3. Fresh prices"):src.index('check("Price data"')]
def F(*answers):
    a = list(answers); got = []
    x = dict(ns, NOW=NOW, get=lambda url, timeout=25: a.pop(0) + (7,), check=lambda n, o, d="", ms=None, fix=None: got.append((o, d, fix)), ask=lambda g, u, good: ns["ask"](g, u, good, lambda s: None))
    exec(sig, x); return got[0]
S = lambda m: (200, json.dumps({"at": (NOW - m * 60) * 1000}))
ok("the signature refused once: fresh, and the updater isn't restarted", F((503, ""), S(3))[0] is True and F((503, ""), S(3))[2] is None, F((503, ""), S(3)))
ok("the signature refused three times: red, and the updater is restarted", F((503, ""), (503, ""), (503, "")) == (False, "no signature (status 503)", "pump"), F((503, ""), (503, ""), (503, "")))
ok("an old signature: red at the first answer", F(S(50)) == (False, "updated 50 min ago", "pump"), F(S(50)))

yml = open(os.path.join(ROOT, ".github", "workflows", "watchdog.yml"), encoding="utf-8").read()
ok("the archive token reaches exactly one step of the watchdog, and not the browser or repair steps",
   yml.count("secrets.ARCHIVE_TOKEN") == 1 and "archivewatch.py /tmp/private_archive.json" in yml.split("secrets.ARCHIVE_TOKEN")[1].split("- name:")[0])
print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
