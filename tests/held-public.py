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
import json, os, re, subprocess, sys, tempfile, time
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
def key(s, i, p):
    """a listing as hold.js writes it down"""
    n = str(s).lower()
    for a, b in (("rn", "m"), ("vv", "w"), ("l", "i"), ("|", "i"), ("t", "f"), ("v", "w")): n = n.replace(a, b)
    return "%s|%s|%s" % (n, str(i).lower(), p)
def run(name, age, posted=None, world="", seen=None, cases=None):
    # seen: what the last build wrote down, {seller: (minutes since protection began, what it looked like)}. cases: a list of
    # situations (see CASES) in place of the four fresh deals
    now = int(time.time()); extra = fresh(now, age) if age is not None else []      # each run's own clock, so "two minutes old" is true when its board is built
    feed, held = [{"t": now - posted, "sent": now - posted, "item": r["i"], "s": r["s"], "p": r["p"]} for r in extra] if posted is not None else [], {}
    for r in extra:
        if seen and r["s"] in seen: held[key(r["s"], r["i"], r["p"])] = [now - seen[r["s"]][0] * 60, seen[r["s"]][1], 1]
    for c in cases or []:
        for m, x, so in c["looks"]:
            q = {"s": c["s"], "i": c["i"], "p": c["p"], "q": 1, "t": now - m * 60, "fs": now - m * 60, "r": c["room"], "c": c["ch"]}
            if x: q["x"] = x
            if so: q["so"] = True; q["ss"] = q["t"]
            extra.append(q)
        if c.get("begun"): held[key(c["s"], c["i"], c["p"])] = [now - c["begun"][0] * 60, c["begun"][1], 1]
        f = c.get("feed")
        if f: feed.append(dict({"t": now - f.get("sent", c["looks"][0][0]) * 60, "item": c["i"], "s": c["s"], "p": c["p"]}, **{k: now - v * 60 if k in ("sent", "maybe", "start", "until") else v for k, v in f.items()}))
    feed.append({"asof": now - 60, "gaps": []})
    live = os.path.join(outd, name); os.makedirs(live + "/data", exist_ok=True)
    doc = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 10)), "src": "watcher-shop", "who": "Synth", "inbox": "aaaa", "day": "x", "u": 1, "rows": base_rows(now) + extra}]
    if world:
        for r in doc[0]["rows"]: r["w"] = "Zenith"
    json.dump(doc, open(live + "/data/inbox%s.json" % world, "w"))
    json.dump(feed, open(live + "/data/discord_dealfeed%s.json" % world.replace("-", "_"), "w"))
    env = dict(os.environ, SNAP_OUT=live + "/snap.json"); env.pop("INBOX_PULL_KEY", None)
    if world: env["SNAP_WORLD"] = "zenith"
    json.dump({"at": (now - 360) * 1000, "held": held}, open(live + "/summary.json", "w"))
    r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, live + "/summary.json"], capture_output=True, text=True, timeout=900, env=env)
    if not os.path.isfile(live + "/snap.json"): print("the builder made no board for", name, r.stdout[-400:], r.stderr[-400:]); sys.exit(2)
    NOWS[live] = now * 1000; LOGS[live] = r.stdout + r.stderr
    return live
P = F = 0
def ok(n, c, d=""):
    global P, F
    if c: P += 1; print("ok  ", n)
    else: F += 1; print("FAIL", n, "|", str(d)[:700])
PUBLIC = ["snap.json", "summary-public.json", "prices-windia.json", "scan-windia.json", "cheap-windia.json", "hoverwanted.json", "names.json"]
NOWS, LOGS = {}, {}
def scrub(o, t0, path=""):
    """Two runs are built seconds apart, so clock readings are made comparable and nothing else is touched: a time is
    kept as its distance from that run's own start, and the fields that are the build's own stopwatch (at, bestAt, and names.json's made, the time the names were worked out) are dropped."""
    if isinstance(o, dict): return {k: scrub(v, t0, path + "/" + k) for k, v in o.items() if k not in ("at", "bestAt", "made")}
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
SEEN = {HELD_S: (16, 5), EQ_S: (14, 9), ROLL_S: (300, 1), HEAD_S: (16, 5)}
# One line a situation from the owner's list (Dec 22 2026), all in one board, each world. looks: (minutes ago, stats, sold).
# begun: (minutes since protection began, what it looked like then: 1 nearly a deal, 5 a deal, 9 a deal on its own line).
# show: may the public have it?
G4, G2 = GLOVES(4), GLOVES(2)
CASES = [
    {"why": "posted, then the typical price fell: it no longer looks like a deal", "i": ITEM, "looks": [(1, None, False)], "begun": (6, 5), "feed": {"sent": 4}, "show": False},
    {"why": "the same, still waiting for its post", "i": ITEM, "looks": [(1, None, False)], "begun": (8, 5), "show": False},
    {"why": "the same, posted before any board noted it", "i": ITEM, "looks": [(3, None, False)], "feed": {"sent": 2}, "show": False},
    {"why": "the same, 11 minutes after its post", "i": ITEM, "looks": [(1, None, False)], "begun": (13, 5), "feed": {"sent": 11}, "show": True},
    {"why": "posted, then its line's price fell", "i": ROLL, "looks": [(1, G4, False)], "begun": (6, 9), "feed": {"sent": 4}, "show": False},
    {"why": "posted, then read again with other stats, so it lands on another line", "i": ROLL, "looks": [(1, G2, False)], "begun": (6, 9), "feed": {"sent": 4}, "show": False},
    {"why": "posted, then seen again with its stats unread", "i": ROLL, "looks": [(1, None, False)], "begun": (6, 9), "feed": {"sent": 4}, "show": False},
    {"why": "posted, left the shop, came back", "i": ITEM, "looks": [(9, None, False), (1, None, False)], "begun": (9, 5), "feed": {"sent": 7}, "show": False},
    {"why": "seen by hours of scans before it became a deal and was posted", "i": ITEM, "looks": [(400, None, False), (90, None, False), (1, None, False)], "begun": (3, 5), "feed": {"sent": 2}, "show": False},
    {"why": "seen by two scanners in one pass", "i": ITEM, "looks": [(2, None, False), (3, None, False)], "begun": (6, 5), "feed": {"sent": 4}, "show": False},
    {"why": "Discord gave no clear answer 8 minutes ago", "i": ITEM, "looks": [(1, None, False)], "begun": (17, 5), "feed": {"maybe": 8}, "show": False},
    {"why": "refused by Discord, 16 minutes in", "i": ITEM, "looks": [(1, None, False)], "begun": (16, 5), "feed": {"tries": 9}, "show": True},
    {"why": "queued for another channel, no receipt", "i": ITEM, "looks": [(1, None, False)], "begun": (17, 5), "feed": {"oid": "q1", "until": 5}, "show": False},
    {"why": "posted at minute 14, 20 minutes in", "i": ITEM, "looks": [(1, None, False)], "begun": (20, 5), "feed": {"sent": 6}, "show": False},
    {"why": "posted after it was public", "i": ITEM, "looks": [(1, None, False)], "begun": (40, 5), "feed": {"sent": 3}, "show": True},
    {"why": "one copy sold, the same seller still has another at that price", "i": ITEM, "looks": [(1, None, True), (1, None, False)], "begun": (6, 5), "feed": {"sent": 4}, "show": False},
    {"why": "sold out inside its 10 minutes: the sale is news", "i": ITEM, "looks": [(5, None, False), (1, None, True)], "begun": (6, 5), "feed": {"sent": 4}, "show": True},
]
for n, c in enumerate(CASES): c.update(s="Case%sXq" % "ABCDEFGHJKMNPQRSU"[n], p=(2700000 if c["i"] == ROLL else 91000) + 101 * n + n * n + 7, room="FM%d" % (n % 9 + 9), ch=21 + n)
# A day's price is the middle of what was seen that day, so the average of two public prices is a public number. No protected
# price may equal one (Dec 23 2026: 92522 lay between 92421 and 92623, and the test failed from 03:00 to 03:10 UTC)
OPEN_P = [c["p"] for c in CASES if c["show"]] + [r["p"] for r in base_rows(int(time.time()))]
SAME = [c["p"] for c in CASES if not c["show"] and any(abs((a + b) / 2 - c["p"]) < 1 for a in OPEN_P for b in OPEN_P)]
if SAME: print("a protected made-up price is also the middle of two public ones, so finding it would prove nothing: not run", SAME); sys.exit(2)
for attempt in (1, 2, 3, 4):      # base sales cross an hour at :00:00, :00:20 and :10:00, so three tries in a row can each meet one
    with ThreadPoolExecutor(3) as ex:
        S, S0, ZS, ZS0, A, B, C, E, G, R, ZA, ZB, ZC = [f.result() for f in [ex.submit(run, *a) for a in (("cases", None, None, "", None, CASES), ("cases-public", None, None, "", None, [c for c in CASES if c["show"]]), ("zenith-cases", None, None, "-zenith", None, CASES), ("zenith-cases-public", None, None, "-zenith", None, [c for c in CASES if c["show"]]), ("without", None), ("with-held", 120), ("after-hold", 690, 660), ("edge-just-inside", 690, 540), ("never-posted", 960), ("seen-again", 60, None, "", SEEN),
                                                                                        ("zenith-without", None, None, "-zenith"), ("zenith-held", 690, 540, "-zenith"), ("zenith-after", 690, 660, "-zenith"))]]
    if len({str(buckets(n // 1000)) for n in NOWS.values()}) == 1: break
    print("note: the builds straddled an hour boundary for a base sale; building them again (attempt %d)" % attempt)
else:
    print("could not build the runs inside one hour four times in a row: not run"); sys.exit(2)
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
at = lambda s, i, p: round((NOWS[R] / 1000 - (hr.get(key(s, i, p)) or [0])[0]) / 60)
ok("when each protection began is carried to the next build unchanged, and a new one is written down", (at(HELD_S, ITEM, HELD_P), at(EQ_S, EQ, EQ_P), at(ROLL_S, ROLL, ROLL_P)) == (16, 14, 1), hr)
ok("no public file carries the protections", not any(('"%s"' % k) in open(os.path.join(x, f)).read() for x in (B, R, S, ZS) for f in PUBLIC + ["summary-zenith-public.json", "cheap-zenith.json"] for k in ("held", "heldNames", "heldOld", "t0") if os.path.isfile(os.path.join(x, f))), None)
# the owner's list, one situation at a time and then all together
for w, d, d0, files in (("Windia", S, S0, PUBLIC), ("Zenith", ZS, ZS0, ["snap.json", "summary-zenith-public.json", "prices-zenith.json", "scan-zenith.json", "cheap-zenith.json", "names.json"])):
    texts = {f: open(os.path.join(d, f)).read() for f in files if os.path.isfile(os.path.join(d, f))}
    snap = texts["snap.json"]
    for c in CASES:
        # (the price as a number of its own: the same digits inside a longer one are not a price. A board built at the very
        # millisecond 1797999092522 "had" the price 92522 in its build time, Dec 23)
        where = [f for f, x in texts.items() if c["s"] in x or (c["p"] > 10000 and re.search(r"(?<![\d.])%d(?!\d)" % c["p"], x))]
        ok(f"{w}: {c['why']}: " + ("public" if c["show"] else "in no public file"), (c["s"] in snap) if c["show"] else not where, where)
    for f in texts:
        df = diffs(load(d0, f), load(d, f)); ok(f"{w}, {f}: no count, cheapest price, typical or flag tells that the protected ones exist", not df, df[:6])
    qs, q0 = quoted(d), quoted(d0); ok(f"{w}: nor does anything the price commands quote", qs == q0, [(k, q0.get(k), qs.get(k)) for k in qs if qs.get(k) != q0.get(k)])
d = diffs(load(A, "summary-public.json"), load(E, "summary-public.json"))
ok("nine minutes after the post, the public prices file is the same as if they had never been seen", not d, d[:6])
spc = json.load(open(os.path.join(C, "summary-public.json"))); spa = json.load(open(os.path.join(A, "summary-public.json")))
ok("eleven minutes after the post, the public prices count it like any other listing", [r["n"] for r in spc["rows"] if r["item"] == ITEM] > [r["n"] for r in spa["rows"] if r["item"] == ITEM], ([r["n"] for r in spc["rows"]], [r["n"] for r in spa["rows"]]))
# Zenith's board has its own scans, posts and public files
for f in ("snap.json", "summary-zenith-public.json", "prices-zenith.json", "scan-zenith.json", "cheap-zenith.json"):
    d = diffs(load(ZA, f), load(ZB, f)); marks = exact(json.load(open(os.path.join(ZB, f))))
    ok(f"Zenith, {f}: nine minutes after the post, the file is the same as if the deals had never been seen", not d and not marks, (marks[:4], d[:4]))
xz = exact(json.load(open(os.path.join(ZC, "snap.json")))); qz = quoted(ZB)
ok("Zenith: the price command has nothing of them either, and eleven minutes after the post they are public", not exact(qz) and all(any(x in y for y in xz) for x in SELLERS), (exact(qz), xz[:6]))
# the Worker's own answer on the same listings, from the summary and posts of each run
JS = """import { readFileSync as f } from "node:fs"; const H = await import(process.argv[1]); const out = {};
for (const d of process.argv.slice(2)) { const j = (n) => JSON.parse(f(d + "/" + n, "utf8")); const z = d.includes("zenith") ? ["-zenith", "_zenith"] : ["", ""], S = j("summary.json"), t = H.holdTable(S), doc = j("data/inbox" + z[0] + ".json")[0], now = Math.floor(Date.parse(doc.at) / 1000) + 10, p = H.holdPosts(j("data/discord_dealfeed" + z[1] + ".json"), now);
  const all = doc.rows.map((r) => r.s + "|" + !!r.so); H.holdDeals([doc], t, p, now * 1000); const left = new Set(doc.rows.map((r) => r.s + "|" + !!r.so));
  const seen = new Set([...left].map((x) => x.split("|")[0]));      // a sale that is news leaves its seller in, though the older open look is gone
  out[d] = [...new Set(all.map((x) => x.split("|")[0]))].filter((x) => !seen.has(x)); } console.log(JSON.stringify(out));"""
r = subprocess.run(["node", "--input-type=module", "-e", JS, "file://" + root + "/worker/src/hold.js", B, C, E, G, R, S, ZS], capture_output=True, text=True)
try: wk = {k: sorted(v) for k, v in json.loads(r.stdout).items()}
except Exception: wk = {}
ok("the Worker holds back the same listings as the board, and nothing else", wk == {B: sorted(SELLERS), C: [], E: sorted(SELLERS), G: [], R: sorted((EQ_S, ROLL_S)), S: sorted(c["s"] for c in CASES if not c["show"]), ZS: sorted(c["s"] for c in CASES if not c["show"])}, wk or r.stderr[-300:])
# The server hands out the uploads of earlier hours too, and opens one only when the summary names a seller of it (mayHold,
# worker/src/index.js). So an old look at a held listing has to be asked about the way the server does it: in an upload of its own
JS = """import { readFileSync as f } from "node:fs"; const H = await import(process.argv[1]); const out = {};
for (const d of process.argv.slice(2)) { const j = (n) => JSON.parse(f(d + "/" + n, "utf8")); const z = d.includes("zenith") ? ["-zenith", "_zenith"] : ["", ""], t = H.holdTable(j("summary.json")), doc = j("data/inbox" + z[0] + ".json")[0], now = Math.floor(Date.parse(doc.at) / 1000) + 10, p = H.holdPosts(j("data/discord_dealfeed" + z[1] + ".json"), now);
  const rows = doc.rows.filter((r) => !r.so && now - r.t > 3600), at = Math.max(...rows.map((r) => r.t)) * 1000, old = Object.assign({}, doc, { at: new Date(at).toISOString(), u: at / 1000, rows }), looks = H.listings([doc], now), open = H.mayHold(JSON.stringify(old), at, t, now * 1000);
  const was = rows.map((r) => r.s); if (open) H.holdDeals([old], t, p, now * 1000, looks);
  out[d] = [was.length, was.filter((s) => !old.rows.some((r) => r.s === s))]; } console.log(JSON.stringify(out));"""
r = subprocess.run(["node", "--input-type=module", "-e", JS, "file://" + root + "/worker/src/hold.js", S, ZS], capture_output=True, text=True)
try: wk = json.loads(r.stdout)
except Exception: wk = {}
hid = sorted(c["s"] for c in CASES if not c["show"] for m, x, so in c["looks"] if m > 60)
for w, d in (("Windia", S), ("Zenith", ZS)):
    n, gone = wk.get(d) or (0, [])
    ok(f"{w}: the server takes a held listing out of the uploads of earlier hours too, and nothing else", hid and n > len(hid) and sorted(gone) == hid, (n, gone, r.stderr[-300:]))
# when the public board can't be built, the private summary keeps nothing the price command could quote
sys.path.insert(0, root + "/tools")
try:
    from vault import private_summary
    ps = private_summary(json.load(open(os.path.join(C, "summary.json"))), None)["rows"]
    ok("no public board: the price command has no open listing to quote, the deals list and prices stay", not exact([{k: v for k, v in r.items() if k != "rd"} for r in ps]) and not any(k in r for r in ps for k in ("best", "ra", "lad", "v2")) and any(r.get("rd") for r in ps) and all(r.get("typ") for r in ps if r["item"] in (ITEM, EQ, ROLL)), exact(ps)[:5])
except ImportError as e: ok("no public board: the price command has no open listing to quote, the deals list and prices stay", False, e)
json.dump(report, open(os.path.join(outd, "differences.json"), "w"), indent=1)
print(f"{P} passed, {F} failed"); sys.exit(1 if F else 0)
