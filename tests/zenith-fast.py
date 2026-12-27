"""Zenith's fast lane, the pump's half (Nov 29 2026): the 15-second check reads Zenith's fast rows (FAST_DOCS from
/inbox/fast?world=zenith) with DISCORD_WORLD=Zenith and puts the deal in the outbox for the Worker to post at once.
Same checks as the 5-minute pass: a trusted scanner, Zenith-labeled rows only, the daily ping cap. The fast and slow
runs share one record of posted deals, so the same deal down both posts once. A Zenith row never reaches Windia's
deals, and a Windia row never reaches Zenith's."""
import json, os, sys, tempfile, time, shutil, subprocess
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)))
    if not cond: fails.append(name)
tmp = tempfile.mkdtemp(); data = os.path.join(tmp, "data"); os.makedirs(data)
now = int(time.time())
at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 60))
def row(s, i, p, w=None, t=None): return dict({"s": s, "i": i, "p": p, "q": 1, "t": t or now - 60, "r": "FM2", "c": 3}, **({"w": w} if w else {}))
srow = {"item": "Cromi", "kind": "sale", "typ": 1000000, "salesN": 9, "conf": "watched", "basis": "24h", "typWho": ["Brann", "Bo"]}
summ = {"rows": [srow], "who": [{"name": "Brann", "sales": 500}, {"name": "Guest", "sales": 0}]}
json.dump(summ, open(os.path.join(data, "summary-zenith.json"), "w")); json.dump(summ, open(os.path.join(data, "summary.json"), "w"))
json.dump([], open(os.path.join(data, "inbox-zenith.json"), "w")); json.dump([], open(os.path.join(data, "inbox.json"), "w"))
fast = os.path.join(tmp, "fastz.json")
box = os.path.join(data, "discord_zenith_out.json")
def run(world, state, fastdocs=None, hooks=None):
    env = dict(os.environ, DISCORD_HOOKS=json.dumps(hooks or {"mega_deals": "http://127.0.0.1:9/never"}))
    env.pop("DISCORD_WORLD", None); env.pop("FAST_DOCS", None)
    if world: env.update(DISCORD_WORLD=world, DISCORD_OUTBOX=box)
    if fastdocs is not None: json.dump(fastdocs, open(fast, "w")); env["FAST_DOCS"] = fast
    return subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, %r); import discord as d; d.icon_url = lambda n: ''; d.resale = lambda typ, u, s, others, now: typ * 0.95; d.job_deals(%r, %r, %r)" % (os.path.join(ROOT, "tools"), data, os.path.join(data, "summary-zenith.json" if world else "summary.json"), state)], env=env, capture_output=True, text=True)
outbox = lambda: json.load(open(box)) if os.path.exists(box) else []
zstate = os.path.join(data, "discord_deals_zenith.json")
# 1. a Zenith deal in the fast lane, caught by a trusted scanner: in the outbox at once
fd = [{"at": at, "src": "watcher-shop", "who": "Brann", "inbox": "fast-ab12", "fast": 1, "world": "Zenith", "rows": [row("ZenSeller", "Cromi", 500000, "Zenith"), row("WinSeller", "Cromi", 400000)]}]
r = run("Zenith", zstate, fd)
o = outbox()
ok("a fast Zenith deal goes in the outbox", len(o) == 1 and o[0]["kind"] == "mega_deals" and "ZenSeller" in json.dumps(o), (o, r.stderr[-400:]))
ok("a Windia row in the fast docs never becomes a Zenith deal", "WinSeller" not in json.dumps(o))
u = (o[0]["embeds"][0].get("url", "") if o else "")
# Dec 22 2026 (owner directive section 14): a Mega Deals post is inside the members' hold, so its link names no seller
# and no price: a random code the deal feed keeps with the deal, which the Worker's /link/<code> answers
import re as _re
lid = (_re.search(r"[?&]L=([A-Za-z0-9_-]{16})(&|$)", u) or [None, None])[1]
feedz = json.load(open(os.path.join(data, "discord_dealfeed_zenith.json"))) if os.path.exists(os.path.join(data, "discord_dealfeed_zenith.json")) else []
ok("its link opens Zenith with a code, never the seller or price", lid and "&w=zenith" in u and "ref=dc-mega-zenith" in u and "&t=" in u and "ZenSeller" not in u and not _re.search(r"[?&][sp]=", u), u)
bl = subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, %r); import discord as d; print(d.board_link('mega', 'Work Gloves', 'SellerQq', 12345, t=1, code='abcdefghijklmnop'))" % os.path.join(ROOT, "tools")], capture_output=True, text=True).stdout.strip()
ok("the link builder never puts the seller or price beside a code", "L=abcdefghijklmnop" in bl and "SellerQq" not in bl and "12345" not in bl, bl)
ok("the Zenith deal feed keeps that code with the deal, for the Worker to answer", any(d.get("lid") == lid and d.get("s") == "ZenSeller" for d in feedz), feedz[-1:])
# 2. the same deal on the slow path (the pump's 5-minute pass, now in the Zenith inbox): posts nothing new
json.dump([{"at": at, "src": "watcher-shop", "who": "Brann", "inbox": "ab12cdef", "rows": [row("ZenSeller", "Cromi", 500000, "Zenith")]}], open(os.path.join(data, "inbox-zenith.json"), "w"))
run("Zenith", zstate)
ok("the same deal down the slow path posts once", len(outbox()) == 1, outbox())
run("Zenith", zstate, fd)
ok("and the fast path again posts nothing", len(outbox()) == 1, outbox())
# 3. an untrusted scanner's fast row: no deal (same rule as the slow path)
os.remove(box); json.dump([], open(os.path.join(data, "inbox-zenith.json"), "w"))
run("Zenith", os.path.join(data, "s2.json"), [{"at": at, "src": "watcher-shop", "who": "Nobody", "inbox": "fast-cd34", "fast": 1, "world": "Zenith", "rows": [row("Other", "Cromi", 450000, "Zenith")]}])
ok("an untrusted scanner's fast row posts nothing", not outbox(), outbox())
# 4. the daily ping cap holds on the fast path
st = {"deals_by": {time.strftime("%Y-%m-%d") + "|brann": 12}}
json.dump(st, open(os.path.join(data, "s3.json"), "w"))
run("Zenith", os.path.join(data, "s3.json"), fd)
ok("a scanner over the daily ping cap posts nothing", not outbox(), outbox())
# 5. Windia's fast check never posts a Zenith row
sent = os.path.join(tmp, "sent.txt")
r = run(None, os.path.join(data, "sw.json"), fd, hooks={"mega_deals": "http://127.0.0.1:9/never"})
ok("Windia's fast check never reads the Zenith row", "ZenSeller" not in r.stdout + r.stderr and not os.path.exists(box), r.stdout[-300:])
wf = json.load(open(os.path.join(data, "discord_dealfeed.json")))
ok("but does see its own Windia row (nobody answers at this address, so it isn't marked posted)", "winseller" in json.dumps(wf) and not any(e.get("sent") for e in wf), wf)
# 6. tools/zflush.py sends only Mega Deals from the last 10 minutes, and never without a key
sys.path.insert(0, os.path.join(ROOT, "tools")); import zflush
json.dump([{"id": "a", "t": now - 30, "kind": "mega_deals", "embeds": []}, {"id": "b", "t": now - 3600, "kind": "mega_deals"}, {"id": "c", "t": now - 30, "kind": "big_sales"}], open(box, "w"))
os.environ.pop("INBOX_PULL_KEY", None)
ok("no key, no call", zflush.main(box) == "no key")
got = {}
class Resp:
    def __init__(s): pass
    def __enter__(s): return s
    def __exit__(s, *a): pass
    def read(s): return b'{"posted":1}'
def fake(req, timeout=0): got["body"] = json.loads(req.data); got["auth"] = req.headers.get("Authorization"); return Resp()
zflush.urllib.request.urlopen = fake; os.environ["INBOX_PULL_KEY"] = "k123"
res = zflush.main(box)
ok("zflush sends the fresh Mega Deal only", [e["id"] for e in got["body"]["box"]] == ["a"], got)
ok("with the pull key, never printed", got["auth"] == "Bearer k123" and "k123" not in res, res)
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
