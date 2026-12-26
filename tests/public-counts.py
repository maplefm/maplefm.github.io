"""Totals and the market report are worked out from the raw scans and shown to everyone, so a listing inside the members' head
start must not move them (Dec 22 2026). Each real script runs on made-up scans with and without the protected listings and
has to give the same public file; once their time is over they count. Both worlds. The jobs' logs are public as well, and
say nothing about a Mega Deal. Run: python3 tests/public-counts.py"""
import datetime, json, os, shutil, subprocess, sys, tempfile, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.join(ROOT, "tools"))
import hold
bad = 0
def ok(n, c, x=""):
    global bad
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400])); bad += 0 if c else 1
now = int(time.time()); iso = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat()
DB = {"items": [["Steel Plate", 4011001, 0, 0, 0], ["Work Gloves", 1082002, 0, 0, 0]]}
def row(s, p, ago, **k): return dict({"s": s, "i": "Steel Plate", "p": p, "q": 1, "t": now - ago, "r": "FM5", "c": 2}, **k)
BASE = [row("Fair%d" % n, 98000 + n * 100, 30 * 60 + n * 60 + d * 86400, so=n % 3 == 0) for n in range(14) for d in range(2)]
# five protected ones: just scanned, posted late, posted and its price moved since, a copy sold while another is held, up for hours before
HELD = [row("HeldNew", 61000, 120), row("HeldLate", 62000, 60), row("HeldMoved", 97000, 60), row("HeldPair", 63000, 60, so=True), row("HeldOld", 64000, 7 * 3600)]
key = lambda s, p: "%s|steel plate|%d" % (s.lower().replace("l", "i").replace("t", "f"), p)
def world(z, rows, shift=0):
    """a data folder as the pump has it. shift: seconds by which the protections are older"""
    d = tempfile.mkdtemp(); sfx = "-zenith" if z else ""
    if z: rows = [dict(r, w="Zenith") for r in rows]
    json.dump([{"at": iso(now - 20), "src": "watcher-shop", "who": "Synth", "inbox": "aaaa", "rows": rows}], open(d + "/inbox%s.json" % sfx, "w"))
    json.dump({"at": now * 1000, "world": "Zenith" if z else None, "rows": [{"item": "Steel Plate", "typ": 100000, "kind": "sale", "salesN": 9}], "heldOld": ["HeldOld"] if shift == 0 else [],
               "held": {key(s, p): [now - m * 60 - shift, 5, 1] for s, p, m in (("HeldLate", 62000, 18), ("HeldMoved", 97000, 6), ("HeldPair", 63000, 6), ("HeldOld", 64000, 4))}}, open(d + "/summary%s.json" % sfx, "w"))
    json.dump([{"t": now - m * 60 - shift, "sent": now - m * 60 - shift, "start": now - b * 60 - shift, "item": "Steel Plate", "s": s, "p": p} for s, p, m, b in (("HeldLate", 62000, 8, 18), ("HeldMoved", 97000, 4, 6), ("HeldPair", 63000, 4, 6), ("HeldOld", 64000, 3, 4))]
              + [{"asof": now, "gaps": []}], open(d + "/discord_dealfeed%s.json" % sfx.replace("-", "_"), "w"))
    json.dump(DB, open(d + "/itemdb.json", "w")); return d
def run(d, script, *a, env=None):
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", script)] + list(a), capture_output=True, text=True, cwd=d, env=dict(os.environ, **(env or {})), timeout=120)
    return r.stdout + r.stderr
def public(d):
    run(d, "report.py", d, d + "/itemdb.json", d + "/../r-" + os.path.basename(d)); out = {}
    out["report"] = json.load(open(d + "/../r-" + os.path.basename(d))) if os.path.exists(d + "/../r-" + os.path.basename(d)) else None
    run(d, "ranks.py", d, d + "/ranks.json"); out["ranks"] = json.load(open(d + "/ranks.json"))
    run(d, "lifetime.py", d, d + "/lifetime.json", d + "/lifetime-public.json"); out["lifetime"] = json.load(open(d + "/lifetime-public.json"))
    def clean(o): return {k: clean(v) for k, v in o.items() if k not in ("updated", "at", "made", "generated")} if isinstance(o, dict) else [clean(v) for v in o] if isinstance(o, list) else o
    return clean(out)
for z in (False, True):
    w, a, b = "Zenith" if z else "Windia", public(world(z, BASE)), public(world(z, BASE + HELD))
    for f in ("ranks", "lifetime") + (() if z else ("report",)):      # the report is Windia's only
        ok(f"{w}: {f}: the same with and without the protected listings", a[f] is not None and a[f] == b[f], (a[f], b[f]))
    c = public(world(z, BASE + [dict(r, t=r["t"] - 3600) for r in HELD], 3600))
    ok(f"{w}: once their time is over they count", all(a[f] != c[f] for f in ("ranks", "lifetime")), c["lifetime"])
docs = [{"at": iso(now), "rows": BASE + HELD}]
keep = hold.ask; hold.ask = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("no node"))
left = hold.public_docs(docs, world(False, BASE), "", now)[0]["rows"]; hold.ask = keep
ok("the policy can't be asked: nothing younger than its longest hold counts", {r["s"] for r in left} & {r["s"] for r in HELD} == {"HeldOld"} and len(left) == len(BASE) + 1, [r["s"] for r in left])
ok("the documents that came in are not changed", len(docs[0]["rows"]) == len(BASE) + len(HELD))
# the report runs away from the pump, on a copy of the record that may be older: no post noted isn't "not posted"
d = world(False, BASE); json.dump([{"asof": now - 3600, "gaps": []}], open(d + "/discord_dealfeed.json", "w"))
left = hold.public_docs([{"at": iso(now), "rows": [row("Sixteen", 61500, 16 * 60)]}], d, "", now)[0]["rows"]
ok("16 minutes old and the record of posts is an hour old: still left out", not left, left)
# two copies at one price, and only the second is a deal, by its stats: nothing is written down yet, and neither counts
d = world(False, BASE); summ = json.load(open(d + "/summary.json")); summ["rows"].append({"item": "Work Gloves", "typ": 1000, "hl": [[3000, 5, 0, {"ATT": 4}]]}); json.dump(summ, open(d + "/summary.json", "w"))
twin = lambda s, a, p=2000: row(s, p, 60, i="Work Gloves", x={"SLOTS": 5, "UP": 0, "ATT": a})
left = hold.public_docs([{"at": iso(now), "rows": [twin("Twin", 2), twin("Twin", 4), twin("Other", 2)]}], d, "", now)[0]["rows"]
ok("two copies at one price, one of them a deal by its stats: neither counts yet, another seller's does", [r["s"] for r in left] == ["Other"], left)
# the logs
import discord as D, zflush as Z
import contextlib, io, urllib.error
def says(fn):
    o = io.StringIO()
    with contextlib.redirect_stdout(o): fn()
    return o.getvalue()
D.hooks = lambda: {"mega_deals": "http://127.0.0.1:9/x", "daily": "http://127.0.0.1:9/x"}; D.time.sleep = lambda s: None
ok("a Mega Deal that fails to post leaves nothing in the public log", says(lambda: D.post("mega_deals", "x", once=True)) == "")
ok("control: any other post that fails does", "discord daily" in says(lambda: D.post("daily", "x", once=True)))
class R:
    def __init__(s, o): s.o = o
    def __enter__(s): return s
    def __exit__(s, *a): return False
    def read(s): return json.dumps(s.o).encode()
os.environ["INBOX_PULL_KEY"] = "synthetic"; d = tempfile.mkdtemp(); box = d + "/discord_zenith_out.json"; keep = Z.urllib.request.urlopen; said = []
for n in (0, 1, 3):
    json.dump([{"id": "m%d" % k, "kind": "mega_deals", "t": now} for k in range(n)], open(box, "w")); json.dump([{"oid": "m%d" % k, "item": "Steel Plate"} for k in range(n)], open(d + "/discord_dealfeed_zenith.json", "w"))
    Z.urllib.request.urlopen = lambda *a, **k: R({"posted": n, "sent": {"m%d" % k: now for k in range(n)}}); said.append(Z.main(box))
Z.urllib.request.urlopen = keep
ok("the Zenith flush says the same whether none, one or three went out", len(set(said)) == 1, said)
print("%d failed, checks ran" % bad if bad else "all passed, checks ran"); sys.exit(1 if bad else 0)
