"""Map NPC lists follow the game files where the wiki's list is wrong (Dec 2 2026): the Mailbox in Backalley
Semi-Basement and the Doorbell in Kerning City are placed by the game files and were missing; Malady, the Halloween
host, stayed listed in Henesys after her event ended. A copy the game files do place is never removed."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import gamepatch, worldpatch
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x))); fails += 0 if c else 1
w = {"mobs": {}, "maps": {
    "Backalley Semi-Basement": {"id": 88001000, "npcs": []},
    "Kerning City": {"id": 10003000, "npcs": [["Nella", 71, -54, ""]]},
    "Henesys": {"id": 10001000, "npcs": [["Rina", 1574, 334, ""], ["Malady", None, None, "Halloween event host"]]},
    "Elsewhere": {"id": 1, "npcs": [["Malady", None, None, ""]]}}}
ch = worldpatch.apply(w); M = w["maps"]
ok("Mailbox added with its spot", ["Mailbox", 548, 156, ""] in M["Backalley Semi-Basement"]["npcs"], M["Backalley Semi-Basement"])
ok("Doorbell added, the others kept", [x[0] for x in M["Kerning City"]["npcs"]] == ["Nella", "Doorbell"], M["Kerning City"])
ok("Malady off Henesys, Rina kept", [x[0] for x in M["Henesys"]["npcs"]] == ["Rina"], M["Henesys"])
ok("other maps untouched", M["Elsewhere"]["npcs"] == [["Malady", None, None, ""]])
ok("three NPC changes reported", len([c for c in ch if " NPC " in c]) == 3, ch)   # Dec 9: the quick patch also adds patch monsters
ok("a second pass changes nothing", worldpatch.apply(w) == [])
m = {"id": 10001000, "npcs": [["Malady", 10, 20, ""]]}; gamepatch.npc_fix(m)
ok("one the game files place stays", m["npcs"] == [["Malady", 10, 20, ""]], m)
sys.exit(1 if fails else 0)
