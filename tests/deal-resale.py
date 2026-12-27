"""What a Mega Deal may say it earns (Dec 26 2026): 5% under typical, but never more than just under the cheapest other shop
or than what other sellers got in the last day. With neither known there is no estimate, and a deal without an estimate, or
without a profit left, is no Mega Deal: no post, not in the members' list. For equipment only copies of the same line count.
Made-up listings, nothing is posted. Then it plants faults in a copy.
Run: python3 tests/deal-resale.py            DISCORD_PY=<file> checks another copy of tools/discord.py"""
import importlib.util, json, os, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, ROOT + "/tools")
SRC = ROOT + "/tools/discord.py"; os.environ.pop("DISCORD_HOOKS", None); os.environ.pop("FAST_DOCS", None)
sp = importlib.util.spec_from_file_location("dr", os.environ.get("DISCORD_PY") or SRC); D = importlib.util.module_from_spec(sp); sp.loader.exec_module(D); D.icon_url = lambda n: ""
fails, NOW = 0, int(time.time())
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300])); fails += 0 if c else 1

# ---- the figure itself: bought at 100, typical 200, so 190 when nobody asks or got less
o = lambda *rows: {(s, p, so): NOW - 60 * m for s, p, so, m in rows}
r = lambda *rows, u=100: D.resale(200, u, "me", o(*rows), NOW)
sold = lambda *p: [("s%d" % k, x, True, 300) for k, x in enumerate(p)]
for what, got, want in (("nobody else at all: no estimate", r(), None), ("my own shop says nothing", r(("me", 200, False, 5), ("me", 150, True, 5)), None),
                        ("another shop asks the usual price", r(("a", 200, False, 5)), 190), ("another shop asks 150: just under that", r(("a", 150, False, 5), ("b", 180, False, 5)), 148.5),
                        ("a shop cheaper than this one is another deal, not a rival", r(("a", 90, False, 5)), None), ("an ask not seen for over 2 hours is no answer", r(("a", 150, False, 121)), None),
                        ("an ask that has sold since is none", r(("a", 150, False, 50), ("a", 150, True, 5)), None), ("two sellers' sales are too few", r(*sold(120, 120)), None),
                        ("three are enough, and a quarter took 120 or less", r(*sold(120, 120, 190, 200)), 120), ("dearer sales don't raise it", r(*sold(300, 300, 300)), 190),
                        ("one vote a seller, however many they sold", r(*(sold(190, 195, 200) + [("s0", p, True, 100) for p in (191, 189)] + [("z", p, True, 9) for p in (60, 61, 62, 63, 64)])), 190), ("the lower of the two counts", r(("a", 150, False, 5), *sold(130, 130, 130)), 130)):
    ok(what, got == want or got is not None and want is not None and abs(got - want) < 1e-6, (got, want))

# ---- the whole job
P, G = "Made Up Potion", "Made Up Gloves"
c2, c4 = {"ATT": 2, "SLOTS": 5, "UP": 0}, {"ATT": 4, "SLOTS": 5, "UP": 0}
GLOVE = {"item": G, "equip": True, "typ": 900000, "hb": {"ATT": 0}, "hl": [[900000, 5, 0, {"ATT": 2}, {"k": "0|0|ATT+2"}], [3000000, 5, 0, {"ATT": 4}, {"k": "0|0|ATT+4"}]],
         "rd": [{"s": "Seller", "p": 2000000, "q": 1, "t": NOW - 60, "typ": 3000000, "n": 9, "who": ["third", "brann"], "by": "bo", "grade": "clean, +4 ATT", "line": "0|0|ATT+4"}]}
def run(rows, item=P, state=None, who="brann", c=2):
    """one listing by Seller, with the other shops' rows: what was posted, what the list holds, why not"""
    d = state or tempfile.mkdtemp(); posts = []
    json.dump({"rows": [GLOVE if item == G else {"item": P, "typ": 100000, "kind": "sale", "salesN": 50, "basis": "24h", "typWho": ["third", "brann"]}], "who": [{"name": n, "sales": 500} for n in ("bo", "brann")]}, open(d + "/s.json", "w"))
    mine = {"s": "Seller", "i": item, "p": 2000000 if item == G else 50000, "q": 1, "t": NOW - 60, "r": "FM3", "c": c, **({"x": c4} if item == G else {})}
    D.scan_docs = lambda p: iter([("bo", {"src": "watcher-shop", "rows": [mine]}), (who, {"src": "watcher-shop", "rows": [dict({"i": item, "q": 1, "r": "FM5", "c": 9}, **x) for x in rows]})])
    D.post = lambda kind, **k: posts.append(k["embeds"][0]) or True
    D.job_deals(d, d + "/s.json", d + "/discord_deals.json")
    p = d + "/discord_dealfeed.json"; feed = [x for x in json.load(open(p)) if x.get("item")] if os.path.exists(p) else []
    return posts, feed, sorted(v[1] for v in json.load(open(d + "/discord_deals.json"))["deals_skip"].values()), d
row = lambda s, p, so=False, m=5, x=None: dict({"s": s, "p": p, "t": NOW - 60 * m}, **({"so": True} if so else {}), **({"x": x} if x else {}))
none = lambda v: not v[0] and not v[1]
v = run([row("Other", 100000)]); ok("others ask the usual price: posted with 45,000", len(v[0]) == 1 and "45,000" in v[0][0]["description"] and [x["flip"] for x in v[1]] == [45000], v[:3])
v = run([row("Other", 80000)]); ok("another shop asks 80,000: posted with 29,200, in the list too", len(v[0]) == 1 and "29,200" in v[0][0]["description"] and [x["flip"] for x in v[1]] == [29200], v[:3])
v = run([row("Other", 55000)]); ok("another shop asks 55,000: 4,450 is too little for a post, but it is in the list", not v[0] and [(x["flip"], x["ping"]) for x in v[1]] == [(4450, False)], v[:3])
v = run([row("Other", 50000)]); ok("another shop asks the same: no profit, no Mega Deal", none(v) and set(v[2]) == {"noprofit"}, v[:3])
v = run([]); ok("nobody else sells it and nobody sold it: no estimate, no Mega Deal", none(v) and v[2] == ["noest"], v[:3])
w = run([row("Other", 100000)], state=v[3]); ok("a minute later another shop turns up: posted then, once, and no longer counted as left out", len(w[0]) == 1 and w[2] == [] and not run([row("Other", 100000)], state=v[3])[0], w[:3])
v = run([row("Other", 100000, m=90), row("Other", 1000, m=5) | {"i": "Something Else"}]); ok("the other shop was read again without it: it says nothing", none(v) and v[2] == ["noest"], v[:3])
usual = row("Other", 100000)
v = run([usual, row("SelIer", 50000)]); ok("the same shop read with look-alike letters is no rival", [x["flip"] for x in v[1]] == [45000], v[:3])
v = run([usual, row("Se1lerr", 50000) | {"r": "FM3", "c": 2}]); ok("nor is the same price in the same room under nearly the same name", [x["flip"] for x in v[1]] == [45000], v[:3])
v = run([usual, row("Neighbour", 50000) | {"r": "FM3", "c": 2}]); ok("  a neighbour in that room at that price is a rival", none(v), v[:3])
v = run([usual, row("Se1lerr", 50000) | {"r": "FM3", "c": 3}]); ok("  and so is nearly the same name in another channel", none(v), v[:3])
v = run([usual, row("Se1lerr", 50000) | {"r": "FM3", "c": None}], c=None); ok("  or where no channel was read", none(v), v[:3])
v = run([usual, row("Rival", 50000)]); ok("  but another shop at that price is", none(v), v[:3])
v = run([row("Other", 50500)] + [row("S%d" % k, 51000, True) for k in range(3)], who="stranger"); ok("a scanner that may not call a deal can't take one away", none(v) and v[2] == ["noest"], v[:3])
v = run([usual | {"s": "Raised", "p": 55000, "t": NOW - 1800}, usual | {"s": "Raised"}]); ok("a rival who raised the price counts with the new one", [x["flip"] for x in v[1]] == [45000], v[:3])
v = run([usual | {"s": "Two", "p": 80000, "t": NOW - 420}, usual | {"s": "Two"}]); ok("two prices read within minutes in one shop both stand", [x["flip"] for x in v[1]] == [29200], v[:3])
v = run([usual, row("Odd", 60000) | {"spot": True}]); ok("a row marked doubtful says nothing", [x["flip"] for x in v[1]] == [45000], v[:3])
v = run([row("Other", 3000000, x=c4)], G); ok("gloves: another copy of the same line counts", len(v[0]) == 1 and [x["flip"] for x in v[1]] == [850000], v[:3])
v = run([row("Other", 2100000, x=c4), row("Low", 2010000, x=c2)], G); ok("gloves: the cheapest of the same line, not of another", [x["flip"] for x in v[1]] == [79000], v[:3])
v = run([row("Other", 2100000, x=c2), row("Bare", 2100000)], G); ok("gloves: only other lines and unread copies: no estimate, no Mega Deal", none(v) and v[2] == ["noest"], v[:3])

if not os.environ.get("DISCORD_PY"):
    src = open(SRC, encoding="utf-8").read(); T = tempfile.mkdtemp()
    def plant(a):
        name, x, y, want = a; f = os.path.join(T, "p%d.py" % abs(hash(name))); bad = src.replace(x, y); open(f, "w", encoding="utf-8").write(bad)
        q = subprocess.run([sys.executable, os.path.abspath(__file__)], env=dict(os.environ, DISCORD_PY=f, PYTHONPATH=ROOT + "/tools"), capture_output=True, text=True, timeout=120)
        return "planted: " + name, bad != src and "Traceback" not in q.stderr and any(l.startswith("FAIL") and want in l for l in q.stdout.split("\n")), (q.stdout[-200:], q.stderr[-200:])
    with ThreadPoolExecutor(4) as ex:
        for a in ex.map(plant, [("no estimate still counts", "if not asks and low is None: return None", "", "no estimate, no Mega Deal"), ("other asks ignored", "([min(asks) * 0.99] if asks else [])", "[]", "asks 80,000"),
                                ("other sales ignored", "([low] if low is not None else [])", "[]", "a quarter took 120"), ("any line counts", 'if len(fit) != 1 or fit[0][4].get("k") != line: continue', "pass", "only other lines"),
                                ("old asks count", "now - t <= 7200 and ", "", "over 2 hours"), ("a shop read again still counts", "self.last[c[0]] - v[0] <= 3900 and ", "", "read again without it"), ("own shop counts", "if sl == s or p <= 0: continue", "", "my own shop"), ("letters aren't folded", '.replace("l", "i")', "", "look-alike letters"), ("any scanner counts", "if exact or str(who).lower() in trust: others.add(r)", "others.add(r)", "can't take one away"),
                                ("an old price stands", " and read[c[0]] - v[0] <= 300", "", "raised the price"), ("the same place counts", "if not same(c, at)", "", "same price in the same room"), ("any name there is the same copy", ">= 0.7", ">= 0", "a neighbour in that room"), ("a missing channel is a place", "all(place)", "place[0]", "no channel was read"), ("doubtful rows count", ' or r.get("spot") or not r.get("s")', ' or not r.get("s")', "marked doubtful")]): ok(*a)
print("FAILED" if fails else "all passed"); sys.exit(1 if fails else 0)
