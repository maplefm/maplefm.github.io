"""Zenith on Discord (Nov 29 2026): DISCORD_WORLD=Zenith reads only Zenith-tagged rows from inbox-zenith.json and
Zenith's own board, and every post goes to the outbox file for #zenith-market, never a webhook; Windia's run never
reads a Zenith row."""
import json, os, sys, tempfile, time, shutil, subprocess
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)))
    if not cond: fails.append(name)
tmp = tempfile.mkdtemp(); data = os.path.join(tmp, "data"); os.makedirs(data)
now = int(time.time())
at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 3600))
def row(s, i, p, w=None): return dict({"s": s, "i": i, "p": p, "q": 1, "t": now - 700, "ss": now - 600, "so": True, "r": "FM2", "c": 3}, **({"w": w} if w else {}))
tag = json.load(open(os.path.join(ROOT, "data", "pay.json")))["unpaid_tags"][0]
json.dump([{"at": at, "src": "watcher-shop", "who": "Partner", "inbox": tag, "rows": [row("ZenSeller", "Cromi", 3000000, "Zenith")]}], open(os.path.join(data, "inbox-zenith.json"), "w"))
json.dump([{"at": at, "src": "watcher-shop", "who": "Partner", "inbox": tag, "rows": [row("WinSeller", "Cromi", 2900000)]}], open(os.path.join(data, "inbox.json"), "w"))
srow = {"item": "Cromi", "kind": "sale", "typ": 1300000, "salesN": 9, "conf": "watched"}
json.dump({"rows": [srow]}, open(os.path.join(data, "summary-zenith.json"), "w"))
json.dump({"rows": [srow]}, open(os.path.join(data, "summary.json"), "w"))
box = os.path.join(data, "discord_zenith_out.json")
def run(world, state, hooks):
    env = dict(os.environ, DISCORD_HOOKS=json.dumps(hooks))
    if world: env.update(DISCORD_WORLD=world, DISCORD_OUTBOX=box)
    json.dump({"sales_mark": now - 7200, "sales_v3": now - 7200, "sales_hi": {"Cromi": 1400000}}, open(state, "w"))
    return subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, %r); import discord as d; d.icon_url = lambda n: ''; d.job_sales(%r, %r)" % (os.path.join(ROOT, "tools"), data, state)], env=env, capture_output=True, text=True)
r = run("Zenith", os.path.join(data, "sz.json"), {"big_sales": "http://127.0.0.1:9/never"})
out = json.load(open(box)) if os.path.exists(box) else []
ok("the Zenith run puts its big sale in the outbox", len(out) == 1 and "ZenSeller" in json.dumps(out) and out[0]["kind"] == "big_sales", (out, r.stderr[-300:]))
ok("and never touches a webhook", "discord big_sales" not in r.stdout and "Connection refused" not in r.stdout + r.stderr, r.stdout[-300:])
ok("no Windia sale in the Zenith outbox", "WinSeller" not in json.dumps(out))
# every link carries its world and a ref tag (Nov 29 2026): the sale opens the board on that sale, in Zenith
emb = (out[0].get("embeds") or [{}])[0] if out else {}
u = emb.get("url", "")
ok("the Zenith sale links the board in Zenith on that sale", u.startswith("https://maplefm.gg/?q=Cromi&s=ZenSeller&p=3000000&k=sold") and "&w=zenith" in u and "ref=dc-sale-zenith" in u, u)
ok("its List it line opens the new listing form in Zenith", "market.html?w=zenith&ref=dc-list-zenith#new=Cromi" in emb.get("description", ""), emb.get("description", ""))
sys.path.insert(0, os.path.join(ROOT, "tools")); os.environ.pop("DISCORD_WORLD", None)
import importlib, discord as dw
ok("Windia deal links carry Windia, the post time and a ref", dw.board_link("mega", "Work Gloves", "Bob Shop", 900000, t=1796000000) == "https://maplefm.gg/?q=Work%20Gloves&s=Bob%20Shop&p=900000&t=1796000000&w=windia&ref=dc-mega-windia", dw.board_link("mega", "Work Gloves", "Bob Shop", 900000, t=1796000000))
ok("item page links carry the world and a ref", dw.item_link("wrap", "Work Gloves") == "https://maplefm.gg/item/work-gloves/?w=windia&ref=dc-wrap-windia", dw.item_link("wrap", "Work Gloves"))
dw.WORLD = "Zenith"
ok("a link with a code names no seller and no price (Dec 22 2026)", "&L=abcdefghijklmnop" in dw.board_link("mega", "Work Gloves", "Bob Shop", 900000, t=1796000000, code="abcdefghijklmnop") and "Bob" not in dw.board_link("mega", "Work Gloves", "Bob Shop", 900000, code="abcdefghijklmnop") and "&p=" not in dw.board_link("mega", "Work Gloves", "Bob Shop", 900000, code="abcdefghijklmnop"))
ok("Zenith links carry Zenith", dw.board_link("mega", "Cromi", "X", 5) .endswith("&w=zenith&ref=dc-mega-zenith") and dw.item_link("potd", "Cromi").endswith("?w=zenith&ref=dc-potd-zenith"))
# Dec 22 2026: a deal link carries the stats it was priced on (&x=), known names and whole numbers only
ok("deal links carry the listing's stats", "&x=ATT35.SLOTS7&w=" in dw.board_link("mega", "Steel Slain", "Bob", 2700000, t=1796000000, x={"ATT": 35, "SLOTS": 7}))
ok("a link with a code carries no stats (they wait beside the code until the hold ends)", "&x=" not in dw.board_link("mega", "Steel Slain", t=1796000000, code="abcdefghijklmnop", x={"ATT": 35}))
ok("junk stats never ride along", dw.link_x({"ATT": 35.5, "evil": 1, "SLOTS": True, "HP": 99999, "LUK": 3}) == "LUK3" and dw.board_link("mega", "Cromi", "X", 5).find("&x=") < 0)
src = open(os.path.join(ROOT, "tools", "discord.py")).read()
ok("no bot post links an item page or the board without its world", "/item/{item_slug(r.get('i'))}/\"" not in src and "/?q=\" + urllib" not in src and "?ref=potd" not in src)
os.remove(box)
r2 = run(None, os.path.join(data, "sw.json"), {"big_sales": "http://127.0.0.1:9/never"})
ok("Windia's run writes no outbox and never reads the Zenith sale", not os.path.exists(box) and "ZenSeller" not in r2.stdout, r2.stdout[-300:])
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
