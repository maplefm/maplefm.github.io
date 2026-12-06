"""Quest needs read off streams: the text rules in download/stream/questread.py (no video needed here) and what
tools/streamquests.py lets onto the site. A stream fact goes live on two streams, or one that agrees with the game
files; a wrong number is worse than a missing one, so everything unclear goes to review and changes nothing."""
import json, os, sys, copy
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "tools")); sys.path.insert(0, os.path.join(R, "download", "stream"))
import streamquests as S, questread as Q
bad = []
def ok(name, cond, note=""):
    if not cond: bad.append(name + (" | " + str(note) if note else ""))

GUIDE = {"items": {"Broken Mirror Glass": {}, "Sparkling Glass Marble": {}, "Tortie Shell": {}, "Lupin Doll": {}, "Double-Rooted Red Ginseng": {}, "Pink Anthurium": {}, "Firewood": {"d": [["Axe Stump", 17]]}},
         "quests": [{"id": 10309, "n": "Stranger's Request", "need": [["Broken Mirror Glass", 20]], "kill": [["Stirge", 40, 17]], "unconfirmed": ["kill", "exp"]},
                    {"id": 10105, "n": "Camila's Gem", "need": [["Sparkling Glass Marble", 1]], "kill": []},
                    {"id": 10117, "n": "Maya's Third Collection", "need": [["Tortie Shell", 30], ["Lupin Doll", 30]], "kill": []},
                    {"id": 10509, "n": "[Forest of Patience] Sabitrama and the Diet Medicine", "need": [["Pink Anthurium", 1]], "kill": []},
                    {"id": 10510, "n": "[Forest of Patience] Sabitrama's Anti-Aging Medicine", "need": [["Double-Rooted Red Ginseng", 1]], "kill": []},
                    {"id": 1, "n": "Twin Quest", "need": [], "kill": []}, {"id": 2, "n": "Twin Quest", "need": [], "kill": []},
                    {"id": 1002, "n": "Roger's Apple", "need": [["Firewood", 5]], "kill": [], "seen": {"fields": ["need"], "date": "2026-12-03", "by": "the owner, in game"}}]}
G = Q.Guide(GUIDE)

# 1. reading the window's text
p = Q.parse("Camila's Gem\n0 / 1 Sparkling Glass Marble\n\nStranger's Request\n20 / 20 Broken Mirror Glass\n40 #40 Stirge\n")
ok("two quests, three need lines", len(p) == 2 and p[1]["needs"] == [[20, 20, "Broken Mirror Glass"], [40, 40, "Stirge"]], p)
ok("a slash that didn't read drops the quest (the server read 1 / 1 as 1 41, Dec 6)", Q.parse("Quest\n1 41 Omok Table\n") == [] and Q.parse("Quest\n82 30 Cold Eye Tail\n") == [])
ok("a slash read as # still parses", Q.parse("Quest\n40 #40 Stirge\n")[0]["needs"] == [[40, 40, "Stirge"]])
ok("a need line that didn't read cleanly drops its whole quest", Q.parse("Quest A\nOf1 Something\nQuest B\n1 / 1 Thing\n") == [{"name": "Quest B", "needs": [[1, 1, "Thing"]]}])
ok("glued numbers are not guessed at", Q.parse("Quest A\n011 Something Else\n") == [])
ok("a quest with no need line is left out", Q.parse("Just A Name\n") == [])

# 2. matching to the guide
ok("a small misread still finds the quest", Q.quest_name("Strangers Reguest", G) == "stranger's request")
ok("a cut-off name matches by its start when only one quest starts that way", Q.quest_name("[Forest of Patience] Sabitrama's...", G) == "[forest of patience] sabitrama's anti-aging medicine", Q.quest_name("[Forest of Patience] Sabitrama's...", G))
ok("a cut-off name two quests share is not guessed", Q.quest_name("[Forest of Patience] Sabitrama...", G) is None)
ok("an unknown quest is not matched", Q.quest_name("Completely Different Thing", G) is None)
one = [{"name": "Stranger's Request", "needs": [[3, 20, "Broken Mirror Glass"], [12, 40, "Stirge"]]}]
f = Q.facts([one, copy.deepcopy(one), []], G)
ok("two of three reads agreeing make a fact, split into items and monsters", f == [{"id": 10309, "n": "Stranger's Request", "need": [["Broken Mirror Glass", 20]], "kill": [["Stirge", 40]]}], f)
ok("one read alone is not a fact", Q.facts([one, [], []], G) == [])
two = [{"name": "Stranger's Request", "needs": [[3, 20, "Broken Mirror Glass"], [12, 48, "Stirge"]]}]
ok("reads that disagree on a count are not a fact", Q.facts([one, two, []], G) == [])
ok("a tie between two counts is not a fact", Q.facts([one, two], G) == [])
junk = [{"name": "Stranger's Request", "needs": [[3, 20, "Zzzqqq Xxyyzz"]]}]
ok("a need that is no known item or monster drops the quest", Q.facts([junk, junk, junk], G) == [])
GUIDE["quests"].append({"id": 10206, "n": "First Material Delivery", "need": [["Horny Mushroom Cap", 30]], "kill": [["Horny Mushroom", 50, 19]]}); G = Q.Guide(GUIDE)
hm = [{"name": "First Material Delivery", "needs": [[4, 30, "Horny Mushroom Cap"], [9, 50, "Horny Mushroom"]]}]
fh = Q.facts([hm, hm, hm], G)
ok("a monster whose name starts an item's name stays a monster (seen on a stream Dec 5: Horny Mushroom, Horny Mushroom Cap)", fh == [{"id": 10206, "n": "First Material Delivery", "need": [["Horny Mushroom Cap", 30]], "kill": [["Horny Mushroom", 50]]}], fh)
twin = [{"name": "Twin Quest", "needs": [[1, 1, "Firewood"]]}]
ok("a name two quests share is never used", Q.facts([twin, twin, twin], G) == [])
ok("have is never kept, only needed", f[0]["need"] == [["Broken Mirror Glass", 20]] and f[0]["kill"] == [["Stirge", 40]])
ok("compare: same, fewer lines, different", Q.compare(f[0], GUIDE["quests"][0]) == "same" and Q.compare({"need": [], "kill": [["Stirge", 40]]}, GUIDE["quests"][0]) == "part" and Q.compare({"need": [["Broken Mirror Glass", 25]], "kill": [["Stirge", 40]]}, GUIDE["quests"][0]) == "differs")

# 3. three frames on a channel before a read counts, and the report keeps which channels agree
class FakeQF(Q.QuestFacts):
    pass
qf = Q.QuestFacts(GUIDE)
import questread
real_find, real_read = questread.find_helper, questread.read_helper
questread.find_helper = lambda frame: (0, 0, 1, 1, 1); questread.read_helper = lambda frame, box: frame
try:
    for i in range(2): qf.look([one, one, one], "chanA", now=1000 + i)
    ok("two frames: not counted yet", not qf.seen)
    qf.look([one, one, one], "chanA", now=1003)
    ok("three frames on one channel: counted, marked as agreeing with the guide", list(qf.seen) == [10309] and list(qf.seen[10309]["reads"].values())[0]["ch"] == ["chanA"] and list(qf.seen[10309]["reads"].values())[0]["vs"] == "same", qf.seen)
    for i in range(3): qf.look([one, one, one], "chanB", now=2000 + i)
    ok("a second channel is added to the same read", list(qf.seen[10309]["reads"].values())[0]["ch"] == ["chanA", "chanB"])
    questread.find_helper = lambda frame: None
    ok("no window in the frame: nothing read", qf.look([one], "chanC") is None)
finally:
    questread.find_helper, questread.read_helper = real_find, real_read
rep = qf.report()
ok("the report counts frames and reads", rep["frames"] == 7 and rep["reads"] == 6 and "10309" in rep["quests"], rep)

# 4. what the site takes
pub = S.public(rep)
ok("the public copy has no channel names", "chanA" not in json.dumps(pub) and pub["quests"]["10309"]["reads"][0]["channels"] == 2, pub)
g = copy.deepcopy(GUIDE); c, fx, rv = S.apply(g, pub); q = g["quests"][0]
ok("a read that agrees with the guide confirms need and kill, one channel or more", (c, fx, rv) == (1, 0, []) and q["unconfirmed"] == ["exp"] and q["seen"]["fields"] == ["need", "kill"] and q["seen"]["by"] == "read on a stream" and q["kill"] == [["Stirge", 40, 17]], q)
ok("a second run changes nothing", S.apply(g, pub)[:2] == (0, 0))
diff1 = {"quests": {"10309": {"n": "Stranger's Request", "reads": [{"need": [["Broken Mirror Glass", 25]], "kill": [["Stirge", 40]], "channels": 1, "last": 1}]}}}
g = copy.deepcopy(GUIDE); c, fx, rv = S.apply(g, diff1)
ok("one channel with another count: nothing changes, it goes to review", (c, fx) == (0, 0) and g["quests"][0] == GUIDE["quests"][0] and rv and rv[0]["why"].startswith("same things"), rv)
diff2 = copy.deepcopy(diff1); diff2["quests"]["10309"]["reads"][0]["channels"] = 2
g = copy.deepcopy(GUIDE); c, fx, rv = S.apply(g, diff2)
ok("two channels with another count: the count is corrected, the monster's extra data kept", (c, fx) == (0, 1) and g["quests"][0]["need"] == [["Broken Mirror Glass", 25]] and g["quests"][0]["kill"] == [["Stirge", 40, 17]] and not rv, g["quests"][0])
glue = {"quests": {"10105": {"n": "Camila's Gem", "reads": [{"need": [["Sparkling Glass Marble", 41]], "kill": [], "channels": 6, "last": 1}]}}}
g = copy.deepcopy(GUIDE); c, fx, rv = S.apply(g, glue)
ok("41 where the guide says 1 is a misread slash: never applied, however many channels", (c, fx) == (0, 0) and g == GUIDE and rv[0]["why"] == "looks like a misread slash", rv)
names = {"quests": {"10309": {"n": "Stranger's Request", "reads": [{"need": [["Tortie Shell", 20]], "kill": [["Stirge", 40]], "channels": 5, "last": 1}]}}}
g = copy.deepcopy(GUIDE); c, fx, rv = S.apply(g, names)
ok("other names never change the guide, however many channels", (c, fx) == (0, 0) and g == GUIDE and rv[0]["why"] == "names differ")
part = {"quests": {"10117": {"n": "Maya's Third Collection", "reads": [{"need": [["Tortie Shell", 30]], "kill": [], "channels": 3, "last": 1}]}}}
g = copy.deepcopy(GUIDE); c, fx, rv = S.apply(g, part)
ok("fewer lines than the guide changes nothing", (c, fx) == (0, 0) and g == GUIDE and rv[0]["why"] == "fewer lines than the guide")
own = {"quests": {"1002": {"n": "Roger's Apple", "reads": [{"need": [["Firewood", 9]], "kill": [], "channels": 4, "last": 1}]}}}
g = copy.deepcopy(GUIDE); c, fx, rv = S.apply(g, own)
ok("what the owner confirmed in game is never changed by a stream", (c, fx) == (0, 0) and g == GUIDE)
wrong = {"quests": {"10309": {"n": "Another Name", "reads": [{"need": [["Broken Mirror Glass", 20]], "kill": [["Stirge", 40]], "channels": 2, "last": 1}]}}}
g = copy.deepcopy(GUIDE); ok("an id under another name is skipped", S.apply(g, wrong) == (0, 0, []) and g == GUIDE)
if bad: print("\n".join("FAIL " + b for b in bad)); sys.exit(1)
print("stream quests ok")
