"""Twitch channels playing Zenith are kept off Windia's board (owner decision S1, Dec 20 2026; tools/streamworld.py).
Made-up channels and sellers only. Checks: the world rule, sticky decisions, an empty seller list changes nothing,
the private and public files (public = hashes only, the same hash as board.js), streams.json untouched, the hunt list
skips a Zenith channel, board.js marks only stream docs of a Zenith channel, and the pump wiring."""
import json, os, re, subprocess, sys, tempfile, shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import streamworld as sw, hunt

fails = []
def ok(cond, what):
    print(("ok   " if cond else "FAIL ") + what)
    if not cond: fails.append(what)

def doc(sellers, by=None, src="stream"):
    d = {"src": src, "at": "2026-12-20T00:00:00Z", "rows": [{"s": s, "i": "Synthetic Item", "p": 1000, "t": 1797000000} for s in sellers]}
    if by: d["by"] = by
    return d

W = ["SynW%02d" % i for i in range(40)]
Z = ["SynZ%02d" % i for i in range(40)]
BOTH = ["SynBoth%02d" % i for i in range(20)]

def setup(streams, prev=None, win=W + BOTH, zen=Z + BOTH):
    d = tempfile.mkdtemp()
    json.dump([doc(win)], open(os.path.join(d, "inbox.json"), "w"))
    json.dump([doc(zen)], open(os.path.join(d, "inbox-zenith.json"), "w"))
    json.dump(streams, open(os.path.join(d, "streams.json"), "w"))
    if prev is not None: json.dump(prev, open(os.path.join(d, "stream-worlds.json"), "w"))
    return d

def run(d):
    return subprocess.run([sys.executable, os.path.join(ROOT, "tools", "streamworld.py"), d], capture_output=True, text=True)

# 1. the rule
streams = [doc(Z[:12], "chan_zen"), doc(W[:12], "chan_win"), doc(Z[:5], "chan_thin"), doc(Z[:12] + W[:6], "chan_mixed"),
           doc(BOTH, "chan_both"), doc(Z[:10], "chan_edge"), doc(BOTH[:2] + Z[:9], "chan_shared")]
d = setup(streams)
chans, basis = sw.decide(d)
ok(chans["chan_zen"]["world"] == "Zenith", "12 Zenith sellers, none in Windia: Zenith")
ok(chans["chan_win"]["world"] == "Windia", "12 Windia sellers: Windia")
ok(chans["chan_thin"]["world"] is None, "5 Zenith sellers: not decided (stays on Windia as before)")
ok(chans["chan_mixed"]["world"] is None, "12 Zenith and 6 Windia sellers: not 3 to 1, not decided")
ok(chans["chan_both"]["world"] is None and basis["in_both"] == len(BOTH), "sellers found in both worlds are counted")
ok(chans["chan_edge"]["world"] == "Zenith", "exactly 10 Zenith sellers: Zenith")
ok(chans["chan_shared"]["world"] is None, "9 Zenith sellers plus 2 found in both worlds: not decided (shared names don't count)")

# 2. files: private names, public hashes only, streams.json untouched
before = open(os.path.join(d, "streams.json"), "rb").read()
r = run(d)
ok(r.returncode == 0, "streamworld.py runs")
ok(not re.search(r"chan_|Syn", r.stdout + r.stderr), "job log prints counts only, no channel or seller")
priv = json.load(open(os.path.join(d, "stream-worlds.json")))
pub_raw = open(os.path.join(d, "stream-worlds-public.json")).read()
pub = json.loads(pub_raw)
ok(priv["zenith"] == ["chan_edge", "chan_zen"], "private file lists the Zenith channels")
ok("Syn" not in json.dumps(priv), "private file holds no seller")
ok("chan_" not in pub_raw and "Syn" not in pub_raw and set(pub) == {"v", "zh", "at"}, "public file holds no channel or seller, only hashes")
ok(sorted(pub["zh"]) == sorted(sw.public_key(c) for c in ["chan_edge", "chan_zen"]), "public hashes are the Zenith channels'")
ok(open(os.path.join(d, "streams.json"), "rb").read() == before, "streams.json is never changed")
ok(sw.zenith_channels(d) == {"chan_edge", "chan_zen"}, "zenith_channels() reads the private file")

# 3. sticky: thin evidence later keeps the decision; a channel not seen keeps it; empty seller lists change nothing
d2 = setup([doc(Z[:3], "chan_zen")], prev=priv)
run(d2)
p2 = json.load(open(os.path.join(d2, "stream-worlds.json")))
ok(p2["channels"]["chan_zen"]["world"] == "Zenith", "a decided channel keeps its world when this window's evidence is thin")
ok(p2["channels"]["chan_edge"]["world"] == "Zenith", "a channel not live this window keeps its world")
d3 = setup([doc(W[:30], "chan_zen")], prev=priv)
run(d3)
ok(json.load(open(os.path.join(d3, "stream-worlds.json")))["channels"]["chan_zen"]["world"] == "Windia", "clear new evidence moves a channel back to Windia")
d4 = setup([doc(W[:30], "chan_zen")], prev=priv, zen=[])
run(d4)
ok(json.load(open(os.path.join(d4, "stream-worlds.json")))["zenith"] == ["chan_edge", "chan_zen"], "an empty Zenith seller list (outage) decides nothing anew")

# 4. the hunt list leaves a Zenith channel off Windia
hd = list(hunt.docs(d, None))
bys = {x.get("by") for x in hd}
ok("chan_zen" not in bys and "chan_edge" not in bys and "chan_win" in bys, "hunt.py: Zenith channels' docs are not Windia's")

# 4b. Discord's Windia deals, sales and records, and the coverage pulse, leave a Zenith channel out too
import importlib
os.environ.pop("DISCORD_WORLD", None)
dsc = importlib.import_module("discord")
ok(getattr(dsc, "__file__", "").startswith(os.path.join(ROOT, "tools")), "the site's own tools/discord.py is the one tested")
sd = {d.get("by") for _, d in dsc.scan_docs(d) if d.get("by")}
ok("chan_zen" not in sd and "chan_edge" not in sd and "chan_win" in sd, "discord.py: Zenith channels' shops are not Windia's deals or sales")
import pulse
def shopdoc(sellers, by):
    return {"src": "stream-shop", "by": by, "at": "2026-12-20T00:00:00Z", "rows": [{"s": s, "i": "Synthetic Item", "p": 1000, "t": 1797000000, "r": "FM1", "c": 3} for s in sellers]}
pd = tempfile.mkdtemp()
json.dump([], open(os.path.join(pd, "inbox.json"), "w"))
json.dump([shopdoc(Z[:3], "chan_zen"), shopdoc(W[:3], "chan_win")], open(os.path.join(pd, "streams.json"), "w"))
shutil.copy(os.path.join(d, "stream-worlds.json"), os.path.join(pd, "stream-worlds.json"))
pw = {x[2] for x in pulse.rows(pd)}
ok("chan_win" in pw and "chan_zen" not in pw, "pulse.py: Windia's coverage leaves a Zenith channel out")
ok(len({x[2] for x in pulse.rows(None, {"inbox.json": "[]", "streams.json": json.dumps([shopdoc(Z[:3], "chan_zen")])}, {"chan_zen"})}) == 0, "pulse.py history replay leaves it out too")
shutil.rmtree(pd, ignore_errors=True)

# 5. board.js: the same hash, and only stream docs of a Zenith channel are marked
src = open(os.path.join(ROOT, "assets", "board.js"), encoding="utf-8").read()
js = r"""
const src = require('fs').readFileSync(process.argv[1], 'utf8');
const pick = (n) => { const i = src.indexOf('  function ' + n + '('); const j = src.indexOf('\n  }\n', i); return src.slice(i, j + 4); };
const STREAM_ZEN = {}, STREAM_H = {};
const g = new Function('STREAM_ZEN', 'STREAM_H', pick('swHash') + pick('streamWorld') + '; return {swHash, streamWorld};')(STREAM_ZEN, STREAM_H);
JSON.parse(process.argv[2]).forEach((h) => { STREAM_ZEN[h] = 1; });
const out = {};
out.hash = g.swHash('clubfm-stream-world:chan_zen');
const a = { by: 'chan_zen' }, b = { by: 'chan_win' }, c = { by: 'chan_zen' }, e = { by: 'chan_zen', world: undefined };
g.streamWorld(a, ['data/streams.json', 'Streams']); g.streamWorld(b, ['data/streams.json', 'Streams']);
g.streamWorld(c, ['data/inbox.json', null]); g.streamWorld(e, ['data/streams-vods.json', 'Streams']);
out.a = a.world || null; out.b = b.world || null; out.c = c.world || null; out.e = e.world || null;
console.log(JSON.stringify(out));
"""
r = subprocess.run(["node", "-e", js, os.path.join(ROOT, "assets", "board.js"), json.dumps(pub["zh"])], capture_output=True, text=True)
ok(r.returncode == 0, "board.js stream functions load")
o = json.loads(r.stdout or "{}")
ok(o.get("hash") == sw.public_key("chan_zen"), "board.js swHash equals streamworld.py's hash")
ok(o.get("a") == "Zenith" and o.get("e") == "Zenith", "a Zenith channel's stream and VOD docs are marked Zenith")
ok(o.get("b") is None, "a Windia channel stays Windia")
ok(o.get("c") is None, "a non-stream doc with the same name is not touched")
ok(src.count("streamWorld(s, f);") == 3, "all three places that load listings mark stream worlds")
ok("Promise.all([getBundle0(), streamWorlds()])" in src, "the listings wait for the stream worlds file (bounded)")
ok(re.search(r'\(s\.world \|\| "Windia"\) === WORLD', src) is not None, "Windia's board drops docs marked with another world")
ok('"data/stream-worlds-public.json' in src and '"data/stream-worlds.json' not in src, "the board reads the public hashed file, never the private list")

# 6. pump wiring
pump = open(os.path.join(ROOT, ".github", "workflows", "pump.yml"), encoding="utf-8").read()
i_sw, i_snap = pump.find("streamworld.py data"), pump.find("snapshot.py /tmp/main . data/summary.json")
ok(0 < i_sw < i_snap, "the pump decides stream worlds before it builds Windia's board")
m = re.search(r"for f in ([^;]*); do \[ -f /tmp/arch/data/\$f\.json \]", pump)
pubs = m.group(1).split()[2:] if m else []
ok("stream-worlds-public" in pubs and "stream-worlds" not in pubs, "only the hashed copy goes public")

for x in (d, d2, d3, d4): shutil.rmtree(x, ignore_errors=True)
print("%d failed" % len(fails) if fails else "all passed")
sys.exit(1 if fails else 0)
