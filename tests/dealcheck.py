"""tools/dealcheck.py: a gap between the Mega Deals posted and the site's list is noticed by itself, in either world, and an
ordinary day is quiet. The faults of Dec 22 2026 are replayed with the real deals job and made-up listings; no network.
Run: python3 tests/dealcheck.py"""
import json, os, re, shutil, subprocess, sys, tempfile, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.join(ROOT, "tools"))
import dealcheck, health
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400])); fails += 0 if c else 1
NOW = int(time.time()); W = {"Windia": "", "Zenith": "_zenith"}
def day(posted=60, keep=lambda k: True, sent=lambda k: True, quiet=200, full=NOW - 3 * 86400, scans=2500, fresh=0, wait=60):
    """a day's records for both worlds; keep/sent pick the entries the site's list has and Discord confirmed"""
    d = tempfile.mkdtemp()
    for sfx in W.values():
        ts = [NOW - 3600 - k * 1300 for k in range(posted)] + [NOW - 600] * fresh
        json.dump({"deals_full": full, "deals_last": {"seller%d|made up item" % k: [t, 1000 + k] for k, t in enumerate(ts)}}, open(d + "/discord_deals%s.json" % sfx, "w"))
        feed = [dict({"t": t, "key": "seller%d|made up item|%d" % (k, 1000 + k), "item": "Made Up Item", "scan": t + 2 - wait}, **({"sent": t + 2} if sent(k) else {})) for k, t in enumerate(ts) if keep(k) and k < posted]
        json.dump(feed + [{"t": NOW - k * 400, "key": "q%d|x|1" % k, "item": "X", "ping": False, "sent": NOW - k * 400} for k in range(quiet)], open(d + "/discord_dealfeed%s.json" % sfx, "w"))
        json.dump([{"src": "watcher-shop", "rows": [{"t": NOW - k * 30} for k in range(scans)]}], open(d + "/inbox%s.json" % sfx.replace("_", "-"), "w"))
    return d
flags = lambda d: dealcheck.run(d, NOW)["flags"]
r = dealcheck.run(day(), NOW); ok("an ordinary day: quiet, everything counted", not r["flags"] and all(r["worlds"][w]["posted"] == r["worlds"][w]["listed"] == 60 for w in W), r)
f = flags(day(keep=lambda k: k % 9 == 0)); ok("most posts missing from the list (Zenith, Dec 22): both worlds say so", len(f) == 2 and all("53 of 60" in x for x in f), f)
f = flags(day(keep=lambda k: k < 25)); ok("a list cut to its newest hours (Windia, Dec 22) is noticed", len(f) == 2 and all("missing from the site's list" in x for x in f), f)
ok("a few odd ones are not an alarm", not flags(day(keep=lambda k: k % 15 != 0)), flags(day(keep=lambda k: k % 15 != 0)))
f = flags(day(sent=lambda k: k % 3 != 0)); ok("posts Discord never confirmed are noticed", len(f) == 2 and all("never confirmed 20 of 60" in x for x in f), f)
f = flags(day(posted=0)); ok("scans all day and not one deal: noticed", len(f) == 2 and all("no Mega Deal posted" in x for x in f), f)
ok("a quiet world is not", not flags(day(posted=0, scans=100)))
r = dealcheck.run(day(wait=400), NOW); ok("posts that come late are noticed, with how late", len(r["flags"]) == 2 and all("over 6.7 minutes" in x for x in r["flags"]) and r["worlds"]["Zenith"]["wait"]["half"] == 6.7, r)
ok("posts within minutes are not", not flags(day(wait=170)))
d = day(); fp = d + "/discord_dealfeed.json"; fd = json.load(open(fp)); big = [x for x in fd if x.get("ping") is not False]; json.dump(fd + [dict(x) for x in big[:6]], open(fp, "w"))
f = flags(d); ok("deals posted twice are noticed", f == ["Windia: 6 Mega Deals were posted twice"], f)
d = day(posted=20, quiet=0); sp = d + "/discord_deals.json"; s = json.load(open(sp)); s["deals_skip"] = {"a|x|1": [NOW - 9000, "repeat"], "b|x|1": [NOW - 9000, "cap"], "c|x|1": [NOW - 9000, "late"], "d|x|1": [NOW - 60, "late"], "seller3|made up item|1003": [NOW - 9000, "late"]}; json.dump(s, open(sp, "w"))
w = dealcheck.run(d, NOW)["worlds"]["Windia"]; ok("every deal found is counted once, with why it wasn't posted", w["found"] == 23 and w["skipped"] == {"cap": 1, "late": 1, "repeat": 1} and not w["doubled"], w)
s["deals_extra"] = [[NOW - 9000, "Made Up Item", 100, 50000, 20000], [NOW - 5000, "Made Up Item", 90, 110000, 50000], [NOW - 60, "Made Up Item", 80, 300000, 110000], [NOW - 90000, "Made Up Item", 70, 70000, 30000]]; json.dump(s, open(sp, "w"))
w = dealcheck.run(d, NOW)["worlds"]; ok("posts past an item's limit are counted per world with their profit, not the last 45 minutes or older days", (w["Windia"]["extra"], w["Zenith"]["extra"]) == ({"n": 2, "profit": 160000}, {"n": 0, "profit": 0}), w)
r = dealcheck.run(day(fresh=20), NOW); ok("deals from the last 45 minutes are never counted (some are still the members' own)", not r["flags"] and r["worlds"]["Windia"]["posted"] == 60, r)
ok("the day this starts, older posts aren't held against it", not flags(day(keep=lambda k: k < 25, full=NOW - 3600 - 24 * 1300)))
d = day(); os.remove(d + "/discord_dealfeed_zenith.json"); f = flags(d); ok("a list that is gone altogether is noticed", len(f) == 1 and f[0].startswith("Zenith: 60 of 60"), f)
json.dump([], open(d + "/discord_deals_zenith.json", "w")); dealcheck.run(d, NOW); ok("a broken record doesn't stop the check", True)

# the real deals job, its two records, and the old faults put back
def job(world, keep=None, lose_feed=False):
    d = tempfile.mkdtemp(); os.makedirs(d + "/tools"); os.makedirs(d + "/data"); sfx = "_zenith" if world else ""
    for f in os.listdir(ROOT + "/tools"):
        if f.endswith((".py", ".mjs")): os.symlink(ROOT + "/tools/" + f, d + "/tools/" + f)
    os.symlink(ROOT + "/worker", d + "/worker")
    if keep: os.remove(d + "/tools/hold.py"); open(d + "/tools/hold.py", "w").write(keep)
    code = '''import sys, time, json, os
sys.path.insert(0, sys.argv[1] + "/tools"); os.environ.pop("DISCORD_HOOKS", None); import discord as D
D.resale = lambda typ, u, s, others, now: typ * 0.95      # what other shops ask and got: tests/deal-resale.py
D.post = lambda *a, **k: (D.LAST.update(status="delivered"), True)[1]; D.scan_docs = lambda p: iter(()); D.icon_url = lambda i: None; real = time.time; now = int(real())
data, sfx, lose = sys.argv[1] + "/data", sys.argv[2], sys.argv[3] == "1"
for k in range(26):
    time.time = lambda: now - 86000 + k * 3200
    rd = lambda s, p, typ: {"s": s, "p": p, "q": 1, "t": int(time.time()), "typ": typ, "n": 4, "who": ["brann"], "by": "dopdop", "grade": "+5 LUK", "g": 5}
    rows = [{"item": "Made Up Cape", "equip": True, "typ": 5e5, "rd": [rd("big%d" % k, 300000 + k, 600000)]}] + [{"item": "Small %d" % j, "equip": True, "typ": 500, "rd": [rd("s%d-%d" % (k, j), 300, 500)]} for j in range(40)]
    if k % 3 == 0: rows[0]["item"] = "Made Up Cape %d" % k
    json.dump({"rows": rows, "who": [{"name": "dopdop", "sales": 500}, {"name": "brann", "sales": 500}]}, open(data + "/s.json", "w"))
    fp = data + "/discord_dealfeed" + sfx + ".json"; was = open(fp).read() if os.path.exists(fp) else "[]"
    D.job_deals(data, data + "/s.json", data + "/discord_deals" + sfx + ".json")
    if lose and k % 8: open(fp, "w").write(was)
'''
    r = subprocess.run([sys.executable, "-c", code, d, sfx, "1" if lose_feed else "0"], env=dict(os.environ, **({"DISCORD_WORLD": "Zenith"} if world else {})), capture_output=True, text=True)
    if r.returncode: print(r.stderr[-600:])
    return dealcheck.run(d + "/data")
src = open(ROOT + "/tools/hold.py", encoding="utf-8").read(); bad = src.replace("KEEP_S, KEEP_MAX = 25 * 3600, 5000", "KEEP_S, KEEP_MAX = 25 * 3600, 400")
for world in ("", "Zenith"):
    n = world or "Windia"; r = job(world); w = r["worlds"].get(n) or {}
    ok(f"{n}: the real job's own records agree over a day of 1,000 deals", w.get("posted", 0) >= 10 and w["posted"] == w["listed"] and w["wait"]["n"] == w["posted"] and w["wait"]["p95"] >= w["wait"]["half"] and w["found"] == w["posted"] + w["small"] + sum(w["skipped"].values()) and not r["flags"], r)
    r = job(world, lose_feed=True); ok(f"{n}: the list not saved by the quick checks: noticed", any("missing from the site's list" in x for x in r["flags"]), r)
    r = job(world, bad); ok(f"{n}: the list cut to 400 again: noticed", bad != src and any("missing from the site's list" in x for x in r["flags"]), r)

# from the pump's health file to the owner
d = day(keep=lambda k: k % 9 == 0); sys.argv = ["health.py", d, d + "/health.json"]; health.main(); h = json.load(open(d + "/health.json"))
made = os.path.exists(d + "/dealcheck.json"); ok("the private file is written", made)
priv = json.load(open(d + "/dealcheck.json")) if made else {"flags": [], "worlds": {"Zenith": {"listed": None}}, "at": 0}
ok("the counts and times are kept in the private archive's own file", len(priv["flags"]) == 2 and priv["worlds"]["Zenith"]["listed"] == 7 and abs(priv["at"] / 1000 - time.time()) < 600, priv)
ok("the public health file says what is wrong and holds no number of ours", h["deals"] == {"flags": ["Windia: some posted Mega Deals are missing from the site's list", "Zenith: some posted Mega Deals are missing from the site's list"]}, h["deals"])
for f in ("Windia: 9 Mega Deals were posted twice", "Zenith: Discord never confirmed 9 of 20 Mega Deals", "Windia: half the Mega Deals reached members over 9 minutes after their scan (9 in 10 within 12)", "Zenith: no Mega Deal posted in 24 hours, with 5,000 shop listings scanned", "the deal comparison could not run (KeyError)", "Windia: 7 things nobody has named yet"):
    p = dealcheck.public({"flags": [f], "worlds": {"Windia": {"posted": 9}}}); ok("public words for: " + f, len(p["flags"]) == 1 and list(p) == ["flags"] and not re.search(r"\d|KeyError", p["flags"][0]) and len(p["flags"][0]) > 20, p)
pump = open(ROOT + "/.github/workflows/pump.yml", encoding="utf-8").read(); ok("the price job never copies that file to the public branch", "dealcheck" not in pump)
wild = set(re.findall(r"/tmp/arch/(?:data/)?[^\s\"';)]*\*[^\s\"';)]*", pump)); known = {"/tmp/arch/data/*-icons.json", "/tmp/arch/data/watcher*.json", "/tmp/arch/data/records-*.json"}
ok("the price job copies archive files to the public side by name, never all of them", not re.search(r"cp -\w*[rRa]\w* +\"?/tmp/arch|rsync[^\n]*/tmp/arch", pump) and wild == known, sorted(wild ^ known))
wd = open(ROOT + "/tools/watchdog.py", encoding="utf-8").read(); part = re.search(r'try:\n    hj = json\.loads\(body\).*?no health file yet", ms\)\n', wd, re.S).group(0)
def owner(h):
    got = {}; exec(part, {"json": json, "body": json.dumps(h), "NOW": time.time(), "ms": 1, "check": lambda n, o, detail="", ms=None: got.update({n: (o, detail)})}); return got
g = owner(h); ok("the watchdog tells the owner in plain words", g["Mega Deals list"][0] is False and "Zenith: some posted Mega Deals are missing" in g["Mega Deals list"][1] and "Scanner health" in g, g)
d = day(); sys.argv = ["health.py", d, d + "/health.json"]; health.main(); g = owner(json.load(open(d + "/health.json"))); ok("and is quiet on an ordinary day", g["Mega Deals list"][0] is True, g)
g = owner({"at": time.time() * 1000, "flags": []}); ok("an older health file without it raises nothing", "Mega Deals list" not in g and g["Scanner health"][0], g)
print("FAILED" if fails else "all passed"); sys.exit(1 if fails else 0)
