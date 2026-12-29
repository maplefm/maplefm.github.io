"""One lasting tag for each scanner (tools/scannertags.py): each scanner has its own tag, name and rows, whichever comes
first, and keeps its tag when it comes back after weeks. Made-up scanners only. The real inbox.py reads the posts, twice,
with its state on disk in between.
Run: python3 tests/scanner-tags.py [tools folder]   (exit 1 on any failure)"""
import json, os, subprocess, sys, tempfile, time, itertools
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
T = sys.argv[1] if len(sys.argv) > 1 else os.path.join(R, "tools")
sys.path.insert(0, T)
import inbox, scannertags as st, statefile
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300])); fails += 0 if c else 1

# two made-up scanners for the case that needs a tag from the rest of the id
seen, pair = {}, None
for n in itertools.count():
    s = "%016x" % (n * 7919 + 1); t = inbox.hid(s)[:4]
    if t in seen: pair = (seen[t], s); break
    seen[t] = s
A, B = pair; HA, HB = inbox.hid(A), inbox.hid(B); C = "%016x" % 5; HC = inbox.hid(C); TAG = HA[:4]
ok("two made-up scanners for this test", HA != HB and HB[:4] == TAG)

now = int(time.time())
def post(sid, nm, n, t=None):
    t = t or now - 600
    rows = [{"s": "Shop%s%d" % (nm, i), "i": "Red Potion", "p": 100 + i, "q": 1, "t": t, "r": "FM1", "c": 1} for i in range(n)]
    docs = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(t)), "src": "watcher-shop", "rows": rows}]
    return (sid, nm, None, docs, None, None, t)
class Run:
    """The price job's inbox step, over and over on one folder."""
    def __init__(s, seed=None):
        s.d = tempfile.mkdtemp(); s.p = os.path.join(s.d, "inbox_state.json")
        if seed is not None: st.save(s.p, seed)
    def go(s, posts, links=None):
        json.dump(links or {}, open(s.d + "/links.json", "w")); inbox.LINKS.clear()
        keep = inbox.payloads, inbox.fetch_rows, sys.argv
        inbox.payloads = lambda *a, **k: posts; inbox.fetch_rows = lambda *a, **k: []
        sys.argv = ["inbox.py", s.d + "/inbox.json", s.d + "/none.json", s.p, s.d + "/links.json"]
        out = os.dup(1); null = os.open(os.devnull, os.O_WRONLY); sys.stdout.flush(); os.dup2(null, 1)
        try: inbox.main()
        finally: sys.stdout.flush(); os.dup2(out, 1); os.close(null); os.close(out); inbox.payloads, inbox.fetch_rows, sys.argv = keep
        return {d["inbox"]: (d["who"], len(d["rows"])) for d in json.load(open(s.d + "/inbox.json"))}
    def book(s): return st.load(s.p) or {}
    def forget(s, h):      # what merge does with a scanner that has been quiet for two weeks
        x = statefile.load(s.p); del x["ids"][h]; statefile.save(s.p, x)

ALT = HB[4:8]
r = Run(); o = r.go([post(A, "", 3), post(B, "", 5)])
ok("guests: each has its own tag, name and rows", o == {TAG: ("Guest-" + TAG, 3), ALT: ("Guest-" + ALT, 5)}, o)
ok("the list has both", r.book() == {TAG: HA, ALT: HB}, r.book())
o = r.go([], {TAG: "Alpha"})
ok("a linked name goes to the scanner with that tag: the first one", o == {TAG: ("Alpha", 3), ALT: ("Guest-" + ALT, 5)}, o)
o = r.go([], {ALT: "Beta"})
ok("and the second one", o == {TAG: ("Guest-" + TAG, 3), ALT: ("Beta", 5)}, o)
o = r.go([post(B, "Alpha", 1, now - 300)], {TAG: "Alpha"})
ok("both send one name: the second has its own tag behind it", o.get(TAG) == ("Alpha", 3) and (o.get(ALT) or "?")[0] == "Alpha-" + ALT, o)

r = Run(); r.go([post(B, "", 2)]); o = r.go([post(A, "", 2)])
ok("the other way round: each has its own tag too", r.book() == {TAG: HB, HA[4:8]: HA} and set(o) == {TAG, HA[4:8]}, (r.book(), o))

r = Run(); r.go([post(A, "", 3), post(C, "Gamma", 1)]); r.forget(HA); o = r.go([post(B, "", 5)], {TAG: "Alpha"})
ok("a scanner that has been quiet for weeks keeps its tag", TAG not in o and o.get(ALT) == ("Guest-" + ALT, 5), o)
o = r.go([post(A, "", 2)], {TAG: "Alpha"})
ok("and goes by it when it is back", o.get(TAG) == ("Alpha", 2) and o.get(ALT) == ("Guest-" + ALT, 5), o)

r = Run(); r.go([post(C, "", 1)]); [os.remove(x) for x in [st.path(r.p)] if os.path.exists(x)]; json.dump({"weeks": [{"rows": [{"watchers": ["w-" + TAG], "tag": ""}]}], "balances": [{"tag": HC[:4]}, {"tag": None}]}, open(r.d + "/credits.json", "w")); o = r.go([post(B, "", 5)])
ok("list just started: a tag in use is kept as in use", r.book().get(TAG) == "" and ALT in o and TAG not in o, (r.book(), o))
ok("and a scanner in the inbox keeps its own", (r.book() or {}).get(HC[:4]) == HC and HC[:4] in o, r.book())
r = Run(seed={TAG: HA}); o = r.go([post(B, "", 5)])
ok("a list that was there already is used", r.book() == {TAG: HA, ALT: HB} and set(o) == {ALT}, (r.book(), o))
r = Run(seed={TAG: HA, ALT: HC, HB[8:12]: "", HB[12:16]: "1" * 16}); o = r.go([post(B, "", 5)]); mine = [t for t, h in r.book().items() if h == HB]
ok("all its own letters taken: a tag from a new hash, the same each time", len(mine) == 1 and mine[0] not in (TAG, ALT, HB[8:12], HB[12:16]) and set(o) == set(mine) == set(r.go([])), (mine, o))

for what, body in (("cut off", '{"ids": {"%s": "%s"' % (TAG, HA)), ("empty", '{"ids": {}}'), ("nonsense", '{"ids": {"zz": "1"}}')):
    r = Run(seed={TAG: HA}); open(st.path(r.p), "w").write(body)
    try: o = r.go([post(B, "", 5)]); bad = True
    except Exception: bad = False
    ok("the list is there but " + what + ": the run stops, as with the state", not bad and not os.path.exists(r.d + "/inbox.json"))

# a tag is for a scanner with an accepted listing, and only so many a day
D = "%016x" % 6; HD = inbox.hid(D); E = "%016x" % 7; HE = inbox.hid(E)
def nothing(sid):
    p = post(sid, "Nobody", 1); p[3][0]["rows"] = [{"s": "Shop", "i": "", "p": -1}]; return p
r = Run(); o = r.go([post(C, "", 1), nothing(D)])
ok("a scanner without an accepted listing gets no tag and shows nowhere", r.book() == {HC[:4]: HC} and set(o) == {HC[:4]}, (r.book(), o))
o = r.go([post(D, "", 2)]); ok("its first accepted listing gives it one", r.book() == {HC[:4]: HC, HD[:4]: HD} and o.get(HD[:4]) == ("Nobody", 2), (r.book(), o))
import health, lifetime
day, st.A_DAY = st.A_DAY, 1; r = Run(seed={"0000": ""}); o = r.go([post(C, "Gamma", 1), post(D, "Delta", 1), post(E, "Echo", 1)], {HE[:4]: "Echo"}); x = statefile.load(r.p)
ok("more new ones than a day has: a linked one first, the others wait and nothing of theirs is out", set(o) == {HE[:4]} and set(r.book()) == {"0000", HE[:4]} and x["tags"]["wait"] == 2, (o, r.book(), x.get("tags")))
ok("waiting ones have no name anywhere", lifetime.names_now(r.d) == {HE[:4]: "Echo"}, lifetime.names_now(r.d))
json.dump({"who": {"Some-none": {"2026-12-01": [5, 1, 1]}}}, open(r.d + "/ranks.json", "w"))
subprocess.run([sys.executable, os.path.join(T, "ranks.py"), r.d, r.d + "/ranks.json"], check=True, stdout=subprocess.DEVNULL); w = json.load(open(r.d + "/ranks.json"))["who"]
ok("nor do they get the days of a player whose name ends in -none", "2026-12-01" in w.get("Some-none", {}) and not {"Delta", "Gamma"} & set(w), w)
o = r.go([]); ok("the same day: still waiting", set(o) == {HE[:4]}, o)
x = statefile.load(r.p); x["tags"]["day"] = "2026-01-01"; statefile.save(r.p, x); o = r.go([]); x = statefile.load(r.p)
ok("the next day: one more, under its own tag, with what it had sent", len(o) == 2 and len(r.book()) == 3 and x["tags"]["wait"] == 1 and all(n == 1 for _, n in o.values()), (o, x["tags"]))
st.A_DAY = day; o = r.go([]); ok("and the last one", set(o) == {HC[:4], HD[:4], HE[:4]} and statefile.load(r.p)["tags"]["wait"] == 0, o)
full = {"%04x" % n: "" for n in range(65536)}; full[HC[:4]] = HC; r = Run(seed=full); t0 = time.time(); o = r.go([post(C, "", 1)] + [post("%016x" % n, "", 1) for n in range(100, 400)])
ok("no tag left: the run goes on, quickly, without the new ones", set(o) == {HC[:4]} and r.book() == full and time.time() - t0 < 20, (len(o), time.time() - t0))
two = {"ids": {h: {"nm": "", "tag": t, "docs": {"2026-01-01|watcher-shop": {"rows": {str(n): {"s": "S%d" % n, "c": 1, "t": now - 60 * n} for n in range(9)}}}} for h, t in (("a" * 16, "none"), ("b" * 16, "bbbb"))}}
ok("health: a waiting scanner isn't compared with others", health.double_scans(two, now, r.d + "/no.json", {}) == [], health.double_scans(two, now, r.d + "/no.json", {}))

r = Run(); r.go([post(A, "Alpha", 3), post(B, "Beta", 5)])
ok("lifetime.py: each tag with its own name", lifetime.names_now(r.d) == {TAG: "Alpha", ALT: "Beta"}, lifetime.names_now(r.d))
print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
