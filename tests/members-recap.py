"""The Sunday recap for members: the best deals caught, without risers and fallers while those are off; once a week; and no
post at all when there is nothing to say. Synthetic items only."""
import json, os, sys, tempfile, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import discord as dc
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)[:300]))
    if not cond: fails.append(name)
t = tempfile.mkdtemp(); f = lambda n, j: (json.dump(j, open(os.path.join(t, n), "w")), os.path.join(t, n))[1]
now = int(time.time()); days = lambda v: [[(now - 86400 * (len(v) - k)) * 1000, p] for k, p in enumerate(v)]
item = lambda n, v: {"item": n, "kind": "sale", "typ": v[-1], "salesN": 30, "conf": "watched", "daily": days(v)}
board = f("s.json", {"rows": [item("Pan Lid", [2, 1500, 1200, 1500]), item("Cromi", [900, 800, 700, 500])]})
feed = f("f.json", [{"item": "Maple Syrup", "p": 1000, "off": .5, "flip": 900, "t": now - 3600}])
sent = []; dc.post = lambda kind, content=None, embeds=None, **k: sent.append((kind, embeds[0])) or True
names = lambda: [x["name"] for x in sent[-1][1]["fields"]]
st = f("a.json", {}); dc.job_members(board, feed, st)
ok("one recap, to the members' channel", len(sent) == 1 and sent[0][0] == "mega_deals", sent)
ok("only the best deals caught", names() == ["Best deals caught"] and "Maple Syrup" in str(sent[-1]) and "Pan Lid" not in str(sent[-1]) and "Cromi" not in str(sent[-1]), sent[-1])
ok("it doesn't speak of prices it no longer shows", "Typical prices" not in sent[-1][1]["description"] and sent[-1][1]["description"].startswith("Every listing"), sent[-1][1]["description"])
dc.job_members(board, feed, st); ok("once a week", len(sent) == 1, len(sent))
dc.job_members(board, f("none.json", []), f("b.json", {})); ok("no deals: no empty post", len(sent) == 1, len(sent))
off = sent[0][1]; dc.MEMBERS_MOVERS = True; dc.job_members(board, feed, f("c.json", {})); on = sent[-1][1]
ok("switched on they are listed, and the rest is the same", names() == ["Rising", "Falling", "Best deals caught"] and on["fields"][-1:] == off["fields"] and {k: v for k, v in on.items() if k not in ("fields", "description")} == {k: v for k, v in off.items() if k not in ("fields", "description")}, on)
ok("with them on the words are as before", on["description"] == "Typical prices over the last 7 days from watched sales. " + off["description"], on["description"])
sys.exit(1 if fails else 0)
