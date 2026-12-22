"""The shared look (tools/look.py) stays shared: every page that carries it is up to date, and white text on a filled
button stays readable (4.5:1) in the light and the dark theme."""
import os, re, sys
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "tools")); import look


def lum(h):
    h = h.lstrip("#"); h = "".join(c * 2 for c in h) if len(h) == 3 else h
    v = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    v = [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in v]
    return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]


def ratio(a, b):
    a, b = sorted((lum(a), lum(b)), reverse=True); return (a + .05) / (b + .05)


bad = []
for name, css in (("light", look.LIGHT), ("dark", look.DARK)):
    t = dict(re.findall(r"--([\w-]+):(#[0-9a-f]{3,6})", css))
    for ink, under in (("on-fill", "fill"), ("ink", "bg"), ("ink", "panel"), ("ink", "panel2"), ("muted", "bg"), ("muted", "panel"), ("muted", "panel2"),
                       ("accent", "panel"), ("accent", "panel2"), ("accent-ink", "soft"), ("up", "panel"), ("up", "up-soft"), ("down", "panel"),
                       ("down", "down-soft"), ("warn", "panel"), ("warn", "gold-soft"), ("gold-hi", "panel")):
        r = ratio(t[ink], t[under])
        if r < 4.5: bad.append(f"{name}: --{ink} on --{under} is {r:.2f}:1")
if bad: print("\n".join(bad)); sys.exit(1)
sys.exit(look.main(check=True))
