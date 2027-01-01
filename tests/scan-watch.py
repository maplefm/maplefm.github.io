"""Is every step of scanning working, for each tool and world: the hourly made-up scan (tools/scantest.py) and the check
(tools/scanwatch.py). Made-up scanners and names only, no network."""
import base64, contextlib, datetime, hmac, io, json, os, re, subprocess, sys, tempfile, time, urllib.parse, zlib
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); sys.path.insert(0, os.path.join(ROOT, "tools"))
import inbox, scanstages, scantest, scanwatch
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
ok("another post under the made-up scanner pushes no real test out, and is never kept", list(st["stages"]["test"]) == ["aa"] and not st["ids"], st["stages"])
st = inbox.merge(fresh(), post([{"at": iso(NOW - 60), "src": "watcher-shop", "rows": 5}], sid=scanstages.TEST_ID, bad_sig=True, arr=NOW - 9000) + post(sid=scanstages.TEST_ID, n=2, only=[0], arr=NOW - 9000, seq=5000) + post(sid=scanstages.TEST_ID, t=NOW - 20 * DAY, seq=6000), block)
ok("nor is any of it counted as a lost upload or a dropped one", not st["stages"]["lost"] and not st.get("drops") and not st["ids"], st)
sent = []; nums = []
def took(u, b, v): sent.append(u); nums.append(json.loads(urllib.parse.parse_qs(b.decode())["m"][0])["seq"]); return 200
rec = scantest.run([], "1.0.0", NOW + 0.4567, took); ok("each test has an upload number of its own", len(set(nums)) == 4, nums)
ok("one test per tool and world, two parts each", len(sent) == 8 and {(x["tool"], x["world"]) for x in rec} == {(t, w) for t in ("watcher", "browser") for w in ("Windia", "Zenith")} and sum("via=browser" in u for u in sent) == 4)
one = scantest.run([], "1.0.0", NOW, lambda u, b, v: 0 if "via=browser" in u else 200); again = scantest.run(one, "1.0.0", NOW + 360, lambda *a: 200)
ok("one that failed is sent again at the next pass, the others wait their hour", [x["tool"] for x in again[4:]] == ["browser"] * 2 and len(scantest.run(again, "1.0.0", NOW + 720, lambda *a: 200)) == 6, again)
shut_ = []
for k in range(20): shut_ = scantest.run(shut_, "1.0.0", NOW + k * 360, lambda *a: 503)
ok("a door that stays closed: three quick tries, then hourly", len(shut_) == 4 * 4, len(shut_) / 4)
ok("not again within the hour, again after it", (len(scantest.run(rec, "1.0.0", NOW + 3000, lambda *a: 200)), len(scantest.run(rec, "1.0.0", NOW + 3400, lambda *a: 200))) == (4, 8))
os.environ.pop("SCAN_TEST", None); p = os.path.join(tempfile.mkdtemp(), "r.json"); scantest.main([p]); ok("off unless switched on", not os.path.exists(p))

# ---- scan watch: a healthy picture, then one fault at a time
def files(**kw):
    n, k = NOW, ("watcher", "browser")
    sc = lambda w, tag, t: {"inbox": tag, "who": "Partner" if tag == "main" else "Made-up", "at": iso(t), "rows": [{"s": w + str(i), "i": "Elixir", "p": 1, "q": 1, "t": int(t)} for i in range(8)]}
    f = {"stages": {"last": {"watcher|Zenith": {"arr": n - 300, "row": n - 400}}, "lost": {}, "moved": {}, "test": {a + w: [a, w, n - 3500] for a in k for w in ("Windia", "Zenith")}},
         "sent": [{"n": a + w, "tool": a, "world": w, "t": n - 3600, "code": 200} for a in k for w in ("Windia", "Zenith")],
         "tags": {"aaaa": "watcher", "main": "tool"}, "Windia": [sc("win", "main", n - 400)], "Zenith": [sc("zen", "main", n - 400), sc("zen", "aaaa", n - 400)],
         "streams": [{"by": "stream:x", "rows": [{"s": "zen1", "t": n - 3 * 3600}]}], "stream-worlds": {"at": iso(n - 600), "channels": {"stream:x": {"world": "Zenith"}}},
         "rejects": {}, "credits": {"generated": iso(n - 1800)}}
    for w in ("Windia", "Zenith"): f["summary-" + w] = {"at": (n - 300) * 1000, "kpi": {"last": (n - 400) * 1000}, "src": {"main": (n - 400) * 1000, "players": (n - 400) * 1000, "streams": (n - 3 * 3600) * 1000}}; f["public-" + w] = {"at": (n - 300) * 1000}
    f.update(kw); return f
steps = lambda f, **k: sorted(tuple(x["id"]) for x in scanwatch.report(f, NOW, **k)["steps"])
ok("a healthy picture has no failing step", steps(files()) == [], steps(files()))
g = files(); g["stages"]["last"] = {}; g["Zenith"], g["Windia"], g["streams"] = [], [], []
# as in the real files: the main feed comes in by the simple inbox like another program would, and only its shown name tells it apart
def only(who, **src):
    f = files(); f["stages"]["last"] = {}; rows = [{"s": "zen%d" % i, "i": "Elixir", "p": 1, "q": 1, "t": NOW - 3000} for i in range(8)]
    f["Zenith"] = [{"inbox": "main", "who": who, "at": iso(NOW - 3000), "rows": rows}]; f["summary-Zenith"]["src"] = dict({"main": 0, "players": 0, "streams": (NOW - 3 * 3600) * 1000}, **src)
    return [x["kinds"] for x in scanwatch.report(f, NOW)["steps"] if x["id"] == ["Zenith", "players", "board"]]
got = [only("Partner", main=(NOW - 3000) * 1000), only("Partner"), only("Made-up", players=(NOW - 3000) * 1000), only("Made-up")]
ok("the main feed is told by its shown name, not by the way it came in", got == [[], [["main"]], [], [["players"]]], got)
g = files(); g["stages"]["last"] = {}; g["Zenith"], g["Windia"], g["streams"] = [], [], []
# as in the real files: the main feed comes in by the simple inbox like another program would, and only its shown name tells it apart
g = files(); g["stages"]["last"] = {}; g["summary-Zenith"]["src"]["players"] = 0; g["Zenith"] = g["Zenith"][:1]; ok("the main feed is no player's scan, whatever way it came in", steps(g) == [], steps(g))
g = files(); g["stages"]["last"] = {}; g["Zenith"][0]["who"] = "Made-up"; g["summary-Zenith"]["src"]["main"] = 0; g["Zenith"] = g["Zenith"][:1]; ok("and another program's scans are not the main feed's", steps(g) == [], steps(g))
g = files(); g["stages"]["last"] = {}; g["Zenith"], g["Windia"], g["streams"] = [], [], []
ok("nobody scanning is not a failure", steps(g) == [], steps(g))
ok("but it is written down", scanwatch.report(g, NOW)["quiet_hours"]["Zenith"] == {"watcher": None, "browser": None})
def fault(name, want, change):
    f = files(); change(f); got = steps(f); ok("caught: " + name, got == sorted(want), got)
def code(c):
    def go(f): f["sent"][1]["code"] = c; f["sent"].insert(0, dict(f["sent"][1], n="before", t=f["sent"][1]["t"] - 400))
    return go
fault("the server refuses the test scan", [("Zenith", "watcher", "door")], code(403)); fault("the server can't be reached", [("Zenith", "watcher", "door")], code(0))
fault("one test scan that is lost on its way is not a closed door", [], lambda f: f["sent"][1].update(code=0))
fault("no test scan was sent for hours: one fault, not four", [("", "players", "unsent")], lambda f: [x.update(t=NOW - 4 * 3600) for x in f["sent"]])
fault("no test scan was ever sent", [("", "players", "unsent")], lambda f: f["sent"].clear()); fault("nor its record there", [("", "players", "unsent")], lambda f: f.update(sent=None))
fault("one kind of test scan stopped", [("", "players", "unsent")], lambda f: f["sent"].pop())
fault("a test scan never comes out", [("Zenith", "browser", "arrive")], lambda f: f["stages"]["test"].pop("browserZenith"))
fault("a test scan comes out in the other world", [("Zenith", "watcher", "swap")], lambda f: f["stages"]["test"].update(watcherZenith=["watcher", "Windia", NOW]))
lose = lambda n, t="watcher", known=1, w="", why="date": lambda f: f["stages"].update(lost={str(i): [NOW - 600, t, why, known, w] for i in range(n)})
fault("uploads nothing is kept from", [("", "watcher", "lost")], lose(3)); fault("one or two are written down, not an alarm", [], lose(2))
fault("in the world it was for, when that can be read", [("Zenith", "browser", "lost")], lose(3, "browser", w="Zenith"))
fault("first-time scanners whose whole uploads all fail have a line of their own", [("Zenith", "watcher", "new")], lose(3, known=0, w="Zenith")); fault("one or two of theirs are written down", [], lose(2, known=0, w="Zenith"))
fault("junk that isn't a whole, signed upload is written down, not an alarm", [], lose(9, known=0, why="signature")); fault("nor is what the partner or another program sends", [], lambda f: (lose(9, "main")(f), f["stages"]["lost"].update({"t%d" % i: [NOW - 600, "tool", "date", 1, ""] for i in range(9)})))
fault("posts the server turns away as junk are written down, not an alarm", [], lambda f: f.update(rejects={time.strftime("%Y-%m-%d", time.gmtime(NOW)): {"bad post": 40, "too big": 9}}))
f = files(); lose(9, known=0)(f); ok("(and they are)", scanwatch.report(f, NOW)["lost_from_strangers"] == {"watcher": {"": {"date": 9}}} and list(scanwatch.report(f, NOW)["lost_days"].values()) == [{"watcher|?|date|new": 9}])
fault("a kept scan missing from its world's list", [("Zenith", "watcher", "file")], lambda f: f["Zenith"].pop())
fault("prices that don't count the scans", [("Zenith", "players", "board")], lambda f: (f["summary-Zenith"].update(kpi={"last": (NOW - 9000) * 1000}), f["streams"].clear(), [r.update(t=NOW - 3000) for d in f["Zenith"] for r in d["rows"]]))
def unseen(k, own=0): return lambda f: f["summary-Zenith"]["src"].update({k: own and (NOW - own) * 1000})
def many(f, age=7200): f["streams"] = [{"by": "stream:x", "rows": [{"s": "only%d" % i, "i": "Elixir", "p": 5, "t": NOW - age} for i in range(8)]}]
fault("stream reads the prices leave out while they count newer scans of others", [("Zenith", "streams", "board")], lambda f: (many(f), unseen("streams")(f)))
fault("the same when older stream reads were counted", [("Zenith", "streams", "board")], lambda f: (many(f), unseen("streams", 9 * 3600)(f)))
fault("not when a later scan of the same shops is what the prices show", [], lambda f: (many(f, 7200), f["Zenith"][0]["rows"].extend(dict(r, t=NOW - 400) for r in f["streams"][0]["rows"]), unseen("streams")(f)))
fault("players' scans left out while the main ones are counted", [("Zenith", "players", "board")], lambda f: ([r.update(t=NOW - 3000, s="own" + r["s"]) for r in f["Zenith"][1]["rows"]], unseen("players")(f)))
f = files(); [f["summary-" + w].pop("src") for w in ("Windia", "Zenith")]; r = scanwatch.report(f, NOW)
ok("prices that don't say what they count: not known, not fine", {x["name"] for x in r["lines"] if x["state"] == "unknown"} == {"Windia player prices", "Zenith player prices", "Zenith stream reads"} and not [x for x in r["lines"] if "board" in x["fine"]], r["lines"])
def streams_left_out(f):
    f["Zenith"] = []; f["stages"]["last"] = {}; f["summary-Zenith"]["kpi"]["last"] = (NOW - 17 * 3600) * 1000; f["summary-Zenith"]["src"] = {"main": 0, "players": 0, "streams": 0}
fault("stream reads of one world that never reach its prices", [("Zenith", "streams", "board")], streams_left_out)
def flowing(f):      # new scans keep coming every minute, the prices stopped counting them 2 hours ago
    f["Zenith"] = [dict(d, rows=[dict(x, t=NOW - 60 * i) for i, x in enumerate(d["rows"] * 20)]) for d in f["Zenith"]]; f["streams"].clear(); f["summary-Zenith"]["kpi"]["last"] = (NOW - 7200) * 1000
fault("prices that stopped counting scans while new ones keep coming", [("Zenith", "players", "board")], flowing)
fault("reads under 45 minutes old may still be on their way", [], lambda f: (f["summary-Zenith"].update(kpi={"last": (NOW - 2600) * 1000}), f["streams"].clear()))
def reads(age): return lambda f: (f.update(Zenith=[], streams=[{"by": "stream:x", "rows": [{"s": "zen1", "t": NOW - age}, {"s": "zen2", "t": NOW - 60}]}]), f["stages"].update(last={}), f["summary-Zenith"]["kpi"].update(last=(NOW - 5 * 3600) * 1000))
fault("stream reads may wait 90 minutes for the prices", [], reads(100 * 60)); fault("not longer", [("Zenith", "streams", "board")], reads(110 * 60))
fault("a public copy older than the prices", [("Zenith", "players", "public")], lambda f: f["public-Zenith"].update(at=(NOW - 7200) * 1000))
fault("prices that were never built", [("Zenith", "players", "public")], lambda f: f.update({"public-Zenith": None}))
fault("an old list of stream worlds", [(w, "streams", "placed") for w in ("Windia", "Zenith")], lambda f: f["stream-worlds"].update(at=iso(NOW - 11 * 3600)))
fault("uploads turned away", [("", "players", "refused")], lambda f: f.update(rejects={time.strftime("%Y-%m-%d", time.gmtime(NOW)): {"not stored: watcher": 2, "not stored: browser": 2, "simple: bad": 90}}))
fault("credits not worked out", [("", "players", "credit")], lambda f: f["credits"].update(generated=iso(NOW - 5 * 3600))); fault("no credits at all", [("", "players", "credit")], lambda f: f.update(credits=None))
def swapped(f): f["Zenith"][1]["rows"] = [{"s": "win%d" % i, "i": "Elixir", "p": 1, "q": 1, "t": NOW - 400} for i in range(6)]
fault("a scanner filed under the wrong world", [("Zenith", "watcher", "world")], swapped)
f = files(); code(403)(f); a = scanwatch.report(f, NOW - 1800); b = scanwatch.report(f, NOW, a)
ok("sure only the second time in a row", (a["steps"][0]["sure"], b["steps"][0]["sure"]) == (False, True) and b["steps"][0]["since"] == NOW - 1800)
ok("the report names no scanner or seller", not re.search("aaaa|zen1|stream:x", json.dumps(b)), b)

# ---- recovery: a failure is over only when the step is seen working
state = lambda rep: {x["name"]: x["state"] for x in rep["lines"] if x["state"] != "ok"}
ok("nine lines, each with its state", len(b["lines"]) == 9 and state(b) == {"Zenith FM Watcher scans": "bad"} and state(a) == {}, b["lines"])
c = scanwatch.report(files(), NOW + 1800, b); ok("seen working: over, and when is written down", state(c) == {} and [(x["id"], x["name"], x["seen"], x["until"]) for x in c["ended"]] == [(["Zenith", "watcher", "door"], "Zenith FM Watcher scans", True, NOW + 1800)], c["ended"])
def twice(change, then, later=1800, gap=1800):
    f = files(); change(f); first = scanwatch.report(f, NOW, scanwatch.report(f, NOW - gap)); g = files(); then(g); return first, scanwatch.report(g, NOW + later if later > 1800 else NOW, first)
def shut(f): f.update(sent=None, stages=None, streams=None, credits=None, rejects=None, Windia=None, Zenith=None, **{k + w: None for k in ("summary-", "public-") for w in ("Windia", "Zenith")})
for name, change in (("door", code(403)), ("lost", lose(3, w="Zenith")), ("new", lose(3, known=0, w="Zenith")), ("board", flowing), ("public", lambda f: f["public-Zenith"].update(at=(NOW - 7200) * 1000)), ("file", lambda f: f["Zenith"].pop()), ("world", swapped),
                     ("placed", lambda f: f["stream-worlds"].update(at=iso(NOW - 11 * 3600))), ("refused", lambda f: f.update(rejects={time.strftime("%Y-%m-%d", time.gmtime(NOW - 1800)): {"not stored: watcher": 4}}))):
    one, two = twice(change, shut); was = {tuple(x["id"]) for x in one["steps"] if x["sure"]}; held = {tuple(x["id"]) for x in two["steps"] if x.get("held")}
    ok("no all-clear while it can't be judged: " + name, was and was <= held and not two["ended"], (was, two["steps"], two["ended"]))
    one, two = twice(change, lambda f: [x.update(arr=NOW + 60) for x in f["stages"]["last"].values()]); ok("an all-clear when it is seen working: " + name, {tuple(x["id"]) for x in two["ended"]} == was and not two["steps"], (two["steps"], two["ended"]))
one, two = twice(flowing, lambda f: (f.update(Zenith=[], streams=[]), f["stages"].update(last={}))); ok("prices that failed, then no scans at all: not over, not known", state(two) == {"Zenith player prices": "unknown"}, two["lines"])
one, two = twice(swapped, lambda f: f["Zenith"].pop()); ok("a test scan that works never ends a real scanner's failure", state(two).get("Zenith FM Watcher scans") in ("bad", "unknown") and not [x for x in two["ended"] if x["id"][2] == "world"], two["lines"])
one, two = twice(code(403), lambda f: [x.update(t=x["t"] + 5 * 3600) for x in f["sent"]] and f["stages"]["test"].update({k: v[:2] + [v[2] + 5 * 3600] for k, v in f["stages"]["test"].items()}), later=5 * 3600)
ok("a pump that stood still for 5 hours forgets no failure", {tuple(x["id"]) for x in two["ended"]} >= {("Zenith", "watcher", "door")}, two["ended"])
f = files(); f["sent"] = None; d = scanwatch.report(f, NOW, scanwatch.report(f, NOW - 1800)); ok("no test scan: the four lines it stands behind are not known, not fine", state(d) == {"Scan uploads": "bad", **{w + n: "unknown" for w in ("Windia", "Zenith") for n in (" FM Watcher scans", " browser scans")}}, d["lines"])
f = files(); f["public-Zenith"]["at"] = (NOW - 7200) * 1000; one = scanwatch.report(f, NOW, scanwatch.report(f, NOW - 1800)); shut(f); x = scanwatch.report(f, NOW + 16 * DAY, one); ok("after 15 days nothing is left to judge it by: closed, and marked as not seen working", [e["seen"] for e in x["ended"]] == [False], x["ended"])
# silence is not recovery: the same failing player stops, and nothing more arrives
def later(hours, change, keep=None, last=None):
    """The reports every half hour after the failure, with the healthy rest of the picture moving on."""
    global NOW; begun, prev, out = NOW, None, []
    f0 = files(); change(f0); lost0, rej = f0["stages"]["lost"], f0["rejects"]
    try:
        for k in range(int(hours * 2) + 1):
            NOW = begun + k * 1800; f = files(); f["stages"]["lost"] = lost0 if keep is None or k < keep else {}; f["rejects"] = rej if keep is None or k < keep else {}
            f["stages"]["last"] = (last(k) if last else None) or {"watcher|Zenith": {"arr": begun - 900, "row": begun - 1000}}
            f["Zenith"][1]["rows"] = [dict(r, t=begun - 1000) for r in f["Zenith"][1]["rows"]]
            prev = scanwatch.report(f, NOW, prev); out.append(prev)
    finally: NOW = begun
    return out
ended = lambda out, step: [(k, e["seen"]) for k, r in enumerate(out) for e in r["ended"] if e["id"][2] == step][:1]
for name, change, step in (("a known player's", lose(3, w="Zenith"), "lost"), ("a first-time player's", lose(3, known=0, w="Zenith"), "new")):
    out = later(60, change); x = [l for l in out[-1]["lines"] if l["name"] == "Zenith FM Watcher scans"][0]
    ok("%s uploads failed, then nothing for 60 hours: still open, never fixed" % name, step in out[1]["lines"][4]["why"] + [w for l in out[1]["lines"] for w in l["why"]] and not ended(out, step) and step in x["held"] and step not in x["fine"], x)
    out = later(60, change, keep=60); ok("nor when the failed ones are no longer on file", not ended(out, step), out[-1]["ended"][:2])
    out = later(60, change, last=lambda k: {"watcher|Zenith": {"arr": NOW - 60, "row": NOW - 90}} if k >= 54 else None); ok("over once a newer upload was kept", ended(out, step) == [(54, True)], ended(out, step))
    out = later(60, change, last=lambda k: {"browser|Zenith": {"arr": NOW - 60, "row": NOW - 90}, "watcher|Windia": {"arr": NOW - 60, "row": NOW - 90}}); ok("another tool's or world's uploads don't end it", not ended(out, step), ended(out, step))
out = later(96, lambda f: f.update(rejects={time.strftime("%Y-%m-%d", time.gmtime(NOW)): {"not stored: watcher": 4}})); ok("uploads the server couldn't store, then none at all: still open", not ended(out, "refused") and "refused" in {x["id"][2] for x in out[-1]["steps"]}, ended(out, "refused"))
out = later(96, lambda f: f.update(rejects={time.strftime("%Y-%m-%d", time.gmtime(NOW)): {"not stored: watcher": 4}}), last=lambda k: {"main|Windia": {"arr": NOW - 60, "row": NOW - 90}} if k >= 20 else None); ok("over once one was stored after it", [s for _, s in ended(out, "refused")] == [True], ended(out, "refused"))
# "Scan uploads" stands for both tools: after a lost report, the browser's success says nothing of FM Watcher's failure
f = files(); lose(3)(f); f["stages"]["last"] = {"browser|Zenith": {"arr": NOW - 60, "row": NOW - 90}}; r = scanwatch.report(f, NOW, None); x = [l for l in r["lines"] if l["name"] == "Scan uploads"][0]
ok("one tool's success never counts the other's failure as fine", "lost" not in x["fine"] and x["state"] == "ok", x)
# the prices leave out players' scans, then the player stops and only the main scans go on being counted
f = files(); [r.update(t=NOW - 6000, s="own" + r["s"]) for r in f["Zenith"][1]["rows"]]; unseen("players")(f); f["stages"]["last"] = {}; one = scanwatch.report(f, NOW, scanwatch.report(f, NOW - 1800)); f = files(); f["Zenith"].pop(); f["stages"]["last"] = {}; two = scanwatch.report(f, NOW, one)
ok("main scans that are counted don't end a failure of the players' scans", not two["ended"] and [x.get("kinds") for x in two["steps"]] == [["players"]], two["steps"])
# a second failure while the first is still going on
f = files(); code(403)(f); one = scanwatch.report(f, NOW, scanwatch.report(f, NOW - 1800)); f["public-Windia"]["at"] = (NOW - 7200) * 1000; two = scanwatch.report(f, NOW + 1, scanwatch.report(f, NOW, one))
ok("a second failure shows beside the first", state(two) == {"Zenith FM Watcher scans": "bad", "Windia player prices": "bad"}, two["lines"])
lost = lambda rep, n: [x for x in rep["lines"] if x["name"] == n][0]
f = files(); flowing(f); again = scanwatch.report(f, NOW + 1800, None); x = lost(again, "Zenith player prices")
ok("the last report is lost and it still fails: not failing yet, and not said to work", x["state"] == "ok" and "board" not in x["fine"] + x["why"], x)
f = files(); x = lost(scanwatch.report(f, NOW, None), "Zenith player prices"); ok("prices that count the scans: said to work", "board" in x["fine"], x)

# ---- off until it is switched on, and private
pump = open(os.path.join(ROOT, ".github", "workflows", "pump.yml"), encoding="utf-8").read()
guard, end = pump.find("            if [ -f $T/scanwatch.on ]; then"), pump.find("            # after the board: the hour-by-hour pulse")
ok("the pump runs the check and the test scan only behind the switch", 0 <= guard < end and not [x for x in (pump[:guard] + pump[end:]).splitlines() if re.search(r"scan(test|watch)\.py", x) and not x.strip().startswith("#")], (guard, end))
if not 0 <= guard < end: print("%d failed" % len(fails)); sys.exit(1)
part = pump[guard:end]
ok("nothing else starts it", pump.count("scantest.py") == 2 and part.count("scantest.py") == 1)
# switched on for a stretch of time, and over by itself
sw = os.path.join(tempfile.mkdtemp(), "scanwatch.on"); T0 = 1798909200; DAY7 = 7 * 86400
def during(text, *at):
    open(sw, "w").write(text); return [scanstages.running(t, sw) for t in at]
ok("runs from its start to its end, not a moment longer", during("2027-01-02T17:00Z 2027-01-09T17:00Z\n", T0 - 1, T0, T0 + DAY7 - 1, T0 + DAY7) == [False, True, True, False])
ok("a file that doesn't say when, or no file: off", not any(during(x, T0 + 60)[0] for x in ("", "on", "2027-01-02T17:00Z", "2027-01-02 2027-01-09", "2027-01-09T17:00Z 2027-01-02T17:00Z")) and not scanstages.running(T0 + 60, sw + ".none"))
real_on = os.path.join(ROOT, "tools", "scanwatch.on")
if os.path.exists(real_on):
    a_, b_ = (time.mktime(time.strptime(x, "%Y-%m-%dT%H:%MZ")) for x in open(real_on).read().split()); ok("the run is seven days, no more", round(b_ - a_) == DAY7, b_ - a_)
def run(on, report=None):
    d = tempfile.mkdtemp(); os.makedirs(d + "/data"); os.makedirs(d + "/t"); os.makedirs(d + "/bin")
    for x in ("scanwatch.py", "scantest.py", "scanstages.py", "statefile.py"): open(d + "/t/" + x, "w").write(open(os.path.join(ROOT, "tools", x), encoding="utf-8").read())
    if on: open(d + "/t/scanwatch.on", "w").write(" ".join(time.strftime("%Y-%m-%dT%H:%MZ", time.gmtime(time.time() + k)) for k in on))
    if report: json.dump(report, open(d + "/data/scan-stages.json", "w"))
    open(d + "/bin/python3", "w").write('#!/bin/sh\ncase "$1" in *scantest.py) echo "$SCAN_TEST" > %s/sent;; *) exec %s "$@";; esac\n' % (d, sys.executable)); os.chmod(d + "/bin/python3", 0o755)
    p = subprocess.run(["bash", "-e", "-c", "git init -q; T=%s/t; n=5; for i in 1; do\n%s\ndone" % (d, part)], cwd=d, env=dict(os.environ, PATH=d + "/bin:" + os.environ["PATH"]), capture_output=True, text=True); assert p.returncode == 0, p.stderr
    return os.path.exists(d + "/sent"), scanwatch.load(d + "/data/scan-stages.json")
ok("merged, not switched on: no test scan, no report", run(False) == (False, None), run(False))
s, rep = run((-3600, 3600)); ok("switched on: both", s and rep and len(rep["lines"]) == 9, rep)
s, rep = run((-7200, -3600), {"at": NOW, "steps": [], "mine": 1}); ok("over: no new report, and the last one stays", rep == {"at": NOW, "steps": [], "mine": 1}, rep)
s, rep = run(False, {"at": NOW, "steps": []}); ok("switched off again: says so in the report", not s and rep and rep.get("off") is True, rep)
pub = "".join(open(os.path.join(ROOT, *p), encoding="utf-8").read() for p in (("tools", "watchdog.py"), ("tools", "archivewatch.py")))
ok("nothing of it goes into the public status", "scan-stages" not in pub and "scanwatch" not in pub)
# what the pump copies to the public branch never includes the two private files
ok("nor to the public branch", not re.search(r"scan-(stages|test)\.json", pump.replace(part, "")))
# job logs are public: the same words whether everything works or not, and no data when a file is broken
def said(fn, *a):
    out = io.StringIO()
    with contextlib.redirect_stdout(out): fn(*a)
    return out.getvalue()
d = tempfile.mkdtemp(); os.environ["SCAN_TEST"] = "1"; real_run, lines_ = scantest.run, []
for code in (200, 503):
    scantest.run = lambda rec, ver, code=code: real_run([], ver, NOW, lambda *a: code); lines_.append(said(scantest.main, [d + "/scan-test.json"]))
scantest.run = real_run; os.environ.pop("SCAN_TEST"); ok("the log doesn't tell a refused test scan from a stored one", lines_ == ["scan test: done\n"] * 2 and {x["code"] for x in json.load(open(d + "/scan-test.json"))} == {503}, lines_)
real_report, lines_ = scanwatch.report, []
for n in (0, 3):
    scanwatch.report = lambda *a, n=n: {"steps": [{"sure": True}] * n}; lines_.append(said(scanwatch.main, [d, d + "/r.json"]))
scanwatch.report = real_report; ok("nor a failing step from none", lines_ == ["scan watch: done\n"] * 2, lines_)
json.dump({"Secret word": 1}, open(d + "/r.json", "w")); json.dump("Secret word", open(d + "/inbox.json", "w")); json.dump(["Secret word"], open(d + "/inbox_state.json", "w"))
def script(name, when, *a):        # the real script beside a switch of its own. scantest.py only ever with a time that is over: else it would send
    t = tempfile.mkdtemp()
    for x in ("scanwatch.py", "scantest.py", "scanstages.py", "statefile.py"): open(t + "/" + x, "w").write(open(os.path.join(ROOT, "tools", x), encoding="utf-8").read())
    open(t + "/scanwatch.on", "w").write(" ".join(time.strftime("%Y-%m-%dT%H:%MZ", time.gmtime(time.time() + k)) for k in when))
    return subprocess.run([sys.executable, t + "/" + name, *a], capture_output=True, text=True, env=dict(os.environ, SCAN_TEST="1"))
r = script("scantest.py", (-7200, -3600), d + "/over.json"); ok("over: no test scan either", r.stdout == "scan test: off\n" and not os.path.exists(d + "/over.json"), (r.stdout, r.stderr[-200:]))
r = script("scanwatch.py", (-3600, 3600), d, d + "/r.json")
ok("a broken file: only the kind of error", r.returncode == 0 and re.fullmatch(r"scan watch: (done|could not run \(\w+\))\n", r.stdout) and not r.stderr, (r.stdout, r.stderr[-300:]))
# the counts of uploads the server couldn't store come from a private file of their own. Until something writes it, that step says nothing
d = tempfile.mkdtemp(); f = files(); f["rejects"] = scanwatch.read(d)["rejects"]; r = scanwatch.report(f, NOW, scanwatch.report(f, NOW - 1800))
ok("no such counts: neither failing nor said to work", f["rejects"] is None and not [x for x in r["lines"] if "refused" in x["why"] + x["held"] + x["fine"]], r["lines"])
json.dump({"days": {"2026-12-24": {"not stored: watcher": 4}}}, open(d + "/turned-away.json", "w")); ok("and they are read once they are there", scanwatch.read(d)["rejects"] == {"2026-12-24": {"not stored: watcher": 4}})
ok("that file isn't copied to the public branch", "turned-away" not in pump)
js = open(os.path.join(ROOT, "worker", "src", "scanalert.js"), encoding="utf-8").read()
ok("every step has its words for the owner", set(re.findall(r"^  (\w+): \"", js, re.M)) == set(scanwatch.STEPS), re.findall(r"^  (\w+): \"", js, re.M))
print("%d failed" % len(fails)); sys.exit(1 if fails else 0)
