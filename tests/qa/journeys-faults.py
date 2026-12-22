#!/usr/bin/env python3
"""Planted faults for tests/qa/journeys.cjs (UX directive section 11, Dec 22 2026, thread 02).

Each fault is put into a copy of one site file (SITE_OVERLAY: the checkout itself is never edited). The journeys are
then run on the faulted site, and the fault is CAUGHT only when:
  - the named check passed on the clean site in the same run (so the check is able to pass), and
  - it fails on the faulted site, as a failure, not as "could not run" (a crash is never a catch).
The original defects (Sold, Mega Deals sorting, Heavenpiercer's crop, phone columns) are caught on the unchanged code
itself: tests/qa/journeys-known.json lists them and the clean run shows each failing. Faults here cover the checks
that pass today, so a check that has quietly stopped looking is found.

  QA_ENGINE=chromium NODE_PATH=$(npm root -g) python3 tests/qa/journeys-faults.py
"""
import json, os, re, shutil, subprocess, sys, tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
J = os.path.join(ROOT, "tests", "qa", "journeys.cjs")


def css_add(rule):
    def plant(d):
        src = os.path.join(ROOT, "assets", "board.min.css"); dst = os.path.join(d, "assets", "board.min.css")
        os.makedirs(os.path.dirname(dst), exist_ok=True); open(dst, "w").write(open(src).read() + "\n" + rule + "\n")
    return plant


def html_add(snippet, page="index.html"):
    def plant(d):
        src = os.path.join(ROOT, page); dst = os.path.join(d, page)
        os.makedirs(os.path.dirname(dst), exist_ok=True); open(dst, "w").write(open(src).read().replace("</body>", snippet + "</body>", 1))
    return plant


def js_replace(old, new):
    def plant(d):
        src = os.path.join(ROOT, "assets", "board.min.js"); dst = os.path.join(d, "assets", "board.min.js"); t = open(src).read()
        if old not in t: raise SystemExit("fault text not found in board.min.js: " + old)
        os.makedirs(os.path.dirname(dst), exist_ok=True); open(dst, "w").write(t.replace(old, new))
    return plant


def opaque_icon(item_id):
    import struct, zlib
    def plant(d):
        raw = b"".join(b"\x00" + bytes((60, 64, 72, 255)) * 32 for _ in range(32))
        ch = lambda t, b: struct.pack(">I", len(b)) + t + b + struct.pack(">I", zlib.crc32(t + b) & 0xffffffff)
        os.makedirs(os.path.join(d, "i"), exist_ok=True)
        open(os.path.join(d, "i", "%s.png" % item_id), "wb").write(b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", 32, 32, 8, 6, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw)) + ch(b"IEND", b""))
    return plant


# (name, plant, group, view, check that must go from pass to fail)
FAULTS = [
    ("page wider than the screen", css_add("body::after{content:'';display:block;width:1600px;height:1px}"), "layout", "desktop", "layout.board.no-sideways-page-scroll@desktop"),
    ("a fixed panel over the top of the screen", html_add('<div style="position:fixed;left:0;right:0;top:0;height:70vh;z-index:2147483647;background:rgba(0,0,0,.01)"></div>'), "layout", "desktop", "layout.board.no-control-covered@desktop"),
    ("tables pushed into a sideways scroller", css_add("#deals-view .tbox table{min-width:2400px}"), "layout", "desktop", "layout.deals.nothing-hidden-in-inner-scroller@desktop"),
    ("controls past the right edge", css_add(".tabs{overflow:visible!important}.tabs #tab-prices{margin-left:calc(100vw - 90px)!important}"), "layout", "desktop", "layout.board.no-control-cut-off@desktop"),
    ("row icons drawn at 80 px", css_add("tr img,li img,.li img{width:80px!important;height:80px!important;max-width:none!important;max-height:none!important}"), "images", "desktop", "images.mega.row-icons-at-most-48px@desktop", {"QA_CROPS": ","}),
    ("an icon with an opaque background square", opaque_icon(2070005), "images", "desktop", "images.card.no-opaque-background@desktop"),
    ("'undefined' shown to a player", html_add('<script>addEventListener("load",function(){var p=document.createElement("p");p.textContent="Cheapest: undefined mesos";document.body.prepend(p)})</script>'), "text", "desktop", "text.board.no-broken-values-shown@desktop"),
    ("a script error on the board", html_add('<script>setTimeout(function(){throw new Error("planted fault")},50)</script>'), "layout", "desktop", "text.board.no-script-errors@desktop"),
    ("Sold report sent to the wrong address", js_replace('"/gone"', '"/gone-planted"'), "sold", "desktop", "sold.ok.request-sent@desktop"),
]


def run(overlay, group, view, extra=None):
    # extra: settings for this fault's clean and faulted runs alike (e.g. no shop-window crops, so the Mega Deals
    # rows start clean and the only oversized icon is the planted one)
    out = tempfile.mktemp(suffix=".json"); env = dict(os.environ, QA_ONLY=group, QA_VIEWS=view, **(extra or {}))
    if overlay: env["SITE_OVERLAY"] = overlay
    else: env.pop("SITE_OVERLAY", None)
    p = subprocess.run(["node", J, "--json", out], cwd=ROOT, env=env, capture_output=True, text=True, timeout=1800)
    try: res = json.load(open(out))["results"]
    except Exception: return None, p.stdout[-2000:] + p.stderr[-1000:]
    return {r["id"] + "@" + r["view"]: r for r in res}, ""


def main():
    only = [x for x in os.environ.get("FAULTS_ONLY", "").split(",") if x]
    faults = [f for f in FAULTS if f[4] and (not only or any(o in f[0] for o in only))]
    base = {}
    ex = lambda f: f[5] if len(f) > 5 else {}
    for g, v, e in sorted(set((f[2], f[3], json.dumps(ex(f), sort_keys=True)) for f in faults)):
        r, err = run(None, g, v, json.loads(e))
        if r is None: print("ERROR clean run of %s@%s could not run: %s" % (g, v, err)); sys.exit(1)
        base[(g, v, e)] = r
    caught = 0
    for f in faults:
        name, plant, g, v, target = f[:5]; e = ex(f)
        b = base[(g, v, json.dumps(e, sort_keys=True))].get(target)
        if not b or not b["pass"]:
            print("SKIP  %s: %s does not pass on the clean site, so it can't show a catch" % (name, target)); continue
        d = tempfile.mkdtemp()
        try:
            plant(d); r, err = run(d, g, v, e)
        finally:
            shutil.rmtree(d, ignore_errors=True)
        x = (r or {}).get(target)
        if x is None: print("FAIL  %s: %s did not report (%s)" % (name, target, err[-300:].replace("\n", " "))); continue
        if x["error"]: print("FAIL  %s: %s could not run on the faulted site (a crash is not a catch): %s" % (name, target, x["note"][:200])); continue
        if x["pass"]: print("FAIL  %s: %s still passes; the check missed the fault" % (name, target)); continue
        caught += 1; print("ok    %s: %s fails for it | %s" % (name, target, x["note"][:160]))
    print("journeys faults: %d of %d planted faults caught" % (caught, len(faults)))
    sys.exit(0 if caught == len(faults) else 1)


if __name__ == "__main__":
    main()
