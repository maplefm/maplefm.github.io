"""Mega Deals: a deal the owner's partner both priced and caught posts (his reads count as several viewers); the same
from another lone scanner still doesn't. Owner's call, Nov 29 2026."""
import json, os, sys, tempfile, time, shutil
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import discord as dc
dc.resale = lambda typ, u, s, others, now: typ * 0.95      # what other shops ask and got: tests/deal-resale.py
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)))
    if not cond: fails.append(name)
tmp = tempfile.mkdtemp(); data = os.path.join(tmp, "data"); os.makedirs(data)
now = int(time.time())
tag = json.load(open(os.path.join(ROOT, "data", "pay.json")))["unpaid_tags"][0]
at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 60))
json.dump([{"at": at, "src": "watcher-shop", "who": "Partner", "inbox": tag + "aaaa", "rows": [{"s": "x", "i": "Item0", "p": 1, "q": 1, "t": now - 60}]}], open(os.path.join(data, "inbox.json"), "w"))
def rd(s, by): return {"s": s, "p": 100000, "q": 1, "typ": 400000, "n": 3, "who": [by], "by": by, "t": now - 120, "r": "FM1", "c": 1, "grade": "Clean"}
summ = {"rows": [{"item": "Item1", "kind": "sale", "typ": 400000, "salesN": 9, "conf": "watched", "equip": True, "rd": [rd("PSeller", "Partner")]},
                 {"item": "Item2", "kind": "sale", "typ": 400000, "salesN": 9, "conf": "watched", "equip": True, "rd": [rd("ZSeller", "Brann")]}],
        "who": [{"name": "Brann", "sales": 500}]}
sp = os.path.join(data, "summary.json"); json.dump(summ, open(sp, "w"))
sent = []
dc.post = lambda kind, content=None, embeds=None, **k: sent.append((kind, json.dumps(embeds))) or True
dc.icon_url = lambda n: ""
stp = os.path.join(tmp, "d.json")
dc.job_deals(data, sp, stp)
ok("the partner's self-priced deal posts", any("PSeller" in s[1] for s in sent), sent)
ok("another scanner's self-priced deal still doesn't", not any("ZSeller" in s[1] for s in sent), sent)
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
