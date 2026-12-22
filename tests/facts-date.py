"""The foot of the quest, map, monster, crafting and training pages says when the wiki facts are from, never "refreshed
daily" (Dec 22 2026: the wiki had been down since Nov 30 while 872 pages still said so).

  python3 tests/facts-date.py                      the rule itself
  python3 tests/facts-date.py SITE_DIR WORLD.json  and the built pages
"""
import datetime, glob, json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import worldpages as W

bad = []
def ok(name, good, got=""):
    print(("ok   " if good else "FAIL ") + name + ("" if good else f" | {got}"))
    if not good: bad.append(name)

down = {"built": "2026-11-29", "wiki_built": "2026-11-29", "wiki_down_since": "2026-12-05"}
ok("wiki down: the day of the last good read", W.wiki_note(down) == " Wiki facts as of November 29, 2026.", W.wiki_note(down))
moved = {"built": "2026-12-22", "wiki_built": "2026-11-29"}
ok("a newer build does not make old wiki facts look new", "November 29" in W.wiki_note(moved), W.wiki_note(moved))
ok("wiki back: today's read", "December 30, 2026" in W.wiki_note({"built": "2026-12-30", "wiki_built": "2026-12-30"}))
ok("no date known: nothing is claimed", W.wiki_note({}) == "" and W.wiki_note({"built": "soon"}) == "")

if len(sys.argv) > 2:
    root, world = sys.argv[1], json.load(open(sys.argv[2]))
    note = W.wiki_note(world).strip()
    pages = [p for d in ("quest", "map", "monster", "training", "crafting", "quests", "maps", "monsters")
             for p in glob.glob(os.path.join(root, d, "**", "index.html"), recursive=True)]
    text = {p: open(p, encoding="utf-8").read() for p in pages}
    text = {p: t for p, t in text.items() if 'class="foot"' in t}
    ok(f"{len(text)} built pages checked", len(text) > 800, len(text))
    miss = [p for p, t in text.items() if note not in t]
    ok("each one carries the date", not miss, miss[:3])
    claim = [p for p, t in text.items() if "refreshed daily" in t]
    ok("none says refreshed daily", not claim, claim[:3])
print("all passed" if not bad else f"{len(bad)} failed")
sys.exit(1 if bad else 0)
