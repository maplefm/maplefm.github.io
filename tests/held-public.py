"""Does anything about a deal still inside the members' 10-minute head start reach a public file? Made-up listings only.

Method: build the board with and without a handful of deals, with the real builder (tools/snapshot.py runs the real
page). Every public output of the two runs is then compared. Any difference is information about a held listing.
The deals: a plain item 39% under; an equip 39% under; an equip whose good roll is a deal against its own line while it
sits far above the item's overall price (Dec 22 2026: those were public at once); and an equip that is only a deal
against the headline price the pump settles on last, which /price used to quote.
The 10 minutes run from the members' post (data/discord_dealfeed.json); a deal not posted yet waits until no post can
come. Runs: scanned 2 minutes ago and not posted; scanned 11.5 minutes ago and posted 9; the same posted 11 minutes ago;
scanned 16 minutes ago and never posted. The last two must be public.
The Worker's rule (worker/src/hold.js) is asked about the same listings with the summary the build saved, so the two
can't drift apart. Run: python3 tests/held-public.py [repo root] [out dir]
Planted faults: tests/held-public-faults.py."""
import json, os, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
root = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__))); outd = sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp()
ITEM, EQ, ROLL, HEAD = "Steel Plate", "Emerald Earrings", "Work Gloves", "Skull Shield"
HELD_P, HELD_S, EQ_P, EQ_S = 61337, "HeldSellerXq", 6133, "HeldEquipXq"
ROLL_P, ROLL_S, HEAD_P, HEAD_S = 2010007, "HeldRollXq", 60007, "HeldHeadXq"
PRICES, SELLERS, ROOMS = (HELD_P, EQ_P, ROLL_P, HEAD_P), (HELD_S, EQ_S, ROLL_S, HEAD_S), (19, 21, 22, 20)
GLOVES = lambda a: {"ATT": a, "SLOTS": 0, "UP": 5, "_ex": 1, "_ok": 1}
def base_rows(now):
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
    # Work Gloves: cheap low rolls set the item's overall price, the +4 ATT line sells for three times that
    for k in range(13):
        t = now - int((2 + k * 4) * 3600); rows.append({"s": "GlLo%d" % k, "i": ROLL, "p": 900000 + k * 5000, "q": 1, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM4", "c": 3, "x": GLOVES(2)})
    for k in range(10):
        t = now - int((3 + k * 6) * 3600); rows.append({"s": "GlHi%d" % k, "i": ROLL, "p": 3000000 + k * 20000, "q": 1, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM4", "c": 3, "x": GLOVES(4)})
    # Skull Shield: its last ten sales ran low, so its first price is low; the pump then settles on all the clean copies' own
    for k in range(14):
        t = now - int((60 + k * 5) * 3600); rows.append({"s": "ShCl%d" % k, "i": HEAD, "p": 88000 + k * 10, "q": 1, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM4", "c": 3, "x": SHIELD})
    for k in range(10):
        t = now - int((3 + k * 5) * 3600); rows.append({"s": "ShLow%d" % k, "i": HEAD, "p": 74000 + k * 10, "q": 1, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM4", "c": 3, "x": SHIELD})
    return rows
SHIELD = {"WDEF": 150, "SLOTS": 7, "UP": 0, "_ex": 1, "_ok": 1}
def fresh(now, age):
    return [{"s": HELD_S, "i": ITEM, "p": HELD_P, "q": 1, "t": now - age, "fs": now - age, "r": "FM19", "c": 17},
            {"s": EQ_S, "i": EQ, "p": EQ_P, "q": 1, "t": now - age, "fs": now - age, "r": "FM21", "c": 18, "x": {"CRITDMG": 2, "MDEF": 27, "SLOTS": 5, "UP": 0, "_ex": 1, "_ok": 1}},
            {"s": ROLL_S, "i": ROLL, "p": ROLL_P, "q": 1, "t": now - age, "fs": now - age, "r": "FM22", "c": 16, "x": GLOVES(4)},
            {"s": HEAD_S, "i": HEAD, "p": HEAD_P, "q": 1, "t": now - age, "fs": now - age, "r": "FM20", "c": 15}]
def run(name, age, posted=None, world="", seen=None):
    # seen: the last build's first scans, {seller: (minutes ago, on its own line?)}, for a listing seen again since
    now = int(time.time()); extra = fresh(now, age) if age is not None else []      # each run's own clock, so "two minutes old" is true when its board is built
    live = os.path.join(outd, name); os.makedirs(live + "/data", exist_ok=True)
    doc = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 10)), "src": "watcher-shop", "who": "Synth", "inbox": "aaaa", "day": "x", "u": 1, "rows": base_rows(now) + extra}]
    if world:
        for r in doc[0]["rows"]: r["w"] = "Zenith"
    json.dump(doc, open(live + "/data/inbox%s.json" % world, "w"))
    json.dump([{"t": now - posted, "sent": now - posted, "item": r["i"], "s": r["s"], "p": r["p"]} for r in extra] if posted is not None else [], open(live + "/data/discord_dealfeed%s.json" % world.replace("-", "_"), "w"))
    env = dict(os.environ, SNAP_OUT=live + "/snap.json"); env.pop("INBOX_PULL_KEY", None)
    if world: env["SNAP_WORLD"] = "zenith"
    if seen: json.dump({"held": {"%s|%s|%s" % (r["s"].lower(), r["i"].lower(), r["p"]) + ("|x" if seen[r["s"]][1] else ""): now - seen[r["s"]][0] * 60 for r in extra if r["s"] in seen}}, open(live + "/summary.json", "w"))
    r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, live + "/summary.json"], capture_output=True, text=True, timeout=900, env=env)
    if not os.path.isfile(live + "/snap.json"): print("the builder made no board for", name, r.stdout[-400:], r.stderr[-400:]); sys.exit(2)
    NOWS[live] = now * 1000; LOGS[live] = r.stdout + r.stderr
    return live
P = F = 0
def ok(n, c, d=""):
    global P, F
    if c: P += 1; print("ok  ", n)
    else: F += 1; print("FAIL", n, "|", str(d)[:700])
PUBLIC = ["snap.json", "summary-public.json", "cheap-windia.json", "hoverwanted.json", "names.json"]
NOWS, LOGS = {}, {}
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
    elif (isinstance(o, (int, float)) and not isinstance(o, bool) and o in PRICES) or (isinstance(o, str) and (any(x in o for x in SELLERS) or any("Free Market %d" % n in o or o == "FM%d" % n for n in ROOMS))): out.append(path + " = " + str(o)[:40])
    return out
def buckets(n):
    """the UTC hour and day every base sale falls in when a run starts at n. Each run re-reads the clock (the held rows'
    ages are relative to their own build), so the base rows move with it: if the four builds straddle an hour boundary,
    a base sale can land in another hour or day in one run than in another and the with/without comparison differs for
    a reason that has nothing to do with the held listings (seen Dec 19: daily average 10070 vs 10100)."""
    return [(r[k] // 3600, r[k] // 86400) for r in base_rows(n) for k in ("t", "fs", "ss") if isinstance(r.get(k), int)]
# seen again a minute ago: first seen as deals 16 and 14 minutes ago; the gloves were up for hours before their stats were read
SEEN = {HELD_S: (16, False), EQ_S: (14, True), ROLL_S: (300, False), HEAD_S: (16, False)}
for attempt in (1, 2):
    with ThreadPoolExecutor(3) as ex:
        A, B, C, E, G, R, ZA, ZB, ZC = [f.result() for f in [ex.submit(run, *a) for a in (("without", None), ("with-held", 120), ("after-hold", 690, 660), ("edge-just-inside", 690, 540), ("never-posted", 960), ("seen-again", 60, None, "", SEEN),
                                                                                        ("zenith-without", None, None, "-zenith"), ("zenith-held", 690, 540, "-zenith"), ("zenith-after", 690, 660, "-zenith"))]]
    if len({str(buckets(n // 1000)) for n in NOWS.values()}) == 1: break
    print("note: the builds straddled an hour boundary for a base sale; building them again (attempt %d)" % attempt)
else:
    print("could not build the runs inside one hour twice in a row: not run"); sys.exit(2)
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
ok("eleven minutes after the post, the price command quotes them like any other listing", all(any(str(p) in x for x in exact(qc)) for p in PRICES), exact(qc))
rd = lambda d: {x["s"] for r in json.load(open(os.path.join(d, "summary.json")))["rows"] for x in (r.get("rd") or [])}
ok("control: the members' deals list has the equipment deals at once (it is what the Mega Deals post reads), so the run really contained them", {ROLL_S, EQ_S} <= rd(B), sorted(rd(B)))
head = [r for r in json.load(open(os.path.join(B, "summary.json")))["rows"] if r["item"] == HEAD][0]
ok("control: the shield's price moved when the pump settled it, and the listing is a deal only against the settled one", HEAD_P > 0.75 * (head.get("typHead") or 0) > 0 and HEAD_P < 0.75 * head["typ"], (head.get("typHead"), head["typ"]))
ok("the job's public log never says how many listings are held", not any("held back" in LOGS[x] for x in (A, B)) and [l for l in LOGS[A].splitlines() if l.startswith("public board")] == [l for l in LOGS[B].splitlines() if l.startswith("public board")] != [], LOGS[B][-300:])
xc = exact(json.load(open(os.path.join(C, "snap.json")))); xe = exact(json.load(open(os.path.join(E, "snap.json"))))
ok("eleven minutes after the post, the same listings ARE on the public board (price and seller)", all(any(x in y for y in xc) for x in SELLERS + tuple(map(str, PRICES))), xc[:9])
ok("nine minutes after the post, nothing of them is on the public board, though the scan is over 11 minutes old", not xe, xe[:6])
xg = exact(json.load(open(os.path.join(G, "snap.json"))))
ok("never posted and too old to be: public 16 minutes after the scan", all(any(x in y for y in xg) for x in SELLERS), xg[:9])
xr = exact(json.load(open(os.path.join(R, "snap.json")))); hr = json.load(open(os.path.join(R, "summary.json"))).get("held") or {}
ok("seen again: public 15 minutes after the first scan, and seeing it again doesn't restart the wait", any(HELD_S in y for y in xr) and any(HEAD_S in y for y in xr), xr[:9])
ok("seen again: still held 14 minutes after the first scan, and a copy whose stats were only now read waits from now", not any(EQ_S in y or ROLL_S in y for y in xr), xr[:9])
at = lambda s, i, p, x="": round((NOWS[R] / 1000 - (hr.get("%s|%s|%d" % (s.lower(), i.lower(), p) + x) or 0)) / 60)
ok("the first scans are carried to the next build unchanged, and a new wait is written down", (at(HELD_S, ITEM, HELD_P), at(EQ_S, EQ, EQ_P, "|x"), at(ROLL_S, ROLL, ROLL_P), at(ROLL_S, ROLL, ROLL_P, "|x")) == (16, 14, 300, 1), hr)
ok("no public file carries the first scans", not any('"held"' in open(os.path.join(x, f)).read() for x in (B, R) for f in PUBLIC), None)
d = diffs(load(A, "summary-public.json"), load(E, "summary-public.json"))
ok("nine minutes after the post, the public prices file is the same as if they had never been seen", not d, d[:6])
spc = json.load(open(os.path.join(C, "summary-public.json"))); spa = json.load(open(os.path.join(A, "summary-public.json")))
ok("eleven minutes after the post, the public prices count it like any other listing", [r["n"] for r in spc["rows"] if r["item"] == ITEM] > [r["n"] for r in spa["rows"] if r["item"] == ITEM], ([r["n"] for r in spc["rows"]], [r["n"] for r in spa["rows"]]))
# Zenith's board has its own scans, posts and public files
for f in ("snap.json", "summary-zenith-public.json", "cheap-zenith.json"):
    d = diffs(load(ZA, f), load(ZB, f)); marks = exact(json.load(open(os.path.join(ZB, f))))
    ok(f"Zenith, {f}: nine minutes after the post, the file is the same as if the deals had never been seen", not d and not marks, (marks[:4], d[:4]))
xz = exact(json.load(open(os.path.join(ZC, "snap.json")))); qz = quoted(ZB)
ok("Zenith: the price command has nothing of them either, and eleven minutes after the post they are public", not exact(qz) and all(any(x in y for y in xz) for x in SELLERS), (exact(qz), xz[:6]))
# the Worker's own answer on the same listings, from the summary and posts of each run
JS = """import { readFileSync as f } from "node:fs"; const H = await import(process.argv[1]); const out = {};
for (const d of process.argv.slice(2)) { const j = (n) => JSON.parse(f(d + "/" + n, "utf8")); const S = j("summary.json"), t = H.holdTable(S.rows, S.held), p = H.postTimes(j("data/discord_dealfeed.json")), doc = j("data/inbox.json")[0];
  out[d] = doc.rows.filter((r) => H.isHeld(r, t, p, Math.floor(Date.parse(doc.at) / 1000) + 10)).map((r) => r.s); } console.log(JSON.stringify(out));"""
r = subprocess.run(["node", "--input-type=module", "-e", JS, "file://" + root + "/worker/src/hold.js", B, C, E, G, R], capture_output=True, text=True)
try: wk = {k: sorted(v) for k, v in json.loads(r.stdout).items()}
except Exception: wk = {}
ok("the Worker holds back the same listings as the board, and nothing else", wk == {B: sorted(SELLERS), C: [], E: sorted(SELLERS), G: [], R: sorted((EQ_S, ROLL_S))}, wk or r.stderr[-300:])
# when the public board can't be built, the private summary keeps nothing the price command could quote
sys.path.insert(0, root + "/tools")
try:
    from vault import private_summary
    ps = private_summary(json.load(open(os.path.join(C, "summary.json"))), None)["rows"]
    ok("no public board: the price command has no open listing to quote, the deals list and prices stay", not exact([{k: v for k, v in r.items() if k != "rd"} for r in ps]) and not any(k in r for r in ps for k in ("best", "ra", "lad", "v2")) and any(r.get("rd") for r in ps) and all(r.get("typ") for r in ps if r["item"] in (ITEM, EQ, ROLL)), exact(ps)[:5])
except ImportError as e: ok("no public board: the price command has no open listing to quote, the deals list and prices stay", False, e)
json.dump(report, open(os.path.join(outd, "differences.json"), "w"), indent=1)
print(f"{P} passed, {F} failed"); sys.exit(1 if F else 0)
