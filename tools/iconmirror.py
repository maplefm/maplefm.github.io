"""Keep a copy of every item icon on the site itself, at /i/<item id>.png.

Icons come from maplestory.io. Serving them from maplefm.gg means one connection the browser already has open, long
caching, and no blank or stand-in icons when maplestory.io is slow or busy. Only icons not yet copied are fetched;
items maplestory.io has no icon for are listed in i/missing.json and asked for again every day (Dec 22 2026: a week's
wait kept Heavenpiercer, a December patch item, on a blurry shop window crop long after its real icon came out).

A patch can give an id to a different item (2430001 was Natalie's Fashion Box and is now Nyroth's Mystery Deco Box), so
icons already here are looked at again too: a thirtieth of them each day, and one is replaced only when the new picture is
a real one and its pixels differ.

  python3 tools/iconmirror.py ITEMDB.json OUT_DIR [ITEMGUIDE.json]
The item guide adds quest items and monster drops the price list doesn't carry.
"""
import json, os, sys, time, urllib.request, urllib.error, concurrent.futures as cf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import mcwver
IO = mcwver.base()

DB, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
ids = {r[1] for r in json.load(open(DB, encoding="utf-8"))["items"] if isinstance(r[1], int)}
if len(sys.argv) > 3:
    try: ids |= {int(v) for v in (json.load(open(sys.argv[3], encoding="utf-8")).get("ids") or {}).values() if str(v).isdigit()}
    except Exception as e: print("item guide not read:", e)
ids = sorted(ids)
mp = os.path.join(OUT, "missing.json")
miss = {}
try: miss = json.load(open(mp))
except Exception: miss = {}
if isinstance(miss, list): miss = {str(i): 0 for i in miss}
now = int(time.time())

DAY = now // 86400 % 30

def pixels(b):
    """the picture as drawn: its size and every visible pixel; None when it isn't a usable picture"""
    try:
        import io
        from PIL import Image
        im = Image.open(io.BytesIO(b)).convert("RGBA"); im.load()
    except Exception: return None
    a = im.tobytes(); px = [a[k:k + 4] if a[k + 3] else b"" for k in range(0, len(a), 4)]
    return (im.size, px) if any(q and q[3] > 8 for q in px) else None

def recheck(i, p):
    """the icon as the game files have it now, when it is not the one kept here. Any doubt keeps the old one."""
    try: b = urllib.request.urlopen(urllib.request.Request(f"{IO}/item/{i}/icon", headers={"User-Agent": "maplefm.gg icon copy"}), timeout=20).read()
    except Exception: return None
    new, old = pixels(b), pixels(open(p, "rb").read())
    if not new or not old or new == old: return None
    open(p, "wb").write(b); return "changed"

def get(i):
    p = os.path.join(OUT, f"{i}.png")
    if os.path.exists(p) and os.path.getsize(p) > 0: return recheck(i, p) if i % 30 == DAY else None
    if now - miss.get(str(i), 0) < 20 * 3600: return "skip"
    for kind in ("icon", "iconRaw"):
        for t in range(3):
            try:
                r = urllib.request.urlopen(urllib.request.Request(f"{IO}/item/{i}/{kind}", headers={"User-Agent": "maplefm.gg icon copy"}), timeout=20)
                b = r.read()
                if b[:4] == b"\x89PNG":
                    open(p, "wb").write(b); miss.pop(str(i), None); return "new"
                break
            except urllib.error.HTTPError as e:
                if e.code == 404: break
                time.sleep(2 + 3 * t)
            except Exception:
                time.sleep(2 + 3 * t)
    miss[str(i)] = now
    return "missing"

with cf.ThreadPoolExecutor(6) as ex: res = list(ex.map(get, ids))
json.dump(dict(sorted(miss.items())), open(mp, "w"), separators=(",", ":"))
print("icons: %d items, %d new, %d changed in the game files, %d without an icon" % (len(ids), res.count("new"), res.count("changed"), len(miss)))
