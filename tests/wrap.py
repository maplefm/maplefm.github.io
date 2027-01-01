"""Daily wrap (Nov 29 2026): one post per world after 1 AM Eastern for the day before, with the day's top sales (the
live posts' misread guard applies), how many sales were caught and by whom, the biggest movers; once a day."""
import json, os, sys, tempfile, time, shutil, datetime
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import discord as dc
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)))
    if not cond: fails.append(name)
tmp = tempfile.mkdtemp(); data = os.path.join(tmp, "data"); os.makedirs(data)
nowet = datetime.datetime.now(dc.ET)
if nowet.hour < 1: print("ok   skipped before 1 AM Eastern"); sys.exit(0)
y = (nowet - datetime.timedelta(days=1)).date()
noon = int(datetime.datetime.combine(y, datetime.time(12), dc.ET).timestamp())
rows = [{"item": "Cromi", "kind": "sale", "typ": 1000000, "salesN": 30, "conf": "watched", "mv": [0.4]},
        {"item": "Pan Lid", "kind": "sale", "typ": 150000, "salesN": 30, "conf": "watched", "mv": [-0.2]}]
json.dump({"rows": rows}, open(os.path.join(data, "summary.json"), "w"))
def row(s, i, p, t): return {"s": s, "i": i, "p": p, "q": 1, "t": t - 60, "ss": t, "so": True, "r": "FM1", "c": 1}
docs = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(noon)), "src": "watcher-shop", "who": w,
         "rows": [row("A", "Cromi", 1200000, noon), row("B", "Pan Lid", 160000, noon), row("Bad", "Pan Lid", 9000000, noon), row("Old", "Cromi", 5000000, noon - 2 * 86400)]} for w in ("Brann", "dopdop")]
json.dump(docs, open(os.path.join(data, "inbox.json"), "w"))
sent = []
dc.post = lambda kind, content=None, embeds=None, **k: sent.append((kind, json.dumps(embeds, ensure_ascii=False))) or True
stp = os.path.join(tmp, "w.json"); json.dump({"wrap_day": "2000-01-01"}, open(stp, "w"))
dc.job_wrap(data, stp)
ok("one wrap for yesterday", len(sent) == 1 and y.strftime("%b %-d") in sent[0][1], sent)
# Dec 5 2026: every Discord link opens the board on the item's card with the sale lit up, not the item page
ok("top sales lead with the biggest, linked to that sale on the board", "Cromi" in sent[0][1] and "/?q=Cromi&s=A&p=1200000&k=sold&w=windia" in sent[0][1], sent[0][1][:400])
ok("a 60x misread stays out", "9,000,000" not in sent[0][1], sent[0][1])
ok("a sale from another day stays out", "5,000,000" not in sent[0][1], sent[0][1])
ok("sales caught and scanners counted", "sales caught by" in sent[0][1], sent[0][1][:200])
ok("no movers for now, and no empty part in their place", "movers" not in sent[0][1] and [f["name"] for f in json.loads(sent[0][1])[0]["fields"]] == ["Top sales"], sent[0][1])
plain = sent[0][1]; dc.WRAP_MOVERS = True; json.dump({"wrap_day": "2000-01-01"}, open(stp, "w")); dc.job_wrap(data, stp); dc.WRAP_MOVERS = False
with_movers = json.loads(sent.pop()[1])[0]
ok("switched on they are listed, and the rest of the post is the same", "Cromi" in str(with_movers["fields"].pop()) and with_movers == json.loads(plain)[0], with_movers)
dc.job_wrap(data, stp)
ok("once a day", len(sent) == 1, len(sent))
st2 = os.path.join(tmp, "w2.json"); json.dump({}, open(st2, "w")); sent.clear()
dc.job_wrap(data, st2)
ok("first run posts nothing", not sent, sent)
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
