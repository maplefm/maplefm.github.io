"""Live sale posts are surprises only (Nov 29 2026): sold well above usual, a record for the item, or the first sale of an
item. Each sale posts once, at most MAX_SALES a run (the rest next run), by the sale's own time, never from two days
ago, nothing from the backlog on the first run, and a lone read waits for a second viewer unless it's the partner's."""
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
rows = [{"item": n, "kind": "sale", "typ": 400000, "hi": 450000, "salesN": 12, "conf": "watched"} for n in items]
rows.append({"item": "Gear", "kind": "sale", "typ": 50000, "hi": 60000, "salesN": 12, "conf": "watched", "equip": True})
json.dump({"rows": rows}, open(os.path.join(data, "summary.json"), "w"))
real = json.load(open(os.path.join(ROOT, "data", "itemdb.json")))["items"]
rare = next(x[0] for x in real if x and x[0] not in items and "Scroll" not in x[0])
def row(s, i, p, ago, **k): return dict({"s": s, "i": i, "p": p, "q": 1, "t": now - ago - 60, "ss": now - ago, "so": True, "r": "FM1", "c": 1}, **k)
def write(rs):
    # the file's own time is an hour old: rows were added to it after
    docs = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 3600)), "src": "watcher-shop", "who": w, "rows": rs} for w in ("Zik", "laclac")]
    json.dump(docs, open(os.path.join(data, "inbox.json"), "w"))
sent = []
dc.post = lambda kind, content=None, embeds=None, **k: sent.append((kind, json.dumps(embeds))) or True
dc.icon_url = lambda n: ""
def fresh(name, **extra):
    p = os.path.join(tmp, name); json.dump(dict({"sales_mark": now - 600, "sales_v3": now - 7200, "sales_hi": {n: 450000 for n in items}}, **extra), open(p, "w")); return p
stp = fresh("s.json")
write([row("Above", "Item0", 900000, 1800), row("Plain", "Item1", 420000, 1800)])
dc.job_sales(data, stp)
ok("a sale at 2.25x its typical posts as well above usual", len(sent) == 1 and "Above" in sent[0][1] and "well above usual" in sent[0][1], sent)
ok("an ordinary sale doesn't post", not any("Plain" in s[1] for s in sent), sent)
ok("the post opens the sale on the board in its world, and the list form", "/?q=Item0&s=" in sent[0][1] and "&k=sold&w=windia&ref=dc-sale-windia" in sent[0][1] and "market.html?w=windia&ref=dc-list-windia#new=Item0" in sent[0][1], sent[0][1][:300])
dc.job_sales(data, stp)
ok("and posts once", len(sent) == 1, len(sent))
sent.clear()
write([row("Rec", "Item2", 500000, 600), row("NotRec", "Item3", 480000, 600)])
dc.job_sales(data, stp)
ok("11% over the item's highest sale posts as a record", any("Rec" in s[1] and "Record sale" in s[1] for s in sent), sent)
ok("7% over doesn't", not any("NotRec" in s[1] for s in sent), sent)
sent.clear()
write([row("Rec2", "Item2", 520000, 300)])
dc.job_sales(data, stp)
ok("the next record is measured from the new high", not sent, sent)
sent.clear()
write([row("First", rare, 150000, 600)])
dc.job_sales(data, stp)
ok("the first sale of an item never seen sold posts", any("First sale seen" in s[1] for s in sent), sent)
sent.clear()
write([row("Second", rare, 160000, 300)])
dc.job_sales(data, stp)
ok("its second sale isn't a first", not sent, sent)
write([row("Fake", "Not A Real Item Name", 900000, 300)])
dc.job_sales(data, stp)
ok("a name that isn't a real item never posts", not sent, sent)
write([row("Eq2", "Gear", 120000, 300), row("Eq3", "Gear", 260000, 200)])
dc.job_sales(data, stp)
ok("an equip at 2.4x clean doesn't post (rolls sell high)", not any("Eq2" in s[1] for s in sent), sent)
ok("an equip at 5x and 250K+ does", any("Eq3" in s[1] for s in sent), sent)
sent.clear()
st4 = fresh("s4.json")
write([row("S%d" % k, items[k + 1], 900000 + k * 1000, 600) for k in range(11)])
dc.job_sales(data, st4)
ok("at most %d a run" % dc.MAX_SALES, len(sent) == dc.MAX_SALES, len(sent))
dc.job_sales(data, st4)
ok("the next run posts up to the day's cap of %d" % dc.SUR_DAY, len(sent) == dc.SUR_DAY, len(sent))
dc.job_sales(data, st4)
ok("and nothing more that day", len(sent) == dc.SUR_DAY, len(sent))
sent.clear()
st6 = fresh("s6.json")
write([row("A1", "Item5", 900000, 600), row("A2", "Item5", 950000, 500)])
dc.job_sales(data, st6)
ok("one post per item a day", len(sent) == 1, sent)
sent.clear()
st5 = fresh("s5.json")
write([row("Old", "Item11", 900000, 2 * 86400)])
dc.job_sales(data, st5)
ok("a sale from two days ago doesn't post", not sent, sent)
# first run on the surprise rule: it learns each item's high and posts nothing from the backlog
st2 = os.path.join(tmp, "s2.json"); json.dump({"sales_mark": now - 600}, open(st2, "w"))
write([row("B%d" % k, items[k], 900000, 3600) for k in range(5)])
dc.job_sales(data, st2)
ok("first run posts nothing from the backlog", not sent, sent)
dc.job_sales(data, st2)
ok("and doesn't post it later either", not sent, sent)
ok("and learned the highs", json.load(open(st2)).get("sales_hi", {}).get("Item0", 0) >= 900000, json.load(open(st2)).get("sales_hi"))
# the owner's partner counts as several viewers: his sale posts with nobody else seeing the listing; anyone else's waits
sent.clear()
st3 = fresh("s3.json")
tag = json.load(open(os.path.join(ROOT, "data", "pay.json")))["unpaid_tags"][0]
at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 3600))
json.dump([{"at": at, "src": "watcher-shop", "who": "Partner", "inbox": tag + "aaaa", "rows": [row("PSolo", "Item3", 900000, 600)]},
           {"at": at, "src": "watcher-shop", "who": "Zik", "rows": [row("ZSolo", "Item4", 950000, 600)]}], open(os.path.join(data, "inbox.json"), "w"))
dc.job_sales(data, st3)
ok("the partner's sale posts on his read alone", any("PSolo" in x[1] for x in sent), sent)
ok("another scanner's lone read still waits for a second viewer", not any("ZSolo" in x[1] for x in sent), sent)
# every surprise is kept for the item page's record line and the starred-item DMs, posted or past the day's cap
box = json.load(open(os.path.join(data, "discord_surprises.json")))
ok("surprises are kept for the DMs, each once", len(box) == len({x["key"] for x in box}) and any(x["item"] == "Item2" and x["why"] == "record" for x in box), [x["key"] for x in box][:5])
ok("capped surprises still reach the DMs", sum(1 for x in box if x["item"] in items[1:12]) >= dc.SUR_DAY + 1, len(box))
ok("each carries its world and item page", all(x["world"] == "Windia" and x.get("slug") for x in box), box[:1])
recs = json.load(open(os.path.join(data, "records-windia.json")))
ok("the record sale is saved for the item page", recs.get("Item2", {}).get("p") == 500000 and recs["Item2"].get("by"), recs.get("Item2"))
ok("a sale above usual is not called a record", "Item0" not in recs, recs.get("Item0"))
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
