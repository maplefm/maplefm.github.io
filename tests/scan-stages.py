"""Every scan upload ends somewhere we can see: tools/scanstages.py, scantest.py, scanwatch.py, and what archivewatch.py and
watchdog.py make of them. Made-up scanners and names only, no network."""
import base64, datetime, hashlib, hmac, json, os, re, sys, tempfile, time, urllib.parse, zlib
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); sys.path.insert(0, os.path.join(ROOT, "tools"))
import inbox, scanstages, scantest, scanwatch, archivewatch
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400]))
    if not c: fails.append(n)
NOW = int(time.time()); DAY = 86400
inbox.INBOX_KEY = "made-up"
iso = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(timespec="seconds")
KEY, SID = "ab" * 32, "1234567890abcdef"

def post(docs=None, sid=SID, key=KEY, seq=None, arr=None, n=1, only=None, raw=None, via=None, bad_sig=False, seller="Marigold", world="Zenith", t=None, clock=0, ver="2026.12.3.1"):
    """One upload as FM Watcher sends it, as the server's stored rows. clock: how far the PC's clock is off."""
    arr = arr or NOW - 60; t = (t or arr - 30) + clock; seq = seq or int((arr + clock) * 1000)
    docs = docs if docs is not None else [{"at": iso(t), "src": "watcher-shop", "rows": [{"i": "Elixir", "p": 4400, "q": 1, "s": seller, "t": int(t), "w": world, "_o": 0}]}]
    z = raw or base64.b64encode(zlib.compress(json.dumps(docs).encode())).decode(); cut = -(-len(z) // n); out = []
    for k in range(n):
        if only is not None and k not in only: continue
        part = z[k * cut:(k + 1) * cut]
        sig = hmac.new(bytes.fromhex(key), ("%s|%s|%s|%s|%s" % (sid, seq, k, n, part)).encode(), "sha256").hexdigest()
        m = {"v": 3, "id": sid, "nm": "", "ign": "", "ver": ver, "fp": [0, 0], "seq": seq, "k": k, "n": n, "z": part, "sig": "0" * 64 if bad_sig else sig, "reg": key}
        if via: m["via"] = via
        out.append([iso(arr), json.dumps(m)])
    return out
fresh = lambda: {"slots0_cleaned": 1, "ids": {}}
def rows(st, w="Zenith"): return [r for me in st["ids"].values() for d in me["docs"].values() for r in d["rows"].values() if (r.get("w") or "Windia") == w]
why = lambda st: sorted(x[2] for x in st["stages"]["lost"].values())

# ---- a kept upload, and every way one can be lost
st = inbox.merge(fresh(), post())
ok("a good upload is kept, with its tool, world and times", len(rows(st)) == 1 and st["stages"]["last"].get("watcher|Zenith") == {"arr": NOW - 60, "row": NOW - 90} and not why(st), st["stages"])
ok("the browser scanner is told apart", "browser|Zenith" in inbox.merge(fresh(), post(via="b"))["stages"]["last"])
for name, kw in (("signature", {"bad_sig": True}), ("form", {"seq": 10 ** 14}), ("unreadable", {"raw": "not base64 zlib"}), ("incomplete", {"n": 2, "only": [0], "arr": NOW - 7200}),
                 ("date", {"t": NOW - 20 * DAY}), ("rows", {"docs": [{"at": iso(NOW - 90), "src": "watcher-shop", "rows": [{"i": "", "p": 0, "q": 0, "s": "", "t": NOW}]}]})):
    st = inbox.merge(fresh(), post(**kw)); ok("nothing kept is counted, with the reason: " + name, why(st) == [name] and not rows(st), (st["stages"], rows(st)))
st = inbox.merge(inbox.merge(fresh(), post()), post(key="cd" * 32, seq=(NOW + 1) * 1000))
ok("nothing kept is counted, with the reason: key", why(st) == ["key"], st["stages"])
two = post(n=2, arr=NOW - 7200); st = inbox.merge(fresh(), two[:1])
ok("a missing part counts as lost after an hour", why(st) == ["incomplete"])
ok("not before", why(inbox.merge(fresh(), post(n=2, only=[0], arr=NOW - 600))) == [])
st = inbox.merge(st, two); ok("and no longer once it arrives", why(st) == [] and len(rows(st)) == 1, st["stages"])
st = inbox.merge(fresh(), post(bad_sig=True)); st = inbox.merge(st, post(bad_sig=True))
ok("the same post read twice counts once", len(st["stages"]["lost"]) == 1)
ok("no scanner, name or seller in what is written", not re.search("marigold|" + SID + "|" + inbox.hid(SID)[:4], json.dumps(inbox.merge(fresh(), post() + post(bad_sig=True, seq=5000))["stages"]).lower()))

# ---- a PC whose clock is wrong
for name, off in (("26 hours ahead", 26 * 3600), ("12 hours ahead", 12 * 3600), ("a year ahead", 365 * DAY), ("16 days behind", -16 * DAY), ("2 days behind", -2 * DAY)):
    st = inbox.merge(fresh(), post(clock=off)); r = rows(st)
    ok("clock %s: kept, at its real time" % name, len(r) == 1 and abs(r[0]["t"] - (NOW - 90)) <= 1 and len(st["stages"]["moved"]) == 1 and not why(st), (r, st["stages"]))
st = inbox.merge(fresh(), post()); ok("a right clock is left alone", rows(st)[0]["t"] == NOW - 90 and not st["stages"]["moved"])
st = inbox.merge(fresh(), post(seq=(NOW - 5 * 3600) * 1000, t=NOW - 5 * 3600 - 30)); r = rows(st)
ok("an upload held up for 5 hours keeps its old times", r and r[0]["t"] == NOW - 5 * 3600 - 30, r)
st = inbox.merge(fresh(), post(t=NOW - 3 * DAY)); ok("old reads sent today are not made fresh", rows(st)[0]["t"] == NOW - 3 * DAY)
st = inbox.merge(fresh(), post(clock=26 * 3600, t=NOW - 3 * DAY)); ok("nor with a clock that is wrong", abs(rows(st)[0]["t"] - (NOW - 3 * DAY)) <= 1, rows(st))
st = inbox.merge(fresh(), post([{"at": iso(NOW - 60 + 90000), "src": "watcher-shop", "rows": [{"i": "Elixir", "p": 4400, "q": 1, "s": "Marigold", "t": NOW - 60 + 90000, "_o": 0}]}], seq=(NOW - 60 + 86400) * 1000))
ok("a read later than the upload that carries it is not moved", not st["stages"]["moved"], st["stages"])
bad = lambda st: [x[3] for x in st["stages"]["lost"].values()]
ok("a scanner with scans kept before is told from a stranger", bad(inbox.merge(inbox.merge(fresh(), post()), post(bad_sig=True, seq=NOW * 1000))) == [1] and bad(inbox.merge(fresh(), post(bad_sig=True))) == [0] and bad(inbox.merge(fresh(), post(t=NOW - 20 * DAY))) == [0])
st = inbox.merge(fresh(), post()); st["ids"][inbox.hid(SID)]["docs"] = {}; ok("also when its old scans have aged out", bad(inbox.merge(st, post(bad_sig=True, seq=NOW * 1000))) == [1])
inbox.shown_as, was = (lambda sid: "Partner"), inbox.shown_as; st = inbox.merge(fresh(), post(bad_sig=True)); inbox.shown_as = was
ok("the main feed's lost uploads carry its own name, not a player's", [x[1] for x in st["stages"]["lost"].values()] == ["main"], st["stages"])
ok("no read is ever newer than its arrival", all(r["t"] <= NOW - 60 for off in (1801, 7200, 90000, -90000) for r in rows(inbox.merge(fresh(), post(clock=off)))))

# ---- the made-up scan: built as FM Watcher builds one, read back, and never kept
bodies = scantest.upload("ab12", "Zenith", "2026.12.3.1", NOW - 60)
msgs = [json.loads(urllib.parse.parse_qs(b.decode())["m"][0]) for b in bodies]
real = json.loads(post()[0][1]); ok("same fields as FM Watcher's own upload", [list(m) for m in msgs] == [list(real)] * 2, (list(msgs[0]), list(real)))
src = open(os.path.join(ROOT, "download", "source", "watcher.py"), encoding="utf-8").read()
ok("same address and form field as FM Watcher's", 'INBOX_FORM = "%s"' % scantest.URL in src and re.search(r'INBOX_FIELD\s*=\s*"%s"' % scantest.FIELD, src), re.findall(r"INBOX_F\w+ *=.*", src))
ok("in two parts, which the fast lane never takes", len(bodies) == 2 and all(m["n"] == 2 for m in msgs))
def arrived(world, number, via=None):
    out = []
    for b in scantest.upload(number, world, "2026.12.3.1", NOW - 60 + (1 if via else 0)):
        m = json.loads(urllib.parse.parse_qs(b.decode())["m"][0])
        if via: m["via"] = via
        out.append([iso(NOW - 60), json.dumps(m)])
    return out
block = {inbox.hid(scanstages.TEST_ID)}; inbox.STG.sent = {"aa", "bb"}
for bl in ((), block, {scanstages.TEST_ID}):
    st = inbox.merge(fresh(), arrived("Zenith", "aa") + arrived("Windia", "bb", "b"), bl)
    ok("read back with its world and tool, %s" % ("on the block list" if bl else "off it"), {k: v[:2] for k, v in st["stages"]["test"].items()} == {"aa": ["watcher", "Zenith"], "bb": ["browser", "Windia"]}, st["stages"])
    ok("and never kept as a scan", not st["ids"] and not st["stages"]["last"] and not st["stages"]["lost"] and "test-" not in json.dumps({k: v for k, v in st.items() if k != "stages"}), st)
junk = [{"at": iso(NOW - 60), "src": "watcher-shop", "rows": [{"i": "Club FM test item", "p": 1, "q": 1, "s": "test-junk%d" % i, "r": "FM1", "c": 1, "t": NOW - 60, "_o": 0} for i in range(300)]}]
st = inbox.merge(fresh(), arrived("Zenith", "aa")); st = inbox.merge(st, post(junk, sid=scanstages.TEST_ID, key="cd" * 32, seq=(NOW - 5) * 1000), block)
ok("anyone's post under the made-up scanner pushes no real test out, and is never kept", list(st["stages"]["test"]) == ["aa"] and not st["ids"], st["stages"])
sent = []; nums = []
def took(u, b, v): sent.append(u); nums.append(json.loads(urllib.parse.parse_qs(b.decode())["m"][0])["seq"]); return 200
rec = scantest.run([], "1.0.0", NOW + 0.4567, took); ok("each test has an upload number of its own", len(set(nums)) == 4, nums)
ok("one test per tool and world, two parts each", len(sent) == 8 and {(x["tool"], x["world"]) for x in rec} == {(t, w) for t in ("watcher", "browser") for w in ("Windia", "Zenith")} and sum("via=browser" in u for u in sent) == 4)
ok("not again within the hour, again after it", (len(scantest.run(rec, "1.0.0", NOW + 3000, lambda *a: 200)), len(scantest.run(rec, "1.0.0", NOW + 3400, lambda *a: 200))) == (4, 8))
os.environ.pop("SCAN_TEST", None); p = os.path.join(tempfile.mkdtemp(), "r.json"); scantest.main([p]); ok("off unless switched on", not os.path.exists(p))

# ---- scan watch: a healthy picture, then one fault at a time
def files(**kw):
    n, k = NOW, ("watcher", "browser")
    sc = lambda w, tag, t: {"inbox": tag, "at": iso(t), "rows": [{"s": w + str(i), "i": "Elixir", "p": 1, "q": 1, "t": int(t)} for i in range(8)]}
    f = {"stages": {"last": {"watcher|Zenith": {"arr": n - 300, "row": n - 400}}, "lost": {}, "moved": {}, "test": {a + w: [a, w, n - 3500] for a in k for w in ("Windia", "Zenith")}},
         "sent": [{"n": a + w, "tool": a, "world": w, "t": n - 3600, "code": 200} for a in k for w in ("Windia", "Zenith")],
         "tags": {"aaaa": "watcher", "main": "main"}, "Windia": [sc("win", "main", n - 400)], "Zenith": [sc("zen", "main", n - 400), sc("zen", "aaaa", n - 400)],
         "streams": [{"by": "stream:x", "rows": [{"s": "zen1", "t": n - 3 * 3600}]}], "stream-worlds": {"at": iso(n - 600), "channels": {"stream:x": {"world": "Zenith"}}},
         "rejects": {}, "credits": {"generated": iso(n - 1800)}}
    for w in ("Windia", "Zenith"): f["summary-" + w] = {"at": (n - 300) * 1000, "kpi": {"last": (n - 400) * 1000}}; f["public-" + w] = {"at": (n - 300) * 1000}
    f.update(kw); return f
steps = lambda f, **k: sorted(tuple(x["id"]) for x in scanwatch.report(f, NOW, **k)["steps"])
ok("a healthy picture has no failing step", steps(files()) == [], steps(files()))
g = files(); g["stages"]["last"] = {}; g["Zenith"], g["Windia"], g["streams"] = [], [], []
ok("nobody scanning is not a failure", steps(g) == [], steps(g))
ok("but it is written down", scanwatch.report(g, NOW)["quiet_hours"]["Zenith"] == {"watcher": None, "browser": None})
def fault(name, want, change):
    f = files(); change(f); got = steps(f); ok("caught: " + name, got == sorted(want), got)
def code(c):
    def go(f): f["sent"][1]["code"] = c
    return go
fault("the server refuses the test scan", [("Zenith", "watcher", "door")], code(403)); fault("the server can't be reached", [("Zenith", "watcher", "door")], code(0))
fault("no test scan was sent for hours", [(w, t, "door") for w in ("Windia", "Zenith") for t in ("watcher", "browser")], lambda f: [x.update(t=NOW - 4 * 3600) for x in f["sent"]])
fault("a test scan never comes out", [("Zenith", "browser", "arrive")], lambda f: f["stages"]["test"].pop("browserZenith"))
fault("a test scan comes out in the other world", [("Zenith", "watcher", "world")], lambda f: f["stages"]["test"].update(watcherZenith=["watcher", "Windia", NOW]))
lose = lambda n, t="watcher", known=1: lambda f: f["stages"].update(lost={str(i): [NOW - 600, t, "date", known] for i in range(n)})
fault("uploads nothing is kept from", [("", "watcher", "lost")], lose(3)); fault("one or two are written down, not an alarm", [], lose(2))
fault("junk from strangers is written down, not an alarm", [], lose(9, known=0)); fault("nor is what the partner or another program sends", [], lambda f: (lose(9, "main")(f), f["stages"]["lost"].update({"t%d" % i: [NOW - 600, "tool", "date", 1] for i in range(9)})))
fault("posts the server turns away as junk are written down, not an alarm", [], lambda f: f.update(rejects={time.strftime("%Y-%m-%d", time.gmtime(NOW)): {"bad post": 40, "too big": 9}}))
f = files(); lose(9, known=0)(f); ok("(and they are)", scanwatch.report(f, NOW)["lost_from_strangers"] == {"watcher": {"date": 9}})
fault("a kept scan missing from its world's list", [("Zenith", "watcher", "file")], lambda f: f["Zenith"].pop())
fault("prices that don't count the scans", [("Zenith", "players", "board")], lambda f: (f["summary-Zenith"].update(kpi={"last": (NOW - 9000) * 1000}), f["streams"].clear(), [r.update(t=NOW - 3000) for d in f["Zenith"] for r in d["rows"]]))
def streams_left_out(f):
    f["Zenith"] = []; f["stages"]["last"] = {}; f["summary-Zenith"]["kpi"]["last"] = (NOW - 17 * 3600) * 1000
fault("stream reads of one world that never reach its prices", [("Zenith", "streams", "board")], streams_left_out)
fault("a public copy older than the prices", [("Zenith", "players", "public")], lambda f: f["public-Zenith"].update(at=(NOW - 7200) * 1000))
fault("prices that were never built", [("Zenith", "players", "public")], lambda f: f.update({"public-Zenith": None}))
fault("an old list of stream worlds", [(w, "streams", "placed") for w in ("Windia", "Zenith")], lambda f: f["stream-worlds"].update(at=iso(NOW - 11 * 3600)))
fault("uploads turned away", [("", "players", "refused")], lambda f: f.update(rejects={time.strftime("%Y-%m-%d", time.gmtime(NOW)): {"not stored": 4, "simple: bad": 90}}))
fault("credits not worked out", [("", "players", "credit")], lambda f: f["credits"].update(generated=iso(NOW - 5 * 3600))); fault("no credits at all", [("", "players", "credit")], lambda f: f.update(credits=None))
def swapped(f): f["Zenith"][1]["rows"] = [{"s": "win%d" % i, "i": "Elixir", "p": 1, "q": 1, "t": NOW - 400} for i in range(6)]
fault("a scanner filed under the wrong world", [("Zenith", "watcher", "world")], swapped)
f = files(); code(403)(f); a = scanwatch.report(f, NOW - 1800); b = scanwatch.report(f, NOW, a)
ok("sure only the second time in a row", (a["steps"][0]["sure"], b["steps"][0]["sure"]) == (False, True) and b["steps"][0]["since"] == NOW - 1800)
ok("the report names no scanner or seller", not re.search("aaaa|zen1|stream:x", json.dumps(b)), b)

# ---- what is passed on, and what the public status says
def ask(st=200, r=None): return lambda path: (st, {"content": base64.b64encode(json.dumps(r).encode()).decode()} if r is not None else None, None)
m = []; ok("passed on: names of sure steps only", archivewatch.scan_steps(ask(r=b), m) == {"at": NOW, "bad": [["Zenith", "watcher", "door"]]} and archivewatch.scan_steps(ask(r=a), m)["bad"] == [] and not m)
ok("no report yet, no answer, a broken one", (archivewatch.scan_steps(ask(404), m), archivewatch.scan_steps(ask(0), m), m, archivewatch.scan_steps(ask(r=[1]), [])) == ("off", None, ["scan steps"], {"at": 0, "bad": []}))
wd = open(os.path.join(ROOT, "tools", "watchdog.py"), encoding="utf-8").read(); ns = {"json": json, "time": time, "NOW": NOW}
exec(re.search(r"SCAN_LINES = .*?(?=\n\n\ndef factcheck_parts)", wd, re.S).group(0), ns); exec(re.search(r"checks, repairs = .*?return ok\n", wd, re.S).group(0), ns)
def lines(steps, pumping=True, at=NOW - 60, miss=False):
    if not miss: json.dump({"at": at, "ok": True, "detail": "", "missed": [], "scans": None, "steps": steps}, open(p, "w"))
    return ns["scan_sources"](pumping, p if not miss else "/none")
good = lines({"at": NOW - 60, "bad": []}); ok("all well: nine green lines", len(good) == 9 and all(x[1] for x in good) and len({x[0] for x in good}) == 9, good)
one = lines({"at": NOW - 60, "bad": [["Zenith", "watcher", "door"], ["Zenith", "watcher", "arrive"], ["", "watcher", "lost"]]})
ok("the world and tool that fail are red, the rest green", [x[0] for x in one if not x[1]] == ["Zenith FM Watcher scans", "Scan uploads"], one)
ok("every step and source has its words", all(len([x for x in lines({"at": NOW, "bad": [[w, t, s]]}) if not x[1]]) == 1 for w in ("", "Windia", "Zenith") for t in scanstages.TOOLS + ("streams", "players") for s in scanwatch.STEPS))
ok("no lines before the first report", lines("off") == [] and lines(None, miss=True) == [])
ok("not read once: green, and it says so", all(x[1] and "not read" in x[2] for x in lines(None)))
ok("a report that stopped: red, unless prices stopped too", [x[1] for x in lines({"at": NOW - 4 * 3600, "bad": []})] == [False] and all(x[1] for x in lines({"at": NOW - 4 * 3600, "bad": []}, pumping=False)))
ok("a check that didn't run is red", [x[1] for x in lines({"at": NOW, "bad": []}, at=NOW - 4000)] == [False])
ns["check"]("x", False, "y", alert="own"); ns["check"]("z", True); ok("the message mark is set only where asked", ns["checks"][0].get("alert") == "own" and "alert" not in ns["checks"][1])
ok("the watchdog runs it on every run", 'for _n, _ok, _d in scan_sources(fresh): check(_n, _ok, _d, alert="own")' in wd)
pump = open(os.path.join(ROOT, ".github", "workflows", "pump.yml"), encoding="utf-8").read()
ok("the pump runs both", "SCAN_TEST=1 timeout 150 python3 $T/scantest.py data/scan-test.json" in pump and "python3 $T/scanwatch.py data data/scan-stages.json" in pump)
print("%d failed" % len(fails)); sys.exit(1 if fails else 0)
