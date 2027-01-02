"""/windia/ and /zenith/ carry no "Rising over 1 day" and "Falling over 1 day" while those are off, built or published, and nothing
else on them changes with the switch. Synthetic prices only."""
import os, re, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import itempages as ip
bad = 0
def ok(t, c, note=""):
    global bad; bad += not c; print(("ok   " if c else "FAIL ") + t + ("" if c else " | " + str(note)[:200]))
rows = [{"item": "Sample %d" % k, "kind": "sale", "typ": 1000 * k, "lo": 900 * k, "hi": 1100 * k, "n": 20, "salesN": 50, "conf": "watched", "vol": 10 ** 6 - k,
         "check": None, "flags": [], "daily": [], "mv": [[.4, -.4, .01][k % 3], None, None]} for k in range(1, 31)]
ids = {r["item"]: 2000000 + k for k, r in enumerate(rows)}
LISTS = re.compile(r'<h2>(?:Rising|Falling) over 1 day in \w+</h2><table class="rows wh">.*?</table>', re.S)
for w in ("Windia", "Zenith"):
    got = {}
    for on in (False, True):
        ip.WORLD_MOVERS = on; d = tempfile.mkdtemp(); ip.world_hub(d, w, {"rows": rows, "kpi": {"sales": 1500}}, ids, {}, "January 1, 2027", [])
        got[on] = open(os.path.join(d, w.lower(), "index.html"), encoding="utf-8").read()
    ok(w + ": no rising or falling list, and every priced item is still there", not re.search("<h2>(?:Rising|Falling)", got[False]) and got[False].count("<tr><td>") == 30, got[False].count("<tr><td>"))
    ok(w + ": switched on both are back, and the rest of the page is the same", len(LISTS.findall(got[True])) == 2 and LISTS.sub("", got[True]) == got[False])
    live = open(os.path.join(ROOT, w.lower(), "index.html"), encoding="utf-8").read()
    ok(w + ": the published page has neither list", not LISTS.search(live) and live.count("<tr><td>") >= 20, LISTS.findall(live)[:1])
sys.exit(1 if bad else 0)
