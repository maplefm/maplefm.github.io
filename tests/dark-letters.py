"""Letters on the lavender of the dark theme can be read (Dec 2026). White on it measured 2.3 to 2.7 to 1; 4.5 is needed.
A filled button takes its letters from --onacc: white in the light theme, dark where a dark palette sets it.
The front page, the Player Market and the scanner pages have palettes of their own and aren't checked here."""
import os, re, sys
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); bad = []
FILES = ["tools/itempages.py", "tools/worldpages.py", "assets/pages.css", "assets/nav.css", "map.html", "shop.html", "streamers.html", "quests.html", "404.html"]
def lum(h):
    f = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]; f = [v / 12.92 if v <= .03928 else ((v + .055) / 1.055) ** 2.4 for v in f]
    return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]
def ratio(a, b): a, b = sorted((lum(a), lum(b))); return (b + .05) / (a + .05)
for p in FILES:
    s = open(os.path.join(R, p), encoding="utf-8").read()
    for r in re.findall(r"[^{}]*\{[^{}]*\}", s):
        if re.search(r"background:\s*var\(--accent(,#\w+)?\)(!important)?\s*[;}]", r) and re.search(r"(?<![-\w])color:\s*(#fff(fff)?|white)(?!\w)", r): bad.append(p + ": white letters on --accent: " + r.strip()[:90])
    for r in re.findall(r"[^{}]*:hover[^{}]*\{[^{}]*\}", s):   # under the mouse a link kept its lavender letters and got a white ground
        if re.search(r"^\s*main \.card a[^{]*:hover", r) and "#fff" in r.replace("var(--hov,#fff)", ""): bad.append(p + ": white behind lavender letters: " + r.strip()[:90])
    for m in re.finditer(r"\{([^{}]*--accent:(#[0-9a-f]{6})[^{}]*)\}", s):
        v = dict(re.findall(r"(--\w+):(#[0-9a-f]{6})\b", m[1])); ground = v.get("--bg", "#ffffff")
        if lum(ground) > .2: continue   # a light palette: white letters stay
        if "--onacc" not in v: bad.append(p + ": a dark palette without --onacc"); continue
        pairs = [("--onacc", "--accent")] + [("--accent", "--hov")] * ("--hov" in v) + [(a, b) for a in ("--ink", "--muted", "--accent", "--oldp") for b in ("--panel2", "--soft", "--card", "--panel") if a in v and b in v]
        for a, b in pairs:
            if ratio(v[a], v[b]) < 4.5: bad.append("%s: %s on %s is %.1f to 1" % (p, a, b, ratio(v[a], v[b])))
w = open(os.path.join(R, "tools/worldpages.py"), encoding="utf-8").read()
if not re.search(r"prefers-color-scheme:dark\)\{\.tile\{background:var\(--panel2\)", w): bad.append("tools/worldpages.py: the tiles of the quest, training and guide pages stay white in the dark theme")
if "#8a5a00\"" in open(os.path.join(R, "assets/fmprice.js"), encoding="utf-8").read(): bad.append("assets/fmprice.js: the note about old prices has one colour for both themes")
for p in ["quests.html", "map.html", "shop.html", "tools/itempages.py", "tools/worldpages.py"]:   # the browser's own grey for the hint in an empty box is 3.3 to 4.2 to 1 here
    if not re.search(r"::placeholder\{color:var\(--muted\);opacity:1\}", open(os.path.join(R, p), encoding="utf-8").read()): bad.append(p + ": the hint in an empty box has the browser's own grey")
m = open(os.path.join(R, "map.html"), encoding="utf-8").read()
for c in re.findall(r"\.tw-sp em(?:\.h\d)?\{[^}]*?background:([^;}]+)", m):   # white numbers on the monster pictures, the same ground in both themes
    if not re.match(r"#[0-9a-f]{6}$", c) or ratio("#ffffff", c) < 4.5: bad.append("map.html: white numbers on " + c)
for p in ["quests.html", "map.html", "shop.html", "streamers.html", "404.html", "assets/pages.css"]:   # the keyboard's ring: Safari's own blue is 1.8 to 2.4 to 1 here
    if ":where(:focus-visible){outline:3px solid var(--accent,#6d3fd1)" not in open(os.path.join(R, p), encoding="utf-8").read(): bad.append(p + ": no ring of its own for the keyboard")
for b in bad: print("FAIL " + b)
print("%d FAILED" % len(bad) if bad else "ok   letters on the dark theme's lavender, %d files" % len(FILES)); sys.exit(bool(bad))
