"""Weekly fact check with a source offline (Dec 23 2026): a part that could not be checked is never reported as a pass.

1. tools/factcheck.py with the game data host, the wiki, or both unreachable: "parts" says which part wasn't checked and
   why, and nothing is called checked that wasn't. The wiki not answering (HTTP 522) costs one light request asked
   twice and nothing more; HTTP 403 reads differently; when the wiki asks the job to wait (maxlag) it waits; table
   requests carry maxlag=5 and the wiki is asked at most once a second.
2. The skills step of .github/workflows/factcheck.yml, run for real with maplestory.io unreachable: "not checked", with
   the reason, never "checked".
3. tools/factstatus.py: since when, last checked, carried through a long outage, cleared when the source is back.
4. The watchdog's "Weekly fact check": fails while a part is unchecked, the same words all through an outage (one
   alert, not one a week), passes once checked again, and says nothing about a file it can't read.
5. The later Tuesday run retries only when the first one could not check everything.

Offline, synthetic data, standard library and bash.  Run: python3 tests/factcheck-offline.py
Fault runs: FACTCHECK=, FACTSTATUS=, WATCHDOG= or WORKFLOW= <planted copy> must FAIL."""
import os, sys, json, subprocess, tempfile, time, urllib.request, urllib.parse, shutil, io, contextlib, re
R = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
P = lambda env, *rel: os.environ.get(env) or os.path.join(R, *rel)
os.environ["MCW_VERSION"] = "1"; os.environ.pop("WIKI_BOT_USER", None); os.environ.pop("WIKI_BOT_PASS", None)
bad, n = [], 0
def ok(name, cond, note=""):
    global n
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(note)[:300])); n += 1
    cond or bad.append(name)

# ---------------------------------------------------------------- 1. factcheck.py
tmp = tempfile.mkdtemp()
guide = os.path.join(tmp, "guide.json"); world = os.path.join(tmp, "world.json")
json.dump({"quests": [], "ids": {}}, open(guide, "w")); json.dump({"maps": [], "mobs": []}, open(world, "w"))
time.sleep_real = time.sleep

def run_fc(down, fail_paths=(), quests=None, detail=None, known=None):
    """down: hosts that refuse; the others answer with empty lists (the game quest list holds quest 1). fail_paths: single
    addresses that fail on a host that is up"""
    import importlib.util
    spec = importlib.util.spec_from_file_location("fc_under_test", P("FACTCHECK", "tools", "factcheck.py"))
    fc = importlib.util.module_from_spec(spec)
    sys.path.insert(0, os.path.join(R, "tools")); spec.loader.exec_module(fc)
    class Resp(io.BytesIO):
        status = 200
        def __enter__(self): return self
        def __exit__(self, *a): return False
    def urlopen(req, timeout=None, data=None):
        url = req.full_url if hasattr(req, "full_url") else req
        host = urllib.parse.urlsplit(url).netloc
        if host in down or any(url.endswith(x) for x in fail_paths): raise OSError("unreachable (test)")
        body = {"cargoquery": []} if "cargoquery" in url else ([{"id": 1, "name": "Test"}] if url.endswith("/quest") else [])
        if detail and url.endswith("/quest/1"): body = detail
        return Resp(json.dumps(body).encode())
    fc.urllib.request.urlopen = urlopen; fc.time.sleep = lambda s: None
    out = os.path.join(tmp, "fc-%s.json" % "-".join(sorted(down)) )
    gp = guide
    if quests is not None:
        gp = os.path.join(tmp, "guide-q.json"); json.dump({"quests": quests, "ids": {}}, open(gp, "w"))
    sys.argv = ["factcheck.py", gp, world, out] + (["--known", known] if known else [])
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf): code = fc.main()
    finally:
        fc.time.sleep = time.sleep_real; import urllib.request as U; U.urlopen = U.urlopen
    return code, json.load(open(out)), buf.getvalue()

import urllib.request as _U
_real_urlopen = _U.urlopen
IO_HOST, WIKI_HOST = "maplestory.io", "mapleclassic.wiki"
code, j, log = run_fc({IO_HOST, WIKI_HOST})
_U.urlopen = _real_urlopen
pt = j.get("parts") or {}
ok("1a. both sources down: the run still ends without a difference (exit 0)", code == 0, code)
ok("1b. ... the game files part is not checked", pt.get("game", {}).get("checked") is False, pt)
ok("1c. ... nor the wiki part", pt.get("wiki", {}).get("checked") is False, pt)
ok("1d. ... and each says why", "could not be reached" in pt.get("game", {}).get("why", "") and "could not be reached" in pt.get("wiki", {}).get("why", ""), pt)
ok("1e. ... and the log says so plainly", "NOT CHECKED" in log, log[-300:])
code, j, log = run_fc({WIKI_HOST}); _U.urlopen = _real_urlopen; pt = j.get("parts") or {}
ok("1f. wiki down, game files up: the game part is checked, the wiki part is not", pt.get("game", {}).get("checked") is True and pt.get("wiki", {}).get("checked") is False, pt)
code, j, log = run_fc({IO_HOST}); _U.urlopen = _real_urlopen; pt = j.get("parts") or {}
ok("1g. game files down, wiki up: the reverse", pt.get("game", {}).get("checked") is False and pt.get("wiki", {}).get("checked") is True, pt)
code, j, log = run_fc(set(), fail_paths=("/quest/1",)); _U.urlopen = _real_urlopen; pt = j.get("parts") or {}
ok("1i. game files up but one quest's file fails: the game part is not called checked", pt.get("game", {}).get("checked") is False and "1 request failed" in pt.get("game", {}).get("why", ""), pt)
code, j, log = run_fc(set()); _U.urlopen = _real_urlopen; pt = j.get("parts") or {}
ok("1h. both up: both checked", pt.get("game", {}).get("checked") is True and pt.get("wiki", {}).get("checked") is True, pt)

# a partial run still fails on what it did check
Q1 = {"id": 1, "n": "Test", "lv": 10, "g": "", "need": [], "kill": [], "exp": 100, "meso": 0, "fame": 0, "pre": [], "get": [], "rep": 0}
D1 = {"id": 1, "name": "Test", "requirementToStart": {"levelMinimum": 10}, "requirementToComplete": {}, "rewardOnComplete": {"exp": 0}}
code, j, log = run_fc({WIKI_HOST}, quests=[Q1], detail=D1); _U.urlopen = _real_urlopen
ok("1j. wiki down, a quest's EXP differs from the game files: the run fails (a partial run is not let off)", code == 1 and any(x["field"] == "exp" for x in j["diff"]), (code, j.get("diff")))
kn = os.path.join(tmp, "known.json"); json.dump({"disagree": [{"kind": "quest", "id": "1", "field": "exp", "ours": 100, "source": 0}], "ignore_new": [{"kind": "quest", "id": "1"}]}, open(kn, "w"))
code, j, log = run_fc({WIKI_HOST}, quests=[Q1], detail=D1, known=kn); _U.urlopen = _real_urlopen
ok("1k. ... unless it is on the known list with the same two values: then it is listed as unconfirmed and the run passes", code == 0 and any(x["field"] == "exp" for x in j["unconfirmed"]) and not any(x["field"] == "exp" for x in j["diff"]), (code, j.get("diff"), j.get("unconfirmed")))
# a game patch (or an edit on our side) changes a listed fact: it is a difference again
Q2 = dict(Q1, exp=7777); D2 = dict(D1, rewardOnComplete={"exp": 5000})
code, j, log = run_fc({WIKI_HOST}, quests=[Q2], detail=D2, known=kn); _U.urlopen = _real_urlopen
ok("1k2. a listed fact whose values changed (game 0 -> 5000, ours 100 -> 7777) fails the run and says why", code == 1 and any(x["field"] == "exp" and "a value changed" in x.get("note", "") for x in j["diff"]), (code, j.get("diff")))
code, j, log = run_fc({WIKI_HOST}, quests=[dict(Q1, exp=7777)], detail=D1, known=kn); _U.urlopen = _real_urlopen
ok("1k3. ... also when only our value changed", code == 1 and any(x["field"] == "exp" for x in j["diff"]), (code, j.get("diff")))
code, j, log = run_fc({WIKI_HOST}, quests=[Q1], detail=dict(D1, rewardOnComplete={"exp": 5000}), known=kn); _U.urlopen = _real_urlopen
ok("1k4. ... and when only the game's value changed", code == 1 and any(x["field"] == "exp" for x in j["diff"]), (code, j.get("diff")))
kn0 = os.path.join(tmp, "known0.json"); json.dump({"disagree": [{"kind": "quest", "id": "1", "field": "exp"}]}, open(kn0, "w"))
code, j, log = run_fc({WIKI_HOST}, quests=[Q1], detail=D1, known=kn0); _U.urlopen = _real_urlopen
ok("1k5. an entry without the values it was checked at is not let off, and the note says to pin them", code == 1 and any(x["field"] == "exp" and "without the values" in x.get("note", "") for x in j["diff"]), (code, j.get("diff")))
code, j, log = run_fc({WIKI_HOST}, quests=[], detail=D1); _U.urlopen = _real_urlopen
ok("1l. a quest the game files have and we don't is news in a partial run too", code == 1 and [x["id"] for x in j["new"]] == [1], (code, j.get("new")))
code, j, log = run_fc({WIKI_HOST}, quests=[], detail=D1, known=kn); _U.urlopen = _real_urlopen
ok("1m. ... unless it is listed as not released content", code == 0 and not j["new"], (code, j.get("new")))
kj = json.load(open(os.path.join(R, "tools", "factcheck_known.json")))
kd = {(d["kind"], str(d["id"]), d["field"]) for d in kj["disagree"]}; ki = {(d["kind"], str(d["id"])) for d in kj["ignore_new"]}
UNPINNED = {("map", "10006121", "exits"), ("map", "10006160", "spawns"), ("quest", "1002", "need"), ("quest", "1002", "exp"), ("quest", "1002", "get")}
ok("1o. every entry on the known list pins ours and source, except the five wiki-only ones no run has read since the wiki went offline",
   {(d["kind"], str(d["id"]), d["field"]) for d in kj["disagree"] if not ("ours" in d and "source" in d)} <= UNPINNED and all(("ours" in d) == ("source" in d) for d in kj["disagree"]), [d for d in kj["disagree"] if "ours" not in d])
ok("1n. the known list holds the three map counts held as conflicting, and the three internal quests kept out",
   {("map", "10003093", "spawns"), ("map", "10003094", "spawns"), ("map", "10005090", "spawns")} <= kd and {("quest", "7707"), ("quest", "500024"), ("quest", "500029")} <= ki, (kd, ki))

# ---------------------------------------------------------------- 1w. the wiki not answering, or asking us to wait
import urllib.error, email.message
def run_wiki(mode):
    """mode "522" / "403": every wiki request fails with that code; "maxlag": the first table request is asked to wait.
    The clock moves only when the run sleeps (or 0.01 s a request), so the spacing of the wiki's requests can be read."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("fc_wiki", P("FACTCHECK", "tools", "factcheck.py"))
    fc = importlib.util.module_from_spec(spec); spec.loader.exec_module(fc)
    clock = [time.time()]; reqs = []; sleeps = []; told = [False]
    class Resp(io.BytesIO):
        def __enter__(self): return self
        def __exit__(self, *a): return False
    def urlopen(req, timeout=None, data=None):
        url = req.full_url if hasattr(req, "full_url") else req
        host = urllib.parse.urlsplit(url).netloc; clock[0] += 0.01; reqs.append((host, url, clock[0]))
        if host == WIKI_HOST and mode in ("522", "403"):
            raise urllib.error.HTTPError(url, int(mode), "test", email.message.Message(), None)
        if host == WIKI_HOST and mode == "maxlag" and "cargoquery" in url and not told[0]:
            told[0] = True; return Resp(json.dumps({"error": {"code": "maxlag", "info": "Waiting for a database server (test)"}}).encode())
        body = {"cargoquery": []} if "cargoquery" in url else ({"query": {"general": {"sitename": "Test"}}} if "siteinfo" in url else ([{"id": 1, "name": "Test"}] if url.endswith("/quest") else []))
        return Resp(json.dumps(body).encode())
    def sleep(x): sleeps.append(x); clock[0] += x
    real_time, real_sleep = time.time, time.sleep
    import wikiapi; real_login = wikiapi.login; logins = []
    wikiapi.login = lambda ua: logins.append(ua) or False      # the sign-in, seen without the network
    fc.urllib.request.urlopen = urlopen; time.sleep = sleep; time.time = lambda: clock[0]
    wj = os.path.join(tmp, "world-built.json"); json.dump({"maps": [], "mobs": [], "wiki_built": "2026-11-29"}, open(wj, "w"))
    out = os.path.join(tmp, "fc-wiki-%s.json" % mode); sys.argv = ["factcheck.py", guide, wj, out]
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf): code = fc.main()
    finally:
        time.time, time.sleep = real_time, real_sleep; _U.urlopen = _real_urlopen; wikiapi.login = real_login
    run_wiki.logins = logins
    return code, json.load(open(out)), buf.getvalue(), reqs, sleeps
code, j, log, reqs, sleeps = run_wiki("522"); w = (j.get("parts") or {}).get("wiki") or {}
wr = [u for h, u, t in reqs if h == WIKI_HOST]
ok("1w. the wiki's server not answering (HTTP 522): the run asks it twice, one light request, and nothing more", len(wr) == 2 and all("siteinfo" in u for u in wr), wr)
ok("1x. ... the wiki part is not checked, and says why in plain words, with when Club FM last read it",
   w.get("checked") is False and "HTTP 522" in w.get("why", "") and "Cloudflare" in w.get("why", "") and "last read the wiki on 2026-11-29" in w.get("why", ""), w)
ok("1w2. ... and it doesn't try to sign in", run_wiki.logins == [], run_wiki.logins)
ok("1y. ... the game files are still checked", ((j.get("parts") or {}).get("game") or {}).get("checked") is True, j.get("parts"))
code, j, log, reqs, sleeps = run_wiki("403"); w = (j.get("parts") or {}).get("wiki") or {}
ok("1z. the wiki turning the job away (HTTP 403) reads differently from it being down", "turned this job's requests away (HTTP 403)" in w.get("why", "") and w.get("checked") is False, w)
code, j, log, reqs, sleeps = run_wiki("maxlag"); w = (j.get("parts") or {}).get("wiki") or {}
cq = [(u, t) for h, u, t in reqs if h == WIKI_HOST and "cargoquery" in u]
ok("1za. the wiki asking the job to wait (maxlag): it waits at least 5 seconds, asks again, and the wiki part is checked", w.get("checked") is True and any(x >= 5 for x in sleeps), (w, sleeps[:10]))
ok("1za2. when the wiki answers the first request, the run signs in once", len(run_wiki.logins) == 1, run_wiki.logins)
ok("1zb. every table request carries maxlag=5", cq and all("maxlag=5" in u for u, t in cq), [u for u, t in cq][:2])
wt = [t for h, u, t in reqs if h == WIKI_HOST]
gaps = [b - a for a, b in zip(wt, wt[1:])]
ok("1zc. the wiki is asked at most once a second", gaps and min(gaps) >= 0.99, sorted(gaps)[:3])

# ---------------------------------------------------------------- 2. the workflow's skills step, for real, offline
wf = open(P("WORKFLOW", ".github", "workflows", "factcheck.yml"), encoding="utf-8").read()
m = re.search(r"\n( *)skills=checked; skwhy=\"\"\n(.*?)\n\1set -e\n", wf, re.S)
ok("2a. the workflow has a skills step that starts as checked and can be set otherwise", bool(m))
if m:
    frag = "skills=checked; skwhy=\"\"\n" + "\n".join(l[len(m.group(1)):] for l in m.group(2).split("\n"))
    d = tempfile.mkdtemp(); shutil.copytree(os.path.join(R, "tools"), os.path.join(d, "tools")); os.makedirs(os.path.join(d, "assets"))
    shutil.copy(os.path.join(R, "assets", "classic-skills.json"), os.path.join(d, "assets", "classic-skills.json"))
    itemdb = os.path.join(d, "itemdb.json"); json.dump({"items": []}, open(itemdb, "w"))
    frag = frag.replace("/tmp/live/data/itemdb.json", itemdb).replace("/tmp/skills-now.json", os.path.join(d, "skills-now.json")).replace("/tmp/skilldata.log", os.path.join(d, "skilldata.log"))
    env = dict(os.environ, HTTPS_PROXY="http://127.0.0.1:9", HTTP_PROXY="http://127.0.0.1:9", https_proxy="http://127.0.0.1:9", http_proxy="http://127.0.0.1:9", MCW_VERSION="1")
    p = subprocess.run(["bash", "-c", "set +e; tcode=0\n" + frag + '\necho "RESULT=$skills|$skwhy|$tcode"'], cwd=d, env=env, capture_output=True, text=True, timeout=300)
    res = (re.findall(r"RESULT=(.*)", p.stdout) or ["||"])[-1].split("|")
    ok("2b. maplestory.io unreachable: the skills are 'unchecked', not 'checked'", res[0] == "unchecked", p.stdout[-400:] + p.stderr[-200:])
    ok("2c. ... the reason names the source", res[1] == "maplestory.io could not be reached", res)
    ok("2d. ... and it is not reported as a difference either", res[2] == "0", res)
ok("2e. the job passes the skills result to factstatus", 'tools/factstatus.py /tmp/factcheck.json /tmp/factcheck.prev.json --skills "$skills"' in wf)
ok("2f. the previous published copy is kept before it is replaced", wf.find("cp /tmp/live/data/factcheck.json /tmp/factcheck.prev.json") != -1 and wf.find("cp /tmp/live/data/factcheck.json /tmp/factcheck.prev.json") < wf.find("cp /tmp/factcheck.json /tmp/live/data/factcheck.json"))

# ---------------------------------------------------------------- 3. factstatus.py
FS = P("FACTSTATUS", "tools", "factstatus.py")
DAY = 86400; T0 = 1797800000
def fs(parts, prev, skills, at, why=None):
    newp, prevp = os.path.join(tmp, "new.json"), os.path.join(tmp, "prev.json")
    json.dump({"at": at, "parts": parts}, open(newp, "w"))
    json.dump(prev, open(prevp, "w")) if prev is not None else (os.path.exists(prevp) and os.remove(prevp))
    summ = os.path.join(tmp, "summary.md"); open(summ, "w").close()
    p = subprocess.run([sys.executable, FS, newp, prevp, "--skills", skills] + (["--why", why] if why else []), capture_output=True, text=True, env=dict(os.environ, GITHUB_STEP_SUMMARY=summ))
    return p.returncode, json.load(open(newp)), p.stdout, open(summ).read()
G_OK = {"game": {"name": "Game", "checked": True, "why": ""}, "wiki": {"name": "Wiki", "checked": True, "why": ""}}
G_DOWN = {"game": {"name": "Game", "checked": False, "why": "maplestory.io could not be reached (2 requests failed)"}, "wiki": {"name": "Wiki", "checked": True, "why": ""}}
c, w1, out1, s1 = fs(json.loads(json.dumps(G_OK)), {}, "checked", T0)
ok("3a. everything checked: verified, each part last checked now", w1.get("verified") is True and all(p["last"] == T0 and p["since"] is None for p in w1["parts"].values()), w1)
c, w2, out2, s2 = fs(json.loads(json.dumps(G_DOWN)), w1, "unchecked", T0 + 7 * DAY, "maplestory.io could not be reached")
ok("3b. source down a week later: not verified", w2.get("verified") is False, w2)
ok("3c. ... the skills are a part of their own, not checked, with the reason", w2["parts"].get("skills", {}).get("checked") is False and "could not be reached" in w2["parts"]["skills"]["why"], w2["parts"].get("skills"))
ok("3d. ... since this run, last checked the week before", w2["parts"]["game"]["since"] == T0 + 7 * DAY and w2["parts"]["game"]["last"] == T0 and w2["parts"]["skills"]["last"] == T0, w2["parts"])
ok("3e. ... said plainly in the log and the job summary", "NOT CHECKED" in out2 and "NOT everything was checked" in s2 and "::warning" in out2, out2 + s2)
ok("3f. ... and it never fails the job by itself (exit 0)", c == 0, c)
c, w3, out3, s3 = fs(json.loads(json.dumps(G_DOWN)), w2, "unchecked", T0 + 14 * DAY)
ok("3g. still down the next week: 'since' stays at the outage's start", w3["parts"]["game"]["since"] == T0 + 7 * DAY and w3["parts"]["skills"]["since"] == T0 + 7 * DAY and w3["parts"]["game"]["last"] == T0, w3["parts"])
c, w4, out4, s4 = fs(json.loads(json.dumps(G_OK)), w3, "checked", T0 + 21 * DAY)
ok("3h. back: verified again, 'since' cleared, last checked now", w4["verified"] is True and all(p["since"] is None and p["last"] == T0 + 21 * DAY for p in w4["parts"].values()), w4["parts"])
c, w5, *_ = fs(json.loads(json.dumps(G_OK)), {"at": T0, "partial": False}, "differs", T0 + DAY)
ok("3i. skills that differ were checked (a difference, not an outage)", w5["parts"]["skills"]["checked"] is True and w5["verified"] is True, w5["parts"]["skills"])
c, w6, *_ = fs(json.loads(json.dumps(G_DOWN)), None, "checked", T0)
ok("3j. no earlier copy: the outage counts from this run, last checked unknown", w6["parts"]["game"]["since"] == T0 and w6["parts"]["game"]["last"] is None, w6["parts"]["game"])

# ---------------------------------------------------------------- 4. the watchdog
src = open(P("WATCHDOG", "tools", "watchdog.py"), encoding="utf-8").read()
ns = {}
exec(compile(src[:src.index("checks, repairs = [], []")], "watchdog-head", "exec"), ns)
f = ns.get("factcheck_parts")
ok("4a. the watchdog reads the fact check's parts", callable(f) and 'check("Weekly fact check", *_fp)' in src)
if callable(f):
    serve = lambda doc, st=200: (lambda url, timeout=25: (st, json.dumps(doc) if doc is not None else "", 5))
    class Later:   # the watchdog a week on: the same outage must read the same
        def __getattr__(self, k): return getattr(time, k)
        def time(self): return time.time() + 7 * DAY
    r2 = f(serve(w2)); ns["time"] = Later(); r3 = f(serve(w3)); ns["time"] = time; r4 = f(serve(w4))
    ok("4b. a part not checked fails the check", r2 and r2[0] is False, r2)
    ok("4c. ... naming each part and since when", r2 and "game since" in r2[1] and "skill and weapon numbers against the game files since" in r2[1] and "could not be reached" in r2[1], r2)
    ok("4d. ... in the same words the next week (no new alert during the outage)", r2 and r3 and r2[:2] == r3[:2], (r2, r3))
    ok("4e. checked again: the check passes", r4 and r4[0] is True, r4)
    ok("4f. a file from before parts were recorded: no verdict", f(serve({"at": 1, "partial": True})) is None)
    ok("4g. the file can't be read: no verdict, never a pass", f(serve(None, 0)) is None and f(serve(None, 404)) is None)

# ---------------------------------------------------------------- 5. the same-day retry
ok("5a. a second Tuesday run is scheduled", '- cron: "17 20 * * 2"' in wf)
mm = re.search(r'if \[ "\$\{\{ github.event.schedule \}\}" = "17 20 \* \* 2" \] && (python3 -c "[^\n]*?"); then', wf)
ok("5b. it skips only when today's first run checked everything", bool(mm))
if mm:
    cmd = mm.group(1).replace("/tmp/factcheck.prev.json", os.path.join(tmp, "p5.json"))
    def skip(doc):
        json.dump(doc, open(os.path.join(tmp, "p5.json"), "w")); return subprocess.run(["bash", "-c", cmd]).returncode == 0
    now = int(time.time())
    ok("5c. ... skips after a fully checked run this morning", skip({"at": now - 7 * 3600, "verified": True}))
    ok("5d. ... retries after a run that couldn't check everything", not skip({"at": now - 7 * 3600, "verified": False}))
    ok("5e. ... retries when the last full check is a week old", not skip({"at": now - 7 * DAY, "verified": True}))
    ok("5f. ... retries when the copy is from before parts were recorded", not skip({"at": now - 3600, "partial": False}))

print("FAILED: %d" % len(bad) if bad else "all %d ok" % n)
sys.exit(1 if bad else 0)
