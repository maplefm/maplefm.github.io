"""A pump pass reads only the posts that are new (Dec 22 2026), instead of all 15 days again each time. The board it
builds must be the same one a full read builds, and nothing may be lost when a save, a pull or an upload goes wrong.
Made-up scanners and shops. Run: python3 tests/inbox-incremental.py            INBOX_DIR=<folder with an inbox.py> checks a planted copy"""
import base64, datetime, hashlib, hmac, json, os, random, shutil, subprocess, sys, tempfile, time, zlib
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
if os.environ.get("INBOX_DIR"): sys.path.insert(0, os.environ["INBOX_DIR"])
os.environ["INBOX_KEY"] = "test"; os.environ["INBOX_PULL_KEY"] = "k"
for k in ("SALES_LEDGER_DIR", "SALES_LEDGER_SALT"): os.environ.pop(k, None)
import inbox
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400]))
    if not c: fails.append(n)
NOW = int(time.time()); R = random.Random(7)
iso = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat().replace("+00:00", "Z")
STORE = []      # the Worker's posts: [id, time, message]
CALLS = []
class Http:
    def __init__(s, o): s.b = json.dumps(o).encode()
    def read(s, *a): b, s.b = s.b, b""; return b
    def __enter__(s): return s
    def __exit__(s, *a): pass
BREAK = [0]
def urlopen(req, timeout=0):
    after = int(req.full_url.split("after=")[1]); CALLS.append(after)
    if BREAK[0] and after: raise TimeoutError("The read operation timed out")
    rows = [[iso(t), m, i] for i, t, m in STORE if i > after][:2000]
    return Http({"rows": rows, "last": rows[-1][2] if rows else after})
inbox.urllib.request.urlopen = urlopen
def post(t, sid, seq, docs, ver="simple.2", parts=1, only=None):
    key = hashlib.sha256(sid.encode()).hexdigest()
    z = base64.b64encode(zlib.compress(json.dumps(docs).encode())).decode(); n = len(z) // parts + 1
    for k in range(parts):
        if only is not None and k not in only: continue
        zz = z[k * n:(k + 1) * n]; m = {"v": 3, "id": sid, "seq": seq, "k": k, "n": parts, "z": zz, "reg": key, "ver": ver, "nm": "Scan" + sid[:3]}
        m["sig"] = hmac.new(bytes.fromhex(key), ("%s|%s|%s|%s|%s" % (sid, seq, k, parts, zz)).encode(), "sha256").hexdigest()
        STORE.append([len(STORE) + 1, t, json.dumps(m)])
def shop(t, s, i, p, **kw): return {"src": "watcher-shop", "at": iso(t).replace("Z", "+00:00"), "rows": [dict({"s": s, "i": i, "p": p, "q": 1, "t": t, "r": "FM%d" % (p % 20 + 1), "c": p % 40 + 1}, **kw)]}
SID = ["%016x" % (77 + i) for i in range(3)]
class Pump:
    def __init__(s, incremental): s.d = tempfile.mkdtemp(); s.inc = incremental
    def run(s):
        os.environ["INBOX_INCREMENTAL"] = "1" if s.inc else ""
        inbox.PULL.clear(); inbox.SIMPLE1_SIDS.clear(); inbox.DROPS.clear(); CALLS.clear()
        a = sys.argv; sys.argv = ["inbox.py", s.d + "/inbox.json", s.d + "/block.json", s.d + "/inbox_state.json"]
        so = sys.stdout; sys.stdout = open(os.devnull, "w")
        try: inbox.main()
        finally: sys.stdout.close(); sys.stdout = so; sys.argv = a
        return s
    def meta(s): return json.load(open(s.d + "/inbox_state/meta.json"))
    def board(s, clocks=True):
        o = []
        for f in ("inbox.json", "inbox-zenith.json"):
            for d in json.load(open(s.d + "/" + f)):
                d = dict(d); d.pop("u", None)
                d["rows"] = sorted(json.dumps({k: v for k, v in r.items() if clocks or k not in ("fs", "ss")}, sort_keys=True) for r in d["rows"]); o.append(d)
        return o
    def rows(s): return [json.loads(r) for d in s.board() for r in d["rows"]]

# ---- the same board, pass after pass
def some(t0, t1, n):
    for _ in range(n):
        t = R.randint(t0, t1); yield t
seq = [0]
def fill(t0, t1, n):
    for t in sorted(some(t0, t1, n)):
        seq[0] += 1; sid = R.choice(SID); kw = {}
        if R.random() < .3: kw["so"] = True
        if R.random() < .3: kw["w"] = "Zenith"
        if R.random() < .3: kw["x"] = {"ATT": R.randint(1, 9), "SLOTS": R.randint(0, 5), "UP": 0}
        post(t + 2, sid, seq[0], [shop(t, "Shop%d" % R.randint(1, 60), "Made Up Item %d" % R.randint(1, 40), R.randint(1, 60) * 1000, **kw)], parts=R.choice([1, 1, 1, 2]))
fill(NOW - 5 * 86400, NOW - 8000, 3000)
full, inc = Pump(False).run(), Pump(True).run()
ok("the first pass reads everything", inc.meta()["pull"]["full"] is True and CALLS[:2] == [0, 2000], CALLS)
# "first seen" is the second the pass ran, so the two pumps may differ by the seconds between their runs, never more
near = lambda a, b: all(abs(x.get(k, 0) - y.get(k, 0)) <= 30 for k in ("fs", "ss") for x, y in zip(*[sorted(p.rows(), key=lambda r: json.dumps({q: v for q, v in r.items() if q not in ("fs", "ss")}, sort_keys=True)) for p in (a, b)]))
same, short = True, True
for k in range(8):
    fill(NOW - 8000 + k * 900, NOW - 8000 + (k + 1) * 900, 150)
    full.run(); inc.run(); same &= full.board(False) == inc.board(False) and near(full, inc); short &= inc.meta()["pull"]["full"] is False and CALLS[0] == 0 and min(CALLS[1:]) > 3000
ok("every later pass builds the same board as a full read", same)
ok("and reads only the last hour's posts, after the one call that tells the Worker a pass started", short, CALLS)
ok("health still sees how many posts the Worker holds", inc.meta()["pull"]["posts"] >= 3000 and inc.meta()["pull"]["capped"] is False, inc.meta()["pull"])
# a busy scanner's day over the size limit is cut the same way
cap = inbox.MAX_ROWS_DOC; inbox.MAX_ROWS_DOC = 300
full2, inc2 = Pump(False).run(), Pump(True).run()
for k in range(3):
    fill(NOW - 800 + k * 250, NOW - 550 + k * 250, 120); full2.run(); inc2.run()
ok("a day cut to size keeps the same listings", full2.board(False) == inc2.board(False) and inc2.meta()["pull"]["full"] is False)
inbox.MAX_ROWS_DOC = cap

# ---- nothing lost when something goes wrong
has = lambda p, s: any(r["s"] == s for r in p.rows())
inc.run()
docs = [shop(NOW - 30, "TwoParts", "Made Up Hat", 5000 + i) for i in range(6)]
post(NOW - 30, SID[0], 900001, docs, parts=2, only=[0]); inc.run(); half = has(inc, "TwoParts")
post(NOW - 1, SID[0], 900001, docs, parts=2, only=[1]); inc.run()
ok("an upload whose second part comes a pass later is read whole", not half and has(inc, "TwoParts"))
keep = tempfile.mkdtemp(); shutil.copytree(inc.d, keep, dirs_exist_ok=True)
post(NOW, SID[1], 900002, [shop(NOW, "LostSave", "Made Up Hat", 7000)]); inc.run()
shutil.rmtree(inc.d + "/inbox_state"); shutil.copytree(keep + "/inbox_state", inc.d + "/inbox_state")   # the push failed and the next pass started from the old copy
inc.run(); ok("a pass whose save was lost is read again", has(inc, "LostSave"))
post(NOW, SID[1], 900003, [shop(NOW, "TimedOut", "Made Up Hat", 8000)]); before = inc.meta()["pull"]
BREAK[0] = 1; inc.run(); BREAK[0] = 0
ok("a pull that times out moves nothing on", inc.meta()["pull"] == before and not has(inc, "TimedOut"))
inc.run(); ok("and the next pass reads what it missed", has(inc, "TimedOut"))

# ---- an upload whose missing part comes hours after the others (thread 02's review, Dec 22: its rows were lost until the next full read)
half = [shop(NOW - 30, "SplitUp%d" % k, "Made Up Hat", 9100 + k) for k in range(5)]
post(NOW + 10, SID[1], 900010, half, parts=2, only=[0]); inc.run()
late = inc.meta().get("late") or []
ok("an upload missing a part is remembered by its post's id alone, never its text or key", late == [STORE[-1][0]] and '"reg"' not in json.dumps(inc.meta()) and '"z"' not in json.dumps(inc.meta()), late)
for k in range(1, 5): post(NOW + 10 + k * 3000, SID[2], 900010 + k, [shop(NOW, "Between%d" % k, "Made Up Hat", 9200 + k)]); inc.run()
ok("reading has moved past it", late and inc.meta()["pull"]["next"] > late[0] and inc.meta()["pull"]["full"] is False and inc.meta()["late"] == late, inc.meta()["pull"])
post(NOW + 13000, SID[1], 900010, half, parts=2, only=[1]); inc.run()
whole = Pump(False).run()
ok("its last part, 3.6 hours later, completes it on a short read", has(inc, "SplitUp4") and inc.board(False) == whole.board(False) and not inc.meta()["late"] and inc.meta()["pull"]["full"] is False, inc.meta().get("late"))
shutil.rmtree(whole.d, ignore_errors=True)

# ---- when it must read everything
st = {"ids": {"a": {}}, "sales_first": 1, "pull": {"next": 50, "full_at": NOW - 60, "capped": False}}
os.environ["INBOX_INCREMENTAL"] = "1"
g = lambda **kw: inbox.pull_after(dict(st, **kw), NOW)
ok("a settled state reads from where it got to", g() == 50, g())
ok("everything again every 3 hours", g(pull=dict(st["pull"], full_at=NOW - 3 * 3600)) == 0)
ok("everything after a pull that stopped short", g(pull=dict(st["pull"], capped=True)) == 0)
ok("everything when too many uploads miss a part", g(late=list(range(1, 22))) == 0 and g(late=[1, 2]) == 50)
ok("everything when nothing is stored", g(ids={}) == 0 and g(pull={}) == 0)
ok("everything when a clock ran backwards", g(pull=dict(st["pull"], full_at=NOW + 600)) == 0)
os.environ["INBOX_INCREMENTAL"] = ""; ok("switched off, every pass reads everything", g() == 0)
# a sender whose old posts carry wrong prices is rebuilt from all its posts, never from the last hour's
old = "%016x" % 991
post(NOW - 3 * 86400, old, 1, [shop(NOW - 3 * 86400, "OldSender", "Made Up Cape", 9000)]); inc.run()
m = inc.meta(); m["pull"]["full_at"] = 0; json.dump(m, open(inc.d + "/inbox_state/meta.json", "w")); inc.run()
post(NOW, old, 2, [shop(NOW, "OldSender", "Made Up Belt", 9000)], ver="simple.1"); inc.run()
kept = {r["i"] for r in inc.rows() if r["s"] == "OldSender"}
ok("a sender that needs a rebuild keeps its older rows on a short read", kept == {"Made Up Cape", "Made Up Belt"}, kept)
inc.run(); ok("and the next pass reads everything and rebuilds it", inc.meta()["pull"]["full"] is True and "need_full" not in inc.meta() and {r["i"] for r in inc.rows() if r["s"] == "OldSender"} == kept, inc.meta())
inc.run(); ok("then short reads go on", inc.meta()["pull"]["full"] is False)
for p in (full, inc, full2, inc2): shutil.rmtree(p.d, ignore_errors=True)
if not fails and not os.environ.get("INBOX_DIR"):
    src = open(os.path.join(ROOT, "tools/inbox.py"), encoding="utf-8").read(); jobs = []
    for name, a, b, want in (("an upload missing a part is forgotten", "LATE.extend(", "list(", "its last part, 3.6 hours later"),
                             ("an old part is never asked for again", "while start and want:", "while False:", "its last part, 3.6 hours later")):
        d = tempfile.mkdtemp(); open(d + "/inbox.py", "w", encoding="utf-8").write(src.replace(a, b))
        jobs.append((name, want, src.count(a) == 1, d, subprocess.Popen([sys.executable, os.path.abspath(__file__)], env=dict(os.environ, INBOX_DIR=d), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)))
    for name, want, once, d, j in jobs:
        o, e = j.communicate(); ok("planted: " + name, once and "Traceback" not in e and any(l.startswith("FAIL") and want in l for l in o.splitlines()), (o[-300:], e[-200:])); shutil.rmtree(d, ignore_errors=True)
sys.exit(1 if fails else 0)
