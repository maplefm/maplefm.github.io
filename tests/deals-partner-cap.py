"""The partner's Mega Deals have no daily cap; anyone else's stop at PING_CAP a day (owner, Dec 1 2026)."""
import json, os, sys, tempfile, time
import shutil
# discord.py reads the partner's install tag from data/pay.json beside its own folder. Run a copy of tools/ next to a
# pay.json that lists a made-up tag, so no real install tag is in this public test (Dec 19 2026).
_root = tempfile.mkdtemp(); os.makedirs(os.path.join(_root, "data"))
shutil.copytree(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"), os.path.join(_root, "tools"))
os.makedirs(os.path.join(_root, "worker", "src"))      # the head start's rules (tools/hold.py reads them there)
shutil.copy(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "worker", "src", "hold.js"), os.path.join(_root, "worker", "src"))
json.dump({"unpaid_tags": ["9c9c"]}, open(os.path.join(_root, "data", "pay.json"), "w"))
sys.path.insert(0, os.path.join(_root, "tools"))
import discord as D
D.resale = lambda typ, u, s, others, now: typ * 0.95      # what other shops ask and got: tests/deal-resale.py
now = int(time.time()); day = D.et_day(now)      # the daily limits are an Eastern day's (tools/discord.py)
def run(who, tag, p=50000, typ=100000):
    d = tempfile.mkdtemp(); os.makedirs(os.path.join(d, "data"))
    items = [f"Test Item {k}" for k in range(D.PING_CAP + 6)]
    rows = [{"s": f"Seller{k}", "i": it, "p": p, "q": 1, "t": now - 60, "c": 1, "r": "FM1"} for k, it in enumerate(items)]
    json.dump([{"who": who, "inbox": tag, "src": "watcher-shop", "at": "2026-12-01T00:00:00+00:00", "rows": rows}], open(os.path.join(d, "data", "inbox.json"), "w"))
    summ = {"who": [{"name": who, "sales": 500}], "rows": [{"item": it, "typ": typ, "kind": "sale", "basis": "24h", "salesN": 9, "typWho": ["someoneelse", "another"], "conf": "verified"} for it in items]}
    json.dump(summ, open(os.path.join(d, "summary.json"), "w"))
    st = os.path.join(d, "state.json"); json.dump({"deals_by": {f"{day}|{who.lower()}": D.PING_CAP}}, open(st, "w"))
    posts = []; D.post = lambda kind, **k: posts.append(kind) or True
    D.job_deals(os.path.join(d, "data"), os.path.join(d, "summary.json"), st)
    fp = os.path.join(d, "discord_dealfeed.json"); feed = json.load(open(fp)) if os.path.exists(fp) else []
    return len([x for x in posts if x == "mega_deals"]), [x for x in feed if x.get("item")]      # not the job's own report
(pa, _), (other, _) = run("Partner", "9c9c"), run("Someone", "abcd")
print("partner past the cap:", pa, "| another scanner past the cap:", other)
assert pa > 0, "the partner's deals must post past the daily cap"
assert other == 0, "anyone else stops at the daily cap"
# the ping bar (owner, Dec 1 2026): a +4,500 flip, 50% under, stays off Discord but reaches the board's deal feed
small, feed = run("Partner", "9c9c", p=5000, typ=10000)
assert small == 0, "a deal under PING_FLIP_MIN must not ping Discord"
assert feed and all(x.get("ping") is False for x in feed), "small deals still reach the feed, marked ping false"
print("small deals: %d pings, %d in the feed" % (small, len(feed)))
print("deals partner cap ok")
