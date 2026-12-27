"""A new equipment deal is found on the next quick check, not after the next board (Dec 22 2026: they reached members about
6 minutes after the scan, and Zenith's by the same wait). tools/discord.py quick_rolls holds a new listing against the
lines the last board saved. This builds real boards (tools/snapshot.py runs the real page) in both worlds, before and
after the new listings arrive, and checks that the quick answer from the first equals the second's own; that anything
unclear waits for the board; and that a deal found quickly is posted once. Then it plants faults in a copy.
Made-up listings only, no network. Run: python3 tests/quick-deals.py            DISCORD_PY=<file> BOARDS=<dir> (planted copies)"""
import importlib.util, io, json, os, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, ROOT + "/tools")
PY = os.environ.get("DISCORD_PY") or ROOT + "/tools/discord.py"
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400])); fails += 0 if c else 1
G, E, H = "Work Gloves", "Emerald Earrings", "Black Knucklevest Pants"
gl = lambda a, **k: dict({"ATT": a, "CRIT": 1, "SLOTS": 0, "UP": 5, "_ex": 1, "_ok": 1}, **k)
ee = {"CRITDMG": 2, "MDEF": 27, "SLOTS": 5, "UP": 0, "_ex": 1, "_ok": 1}
hp = lambda n, **k: dict({"LUK": 3, "HP": n, "WDEF": 20, "SLOTS": 7, "UP": 0, "_ex": 1, "_ok": 1}, **k)      # comes with 5 HP; a drop rolls a little either way
def base(now):
    """two weeks of sales: cheap +2 ATT gloves, dear +4 ones, and one line of earrings"""
    out = []
    def sold(s, i, p, h, x): t = now - int(h * 3600); out.append({"s": s, "i": i, "p": p, "q": 1, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM4", "c": 3, **({"x": x} if x else {})})
    for k in range(13): sold("GlLo%d" % k, G, 900000 + k * 5000, 2 + k * 4, gl(2))
    for k in range(10): sold("GlHi%d" % k, G, 3000000 + k * 20000, 3 + k * 6, gl(4)); sold("EqB%d" % k, E, 60000 + k * 300, 2 + k * 7, ee); sold("PaB%d" % k, H, 90000 + k * 300, 2 + k * 7, hp(4 + k % 3))
    for k in range(150): sold("Ore%s%d" % ("Bo" if k % 2 else "Br", k), "Bronze Ore", 5000 + k * 10, 1 + k, None)      # enough sales that both scanners count
    out.append({"s": "Anchor", "i": "Bronze Ore", "p": 5000, "q": 1, "t": now - 20, "fs": now - 20, "r": "FM2", "c": 1})
    return out
NEW = ("NewGlove", "NewEar", "FairGlove", "LowGlove", "NewPants")      # caught by Bo; Brann saw the equipment sales
def new(now): return [{"s": s, "i": i, "p": p, "q": 1, "t": now - 40, "fs": now - 40, "r": "FM9", "c": 2, "x": x} for s, i, p, x in
                      (("NewGlove", G, 2010007, gl(4)), ("NewEar", E, 36133, ee), ("FairGlove", G, 2990000, gl(4)), ("LowGlove", G, 600000, gl(2)), ("NewPants", H, 51234, hp(6)))]
def docs(rows, now, world, fast=False):
    at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 10)); rows = [dict(r, w="Zenith") if world else r for r in rows]
    return [{"at": at, "src": "watcher-shop", "who": w, "inbox": t, "day": "x", "u": 1, "rows": [r for r in rows if (w == "Bo") == (r["s"] in NEW or r["s"].startswith("OreBo"))]} for w, t in (("Brann", "aaaa"), ("Bo", "bbbb"))]
def build(d, now, world, extra):
    p = os.path.join(d, ("z" if world else "w") + ("1" if extra else "0")); os.makedirs(p + "/data"); sfx = "-zenith" if world else ""
    json.dump(docs(base(now) + (new(now) if extra else []), now, world), open(p + "/data/inbox%s.json" % sfx, "w"))
    env = dict(os.environ); env.pop("INBOX_PULL_KEY", None)
    if world: env["SNAP_WORLD"] = "zenith"
    r = subprocess.run([sys.executable, ROOT + "/tools/snapshot.py", ROOT, p, p + "/data/summary%s.json" % sfx], capture_output=True, text=True, timeout=600, env=env)
    if not os.path.isfile(p + "/data/summary%s.json" % sfx): print("the builder made no board", r.stdout[-400:], r.stderr[-400:]); sys.exit(2)
BO = os.environ.get("BOARDS")
if not BO:
    BO = tempfile.mkdtemp(); NOW = int(time.time()); open(BO + "/now", "w").write(str(NOW))
    with ThreadPoolExecutor(4) as ex: [f.result() for f in [ex.submit(build, BO, NOW, w, x) for w in ("", "Zenith") for x in (0, 1)]]
NOW = int(open(BO + "/now").read()); clock = [NOW]; real_time = time.time; time.time = lambda: clock[0]; time.sleep = lambda s: None
def load(world):
    os.environ["DISCORD_HOOKS"] = json.dumps({"mega_deals": "https://discord.invalid/hook"})
    for k, v in (("DISCORD_WORLD", world), ("DISCORD_OUTBOX", OUT if world else "")):
        if v: os.environ[k] = v
        else: os.environ.pop(k, None)
    spec = importlib.util.spec_from_file_location("dq%d" % len(sys.modules), PY); D = importlib.util.module_from_spec(spec); spec.loader.exec_module(D); D.icon_url = lambda n: ""; return D
OUT = ""; FEEDS = {}
# the wobble rule stands in two places, the page's (assets/board.js wobble) and the quick check's (at_base): the same answer
# for every stat, base and roll a copy can have
js = open(ROOT + "/assets/board.js", encoding="utf-8").read(); w = js[js.index("  function wobble(name, k, bv, dv) {"):]; w = w[:w.index("\n  }") + 4]
STATS = ["HP", "MP", "AVOID", "ACC", "ATT", "MATT", "STR", "DEX", "INT", "LUK", "CRIT", "CRITDMG", "SPEED", "JUMP"]
o = subprocess.run(["node", "-e", "function subKind() { return ''; }\n" + w + "\nvar o = []; %s.forEach(function (k) { for (var b = 0; b <= 400; b++) for (var d = -b; d <= 60; d++) o.push(wobble('', k, b, d) ? 1 : 0); }); process.stdout.write(o.join(''));" % json.dumps(STATS)], capture_output=True, text=True)
D = load(""); mine = "".join("1" if d and D.at_base(k, {k: b + d}, b) == b else "0" for k in STATS for b in range(401) for d in range(-b, 61))
page = "".join(c if d else "0" for c, d in zip(o.stdout, (d for k in STATS for b in range(401) for d in range(-b, 61))))
ok("the quick check and the page agree on what a wobble is", len(page) == len(mine) > 1000000 and "1" in mine and page == mine, (len(page), len(mine), o.stderr[-300:]))
for world in ("", "Zenith"):
    name, z = world or "Windia", "z" if world else "w"; sfx = "-zenith" if world else ""
    J = lambda k: {r["item"]: r for r in json.load(open(BO + "/%s%d/data/summary%s.json" % (z, k, sfx)))["rows"]}
    before, after = J(0), J(1); D = load(world); rows = new(NOW)
    quick = lambda *rs, who="Bo", exact=True, sold={}: [q for r in rs for q in D.quick_rolls(before[r["i"]], [(who, r, exact)], sold, NOW)]
    deals = {q["s"]: q for q in quick(*rows) if 1 - q["p"] / q["typ"] >= 0.25}; real = {d["s"]: d for r in after.values() for d in r.get("rd") or []}
    ok(f"{name}: the new board lists the new deals (so the listings were really in it)", set(real) == {"NewGlove", "NewEar", "LowGlove", "NewPants"}, sorted(real))
    ok(f"{name}: the quick check finds the same ones from the board before, and not the fair one", set(deals) == set(real), sorted(deals))
    # the listings changed nothing in their lines' own sales, so every figure must be the same
    show = lambda d: {k: d.get(k) for k in ("p", "g", "slots", "typ", "n", "who", "grade", "line")}
    ok(f"{name}: with the same price, line, sales and scanners", deals and all(show(deals[s]) == show(real[s]) for s in deals if s in real), [(show(deals[s]), show(real[s])) for s in deals if s in real][:1])
    g = rows[0]; v = lambda **k: dict(g, x={a: b for a, b in dict(g["x"], **k).items() if b is not None})
    for what, r, kw in (("read by a scanner whose stats aren't sure", g, {"exact": False}), ("no slots read", v(SLOTS=None), {}), ("no scroll count read", v(UP=None), {}), ("other slots left", v(SLOTS=1), {}), ("other scrolls passed", v(UP=4), {}),
                        ("a roll with no line", v(ATT=3), {}), ("another stat on it too", v(STR=2), {}), ("the board's own stand-in read", v(g=2), {}), ("already sold", g, {"sold": {("newglove", G, g["p"]): NOW - 30}}), ("the scanner's own shop", g, {"who": "NewGlove"}),
                        ("a price too low to be a real read", dict(g, p=20000), {}), ("scanned over 12 minutes ago", dict(g, t=NOW - 800), {}), ("a stack", dict(g, q=2), {})):
        ok(f"{name}: {what}: waits for the board", quick(g) and not quick(r, **kw), quick(r, **kw))
    e = rows[1]; ok(f"{name}: a stat the item comes with but the read lacks: waits", quick(e) and not quick(dict(e, x={k: b for k, b in e["x"].items() if k != "CRITDMG"})))
    # ... also where another line is a copy that lost that stat: a missed read must not pass for one
    lost = dict(before[E], hl=before[E]["hl"] + [[90000, 5, 0, {"CRITDMG": 0}, {"k": "0|0|CRITDMG-2", "who": ["brann"]}]])
    ok(f"{name}: a missed stat is never taken for a copy that lost it", not D.quick_rolls(lost, [("Bo", dict(e, x={k: b for k, b in e["x"].items() if k != "CRITDMG"}), True)], {}, NOW))
    # a drop's own small wobble on HP is no line of its own (the board's rule); a scroll's HP, a lost line or another base is
    h = rows[4]; hq = lambda **k: quick(dict(h, x={a: b for a, b in dict(h["x"], **k).items() if b is not None}))
    ok(f"{name}: one HP over or under the item's usual is the same line", [len(hq(HP=n)) for n in (4, 5, 6)] == [1, 1, 1], [hq(HP=n) for n in (4, 5, 6)])
    ok(f"{name}: more HP than a drop's wobble: waits for the board", not any(hq(HP=n) for n in (3, 7, 15)), [hq(HP=n) for n in (3, 7, 15)])
    ok(f"{name}: no HP line on an item that comes with HP, or another base read: waits", not hq(HP=None) and not hq(HP=6, HP_b=6), (hq(HP=None), hq(HP=6, HP_b=6)))
    ok(f"{name}: only HP, MP and avoid wobble: one LUK over is another line", not hq(LUK=4), hq(LUK=4))
    # the whole job: found from the fast lane with the old board, then the new board and its scans arrive
    d = tempfile.mkdtemp(); os.makedirs(d + "/data"); OUT = d + "/data/discord_zenith_out.json"; D = load(world); posts = []
    def urlopen(req, timeout=0):
        if "discord.invalid" not in str(getattr(req, "full_url", req)): raise OSError("only the post counts here")
        posts.append(json.loads(req.data)); return io.BytesIO(b'{"id":"1","channel_id":"2"}')
    D.urllib.request.urlopen = urlopen
    def job(board, inbox, fast, week=200):
        S = json.load(open(BO + "/%s%d/data/summary%s.json" % (z, board, sfx))); S["who"] = [{"name": "Brann", "sales": 500, "week": 200}, {"name": "Bo", "sales": 500, "week": week}]
        json.dump(S, open(d + "/data/summary%s.json" % sfx, "w")); json.dump(docs(base(NOW) + (rows if inbox else []), NOW, world), open(d + "/data/inbox%s.json" % sfx, "w"))
        json.dump(docs(rows, NOW, world) if fast else [], open(d + "/fast.json", "w")); os.environ["FAST_DOCS"] = d + "/fast.json"
        D.job_deals(d + "/data", d + "/data/summary%s.json" % sfx, d + "/data/state.json"); clock[0] += 15; os.environ.pop("FAST_DOCS")
        return len(posts) + len([1 for e in (json.load(open(OUT)) if os.path.exists(OUT) else []) if e.get("kind") == "mega_deals"])
    feed = lambda: [x["s"] for x in json.load(open(d + "/data/discord_dealfeed%s.json" % ("_zenith" if world else ""))) if x.get("item")]      # the last entry is the job's own report
    clock[0] = NOW; n = job(0, 0, 0); ok(f"{name}: no new listing, no post", n == 0, n)
    n = job(0, 0, 1, 40); ok(f"{name}: a scanner the board doesn't trust yet (under 50 sales this week) can't call one", n == 0, n)
    n1 = job(0, 0, 1); n2 = job(0, 0, 1); f1 = feed()
    ok(f"{name}: posted from the fast lane, before any new board", n1 >= 1 and "NewGlove" in f1, (n1, f1))
    n3 = job(1, 1, 1); n4 = job(1, 1, 0); f2 = feed()
    FEEDS[world] = d + "/data/discord_dealfeed%s.json" % ("_zenith" if world else "")
    ok(f"{name}: the board that comes after posts none of them again", n4 == n2 and sorted(f2) == sorted(set(f2)) and sorted(f1) == sorted(f2), (n1, n2, n3, n4, f1, f2))
# A quick post is out before any board has seen the listing, so the first board that does may price its line differently.
# It was posted: whatever prices do, it stays out of the public files for its 10 minutes, and is in them after. (Zenith's
# post time is the Worker's receipt, so here it is set the way tools/zflush.py does.)
def moved(now, to):
    out = []
    for i, p, x in ((G, {"falls": 2300000, "rises": 4600000}[to], gl(4)), (E, {"falls": 43000, "rises": 95000}[to], ee)):
        for k in range(14): t = now - 300 - k * 240; out.append({"s": "Mv%s%d" % (i[:2], k), "i": i, "p": p + k * 100, "q": 1, "t": t - 60, "fs": t - 60, "ss": t, "so": True, "r": "FM4", "c": 3, "x": x})
    return out
def after_post(world, case, ago):
    """the pump's next board, `ago` seconds after the post: what its public files say about the posted listings"""
    now = int(real_time()); d = tempfile.mkdtemp(); os.makedirs(d + "/data"); sfx = "-zenith" if world else ""; out = d + "/summary%s.json" % sfx
    feed = json.load(open(FEEDS[world])); told = {e["s"] for e in feed if e.get("item")}
    for e in feed:
        if e.get("item"): e.update(t=now - ago, sent=now - ago, start=now - ago - 40)
        else: e.update(asof=now - 5, gaps=[])
    json.dump(feed, open(d + "/data/discord_dealfeed%s.json" % ("_zenith" if world else ""), "w"))
    rows = [dict(x, t=now - 30, fs=now - ago - 40) for x in new(now) if x["s"] in ("NewGlove", "NewEar")]
    if case == "reread": rows = [dict(x, x=dict(x["x"], **({"ATT": 2} if x["i"] == G else {"MDEF": 25}))) for x in rows]
    json.dump(docs(base(now) + rows + (moved(now, case) if case in ("falls", "rises") else []), now, world), open(d + "/data/inbox%s.json" % sfx, "w"))
    open(out, "w").write(open(BO + "/%s0/data/summary%s.json" % ("z" if world else "w", sfx)).read())      # the board the quick check used
    env = dict(os.environ, SNAP_OUT=d + "/snap.json"); [env.pop(k, None) for k in ("INBOX_PULL_KEY", "FAST_DOCS")]
    if world: env["SNAP_WORLD"] = "zenith"
    r = subprocess.run([sys.executable, ROOT + "/tools/snapshot.py", ROOT, d, out], capture_output=True, text=True, timeout=600, env=env)
    pub = [f for f in ("snap.json", "summary%s-public.json" % sfx, "cheap-windia.json", "hoverwanted.json") if os.path.isfile(d + "/" + f)]
    typ = {x["item"]: x.get("typ") for x in json.load(open(out))["rows"]}
    return told, "public board: built" in r.stdout and len(pub) > 1, [(f, w) for f in pub for w in ("2010007", "36133", "NewGlove", "NewEar", '"FM9"', "Free Market 9") if w in open(d + "/" + f, encoding="utf-8").read()], typ
if not os.environ.get("DISCORD_PY"):
    CASES = [(w, c, a) for w in ("", "Zenith") for c, a in (("falls", 240), ("rises", 240), ("reread", 240), ("rises", 560), ("same", 660))]
    with ThreadPoolExecutor(4) as ex: got = dict(zip(CASES, ex.map(lambda c: after_post(*c), CASES)))
    says = {"falls": "the usual price falls so it no longer looks like a deal", "rises": "the usual price rises", "reread": "it is read again with other stats"}
    for (w, c, a), (told, built, seen, typ) in got.items():
        name = w or "Windia"; ok(f"{name}: {c}, {a} s: the public files were built, for listings the quick check had posted", built and {"NewGlove", "NewEar"} <= told, (told, built))
        if c == "same": ok(f"{name}: 11 minutes after the post it is public", {"2010007", "36133"} <= {x for _, x in seen}, seen)
        else: ok(f"{name}: posted, then {says[c]}: still nothing public {a // 60} minutes after the post", not seen, seen)
if not fails and not os.environ.get("DISCORD_PY"):
    src = open(PY, encoding="utf-8").read(); i = src.index("def quick_rolls("); j = src.index("\ndef ", i + 10); fn = src[i:j]
    def plant(name, a, b, want, whole=False):
        bad = src.replace(a, b) if whole else src[:i] + fn.replace(a, b) + src[j:]; f = tempfile.mktemp(suffix=".py"); open(f, "w", encoding="utf-8").write(bad)
        o = subprocess.run([sys.executable, os.path.abspath(__file__)], env=dict(os.environ, DISCORD_PY=f, BOARDS=BO), capture_output=True, text=True); L = o.stdout.splitlines()
        ok("planted: " + name, bad != src and "Traceback" not in o.stderr and all(any(l.startswith("FAIL " + w) and want in l for l in L) for w in ("Windia", "Zenith")), (o.stdout[-200:], o.stderr[-300:]))
    plant("slots aren't compared", 'e[1] == x.get("SLOTS") and ', "", "other slots left", True)
    plant("passed scrolls aren't compared", 'and e[2] == x.get("UP")', "", "other scrolls passed", True)
    plant("other stats aren't compared", ".get(k, b) for k, b in base.items())]", ".get(k, b) for k, b in base.items() if k == 'ATT')]", "another stat on it", True)
    plant("HP has to be the item's usual exactly", "at_base(k, x, b) ==", "x.get(k, 0) ==", "is the same line", True)
    plant("any HP counts as the item's usual", "at_base(k, x, b) ==", "(b if k == 'HP' else x.get(k, 0)) ==", "than a drop's wobble", True)
    plant("every stat may wobble", 'k in ("HP", "MP", "AVOID") and ', "", "one LUK over", True)
    plant("an unsure read counts", "if not exact or ", "if ", "aren't sure")
    plant("a missed stat counts as the item's usual", "None if b else 0", "0", "copy that lost it")
    plant("a sold listing counts", " or sold.get((s, r.get(\"i\"), u), 0) >= t - 60", "", "already sold")
    plant("any scanner may call", ' and str(who).lower() in steady', "", "doesn't trust yet", True)
    plant("the quick check is not used", "quick_rolls(it, fresh[it[\"item\"]], sold, now)", "[]", "before any new board", True)
print("FAILED" if fails else "all passed"); sys.exit(1 if fails else 0)
