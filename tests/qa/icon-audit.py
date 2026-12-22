#!/usr/bin/env python3
"""Item picture audit (UX directive section 11, Dec 22 2026, thread 02).

The rendered checks (tests/qa/journeys.cjs, group images) see the pictures a few screens draw. This reads every item
picture the site ships, so a bad file is found before any page shows it:
  1. every /i/<id>.png opens, is a PNG, has an alpha channel and a transparent corner (a game icon has no background
     square; an opaque corner means a screenshot crop or a re-encoded file got in)
  2. none is larger than MAX px a side (game item icons are about 32 px; the biggest real ones are under 50)
  3. every id in i/missing.json (items with no icon anywhere) is counted: those are drawn from a scanner's shop-window
     crop, which carries the slot background, so each one is a known "wrong background" risk and is listed by count
  4. no icon file is listed as missing, and no file is empty
Counts only; no item art is printed. Exit 1 when any rule fails (rule 3 is reported, never a failure on its own).

  python3 tests/qa/icon-audit.py [site root] [--json out.json]
  ICON_AUDIT_SELFTEST=1 python3 tests/qa/icon-audit.py   plants one fault per rule in a temporary copy and checks each is caught
"""
import json, os, struct, sys, tempfile, shutil, zlib

MAX = 64


def png_info(path):
    """(width, height, has_alpha, corner_alpha_min) read with the standard library only; None if not a readable PNG"""
    with open(path, "rb") as f:
        data = f.read()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    pos, ihdr, idat, plte, trns = 8, None, b"", None, None
    while pos + 8 <= len(data):
        ln, typ = struct.unpack(">I4s", data[pos:pos + 8]); body = data[pos + 8:pos + 8 + ln]; pos += 12 + ln
        if typ == b"IHDR": ihdr = struct.unpack(">IIBBBBB", body)
        elif typ == b"IDAT": idat += body
        elif typ == b"PLTE": plte = body
        elif typ == b"tRNS": trns = body
        elif typ == b"IEND": break
    if not ihdr:
        return None
    w, h, depth, ctype, _, _, interlace = ihdr
    has_alpha = ctype in (4, 6) or trns is not None
    if interlace or depth != 8 or ctype not in (2, 3, 6):
        return (w, h, has_alpha, None)   # unusual encoding: size is still known; the corner test is skipped, not guessed
    ch = {2: 3, 3: 1, 6: 4}[ctype]
    try:
        raw = zlib.decompress(idat)
    except zlib.error:
        return None
    stride, rows, prev, i = w * ch, [], bytearray(w * ch), 0
    for _ in range(h):
        ft = raw[i]; line = bytearray(raw[i + 1:i + 1 + stride]); i += 1 + stride
        for x in range(stride):
            a = line[x - ch] if x >= ch else 0; b = prev[x]; c = prev[x - ch] if x >= ch else 0
            if ft == 1: line[x] = (line[x] + a) & 255
            elif ft == 2: line[x] = (line[x] + b) & 255
            elif ft == 3: line[x] = (line[x] + ((a + b) >> 1)) & 255
            elif ft == 4:
                p = a + b - c; pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(line); prev = line

    def alpha(x, y):
        px = rows[y][x * ch:(x + 1) * ch]
        if ctype == 6: return px[3]
        if ctype == 3: return trns[px[0]] if trns and px[0] < len(trns) else 255
        return 255   # RGB without tRNS: opaque
    corner = min(alpha(0, 0), alpha(w - 1, 0), alpha(0, h - 1), alpha(w - 1, h - 1))
    return (w, h, has_alpha, corner)


def audit(root):
    idir = os.path.join(root, "i")
    files = sorted(f for f in os.listdir(idir) if f.endswith(".png"))
    try:
        missing = json.load(open(os.path.join(idir, "missing.json")))
    except Exception:
        missing = {}
    miss_ids = set(str(k) for k in (missing.keys() if isinstance(missing, dict) else missing))
    out = {"files": len(files), "unreadable": [], "empty": [], "no_alpha": [], "opaque_corner": [], "too_big": [], "listed_missing_but_present": [], "corner_not_checked": 0,
           "no_icon_items": len(miss_ids), "max": MAX}
    for f in files:
        p = os.path.join(idir, f)
        if os.path.getsize(p) == 0:
            out["empty"].append(f); continue
        info = png_info(p)
        if info is None:
            out["unreadable"].append(f); continue
        w, h, has_alpha, corner = info
        if w > MAX or h > MAX: out["too_big"].append(f)
        if not has_alpha: out["no_alpha"].append(f)
        if corner is None: out["corner_not_checked"] += 1
        elif corner > 0: out["opaque_corner"].append(f)
        if f[:-4] in miss_ids: out["listed_missing_but_present"].append(f)
    return out


def report(o):
    fails = []
    for k, what in (("unreadable", "not a readable PNG"), ("empty", "empty file"), ("no_alpha", "no transparency at all"), ("opaque_corner", "an opaque corner (a background square)"), ("too_big", "larger than %d px" % MAX), ("listed_missing_but_present", "listed as missing although the file exists")):
        n = len(o[k]); print(("ok   " if n == 0 else "FAIL ") + "%s: %d of %d icons%s" % (what, n, o["files"], (" e.g. " + ", ".join(o[k][:5])) if n else ""))
        if n: fails.append(k)
    print("info corner not checked (unusual encoding): %d" % o["corner_not_checked"])
    print("info items with no icon anywhere, drawn from a shop-window crop with its slot background: %d (i/missing.json)" % o["no_icon_items"])
    return fails


def selftest():
    """plant one fault per rule in a copy of a few icons and check each is caught for its own reason"""
    src = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
    ok = True
    good = sorted(f for f in os.listdir(os.path.join(src, "i")) if f.endswith(".png"))[:20]

    def png(w, h, rgba):
        raw = b"".join(b"\x00" + bytes(rgba) * w for _ in range(h))
        ch = lambda t, b: struct.pack(">I", len(b)) + t + b + struct.pack(">I", zlib.crc32(t + b) & 0xffffffff)
        return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b"")
    faults = {"opaque_corner": lambda d: open(os.path.join(d, "i", "9990001.png"), "wb").write(png(32, 32, (60, 60, 70, 255))),
              "too_big": lambda d: open(os.path.join(d, "i", "9990002.png"), "wb").write(png(76, 76, (0, 0, 0, 0))),
              "unreadable": lambda d: open(os.path.join(d, "i", "9990003.png"), "wb").write(b"GIF89a not a png"),
              "empty": lambda d: open(os.path.join(d, "i", "9990004.png"), "wb").close(),
              "listed_missing_but_present": lambda d: json.dump({good[0][:-4]: 1}, open(os.path.join(d, "i", "missing.json"), "w"))}
    base = None
    for name, plant in [("none", None)] + list(faults.items()):
        d = tempfile.mkdtemp(); os.makedirs(os.path.join(d, "i"))
        for f in good: shutil.copy(os.path.join(src, "i", f), os.path.join(d, "i", f))
        json.dump({}, open(os.path.join(d, "i", "missing.json"), "w"))
        if plant: plant(d)
        o = audit(d); shutil.rmtree(d)
        bad = [k for k in faults if o[k]]
        if plant is None:
            base = bad; good_ok = not bad; print(("ok   " if good_ok else "FAIL ") + "clean copy of %d real icons passes%s" % (len(good), "" if good_ok else ": " + ", ".join(bad))); ok &= good_ok
        else:
            caught = bad == [name]; print(("ok   " if caught else "FAIL ") + "planted %s is caught for that reason only (%s)" % (name, ", ".join(bad) or "nothing")); ok &= caught
    return ok


if __name__ == "__main__":
    if os.environ.get("ICON_AUDIT_SELFTEST"):
        sys.exit(0 if selftest() else 1)
    root = next((a for a in sys.argv[1:] if not a.startswith("--") and not a.endswith(".json")), os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
    o = audit(root); fails = report(o)
    if "--json" in sys.argv: json.dump(o, open(sys.argv[sys.argv.index("--json") + 1], "w"), indent=1)
    sys.exit(1 if fails else 0)
