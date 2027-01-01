#!/usr/bin/env python3
"""A quest's opening and closing dates follow today's date: the route, the quest pages and the Quests page.

    python3 tests/quest-dates.py [itemguide.json world.json]        default /tmp/itemguide.json /tmp/world.json
"""
import datetime, json, os, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import worldpages as W

guide, world = (sys.argv[1:] + ["/tmp/itemguide.json", "/tmp/world.json"][len(sys.argv) - 1:])[:2]
fails = []
def ok(c, what, got=""):
    print(("ok    " if c else "FAIL  ") + what + ("" if c else "  " + str(got)))
    if not c: fails.append(what)

# 1. the quest page's line
T = datetime.datetime(2027, 1, 1, 12, tzinfo=datetime.timezone.utc)
when = getattr(W, "quest_when", None)
ok(when, "the quest pages have one rule for their dates")
line = lambda **q: when(dict({"a": "Perion"}, **q), T) if when else None
ok(line() == "", "a quest with no dates says nothing about dates", line())
ok(line(**{"from": "2026-12-09T00:00"}) == "", "a normal quest that has opened says nothing about dates", line(**{"from": "2026-12-09T00:00"}))
ok(line(**{"from": "2027-02-01T00:00"}) == "Opens 2027-02-01.", "a normal quest still to come says when it opens")
ok(line(a="Event", to="2027-01-05T23:59", **{"from": "2026-12-09T16:00"}) == "Event quest, opened 2026-12-09, ends 2027-01-05.", "an event that is on: opened, ends")
ok(line(a="Event", to="2027-01-19T23:59", **{"from": "2027-01-06T00:00"}) == "Event quest, opens 2027-01-06, ends 2027-01-19.", "an event still to come: opens, ends")
ok(line(a="Event", to="2026-12-31T23:59") == "This event has ended (2026-12-31). The quest can't be started now.", "an event past its last day is over, also when nobody marked it")
ok(line(a="Event", ended=True) == "This event has ended. The quest can't be started now.", "an event marked ended is over")
ok(line(a="Event", to="2027-01-01T23:59") == "Event quest, ends 2027-01-01.", "the last day itself still counts")

# 2. the route, on the real guide with one quest's dates moved
G = json.load(open(guide, encoding="utf-8")); tmp = tempfile.mkdtemp()
def route(now, change=None):
    g = json.loads(json.dumps(G)); q = next(x for x in g["quests"] if x["id"] == pick) if change else None
    if change: q.update(change)
    json.dump(g, open(tmp + "/g.json", "w", encoding="utf-8"), ensure_ascii=False)
    subprocess.run(["python3", "tools/questroute.py", tmp + "/g.json", world, tmp + "/r.json"], cwd=ROOT, check=True, capture_output=True, env=dict(os.environ, QUEST_NOW=now))
    r = json.load(open(tmp + "/r.json", encoding="utf-8")); return {o["id"]: o["why"] for o in r["off"]}, r
pick = None
now = "2027-01-01T12:00"; off, r = route(now)
ok(not r.get("checks"), "the route passes its own checks")
late = [w for w in off.values() if w.startswith("not released") and w[-11:-1] < now[:10]]
ok(not late, "no quest is called not released after its opening day", late)
needed = {p for q in G["quests"] for p in q.get("pre") or []}
pick = next(q["id"] for q in G["quests"] if q["id"] not in off and q["id"] not in needed and not q.get("from"))
ok(pick not in route(now, {"from": "2026-12-31T00:00"})[0], "a quest that opened yesterday is on the route")
ok(route(now, {"from": "2027-01-02T00:00"})[0].get(pick) == "not released yet (opens 2027-01-02)", "one that opens tomorrow isn't, and says when")
ok(route(now, {"to": "2026-12-31T23:59"})[0].get(pick) == "event has ended", "one whose last day was yesterday isn't either")
ok(pick not in route(now, {"to": "2027-01-01T23:59"})[0], "its last day still counts")

# 3. the Quests page: its own rules, run at a moment of our choice and in two time zones
s = open(os.path.join(ROOT, "quests.html"), encoding="utf-8").read()
def cut(a, b): i = s.find(a); j = s.find(b, i); return s[i:j] if i >= 0 and j > 0 else ""
rule, bucket = cut("  function utc(", "  function bucket("), cut("  function bucket(", "\n  // what a quest gives")
i = s.index('notes.push(["Event ended"'); i = s.rindex("\n", 0, i); notes = s[i:s.index("    // a fact read on named public sites", i)]
def page(now, qs, tz):
    js = ("Date.now=()=>Date.parse('" + now + ":00Z');const LOG={level:0,fam:0,done:{}},BYID={},stateOf=()=>'';const preDone=()=>true,duringOk=()=>true;" + rule + bucket +
          ";const f=q=>{q=Object.assign({jobs:[],pre:[]},q);const notes=[];" + notes + ";return [bucket(q),notes.map(n=>n[0]+': '+n[1]).join()]};console.log(JSON.stringify(JSON.parse(process.argv[1]).map(f)))")
    r = subprocess.run(["node", "-e", js, json.dumps(qs)], capture_output=True, text=True, env=dict(os.environ, TZ=tz))
    return json.loads(r.stdout) if not r.returncode else r.stderr[-200:]
normal, event = {"a": "Perion", "from": "2026-12-09T00:00"}, {"a": "Event", "from": "2026-12-09T16:00", "to": "2027-01-05T23:59"}
on, over = "Event: from 2026-12-09 until 2027-01-05", "Event ended: this quest can't be started now"
for tz in ("UTC", "America/New_York", "Asia/Tokyo"):
    for what, now, q, want in (("a normal quest that has opened", "2027-01-01T12:00", normal, ["open", ""]), ("a normal quest still to come", "2026-12-08T23:59", normal, ["next", "Opens: 2026-12-09"]),
                               ("one minute after it opens", "2026-12-09T00:01", normal, ["open", ""]), ("an event just before it opens", "2026-12-09T15:59", event, ["next", on]), ("an event from its first minute", "2026-12-09T16:00", event, ["open", on]),
                               ("an event in its last minute", "2027-01-05T23:59", event, ["open", on]), ("an event that is over, but not yet marked", "2027-01-06T00:00", event, ["ended", over]),
                               ("an event marked ended", "2027-01-01T12:00", {"a": "Event", "ended": True}, ["ended", over]), ("a quest with no dates", "2027-01-01T12:00", {"a": "Perion"}, ["open", ""])):
        got = page(now, [q], tz); ok(got == [want], "the Quests page in %s: %s" % (tz, what), got)
print("%d failed" % len(fails) if fails else "all ok"); sys.exit(1 if fails else 0)
