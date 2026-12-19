"""Does anything about a deal still inside the members' 10-minute head start reach a public file? Made-up listings only.

Method: build the board twice with the real builder (tools/snapshot.py runs the real page). Run WITH holds one fresh
listing 39% under typical (and one fresh equip 39% under). Run WITHOUT is identical except those listings are absent.
Every public output of the two runs is then compared. Any difference is information about a held listing.
A third run moves the same listings to 11 minutes old (past the hold): they must then be public.
Run: python3 tests/held-public.py [repo root] [out dir]"""
import json, os, subprocess, sys, tempfile, time, copy, re
root = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__))); outd = sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp()
now = int(time.time())          # reset at the start of every run, so "two minutes old" is true when that run's board is built
ITEM, EQ = "Steel Plate", "Emerald Earrings"
HELD_P, HELD_S, EQ_P, EQ_S = 61337, "HeldSellerXq", 6133, "HeldEquipXq"
def base_rows():
    rows = []
    for k in range(14):
        t = now - int((3 + k * 9) * 3600); rows.append({"s": "Buyer%d" % k, "i": ITEM, "p": 98000 + k * 300, "q": 1, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM4", "c": 3})
    for k, p in enumerate((99500, 101000, 104000)):
        t = now - (2 + k) * 3600; rows.append({"s": "OpenSeller%d" % k, "i": ITEM, "p": p, "q": 1, "t": t, "fs": t, "r": "FM%d" % (5 + k), "c": 2})
    for k in range(10):
        t = now - int((2 + k * 7) * 3600); rows.append({"s": "EqBuyer%d" % k, "i": EQ, "p": 9800 + k * 60, "q": 1, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM4", "c": 3, "x": {"CRITDMG": 2, "MDEF": 27, "SLOTS": 5, "UP": 0, "_ex": 1, "_ok": 1}})
    for k, p in enumerate((9900, 10400)):
        t = now - (3 + k) * 3600; rows.append({"s": "EqOpen%d" % k, "i": EQ, "p": p, "q": 1, "t": t, "fs": t, "r": "FM7", "c": 4, "x": {"CRITDMG": 2, "MDEF": 27, "SLOTS": 5, "UP": 0, "_ex": 1, "_ok": 1}})
    # the newest row in every run, so "newest scan" is the same with and without the held listings
    rows.append({"s": "Anchor", "i": "Bronze Ore", "p": 5000, "q": 1, "t": now - 20, "fs": now - 20, "r": "FM2", "c": 1})
    for k in range(6):
        t = now - int((4 + k * 11) * 3600); rows.append({"s": "OreBuyer%d" % k, "i": "Bronze Ore", "p": 5000 + k * 10, "q": 1, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM3", "c": 3})
    return rows
def fresh(age):
    return [{"s": HELD_S, "i": ITEM, "p": HELD_P, "q": 1, "t": now - age, "fs": now - age, "r": "FM19", "c": 17},
            {"s": EQ_S, "i": EQ, "p": EQ_P, "q": 1, "t": now - age, "fs": now - age, "r": "FM21", "c": 18, "x": {"CRITDMG": 2, "MDEF": 27, "SLOTS": 5, "UP": 0, "_ex": 1, "_ok": 1}}]
def run(name, age):
    global now
    now = int(time.time()); extra = fresh(age) if age is not None else []
    live = os.path.join(outd, name); os.makedirs(live + "/data", exist_ok=True)
    doc = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 10)), "src": "watcher-shop", "who": "Synth", "inbox": "aaaa", "day": "x", "u": 1, "rows": base_rows() + extra}]
    json.dump(doc, open(live + "/data/inbox.json", "w"))
    env = dict(os.environ, SNAP_OUT=live + "/snap.json"); env.pop("INBOX_PULL_KEY", None)
    r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, live + "/summary.json"], capture_output=True, text=True, timeout=900, env=env)
    if not os.path.isfile(live + "/snap.json"): print("the builder made no board for", name, r.stdout[-400:], r.stderr[-400:]); sys.exit(2)
    NOWS[live] = now * 1000
    return live
P = F = 0
def ok(n, c, d=""):
    global P, F
    if c: P += 1; print("ok  ", n)
    else: F += 1; print("FAIL", n, "|", str(d)[:700])
PUBLIC = ["snap.json", "summary-public.json", "cheap-windia.json", "hoverwanted.json", "names.json"]
NOWS = {}
def scrub(o, t0, path=""):
    """Two runs are built seconds apart, so clock readings are made comparable and nothing else is touched: a time is
    kept as its distance from that run's own start, and the three fields that are the build's own stopwatch are dropped."""
    if isinstance(o, dict): return {k: scrub(v, t0, path + "/" + k) for k, v in o.items() if k not in ("at", "bestAt")}
    if isinstance(o, list): return [scrub(v, t0, path) for v in o]
    # (a time on an exact hour is a calendar day's own label, the same in every run, and is left as it is)
    if isinstance(o, (int, float)) and not isinstance(o, bool) and t0 - 40 * 86400e3 < o < t0 + 86400e3 and o % 3600000: return round((o - t0) / 1000)
    return o
def load(d, f): return scrub(json.load(open(os.path.join(d, f))), NOWS[d])
def diffs(a, b, path="", out=None, lim=40):
    out = [] if out is None else out
    if len(out) >= lim: return out
    if type(a) != type(b): out.append((path, repr(a)[:60], repr(b)[:60]))
    elif isinstance(a, dict):
        for k in sorted(set(a) | set(b)):
            if (k not in a and b[k] is None) or (k not in b and a[k] is None): continue      # "no value" written two ways
            if k not in a or k not in b: out.append((path + "/" + k, "absent" if k not in a else repr(a[k])[:60], "absent" if k not in b else repr(b[k])[:60]))
            else: diffs(a[k], b[k], path + "/" + k, out, lim)
    elif isinstance(a, list):
        if len(a) != len(b): out.append((path, "list of %d" % len(a), "list of %d" % len(b)))
        else:
            for i, (x, y) in enumerate(zip(a, b)): diffs(x, y, path + "[%d]" % i, out, lim)
    elif a != b: out.append((path, repr(a)[:60], repr(b)[:60]))
    return out
def exact(o, path="", out=None):
    """Exact values only: a number equal to a held price, or text naming a held seller or its room."""
    out = [] if out is None else out
    if isinstance(o, dict):
        for k, v in o.items(): exact(v, path + "/" + str(k), out)
    elif isinstance(o, list):
        for i, v in enumerate(o): exact(v, path + "[%d]" % i, out)
    elif (isinstance(o, (int, float)) and not isinstance(o, bool) and o in (HELD_P, EQ_P)) or (isinstance(o, str) and (HELD_S in o or EQ_S in o or "Free Market 19" in o or "Free Market 21" in o or o in ("FM19", "FM21"))): out.append(path + " = " + str(o)[:40])
    return out
def buckets(n):
    """the UTC hour and day every base sale falls in when a run starts at n. Each run re-reads the clock (the held rows'
    ages are relative to their own build), so the base rows move with it: if the four builds straddle an hour boundary,
    a base sale can land in another hour or day in one run than in another and the with/without comparison differs for
    a reason that has nothing to do with the held listings (seen Dec 19: daily average 10070 vs 10100)."""
    global now
    keep, now = now, n
    try: return [(r[k] // 3600, r[k] // 86400) for r in base_rows() for k in ("t", "fs", "ss") if isinstance(r.get(k), int)]
    finally: now = keep
for attempt in (1, 2):
    A = run("without", None); B = run("with-held", 120); C = run("after-hold", 660); E = run("edge-just-inside", 480)
    if buckets(NOWS[A] // 1000) == buckets(NOWS[E] // 1000): break
    print("note: the four builds straddled an hour boundary for a base sale; building them again (attempt %d)" % attempt)
else:
    print("could not build the four runs inside one hour twice in a row: not run"); sys.exit(2)
report = {}
for f in PUBLIC:
    pa, pb = os.path.join(A, f), os.path.join(B, f)
    if not (os.path.isfile(pa) and os.path.isfile(pb)): ok(f"{f}: built in both runs", False, (os.path.isfile(pa), os.path.isfile(pb))); continue
    tb = open(pb).read()
    d = diffs(load(A, f), load(B, f))
    report[f] = [list(x) for x in d]
    marks = exact(json.load(open(pb)))
    ok(f"{f}: nothing a held listing carries (price, seller, room) is in the public file", not marks, marks)
    ok(f"{f}: the public file is the same with and without the held listings (no count, flag or price gives them away)", not d, d[:8])
# the private summary is where the members' copy comes from: it should know the held deal (this proves the listings were really in the run)
# what the Discord price command quotes comes from the members' summary: cheapest ask, its seller and place, and the cheapest per roll
def quoted(d):
    out = {}
    for r in json.load(open(os.path.join(d, "summary.json")))["rows"]:
        out[r["item"]] = {k: r.get(k) for k in ("best", "bestS", "bestW", "ra", "cbU", "cbS") if r.get(k) is not None}
    return out
qa, qb, qc = quoted(A), quoted(B), quoted(C)
ok("the price command's figures (cheapest ask, where, cheapest per roll) are the same with and without the held listings", qa == qb, [(k, qa.get(k), qb.get(k)) for k in qb if qa.get(k) != qb.get(k)])
ok("and none of them is a held listing's price or seller", not exact(qb), exact(qb))
ok("eleven minutes after, the price command quotes it like any other listing", any(str(HELD_P) in x for x in exact(qc)) and any(str(EQ_P) in x for x in exact(qc)), exact(qc))
priv = open(os.path.join(B, "summary.json")).read()
ok("control: the members' own summary does hold the fresh deal, so the run really contained it", str(HELD_P) in priv or HELD_S in priv, priv[:200])
xc = exact(json.load(open(os.path.join(C, "snap.json")))); xe = exact(json.load(open(os.path.join(E, "snap.json"))))
ok("eleven minutes after it was seen, the same listing IS on the public board (price and seller)", any(HELD_S in x for x in xc) and any(str(HELD_P) in x for x in xc), xc[:6])
ok("eight minutes after it was seen, nothing of it is on the public board", not xe, xe[:6])
d = diffs(load(A, "summary-public.json"), load(E, "summary-public.json"))
ok("eight minutes after it was seen, the public prices file is the same as if it had never been seen", not d, d[:6])
spc = json.load(open(os.path.join(C, "summary-public.json"))); spa = json.load(open(os.path.join(A, "summary-public.json")))
ok("eleven minutes after, the public prices count it like any other listing", [r["n"] for r in spc["rows"] if r["item"] == ITEM] > [r["n"] for r in spa["rows"] if r["item"] == ITEM], ([r["n"] for r in spc["rows"]], [r["n"] for r in spa["rows"]]))
cheapC = open(os.path.join(C, "cheap-windia.json")).read() if os.path.isfile(os.path.join(C, "cheap-windia.json")) else ""
json.dump(report, open(os.path.join(outd, "differences.json"), "w"), indent=1)
print(f"{P} passed, {F} failed"); sys.exit(1 if F else 0)
