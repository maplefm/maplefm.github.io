"""#big-sales: a sale that reaches us after its scan file's time still posts, and a sale past the per-run cap waits for
the next run instead of being marked done. Nov 29 2026: 10 of 39 qualifying sales in a week never posted."""
import json, os, sys, tempfile, time, shutil
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import discord as dc
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)))
    if not cond: fails.append(name)
tmp = tempfile.mkdtemp(); data = os.path.join(tmp, "data"); os.makedirs(data)
now = int(time.time())
items = ["Item%d" % i for i in range(12)]
json.dump({"rows": [{"item": n, "kind": "sale", "typ": 400000, "salesN": 9, "conf": "watched"} for n in items]}, open(os.path.join(data, "summary.json"), "w"))
def row(s, i, p, ago): return {"s": s, "i": i, "p": p, "q": 1, "t": now - ago - 60, "ss": now - ago, "so": True, "r": "FM1", "c": 1}
def write(rows):
    # the file's own time is an hour old: rows were added to it after (the case that never posted)
    docs = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 3600)), "src": "watcher-shop", "who": w, "rows": rows} for w in ("Zik", "laclac")]
    json.dump(docs, open(os.path.join(data, "inbox.json"), "w"))
sent = []
dc.post = lambda kind, content=None, embeds=None, **k: sent.append((kind, json.dumps(embeds))) or True
dc.icon_url = lambda n: ""
stp = os.path.join(tmp, "s.json")
json.dump({"sales_mark": now - 600, "sales_v2": now - 7200}, open(stp, "w"))
write([row("Late", "Item0", 900000, 1800)])
dc.job_sales(data, stp)
ok("a sale added after its file's time posts", len(sent) == 1 and "Late" in sent[0][1], sent)
dc.job_sales(data, stp)
ok("and posts once", len(sent) == 1, len(sent))
sent.clear()
write([row("S%d" % k, items[k + 1], 300000 + k * 1000, 600) for k in range(11)])
dc.job_sales(data, stp)
ok("at most %d a run" % dc.MAX_SALES, len(sent) == dc.MAX_SALES, len(sent))
dc.job_sales(data, stp)
ok("the rest post on the next run", len(sent) == 11, len(sent))
ok("each sale once", len(set(s[1] for s in sent)) == 11)
sent.clear()
write([row("Old", "Item11", 800000, 2 * 86400)])
dc.job_sales(data, stp)
ok("a sale from two days ago doesn't post", not sent, sent)
# first run on the new rule: what's there is taken as done, no burst
st2 = os.path.join(tmp, "s2.json"); json.dump({"sales_mark": now - 600}, open(st2, "w"))
write([row("B%d" % k, items[k], 500000, 3600) for k in range(5)])
dc.job_sales(data, st2)
ok("first run on the new rule posts nothing from the backlog", not sent, sent)
dc.job_sales(data, st2)
ok("and doesn't post it later either", not sent, sent)
# the owner's partner counts as several viewers: his sale posts with nobody else seeing the listing; anyone else's waits
sent.clear()
st3 = os.path.join(tmp, "s3.json"); json.dump({"sales_mark": now - 600, "sales_v2": now - 7200}, open(st3, "w"))
tag = json.load(open(os.path.join(ROOT, "data", "pay.json")))["unpaid_tags"][0]
at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 3600))
json.dump([{"at": at, "src": "watcher-shop", "who": "Partner", "inbox": tag + "aaaa", "rows": [row("PSolo", "Item3", 700000, 600)]},
           {"at": at, "src": "watcher-shop", "who": "Zik", "rows": [row("ZSolo", "Item4", 650000, 600)]}], open(os.path.join(data, "inbox.json"), "w"))
dc.job_sales(data, st3)
ok("the partner's sale posts on his read alone", any("PSolo" in x[1] for x in sent), sent)
ok("another scanner's lone read still waits for a second viewer", not any("ZSolo" in x[1] for x in sent), sent)
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
