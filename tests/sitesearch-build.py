"""The search index keeps each world's price apart: Windia's in its place, Zenith's added only when Zenith has a sure price of
its own (Dec 24 2026). Made-up rows. Run: python3 tests/sitesearch-build.py"""
import json, os, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import sitesearch

row = lambda item, typ, sales, sure=True: {"item": item, "typ": typ, "salesN": sales, "sure": sure}
windia = [row("Both", 850, 40), row("Windia only", 5100, 12), row("Unsure there", 700, 5), row("Unsure here", 900, 2, False)]
zenith = [row("Both", 3200, 7), row("Zenith only", 6400, 9), row("Unsure there", 99, 1, False), row("Unsure here", 450, 8)]
names = {"Both": "both", "Windia only": "wo", "Zenith only": "zo", "Unsure there": "ut", "Unsure here": "uh", "Never sold": "ns"}
want = {"Both": [850, 40, 3200, 7], "Windia only": [5100, 12], "Zenith only": [0, 0, 6400, 9], "Unsure there": [700, 5], "Unsure here": [0, 0, 450, 8], "Never sold": [0, 0]}
with tempfile.TemporaryDirectory() as out:
    for s in names.values():
        os.makedirs(os.path.join(out, "item", s)); open(os.path.join(out, "item", s, "index.html"), "w").close()
    got = {x[0]: x[6:] for x in json.load(open(sitesearch.build(out, {}, {}, windia, names, {}, {}, {}, lambda r: r["sure"], zrows=zenith), encoding="utf-8"))["i"]}
bad = {n: (got.get(n), want[n]) for n in want if got.get(n) != want[n]}
print("FAIL " + str(bad) if bad else "ok: each world's price stands apart")
sys.exit(1 if bad else 0)
