"""Players' scans go missing while the main feed runs perfectly in both worlds: is it noticed?

Separate from tests/scan-watch.py on purpose: no made-up report files. Every upload here goes through the pump's own reader
(tools/inbox.py), the files are written the way the pump writes them, and the check (tools/scanwatch.py) reads them from disk.
Only the price build is stood in for: its "newest row counted" times are worked out from the same files. In every case below the
main feed is fresh in both worlds, so a check that looks at the feed alone, or at all scans together, passes them all.
Made-up scanners, sellers and prices only, no network."""
import base64, contextlib, datetime, hashlib, hmac, io, json, os, sys, tempfile, time, types, urllib.parse, zlib
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); sys.path.insert(0, os.path.join(ROOT, "tools"))
import inbox, scantest, scanwatch, statefile
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:500]))
    if not c: fails.append(n)
NOW = int(time.time()); DAY = 86400; WORLDS = ("Windia", "Zenith")
iso = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(timespec="seconds")
FEED, PLAYER, BROWSER = "fe" * 8, "12" * 8, "34" * 8
inbox.INBOX_KEY = "made-up"
inbox.SHOW_AS = {hashlib.sha256(("clubfm-show-as:" + inbox.hid(FEED)).encode()).hexdigest(): "Partner"}       # the made-up main feed, told as the real one is

class Clock(datetime.datetime):
    """The reader's clock, set back for the earlier passes of a case."""
    @classmethod
    def now(cls, tz=None): return cls.fromtimestamp(time.time(), tz)
inbox.datetime = types.SimpleNamespace(datetime=Clock, date=datetime.date, timedelta=datetime.timedelta, timezone=datetime.timezone)

def upload(sid, world, shops, arr, read=None, browser=False, feed=False, bad=False, **row):
    """One signed upload, as the server stores it. shops: [(seller, how many listings)]; row: fields every listing gets."""
    t = int(read or arr - 20); seq = arr * 1000 + upload.n % 1000; upload.n += 1; key = hashlib.sha256(sid.encode()).hexdigest()
    rows = [{"i": "Elixir", "p": 4000 + k, "q": 1, "s": s, "r": "FM1", "c": 1, "t": t, "_o": k, **({"w": world} if world != "Windia" else {}), **row} for s, n in shops for k in range(n)]
    z = base64.b64encode(zlib.compress(json.dumps([{"at": iso(t), "src": "watcher-shop", "rows": rows}]).encode())).decode()
    sig = hmac.new(bytes.fromhex(key), ("%s|%s|0|1|%s" % (sid, seq, z)).encode(), "sha256").hexdigest()
    m = {"v": 3, "id": sid, "nm": "", "ign": "", "ver": "simple.2" if feed else "2026.12.3.1", "fp": [0, 0], "seq": seq, "k": 0, "n": 1, "z": z, "sig": "0" * 64 if bad else sig, "reg": key}
    if browser: m["via"] = "b"
    return [iso(arr), json.dumps(m)]
upload.n = 0
def feed(now):
    """The main feed, healthy: 40 shops in each world, a new round every 10 minutes for 3 hours, the last one a minute ago."""
    return [upload(FEED, w, [("%sshop%d" % (w.lower()[:3], i), 3) for i in range(40)], now - 60 - k * 600, feed=True) for k in range(18) for w in WORLDS]
def door(now, answer=lambda tool, world: 200, lose=lambda tool, world: False):
    """The hourly test scans: what was sent and answered, and the uploads the server then stored."""
    rec, out = [], []
    for ago in (7000, 3500):
        for tool in ("watcher", "browser"):
            for w in WORLDS:
                n, code = "%s%s%d" % (tool[0], w[0].lower(), ago), answer(tool, w); rec.append({"n": n, "tool": tool, "world": w, "t": now - ago, "code": code})
                if code != 200 or lose(tool, w): continue
                for b in scantest.upload(n, w, "2026.12.3.1", now - ago + len(rec) / 100):
                    m = json.loads(urllib.parse.parse_qs(b.decode())["m"][0])
                    if tool == "browser": m["via"] = "b"
                    out.append([iso(now - ago), json.dumps(m)])
    return rec, out

class Pump:
    """The pump's folder and state. go() is one pass and one look by the check."""
    def __init__(self): self.d, self.state = tempfile.mkdtemp(), {"slots0_cleaned": 1, "ids": {}}
    def go(self, posts, now, rec, counted=lambda w, who: True, drop=lambda w, d: False):
        w_ = lambda n, x: json.dump(x, open(os.path.join(self.d, n + ".json"), "w", encoding="utf-8"))
        real, time.time = time.time, lambda: now
        try:
            inbox.STG.sent = {x["n"] for x in rec}; self.state = inbox.merge(self.state, posts); statefile.save(os.path.join(self.d, "inbox_state.json"), self.state)
            docs = {w: [x for x in inbox.publish(self.state, None if w == "Windia" else w) if not drop(w, x)] for w in WORLDS}
        finally: time.time = real
        newest = lambda w, main: max([r["t"] for x in docs[w] if (x["who"] == "Partner") == main for r in x["rows"] if not r.get("so")] or [0]) * 1000
        for w, f, s in (("Windia", "inbox", "summary"), ("Zenith", "inbox-zenith", "summary-zenith")):
            w_(f, docs[w]); src = {"main": newest(w, True), "players": newest(w, False) if counted(w, "players") else 0, "streams": 0}
            w_(s, {"at": now * 1000, "kpi": {"last": max(src.values())}, "src": src}); w_(s + "-public", {"at": now * 1000})
            self.feed_age = max(getattr(self, "feed_age", 0) if w != "Windia" else 0, now - max([r["t"] for x in docs[w] if x["who"] == "Partner" for r in x["rows"]] or [0]))
            self.counted = min(getattr(self, "counted", now * 1000) if w != "Windia" else now * 1000, src["main"])      # the prices count the main feed throughout
        w_("scan-test", rec); w_("streams", []); w_("stream-worlds", {"at": iso(now), "channels": {}}); w_("credits", {"generated": iso(now)}); w_("turned-away", {"days": {}})
        with contextlib.redirect_stdout(io.StringIO()): self.r = scanwatch.main([self.d, os.path.join(self.d, "report.json")], now)
        return {x["name"]: x["why"] for x in self.r["lines"] if x["why"]}

def twice(posts, sent=None, **kw):
    """Two looks 30 minutes apart, as the check needs to be sure. posts(now): what players sent by then."""
    p = Pump()
    for now in (NOW - 1800, NOW):
        rec, tests = (sent or door)(now); told = p.go(feed(now) + tests + posts(now), now, rec, **kw); fresh.append(p.feed_age)
        looks.append(p.counted > (now - 600) * 1000 and all((p.r["worlds"][w]["tool"]["newest_in_file"] or 0) > now - 600 for w in WORLDS))
    return told, p
fresh, looks = [], []
shop = lambda now, world="Zenith", sid=PLAYER, **kw: upload(sid, world, [("own%d" % i, 2) for i in range(6)], now - 3200, **kw)

# ---- nothing wrong
told, p = twice(lambda now: [shop(now), shop(now, "Windia", BROWSER, browser=True)]); ok("scans that arrive and are counted: nothing to tell", told == {} and p.r["worlds"]["Zenith"]["watcher"]["arrived"] and p.r["worlds"]["Windia"]["browser"]["arrived"], (told, p.r["steps"]))
told, p = twice(lambda now: []); q = p.r["quiet_hours"]
ok("no player scans at all, and the way is open: written down for each world and tool, not an alarm", told == {} and q == {w: {"watcher": None, "browser": None} for w in WORLDS} and all("arrive" in x["fine"] for x in p.r["lines"] if x["name"].endswith((" FM Watcher scans", " browser scans"))), (told, q, p.r["lines"]))
told, p = twice(lambda now: [shop(NOW - 1800 - 30 * 3600)]); ok("and how long it has been quiet", told == {} and 30 < (p.r["quiet_hours"]["Zenith"]["watcher"] or 0) < 33 and p.r["quiet_hours"]["Windia"]["watcher"] is None, (told, p.r["quiet_hours"]))

# ---- players' scans go missing, one place at a time, in each world and for each tool
for w in WORLDS:
    for tool, sid, name in (("watcher", PLAYER, " FM Watcher scans"), ("browser", BROWSER, " browser scans")):
        b, at = tool == "browser", "%s, %s: " % (w, tool); me = lambda t, x: (t, x) == (tool, w)
        told, _ = twice(lambda now: [], lambda now: door(now, lambda t, x: 503 if me(t, x) else 200)); ok(at + "the server refuses them", told == {w + name: ["door"]}, told)
        told, _ = twice(lambda now: [], lambda now: door(now, lose=me)); ok(at + "the server says yes and they never come out", told == {w + name: ["arrive"]}, told)
        before = lambda now: [upload(sid, w, [("own1", 2)], NOW - 2 * DAY, browser=b)]
        told, _ = twice(lambda now: before(now) + [upload(sid, w, [("own1", 2)], now - 3000 - i, read=now - 20 * DAY, browser=b) for i in range(3)]); ok(at + "stored, and nothing could be kept from them", told == {w + name: ["lost"]}, told)
        told, _ = twice(lambda now: before(now) + [upload(sid, w, [("own1", 2)], now - 3000 - i, browser=b, bad=True) for i in range(3)]); ok(at + "stored with a broken signature", len(told) == 1 and list(told.values()) == [["lost"]], told)
        told, _ = twice(lambda now: [shop(now, w, sid, browser=b)], drop=lambda x, d: x == w and d["who"] != "Partner"); ok(at + "kept, and missing from the world's list", told.get(w + name) == ["file"] and len(told) == 1, told)
        told, _ = twice(lambda now: [shop(now, w, sid, browser=b)], counted=lambda x, who: x != w); ok(at + "in the list, and the prices leave them out", told == {w + " player prices": ["board"]}, told)
other = [("winshop%d" % i, 2) for i in range(8)]
told, _ = twice(lambda now: [upload(PLAYER, "Zenith", other, now - 3200)]); ok("Windia's shops filed under Zenith", told == {"Zenith FM Watcher scans": ["world"]}, told)
# a scan that lost its world's name on the way: the pump keeps it out of Windia's list, and nothing went missing.
# A scan of Windia's own that is really missing is still told, also when it is older
lost_name = lambda now: [shop(now), upload(PLAYER, "Windia", [("own%d" % i, 2) for i in range(6)], now - 3000)]
told, p = twice(lost_name); ok("a Zenith scan sent again without its world's name: kept out of Windia, nothing to tell", told == {} and p.r["worlds"]["Windia"]["watcher"]["newest_kept"] and not p.r["worlds"]["Windia"]["watcher"]["newest_in_file"], (told, p.r["worlds"]["Windia"]))
real = lambda now, sid="56" * 8: upload(sid, "Windia", [("win%d" % i, 2) for i in range(6)], now - 3100)
told, _ = twice(lambda now: lost_name(now) + [real(now)]); ok("the same, beside another player's Windia scan that is in the list", told == {}, told)
for who in ("56" * 8, PLAYER):
    told, _ = twice(lambda now: lost_name(now) + [real(now, who)], drop=lambda x, d: x == "Windia" and d["who"] != "Partner"); ok("the same, and %s Windia scan really is missing" % ("the same player's" if who == PLAYER else "another player's"), told == {"Windia FM Watcher scans": ["file"]}, told)
told, _ = twice(lambda now: [shop(now, sid=BROWSER, browser=True), shop(now, "Windia")], drop=lambda x, d: x == "Windia" and d["who"] != "Partner"); ok("two scanners read the same shop in two worlds, and Windia's is missing", told == {"Windia FM Watcher scans": ["file"]}, told)
told, _ = twice(lambda now: [upload(PLAYER, "Zenith", [("own%d" % i, 2) for i in range(6)], NOW - 3 * DAY), shop(now, "Windia")], drop=lambda x, d: x == "Windia" and d["who"] != "Partner"); ok("a shop read in the other world three days earlier explains nothing", told == {"Windia FM Watcher scans": ["file"]}, told)
# told by the pump's own rule and nothing wider: the same title, or without one the same room, channel, item and price
for name, zen, win, put in (("the same shop title in another room", {"sh": "pots here", "r": "FM7"}, {"sh": "pots here"}, True), ("no title, and another room and channel", {"r": "FM7", "c": 9}, {}, False),
                            ("another shop title", {"sh": "zen shop"}, {"sh": "win shop"}, False), ("one titled, one not", {}, {"sh": "win shop"}, False), ("another price", {"p": 9999}, {}, False), ("the same title over another seller", {"s": "own2", "sh": "pots here"}, {"sh": "pots here"}, False)):
    both = lambda now: [upload(PLAYER, "Zenith", [("own1", 1)], now - 3300, **zen), upload(PLAYER, "Windia", [("own1", 1)], now - 3000, **win)]
    kept, p = twice(both); out = not p.r["worlds"]["Windia"]["watcher"]["newest_in_file"]; told, _ = twice(both, drop=lambda x, d: x == "Windia" and d["who"] != "Partner")
    ok("one scanner, a shop in both worlds, %s: %s" % (name, "put in Zenith by the pump, nothing to tell" if put else "Windia's scan is in its list, and told when it is missing"), kept == {} and out == put and told == ({} if put else {"Windia FM Watcher scans": ["file"]}), (kept, out, told))
told, _ = twice(lambda now: [], lambda now: ([], [])); ok("nothing proves the way is open: no test scan goes out", told == {"Scan uploads": ["unsent"]}, told)

# ---- the main feed can't end it, only a player's own scan of that tool and world can
p = Pump(); told, seen = [], []
for k in range(16):
    now = NOW - (15 - k) * 2 * 3600; rec, tests = door(now); posts = feed(now) + tests + [upload(PLAYER, "Zenith", [("own1", 2)], NOW - 3 * DAY)]
    if k < 2: posts += [upload(PLAYER, "Zenith", [("own1", 2)], now - 300 - i, read=now - 20 * DAY) for i in range(3)]
    if k == 15: posts += [upload(PLAYER, "Zenith", [("own1", 2)], now - 200)]
    told.append(p.go(posts, now, rec)); fresh.append(p.feed_age); seen.append([x["seen"] for x in p.r["ended"] if x["id"] == ["Zenith", "watcher", "lost"]])
    held = [x["held"] for x in p.r["lines"] if x["name"] == "Zenith FM Watcher scans"][0]
    if k == 14: ok("28 hours of a perfect main feed and of test scans that pass don't end it", told[1] == {"Zenith FM Watcher scans": ["lost"]} and held == ["lost"] and not any(seen), (told, held, seen))
ok("a player's scan that is kept does", seen[15] == [True] and not told[15], (seen, told[15]))

ok("in every case the main feed was fresh in both worlds, so nothing but this check would have noticed", max(fresh) <= 300 and all(looks), (max(fresh), looks))
print("%d failed" % len(fails)); sys.exit(1 if fails else 0)
