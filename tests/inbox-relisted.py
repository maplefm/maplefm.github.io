"""A sale stays a sale when the slot is for sale again: the store keeps one row per listing, the newest look at it, so a
relisted slot used to take the sale (and another scanner's confirmation of it) away. Made-up rows only.
Run: python3 tests/inbox-relisted.py [--faults]"""
import base64, contextlib, copy, datetime, io, json, os, shutil, subprocess, sys, tempfile, types, zlib
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
TOOLS = os.environ.get("TOOLS_DIR") or os.path.join(ROOT, "tools")
sys.path.insert(0, TOOLS)
import inbox, credits
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails.append(n)

now = datetime.datetime.now(datetime.timezone.utc)
base = now.replace(hour=12, minute=0, second=0, microsecond=0) - datetime.timedelta(days=1); T = int(base.timestamp())   # noon UTC yesterday
DAY = base.date().isoformat(); KEY = DAY + "|watcher-shop"
def row(t, so, s="Mira", i="Red Potion", p=50000, **x): return dict({"s": s, "i": i, "p": p, "q": 1, "t": T + t}, **({"so": True} if so else {}), **x)
FEED, ANNA, BEN = "f" * 16, "a" * 16, "b" * 16                                 # the big feed (paid elsewhere), two players
H = {"feed": inbox.hid(FEED), "anna": inbox.hid(ANNA), "ben": inbox.hid(BEN)}
SEQ, CLOCK = [0], [0]
class At(datetime.datetime):          # the pump's clock: every pass runs half a minute after its newest post arrived
    @classmethod
    def now(cls, tz=None): return cls.fromtimestamp(CLOCK[0], tz)
inbox.datetime = types.SimpleNamespace(datetime=At, date=datetime.date, timedelta=datetime.timedelta, timezone=datetime.timezone)
def post(sid, rows, arr=None):
    """One upload as the server stored it. arr: seconds after noon it arrived (a minute after its newest row unless said)."""
    last = max(r["t"] for r in rows); got = last + 60 if arr is None else T + arr; SEQ[0] += 1
    iso = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat()
    z = base64.b64encode(zlib.compress(json.dumps([{"src": "watcher-shop", "at": iso(last), "rows": rows}]).encode())).decode()
    return [iso(got), json.dumps({"v": 2, "id": sid, "seq": got * 1000 + SEQ[0], "k": 0, "n": 1, "z": z, "nm": sid[0] * 5, "ver": "2026.12.3.1"})]
def run(*passes, redo=("feed",), st=None):
    """Each pass is a list of posts; returns the store after the last one."""
    CLOCK[0] = CLOCK[0] if st else 0; st = st or {"slots0_cleaned": 1, "sales_first": 1, "simple1_rebuilt": [H[n] for n in redo], "ids": {}}
    with contextlib.redirect_stdout(io.StringIO()):
        for p in passes:
            CLOCK[0] = max([CLOCK[0]] + [datetime.datetime.fromisoformat(x[0]).timestamp() + 30 for x in p]); st = inbox.merge(st, p)
    return st
def rows(st, who): return list(st["ids"][H[who]]["docs"][KEY]["rows"].values())
def files(st, d):
    st = copy.deepcopy(st)
    for w, f in ((None, "inbox"), ("Zenith", "inbox-zenith")): json.dump(inbox.publish(st, w), open("%s/%s.json" % (d, f), "w"))
    json.dump([x for w in (None, "Zenith") for x in getattr(inbox, "AGAIN", {}).get(w, [])], open(d + "/relisted.json", "w"))
def sales(st, stream=()):
    """What credits.py credits: (scanner, was the sale confirmed), one per credited sale."""
    d = tempfile.mkdtemp(); files(st, d); credits.UNPAID.clear()
    if stream: json.dump([{"src": "stream", "by": "somestream", "at": datetime.datetime.fromtimestamp(T + 900, datetime.timezone.utc).isoformat(), "rows": list(stream)}], open(d + "/streams.json", "w"))
    credits.UNPAID.add(H["feed"][:4])
    got = credits.credits(credits.observations(d), 0, T + 9 * 86400); shutil.rmtree(d)
    tag = {h[:4]: n for n, h in H.items()}
    return sorted((tag[credits.TAGS[w]], bool(sure)) for t, w, s, p, others, sure, wit, cold in got)
anna = lambda t=300, **k: post(ANNA, [row(t, True, **k)])
YES, NO = [("anna", True)], [("anna", False)]

# 1. the feed sees a sale, then the slot for sale again: the other scanner's sale stays confirmed
ok("the feed saw it sold too: confirmed", sales(run([post(FEED, [row(0, True)]), anna()])) == YES)
st = run([post(FEED, [row(0, True)])], [anna()], [post(FEED, [row(600, False)])])
ok("sold, then for sale again: still confirmed", sales(st) == YES, sales(st))
ok("the store keeps the newer look, and when it was seen sold", [(r["t"] - T, r.get("so"), r.get("st")) for r in rows(st, "feed")] == [(600, None, T)], rows(st, "feed"))
ok("and after any number of later looks", sales(run([post(FEED, [row(1200, False)])], [post(FEED, [row(1800, False)])], st=copy.deepcopy(st))) == YES)
for name, a in (("sold first", [row(0, True, _o=0), row(0, False, _o=0)]), ("for sale first", [row(0, False, _o=0), row(0, True, _o=0)])):
    ok("two copies in one second, one sold, " + name, sales(run([post(FEED, a), anna()])) == YES)
st = run([post(FEED, [row(600, False)])], [post(FEED, [row(0, True)], arr=700)], [anna()])
ok("the sold look arrives after the newer one", sales(st) == YES and [r.get("st") for r in rows(st, "feed")] == [T], rows(st, "feed"))
ok("in Zenith too", sales(run([post(FEED, [row(0, True, w="Zenith")])], [anna(w="Zenith")], [post(FEED, [row(600, False, w="Zenith")])])) == YES)
ok("two players: the first who saw it sold keeps the sale, confirmed", sales(run([post(BEN, [row(0, True)])], [anna()], [post(BEN, [row(600, False)])])) == [("ben", True)])
# 2. a scanner's own sale doesn't vanish, and doesn't count twice
st = run([anna(0)], [post(ANNA, [row(600, False)])], [post(FEED, [row(60, True)])])
ok("a player's own sale stays when the slot is for sale again", sales(st) == YES, sales(st))
ok("seen sold again within the hour: still one sale", sales(run([post(ANNA, [row(1200, True)])], st=copy.deepcopy(st))) == YES)
# 3. what confirms nothing
ok("the feed only ever saw it for sale", sales(run([post(FEED, [row(0, False)])], [anna()], [post(FEED, [row(600, False)])])) == NO)
for why, k in (("another price", {"p": 50001}), ("another seller", {"s": "Miro"}), ("another item", {"i": "Blue Potion"})):
    ok("no confirmation: " + why, sales(run([post(FEED, [row(0, True, **k)])], [anna()], [post(FEED, [row(600, False, **k)])])) == NO)
ok("the feed is paid elsewhere: it earns nothing from it", all(w != "feed" for w, _ in sales(run([post(FEED, [row(0, True)])], [post(FEED, [row(600, False)])]))))
st = run([post(FEED, [dict(row(600, False), st=T)])], [anna()])
ok("a sender can't claim a sold time", sales(st) == NO and "st" not in rows(st, "feed")[0])
st = run([post(FEED, [row(-20000, True), row(0, False, i="Orange Potion")], arr=60)], [post(FEED, [row(600, False)])])
ok("a sold time long before it arrived isn't believed", [r.get("st") for r in rows(st, "feed") if r["i"] == "Red Potion"] == [T + 60 - 1800], rows(st, "feed"))
# 4. the site's files don't change
P = [[post(FEED, [row(0, True), row(5, True, i="Blue Potion")])], [anna()], [post(FEED, [row(600, False)])]]; st = run(*P); d = tempfile.mkdtemp(); files(st, d)
pub = open(d + "/inbox.json").read()
ok("the published scans say nothing of it", '"st"' not in pub and sum(len(x["rows"]) for x in json.loads(pub)) == 3)
got = json.load(open(d + "/relisted.json"))
ok("the credits' own file holds the sale and nothing more", [x["rows"] for x in got] == [[{"s": "Mira", "i": "Red Potion", "p": 50000, "q": 1, "t": T, "so": True}]] and got[0]["inbox"] == H["feed"][:4], got)
shutil.rmtree(d)
# 5. all the posts read again (every 3 hours) change nothing
for redo in (("feed",), ()):
    a = run(*P, redo=redo); b = run([p for x in P for p in x], st=copy.deepcopy(a))
    ok("reading every post again changes nothing" + ("" if redo else ", other senders"), {h: me["docs"] for h, me in a["ids"].items()} == {h: me["docs"] for h, me in b["ids"].items()}, [rows(a, "feed"), rows(b, "feed")])
b = run(*P); [r.pop("st", 0) for r in rows(b, "feed")]
ok("a store from before this change learns it from the posts", sales(run([p for x in P for p in x], st=b)) == YES)
# 6. a day over the limit keeps it when another scanner reported the sale
inbox.MAX_ROWS_DOC, inbox.OLD_ROWS_DOC = 300, 300
busy = [row(3600 + k, False, s="Shop%d" % k, p=100 + k) for k in range(500)]
st = run([post(FEED, [row(0, True)])], [anna()], [post(FEED, [row(600, False)])], [post(FEED, busy)])
ok("a day over the limit keeps it, on top", sales(st) == YES and len(rows(st, "feed")) == 301, (sales(st), len(rows(st, "feed"))))
st = run([post(FEED, [row(0, True)])], [post(FEED, [row(600, False)])], [post(FEED, busy)])
ok("nobody else reported it: cut like any other row", len(rows(st, "feed")) == 300 and not any(r.get("st") for r in rows(st, "feed")))
st = run([anna()], [post(ANNA, [row(660, False)])], [post(FEED, [row(0, True)])], [post(FEED, [dict(r, so=True) if k % 2 else r for k, r in enumerate(busy)])])
ok("the other scanner's own report was overwritten too: still kept", len(rows(st, "feed")) == 301 and sales(st) == YES, (len(rows(st, "feed")), sales(st)))

# 7. the four checks: duplicates, replays, quantities and worlds. Each counts credits, not rows
feed = lambda t, so, **k: post(FEED, [row(t, so, **k)])
R = [[feed(0, True)], [anna()], [feed(600, False)]]
# duplicates
ok("duplicate: the same sale uploaded three times is one credit", sales(run(R[0], [anna(), anna(), anna()], R[2])) == YES)
ok("duplicate: the same sale twice in one upload is one credit", sales(run(R[0], [post(ANNA, [row(300, True, _o=0), row(300, True, _o=0)])], R[2])) == YES)
ok("duplicate: sold, for sale again and sold again in the player's own scans is one credit", sales(run(R[0], [anna(0)], [post(ANNA, [row(600, False)])], [post(ANNA, [row(1200, True)])])) == YES)
ok("duplicate: the feed's sold look kept twice confirms one sale once", sales(run(R[0], R[2], [feed(900, True)], [feed(1200, False)], [anna()])) == YES)
ok("duplicate: two players who saw one sale share one credit", sales(run(R[0], [anna(300)], [post(BEN, [row(400, True)])], [feed(600, False)], [post(BEN, [row(700, False)])])) == YES)
# replays
st = run(*R); twice = run([p for x in R for p in x], [p for x in R for p in x], st=copy.deepcopy(st))
ok("replay: every upload read again twice, the same credits", sales(twice) == sales(st) == YES)
late = lambda who, t, so, arr: post(who, [row(t, so)], arr=arr)
ok("replay: the player's sold upload sent again after the slot was for sale again", sales(run(R[0], [anna(0)], [post(ANNA, [row(600, False)])], [late(ANNA, 0, True, 900)], [late(ANNA, 0, True, 5000)])) == YES)
ok("replay: the feed's old sold upload sent again confirms one sale once", sales(run(*R, [late(FEED, 0, True, 4000)])) == YES)
ok("replay: only the for-sale upload sent again takes nothing away", sales(run(*R, [late(FEED, 600, False, 4000)])) == YES)
nextday = [post(ANNA, [row(80000, True)])]                                   # still sold the next day, within 24 hours
ok("replay: the same sold slot read again the next day is one credit", sales(run(R[0], [anna(0)], [post(ANNA, [row(600, False)])], nextday)) == YES, sales(run(R[0], [anna(0)], [post(ANNA, [row(600, False)])], nextday)))
# quantities
q = lambda who, t, so, k: post(who, [row(t, so, q=k)])
ok("quantity: a stack of 3 for sale again confirms a stack of 3", sales(run([q(FEED, 0, True, 3)], [q(ANNA, 300, True, 3)], [q(FEED, 600, False, 3)])) == YES)
ok("quantity: a single doesn't confirm a stack", sales(run([feed(0, True)], [q(ANNA, 300, True, 3)], [feed(600, False)])) == NO)
ok("quantity: a stack doesn't confirm a single", sales(run([q(FEED, 0, True, 3)], [anna()], [q(FEED, 600, False, 3)])) == NO)
st = run([q(FEED, 0, True, 3)], [q(FEED, 600, False, 3)]); d = tempfile.mkdtemp(); files(st, d)
ok("quantity: the credits' own file keeps the number in the stack", [r.get("q") for x in json.load(open(d + "/relisted.json")) for r in x["rows"]] == [3]); shutil.rmtree(d)
two = [row(300, True, _o=0), row(300, True, _o=1)]
ok("quantity: two copies sold are two credits, and stay two when both are for sale again", sales(run([post(FEED, [row(0, True, _o=0), row(0, True, _o=1)])], [post(ANNA, two)], [post(FEED, [row(600, False, _o=0), row(600, False, _o=1)])])) == YES * 2)
st = run([post(FEED, [row(0, True, _o=0), row(0, True, _o=1)])], [post(ANNA, two)], [post(FEED, [row(600, False, _o=0), row(600, True, _o=1)])])
ok("quantity: one of two copies for sale again: never more than the two that sold", len(sales(st)) == 2, sales(st))
# worlds
W, Z = {"r": "FM5", "c": 1}, {"w": "Zenith", "r": "FM2", "c": 3}      # the same seller, item and price, in each world's own shop
for a, b, name in ((W, Z, "a Windia sale isn't confirmed by Zenith"), (Z, W, "a Zenith sale isn't confirmed by Windia")):
    ok("worlds: " + name, sales(run([feed(0, True, **b)], [anna(**a)])) == NO)
    ok("worlds: " + name + ", nor by a slot for sale again there", sales(run([feed(0, True, **b)], [anna(**a)], [feed(600, False, **b)])) == NO)
    ok("worlds: " + name + ", nor by a slot only for sale there", sales(run([feed(0, False, **b)], [anna(**a)])) == NO)
st = run([feed(0, True, **W), feed(0, True, **Z)], [anna(**W), anna(**Z)], [feed(600, False, **W), feed(600, False, **Z)])
ok("worlds: the same listing sold in both is two sales, one credit each", sales(st) == YES * 2, sales(st))
st = run([feed(0, True, **Z)], [anna(**Z)], [feed(600, False, **Z)]); d = tempfile.mkdtemp(); files(st, d)
ok("worlds: a Zenith sale leaves nothing in Windia's file, and its own entry says Zenith", json.load(open(d + "/inbox.json")) == [] and [r.get("w") for x in json.load(open(d + "/relisted.json")) for r in x["rows"]] == ["Zenith"]); shutil.rmtree(d)
for w, name in ((W, "Windia"), (Z, "Zenith")):      # a stream's look has no world: it counts for a listing scanners read in one world only
    ok("worlds: a stream's look confirms a sale read in %s only" % name, sales(run([anna(**w)]), stream=[row(0, True)]) == YES and sales(run([anna(**w)])) == NO)
st = run([feed(0, True, **W)], [feed(600, False, **Z)], [anna(**W)])
ok("worlds: for sale again in the other world changes nothing", sales(st) == YES and not any(r.get("st") for r in rows(st, "feed")))

# planted faults: each one must turn a check red, not crash
FAULTS = [("inbox.py", 'if sold: c["st"] = sold', 'if 0: c["st"] = sold', "still confirmed"),
          ("inbox.py", 'elif c.get("so") and not old.get("so") and not old.get("st"):', 'elif False:', "arrives after"),
          ("inbox.py", 'if old.get("so") else old.get("st")\n', 'if old.get("so") else None\n', "any number of later looks"),
          ("inbox.py", 't=r.pop("st"), so=True', 't=r["st"], so=True', "say nothing of it"),
          ("inbox.py", '(rows[o[2]].get("so") or rows[o[2]].get("st"))', 'rows[o[2]].get("so")', "over the limit keeps it"),
          ("inbox.py", '(r.get("so") or r.get("st")) and r.get("k")', 'r.get("so") and r.get("k")', "own report was overwritten"),
          ("inbox.py", 'return max(int(r.get("t") or 0), int(got) - 1800)', 'return int(r.get("t") or 0)', "isn't believed"),
          ("credits.py", '"relisted.json", ', '', "still confirmed"),
          ("inbox.py", '("s", "i", "p", "q", "k", "w")', '("s", "i", "p", "k", "w")', "keeps the number in the stack"),
          ("inbox.py", '("s", "i", "p", "q", "k", "w")', '("s", "i", "p", "q", "k")', "its own entry says Zenith"),
          ("credits.py", 'n = sld - cur; cur = sld', 'n = sld - cur', "share one credit"),
          ("credits.py", 'key[1:] if key in home else key]', 'key[1:] if 0 else key]', "nor by a slot for sale again there"),
          ("credits.py", 'if not stream and not w: home.add(key)', 'if not w: home.add(key)', "read in Zenith only"),
          ("credits.py", 'key = (s.lower(), item, p, int(r.get("q") or 1))', 'key = (s.lower(), item, p, 1)', "doesn't confirm a stack")]
if "--faults" in sys.argv:
    for f, a, b, want in FAULTS:
        d = tempfile.mkdtemp(); shutil.copytree(TOOLS, d + "/tools"); s = open(d + "/tools/" + f).read()
        if s.count(a) != 1: ok("fault finds its line: " + a[:50], False, s.count(a)); continue
        open(d + "/tools/" + f, "w").write(s.replace(a, b))
        p = subprocess.run([sys.executable, os.path.abspath(__file__)], capture_output=True, text=True, env=dict(os.environ, TOOLS_DIR=d + "/tools")); shutil.rmtree(d)
        ok("fault turns its check red: " + want, p.returncode == 1 and "Traceback" not in p.stderr and any(l.startswith("FAIL") and want in l for l in p.stdout.split("\n")), p.stdout[-300:] + p.stderr[-300:])
print("all passed, checks ran" if not fails else "%d failed" % len(fails)); sys.exit(1 if fails else 0)
