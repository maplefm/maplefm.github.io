"""Quests from the game files, release checks (owner's conditions for the holiday quests, Dec 2026). Synthetic.

1. The seven quests whose files list nothing to bring or hunt: no page or list may say "talk only", "nothing to bring"
   or "nothing to hunt" for a quest read from the game files. Every place in the site's code that writes those words
   must be guarded by the quest's source, so a new one can't slip in unguarded.
2. A source outage: with the game data host unreachable the job adds nothing, leaves the guide as it was and succeeds;
   with one quest's file missing, that quest is left out and the rest come in.
3. The wiki's return: a quest the full build has (same id, or same name) is never added again, so there is one page
   per quest; its id and name are the game's, so links (by id) and Quest Log records (by name) carry over.
4. An event's end: a quest from the game files whose window has closed reads as ended on the kept guide.
5. The Quest Route keeps quests from the game files off until the wiki confirms them.
6. A quest whose name changes (the wiki spelling it differently from the game files) keeps its earlier names
   (tools/questnames.py), its Quest Log marks (carried to the new name, here and to the account) and its old page address
   (a forwarding page), and never takes another quest's mark or page.
Run: python3 tests/quest-game-release.py   (exit 1 on any failure)"""
import datetime, glob, json, os, re, subprocess, sys, tempfile
os.environ.setdefault("MCW_VERSION", "3.1")
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "tools")); import questgame as QG, questseen as QS
bad, n_ok = [], 0
def ok(name, cond, note=""):
    global n_ok
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(note))); n_ok += bool(cond)
    cond or bad.append(name)

# 1. the words
WORDS = re.compile(r"talk only|nothing to bring|nothing to hunt|no (?:game )?items? needed|nothing (?:is )?(?:required|needed)|no requirements?", re.I)
# a guard is a test of the quest's source against "game" (q.src !== "game", q.get("src") == "game"), not the word alone
GUARD = re.compile(r"""src["']?\)?\s*(?:!==?|==|!=)\s*["']game["']""")
hits = []
for f in glob.glob(os.path.join(R, "*.html")) + glob.glob(os.path.join(R, "assets", "*.js")) + glob.glob(os.path.join(R, "tools", "*.py")):
    if f.endswith(".min.js"): continue
    for k, line in enumerate(open(f, encoding="utf-8", errors="replace"), 1):
        if WORDS.search(line) and not line.lstrip().startswith(("#", "//")):
            hits.append((os.path.relpath(f, R), k, bool(GUARD.search(line))))
ok("1a. the words are written somewhere (the scan sees them)", len(hits) >= 3, hits)
ok("1b. every place that writes them checks the quest's source", all(g for *_, g in hits), [h for h in hits if not h[2]])
qh = open(os.path.join(R, "quests.html"), encoding="utf-8").read()
ok("1c. Quest Log list: 'talk only' only for quests not from the game files",
   'q.src !== "game" && !q.need.length && !q.kill.length) sp.appendChild(el("span", "t", "talk only"))' in qh)
ok("1d. Quest Log card: 'nothing to bring and nothing to hunt' likewise",
   'else if (q.src !== "game" && !q.need.length && !q.kill.length) b.appendChild(el("p", "talk"' in qh)
wp = open(os.path.join(R, "tools", "worldpages.py"), encoding="utf-8").read()
ok("1e. quests-by-level pages show a dash, not 'talk only', for them",
   '"–" if q.get("src") == "game" and not q.get("need") and not q.get("kill") else "talk only"' in wp)

# shared synthetic game data
now = datetime.datetime(2026, 12, 23, 0, 0)
NPCS = {9000: "Test Giver"}
def Q(i, name, **kw):
    d = {"id": i, "name": name, "requirementToStart": {"levelMinimum": 20, "npcId": 9000}, "requirementToComplete": {},
         "rewardOnComplete": {"exp": 100}, "rewardOnStart": {}}
    d.update(kw); return d
def fresh(): return {"quests": [{"id": 1, "n": "Wiki Quest", "lv": 5, "g": "Test Giver", "town": "Testtown", "need": [], "get": []},
                                {"id": 40, "n": "Same Quest From The Wiki", "lv": 30, "g": "Test Giver", "need": [], "get": []}], "items": {}, "ids": {}}
detail = {1: Q(1, "Wiki Quest"), 30: Q(30, "Talk To Giver"), 31: Q(31, "Second Talk"), 41: Q(41, "Same Quest From The Wiki"),
          50: Q(50, "[Event] Over Soon", requirementToStart={"levelMinimum": 10, "npcId": 9000, "startTime": "2026-12-18T00:00:00", "endTime": "2026-12-24T00:00:00"})}
glist = [{"id": i, "name": d["name"]} for i, d in detail.items()]
args = lambda det: (det, lambda i: "", lambda i: "", lambda i: NPCS.get(i, ""))

# 2. outage
g = fresh(); missing = lambda i: None if i == 31 else detail.get(i)
added, left = QG.apply(g, glist, *args(missing), now=now)
ok("2a. one quest's file missing: that quest is left out", 31 not in [i for i, _ in added], added)
ok("2b. ... and the others still come in", sorted(i for i, _ in added) == [30, 50], added)
with tempfile.TemporaryDirectory() as d:
    gp = os.path.join(d, "guide.json"); json.dump(fresh(), open(gp, "w")); before = open(gp, "rb").read()
    db = os.path.join(d, "db.json"); json.dump({"items": []}, open(db, "w"))
    env = dict(os.environ, HTTPS_PROXY="http://127.0.0.1:9", HTTP_PROXY="http://127.0.0.1:9", https_proxy="http://127.0.0.1:9", http_proxy="http://127.0.0.1:9")
    p = subprocess.run([sys.executable, os.path.join(R, "tools", "questgame.py"), gp, db], env=env, capture_output=True, text=True, timeout=120)
    ok("2c. host unreachable: the job still succeeds", p.returncode == 0, p.stderr[-300:])
    ok("2d. ... says it added nothing", "nothing added" in p.stdout, p.stdout[-300:])
    ok("2e. ... and the guide is byte for byte as it was", open(gp, "rb").read() == before)

# 3. the wiki's return
g = fresh(); added, left = QG.apply(g, glist, *args(lambda i: detail.get(i)), now=now)
ok("3a. a quest the full build has (same id) is not added again", 1 not in [i for i, _ in added], added)
ok("3b. nor one with the same name under another id", 41 not in [i for i, _ in added], added)
ids = [q["id"] for q in g["quests"]]; names = [q["n"] for q in g["quests"]]
ok("3c. one record per quest: no id or name twice", len(ids) == len(set(ids)) and len(names) == len(set(names)), names)
t = next(q for q in g["quests"] if q["id"] == 30)
ok("3d. the added quest keeps the game's id and name (its link and Quest Log key)", (t["id"], t["n"], t["src"]) == (30, "Talk To Giver", "game"), t)
ok("3e. it states no requirement it doesn't have: nothing to bring or hunt is left empty, not filled in",
   t["need"] == [] and t["kill"] == [] and not t.get("steps"), t)
# the full build then replaces the guide: the same id and name come back from the wiki, so a Quest Log record holds
wiki = fresh(); wiki["quests"].append({"id": 30, "n": "Talk To Giver", "lv": 20, "g": "Test Giver", "need": [], "get": []})
added, _ = QG.apply(wiki, glist, *args(lambda i: detail.get(i)), now=now)
ok("3f. after the wiki's return the job adds nothing that the full build has", 30 not in [i for i, _ in added], added)

twins = [{"id": 60, "name": "Twin Quest"}, {"id": 61, "name": "Twin Quest"}]
tw = {60: Q(60, "Twin Quest"), 61: Q(61, "Twin Quest")}
g = fresh(); added, _ = QG.apply(g, twins, *args(lambda i: tw.get(i)), now=now)
ok("3g. two game quests with one name (a daily and a one-time twin) are both added", sorted(i for i, _ in added) == [60, 61], added)
g = fresh(); g["quests"].append({"id": 60, "n": "Twin Quest", "lv": 20, "g": "Test Giver", "need": [], "get": [], "src": "game"})
added, _ = QG.apply(g, twins, *args(lambda i: tw.get(i)), now=now)
ok("3g2. ... also when one of them is already in from the game files", [i for i, _ in added] == [61], added)
g = fresh(); g["quests"].append({"id": 70, "n": "Twin Quest", "lv": 20, "g": "Test Giver", "need": [], "get": []})
added, _ = QG.apply(g, twins, *args(lambda i: tw.get(i)), now=now)
ok("3h. ... but neither when the full build has that name under another id", added == [], added)

# 4. an event's end
g = fresh(); QG.apply(g, glist, *args(lambda i: detail.get(i)), now=now)
e = next(q for q in g["quests"] if q["id"] == 50)
ok("4a. the event quest carries its last day", e.get("to") == "2026-12-23T23:59", e.get("to"))
QS.apply_ended(g, now=datetime.datetime(2026, 12, 23, 12, 0))
ok("4b. still running on its last day", not e.get("ended"), e)
QS.apply_ended(g, now=datetime.datetime(2026, 12, 25, 0, 0))
ok("4c. read as ended once its window has closed", e.get("ended"), e)

# 5. the route
qr = open(os.path.join(R, "tools", "questroute.py"), encoding="utf-8").read()
ok("5. the Quest Route keeps quests from the game files off", 'elif q.get("src") == "game": why = "new quest, not confirmed yet"' in qr)

# 6. a quest that changes name
import questnames as QN, shutil
wf = open(os.path.join(R, ".github", "workflows", "itemguide.yml"), encoding="utf-8").read()
st = wf.find("python3 tools/questnames.py /tmp/itemguide.json"); dc = wf.find("datacheck")
ok("6. the item guide job keeps earlier names on every run, before its data check", st != -1 and dc != -1 and st < dc and "tools/questnames.py" in wf[:wf.find("jobs:")], (st, dc))
prev = {"quests": [{"id": 30, "n": "Talk To Giver"}, {"id": 31, "n": "Other Quest"}, {"id": 32, "n": "Kept Name"}]}
new = {"quests": [{"id": 30, "n": "Talk to the Giver"}, {"id": 31, "n": "Talk To Giver Two"}, {"id": 32, "n": "Kept Name"}]}
QN.apply(new, prev)
ok("6a. the earlier name is kept with the quest", new["quests"][0].get("was") == ["Talk To Giver"], new["quests"][0])
ok("6b. a quest whose name didn't change gets nothing", "was" not in new["quests"][2], new["quests"][2])
newer = {"quests": [{"id": 30, "n": "Talk to the Giver!"}, {"id": 31, "n": "Talk to the Giver"}]}
QN.apply(newer, new)
q2 = {"quests": [{"id": 32, "n": "Kept Name 2"}]}; QN.apply(q2, new)
q3 = {"quests": [{"id": 32, "n": "Kept Name 3"}]}; QN.apply(q3, q2)
ok("6c. a second rename keeps both earlier names", q3["quests"][0].get("was") == ["Kept Name", "Kept Name 2"], q3["quests"][0])
ok("6d. never a name another quest has now", "Talk to the Giver" not in (newer["quests"][0].get("was") or []), newer["quests"][0])
with tempfile.TemporaryDirectory() as out:
    import worldpages as W
    os.makedirs(os.path.join(out, "item"))
    qq = lambda i, n, **k: dict({"id": i, "n": n, "lv": 20, "g": "Test Giver", "a": "Victoria Island", "need": [], "kill": [], "get": [], "exp": 100, "pre": [], "jobs": [], "rep": 0}, **k)
    W.build({"maps": {}, "mobs": {}}, {"quests": [qq(30, "Talk to the Giver", was=["Talk To Giver", "Other Quest"]), qq(31, "Other Quest"),
             qq(60, "Twin Quest", was=["Twin Old"]), qq(61, "Twin Quest")], "items": {}, "ids": {}}, {}, {}, out)
    pg = lambda s: open(os.path.join(out, "quest", s, "index.html"), encoding="utf-8").read() if os.path.exists(os.path.join(out, "quest", s, "index.html")) else ""
    ok("6e. the old address forwards to the quest's page", 'url=/quest/talk-to-the-giver/' in pg("talk-to-giver"), pg("talk-to-giver")[:200])
    ok("6f. the forwarding page is kept out of search", 'content="noindex"' in pg("talk-to-giver"))
    ok("6g. another quest's page is never replaced by a forwarding page", "http-equiv" not in pg("other-quest") and pg("other-quest"))
    ok("6h. the quest's own page is a page", "http-equiv" not in pg("talk-to-the-giver") and pg("talk-to-the-giver"))
    ok("6h2. the address with the id forwards too", 'url=/quest/talk-to-the-giver/' in pg("talk-to-giver-30"), pg("talk-to-giver-30")[:200])
    ok("6h3. two quests with one name keep two pages", "http-equiv" not in pg("twin-quest-60") and pg("twin-quest-60") and pg("twin-quest-61"))
    ok("6h4. ... and a rename forwards to the right one", 'url=/quest/twin-quest-60/' in pg("twin-old") and 'url=/quest/twin-quest-60/' in pg("twin-old-60"), pg("twin-old")[:200])
src = open(os.path.join(R, "quests.html"), encoding="utf-8").read()
m = re.search(r"  function carry\(l\) \{.*?\n  \}\n", src, re.S)
names = re.search(r"  function carryNames\(\) \{[^\n]*\}\n", src)
ok("6i. the Quest Log carries marks across a rename", bool(m) and bool(names) and "    carryNames();" in src)
a = re.search(r"  function addCustoms\(\) \{.*?\n  \}\n", src, re.S)
if m and names and a and shutil.which("node"):
    def run(log, steps, signed=True):
        js = m.group(0) + names.group(0) + a.group(0) + """
var Q = [{n: "Talk to the Giver", was: ["Talk To Giver", "Other Quest"]}, {n: "Other Quest"}, {n: "Second", was: ["Second Old"]}, {n: "Third", was: ["Third Old"]}, {n: "Fourth", was: ["Other Quest"]}], BYID = {};
var LOG = """ + json.dumps(log) + """, sent = [], kept = 0, EARLY = {}, SIGNED = """ + json.dumps(signed) + """;
function saveLocal() { kept++; }
function push(up) { sent.push(JSON.parse(JSON.stringify(up))); }
""" + steps + """
console.log(JSON.stringify({log: LOG, sent: sent, kept: kept, quests: Q.map(function (q) { return q.n; })}));"""
        p = subprocess.run(["node", "-e", js], capture_output=True, text=True)
        return json.loads(p.stdout or "{}")
    start = {"done": {"Talk To Giver": 111, "Third": 5, "Third Old": 6}, "doing": {"Second Old": 222, "Other Quest": 333}}
    r = run(start, "carryNames();")
    lg, sent = r.get("log", {}), (r.get("sent") or [{}])
    one = sent[0] if sent else {}
    ok("6j. a done mark under the old name moves to the new name", lg.get("done", {}).get("Talk to the Giver") == 111, r)
    ok("6k. ... in one save to the account: the new name set, the old one cleared", len(sent) == 1 and one.get("Talk to the Giver") == "done" and "Talk To Giver" in one and one["Talk To Giver"] is None, sent)
    ok("6l. an in-progress mark moves too", lg.get("doing", {}).get("Second") == 222 and "Second Old" not in lg.get("doing", {}) and one.get("Second") == "doing", r)
    ok("6m. the old name is cleared here", "Talk To Giver" not in lg.get("done", {}) and "Second Old" not in lg.get("doing", {}), lg)
    ok("6n. another quest's mark is never taken", "Talk to the Giver" not in lg.get("doing", {}) and "Fourth" not in lg.get("doing", {}) and lg.get("doing", {}).get("Other Quest") == 333 and "Other Quest" not in one, r)
    ok("6o. a mark already under the new name is left alone, and the old one cleared", lg.get("done", {}).get("Third") == 5 and "Third" not in one and "Third Old" not in lg.get("done", {}) and one.get("Third Old", 0) is None, r)
    r2 = run(start, "carryNames(); sent = []; carryNames();")
    ok("6p. a second visit changes nothing and sends nothing", r2.get("sent") == [] and r2.get("log") == lg, r2)
    r3 = run(start, 'carryNames(); delete LOG.done["Talk to the Giver"]; LOG.doing["Third"] = 9; delete LOG.done["Third"]; delete LOG.doing["Second"]; carryNames();')
    l3 = r3.get("log", {})
    ok("6q. a mark taken off a renamed quest stays off", "Talk to the Giver" not in l3.get("done", {}) and "Second" not in l3.get("doing", {}), l3)
    ok("6r. Done changed to Started stays Started", l3.get("doing", {}).get("Third") == 9 and "Third" not in l3.get("done", {}), l3)
    r4 = run(start, "carryNames(); addCustoms();")
    ok("6s. the old name is not listed as a quest of its own", sorted(r4.get("quests", [])) == sorted(["Talk to the Giver", "Other Quest", "Second", "Third", "Fourth"]), r4.get("quests"))
    r5 = run(start, "carryNames();", signed=False)
    ok("6t. signed out: the marks move the same way and are kept in this browser, with nothing sent", r5.get("log") == lg and r5.get("sent") == [] and r5.get("kept") == 1, r5)
else:
    ok("6j. node is there to run the Quest Log code", False)

print("FAILED: %d" % len(bad) if bad else "all %d ok" % n_ok)
sys.exit(1 if bad else 0)
