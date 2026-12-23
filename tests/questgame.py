"""tools/questgame.py: quests the game files have that the kept guide lacks are added from the files alone, marked
src "game"; anything the files don't show clearly leaves the quest out; a second run changes nothing. Synthetic."""
import datetime, os, sys
os.environ.setdefault("MCW_VERSION", "3.1")   # no lookup of the newest game data version: the test needs no network
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "tools")); import questgame as QG
bad = []
now = datetime.datetime(2026, 12, 23, 0, 0)
guide = {"quests": [{"id": 1, "n": "Old Quest", "lv": 5, "g": "Test Giver", "town": "Testtown", "need": [], "get": []}], "items": {}, "ids": {}}
ITEMS = {4000001: "Test Shell", 2000000: "Test Potion", 4000002: "Test Feather"}
MOBS = {100: "Test Snail"}
NPCS = {9000: "Test Giver", 9001: "Other Giver"}
base = {"requirementToStart": {"levelMinimum": 20, "npcId": 9000}, "requirementToComplete": {"items": [{"id": 4000001, "count": 10}], "mobs": [{"id": 100, "count": 5}]},
        "rewardOnComplete": {"exp": 1200, "money": 300, "items": [{"id": 2000000, "count": 3}]}, "rewardOnStart": {},
        "demandSummary": "Bring #b10 #t4000001##k to #p9000#.\\nHunt #o100# near #m10000#."}
def Q(i, name, **kw):
    d = {"id": i, "name": name, **{k: (dict(v) if isinstance(v, dict) else v) for k, v in base.items()}}
    for k, v in kw.items():
        if v is None: d.pop(k, None)
        else: d[k] = v
    return d
detail = {
    1: Q(1, "Old Quest"),
    10: Q(10, "Fresh Quest"),
    11: Q(11, "Br\ufffdken Name"),
    12: Q(12, "No Count", requirementToComplete={"items": [{"id": 4000001}]}),
    13: Q(13, "[Event] Over", requirementToStart={"levelMinimum": 10, "npcId": 9001, "endTime": "2026-12-10T00:00:00"}),
    14: Q(14, "[Event] Running", requirementToStart={"levelMinimum": 10, "npcId": 9001, "startTime": "2026-12-18T00:00:00", "endTime": "2027-01-05T00:00:00", "dayByDay": True}),
    15: Q(15, "Unknown Item", requirementToComplete={"items": [{"id": 4999999, "count": 1}]}),
    16: {"id": 16, "name": "System", "messages": ["System"], **{k: True for k in QG.WINDOW}},
    17: Q(17, "Old  quest"),     # same name as a guide quest under another id: the guide's wins
    20: Q(20, "Counter", **{k: True for k in QG.HIDDEN}),
    21: Q(21, "Summary Reward", rewardOnComplete={}, rewardSummary="\n188 EXP\\n#i4000002# #t4000002# x10"),
    22: Q(22, "Plain Words Reward", rewardOnComplete={}, rewardSummary="350 EXP\n\\nRandom treat x30\\n\n#i4000002# #t4000002# x1"),
    19: Q(19, "Fresh Quest"),     # a second game quest of the same name (a daily twin): both are added
    # the colon form of codes (#t123:#), a quest that opens only while another is in progress (state 1), a quest to
    # finish first (state 2), and an event that ends at midnight
    23: Q(23, "[Event] Deliver", requirementToStart={"levelMinimum": 10, "npcId": 9000, "quests": [{"id": 10, "state": 1}, {"id": 21, "state": 2}], "endTime": "2027-01-02T00:00:00"},
          requirementToComplete={}, demandSummary="#questorder1#Deliver #i4000002:# #t4000002:# to the person #p9001:# told me about"),
    24: Q(24, "Unknown Reward Word", rewardOnComplete={}, rewardSummary="Random treat x30\\n#i4999999# #t4999999# x1"),
    26: Q(26, "Unknown Listed Reward", rewardOnComplete={}, rewardSummary="350 EXP\\n#i4999999# #t4999999# x1"),
    25: Q(25, "Unnamed Monster", requirementToComplete={"mobs": [{"id": 999, "count": 3}]}),
    18: Q(18, "Chance Reward", rewardOnComplete={"items": [{"id": 2000000, "count": 1, "prop": 1}, {"id": 4000002, "count": 1, "prop": 1}]}),
}
glist = [{"id": i, "name": d["name"]} for i, d in detail.items()]
args = (lambda i: detail.get(i), lambda i: ITEMS.get(i, ""), lambda i: MOBS.get(i, ""), lambda i: NPCS.get(i, ""))
added, left = QG.apply(guide, glist, *args, now=now)
if sorted(i for i, _ in added) != [10, 14, 19, 21, 22, 23, 24]: bad.append("added %s" % added)
why = {i: w for i, _, w in left}
for i, w in ((11, "spell"), (12, "no count"), (13, "event over"), (15, "no name"), (16, "game-system"), (20, "hidden from the quest window"), (18, "chance"), (25, "monster 999 has no name"), (26, "unknown item")):
    if w not in why.get(i, ""): bad.append("quest %d left out for %r, want %r" % (i, why.get(i), w))
if 17 in why or any(i == 17 for i, _ in added): bad.append("17 (same name as a guide quest) was looked at")
q = next(x for x in guide["quests"] if x["id"] == 10)
want = {"n": "Fresh Quest", "lv": 20, "g": "Test Giver", "gid": 9000, "need": [["Test Shell", 10]], "kill": [["Test Snail", 5, 100]],
        "exp": 1200, "meso": 300, "get": [["Test Potion", 3]], "src": "game", "town": "Testtown", "rep": 0}
for k, v in want.items():
    if q.get(k) != v: bad.append("quest 10 %s = %r, want %r" % (k, q.get(k), v))
if q.get("steps") != ["Bring 10 Test Shell to Test Giver.", "Hunt Test Snail near {m:10000}."]: bad.append("steps %s" % q.get("steps"))
e = next(x for x in guide["quests"] if x["id"] == 14)
if e.get("from") != "2026-12-18T00:00" or e.get("to") != "2027-01-04T23:59" or e.get("rep") != 1 or "town" in e: bad.append("event quest %s" % e)
if sorted(r[-1] for r in guide["items"]["Test Shell"]["q"]) != [10, 14, 19, 21, 22, 24]: bad.append("item card %s" % guide["items"]["Test Shell"])
s = next(x for x in guide["quests"] if x["id"] == 21)
if s["exp"] != 188 or s["get"] != [["Test Feather", 10]]: bad.append("summary reward %s %s" % (s["exp"], s["get"]))
p = next(x for x in guide["quests"] if x["id"] == 22)
if p["exp"] != 0 or p["get"] != []: bad.append("a plain-words summary was listed in part %s %s" % (p["exp"], p["get"]))
if p.get("rewtxt") != ["350 EXP", "Random treat x30", "Test Feather x1"]: bad.append("plain-words rewards not kept as the game's words %s" % p.get("rewtxt"))
if q.get("upd") != "2026-12-23" or "rewtxt" in q: bad.append("quest 10 upd/rewtxt %s %s" % (q.get("upd"), q.get("rewtxt")))
d = next(x for x in guide["quests"] if x["id"] == 23)
if d.get("pre") != [21]: bad.append("finish-first quests %s, want only the state 2 one [21]" % d.get("pre"))
if d.get("during") != [10]: bad.append("opens-while quests %s, want the state 1 one [10]" % d.get("during"))
if d.get("steps") != ["Deliver Test Feather to the person Other Giver told me about"]: bad.append("steps of 23 %s" % d.get("steps"))
if d.get("to") != "2027-01-01T23:59": bad.append("an event ending at midnight Jan 2 has its last day %s, want Jan 1" % d.get("to"))
u = next(x for x in guide["quests"] if x["id"] == 24)
if "rewtxt" in u: bad.append("reward words naming an unknown item were kept %s" % u.get("rewtxt"))
n = len(guide["quests"])
added2, _ = QG.apply(guide, glist, *args, now=now)
if added2 or len(guide["quests"]) != n or len(guide["items"]["Test Shell"]["q"]) != 6: bad.append("second run changed something %s" % added2)
print("\n".join(bad) or "ok: 7 added from the game files, 9 left out for the right reasons, second run changes nothing")
sys.exit(1 if bad else 0)
