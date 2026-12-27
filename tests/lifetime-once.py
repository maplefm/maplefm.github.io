"""The front page's totals count a scan once, whatever name it stands under (Dec 27 2026).

The totals' ledger kept a row for every name a scanner or a stream ever had, with the same days in each, so sales, shops
and listings were counted twice. Every name and tag here is made up; the ladder name comes from data/pay.json."""
import datetime, json, os, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails.append(n)

NOON = datetime.datetime.now(datetime.timezone.utc).replace(hour=17, minute=0, second=0, microsecond=0) - datetime.timedelta(days=6)
def day(n): return (NOON + datetime.timedelta(days=n)).date().isoformat()
def doc(n, sold, tag="", who="", by=""):
    """One upload: `sold` sales in `sold` shops, so sales, shops and listings are the same number."""
    at = NOON + datetime.timedelta(days=n)
    d = {"at": at.isoformat(), "src": "watcher-shop", "rows": [{"s": "Shop%s%d" % (tag or by, k), "i": "Red Potion", "p": 100 + k, "q": 1, "so": 1, "c": 1, "r": "FM1", "t": int(at.timestamp())} for k in range(sold)]}
    if tag: d.update(inbox=tag, who=who)
    if by: d["by"] = by
    return d

class Place:
    """The archive's data folder with a totals' ledger as it stands today: {name: {day: [sales, shops, listings]}} per world."""
    def __init__(s, windia=None, zenith=None, names=None, now=None, stream=(), ladder=None):
        s.d = tempfile.mkdtemp()
        s.put("life.json", {"v": 1, "tz": "America/New_York", "who": windia or {}, "zen": {"who": zenith or {}, "hours": []}, "items": [], "hours": []})
        s.put("ranks.json", {"who": {}, "stream": list(stream), "as": ladder or {}})
        if names: s.put("ranks-names.json", names)
        os.makedirs(os.path.join(s.d, "inbox_state", "ids"))
        for tag, nm in (now or {}).items(): s.put("inbox_state/ids/%s0000.json" % tag, {"sid": tag + "0000", "me": {"nm": nm}})
    def put(s, f, j): json.dump(j, open(os.path.join(s.d, f), "w"))
    def run(s, inbox=(), zenith=(), streams=()):
        """The public totals, [sales, shops, listings] for Windia and for Zenith."""
        s.put("inbox.json", list(inbox)); s.put("inbox-zenith.json", list(zenith)); s.put("streams.json", list(streams))
        p = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "lifetime.py"), s.d, os.path.join(s.d, "life.json"), os.path.join(s.d, "pub.json")], capture_output=True, text=True, timeout=60)
        if p.returncode: ok("lifetime.py runs", False, p.stderr[-300:]); return None
        s.log = p.stdout + p.stderr; s.pub = json.load(open(os.path.join(s.d, "pub.json"))); s.led = json.load(open(os.path.join(s.d, "life.json")))
        return [[w[k] for k in ("sales", "shops", "listings")] for w in (s.pub, s.pub["zenith"])]
one = lambda n: [n, n, n]
NONE = one(0)

# 1. a corrected name, in each world
for w in (0, 1):
    f = ("inbox", "zenith")[w]; two = lambda n: [one(n), NONE] if not w else [NONE, one(n)]
    p = Place(); p.run(**{f: [doc(0, 5, "a1b2", "Brann")]}); p.run(**{f: [doc(0, 9, "a1b2", "Tove"), doc(1, 4, "a1b2", "Tove")]})
    t = p.run(**{f: [doc(0, 8, "a1b2", "Ravn"), doc(1, 6, "a1b2", "Ravn")]})
    ok("1. %s: a name corrected twice between two runs of the ranks counts once" % ("Windia", "Zenith")[w], t == two(15), t)
    ok("1. and nobody is named in the public file or the job log", not any(x in json.dumps(p.pub) + p.log for x in ("Brann", "Tove", "Ravn", "a1b2")), p.log)
    t = p.run(); ok("1. files without those days never lower a total", t == two(15), t)
p = Place({"Tove": {day(0): one(7)}, "Brann": {day(0): one(5)}}, names={"a1b2": ["Tove"]}); t = p.run([doc(0, 5, "a1b2", "Brann")])
ok("1. a name only the ranks remember is joined too", t[0] == one(7), t)
p = Place({"Tove": {day(-40): one(50), day(0): one(5)}}, names={"a1b2": ["Tove"]}); t = p.run([doc(0, 5, "a1b2", "Brann")])
ok("1. days this scanner no longer has in the files still count", t[0] == one(55), t)

p = Place({}, {"Tove": {day(0): one(5)}, "Brann": {day(0): one(4)}}, names={"a1b2": ["Tove"]}); t = p.run([doc(0, 5, "a1b2", "Brann")], [doc(1, 5, "a1b2", "Brann")])
ok("1. each world goes by its own files", t == [one(5), one(14)], t)

# 2. somebody else's days are never taken
p = Place(); p.run([doc(0, 5, "a1b2", "Tove"), doc(0, 30, "c3d4", "Tove")])
t = p.run([doc(0, 5, "a1b2", "Brann"), doc(0, 30, "c3d4", "Tove")])
ok("2. a name another scanner still shows keeps its days", t[0] == one(40), t)
p = Place({"Tove": {day(0): one(30)}}, names={"a1b2": ["Tove"]}, stream=["Tove"]); t = p.run([doc(0, 5, "a1b2", "Brann")])
ok("2. nor a stream's days", t[0] == one(35), t)
p = Place({"Tove": {day(0): one(30)}}, names={"a1b2": ["Tove"]}, now={"c3d4": "Tove"}); t = p.run([doc(0, 5, "a1b2", "Brann")])
ok("2. nor those of a scanner without scans in the files", t[0] == one(35), t)

# 3. a player with two computers, both corrected at once
p = Place(now={"a1b2": "Tove", "c3d4": "Tove"}); p.run([doc(0, 5, "a1b2", "Tove"), doc(0, 7, "c3d4", "Tove"), doc(1, 3, "c3d4", "Tove")])
t = p.run([doc(0, 5, "a1b2", "Brann"), doc(0, 7, "c3d4", "Brann"), doc(1, 3, "c3d4", "Brann")])
ok("3. both computers' days move to the new name", t[0] == one(15) and list(p.led["who"]) == ["Brann"], (t, p.led["who"]))

# 4. the scanner whose scans count under a ladder name
tag, to = next(iter(json.load(open(os.path.join(ROOT, "data", "pay.json"), encoding="utf-8"))["rank_as"].items()))
for lab, kw, docs in (("while it scans", {}, [doc(0, 9, tag, "Ladderless")]), ("and while it is quiet", {"ladder": {"Ladderless": to}}, [])):
    p = Place({"Ladderless": {day(0): one(12)}, to: {day(0): one(9)}}, {"Ladderless": {day(0): one(3)}, to: {day(0): one(4)}}, **kw); t = p.run(docs)
    ok("4. its first days under its own name count once, " + lab, t[0] == one(12), t)
    if kw: ok("4. in Zenith too", t[1] == one(4), t)
p = Place({"Tove": {day(0): one(12)}, "Brann": {day(0): one(9)}}, ladder={"Tove": "Brann"}); t = p.run()
ok("4. only a ladder name of today joins rows", t[0] == one(21), t)

# 5. "Name-tag" rows
p = Place({"Tove": {day(0): one(9), day(1): one(4)}, "Tove-a1b2": {day(0): one(9), day(1): one(6)}, "Guest-a1b2": {day(1): one(5)}}, now={"a1b2": "Tove"}); t = p.run()
ok("5. the same scanner's days count once", t[0] == one(15), t)
p = Place({"Tove": {day(0): one(9), day(1): one(4)}, "Tove-a1b2": {day(0): one(9), day(1): one(6)}}); a = p.run([doc(0, 9, "c3d4", "Tove")]); b = p.run([doc(0, 9, "c3d4", "Tove")])
ok("5. nobody knows whose it is: only a day that is the same in both counts once", a[0] == b[0] == one(19), (a, b))
p = Place({"Tove": {day(0): one(9), day(1): one(4)}, "Tove-a1b2": {day(0): one(9)}}, now={"a1b2": "Brann"}); t = p.run()
ok("5. it is somebody else now: the shared day goes along", t[0] == one(13) and p.led["who"] == {"Brann": {day(0): one(9)}, "Tove": {day(1): one(4)}}, p.led["who"])

for lab, who, more in (("a linked name that isn't its screen name", "Foxglove", {}), ("a long name cut short", "Foxglovetha", {"Foxglovethat": {day(-3): one(2)}})):
    p = Place(more, now={"a1b2": "Tove", "c3d4": who}); docs = [doc(0, 30, "c3d4", who), doc(0, 5, "a1b2", who + "-a1b2")]
    t = [p.run(docs)[0] for _ in range(3)]; ok("5. a scanner that shows as \"Name-tag\" now counts once on every run: " + lab, t == [one(35 + 2 * len(more))] * 3, t)
p = Place(now={"a1b2": "Tove", "c3d4": "Foxglove"}); p.run(zenith=[doc(0, 5, "a1b2", "Foxglove-a1b2")]); t = [p.run(zenith=[doc(0, 5, "a1b2", "Tove")]) for _ in range(2)]
ok("5. and once it shows under its own name", t[0] == t[1] == [NONE, one(5)] and list(p.led["zen"]["who"]) == ["Tove"], (t, p.led["zen"]["who"]))

# 6. two spellings
p = Place({"Foxglove": {day(-30): [4, 1, 9]}, "foxglove": {day(-30): [10, 2, 5], day(-29): one(4)}}); t = p.run()
ok("6. a day under two spellings keeps the bigger of each number", t[0] == [14, 6, 13], t)
for old, new in (("Foxglove", "foxglove"), ("foxglove", "Foxglove")):
    t = Place({old: {day(0): one(9)}}).run(streams=[doc(0, 5, by=new)]); ok("6. a feed that now writes %s for %s adds nothing" % (new, old), t[0] == one(9), t)
    t = Place({old: {day(0): one(9)}}, names={"a1b2": [old]}).run([doc(0, 5, "a1b2", new)]); ok("6. nor does a scanner", t[0] == one(9), t)
p = Place(); both = [doc(0, 3, by="foxglove"), doc(0, 2, by="Foxglove")]; t = (p.run(streams=both), p.run(streams=both))
ok("6. two uploads of one run add up, they are different looks, and only once", t[0][0] == t[1][0] == one(5), t)
t = Place({"foxglove": {day(0): one(9)}, "Foxglove-a1b2": {day(0): one(9)}}).run(); ok("6. a \"Name-tag\" finds its name in either spelling", t[0] == one(9), t)

# 7. a channel whose feed changed its name
a = {day(-k): [k, 2 * k, 10 * k] for k in range(1, 5)}; more = {**a, day(-9): one(8), day(-1): [3, 4, 20]}; every = [3 + 2 + 3 + 4 + 8, 4 + 4 + 6 + 8 + 8, 20 + 20 + 30 + 40 + 8]
p = Place({"tovelive": a, "Tove Plays": more}, stream=["tovelive", "Tove Plays"]); t = p.run()
ok("7. three equal days are one channel: each day once", t[0] == every, (t, every))
t = p.run(streams=[doc(-3, 2, by="tovelive")])
ok("7. the old name coming back for a day adds nothing", t[0] == every, t)
two = {day(-1): [1, 2, 10], day(-2): [2, 4, 20], day(-3): one(3), day(-4): one(4)}; other = {**two, day(-3): one(5), day(-4): one(6)}
t = Place({"tovelive": two, "Brannlive": other}, stream=["tovelive", "Brannlive"]).run()
ok("7. two equal days can be chance: both count", t[0] == [3 * 2 + 18, 6 * 2 + 18, 30 * 2 + 18], t)
tiny = {day(-k): [0, 1, 5] for k in range(1, 4)}; busy = lambda n: {**tiny, **{day(-k): one(n) for k in range(4, 14)}}
t = Place({"tovelive": busy(100), "Brannlive": busy(90)}, stream=["tovelive", "Brannlive"]).run()
ok("7. so can three equal days among many that differ", t[0] == [1900, 1906, 1930], t)
small = {day(-k): [0, 1, 4] for k in range(1, 9)}; t = Place({"tovelive": small, "Brannlive": small}, stream=["tovelive", "Brannlive"]).run()
ok("7. so can days of a handful of listings", t[0] == [0, 16, 64], t)
t = Place({"Tove": a, "Brann": a}).run(); ok("7. scanners are never joined by their numbers", t[0] == [20, 40, 200], t)

# 8. what already counted right stays exactly as it was
right = {"Tove": {day(-3): one(5), day(-2): one(6)}, "Brann": {day(-3): one(5), day(-2): one(7)}, "Ravn-Tail": {day(-3): one(1)}}
t = Place(right, {"Tove": {day(-3): one(5)}}).run(); ok("8. a ledger without doubles keeps its totals, each world its own", t == [one(24), one(5)], t)
sys.exit(1 if fails else 0)
