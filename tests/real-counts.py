"""Discord's deal job through the hours when the main feed starts to send how many a listing holds (Jan 2 2027). Until then its
rows say 1 and carry the whole stack's price, and the board's price is a stack's too. Made-up shops, no network.
Run: python3 tests/real-counts.py"""
import importlib.util, io, json, os, sys, tempfile, time, contextlib
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, ROOT + "/tools"); NOW = int(time.time()); fails = 0
spec = importlib.util.spec_from_file_location("dd", os.environ.get("DISCORD_PY") or ROOT + "/tools/discord.py"); D = importlib.util.module_from_spec(spec); spec.loader.exec_module(D); D.icon_url = lambda n: ""
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:500])); fails += 0 if c else 1
row = lambda s, i, p, q, ago, **k: dict({"s": s, "i": i, "p": p, "q": q, "t": NOW - ago, "r": "FM3", "c": 7}, **k)
def run(rows, board, who="Feed", tag="feed"):
    """what the job would post: {seller: (price, pieces, whole price, profit)}"""
    d = tempfile.mkdtemp(); sent = []
    json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(NOW)), "src": "watcher-shop", "who": who, "inbox": tag, "rows": rows}], open(d + "/inbox.json", "w"))
    json.dump({"at": NOW * 1000, "who": [{"name": "Feed", "club": 1, "sales": 900, "week": 900}, {"name": "Player", "sales": 900, "week": 900}], "rows": board}, open(d + "/summary.json", "w"))
    D.partner_names = lambda data: {"feed"}; D.hold.ask = lambda what, rows, *a: [{"ok": True, "start": NOW - 60} for _ in rows]
    D.post = lambda *a, **k: sent.append((a, k)) or True; D.PING_FLIP_MIN = 10**12
    with contextlib.redirect_stdout(io.StringIO()): D.job_deals(d, d + "/summary.json", d + "/deals.json")
    f = json.load(open(d + "/discord_dealfeed.json")) if os.path.exists(d + "/discord_dealfeed.json") else []
    return {x["s"]: (x["p"], x["q"], x.get("ask") or x["p"], x["flip"]) for x in f if x.get("item")}
def item(n, typ, nc): return dict({"item": n, "typ": typ, "kind": "sale", "basis": "24h", "salesN": 20, "conf": "high", "typWho": ["Other", "Feed"]}, **({"nc": 1} if nc else {}))
ORE, STAR = "Mithril Ore", "Ilbi Throwing Stars"
others = lambda each, q: [row("Shop%d" % k, ORE, each * q + k, q, 900) for k in range(2)]
# the board still holds the price of a stack of 3 (3,000,000)
new = [row("Stack", ORE, 2100000, 3, 60), row("Pair", ORE, 1900000, 2, 30)]
r = run(new + others(1000000, 3), [item(ORE, 3000000, 1)]); ok("a stack's price on the board, counted listings: nothing is a deal", r == {}, r)
r = run([row("Old", ORE, 2000000, 1, 60)] + [row("Shop%d" % k, ORE, 3000000 + k, 1, 900) for k in range(2)], [item(ORE, 3000000, 1)]); ok("while the feed sends no counts its deals are as before", r == {"Old": (2000000, 1, 2000000, 850000)}, r)
# the board's price is one piece's by now
r = run([row("Cheap", ORE, 1800000, 3, 60), row("Fair", ORE, 2950000, 3, 60)] + others(1000000, 3), [item(ORE, 1000000, 0)])
ok("a stack is held against the price of one, and its profit is the stack's", r == {"Cheap": (600000, 3, 1800000, 1050000)}, r)
r = run([row("One", ORE, 600000, 1, 90)] + others(1000000, 3), [item(ORE, 1000000, 0)]); ok("one piece counts once", r == {"One": (600000, 1, 600000, 350000)}, r)
r = run([row("Set", STAR, 2000000, 800, 60)] + [row("Shop%d" % k, STAR, 3000000 + k, 800, 900) for k in range(2)], [item(STAR, 3000000, 0)]); ok("a set of stars is one thing, not 800", r == {"Set": (2000000, 1, 2000000, 850000)}, r)
r = run([row("Stack", ORE, 2100000, 3, 60)] + others(1000000, 3), [item(ORE, 3000000, 1)], "Player", "play"); ok("the same for a player's count", r == {}, r)
print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
