"""Checks the Mega Deals repeat rules in tools/discord.py job_deals, offline: nothing is posted.
  python3 tests/deals-repeat.py
1. one seller's three copies of an item post once, not three times in 18 seconds (LoNaim, Nov 22);
2. a repriced listing posts again only when the price drops 25% or more (Chimte's fan: 110K then 65K);
3. no item posts more than ITEM_CAP times a day, except one with ITEM_BEAT times the profit of the item's best post (Dec 25
   2026: the first three of a day aren't its best three).
4. one seller whose name two scans spelled with look-alike letters is one seller.
Then it plants faults in a copy. DISCORD_PY=<file> checks another copy of tools/discord.py."""
import importlib.util, json, os, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
os.environ.pop("DISCORD_HOOKS", None); os.environ.pop("DISCORD_HOOK_DEALS", None)
SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "discord.py")
sp = importlib.util.spec_from_file_location("discord_deals", os.environ.get("DISCORD_PY") or SRC); D = importlib.util.module_from_spec(sp); sp.loader.exec_module(D)
D.resale = lambda typ, u, s, others, now: typ * 0.95      # what other shops ask and got: tests/deal-resale.py
sent = []
D.post = lambda kind, content=None, embeds=None, **k: sent.append(embeds[0]["description"]) or True
D.scan_docs = lambda data_dir: iter(())
D.icon_url = lambda i: None
fails = 0
def ok(name, cond, extra=""):
    global fails
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(extra) if extra != "" else ""))
    if not cond: fails += 1
tmp = tempfile.mkdtemp()
state, summ = os.path.join(tmp, "discord_deals.json"), os.path.join(tmp, "summary.json")
who = [{"name": "dopdop", "sales": 500}, {"name": "brann", "sales": 500}]
def run(rd_by_item):
    rows = [{"item": i, "equip": True, "typ": 500000, "rd": rd} for i, rd in rd_by_item.items()]
    json.dump({"rows": rows, "who": who}, open(summ, "w"))
    D.job_deals(tmp, summ, state)
def rd(s, p, typ=600000, by="dopdop"):
    return {"s": s, "p": p, "q": 1, "t": int(time.time()), "typ": typ, "n": 4, "who": ["brann"], "by": by, "grade": "+5 LUK", "g": 5}

# 1. three copies, three fast-lane runs 18 seconds apart
for p in (349999, 399999, 300000): run({"Emerald Earrings": [rd("LoNaim", p)]})
ok("one seller's copies of one item post once a day", len(sent) == 1, len(sent))
# 2. a reprice: 110K then 105K (no post), then 65K (posts)
sent.clear()
run({"Korean Fan": [rd("Chimte", 110000, 280000)]}); run({"Korean Fan": [rd("Chimte", 105000, 280000)]})
ok("a small price cut does not post again", len(sent) == 1, len(sent))
run({"Korean Fan": [rd("Chimte", 65000, 280000)]})
ok("a 25%+ price cut posts again", len(sent) == 2, len(sent))
why = lambda: {k.split("|")[0]: v[1] for k, v in json.load(open(state)).get("deals_skip", {}).items()}
ok("why a deal found was not posted is on record: the seller's item was posted today", why() == {"lonaim": "repeat", "chimte": "repeat"}, why())
# 3. item cap: six different sellers of one item in a day
sent.clear()
for k in range(6): run({"Blue Sauna Robe": [rd("seller%d" % k, 200000)]})
ok("no item posts more than ITEM_CAP times a day", len(sent) == D.ITEM_CAP, len(sent)); ok("... and the ones over it are on record", [why().get("seller%d" % k) for k in range(6)] == [None] * 3 + ["cap"] * 3, why())
# a much better one still goes out: best so far 370K profit (typ 600K less 5%, at 200K); twice that is 740K
def more(s, p, q=1): n = len(sent); run({"Blue Sauna Robe": [dict(rd(s, p), q=q)]}); return len(sent) - n
ok("over the limit, a little better isn't enough", (more("bit", 100000), why().get("bit")) == (0, "cap"), why())
ok("over the limit, half as much again isn't enough", (more("half", 170000, 1), more("half2", 290000, 2), why().get("half2")) == (0, 0, "cap"), why())
ok("nothing on record as an extra post yet", json.load(open(state)).get("deals_extra") == [], json.load(open(state)).get("deals_extra"))
ok("over the limit, twice the best profit is posted", more("much", 200000, 2) == 1, why())
ex = json.load(open(state))["deals_extra"]
ok("... and on record with its profit and the best before it", [x[1:] for x in ex] == [["Blue Sauna Robe", 200000, 740000, 370000]], ex)
ok("... and the next has to be twice that one", (more("same", 190000, 3), why().get("same")) == (0, "cap"), why())
ok("... its own seller's repeat rule stays", (more("seller0", 190000, 4), why().get("seller0")) == (0, "repeat"), why())
run({"Red Cape": [rd("r1", 200000)]}); st0 = json.load(open(state)); [st0["deals_item"].__setitem__(k, 3) for k in st0["deals_item"] if k.endswith("red cape")]; del st0["deals_top"]; json.dump(st0, open(state, "w")); n = len(sent); run({"Red Cape": [dict(rd("r2", 100000), q=9)]})
ok("on the day this starts, with no best on record: the plain limit", len(sent) == n, len(sent) - n)
n0 = len(sent); D.hold.ask, ask = lambda op, rows, *a, **k: [{"start": 0, "ok": False} for _ in rows], D.hold.ask; run({"Later Cape": [rd("latest", 200000)]}); D.hold.ask = ask
ok("one whose 12 minutes are over is not posted, and on record as late", len(sent) == n0 and why().get("latest") == "late", why())
# 4. the day is an Eastern one: the limit starts again at midnight there, not at 7 PM (UTC's midnight), clock changes included
import calendar
real = time.time
for name, late, midnight in (("winter", "2026-12-22T04:59:30", "2026-12-22T05:00:10"), ("summer", "2026-07-02T03:59:30", "2026-07-02T04:00:10"),
                             ("the day clocks go forward", "2027-03-15T03:59:30", "2027-03-15T04:00:10"), ("the day clocks go back", "2026-11-02T04:59:30", "2026-11-02T05:00:10")):
    at = lambda s: calendar.timegm(time.strptime(s, "%Y-%m-%dT%H:%M:%S")); sent.clear(); [os.remove(f) for f in (state, os.path.join(tmp, "discord_dealfeed.json")) if os.path.exists(f)]
    for h in range(6): time.time = lambda h=h: at(late) - (5 - h) * 3600; run({"Blue Sauna Robe": [rd("eve%d" % h, 200000)]})
    n = len(sent); time.time = lambda: at(midnight); run({"Blue Sauna Robe": [rd("morning", 200000)]})
    ok("the daily limit holds through 7 PM and starts again at midnight Eastern: " + name, n == D.ITEM_CAP and len(sent) == n + 1, (n, len(sent)))
time.time = real
# 5. the record behind the Mega Deals tab holds the whole day (it kept the last 400, about 7 hours in Windia)
fp = os.path.join(tmp, "discord_dealfeed.json"); now = int(time.time())
json.dump([{"t": now - 86400 * 2 + k * 100, "key": "k%d" % k, "item": "Made Up Item", "p": 1, "s": "x"} for k in range(1728)], open(fp, "w"))
run({"Work Gloves": [rd("feedseller", 200000)]}); fd = D.hold.deals(json.load(open(fp)))
ok("every deal of the last 24 hours stays on record, older ones go", len([1 for x in fd if now - x["t"] <= 86400]) >= 865 and min(x["t"] for x in fd) >= now - D.hold.KEEP_S - 5 and fd[-1]["s"] == "feedseller", (len(fd), now - fd[0]["t"]))
# 6. a small deal read by two scanners in one run is one entry
D.scan_docs = lambda p: iter([(w, {"src": "watcher-shop", "rows": [{"s": "TwiceSeen", "i": "Made Up Potion", "p": 700, "q": 1, "t": int(time.time()), "r": "FM3", "c": 2}]}) for w in ("dopdop", "brann")])
json.dump({"rows": [{"item": "Made Up Potion", "typ": 1000, "kind": "sale", "n": 50, "salesN": 50, "n7": 50, "basis": "24h", "typWho": ["dopdop", "brann", "third"]}], "who": who}, open(summ, "w")); D.firm = lambda it: bool(it)
D.job_deals(tmp, summ, state); D.scan_docs = lambda p: iter(())
fd = [x for x in D.hold.deals(json.load(open(fp))) if x["s"] == "TwiceSeen"]; ok("a small deal two scanners read in one run is listed once", len(fd) == 1 and fd[0]["ping"] is False, len(fd))
# 7. one seller, read with look-alike letters (l and I, t and f) by two scans: the same shop, so one post (Jan 1 2027)
def posts(rows): n = len(sent); [run({i: [rd(s, p, t)]}) for i, s, p, t in rows]; return len(sent) - n
ok("the same listing read with the seller's name spelled another way is posted once", posts([("Bath Robe", "SelIerTwo", 200000, 600000), ("Bath Robe", "SellerTwo", 200000, 600000), ("Bath Robe", "Sellerfwo", 200000, 600000)]) == 1)
ok("... and is on the list once", len([x for x in D.hold.deals(json.load(open(fp))) if x["item"] == "Bath Robe"]) == 1)
ok("... a small price cut under the other spelling doesn't post either", posts([("Bath Robe", "SellerTwo", 190000, 600000)]) == 0)
ok("... a 25%+ cut does, once", posts([("Bath Robe", "SellerTwo", 120000, 600000), ("Bath Robe", "SelIerTwo", 118000, 600000)]) == 1)
ok("another seller's is still posted", posts([("Bath Robe", "Somebody", 200000, 600000)]) == 1)
ok("what was written down stays as it was read", {k for k in json.load(open(state))["deals_last"] if k.endswith("|bath robe")} == {"sellertwo|bath robe", "somebody|bath robe"}, [k for k in json.load(open(state))["deals_last"] if "robe" in k])
good, D.post = D.post, lambda *a, **k: D.LAST.update(unsent=True) or False
run({"Bath Towel": [rd("SelIerTry", 200000)]}); D.post = good; n = len(sent); run({"Bath Towel": [rd("SellerTry", 200000)]})
fd = [x for x in D.hold.deals(json.load(open(fp))) if x["item"] == "Bath Towel"]; ok("a post that failed is tried again under the other spelling, and is one entry", len(sent) == n + 1 and len(fd) == 1 and bool(fd[0].get("sent")), (len(sent) - n, fd))
st = json.load(open(state))
ok("state keeps the repeat memory", "deals_last" in st and "deals_item" in st, sorted(st))
if not fails and not os.environ.get("DISCORD_PY"):
    src = open(SRC, encoding="utf-8").read(); d = os.path.dirname(os.path.abspath(SRC))
    for name, a, b, want in (("the limit is gone", ">= ITEM_CAP and not", ">= 99 and not", "no item posts more than"), ("any better one goes out", "flip >= ITEM_BEAT *", "flip >=", "a little better isn't enough"),
                             ("nothing gets past the limit", "flip >= ITEM_BEAT *", "flip >= 99 *", "twice the best profit"), ("the best isn't kept up", "max(int(flip), topped.get(ik, 0))", "topped.get(ik) or int(flip)", "has to be twice that one"),
                             ("the seller's letters count again", 'return "|".join([who_is(s)] + rest)', "return str(k)", "spelled another way is posted once"), ("the extra posts aren't written down", "extra.append(", "list().append(", "on record with its profit")):
        f = os.path.join(d, "planted-%d.py" % os.getpid()); open(f, "w", encoding="utf-8").write(src.replace(a, b))
        try: o = subprocess.run([sys.executable, os.path.abspath(__file__)], env=dict(os.environ, DISCORD_PY=f), capture_output=True, text=True)
        finally: os.remove(f)
        ok("planted: " + name, src.count(a) == 1 and "Traceback" not in o.stderr and any(l.startswith("FAIL") and want in l for l in o.stdout.splitlines()), (src.count(a), o.stdout[-300:], o.stderr[-200:]))
print(fails and "%d failed" % fails or "all passed"); sys.exit(1 if fails else 0)
