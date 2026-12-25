"""Checks the Mega Deals repeat rules in tools/discord.py job_deals, offline: nothing is posted.
  python3 tests/deals-repeat.py
1. one seller's three copies of an item post once, not three times in 18 seconds (LoNaim, Nov 22);
2. a repriced listing posts again only when the price drops 25% or more (Chimte's fan: 110K then 65K);
3. no item posts more than ITEM_CAP times a day."""
import json, os, sys, tempfile, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
os.environ.pop("DISCORD_HOOKS", None); os.environ.pop("DISCORD_HOOK_DEALS", None)
import discord as D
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
st = json.load(open(state))
ok("state keeps the repeat memory", "deals_last" in st and "deals_item" in st, sorted(st))
print(fails and "%d failed" % fails or "all passed"); sys.exit(1 if fails else 0)
