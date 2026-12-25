"""The item pictures the inventory reader compares with: one sheet (assets/inv-icons.webp, lossless) and its list
(data/inv-icons.json), made from the site's own i/ pictures and data/itemdb.json. No network, no AI.

  python3 tools/invicons.py          rebuild both files (after new items or new pictures)
  python3 tools/invicons.py --check  how many items with a picture the sheet doesn't have yet; fails above 1 in 50
  python3 tools/invicons.py --refresh 20
                                     rebuild only when 20 or more items are missing, renamed or have another picture now (the
                                     daily item page job: every rebuild adds 2 MB to the repository, so not for each new item)

Items whose pictures are dot-for-dot the same share one place, so the reader can ask which one it is instead of guessing."""
import hashlib, json, os, sys
import numpy as np
from PIL import Image

R = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "")
SHEET, LIST = R + "assets/inv-icons.webp", R + "data/inv-icons.json"
COLS, SIDE = 80, 40


def pictures():
    d = json.load(open(R + "data/itemdb.json"))
    for r in d["items"]:
        name, i, kind = r[0], r[1], d["kinds"][r[2]]
        if i < 1000000 or kind in ("Equip:Hair", "Equip:Face", "Equip:Head"): continue
        f = R + "i/%d.png" % i
        if not os.path.exists(f): continue
        im = Image.open(f).convert("RGBA")
        if im.width > SIDE or im.height > SIDE: continue
        a = np.asarray(im).copy(); solid = a[..., 3] >= 200
        if solid.sum() < 20: continue
        a[a[..., 3] == 0] = 0
        yield name, i, kind.split(":")[0][0], a, hashlib.md5(np.where(solid[..., None], a, 0).tobytes() + bytes(a.shape[:2])).hexdigest()


def build():
    rows, place, tiles = [], {}, []
    for name, i, k, a, h in pictures():
        if h not in place: place[h] = len(tiles); tiles.append(Image.fromarray(a))
        rows.append([name, i, place[h], k])
    if os.path.exists(LIST):   # a broken item list must not empty the reader
        had = len(json.load(open(LIST, encoding="utf-8"))["items"])
        if len(rows) < had * 0.98: print("kept: only %d items with a picture, the sheet has %d" % (len(rows), had)); return False
    sheet = Image.new("RGBA", (COLS * SIDE, (len(tiles) + COLS - 1) // COLS * SIDE))
    for n, t in enumerate(tiles): sheet.paste(t, (n % COLS * SIDE, n // COLS * SIDE))
    sheet.save(SHEET + ".new", "WEBP", lossless=True, quality=100, method=6)
    with open(LIST + ".new", "w", encoding="utf-8") as f: json.dump({"cols": COLS, "sz": [[t.width, t.height] for t in tiles], "items": rows}, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(SHEET + ".new", SHEET); os.replace(LIST + ".new", LIST)   # both or neither: the list says where each picture is
    print("%d items, %d different pictures, %.1f MB" % (len(rows), len(tiles), os.path.getsize(SHEET) / 1e6)); return True


def behind():
    """how many items are missing from the sheet, have another name, or have another picture now"""
    d = json.load(open(LIST, encoding="utf-8")); have = {r[1]: r for r in d["items"]}
    sheet = np.asarray(Image.open(SHEET).convert("RGBA")); n = 0
    for name, i, k, a, h in pictures():
        r = have.get(i)
        if not r or r[0] != name: n += 1; continue
        w, hh = d["sz"][r[2]]; x, y = r[2] % COLS * SIDE, r[2] // COLS * SIDE; b = sheet[y:y + hh, x:x + w]; s = a[..., 3] >= 200
        if b.shape != a.shape or (b[s] != a[s]).any(): n += 1
    return n


def refresh(least):
    n = behind()
    if n < least: print("%d items to add or change; the sheet is rebuilt at %d" % (n, least)); return False
    print("%d items to add or change" % n); return not build()


def check():
    have = {r[1] for r in json.load(open(LIST, encoding="utf-8"))["items"]}
    want = {i for _, i, *_ in pictures()}; new = want - have
    print("%s %d of %d items with a picture are not in the inventory reader's sheet%s" % ("FAIL" if len(new) > len(want) / 50 else "ok  ", len(new), len(want), "; run tools/invicons.py" if new else ""))
    return len(new) > len(want) / 50


if __name__ == "__main__":
    if "--check" in sys.argv: sys.exit(check())
    if "--refresh" in sys.argv: sys.exit(refresh(int(sys.argv[sys.argv.index("--refresh") + 1])))
    sys.exit(not build())
