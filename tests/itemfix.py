"""Item list corrections from the current game files (tools/gamepatch.json "item_fix"), checked offline.
maplestory.io's older files shifted the letter ornaments (id 3991001 called Red "C" where the game has Red "B"), call
3992026 Christmas wreath (the game: Maplemas Wreath) and lack 58 items, so the Worker turned away the Partner's uploads
of them (Dec 18 2026: Maplemas Wreath). Each fix applies only while the list still holds the old value.
  python3 tests/itemfix.py"""
import json, os, re, sys, collections
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(extra) if extra else ""))
    if not cond: fails.append(name)

src = open(os.path.join(ROOT, "tools", "itemdb.py"), encoding="utf-8").read()
ns = {"json": json, "os": os, "__file__": os.path.join(ROOT, "tools", "itemdb.py"), "print": lambda *a, **k: None}
exec(re.search(r"^PKIND = .*?(?=^def )", src, re.S | re.M).group(0), ns)
exec(re.search(r"^def patch_items\(.*?(?=^\S)", src, re.S | re.M).group(0), ns)
FIX = json.load(open(os.path.join(ROOT, "tools", "gamepatch.json"), encoding="utf-8")).get("item_fix") or {}

# the list as maplestory.io (Classic World 1.2) gives it: a 24-letter set on the first 24 ids, the wreath's old name,
# throwing stars with no level, and the Cash hat that really is called Maplemas Wreath
src_letters = ["A", "C", "E", "H", "I", "M", "P", "R", "S", "T", "X", "Y"]
kinds = ["Setup:Decoration", "Use:Thrown", "Equip:Hat"]
def source_rows():
    rows = [['Red "%s"' % c, 3991000 + i, 0, 0, 0, 0, 50] for i, c in enumerate(src_letters)]
    rows += [['Green "%s"' % c, 3991012 + i, 0, 0, 0, 0, 50] for i, c in enumerate(src_letters)]
    rows += [["Christmas wreath", 3992026, 0, 0, 0, 0, 300], ["Subi Throwing Stars", 2070000, 0, 0, 0, 1, 250],
             ["Maplemas Wreath", 1007530, 0, 0, 1, 2, 0], ["Silver / Black Stealer Pants", 1060041, 0, 0, 0, 2, 0]]
    return rows
rows = source_rows()
ns["patch_items"](rows, list(kinds))
by = {r[1]: r for r in rows}
game = {3991000 + i: 'Red "%s"' % chr(65 + i) for i in range(26)}
game.update({3991026 + i: 'Green "%s"' % chr(65 + i) for i in range(26)})
ok("every letter ornament has the game files' name at its id (Red A-Z 3991000-25, Green A-Z 3991026-51)",
   all(by.get(i, [None])[0] == n for i, n in game.items()), [(i, by.get(i, [None])[0], n) for i, n in game.items() if by.get(i, [None])[0] != n][:4])
ok("Red \"C\" is 3991002, as the Partner sends it (was 3991001)", by[3991002][0] == 'Red "C"' and by[3991001][0] == 'Red "B"')
ok("each letter name appears once", all(c == 1 for n, c in collections.Counter(r[0] for r in rows).items() if n.startswith(('Red "', 'Green "'))))
ok("3992026 is Maplemas Wreath; the Cash hat of that name (1007530) is untouched", by[3992026][0] == "Maplemas Wreath" and by[1007530][:7] == ["Maplemas Wreath", 1007530, 0, 0, 1, 2, 0])
ok("throwing stars need level 10, as the game files say", by[2070000][2] == 10)
ok("the Stealer Pants keep the market's slashed name (left for an in-game check)", by[1060041][0] == "Silver / Black Stealer Pants")
# Dec 21 2026: maplestory.io's new data drops the slash; the market's name is kept until an in-game look decides
rows3 = [["Silver Black Stealer Pants", 1060041, 30, 0, 0, 2, 2400]]; ns["patch_items"](rows3, ["Equip:Bottom", "Equip:Hat", "Setup:Decoration"])
ok("maplestory.io's slash-less spelling is turned back to the market's name, which the Worker's id check uses", rows3[0][0] == "Silver / Black Stealer Pants", rows3)
add = FIX.get("add") or {}
ok("every item the fix adds is in the list once, under its game id", len(add) == 58 and all(by.get(e["id"], [None])[0] == n for n, e in add.items()), len(add))
ok("added items carry their NPC sell price from the game files", (by.get((add.get('Green "Z"') or {}).get("id")) or [0] * 7)[6] == 50)
# what the Worker checks on a Partner upload (worker/src/index.js inboxSimple): the id must be in the list under that name
ids = {r[1]: r[0].lower() for r in rows}
partner = [(i, n) for i, n in game.items()] + [(3992026, "Maplemas Wreath")] + [(e["id"], n) for n, e in add.items()]
ok("a Partner upload of any of these, with the game's id and name, passes the Worker's id check", all(ids.get(i) == n.lower() for i, n in partner),
   [(i, n, ids.get(i)) for i, n in partner if ids.get(i) != n.lower()][:3])
# a fix switches itself off: a row the source already names right, or names some other way, is left alone
rows2 = [['Red "B"', 3991001, 0, 0, 0, 0, 50], ["Something Else", 3991002, 0, 0, 0, 0, 50], ["Subi Throwing Stars", 2070000, 15, 0, 0, 1, 250]]
ns["patch_items"](rows2, list(kinds))
b2 = {r[1]: r for r in rows2}
ok("a row whose name is not the old one is never renamed", b2[3991001][0] == 'Red "B"' and b2[3991002][0] == "Something Else")
ok("a level the source already gives is never overwritten", b2[2070000][2] == 15)
ok("an added item never takes an id the source already uses", sum(1 for r in rows2 if r[1] == 3991002) == 1)
rows3 = source_rows(); ns["patch_items"](rows3, list(kinds)); once = [list(r) for r in rows3]; ns["patch_items"](rows3, list(kinds))
ok("building twice gives the same list", sorted(map(str, rows3)) == sorted(map(str, once)))
ok("the fix names its evidence: the v3.1.0 client files", "v3.1.0 client files" in FIX.get("about", ""))
print(f"\n{'all passed' if not fails else str(len(fails)) + ' failed'}")
sys.exit(1 if fails else 0)
