"""The 1, 3, 7 and 30 day price changes (tools/daychange.py): sales only, full Eastern days, and no figure rather than a doubtful one.
 A  the sum, on made-up days
 B  the files, from a made-up sales record: what counts, what never does, what the public file holds, late uploads
 C  the board: the finished board carries the file's changes; a file that is missing, old or damaged gives no change
Run: python3 tests/daychange.py [tree]  (exit 1 on any failure)"""
import sys, os, json, re, time, tempfile, shutil, subprocess, random, datetime
root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, root + "/tools")
import daychange as C
from salesledger import ledger
fails = []
def ok(n, c, note=""):
    print(("ok   " if c else "FAIL ") + n + (" | " + str(note)[:300] if not c else ""), flush=True); c or fails.append(n)
D1 = datetime.timedelta(days=1)

# ---- A: the sum
d = lambda v, q=1: C.day_of([(u, q) for u in v])
ok("A1 the middle of a day's sales", d([1, 2, 3, 4, 90])[0] == 2.5 and d([1, 2, 3, 4, 90])[1] == 4, d([1, 2, 3, 4, 90]))
ok("A2 up 30%", C.change(d([100] * 5), d([130] * 5)) == .3)
ok("A3 four sales on either day: no figure", C.change(d([100] * 4), d([130] * 9)) is None and C.change(d([100] * 9), d([130] * 4)) is None)
ok("A4 no sales on one day: no figure", C.change(None, d([1] * 9)) is None and C.change(d([1] * 9), None) is None)
ok("A5 under half a percent is no change", C.change(d([1000] * 5), d([1004] * 5)) == 0)
ok("A6 the middle tips between two usual prices: no figure", C.change(d([100] * 6 + [200] * 5), d([100] * 5 + [200] * 6)) is None)
ok("A7 both prices moved: a figure", C.change(d([100] * 6 + [200] * 5), d([120] * 6 + [240] * 5)) == .2)
ok("A8 over four times up or down: no figure", C.change(d([100] * 5), d([410] * 5)) is None and C.change(d([410] * 5), d([100] * 5)) is None)
ok("A9 one day's sales say how many were sold, the other's don't: no figure", C.change(d([300] * 9), d([100] * 9, 3)) is None and C.change(d([100] * 9, 3), d([300] * 9)) is None and C.change(d([300] * 9, 3), d([330] * 9, 3)) == .1)
ok("A10 a few sales with a count don't hide a change", C.change(d([300] * 9), C.day_of([(330, 1)] * 8 + [(330, 3)] * 2)) == .1)
ET = __import__("zoneinfo").ZoneInfo("America/New_York")   # its own, never the tool's
T = lambda *a: datetime.datetime(*a, tzinfo=ET).timestamp()
ok("A9 the last full day ended 30 minutes ago or more", str(C.last_day(T(2027, 1, 2, 0, 29))) == "2026-12-31" and str(C.last_day(T(2027, 1, 2, 0, 31))) == "2027-01-01")
ok("A10 also when the clocks change", str(C.last_day(T(2027, 3, 15, 0, 31))) == "2027-03-14" and str(C.last_day(T(2027, 11, 8, 0, 31))) == "2027-11-07")
g = {"2027-01-31": {"X": d([150] * 5)}, "2027-01-30": {"X": d([100] * 5)}, "2027-01-28": {"X": d([75] * 5)}, "2027-01-24": {"X": d([300] * 5)}, "2027-01-01": {"X": d([50] * 5)}}
ok("A11 1, 3, 7 and 30 days back", C.make(g, datetime.date(2027, 1, 31), "Windia")["items"] == {"X": [.5, 1.0, -.5, 2.0]}, C.make(g, datetime.date(2027, 1, 31), "Windia"))
ok("A12 Zenith: only 7 and 30 days, no figure over 1 or 3", C.make(g, datetime.date(2027, 1, 31), "Zenith")["items"] == {"X": [None, None, -.5, 2.0]}, C.make(g, datetime.date(2027, 1, 31), "Zenith"))

# ---- B: the files
core = open(root + "/worker/src/hold.js", encoding="utf-8").read(); v = {k: int(re.search(r"var %s = (\d+);" % k, core).group(1)) for k in ("HOLD_S", "WAIT_S")}
ok("B0 it waits longer than the longest head start", C.QUIET > v["HOLD_S"] + v["WAIT_S"])
live = tempfile.mkdtemp(); os.makedirs(live + "/data"); shutil.copy(root + "/data/itemdb.json", live + "/data/itemdb.json"); lroot = live + "/data/ledger"; rnd = random.Random(3)
now = time.time(); day = C.last_day(now); rows = []; k = 0
noon = lambda n: int(datetime.datetime.combine(day - n * D1, datetime.time(12), ET).timestamp())
def name(): return "".join(rnd.choice("abcdefghjkmnpqrsuwxyz") for _ in range(9)).capitalize()
def sell(i, p, ago, n=6, q=1, sold=True, x=None, at=None):
    global k
    for j in range(n):
        k += 1; r = {"s": name(), "i": i, "p": p, "q": q, "t": (at or noon(ago)) + j * 300, "r": "FM%d" % (k // 30 % 22 + 1), "c": k % 30 + 1, "sh": "Shop" + name(), "src": "w%d" % (k % 3)}
        if sold: r["so"] = True
        if x: r["x"] = x
        rows.append(r)
for a, p in ((0, 1300), (1, 1000), (3, 650), (7, 2600)): sell("Pure Water", p, a)
sell("Mana Elixir", 1000, 1); sell("Mana Elixir", 1000, 0); sell("Mana Elixir", 2000, 0, 9, sold=False)          # asks double
sell("Elixir", 1000, 1, 4); sell("Elixir", 1000, 1, 9, sold=False); sell("Elixir", 1300, 0)                      # four sales and nine asks
sell("Orange Potion", 3000, 1, q=100); sell("Orange Potion", 3600, 0, q=100)                                             # a pile of 100 at 30 each
for a in (0, 1): sell("Work Gloves", 2000 + 900 * (1 - a), a, 10, x={"WDEF": 2, "SLOTS": 5, "UP": 0}); sell("Arrows for Bows", 2 - a, a, 9); sell("Steely Throwing Knives", 9000000 + 900000 * (1 - a), a, q=800)
sell("Unagi", 10, 1); sell("Unagi", 100, 0)                                                                       # ten times up: no fair figure
sell("Wh1te Potion", 100, 1); sell("White Potion", 120, 0)                                                       # a misread name
edge = lambda h, m: int(datetime.datetime.combine(day, datetime.time(0), ET).timestamp()) + h * 3600 + m * 60
sell("Red Potion", 50, 0, at=edge(-1, 5)); sell("Red Potion", 60, 0, at=edge(0, 5))                              # 11:05 PM and 12:05 AM
sell("Blue Potion", 100, 1); sell("Blue Potion", 100, 0, 4); late = len(rows); sell("Blue Potion", 110, 0, 9)    # nine come in late
def ingest(rs, at):
    L = ledger.Ledger(lroot, "Windia", "test-salt", pass_id="%d-%06x" % (at, rnd.randrange(1 << 24)))
    for r in rs: L.see(r, at)
    L.finish(at, freeze=False)
made = now - 3600 if C.last_day(now - 3600) == day else now - 1801
ingest(rows[:late], made); ingest(rows[late:], now - 60)
out = tempfile.mkdtemp(); skip = C.no_figure(root + "/data/itemdb.json"); clean = {"Wh1te Potion": "White Potion"}
print(C.build(lroot, "Windia", clean, skip, out, now)); f = out + "/daychange-windia.json"; text = open(f).read(); doc = json.loads(text); I = doc["items"]
ok("B1 up 30% in a day, double in three, half in seven, nothing for thirty", I.get("Pure Water") == [.3, 1.0, -.5, None], I.get("Pure Water"))
ok("B2 asking prices never move it", I.get("Mana Elixir", [9])[0] == 0, I.get("Mana Elixir"))
ok("B3 nor do they make up for a missing sale", "Elixir" not in I, I.get("Elixir"))
ok("B4 a pile counts at its price each, a set of knives as one", I.get("Orange Potion", [9])[0] == .2 and I.get("Steely Throwing Knives", [9])[0] == .1, (I.get("Orange Potion"), I.get("Steely Throwing Knives")))
ok("B5 no weapons, armor or arrows", "Work Gloves" not in I and "Arrows for Bows" not in I)
ok("B6 a misread name counts for its item", I.get("White Potion", [9])[0] == .2, I.get("White Potion"))
ok("B7 the day changes at midnight Eastern", I.get("Red Potion", [9])[0] == .2, I.get("Red Potion"))
ok("B8 a sale that reached the pump a minute ago is not read", "Blue Potion" not in I, I.get("Blue Potion"))
M = doc["mids"]
ok("B9 the public file holds the world, the day, the changes and the middle prices behind them, nothing else", set(doc) == {"world", "day", "items", "mids"} and doc["day"] == str(day) and all(len(x) == 4 and all(y is None or isinstance(y, (int, float)) for y in x) for x in I.values()) and all(len(x) == 8 and all(y is None or isinstance(y, (int, float)) for y in x) for x in M.values()), doc)
ok("B9b the last eight days, oldest first, a day with under five sales empty", M.get("Pure Water") == [2600, None, None, None, 650, None, 1000, 1300] and "Elixir" not in M and "Work Gloves" not in M, M.get("Pure Water"))
ok("B9c each change is that of the two prices beside it", all(abs(M[i][7] / M[i][7 - g] - 1 - c) < .006 for i, x in I.items() if i in M for g, c in zip((1, 3, 7), x) if c is not None))
ok("B9d enough sales but no clear change: both prices are there, so the page can say that instead of too few sales", "Unagi" not in I and M.get("Unagi", [None] * 8)[6:] == [10, 100], (I.get("Unagi"), M.get("Unagi")))
ok("B10 no seller or shop in either file", not [1 for r in rows if r["s"] in text + open(out + "/daymid-windia.json").read() or r["sh"] in text])
ok("B11 made once for the day", C.build(lroot, "Windia", clean, skip, out, now + 60).startswith("day changes: made"))
later = now + C.AGAIN + 60
if C.last_day(later) == day: C.build(lroot, "Windia", clean, skip, out, later); ok("B12 and again hours later, with what came in late", json.load(open(f))["items"].get("Blue Potion", [9])[0] == .1, json.load(open(f))["items"].get("Blue Potion"))
m = json.load(open(out + "/daymid-windia.json")); m["at"] = 0; old = str(day - 5 * D1); m["days"][old] = {"Kept": [1, 5, 1, 1, 0]}; m["days"][str(day - 40 * D1)] = {"Old": [1, 5, 1, 1]}; json.dump(m, open(out + "/daymid-windia.json", "w"))
C.build(lroot, "Windia", clean, skip, out, now); m = json.load(open(out + "/daymid-windia.json"))["days"]
ok("B13 a finished day is kept as it was worked out, one over a month old goes", m.get(old) == {"Kept": [1, 5, 1, 1, 0]} and str(day - 40 * D1) not in m)
open(out + "/daymid-windia.json", "w").write("{"); C.build(lroot, "Windia", clean, skip, out, now); ok("B14 a damaged record of days is made again", json.load(open(f))["items"].get("Pure Water") == [.3, 1.0, -.5, None])

# ---- C: the board
bd = [dict(r, fs=r["t"], **({"ss": r["t"]} if r.get("so") else {})) for r in rows if r["t"] < now - 60]
for r in bd: r.pop("src")
json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now)), "src": "watcher-shop", "who": w, "inbox": w.lower()[:4],
            "day": time.strftime("%Y-%m-%d", time.gmtime(now)), "u": int(now), "rows": bd[j::3]} for j, w in enumerate(("Alpha", "Bravo", "Charlie"))], open(live + "/data/inbox.json", "w"))
def board(days, ledger_on=False):
    o = tempfile.mkdtemp()
    if days is not None: open(o + "/daychange-windia.json", "w").write(days if isinstance(days, str) else json.dumps(days))
    e = dict({k: x for k, x in os.environ.items() if k != "SALES_LEDGER_DIR"}, **({"SALES_LEDGER_DIR": lroot} if ledger_on else {}))
    r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, o + "/summary.json"], env=e, capture_output=True, text=True, timeout=600)
    try: got = {x["item"]: x.get("mv") for x in json.load(open(o + "/summary.json"))["rows"]}
    except Exception: got = {}; print((r.stdout + r.stderr)[-500:])
    made = os.path.isfile(o + "/daychange-windia.json") and open(o + "/daychange-windia.json").read(); shutil.rmtree(o); return got, made
fake = {"world": "Windia", "day": str(day), "items": {"Pure Water": [.3, 1, -.5, 2], "Work Gloves": [.45, None, None, None], "Mana Elixir": ["x", None, 0, 0]}}
b, _ = board(fake); none = [None] * 3
ok("C1 the finished board carries the file's changes", b.get("Pure Water") == [.3, 1, -.5] and b.get("Mana Elixir") == [None, None, 0], (b.get("Pure Water"), b.get("Mana Elixir")))
ok("C2 no change on gear, even with one in the file", "Work Gloves" in b and b["Work Gloves"] == none, b.get("Work Gloves"))
ok("C3 an item the file lacks has none", b.get("Orange Potion") == none, b.get("Orange Potion"))
for what, j in (("missing", None), ("broken", "{"), ("for the other world", dict(fake, world="Zenith")), ("three days old", dict(fake, day=str(day - 3 * D1))), ("without a day", dict(fake, day=None))):
    b, _ = board(j); ok("C4 with the file %s: no change shown, and the board is there" % what, b.get("Pure Water") == none, b.get("Pure Water"))
b, j = board(None, True); ok("C5 the pump's build makes the file after the prices", j and json.loads(j)["items"].get("Pure Water") == [.3, 1.0, -.5, None], j and j[:200])
page = open(root + "/index.html", encoding="utf-8").read()
ok("C6 the column and the help say what it is", page.count("midnight to midnight Eastern") == 2 and "24 h change" not in page)
shutil.rmtree(live, ignore_errors=True); shutil.rmtree(out, ignore_errors=True)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
