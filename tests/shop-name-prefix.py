"""A shop row's name whose end was cut off must not pass as a shorter item that the longer name starts with.

Dec 22 2026, finding S10: FM Watcher recorded Lemona (gloves, 14,999 mesos) as Lemon (a food). The pixel reader drops
up to two unreadable marks after a gap at the end of a name (the pointer resting there), and keeps the rest when every
letter before the gap is known. With the left of Lemona's last "a" covered, what is left reads "Lemon": a real item.
Synthetic rows drawn in the game's own font from the glyph table; no real picture.
Runs against download/source (pass another folder as the first argument to test an older copy)."""
import os, sys, json, shutil, tempfile
import numpy as np
from PIL import Image
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, "download", "source")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note != "" else "")); cond or fails.append(name)
tmp = tempfile.mkdtemp(); src = os.path.join(tmp, "w"); shutil.copytree(SRC, src)
for f in ("items.json", "names.json", "maps.json", "reference.json", "statfit.json", "glyphs.json", "tipglyphs.json", "chat_names.json", "tiers.png"):
    p = os.path.join(ROOT, "scan", "py", f)
    if os.path.isfile(p) and not os.path.isfile(os.path.join(src, f)): shutil.copy(p, src)
sys.path.insert(0, src); os.chdir(src)
import fmparse, glyphs

G = {}
for k, ch in json.load(open(os.path.join(src, "names.json"), encoding="utf-8")).items():
    off, w, bits = k.split(":", 2); w = int(w)
    if len(ch) == 1 and bits and len(bits) % w == 0 and ch not in G:
        G[ch] = (int(off), np.array([c == "1" for c in bits], dtype=bool).reshape(len(bits) // w, w))
def draw(m, x, base, text):
    for ch in text:
        if ch == " ": x += 4; continue
        off, a = G[ch]; h, w = a.shape; top = base + off - h + 1
        m[top:top + h, x:x + w] |= a; x += w + 1
    return x
def row(name, cover=0):
    """a shop row tile; cover: columns of the name's last letter hidden from the left (the pointer's dark edge)"""
    m = np.zeros((38, 220), dtype=bool)
    end = draw(m, 4, 12, name); draw(m, 4, 30, "Lemona")
    if cover:
        w = G[name[-1]][1].shape[1]; m[:20, end - 1 - w:end - 1 - w + cover] = False
    img = np.where(m, 20, 235).astype(np.uint8)
    return Image.fromarray(np.stack([img] * 3, axis=2))
# the name reader as the shop readers use it: today's helper, or what older copies did in its place
read = getattr(fmparse, "shop_name", None) or (lambda t: fmparse.glyph_item(glyphs.read_name(t)))

ok("whole Lemona reads Lemona", read(row("Lemona")) == ("Lemona", True), read(row("Lemona")))
ok("whole Lemon reads Lemon", read(row("Lemon")) == ("Lemon", True), read(row("Lemon")))
for c in (3, 4):
    got = read(row("Lemona", c))
    ok("Lemona with its last letter %d columns covered is never Lemon" % c, got[0] != "Lemon", got)
    ok("... and isn't counted as a known item", got[1] is False, got)
# a name no longer item starts with keeps today's stray-mark cut: "Work Gloves" plus the pointer's tip still reads Work Gloves
def tip(m, end): m[3:11, end + 5:end + 8] = True     # 5 px after the name, like the pointer resting there
t = row("Work Gloves"); a = np.asarray(t)[..., 0] < 128; end = int(np.where(a[:20].any(axis=0))[0].max()) + 1
a2 = a.copy(); tip(a2, end); img = np.where(a2, 20, 235).astype(np.uint8)
got = read(Image.fromarray(np.stack([img] * 3, axis=2)))
ok("Work Gloves with the pointer's tip after it still reads Work Gloves", got == ("Work Gloves", True), got)
t = row("Lemona"); a = np.asarray(t)[..., 0] < 128; end = int(np.where(a[:20].any(axis=0))[0].max()) + 1
a2 = a.copy(); tip(a2, end); img = np.where(a2, 20, 235).astype(np.uint8)
got = read(Image.fromarray(np.stack([img] * 3, axis=2)))
ok("whole Lemona with the pointer's tip after it reads Lemona", got == ("Lemona", True), got)
# the text reader's stray-letter cut ("Star Earrings re" -> Star Earrings): never to a name a longer item starts with
st = getattr(fmparse, "strip_tail_item", None)
def strip_old(t):   # what read_shop_checked did inline before
    import re
    t2 = re.sub(r"(\s+\S{1,2})+\s*$", "", t.strip())
    n, k = fmparse.clean_item(t2) if t2 != t.strip() else (None, False)
    return n if k else None
st = st or strip_old
ok("text 'Star Earrings re' still gives Star Earrings", st("Star Earrings re") == "Star Earrings", st("Star Earrings re"))
for t in ("Lemon ai", "Lemon a", "Rib bo", "Blue Sneak er"):
    ok("text %r is not cut to a shorter item" % t, st(t) is None, st(t))
ml = getattr(fmparse, "maybe_longer", None)
ok("maybe_longer exists (the second reader's 'Lemon' when the first saw 'Lemon ai')", ml is not None)
if ml:
    ok("second reader Lemon, first reader 'Lemon ai': not taken", ml("Lemon ai", "Lemon"))
    ok("second reader Lemon, first reader 'Lemon': taken", not ml("Lemon", "Lemon"))
    ok("second reader Work Gloves, first reader 'Work Gloves re': taken", not ml("Work Gloves re", "Work Gloves"))
hl = getattr(fmparse, "has_longer", None)
ok("has_longer exists", hl is not None)
if hl:
    ok("Lemon has a longer item (Lemona)", hl("Lemon"))
    ok("Lemona doesn't", not hl("Lemona"))
    for s in ("Rib", "Blue Sneak", "Denim Overall", "Red Candy Cane", "Rainbow T"):
        ok("%s has a longer item" % s, hl(s))
    ok("Work Gloves has none", not hl("Work Gloves"))
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
