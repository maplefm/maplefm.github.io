#!/usr/bin/env python3
"""The weekly recap names no risers or drops: its week-ago price mixed asking prices with sales, and clean with scrolled gear.
"Most mesos traded" stays, on the page, in its description and on its share picture; the kept weeks follow the same rule.

Run: python3 tests/recap-lists.py"""
import glob, json, os, re, subprocess, sys, tempfile
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); bad = []
def ok(name, good, extra=""): print(("ok   " if good else "FAIL ") + name + ("" if good else f" | {extra}")); good or bad.append(name)
OLD = re.compile(r"Biggest (?:risers|drops|fallers)|class=\"chg|(?:up|down) \d+%|8 or more sales|at least 8 sales|a week ago")
day, now = 86400000, 1798729200000   # a Thursday in Eastern time, so no dated copy
row = lambda n, typ, was, vol, s: {"item": n, "typ": typ, "n": 50, "kind": "sale", "basis": "24h", "salesN": s, "vol": vol, "cat": "Etc", "daily": [[now - 7 * day, was, 9], [now - day, typ, 9]]}
with tempfile.TemporaryDirectory() as t:
    json.dump({"at": now, "rows": [row("Red Potion", 200, 50, 9000, 41), row("Leaf", 20, 40, 8000, 33), row("Work Gloves", 3000, 1000, 70000, 12)]}, open(t + "/s.json", "w"))
    subprocess.run([sys.executable, os.path.join(ROOT, "tools/recap.py"), t + "/s.json", t, t + "/r.json"], check=True, stdout=subprocess.DEVNULL, env=dict(os.environ, HTTPS_PROXY="http://127.0.0.1:9"))
    p = open(t + "/recap/index.html", encoding="utf-8").read(); r = json.load(open(t + "/r.json"))
    ok("a tripled and a halved price: neither is named as a move", not OLD.search(p), OLD.findall(p)); ok("Most mesos traded: three rows, the most mesos first", re.findall(r"<td>(\d+)</td></tr>", p) == ["12", "41", "33"], p[-900:])
    ok("the share picture's file: the same items with their sales, and no moves", r.get("hot") == [{"item": "Work Gloves", "sold": 12}, {"item": "Red Potion", "sold": 41}, {"item": "Leaf", "sold": 33}] and not {"up", "down"} & set(r), r)
kept = sorted(glob.glob(os.path.join(ROOT, "recap", "20*", "index.html"))); left = [f[-27:] for f in kept + [os.path.join(ROOT, "recap/index.html")] if OLD.search(open(f, encoding="utf-8").read())]
ok(f"the {len(kept)} kept weeks and the newest page name no moves either, and still hold Most mesos traded", kept and not left and all("<h2>Most mesos traded</h2>" in open(f, encoding="utf-8").read() for f in kept), left)
print(f"\n{len(bad)} failed" if bad else "\nall ok"); sys.exit(bool(bad))
