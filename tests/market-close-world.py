"""The market close and the price of the day count Windia's sales only, so their titles say Windia. Made-up numbers, nothing
leaves this machine. python3 tests/market-close-world.py   (TOOLS=<folder> checks another copy of tools/)"""
import json, os, sys, tempfile
TOOLS = os.environ.get("TOOLS") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools")
sys.path.insert(0, TOOLS); os.environ.pop("DISCORD_WORLD", None)
import discord as D
bad = 0
def ok(what, good, seen=""):
    global bad
    print(("ok   " if good else "FAIL ") + what + ("" if good else f" | {seen}")); bad += not good

sent = []
def fake(kind, content=None, embeds=None, **k): sent.append((kind, embeds[0])); return True
D.post = fake; D.icon_url = lambda *_: None
tmp = tempfile.mkdtemp(); path = lambda n: os.path.join(tmp, n)
def write(n, x): json.dump(x, open(path(n), "w")); return path(n)

rep = {"day": "2026-12-24", "market": {"rose": 5, "fell": 3}, "stats": {"sales": 1234, "volume": 5e8, "listings": 4321, "items": 90},
       "gainers": [{"item": "Work Gloves", "chg": 0.2}], "losers": [], "biggest_sale": {"item": "Made Up Hat", "price": 9000000}}
D.job_report(write("r.json", rep), path("s.json")); t = sent[-1][1]["title"]
ok("the market close names Windia, and the day in words", t == "Windia market close · Thu,\u00a0Dec\u00a024", t)
ok("its numbers and link are as before", "1,234" in json.dumps(sent[-1][1]["fields"]) and "/report.html" in sent[-1][1]["url"], sent[-1][1])
n = len(sent); D.job_report(path("r.json"), path("s.json")); ok("still once a day", len(sent) == n)
D.job_report(write("r2.json", {**rep, "day": "2027-01-03"}), path("s.json")); ok("a day with one digit", sent[-1][1]["title"].endswith("· Sun,\u00a0Jan\u00a03"), sent[-1][1]["title"])
row = {"item": "Made Up Hat", "kind": "sale", "salesN": 40, "typ": 500000, "lo": 400000, "hi": 600000, "daily": [[i, 500000, 9] for i in range(9)]}
D.firm = lambda r: True; n = len(sent)
D.job_potd(write("b.json", {"rows": [row]}), path("p.json")); t = sent[-1][1]["title"] if len(sent) > n else "nothing sent"
ok("the price of the day names Windia too", t == "Windia price of the day · Made Up Hat", t)
print("all passed" if not bad else f"{bad} FAILED"); sys.exit(1 if bad else 0)
