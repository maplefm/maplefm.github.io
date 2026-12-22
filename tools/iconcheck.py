"""Item pictures: the site's own icons (/i/<item id>.png) held to one standard. Offline, about 10 seconds.

  python3 tools/iconcheck.py [ITEMDB.json] [SUMMARY.json]

The standard for an item picture:
  1. a PNG that opens, with something visible in it
  2. no larger than 96 px either way: a game icon, never a screenshot
  3. a transparent background. The few game icons that really are solid squares are listed in SOLID below, by name
  4. every item on the price board has one (with SUMMARY.json): a shop window crop is a stopgap, so each is reported
Exit 1 when 1, 2 or 3 fails. An item on the board without an icon is a warning: the game data site may not have it yet.
"""
import json, os, sys
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SOLID = {1112154: "Star Label Ring", 1112270: "Star Word Bubble Ring", 1702265: "Alchemist Potion Weapon", 3020003: "Reinforced Safe"}   # looked at Dec 22 2026
MAX = 96

def problem(path, item_id):
    try: im = Image.open(path).convert("RGBA"); im.load()
    except Exception as e: return "does not open (%s)" % type(e).__name__
    if max(im.size) > MAX: return "%dx%d is too large for a game icon" % im.size
    a = im.getchannel("A"); lo, hi = a.getextrema()
    if im.size != (1, 1) and hi <= 8: return "nothing visible in it"
    if im.size != (1, 1) and lo == 255 and item_id not in SOLID: return "no transparent background (%dx%d)" % im.size
    return None

def main(argv):
    folder = os.environ.get("ICONS", os.path.join(ROOT, "i")); bad = []; n = 0
    for f in sorted(os.listdir(folder)):
        if not f.endswith(".png"): continue
        n += 1; stem = f[:-4]; why = problem(os.path.join(folder, f), int(stem) if stem.isdigit() else 0)
        if why: bad.append((f, why))
    print("%d icons checked, %d against the standard" % (n, len(bad)))
    for f, why in bad[:40]: print("FAIL i/%s: %s" % (f, why))
    if len(argv) > 2:
        ids = {}
        for r in json.load(open(argv[1], encoding="utf-8"))["items"]: ids.setdefault(r[0].lower(), []).append(r[1])
        rows = json.load(open(argv[2], encoding="utf-8")).get("rows") or []
        none = [r["item"] for r in rows if r.get("item") and not any(os.path.exists(os.path.join(folder, "%s.png" % i)) for i in ids.get(r["item"].lower(), []))]
        print("%d items on the board, %d without an icon%s" % (len(rows), len(none), ": " + ", ".join(none[:20]) if none else ""))
    return 1 if bad or not n else 0

if __name__ == "__main__": sys.exit(main(sys.argv))
