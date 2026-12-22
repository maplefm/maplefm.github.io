"""The new Discord posts (Dec 22 2026), all switched off on main: the grouped deals, the merged market close, the weekly
cards, the counts and the 7 and 30 day report. Made-up items and sellers, no network: Discord is a stand-in.
Then faults are planted in a copy of the tools, and these checks have to name each one.
Run: python3 tests/discord-new.py            TOOLS=<folder> checks another copy"""
import copy, datetime, importlib, io, json, os, shutil, subprocess, sys, tempfile, time, urllib.error
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOLS = os.environ.get("TOOLS") or os.path.join(ROOT, "tools")
sys.path.insert(0, TOOLS)
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400])); fails += 0 if c else 1
os.environ["DISCORD_HOOKS"] = json.dumps({k: "https://discord.invalid/" + k for k in ("big_sales", "market_close", "mega_deals", "site")})
W = tempfile.mkdtemp(); os.environ["RUNNER_TEMP"] = W; os.environ["MESSAGES_FILE"] = W + "/messages.json"; os.environ["DISCORD_COUNTS"] = W + "/counts.json"
def switch(**on): json.dump(on, open(W + "/messages.json", "w"))
switch()
import discord as D, messages as M, dealdigest as G, marketclose as C, msgreport as R
time.sleep = lambda s: None
SENT, ANSWER = [], [None]
def urlopen(req, timeout=0):
    u = str(getattr(req, "full_url", req))
    if "discord.invalid" not in u: raise OSError("no network in this check")
    SENT.append((u.split("/")[-1].split("?")[0], json.loads(req.data)["embeds"][0]))
    if ANSWER[0]: raise ANSWER[0]
    return io.BytesIO(b'{"id":"1","channel_id":"2"}')
D.urllib.request.urlopen = urlopen; D.icon_url = lambda n: ""
http = lambda code: urllib.error.HTTPError("u", code, "x", {}, io.BytesIO(b"{}"))
at = lambda y, mo, d, h=0, mi=0: int(datetime.datetime(y, mo, d, h, mi, tzinfo=D.ET).timestamp())

# ---------------------------------------------------------------- the grouped deals
NOW = at(2026, 12, 23, 12, 5)
def deal(item, seller, p, typ, ago=40, **kw):
    d = {"t": NOW - ago * 60, "sent": NOW - ago * 60, "key": f"{seller}|{item}|{p}".lower(), "item": item, "s": seller, "p": p, "q": 1, "where": "FM2 ch3", "flip": int(typ * .95 - p), "off": 1 - p / typ, "typ": typ}
    d.update(kw); return d
def row(item, typ, n=30, **kw): return dict({"item": item, "kind": "sale", "typ": typ, "salesN": n, "basis": "24h", "conf": "watched"}, **kw)
def scan(d, ago=5, **kw): return dict({"s": d["s"], "i": d["item"], "p": d["p"], "q": d["q"], "t": NOW - ago * 60, "r": "FM2", "c": 3}, **kw)
class Case:
    def __init__(s, deals, rows=None, scans=None, held=None, state=None):
        s.d = tempfile.mkdtemp(); s.st = s.d + "/discord_digest.json"
        json.dump(deals, open(s.d + "/discord_dealfeed.json", "w"))
        json.dump({"rows": rows if rows is not None else [row(i, t) for i, t in {(x["item"], x["typ"]) for x in deals}], "held": held or {}}, open(s.d + "/summary.json", "w"))
        json.dump([{"at": "2026-12-23T17:00:00+00:00", "src": "watcher-shop", "who": "Brann", "rows": scans if scans is not None else [scan(x) for x in deals]}], open(s.d + "/inbox.json", "w"))
        if state: json.dump(state, open(s.st, "w"))
    def go(s, now=NOW, fresh=True):
        if fresh:
            for f in os.listdir(W):
                if f.startswith("clubfm-sent-"): os.remove(W + "/" + f)
        SENT.clear(); s.out = G.run(s.d, s.d + "/summary.json", s.st, now); s.text = SENT[0][1]["description"] if SENT else ""; return s
A = deal("Cromi", "ShopA", 500000, 1000000)
c = Case([A]).go(); ok("switched off: nothing is posted", c.out == "off" and not SENT, c.out)
switch(deal_digest=True)
c = Case([A]).go(); ok("a good deal is posted, to the public feed", c.out == "posted 1" and SENT[0][0] == "big_sales", (c.out, SENT))
ok("item, price, profit, discount and spot, and the title names the world", all(x in c.text for x in ("Cromi", "Price **500K**", "Profit **+", "50% off", "CH 3, Free Market 2")) and SENT[0][1]["title"] == "Windia deals", SENT)
ok("the link opens that listing", "s=ShopA" in c.text and "p=500000" in c.text and "w=windia" in c.text, c.text)
ok("profit is called estimated and before fees", "Profit is estimated, before fees" in SENT[0][1]["footer"]["text"])
ok("nothing says how long ago members saw it, and nobody is pinged", "ago" not in json.dumps(SENT[0][1]) and "@" not in json.dumps(SENT[0][1]), SENT)
c.go(NOW + 600); ok("one post for each three hours", c.out == "done" and not SENT, c.out)
c.go(NOW + 3 * 3600 - 300); ok("the same listing is never posted twice", not SENT, (c.out, SENT))
for name, d, kw in (
    ("a post members got 20 minutes ago", deal("Cromi", "ShopA", 500000, 1000000, 20), {}),
    ("no record of the members' post, found 40 minutes ago", dict(A, sent=None), {}),
    ("the board first saw it 20 minutes ago", A, {"held": {A["key"]: [NOW - 20 * 60, 7, 1]}}),
    ("no clear answer about the members' post 20 minutes ago", dict(A, sent=None, maybe=NOW - 20 * 60, t=NOW - 50 * 60), {}),
    ("its protection began 20 minutes ago", dict(A, start=NOW - 20 * 60), {}),
    ("seen sold", A, {"scans": [scan(A, 20), scan(A, 5, so=1, r="")]}),
    ("the shop was looked at later and it was gone", A, {"scans": [scan(A, 20), scan(dict(A, item="Pan Lid", key="x"), 5)]}),
    ("not seen for over two hours", dict(A, t=NOW - 4 * 3600, sent=NOW - 4 * 3600), {"scans": [scan(A, 130)]}),
    ("no longer under its price", A, {"rows": [row("Cromi", 600000)]}),
    ("only two sales behind the price", A, {"rows": [row("Cromi", 1000000, 2)]}),
    ("an old price", A, {"rows": [row("Cromi", 1000000, basis="14d")]}),
    ("under 10,000 of profit", deal("Cromi", "ShopA", 20000, 30000), {}),
    ("a small deal that never went to members", dict(A, ping=False), {}),
    ("the same item from the same shop that day", A, {"state": {"pairs": {"shopa|cromi": NOW - 7200}}})):
    c = Case([d], **kw).go(); ok("left out: " + name, not SENT and c.out == "nothing worth posting", (c.out, SENT))
E = dict(deal("Work Gloves", "ShopE", 2000000, 4000000), roll="12 ATT")
eq = row("Work Gloves", 9000000, equip=True, rd=[{"s": "ShopE", "p": 2000000, "typ": 4000000, "n": 9}])
c = Case([E], rows=[eq]).go(); ok("equipment counts by its own copy's price", "12 ATT" in c.text and "50% off" in c.text, c.text)
c = Case([E], rows=[dict(eq, rd=[])]).go(); ok("left out: equipment the board no longer lists as a deal", not SENT, SENT)
many = [deal(f"Item {i}", f"Shop{i}", 100000 + i, 200000 + i * 40000) for i in range(9)]
c = Case(many).go(); ok("five at most", c.text.count("% off") == 5 and "5. " in c.text and "6. " not in c.text, c.text)
two = [deal("Cromi", "ShopA", 500000, 1000000), deal("Cromi", "ShopB", 450000, 1000000)]
c = Case(two).go(); ok("one line for an item: its best listing", c.text.count("Cromi") >= 1 and "2. " not in c.text and "ShopB" in c.text, c.text)
order = lambda c: [x.split("[")[1].split("]")[0] for x in c.text.split("\n") if ". **[" in x]
thin, busy = deal("Rare Thing", "ShopA", 500000, 1000000), deal("Pan Lid", "ShopB", 550000, 1000000)
c = Case([thin, busy], rows=[row("Rare Thing", 1000000, 3), row("Pan Lid", 1000000, 60)]).go(); ok("a price 60 sales stand behind beats a slightly bigger profit on 3", order(c) == ["Pan Lid", "Rare Thing"], c.text)
old, new = deal("Cromi", "ShopA", 500000, 1000000), deal("Pan Lid", "ShopB", 500000, 1000000)
c = Case([old, new], scans=[scan(old, 100), scan(new, 3)]).go(); ok("seen 3 minutes ago beats seen 100 minutes ago", order(c)[0] == "Pan Lid", c.text)
c = Case([dict(old, key="shopa|cromi|500000"), new], state={"posted": {"shopz|cromi|490000": NOW - 5 * 3600}}).go(); ok("an item already shown today gives way", order(c) == ["Pan Lid", "Cromi"], c.text)
ok("a small world still gets its deals: 12,000 of profit is enough", Case([deal("Cromi", "ShopA", 20000, 34000)]).go().out == "posted 1")
ANSWER[0] = http(400); c = Case([A]).go(); ok("refused: not written down as posted", c.out == "refused" and not os.path.exists(c.st), c.out)
ANSWER[0] = None; c.go(NOW + 120, fresh=False); ok("and the next pass posts it", c.out == "posted 1", c.out)
ANSWER[0] = TimeoutError(); c = Case([A]).go(); n = len(SENT); c.go(NOW + 120, fresh=False); ok("no clear answer: sent once, never again", n == 1 and not SENT, (n, c.out)); ANSWER[0] = None
# the head start policy (worker/src/hold.js) has the last word: here it knows the listing by the name the board tidied it to
H = dict(deal("Helmet Scroll: Lesser", "ShopA", 500000, 1000000, 50), sent=None); hk = "shopa|helmet scroll 100%|500000"
c = Case([H], held={hk: [NOW - 10 * 60, 7, 1]}).go(); ok("left out: the head start policy says it's still the members'", not SENT and c.out == "nothing worth posting", (c.out, SENT))
ok("and posted once the policy says everybody may see it", Case([H], held={hk: [NOW - 40 * 60, 7, 1]}).go().out == "posted 1")
keep = G.hold.ask; G.hold.ask = lambda *a, **k: 1 / 0; c = Case([A]).go(); G.hold.ask = keep; ok("no answer from the head start policy: nothing is posted", not SENT and c.out == "nothing worth posting", (c.out, SENT))
ok("the job's own report at the end of the deal list is not a deal", Case([A, {"asof": NOW, "gaps": []}], rows=[row("Cromi", 1000000)], scans=[scan(A)]).go().out == "posted 1")
W2 = dict(deal("Work Gloves", "ShopE", 2000000, 4000000), q=2, ask=4000000, roll="12 ATT")
c = Case([W2], rows=[dict(eq, rd=[{"s": "ShopE", "p": 2000000, "q": 2, "typ": 4000000, "n": 9}])], scans=[scan(W2, p=4000000)]).go(); ok("two of a kind sold together are found by the price of both", c.out == "posted 1" and "each, 2 for sale" in c.text, (c.out, c.text))
ok("an hour and a half late is too late", Case([A]).go(at(2026, 12, 23, 13, 40)).out.startswith("too late"))

# ---------------------------------------------------------------- the market close
DAY = datetime.date(2026, 12, 22); T0 = at(2026, 12, 22); MID = at(2026, 12, 23, 1, 20)
ms = lambda d: int(datetime.datetime.combine(d, datetime.time(0), datetime.timezone.utc).timestamp() * 1000)
def board(item, a, b, n=40, **kw): return row(item, a, n, daily=[[ms(DAY - datetime.timedelta(days=1)), b], [ms(DAY), a]], **kw)
def sold(item, p, n, sellers=5): return [{"s": f"Sh{i % sellers}", "i": item, "p": p + i, "q": 1, "t": T0 + 3600 + i * 60, "so": 1, "r": "FM1", "c": 1} for i in range(n)]
listed = lambda hours: [{"s": "ShopZ", "i": "Pan Lid", "p": 7, "q": 1, "t": T0 + h * 3600 + 60, "r": "FM1", "c": 1} for h in range(hours)]
def close(rows, sales, now=MID, state=None, rep=None, hours=24, **held):
    for f in os.listdir(W):
        if f.startswith("clubfm-sent-"): os.remove(W + "/" + f)
    d = tempfile.mkdtemp(); SENT.clear(); json.dump(dict({"rows": rows}, **held), open(d + "/summary.json", "w"))
    json.dump([{"at": "2026-12-22T23:00:00+00:00", "src": "watcher-shop", "who": "Maya", "rows": sales + listed(hours)}], open(d + "/inbox.json", "w"))
    if state: json.dump(state, open(d + "/st.json", "w"))
    rp = d + "/rep.json" if rep is not None else None
    if rp: json.dump(rep, open(rp, "w"))
    out = C.run(d, d + "/summary.json", d + "/st.json", rp, now); return out, (SENT[0][1] if SENT else None), d
rows = [board("Cromi", 1200000, 1000000), board("Thin", 120000, 100000), board("Odd", 900000, 100000), board("Wild", 160000, 100000)]
sales = sold("Cromi", 1200000, 20) + sold("Thin", 120000, 3) + sold("Odd", 900000, 40) + sold("Wild", 160000, 12)
ok("switched off: no market close", close(rows, sales)[0] == "off" and not SENT)
switch(one_close=True); out, e, d = close(rows, sales)
F = {f["name"]: f["value"] for f in (e or {}).get("fields", [])}
ok("posted once a day, with the world and the day in the title", out == "posted" and e["title"] == "Windia market close · Tue, Dec 22", (out, e))
ok("a 20% move on 20 sales is shown, and the post says how many sales a move needs", "Cromi" in F.get("Going up", "") and "+20%" in F["Going up"] and "10 or more sales" in e["footer"]["text"], [F, e.get("footer")])
ok("not shown: 3 sales, a move over 100%, or 60% on 12 sales", all(x not in F.get("Going up", "") for x in ("Thin", "Odd", "Wild")), F)
ok("the totals are the day's own", f"**{len(sales)}** sales" in e["description"], e["description"])
ok("the biggest sales and the price of the day are in the same post", "Biggest sales" in F and "Price of the day" in F, list(F))
big = [{"s": "ShopTwo", "i": "Cromi", "p": 5000000, "q": 1, "t": T0 + 9000, "so": 1, "r": "FM1", "c": 1}]
top = lambda e: {f["name"]: f["value"] for f in e["fields"]}["Biggest sales"]
ok("the day's highest sale is there", "ShopTwo" in top(close(rows, sales + big)[1]))
ok("market close: a sale waits while its seller has another copy in the members' head start", "ShopTwo" not in top(close(rows, sales + big, held={"shopfwo|cromi|5000000": [MID - 300, 7, 1]}, heldOld=["ShopTwo"])[1]))
ok("nothing about coverage", "coverage" not in json.dumps(e).lower())
def names(l):
    keep = D.urllib.request.urlopen; D.urllib.request.urlopen = lambda r, timeout=0: io.BytesIO(json.dumps(l).encode())
    try: return D.kofi_names()
    finally: D.urllib.request.urlopen = keep
ok("a supporter is named only after saying yes, by the name they chose, and only while their tier has it", names([{"tier": "Tiger", "ign": "NeverAsked", "name": "x"}, {"tier": "Tiger", "ign": "a", "shown": "Chosen", "nk": "aa"}, {"tier": "Suuushi", "shown": "TooLow", "nk": "bb"}, {"tier": "", "shown": "Left", "nk": "cc"}]) == {"aa": "Chosen"})
keep = D.kofi_names; D.kofi_names = lambda: {"aa": "Chosen", "bb": "Second"}; switch(one_close=True, kofi_names=True)
_, e, d = close(rows, sales, state={"named": {"aa": "2026-11", "zz": "2026-12"}}); T = json.dumps(e); ok("each supporter once a month: everyone not named yet this month", "Chosen" in T and "Second" in T and json.load(open(d + "/st.json"))["named"] == {"aa": "2026-12", "bb": "2026-12", "zz": "2026-12"}, T)
_, e, _ = close(rows, sales, state={"named": {"aa": "2026-12"}}); ok("someone who joined later in the month is named alone, and nobody twice", "Chosen" not in json.dumps(e) and "Second" in json.dumps(e), e)
ANSWER[0] = http(403); _, _, d = close(rows, sales); ok("refused: nobody is marked as named", not os.path.exists(d + "/st.json")); ANSWER[0] = None
switch(one_close=True); _, e, _ = close(rows, sales); ok("switched off: no names", "Chosen" not in json.dumps(e)); D.kofi_names = keep
# an item that swings by a third every day went nowhere
back = lambda *p: [[ms(DAY - datetime.timedelta(days=len(p) - 1 - i)), x] for i, x in enumerate(p)]
sw = lambda *p: {f["name"] for f in close([row("Cromi", p[-1], 40, daily=back(*p))], sold("Cromi", p[-1], 30))[1]["fields"]}
ok("a price back where it was days ago is no move; one that leaves its usual range is", "Going up" not in sw(560000, 350000, 540000, 360000, 480000) and "Going up" in sw(350000, 360000, 355000, 360000, 480000), (sw(560000, 350000, 540000, 360000, 480000), sw(350000, 360000, 355000, 360000, 480000)))
# a day the scanners missed most of
_, e, _ = close(rows, sales, hours=6); F6 = {f["name"] for f in e["fields"]}
ok("six hours of scans: the post says so and shows no price changes", "only read Windia for 6 hours" in e["description"] and "Prices overall" not in e["description"] and not F6 & {"Going up", "Going down", "Price of the day"} and "Biggest sales" in F6, e)
ok("a whole day says nothing about hours", "only read" not in close(rows, sales)[1]["description"])
g = board("Work Gloves", 700000, 1000000, equip=True); g["daily"] = [x + [30] for x in g["daily"]]; g.update(dailyC=[[ms(DAY - datetime.timedelta(days=1)), 500000, 9], [ms(DAY), 500000, 8]])
_, e, _ = close([g], sold("Work Gloves", 700000, 30)); ok("equipment moves by its usual copy, not by which stats sold", "Going down" not in {f["name"] for f in e["fields"]}, e)
ok("too early, and too late to matter", close(rows, sales, at(2026, 12, 23, 0, 30))[0] == "too early" and close(rows, sales, at(2026, 12, 23, 13))[0] == "too late")
ok("waits for the day's report until 4 AM", close(rows, sales, rep={"day": "2026-12-21"})[0] == "waiting for the report" and close(rows, sales, at(2026, 12, 23, 4, 5), rep={"day": "2026-12-21"})[0] == "posted")
ok("never twice", close(rows, sales, state={"day": "2026-12-22"})[0] == "done")
ANSWER[0] = http(403); out, _, d = close(rows, sales); ok("refused: the day isn't written down", out == "refused" and not os.path.exists(d + "/st.json"), out); ANSWER[0] = None

# ---------------------------------------------------------------- the weekly cards
class When(datetime.datetime):
    T = None
    @classmethod
    def now(cls, tz=None): return cls.fromtimestamp(cls.T, tz)
D.datetime = type("dt", (), {**{k: getattr(datetime, k) for k in ("date", "time", "timedelta", "timezone")}, "datetime": When})
real = time.time; D.time.time = lambda: When.T
wk = datetime.date(2026, 12, 20)
rep = {"market": {"value": 1.0, "series": [[(wk - datetime.timedelta(days=i)).isoformat(), 1 + (6 - i) * .01] for i in range(7, -1, -1)]}, "days": {(wk - datetime.timedelta(days=i)).isoformat(): {"stats": {"sales": 1000, "volume": 2e8}} for i in range(7)}, "categories": []}
def weekly(t, sender="pump", st=None):
    for f in os.listdir(W):
        if f.startswith("clubfm-sent-"): os.remove(W + "/" + f)
    d = tempfile.mkdtemp(); SENT.clear(); When.T = t; os.environ["WEEKLY_SENDER"] = sender
    json.dump(rep, open(d + "/r.json", "w")); json.dump({}, open(d + "/k.json", "w"))
    if st: json.dump(st, open(d + "/s.json", "w"))
    D.job_weekly(d + "/r.json", d + "/k.json", d + "/s.json"); os.environ.pop("WEEKLY_SENDER"); return SENT[0][1] if SENT else None
switch(); ok("switched off: today's weekly card still comes from its own job, never the pump", weekly(at(2026, 12, 20, 18, 5), "job") and not weekly(at(2026, 12, 20, 18, 5)))
switch(weekly_card=True)
ok("on: only the pump sends it, from Sunday 6 PM", not weekly(at(2026, 12, 20, 18, 5), "job") and not weekly(at(2026, 12, 20, 17, 55)) and weekly(at(2026, 12, 20, 18, 5)))
e = weekly(at(2026, 12, 20, 18, 5)); ok("the week and the world are named, and nothing says index", e["title"] == "The week in Windia · Dec 14 to 20" and "index" not in json.dumps(e).lower() and "7,000" in e["description"] and "1.4B" in e["description"], e)
ok("the weekly card names no supporter: only the market close does, with their yes", "supporter" not in json.dumps(e).lower(), e)
ok("late only if the pump was down, and never twice", weekly(at(2026, 12, 21, 9)) and not weekly(at(2026, 12, 21, 13)) and not weekly(at(2026, 12, 20, 19), st={"weekly": "2026-12-20"}))
def members(rows, feed, world=""):
    for f in os.listdir(W):
        if f.startswith("clubfm-sent-"): os.remove(W + "/" + f)
    d = tempfile.mkdtemp(); SENT.clear(); When.T = at(2026, 12, 20, 18, 5); os.environ["WEEKLY_SENDER"] = "pump"
    json.dump({"rows": rows}, open(d + "/s.json", "w")); json.dump(feed, open(d + "/f.json", "w")); D.job_members(d + "/s.json", d + "/f.json", d + "/m.json"); return SENT[0][1] if SENT else None
day7 = [[ms(wk - datetime.timedelta(days=i)), 100000 + (7 - i) * 2000] for i in range(7, -1, -1)]
R1 = [row("Cromi", 114000, 60, daily=day7), row("Arrow", 114000, 60, daily=[[ms(wk - datetime.timedelta(days=7)), 1]] + day7[1:]), row("Quiet", 114000, 9, daily=day7)]
short = [deal("Cromi", "ShopA", 500000, 1000000)]; short[0]["t"] = at(2026, 12, 20, 12)
e = members(R1, short); T = json.dumps(e)
ok("the members' week: a real move is there, one odd first day and 9 sales are not", "Cromi" in T and "Arrow" not in T and "Quiet" not in T, e)
ok("'best deals' isn't claimed from a list that only goes back hours", "Best deals" not in T, T)
ok("and is there when the list covers the week", "Best deals" in json.dumps(members(R1, short + [dict(short[0], t=at(2026, 12, 14, 12), key="z")])))
D.time.time = real; D.datetime = datetime

# ---------------------------------------------------------------- Zenith's week, and a wrap for a day cut short
def zenith(f):
    keep = D.WORLD; D.WORLD = "Zenith"; os.environ["DISCORD_OUTBOX"] = W + "/out.json"
    try: return f()
    finally: D.WORLD = keep; os.environ.pop("DISCORD_OUTBOX", None)
SUN = datetime.date(2026, 12, 20); D7 = lambda now, old, odd=None: [[ms(SUN - datetime.timedelta(days=i)), old if i >= 6 else (odd if i == 0 and odd else now)] for i in range(8, -1, -1)]
def week(rows, now=at(2026, 12, 20, 18, 5), days=7, st=None, hours=20):
    for f in os.listdir(W):
        if f.startswith("clubfm-sent-") or f == "out.json": os.remove(W + "/" + f)
    d = tempfile.mkdtemp(); os.mkdir(d + "/z"); SENT.clear(); json.dump({"rows": rows}, open(d + "/sum.json", "w")); docs = []
    for k in range(7):
        t = at(2026, 12, 14 + k); n = hours if k < days else 3
        docs += [{"s": "ShopZ", "i": "Pan Lid", "p": 7, "q": 1, "t": t + h * 3600 + 60, "r": "FM1", "c": 1} for h in range(n)]
        docs += [{"s": f"Sh{i}", "i": "Cromi", "p": 120000 + i, "q": 1, "t": t + 1800 + i, "ss": t + 1800 + i, "so": 1, "r": "FM1", "c": 1} for i in range(5)]
    for f in ("inbox.json", "inbox-zenith.json"): json.dump([{"at": "2026-12-20T22:00:00+00:00", "src": "watcher-shop", "who": "Maya", "rows": [dict(r, w="Zenith") for r in docs]}], open(d + "/" + f, "w"))
    if st: json.dump(st, open(d + "/st.json", "w"))
    out = zenith(lambda: C.week(d, d + "/sum.json", d + "/st.json", now)); box = json.load(open(W + "/out.json")) if os.path.exists(W + "/out.json") else []
    return out, json.dumps(box, ensure_ascii=False), d
R7 = [row("Cromi", 120000, 60, daily=D7(120000, 100000)), row("Odd", 100000, 60, daily=D7(100000, 100000, 190000)), row("Jumpy", 190000, 60, daily=D7(100000, 100000)), row("Quiet", 120000, 9, daily=D7(120000, 100000)), row("Cheap", 1200, 60, daily=D7(1200, 1000))]
switch(one_close=True); ok("Zenith's week is off until its own switch is on", week(R7)[0] == "off")
switch(zenith_week=True); out, T, d = week(R7)
ok("Sunday 6 PM: the week in Zenith, with the days in the title", out == "posted" and "The week in Zenith · Dec 14 to 20" in T and "**35** sales" in T, (out, T))
ok("a real move over the week is there; one odd last day, a price its own days don't back, 9 sales or a cheap item isn't", "+20%" in T and "Jumpy" not in T and "Odd" not in T and "Quiet" not in T and "Cheap" not in T, T)
ok("every link opens Zenith", T.count("w=zenith") >= 3 and "w=windia" not in T, T)
ok("not on another day, not before 6 PM, and never twice", week(R7, at(2026, 12, 20, 17, 55))[0] == week(R7, at(2026, 12, 22, 18, 5))[0] == "not Sunday evening" and week(R7, st={"week": "2026-12-20"})[0] == "done")
_, T, _ = week(R7, days=5); ok("two days with few scans: it says so", "most of the day on 5 of the 7 days" in T and "+20%" in T, T)
_, T, _ = week(R7, days=4); ok("three such days: no price changes at all", "4 of the 7 days" in T and "+20%" not in T and "Up most" not in T, T)
def wrap(hours, **on):
    d = tempfile.mkdtemp(); t = at(2026, 12, 22); os.path.exists(W + "/out.json") and os.remove(W + "/out.json"); switch(**on); When.T = at(2026, 12, 23, 1, 30); D.time.time = lambda: When.T
    D.datetime = type("dt", (), {**{k: getattr(datetime, k) for k in ("date", "time", "timedelta", "timezone")}, "datetime": When})
    json.dump({"rows": [row("Cromi", 120000, 60, mv=[0.4])]}, open(d + "/summary-zenith.json", "w"))
    docs = [{"s": "ShopZ", "i": "Pan Lid", "p": 7, "q": 1, "t": t + h * 3600 + 60, "r": "FM1", "c": 1} for h in range(hours)] + [{"s": f"Sh{i}", "i": "Cromi", "p": 120000 + i, "q": 1, "t": t + 1800 + i, "ss": t + 1800 + i, "so": 1, "r": "FM1", "c": 1} for i in range(5)]
    for f in ("inbox.json", "inbox-zenith.json"): json.dump([{"at": "2026-12-22T22:00:00+00:00", "src": "watcher-shop", "who": "Maya", "rows": [dict(r, w="Zenith") for r in docs]}], open(d + "/" + f, "w"))
    json.dump({"wrap_day": "2026-12-21"}, open(d + "/s.json", "w"))
    try: zenith(lambda: D.job_wrap(d, d + "/s.json"))
    finally: D.time.time = real; D.datetime = datetime
    return json.dumps(json.load(open(W + "/out.json")), ensure_ascii=False) if os.path.exists(W + "/out.json") else ""
a, b, c = wrap(6), wrap(6, short_day=True), wrap(20, short_day=True)
ok("the old daily wrap, switched off: as today", "daily wrap" in a and "Biggest movers" in a and "only read" not in a, a)
ok("switched on, six hours of scans: labelled, and no movers", "daily wrap" in b and "only read Zenith for 6 hours" in b and "Biggest movers" not in b, b)
ok("switched on, a whole day: unchanged", "Biggest movers" in c and "only read" not in c, c)

# ---------------------------------------------------------------- site notes and surprise sales
import sitenotes as N
good = {"id": "2026-12-23-search", "changed": "Search finds items by their short names.", "helps": "Type wg to open Work Gloves.", "do": "", "link": "https://maplefm.gg/shortcuts.html"}
ok("a note written for players is fine", N.problem(good) is None, N.problem(good))
for what, bad in (("a merge marker", "<<<<<<< HEAD the search box"), ("a commit id", "Search box fix 3f9a2bc1 is out now"), ("a file name", "Changed board.js so search works"), ("a change number", "Search works again, see #1041 for it"),
                  ("an instruction to an assistant", "Ask Claude to check the search box"), ("pay", "Payouts are now shown on the page"), ("nothing", "")):
    ok("held back: " + what, N.problem(dict(good, changed=bad)) is not None)
st = {"pending": ["Fix the thing in tools"], "held": {"changes": ["Old one"], "total": 14}}; N.shelve(st, "2026-12-23"); rec = {r["name"]: r["status"] for r in st["record"]}
ok("nothing is dropped without a trace: every old entry is in the record as left out", len(rec) == 3 and set(rec.values()) == {"left out"} and "13 more" in " ".join(rec), rec)
st = {}; ns = [dict(good, id=f"2026-12-23-note{i}") for i in range(5)] + [dict(good, id="2026-12-23-quiet", post=False)]; got = N.due(st, "2026-12-23", ns)
ok("three a day, the rest wait, and one marked not to post is recorded", len(got) == 3 and sorted(r["status"] for r in st["record"]) == ["left out", "waiting", "waiting"], st)
def sales(hour, prices, day=None, ago=5):
    d = tempfile.mkdtemp(); SENT.clear(); When.T = at(2026, 12, 23, hour, 10); D.time.time = lambda: When.T; D.datetime = type("dt", (), {**{k: getattr(datetime, k) for k in ("date", "time", "timedelta", "timezone")}, "datetime": When})
    json.dump({"rows": [row(f"Item {i}", 100000, 40) for i in range(len(prices))]}, open(d + "/summary.json", "w"))
    json.dump([{"at": "2026-12-23T00:00:00+00:00", "src": "watcher-shop", "who": "Maya", "rows": [{"s": f"Sh{i}", "i": f"Item {i}", "p": p, "q": 1, "t": When.T - ago * 60, "ss": When.T - ago * 60, "so": 1, "r": "FM1", "c": 1} for i, p in enumerate(prices)]}], open(d + "/inbox.json", "w"))
    json.dump({"sales_v3": 1, "sales_mark": 1, "sales_hi": {f"Item {i}": 1 for i in range(len(prices))}, "sales_days": {"2026-12-23": day} if day else {}}, open(d + "/s.json", "w"))
    here = os.getcwd(); os.chdir(d)
    try: D.job_sales(d, d + "/s.json")
    finally: os.chdir(here); D.time.time = real; D.datetime = datetime
    return [x[1]["description"].split("**")[1] for x in SENT], json.load(open(d + "/s.json"))
PR = [500000 + i * 10000 for i in range(12)]
switch(); a, _ = sales(0, PR); switch(best_sales=True); b, _ = sales(0, PR); c12, _ = sales(12, PR); late, _ = sales(0, PR, ago=100)
ok("switched off: as many as fit, as today", len(a) == 8, a)
ok("on: the two biggest just after midnight, more as the day goes on", b == ["Item 11", "Item 10"] and len(c12) == 6, (b, c12))
ok("a sale over 90 minutes old isn't posted as news", not late, late)
full, _ = sales(23, PR, day={"n": 10, "items": []}); ok("ten a day is still the most", not full, full)
ANSWER[0] = http(400); r_, st = sales(12, PR[:1]); ok("refused: the sale isn't counted and is tried again", st["sales_days"]["2026-12-23"]["n"] == 0 and len(st["sales_tries"]) == 1 and not st["sales_seen"], st); ANSWER[0] = None

# ---------------------------------------------------------------- the counts, and the report after 7 and 30 days
cn = json.load(open(W + "/counts.json")); flat = [k for v in cn.values() for k in v]
ok("the counts name kinds, worlds and answers, never an item or a shop", flat and all(len(k.split("|")) == 3 for k in flat) and not any(x in json.dumps(cn) for x in ("Cromi", "Shop")), cn)
ok("refused and unclear are counted as what they were", any(k.endswith("|failed") for k in flat) and any(k.endswith("|uncertain") for k in flat), flat)
def report(day, start="2026-12-23", srv=True, counts=None, st=None):
    d = tempfile.mkdtemp(); json.dump(counts or {}, open(d + "/c", "w")); json.dump(st or {"since": start}, open(d + "/o", "w"))
    if srv: json.dump({"counts": [{"day": "2026-12-25", "kind": "Zenith member deal", "status": "sent", "n": 700}, {"day": "2026-12-25", "kind": "owner alert", "status": "refused", "n": 2}]}, open(d + "/s", "w"))
    out = R.run(d + "/c", d + "/s", d + "/o", at(*day)); return out, json.load(open(d + "/o"))
cc = {f"2026-12-{x}": {"deal digest|Windia|delivered": 8, "deals|Windia|delivered": 160, "deals|Zenith|queued": 100} for x in range(24, 31)}
ok("not before seven full days", report((2026, 12, 30, 9))[0] == "not due")
out, r = report((2026, 12, 31, 9), counts=cc); L = "\n".join(r.get("lines", []))
ok("after 7 days: per day, beside the numbers from before", out == "7 days written" and "Windia 8.0 a day" in L and "about 166 and 111" in L and "Zenith 100" in L, r)
ok("what Discord refused is said", "refused 2" in L and "owner alert (2)" in L, L)
ok("the server didn't answer: wait, then say so", report((2026, 12, 31, 9), srv=False)[0].startswith("no answer") and "couldn't be read" in "\n".join(report((2027, 1, 3, 9), srv=False)[1]["lines"]))
ok("30 days once, and 7 only once", report((2027, 1, 23, 9), st={"since": "2026-12-23", "made": {"7": "x"}})[0] == "30 days written" and report((2027, 1, 5, 9), st={"since": "2026-12-23", "made": {"7": "x"}})[0] == "not due")
sw = json.load(open(os.path.join(ROOT, "data", "messages.json"))); ok("on main every switch is off", all(v is False for k, v in sw.items() if k != "about"), sw)
json.dump({"deal_digest": "true"}, open(W + "/messages.json", "w")); ok("anything but a plain true is off", not M.on("deal_digest"))

# ---------------------------------------------------------------- planted faults
if not os.environ.get("TOOLS"):
    for name, f, a, b, want in (
        ("the members' 30 minutes are cut", "dealdigest.py", "AFTER_POST, AFTER_FOUND, LONGEST_HOLD = 30 * 60, 45 * 60, 25 * 60", "AFTER_POST, AFTER_FOUND, LONGEST_HOLD = 60, 60, 60", "a post members got 20 minutes ago"),
        ("the first scan is ignored", "dealdigest.py", "if isinstance(f, (int, float)): at = max(at, f + LONGEST_HOLD)", "pass", "the board first saw it 20 minutes ago"),
        ("sold listings go out", "dealdigest.py", 'and not o["sold"] and', "and", "left out: seen sold"),
        ("a gone listing goes out", "dealdigest.py", 'and not o["gone"] and', "and", "it was gone"),
        ("an unclear members' post is ignored", "dealdigest.py", 'd.get("sent") or d.get("maybe")', 'd.get("sent")', "no clear answer about the members' post"),
        ("the head start's own beginning is ignored", "dealdigest.py", 'at = max(at, d["start"] + LONGEST_HOLD)', "pass", "its protection began 20 minutes ago"),
        ("the head start policy is not asked", "dealdigest.py", "if held.get(k, True): continue", "pass", "the head start policy"),
        ("a sale of someone who still has a protected copy is named", "discord.py", "if not held], board, most, kind)", "], board, most, kind)", "market close: a sale waits"),
        ("ranked by profit alone", "dealdigest.py", 'key=lambda d: (-d["rank"], d["key"])', 'key=lambda d: (-d["worth"], d["key"])', "beats a slightly bigger profit"),
        ("a refused post counts as sent", "dealdigest.py", "if not D.landed(ok): messages", "if False: messages", "refused: not written down as posted"),
        ("an unclear post is sent again", "discord.py", 'return bool(ok) or LAST.get("status") == "uncertain"', "return bool(ok)", "no clear answer: sent once"),
        ("three sales make a market move", "marketclose.py", "SALES, SELLERS, WORTH, MOVE, BIG_MOVE, BIG_SALES, MAX_MOVE, KIND_SALES = 10, 3,", "SALES, SELLERS, WORTH, MOVE, BIG_MOVE, BIG_SALES, MAX_MOVE, KIND_SALES = 1, 1,", "not shown: 3 sales"),
        ("a short day reads like a whole one", "marketclose.py", "if hours < FULL_DAY: head +=", "if False: head +=", "six hours of scans: the post says so"),
        ("the wrap for a short day keeps its movers", "discord.py", 'if messages.on("short_day") and hours < 12:', "if False:", "switched on, six hours of scans"),
        ("a daily swing reads as a move", "marketclose.py", "if a and len(before) >= 3 and min(before) <= a[1] <= max(before): return None", "pass", "a price back where it was"),
        ("a supporter is named again", "marketclose.py", "if k not in named}", "}", "nobody twice"),
        ("the week trusts a price its own days don't back", "marketclose.py", "or (new[len(new) // 2] / b - 1) * m <= 0: continue", ": continue", "one odd last day"),
        ("equipment by its overall middle", "marketclose.py", '"dailyC" if it.get("equip") else "daily"', '"daily"', "not by which stats sold"),
        ("a refused sale is written off", "discord.py", 'if not landed(post("big_sales", embeds=[emb])) and', 'if not post("big_sales", embeds=[emb]) and False and', "refused: the sale isn't counted"),
        ("commit ids reach players", "sitenotes.py", '("commit id", re.compile(', '("commit id", re.compile("zzzz" + ', "held back: a commit id"),
        ("a broken switch file turns posts on", "messages.py", ".get(name) is True", ".get(name)", "anything but a plain true")):
        d = tempfile.mkdtemp(); shutil.copytree(TOOLS, d + "/tools", ignore=shutil.ignore_patterns("__pycache__")); os.makedirs(d + "/worker/src"); shutil.copy(ROOT + "/worker/src/hold.js", d + "/worker/src/"); p = d + "/tools/" + f; src = open(p, encoding="utf-8").read()
        if src.count(a) != 1: ok("planted fault caught: " + name, False, "could not be planted"); continue
        open(p, "w", encoding="utf-8").write(src.replace(a, b)); r = subprocess.run([sys.executable, os.path.abspath(__file__)], capture_output=True, text=True, env=dict(os.environ, TOOLS=d + "/tools"))
        ok("planted fault caught: " + name, any(x.startswith("FAIL") and want in x for x in r.stdout.splitlines()) and "checks ran" in r.stdout, r.stdout[-300:] + r.stderr[-300:])
print((str(fails) + " failed" if fails else "all passed") + ", checks ran"); sys.exit(1 if fails else 0)
