"""Build the board's minified files and stamp index.html with their hashes, so browsers fetch a fresh copy the
moment either changes. Edit assets/board.css and assets/board.js (the readable sources), then run:
    python tools/bust.py
It writes assets/board.min.css and assets/board.min.js with esbuild (npx); without it, plain copies are used."""
import hashlib, os, re, subprocess, shutil
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
A = os.path.join(R, "assets")
# the members' head start policy is written once, in worker/src/hold.js; the board carries a copy of its core
_hs = open(os.path.join(R, "worker", "src", "hold.js"), encoding="utf-8").read()
_core = _hs[_hs.index("/* HOLD CORE"):_hs.index("/* END HOLD CORE */")]
_bp = os.path.join(A, "board.js"); _bs = open(_bp, encoding="utf-8").read()
_i, _j = _bs.index("/* HOLD CORE"), _bs.index("/* END HOLD CORE */")
if _bs[_i:_j] != _core: open(_bp, "w", encoding="utf-8").write(_bs[:_i] + _core + _bs[_j:])
# the stat search loads on demand from board.js: stamp its hash there first, so a change reaches browsers at once
_adv = os.path.join(A, "advsearch.js")
if os.path.exists(_adv):
    _h = hashlib.md5(open(_adv, "rb").read()).hexdigest()[:8]
    _bp = os.path.join(A, "board.js"); _bs = open(_bp, encoding="utf-8").read()
    _bs2 = re.sub(r'var ADVV = "[^"]*"', 'var ADVV = "' + _h + '"', _bs, count=1)
    if _bs2 != _bs: open(_bp, "w", encoding="utf-8").write(_bs2)
# the equipment view loads on demand too, with its rules and registry: one hash over all four, stamped as EQV
_eq = [os.path.join(A, "equip-view.js"), os.path.join(A, "equip-evidence.js"), os.path.join(A, "equip-registry.js"), os.path.join(R, "data", "equip-registry.json")]
if all(os.path.exists(f) for f in _eq):
    _m = hashlib.md5()
    for f in _eq: _m.update(open(f, "rb").read())
    _bp = os.path.join(A, "board.js"); _bs = open(_bp, encoding="utf-8").read()
    _bs2 = re.sub(r'var EQV = "[^"]*"', 'var EQV = "' + _m.hexdigest()[:8] + '"', _bs, count=1)
    if _bs2 != _bs: open(_bp, "w", encoding="utf-8").write(_bs2)
# the B1 equipment card candidate (?equip=b1) and what it loads: one hash, stamped as B1V
_b1 = [os.path.join(A, "equip-b1.js"), os.path.join(A, "equip-b1.css"), os.path.join(A, "equip-roll.js"), os.path.join(R, "data", "equip-rolls.public.json")]
if all(os.path.exists(f) for f in _b1):
    _m = hashlib.md5()
    for f in _b1: _m.update(open(f, "rb").read())
    _bp = os.path.join(A, "board.js"); _bs = open(_bp, encoding="utf-8").read()
    _bs2 = re.sub(r'var B1V = "[^"]*"', 'var B1V = "' + _m.hexdigest()[:8] + '"', _bs, count=1)
    if _bs2 != _bs: open(_bp, "w", encoding="utf-8").write(_bs2)
# the deals list (Mega Deals and Best deals) loads the first time a deals tab opens: one hash over both files, as DLV
_dl = [os.path.join(A, "deals.js"), os.path.join(A, "deals.css")]
if all(os.path.exists(f) for f in _dl):
    _m = hashlib.md5()
    for f in _dl: _m.update(open(f, "rb").read())
    _bp = os.path.join(A, "board.js"); _bs = open(_bp, encoding="utf-8").read()
    _bs2 = re.sub(r'var DLV = "[^"]*"', 'var DLV = "' + _m.hexdigest()[:8] + '"', _bs, count=1)
    if _bs2 != _bs: open(_bp, "w", encoding="utf-8").write(_bs2)
for src, dst, loader in (("board.js", "board.min.js", "js"), ("board.css", "board.min.css", "css")):
    s, d = os.path.join(A, src), os.path.join(A, dst)
    try:
        subprocess.run(["npx", "-y", "esbuild@0.24.0", s, "--minify", "--log-level=error", "--target=es2017" if loader == "js" else "--target=chrome80,safari13", "--outfile=" + d], check=True, timeout=120)
    except Exception as e:
        print("esbuild unavailable, using a plain copy:", e); shutil.copyfile(s, d)
p = os.path.join(R, "index.html"); s = open(p, encoding="utf-8").read()
for f in ("board.min.css", "board.min.js"):
    h = hashlib.md5(open(os.path.join(A, f), "rb").read()).hexdigest()[:8]
    s = re.sub(r"/assets/board(?:\.min)?\." + f.split(".")[-1] + r"\?v=[0-9a-f]+", f"/assets/{f}?v={h}", s)
for f in ("front.css", "front.js"):   # the front page's own two files, served as written
    h = hashlib.md5(open(os.path.join(A, f), "rb").read()).hexdigest()[:8]
    s = re.sub(r"/assets/" + re.escape(f) + r"\?v=[0-9a-f]+", f"/assets/{f}?v={h}", s)
open(p, "w", encoding="utf-8").write(s); print("built and stamped")
