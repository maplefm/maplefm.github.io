"""The partner's Mega Deals have no daily cap; anyone else's stop at PING_CAP a day (owner, Dec 1 2026)."""
import json, os, sys, tempfile, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import discord as D
now = int(time.time()); day = time.strftime("%Y-%m-%d")
def run(who, tag):
    d = tempfile.mkdtemp(); os.makedirs(os.path.join(d, "data"))
    items = [f"Test Item {k}" for k in range(D.PING_CAP + 6)]
    rows = [{"s": f"Seller{k}", "i": it, "p": 5000, "q": 1, "t": now - 60, "c": 1, "r": "FM1"} for k, it in enumerate(items)]
    json.dump([{"who": who, "inbox": tag, "src": "watcher-shop", "at": "2026-12-01T00:00:00+00:00", "rows": rows}], open(os.path.join(d, "data", "inbox.json"), "w"))
    summ = {"who": [{"name": who, "sales": 500}], "rows": [{"item": it, "typ": 10000, "kind": "sale", "basis": "24h", "salesN": 9, "typWho": ["someoneelse", "another"], "conf": "verified"} for it in items]}
    json.dump(summ, open(os.path.join(d, "summary.json"), "w"))
    st = os.path.join(d, "state.json"); json.dump({"deals_by": {f"{day}|{who.lower()}": D.PING_CAP}}, open(st, "w"))
    posts = []; D.post = lambda kind, **k: posts.append(kind) or True
    D.job_deals(os.path.join(d, "data"), os.path.join(d, "summary.json"), st)
    return len([p for p in posts if p == "mega_deals"])
pa = run("Partner", "7dae"); other = run("Someone", "abcd")
print("partner past the cap:", pa, "| another scanner past the cap:", other)
assert pa > 0, "the partner's deals must post past the daily cap"
assert other == 0, "anyone else stops at the daily cap"
print("deals partner cap ok")
