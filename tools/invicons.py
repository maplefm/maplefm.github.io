"""The item pictures the inventory reader compares with: one sheet (assets/inv-icons.webp, lossless) and its list
(data/inv-icons.json), made from the site's own i/ pictures and data/itemdb.json. No network, no AI.

  python3 tools/invicons.py          rebuild both files (after new items or new pictures)
  python3 tools/invicons.py --check  how many items with a picture the sheet doesn't have yet; fails above 1 in 50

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
    sheet = Image.new("RGBA", (COLS * SIDE, (len(tiles) + COLS - 1) // COLS * SIDE))
    for n, t in enumerate(tiles): sheet.paste(t, (n % COLS * SIDE, n // COLS * SIDE))
    sheet.save(SHEET, lossless=True, quality=100, method=6)
    json.dump({"cols": COLS, "sz": [[t.width, t.height] for t in tiles], "items": rows}, open(LIST, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print("%d items, %d different pictures, %.1f MB" % (len(rows), len(tiles), os.path.getsize(SHEET) / 1e6))


def check():
    have = {r[1] for r in json.load(open(LIST, encoding="utf-8"))["items"]}
    want = {i for _, i, *_ in pictures()}; new = want - have
    print("%s %d of %d items with a picture are not in the inventory reader's sheet%s" % ("FAIL" if len(new) > len(want) / 50 else "ok  ", len(new), len(want), "; run tools/invicons.py" if new else ""))
    return len(new) > len(want) / 50


if __name__ == "__main__": sys.exit(check()) if "--check" in sys.argv else build()
