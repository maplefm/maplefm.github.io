"""One scanner, one row on the ranks, whatever happened to its name (Dec 27 2026).

The ledger kept a row for every name a scanner ever showed under, so a corrected name left the old ones standing with the
same scans in them, and a name written two ways was counted twice. Every name and tag here is made up."""
import datetime, json, os, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails.append(n)

NOON = datetime.datetime.now(datetime.timezone.utc).replace(hour=17, minute=0, second=0, microsecond=0) - datetime.timedelta(days=3)
def day(n): return (NOON + datetime.timedelta(days=n)).date().isoformat()
def doc(n, sold, tag="", who="", by=""):
    at = NOON + datetime.timedelta(days=n)
    rows = [{"s": "Shop%d" % k, "i": "Red Potion", "p": 100 + k, "q": 1, "so": 1, "c": 1, "r": "FM1", "t": int(at.timestamp())} for k in range(sold)]
    d = {"at": at.isoformat(), "src": "watcher-shop", "rows": rows}
    if tag: d.update(inbox=tag, who=who)
    if by: d["by"] = by
    return d

class Place:
    """The archive's data folder, kept between runs as the pump keeps it."""
    def __init__(s, who=None, stream=()):
        s.d = tempfile.mkdtemp(); s.out = os.path.join(s.d, "ranks.json"); s.put("ranks.json", {"who": who or {}, "stream": list(stream), "tz": "America/New_York"})
    def put(s, f, j): json.dump(j, open(os.path.join(s.d, f), "w"))
    def run(s, inbox=(), zenith=(), streams=(), links=None):
        s.put("inbox.json", list(inbox)); s.put("inbox-zenith.json", list(zenith)); s.put("streams.json", list(streams)); s.put("links.json", links or {})
        p = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "ranks.py"), s.d, s.out, os.path.join(s.d, "links.json")], capture_output=True, text=True, timeout=60)
        if p.returncode: ok("ranks.py runs", False, p.stderr[-300:])
        s.log = p.stdout + p.stderr; s.j = json.load(open(s.out)); return {n: {d: v[0] for d, v in ds.items()} for n, ds in s.j["who"].items()}

# 1. a misread name is corrected twice: the first half name, a wrong one, then the right one
p = Place()
p.run(zenith=[doc(0, 5, "a1b2", "Brann")])
p.run(zenith=[doc(0, 9, "a1b2", "Tove"), doc(1, 4, "a1b2", "Tove")])
w = p.run(zenith=[doc(0, 8, "a1b2", "BrannTheBold"), doc(1, 6, "a1b2", "BrannTheBold")], links={"a1b2": "BrannTheBold"})
ok("1. a corrected scanner has one row", list(w) == ["BrannTheBold"], w)
ok("1. each day keeps its bigger count, once", w.get("BrannTheBold") == {day(0): 9, day(1): 6}, w)
w = p.run(zenith=[doc(0, 8, "a1b2", "BrannTheBold"), doc(1, 6, "a1b2", "BrannTheBold")])
ok("1. and stays one row on the next run", list(w) == ["BrannTheBold"], w)
ok("1. no install tag or old name in the public file", not any(x in json.dumps(p.j) for x in ("a1b2", "Tove", '"Brann"')), p.j)
ok("1. the job log names nobody", not any(x in p.log for x in ("Brann", "Tove", "a1b2")), p.log)

p = Place(); p.run(zenith=[doc(0, 5, "a1b2", "Tove")]); p.run(zenith=[doc(0, 6, "a1b2", "Brann")])
p.put("ranks.json", {"who": {"Tove": {day(0): [9, 1, 9]}}, "stream": [], "tz": "America/New_York"})
w = p.run(zenith=[doc(0, 6, "a1b2", "Ravn")])
ok("1. every name it went by is remembered, the oldest too", w == {"Ravn": {day(0): 9}}, w)

# 2. names kept before this change: the list can be given once
p = Place({"Tove": {day(0): [7, 3, 7]}, "BrannTheBold": {day(0): [5, 2, 5]}}); p.put("ranks-names.json", {"a1b2": ["Tove"]})
w = p.run(zenith=[doc(0, 5, "a1b2", "BrannTheBold")])
ok("2. rows left by an earlier correction are joined too", w == {"BrannTheBold": {day(0): 7}}, w)

# an older name from the credits' own list joins its scanner's row as well, however it is written
import credits
for old, now in credits.ALIAS.items():
    w = Place({old.upper(): {day(0): [7, 3, 7]}, now: {day(0): [5, 2, 5]}}).run(inbox=[doc(1, 4, "a1b2", old)])
    ok("2. an older name in the credits' list is the same row", w == {now: {day(0): 7, day(1): 4}}, len(w))
ok("2. and that list isn't empty", credits.ALIAS)

# 3. never from somebody else
p = Place(); p.run(inbox=[doc(0, 5, "a1b2", "Tove"), doc(0, 3, "c3d4", "Tove")])
w = p.run(inbox=[doc(0, 5, "a1b2", "Brann"), doc(0, 3, "c3d4", "Tove")])
ok("3. another scanner still uses the old name: its row stays", "Tove" in w and w["Tove"][day(0)] == 8, w)
p = Place({"Tove": {day(0): [5, 1, 5]}}); p.put("ranks-names.json", {"a1b2": ["Tove"]})
w = p.run(inbox=[doc(0, 4, "a1b2", "Brann"), doc(0, 3, "c3d4", "Tove")])
ok("3. nor when that scanner is new", w == {"Tove": {day(0): 5}, "Brann": {day(0): 4}}, w)
p = Place(); p.run(inbox=[doc(0, 5, "a1b2", "Tove")]); p.run(inbox=[doc(0, 5, "a1b2", "Brann"), doc(0, 30, "c3d4", "Tove")])
w = p.run(inbox=[doc(0, 5, "a1b2", "Brann"), doc(0, 30, "c3d4", "Tovelin")])
ok("3. a name two scanners once showed is taken by neither, also after both left it", w == {"Tove": {day(0): 30}, "Brann": {day(0): 5}, "Tovelin": {day(0): 30}}, w)
p = Place({"Tove": {day(-40): [50, 9, 60], day(0): [5, 1, 5]}}); p.put("ranks-names.json", {"a1b2": ["Tove"]})
w = p.run(inbox=[doc(0, 5, "a1b2", "Brann")])
ok("3. days this scanner no longer has in the files stay where they are", w == {"Tove": {day(-40): 50}, "Brann": {day(0): 5}}, w)
p = Place({"Tove": {day(0): [5, 1, 5]}}, ["Tove"]); p.put("ranks-names.json", {"a1b2": ["Tove"]})
w = p.run(inbox=[doc(0, 4, "a1b2", "Brann")])
ok("3. a stream's row is never taken", w == {"Tove": {day(0): 5}, "Brann": {day(0): 4}}, w)
p = Place({"Tove": {day(0): [5, 1, 5]}}); p.put("ranks-names.json", {"a1b2": ["Tove"]})
w = p.run(inbox=[doc(0, 4, "a1b2", "Brann")], links={"ffff": "Tove"})
ok("3. a name another account goes by is never taken", w == {"Tove": {day(0): 5}, "Brann": {day(0): 4}}, w)

# 3b. a player's second computer is not someone else
p = Place(); p.run(inbox=[doc(0, 5, "a1b2", "Tove"), doc(0, 7, "c3d4", "Tove"), doc(1, 3, "c3d4", "Tove")])
w = p.run(inbox=[doc(0, 5, "a1b2", "Brann"), doc(0, 7, "c3d4", "Brann"), doc(1, 3, "c3d4", "Brann")])
ok("3b. two computers corrected at once are one row", w == {"Brann": {day(0): 12, day(1): 3}}, w)

# 4. one name written two ways
p = Place({"Foxglove": {day(-30): [10, 2, 20], day(0): [3, 1, 3]}, "foxglove": {day(-30): [10, 2, 20], day(-29): [4, 1, 4]}}, ["Foxglove", "foxglove"])
w = p.run(streams=[doc(0, 3, by="foxglove")])
ok("4. a name written two ways is one row, each day counted once", w == {"Foxglove": {day(-30): 10, day(-29): 4, day(0): 3}}, w)
ok("4. and one name in the list of streams", p.j["stream"] == ["Foxglove"], p.j["stream"])
p = Place({"Foxglove": {day(-30): [4, 1, 9]}, "foxglove": {day(-30): [10, 2, 5]}}); w = p.run()
ok("4. the bigger count stays, whichever spelling had it", p.j["who"] == {"Foxglove": {day(-30): [10, 2, 9]}}, p.j["who"])
p = Place(); w = p.run(streams=[doc(0, 3, by="foxglove"), doc(0, 2, by="Foxglove")])
ok("4. both spellings in one run add up, they are different looks", w == {"Foxglove": {day(0): 5}}, w)

p = Place(); run = lambda **k: p.run(**k) and p.j["world"]
ok("4. the world of a name is told only when it isn't Windia", run(inbox=[doc(0, 3, "a1b2", "Brann"), doc(0, 3, "c3d4", "Tove")], zenith=[doc(0, 3, "c3d4", "Tove"), doc(0, 2, "e5f6", "Ravn")]) == {"Ravn": "zenith", "Tove": "both"}, p.j["world"])
ok("4. and kept while the scanner is quiet", run(inbox=[doc(0, 4, "a1b2", "Brann")]) == {"Ravn": "zenith", "Tove": "both"}, p.j["world"])

# the front page's totals use the same tally and keep their own ledger (more in tests/lifetime-once.py)
def sales(p):
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "lifetime.py"), p.d, os.path.join(p.d, "life.json"), os.path.join(p.d, "life-public.json")], capture_output=True, text=True, timeout=60)
    return json.load(open(os.path.join(p.d, "life-public.json")))["sales"] if not r.returncode else r.stderr[-300:]
for first in (0, 1):
    p = Place(); two = [doc(0, 30, by="foxglove"), doc(0, 5, by="Foxglove")]
    p.run(streams=two[:1]); a = sales(p); p.run(streams=two[::-1] if first else two); b = sales(p)
    ok("4. the front page's total counts a day once, the new spelling %s" % ("first" if first else "last"), (a, b) == (30, 35), (a, b))

# 5. a damaged list of names changes nothing and stops nothing
p = Place({"Tove": {day(0): [5, 1, 5]}}); open(os.path.join(p.d, "ranks-names.json"), "w").write("{oops")
w = p.run(inbox=[doc(0, 4, "a1b2", "Brann")])
try: again = json.load(open(os.path.join(p.d, "ranks-names.json")))
except Exception: again = None
ok("5. a damaged name list is started again", w == {"Tove": {day(0): 5}, "Brann": {day(0): 4}} and again == {"a1b2": ["Brann"]}, w)

# 6. Discord: a correction moves people up without anyone catching anything, so nothing is announced
import discord as dc
sent = []; dc.post = lambda kind, content=None, embeds=None, **k: sent.append(json.dumps(embeds)) or True
dc.photo_of = lambda *a: None
d = tempfile.mkdtemp(); rp, sp = os.path.join(d, "r.json"), os.path.join(d, "s.json")
def ranks(who): json.dump({"who": {n: {"d": [v, 0, v]} for n, v in who.items()}}, open(rp, "w")); dc.job_ranks(rp, sp)
top = {"Top%d" % k: 2000 - k for k in range(9)}
ranks({**top, "Tove": 1500, "Eleventh": 1200}); ranks({**top, "Eleventh": 1201})
ok("6. moving up because a double row left posts nothing", not sent, sent)
ranks({**top, "Tove": 1500, "Eleventh": 1201}); sent.clear(); ranks({**top, "Tove": 100, "Eleventh": 1201})
ok("6. nor because a double count went down", not sent, sent)
ranks({**top, "Tove": 2500, "Eleventh": 1201}); sent.clear(); ranks({**top, "Eleventh": 1201})
ok("6. nor the Crown", not sent, sent)
ranks({**top, "Eleventh": 1201, "Late": 1300, "New": 1000}); sent.clear(); ranks({**top, "Eleventh": 1201, "Late": 1300, "New": 1990})
ok("6. a real new top 10 place is announced", len(sent) == 1 and "New" in sent[0] and "top 10" in sent[0], sent)
asked = []; dc.photo_of = lambda *a: asked.append(a)
j = lambda b, t: {"who": {"Ravn": {"d": [b, 0, b]}, "Foxglove": {"d": [t, 0, t]}, "Brann": {"d": [b, 0, b]}}, "stream": ["Foxglove"], "world": {"Ravn": "zenith"}}
rp, sp = os.path.join(d, "r2.json"), os.path.join(d, "s2.json")
for n in (5, 1200): json.dump(j(n, n), open(rp, "w")); dc.job_ranks(rp, sp)
ok("6. a picture is asked for in the scanner's own world, never for a stream", sorted(asked) == [("Brann", "windia"), ("Ravn", "zenith")], asked)
sys.exit(1 if fails else 0)
