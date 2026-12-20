"""A sale whose upgrade slots weren't read is never posted as a clean copy (Dec 20 2026). tools/discord.py copy_kind
called any equip with a stat but no slots line "plain", so the daily wrap could tag it "(clean)" and judge it against
the clean copies' price. A copy with no stats read was already "unread"; one read in part is now the same.
Run: python3 tests/unread-copy-kind.py"""
import os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import discord as dc
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)))
    if not cond: fails.append(name)
B = {"WDEF": 18, "MDEF": 7, "STR": 1, "DEX": 1, "LUK": 1, "INT": 1, "SLOTS": 5}
dc.base_stats("Squishy Shoes"); dc._BASES["Squishy Shoes"] = B
k = lambda x: dc.copy_kind({"i": "Squishy Shoes", "x": x} if x is not None else {"i": "Squishy Shoes"}, {})[0]
ok("no stats read: unread", k(None) == "unread")
ok("base stats with all slots left: plain", k(dict(B, UP=0)) == "plain", k(dict(B, UP=0)))
ok("base stats, slots line not read: unread, never plain", k({kk: v for kk, v in B.items() if kk != "SLOTS"}) == "unread")
ok("a stray stat with no slots line (another item's popup): unread", k({"SPEED": 1}) == "unread")
ok("a scroll used: scrolled", k(dict(B, SLOTS=4, UP=1, DEX=3)) == "scrolled")
ok("a better roll, clean: gain", k(dict(B, DEX=2, UP=0)) == "gain")
print("%d failed" % len(fails) if fails else "all ok")
sys.exit(1 if fails else 0)
