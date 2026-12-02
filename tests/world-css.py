"""Every class the quest and training hubs use has its style in the stylesheet the page build writes
(tools/worldpages.py CSS). Dec 2 2026: the tiles' styles were added to item/world.css by hand, and the next item
pages build rewrote the file from CSS without them, so the live tiles showed as plain links."""
import os, re, sys
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "tools")); import worldpages as W
css = W.CSS
src = open(os.path.join(R, "tools/worldpages.py"), encoding="utf-8").read()
need = ["tiles", "tile", "lvb", "qf", "chips", "qnone", "qarea"]
bad = [c for c in need if ('class=\\"' + c in src or 'class="' + c in src or "class=\\\\\"" + c in src) and not re.search(r"\." + c + r"[\s{:\[,.]", css)]
missing_in_src = [c for c in need if c not in src]
if missing_in_src: print("classes no longer used:", missing_in_src)
if bad: print("used on the hubs but not styled in worldpages.CSS:", bad); sys.exit(1)
if open(os.path.join(R, "item/world.css"), encoding="utf-8").read() != css + "\n": print("item/world.css differs from worldpages.CSS: build it, don't edit it"); sys.exit(1)
print("ok")
