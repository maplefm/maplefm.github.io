"""tools/aftercheck.py, tools/creditcheck.py, the nightly part of tools/archivewatch.py, and how the watchdog uses them.
Made-up answers, people and credits. No network.  Run: python3 tests/aftercheck.py"""
import base64, calendar, contextlib, copy, datetime, io, json, os, re, sys, tempfile, time
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")); sys.path.insert(0, os.path.join(ROOT, "tools"))
import aftercheck as A, archivewatch as W, creditcheck as C
fails = 0
def ok(n, c, x=""):
    global fails; fails += not c; print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
NOW = 1798900000                                  # Jan 2 2027, 9:26 AM Eastern
iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))
et = lambda d, h, m=0: datetime.datetime(2027, 1, d, h, m, tzinfo=A.ET).timestamp()

# 1. the site is the newest version
files = ["index.html"] + ["p%d/index.html" % i for i in range(9)]; site = {f: f.encode() for f in files}
same = lambda live=None, main=None, age=3 * 3600: A.same_site((live or site).get, (main or site).get, files, NOW - age, NOW)
ok("same: fine", same()[0] and "10 pages" in same()[1], same())
r = same(dict(site, **{"p3/index.html": b"old"}))
ok("one old page long after a release: red, and it is named", not r[0] and "/p3/" in r[1], r)
ok("the same just after a release: on its way", same(dict(site, **{"p3/index.html": b"old"}), age=600)[0])
ok("a page main no longer has is not asked for", same(main={k: v for k, v in site.items() if k != "p2/index.html"}, live={k: v for k, v in site.items() if k != "p2/index.html"})[0])
ok("most pages not answering: red, never a pass", not same({f: site[f] for f in files[:3]})[0] and not A.same_site(lambda f: None, site.get, files, 0, NOW)[0])
n = []; A.same_site(lambda f: n.append(f), site.get, files, 0, NOW); ok("a site that doesn't answer is asked four times, not for every page", len(n) == 4, n)
ok("one page not answering is the page check's business", same({f: site[f] for f in files[1:]})[0])
urls = ["https://maplefm.gg/"] + ["https://maplefm.gg/item/i%d/" % i for i in range(999)] + ["https://maplefm.gg/terms.html"]
ok("addresses become files", [A.file_of(u) for u in (urls[0], urls[1], urls[-1])] == ["index.html", "item/i0/index.html", "terms.html"])
a, b = A.picks(urls, NOW), A.picks(urls, NOW + 3600)
ok("other pages every hour, 8 at a time", len(set(a)) == 8 and a != b and A.picks(urls, NOW) == a and A.picks([], NOW) == [], (a, b))
ok("in a week most of a small site had its turn", len({p for h in range(168) for p in A.picks(urls, NOW + h * 3600)}) > 700)

# 2. the daily item pages
g = lambda age, st=200: lambda path: (st, [{"commit": {"committer": {"date": iso(NOW - age * 3600)}}}])
ok("item pages rebuilt 30 hours ago: fine", A.pages_built(g(30), NOW)[0]); ok("41 hours: red", not A.pages_built(g(41), NOW)[0])
ok("GitHub silent: no verdict", A.pages_built(g(1, 0), NOW) is None); ok("no build found: red", not A.pages_built(lambda p: (200, []), NOW)[0])

# 3. items in each world
d = lambda w, z: "Windia %d items, 6 min old; Zenith %d items, 0 min old (read on try 2)" % (w, z)
o, _, k = A.item_count(d(1950, 1400), None, NOW); ok("first look: fine", o and k == {"Windia": [[NOW, 1950]], "Zenith": [[NOW, 1400]]}, k)
ok("a small loss is ordinary", A.item_count(d(1900, 1350), k, NOW + 3600)[0])
r = A.item_count(d(1950, 1100), k, NOW + 3600); ok("Zenith loses a fifth: red, Zenith only", not r[0] and "Zenith" in r[1] and "Windia" not in r[1], r)
r = A.item_count(d(1950, 1100), r[2], NOW + 2 * 3600); ok("still red an hour later", not r[0])
ok("after a day the new number is the normal one", A.item_count(d(1950, 1100), r[2], NOW + 90000 + 3600)[0])
ok("unread prices are not zero items", A.item_count("Windia prices can't be read (status 503, 3 tries)", k, NOW)[0])

# 4. report and posts
P = lambda day="2027-01-01", potd="2027-01-02", **x: dict({"Market Close post": day, "price of the day": potd, "Windia's nightly post": day, "Zenith's nightly post": day}, **x)
ok("all there in the morning: fine", A.reports("2027-01-01", P(), et(2, 8))[0], A.reports("2027-01-01", P(), et(2, 8)))
ok("at 3 AM yesterday's may still be missing", A.reports("2026-12-31", P("2026-12-31", "2027-01-01"), et(2, 3))[0])
ok("at 6:59 AM too, at 7 AM not", A.reports("2026-12-31", P("2026-12-31", "2027-01-01"), et(2, 6, 59))[0] and not A.reports("2026-12-31", P("2026-12-31", "2027-01-01"), et(2, 7))[0])
for n in P():
    r = A.reports("2027-01-01", P(**{n: "2026-12-31" if n != "price of the day" else "2027-01-01"}), et(2, 8)); ok("only %s missing: red, and named alone" % n, not r[0] and n in r[1] and r[1].count("last for") == 1, r)
r = A.reports("2026-12-31", P(), et(2, 8)); ok("the page missing: red", not r[0] and "page" in r[1], r)
ok("a record without a day: red", not A.reports("2027-01-01", P(**{"Market Close post": ""}), et(2, 8))[0])
r = A.reports("2027-01-01", P(**{"Market Close post": None}), et(2, 8)); ok("not read: said, not red", r[0] and "4 of 5" in r[1] and "not read" in r[1], r)
r = A.reports("2027-01-01", None, et(2, 8)); ok("no post read at all: said", r[0] and "1 of 5" in r[1] and "not read" in r[1], r)

# 5. the private record: how many, never which
rec = lambda good=True, age=600: {"at": NOW - age, "ok": good}; jb = lambda bad=0, of=3: {"at": NOW - 60, "bad": bad, "of": of}
r = A.private_record(rec(), jb(), None, NOW); fine = r[1]; ok("fine", r[0], r)
r = A.private_record(rec(False), jb(), None, NOW); ok("the record is not fine: red", not r[0] and "1 of our 4" in r[1], r)
ok("a job is red: the same words", A.private_record(rec(), jb(1), None, NOW)[1] == r[1])
ok("a record of 7 hours ago: red", not A.private_record(rec(age=7 * 3600), jb(), None, NOW)[0])
none = {"at": 0, "ok": False}; r = A.private_record(none, jb(), None, NOW); ok("no record yet in the first hours: fine", r[0] and r[1] == fine, r)
ok("still none after 13 hours: red", not A.private_record(none, dict(jb(), at=NOW + 13 * 3600 - 60), r[2], NOW + 13 * 3600)[0])
ok("gone after it was there: red at once", not A.private_record(none, jb(), A.private_record(rec(), jb(), None, NOW)[2], NOW)[0])
nokey = {"at": NOW - 60, "nokey": 1}; words = lambda good, j: A.private_record(rec(good), j, None, NOW)
ok("without the key nobody can read from it how the record stands", [words(g, nokey) for g in (True, False)] == [words(True, jb())] * 2, words(False, nokey))
ok("with the key the record counts at once", not A.private_record(rec(False), jb(), words(False, nokey)[2], NOW)[0])
r = A.private_record(rec(), None, words(True, jb())[2], NOW + 7 * 3600 - 7200); ok("no answer for 5 hours: fine", r[0], r)
r = A.private_record(rec(age=-6 * 3600), None, r[2], NOW + 7 * 3600); ok("a key that is turned away for 7 hours: red", not r[0] and "1 of our 4" in r[1], r)
k = words(True, jb())[2]; r = A.private_record(rec(), jb(0, 2), k, NOW); ok("a timed job that is no longer seen at all: red", not r[0] and "1 of our 4" in r[1], r)
ok("a week later two is the normal number", A.private_record(rec(age=-8 * 86400), {"at": NOW + 8 * 86400, "bad": 0, "of": 2}, r[2], NOW + 8 * 86400)[0])
ok("archive not read: no claim about it", A.private_record(None, jb(), {"since": 0, "seen": 1}, NOW)[0])
run = lambda c="success", age=5, st="completed", ev="schedule", wf=1: {"workflow_id": wf, "event": ev, "status": st, "conclusion": c, "updated_at": iso(NOW - age * 3600)}
J = lambda *runs: A.jobs(lambda: (200, {"workflow_runs": list(runs) + [run(wf=2), run(wf=3)]}), NOW)
ok("all jobs fine", J(run()) == {"at": NOW, "bad": 0, "of": 3}, J(run()))
ok("a red one counts", J(run("failure"), run())["bad"] == 1); ok("green again: fine", J(run(), run("failure"))["bad"] == 0)
ok("one still running is looked past", J(run(None, 0, "in_progress"), run("failure"))["bad"] == 1); ok("a cancelled one too", J(run("cancelled", 1), run("failure"))["bad"] == 1)
ok("and neither makes a good one bad", J(run("cancelled", 1), run())["bad"] == 0 and J(run(None, 0, "in_progress"), run())["bad"] == 0)
ok("no end for 41 hours counts", J(run(age=41))["bad"] == 1 and J(run(age=39))["bad"] == 0); ok("one that never ended counts", J(run(None, 0, "in_progress"))["bad"] == 1)
ok("one started by hand only is no timed job; a good end by hand counts", J(run("failure", ev="workflow_dispatch"))["of"] == 2 and J(run(ev="workflow_dispatch"), run("failure"))["bad"] == 0)
ok("the key refused: nothing is claimed", A.jobs(lambda: (401, None), NOW) is None and A.jobs(lambda: (200, {}), NOW) is None)

# 6. pages in a browser, with a made-up browser
class Page:
    def __init__(s, errs, fills): s.errs, s.fills, s.h = errs, fills, None
    def on(s, n, h): s.h = h
    def goto(s, u, **k): [s.h(e) for e in s.errs]
    def wait_for_function(s, f, timeout=0):
        if not s.fills: raise RuntimeError("timeout")
    def wait_for_timeout(s, ms): pass
class Ctx:
    def __init__(s, p): s.p = p
    def route(s, *a): pass
    def new_page(s): return s.p
    def close(s): pass
class Br:
    def __init__(s, *pages): s.pages = list(pages)
    def new_context(s, **k): return Ctx(s.pages.pop(0))
one = [("quests", "/quests.html", "f")]
ok("a page that fills: fine", A.browser_pages(Br(Page([], True)), "s", one) == [])
ok("one that fails once and then fills: fine", A.browser_pages(Br(Page([], False), Page([], True)), "s", one) == [])
ok("one that never fills is named", A.browser_pages(Br(Page([], False), Page([], False)), "s", one) == ["quests didn't fill"])
b = Br(*[Page([], False) for _ in range(16)]); r = A.browser_pages(b, "s", one * 8); ok("after two bad pages the rest is left, and said", len(b.pages) == 12 and len(r) == 3 and "6 pages not opened" in r[2], r)
e = "TypeError: x is not a function"; ok("a script error is named", A.browser_pages(Br(Page([e], True), Page([e], True)), "s", one) == ["quests script error: " + e])
ok("a market that says its listings didn't load is not filled", "didn.t load" in dict((p[0], p[2]) for p in A.BROWSER)["player market"])
ok("another site's picture and a dropped request are not ours", not A.own_error("failed https://img.example.com/x.png") and not A.own_error("TypeError: Load failed") and A.own_error("x at https://maplefm.gg/a.js"))

# 7. the credits
def made(now=et(2, 12)):
    day = lambda n: (datetime.date(2027, 1, 2) - datetime.timedelta(days=n)).isoformat()
    ids = {"ann": {day(1): 40, day(5): 300.5, day(8): 100}, "bo": {day(3): 60, day(5): 20}}
    rows = [{"person": p, "owner": False, "credits": round(sum(v for d, v in dd.items() if d >= "2026-12-28"), 1), "pays": 1, "days": {d: v for d, v in dd.items() if d >= "2026-12-28"}} for p, dd in ids.items()]
    c = {"generated": datetime.datetime.fromtimestamp(now, A.ET).isoformat(), "weeks": [{"start": "2026-12-28", "rows": rows, "math": {"total_credits": sum(r["credits"] for r in rows), "paying": 2, "weekly_cap": 25}}],
         "balances": [{"person": p, "bar": round(sum(dd.values()), 1), "earned": 5, "paid": 2, "owed": 3} for p, dd in ids.items()]}
    return c, {"cred": ids}, now
c, L, t = made(); first = C.check(c, L, {}, t); ok("credits that add up: fine", first["ok"], first)
ok("no name in the record", not re.search("ann|bo", json.dumps(first)) and set(first) == {"at", "ok", "why", "days"}, first)
def broken(f): c, L, t = made(); f(c, L); return C.check(c, L, {}, t)
for n, f in {"a week's total is off": lambda c, L: c["weeks"][0]["math"].update(total_credits=400), "a row is off": lambda c, L: c["weeks"][0]["rows"][0]["days"].update({"2026-12-30": 9}),
             "pay is off": lambda c, L: c["weeks"][0]["math"].update(paying=3), "more than the weekly most": lambda c, L: (c["weeks"][0]["rows"][0].update(pays=26), c["weeks"][0]["math"].update(paying=27)),
             "an all-time bar is off": lambda c, L: c["balances"][0].update(bar=1), "a balance is off": lambda c, L: c["balances"][1].update(owed=5), "a person is missing": lambda c, L: c["balances"].pop(),
             "below zero": lambda c, L: (c["weeks"][0]["rows"][1].update(credits=-1, days={"2026-12-30": -1}), c["weeks"][0]["math"].update(total_credits=c["weeks"][0]["rows"][0]["credits"] - 1))}.items():
    r = broken(f); ok(n + ": red, one reason", not r["ok"] and len(r["why"]) == 1, r)
def later(drop, hours=1, day="2026-12-28", old=first):
    c, L, t = made(et(2, 12) + hours * 3600); L["cred"]["ann"][day] -= drop
    for b in c["balances"]: b["bar"] = round(sum(L["cred"][b["person"]].values()), 1)
    for r in c["weeks"][0]["rows"]: r["days"] = {d: v for d, v in L["cred"][r["person"]].items() if d >= "2026-12-28"}; r["credits"] = round(sum(r["days"].values()), 1)
    c["weeks"][0]["math"]["total_credits"] = sum(r["credits"] for r in c["weeks"][0]["rows"]); return C.check(c, L, old, t)
r = later(25); ok("25 credits of an old day gone: red, with the day", not r["ok"] and "2026-12-28 25.0" in r["why"][0], r)
ok("still red two days later", not later(25, 48, old=r)["ok"]); ok("after three days it is the new count", later(25, 75, old=r)["ok"] and later(25, 76, old=later(25, 75, old=r))["ok"])
ok("back again: fine", later(0, 2, old=r)["ok"]); ok("a recount of 7 is ordinary", later(7)["ok"]); ok("yesterday may still change", later(39, day="2027-01-01")["ok"])
c, L, t = made(); [x.pop("2026-12-28") for x in L["cred"].values()]; ok("a day gone altogether counts", C.falls(L, first["days"], datetime.date(2027, 1, 2), t + 3600)[0] == {"2026-12-28": 320.5}, C.falls(L, first["days"], datetime.date(2027, 1, 2), t + 3600))
with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()) as said:
    p = lambda n: os.path.join(tmp, n); c, L, t = made(); json.dump(c, open(p("c"), "w")); json.dump(L, open(p("l"), "w")); C.main(p("c"), p("l"), p("o")); good = json.load(open(p("o")))
    open(p("c"), "w").write("{"); C.main(p("c"), p("l"), p("o")); bad = json.load(open(p("o")))
ok("the log gets one fixed line", said.getvalue() == "credit check: done\n" * 2); ok("an unreadable file is red and keeps the days", good["ok"] and not bad["ok"] and bad["days"] == good["days"], bad)

# 8. what the archive step passes on
def arch(files, st=200): return lambda path: (lambda n: (st, None, None) if st != 200 else (200, {"content": base64.b64encode(json.dumps(files[n]).encode()).decode()}, None) if n in files else (404, None, None))(path.split("/")[-1].split(".json")[0])
F = {"discord_report": {"report_day": "2027-01-01"}, "discord_potd": {"day": "2027-01-02", "seen": ["Secret"]}, "discord_wrap": {"wrap_day": "Zorblax"}, "private-check": {"at": NOW, "ok": False, "why": ["Zorblax lost 30"]}}
m = []; posts, priv = W.outcomes(arch(F), m)
ok("days, a time and yes or no, nothing else", posts == {"Market Close post": "2027-01-01", "price of the day": "2027-01-02", "Windia's nightly post": "", "Zenith's nightly post": ""} and priv == {"at": NOW, "ok": False} and not m, (posts, priv, m))
m = []; posts, priv = W.outcomes(arch(F, 0), m); ok("GitHub silent: not read, and said so", set(posts.values()) == {None} and priv is None and m == ["nightly records"])
ok("no private record yet", W.outcomes(arch({}), [])[1] == {"at": 0, "ok": False})

# 9. the watchdog's own part, as shipped
src = open(os.environ.get("WATCHDOG", os.path.join(ROOT, "tools", "watchdog.py")), encoding="utf-8").read()
part = src[src.index("# 4e2."):src.index("# 4f.")]
def watch(tmp, old=None, down=0, **change):
    checks = [{"name": "Price data", "ok": True, "detail": d(1950, 1400)}] + [{"name": "p%d" % i, "ok": False, "detail": ""} for i in range(down)]
    class Fake:
        ALWAYS, BROWSER = A.ALWAYS, A.BROWSER
        def __getattr__(s, n): return change.get(n) or getattr(A, n)
    fake = Fake(); sys.modules["aftercheck"] = fake
    env = {"old": old or {}, "json": json, "os": os, "sys": sys, "re": re, "time": time, "NOW": NOW, "SITE": "s", "PW": False, "PAGES": [("p%d" % i, "", "") for i in range(9)], "TOKEN": "t", "checks": checks, "__file__": os.path.join(ROOT, "tools", "watchdog.py"),
           "gh": g(5), "get": None, "ask": lambda *a, **k: ("2027-01-01",), "check": lambda n, o, x="", ms=None, fix=None: checks.append({"name": n, "ok": bool(o), "detail": x})}
    exec(part.replace('"/tmp/', '"' + tmp + "/"), env); sys.modules["aftercheck"] = A
    return {c["name"]: c for c in checks}, env["after"]
good = {"main_reader": lambda: (lambda f: b"x", 0), "live_reader": lambda s, n: lambda f: b"x"}
with tempfile.TemporaryDirectory() as tmp:
    json.dump({"at": NOW, "posts": P(), "private": rec()}, open(tmp + "/private_archive.json", "w")); json.dump(jb(), open(tmp + "/private_jobs.json", "w"))
    r, kept = watch(tmp, **good); ok("the watchdog runs every part", set(r) == {"Price data", "Newest site version", "Item pages rebuilt", "Item count", "Reports and posts", "Private record"}, r)
    ok("three pages down: the site isn't read again", "Newest site version" not in watch(tmp, down=3, **good)[0] and "Newest site version" in watch(tmp, down=2, **good)[0])
    t = [0]
    def newer(): t[0] += 1; return (lambda f: b"x" if t[0] > 1 else b"old"), 0
    ran = []; A.subprocess, was = type("S", (), {"run": staticmethod(lambda *a, **k: ran.append(a[0]))}), A.subprocess
    try: q = watch(tmp, **dict(good, main_reader=newer))[0]["Newest site version"]; z = watch(tmp, **dict(good, main_reader=lambda: (lambda f: b"old", 0)))[0]["Newest site version"]
    finally: A.subprocess = was
    ok("a release that landed during the run is no old page; a really old one stays red", q["ok"] and not z["ok"] and len(ran) == 2, (q, z, ran))
    ok("and all are fine", all(c["ok"] for c in r.values()), r); ok("what it keeps", set(kept) == {"items", "private"}, kept)
    def stop(*a): raise ValueError("Zorblax")
    try: r, _ = watch(tmp, **dict(good, main_reader=stop))
    except Exception as e: r = {"Newest site version": {"ok": True, "detail": "stopped the watchdog: " + str(e)}}
    ok("one part that stops is red, the others still run, and its words stay out", not r["Newest site version"]["ok"] and "Zorblax" not in json.dumps(r) and len(r) == 6, r)
    ok("a damaged status file doesn't stop it", len(watch(tmp, {"after": []}, **good)[0]) == 6)
# 10. the keys: each reaches one step, and no file with a result is published
wf = open(os.path.join(ROOT, ".github/workflows/watchdog.yml")).read(); steps = re.split(r"\n      - ", wf)
ok("the private repository's key reaches one step only", [s.split("\n")[0] for s in steps if "LOOK_KEY" in s] == ["name: Private jobs"])
pump = open(os.path.join(ROOT, ".github/workflows/pump.yml")).read()
ok("the price job writes the private record in the archive and copies it nowhere", pump.count("private-check") == 1 and "data/credits_ledger.json data/private-check.json || true; fi" in pump)
ok("the watchdog copies the file next to itself", "tools/aftercheck.py > /tmp/aftercheck.py 2>/dev/null" in wf)
print("%d failed" % fails); sys.exit(1 if fails else 0)
