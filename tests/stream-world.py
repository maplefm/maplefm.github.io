"""Which world a stream-read row is in (owner decision S1 and finding M, Dec 20 2026; tools/streamworld.py).
Owner's rule: a row whose world is unknown, stale, conflicting or not well supported counts for no world; nothing
defaults to Windia. Made-up channels and sellers only. Checks: the rule at row and channel level, no carry-over of an
old verdict for a live channel, the private and public files (public = hashes only, the same hash as board.js), the
public file's refresh and staleness, streams.json untouched, every reader (board.js's own code, hunt.py, discord.py,
pulse.py live and history) and the pump wiring."""
import datetime, json, os, re, subprocess, sys, tempfile, shutil, importlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import streamworld as sw, hunt

fails = []
def ok(cond, what):
    print(("ok   " if cond else "FAIL ") + what)
    if not cond: fails.append(what)

T = 1797000000
def doc(sellers, by=None, src="stream-shop"):
    d = {"src": src, "at": "2026-12-20T00:00:00Z", "rows": [{"s": s, "i": "Synthetic Item", "p": 1000 + i, "q": 1, "t": T + i, "r": "FM1", "c": 3} for i, s in enumerate(sellers)]}
    if by: d["by"] = by
    return d

W = ["SynW%02d" % i for i in range(60)]
Z = ["SynZ%02d" % i for i in range(60)]
U = ["SynNew%02d" % i for i in range(40)]
BOTH = ["SynBoth%02d" % i for i in range(20)]
iso = lambda dt: dt.isoformat(timespec="seconds")
NOW = datetime.datetime.now(datetime.timezone.utc)

def setup(streams, prev=None, win=W + BOTH, zen=Z + BOTH):
    d = tempfile.mkdtemp()
    json.dump([doc(win, src="watcher-shop")], open(os.path.join(d, "inbox.json"), "w"))
    json.dump([doc(zen, src="watcher-shop")], open(os.path.join(d, "inbox-zenith.json"), "w"))
    json.dump(streams, open(os.path.join(d, "streams.json"), "w"))
    if prev is not None: json.dump(prev, open(os.path.join(d, "stream-worlds.json"), "w"))
    return d

def run(d):
    return subprocess.run([sys.executable, os.path.join(ROOT, "tools", "streamworld.py"), d], capture_output=True, text=True)

# 1. the channel rule
STREAMS = [doc(Z[:12], "chan_zen"), doc(W[:12] + U[:3], "chan_win"), doc(Z[12:16], "chan_z4"), doc(Z[16:25], "chan_z9"),
           doc(Z[25:37] + W[12:18], "chan_mixed"), doc(BOTH, "chan_both"), doc(W[18:23], "chan_w5"),
           doc(W[23:27] + U[3:5], "chan_w4"), doc(W[27:47] + Z[37:38], "chan_winx"), doc(W[47:56] + Z[38:39], "chan_win9x"),
           doc(Z[39:51] + W[56:57], "chan_zenx"), doc(U[5:9], "chan_new")]
d = setup(STREAMS)
chans, pairs, basis = sw.decide(d)
wv = lambda c: chans[c]["world"]
ok(wv("chan_zen") == "Zenith", "12 Zenith sellers, none in Windia: Zenith")
ok(wv("chan_win") == "Windia", "12 Windia sellers: Windia")
ok(wv("chan_w5") == "Windia" and wv("chan_z9") == "Zenith", "5 sellers is enough (9 Zenith-only sellers no longer stay undecided)")
ok(wv("chan_z4") is None and wv("chan_w4") is None, "4 sellers: not decided")
ok(wv("chan_mixed") == "conflict", "12 Zenith and 6 Windia sellers: conflict")
ok(wv("chan_both") is None and basis["in_both"] == len(BOTH), "sellers found in both worlds are no evidence")
ok(wv("chan_winx") == "Windia", "20 Windia sellers and 1 Zenith: Windia (one in ten allowed)")
ok(wv("chan_win9x") == "conflict", "9 Windia sellers and 1 Zenith: conflict (more than one in ten)")
ok(wv("chan_new") is None, "a channel with no seller found anywhere: unknown")
ok(("chan_winx", Z[37].lower()) in pairs["px"] and ("chan_zenx", W[56].lower()) in pairs["px"], "a seller contradicting its channel is left out")
ok({("chan_w4", s.lower()) for s in W[23:27]} <= pairs["pw"] and ("chan_w4", U[3].lower()) not in pairs["pw"], "in an unknown channel, Windia sellers are placed by seller, others not")
ok({("chan_mixed", s.lower()) for s in W[12:18]} <= pairs["pw"], "in a conflict channel, Windia sellers are placed by seller")
ok(not any(c == "chan_win" for c, _ in pairs["pw"] | pairs["px"]), "a clean Windia channel needs no pair")

# 2. files: private names and counts, public hashes only, streams.json untouched
before = open(os.path.join(d, "streams.json"), "rb").read()
r = run(d)
ok(r.returncode == 0, "streamworld.py runs")
ok(not re.search(r"chan_|Syn", r.stdout + r.stderr), "job log prints counts only, no channel or seller")
priv = json.load(open(os.path.join(d, "stream-worlds.json")))
pp = os.path.join(d, "stream-worlds-public.json")
pub_raw = open(pp).read()
pub = json.loads(pub_raw)
ok(priv["zenith"] == ["chan_z9", "chan_zen", "chan_zenx"], "private file lists the Zenith channels")
ok("chan_win" in priv["windia"] and "chan_new" not in priv["windia"], "private file lists the Windia channels positively")
ok("Syn" not in json.dumps(priv), "private file holds no seller")
ok("chan_" not in pub_raw and "Syn" not in pub_raw and set(pub) == {"v", "at", "wh", "zh", "pw", "px"} and pub["v"] == 2, "public file holds hashes only")
ok(sorted(pub["wh"]) == sorted(sw.public_key(c) for c in ["chan_win", "chan_w5", "chan_winx"]), "public Windia hashes are the Windia channels'")
ok(sorted(pub["zh"]) == sorted(sw.public_key(c) for c in ["chan_z9", "chan_zen", "chan_zenx"]), "public Zenith hashes are the Zenith channels'")
ok(sw.pair_key("chan_w4", W[23]) in pub["pw"] and sw.pair_key("chan_winx", Z[37]) in pub["px"], "public pair hashes match")
ok(open(os.path.join(d, "streams.json"), "rb").read() == before, "streams.json is never changed")
ok(sw.zenith_channels(d) == {"chan_z9", "chan_zen", "chan_zenx"}, "zenith_channels() reads the private file")

# 3. no carry-over for a live channel; history only for a channel not live; empty seller lists change nothing
prev = {"v": 1, "channels": {"chan_old": {"w": 30, "z": 0, "world": "Windia"}, "chan_gone": {"w": 30, "z": 0, "world": "Windia"},
                             "chan_flip": {"w": 30, "z": 0, "world": "Windia"}, "chan_undec": {"w": 1, "z": 1, "world": None}}}
d2 = setup([doc(Z[:2], "chan_old"), doc(Z[:12], "chan_flip")], prev=prev)
run(d2)
p2 = json.load(open(os.path.join(d2, "stream-worlds.json")))["channels"]
ok(p2["chan_old"]["world"] is None, "a channel once Windia, now with thin Zenith evidence, is not Windia (no carry-over)")
ok(p2["chan_flip"]["world"] == "Zenith", "a channel that moved to Zenith is Zenith")
ok(p2["chan_gone"]["world"] == "Windia" and p2["chan_gone"]["seen"] == 0, "a channel not live keeps its verdict for its old rows")
ok("chan_undec" not in p2, "an undecided channel not live is dropped")
d4 = setup([doc(W[:30], "chan_zen")], prev=priv, zen=[])
priv_before = open(os.path.join(d4, "stream-worlds.json")).read()
run(d4)
ok(not os.path.exists(os.path.join(d4, "stream-worlds-public.json")) and open(os.path.join(d4, "stream-worlds.json")).read() == priv_before,
   "an empty Zenith seller list (outage) decides and refreshes nothing")

# 4. the public file's refresh: same content is rewritten once it is an hour old, so a stopped classifier goes stale
j = json.load(open(pp)); old_at = iso(NOW - datetime.timedelta(minutes=20)); j["at"] = old_at; json.dump(j, open(pp, "w"))
run(d)
ok(json.load(open(pp))["at"] == old_at, "unchanged content younger than an hour is not rewritten")
j["at"] = iso(NOW - datetime.timedelta(hours=2)); json.dump(j, open(pp, "w"))
run(d)
ok(json.load(open(pp))["at"] > j["at"], "unchanged content an hour old is rewritten (fresh 'at')")

# 5. the Python reader
R = sw.StreamWorlds(d)
ok(R.ok, "a fresh v2 file is read")
ok(R.row_world("chan_win", U[0]) == "Windia" and R.row_world("chan_win", W[0]) == "Windia", "Windia channel: every row Windia")
ok(R.row_world("chan_winx", Z[37]) is None, "Windia channel: its Zenith seller is no world's")
ok(R.row_world("chan_zen", Z[0]) == "Zenith" and R.row_world("chan_zenx", W[56]) is None, "Zenith channel: Zenith; its Windia seller no world's")
ok(R.row_world("chan_w4", W[23]) == "Windia" and R.row_world("chan_w4", U[3]) is None, "unknown channel: placed by seller only")
ok(R.row_world("chan_mixed", W[12]) == "Windia" and R.row_world("chan_mixed", Z[25]) is None, "conflict channel: placed by seller only")
ok(R.row_world("chan_new", U[5]) is None and R.row_world("chan_never_seen", "x") is None, "unknown channels: no world")
ok(R.row_world("chan_w4", "  " + W[23].upper() + " ") == "Windia", "seller matched case- and space-insensitively")
def reader_with(mut):
    t = tempfile.mkdtemp(); j = json.load(open(pp)); mut(j)
    json.dump(j, open(os.path.join(t, "stream-worlds-public.json"), "w"))
    x = sw.StreamWorlds(t); shutil.rmtree(t, ignore_errors=True); return x
ok(not sw.StreamWorlds(tempfile.mkdtemp()).ok, "missing file: nothing placed")
ok(not reader_with(lambda j: j.update(at=iso(NOW - datetime.timedelta(hours=13)))).ok, "a file 13 hours old: nothing placed")
ok(reader_with(lambda j: j.update(at=iso(NOW - datetime.timedelta(hours=11)))).ok, "a file 11 hours old is still used")
ok(not reader_with(lambda j: j.update(at=iso(NOW + datetime.timedelta(hours=2)))).ok, "a file dated in the future: nothing placed")
ok(not reader_with(lambda j: j.update(v=1)).ok, "an older-format file: nothing placed")
ok(reader_with(lambda j: j.update(at="not a date")).row_world("chan_win", W[0]) is None, "a broken date: no row placed")

# 6. every Python reader leaves unplaced rows out of Windia, and keeps the placed ones
def by_rows(pairs_iter): return {(c, str(s).lower()) for c, s in pairs_iter}
want = by_rows([(dd["by"], r["s"]) for dd in STREAMS for r in dd["rows"] if R.row_world(dd["by"], r["s"]) == "Windia"])
ok(len(want) > 30, "the made-up market has placed Windia rows to keep")
hd = by_rows([(x.get("by"), r.get("s")) for x in hunt.docs(d, None) if x.get("by") for r in x.get("rows") or []])
ok(hd == want, "hunt.py: exactly the rows placed in Windia")
os.environ.pop("DISCORD_WORLD", None); os.environ.pop("WORLD", None); os.environ.pop("FAST_DOCS", None)
dsc = importlib.import_module("discord")
ok(getattr(dsc, "__file__", "").startswith(os.path.join(ROOT, "tools")), "the site's own tools/discord.py is the one tested")
sd = by_rows([(x.get("by"), r.get("s")) for _, x in dsc.scan_docs(d) if x.get("by") for r in x.get("rows") or []])
ok(sd == want, "discord.py: exactly the rows placed in Windia (deals, sales, records)")
import pulse
pr = {(x[2], x[3]) for x in pulse.rows(d) if x[4]}
ok(pr == want, "pulse.py: Windia's coverage has exactly the rows placed in Windia")
hist = {(x[2], x[3]) for x in pulse.rows(None, {"inbox.json": "[]", "streams.json": json.dumps(STREAMS)}, sw.StreamWorlds(d)) if x[4]}
ok(hist == want, "pulse.py history replay applies today's placement")
ok(not [x for x in pulse.rows(None, {"inbox.json": "[]", "streams.json": json.dumps(STREAMS)}, sw.StreamWorlds(None)) if x[4]], "pulse.py with no placement: no stream row")
e = setup(STREAMS)    # never classified
ok(not [x for x in hunt.docs(e, None) if x.get("by") and x.get("rows")], "hunt.py with no classification file: no stream row")
ok(not [x for _, x in dsc.scan_docs(e) if x.get("by")], "discord.py with no classification file: no stream row")

# 7. board.js's own code: the same hash, the same placement, and its build() filter, on both boards
BOARD = os.path.join(ROOT, "assets", "board.js")
src = open(BOARD, encoding="utf-8").read()
js = r"""
const fs = require('fs'), [board, file, streams, nowOff] = process.argv.slice(1);
const src = fs.readFileSync(board, 'utf8');
const a = src.indexOf('  var STREAM_W = '), b = src.indexOf('  var FILES = [');
const lines = src.split('\n');
const f1 = lines.find(l => l.includes('if (!ALTW) scans.forEach(function (s) { if (Array.isArray(s.rows) && s.rows.some('));
const f2 = lines.find(l => l.includes('var ordered = scans.filter('));
if (+nowOff) { const D = Date, off = +nowOff; global.Date = class extends D { constructor(...x) { super(...(x.length ? x : [D.now() + off])); } static now() { return D.now() + off; } }; }
const fetch = () => file === '-' ? Promise.resolve({ ok: false }) : Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(fs.readFileSync(file, 'utf8'))) });
const go = (ALTW, WORLD) => new Function('LIVE', 'fetch', 'scans', 'ALTW', 'WORLD', src.slice(a, b) +
  '\nreturn streamWorlds().then(function () { scans.forEach(function (s) { streamWorld(s, s.by ? ["data/streams.json", "Streams"] : ["data/inbox.json", null]); });\n' + f1 + '\n' + f2 + '\nreturn { ordered: ordered, hash: swHash("clubfm-stream-world:chan_zen") }; });')
  ('', fetch, JSON.parse(fs.readFileSync(streams, 'utf8')), ALTW, WORLD);
Promise.all([go(false, 'Windia'), go(true, 'Zenith')]).then(([w, z]) => {
  const rows = (o) => { const x = []; o.ordered.forEach(s => s.rows.forEach(r => x.push([s.by || '', String(r.s)]))); return x; };
  console.log(JSON.stringify({ hash: w.hash, windia: rows(w), zenith: rows(z) }));
});
"""
sp = os.path.join(d, "board-streams.json")
json.dump(STREAMS + [doc(W[:3], None, "watcher-shop")], open(sp, "w"))
def board(file, off=0):
    r = subprocess.run(["node", "-e", js, BOARD, file, sp, str(int(off))], capture_output=True, text=True, timeout=60)
    return json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip() else {"error": r.stderr[-300:]}
o = board(pp)
ok("error" not in o, "board.js stream code and build() filter run " + str(o.get("error", "")))
ok(o.get("hash") == sw.public_key("chan_zen"), "board.js swHash equals streamworld.py's hash")
ok(by_rows([(c, s) for c, s in o.get("windia", []) if c]) == want, "board.js: Windia's board has exactly the rows placed in Windia (same as the Python readers)")
ok(len([1 for c, s in o.get("windia", []) if not c]) == 3, "board.js: a scanner's own doc (not a stream) is untouched")
ok({c for c, s in o.get("zenith", []) if c} <= {"chan_zen", "chan_z9"}, "board.js: Zenith's board takes only whole Zenith channel docs, never an unplaced one")
o2 = board("-")
ok("error" not in o2 and not [1 for c, s in o2.get("windia", []) if c] and len(o2.get("windia", [])) == 3, "board.js: no classification file -> no stream row on Windia, other scans kept")
o3 = board(pp, 13 * 36e5)
ok("error" not in o3 and not [1 for c, s in o3.get("windia", []) if c], "board.js: a file 13 hours old -> no stream row on Windia")
o4 = board(pp, 11 * 36e5)
ok(by_rows([(c, s) for c, s in o4.get("windia", []) if c]) == want, "board.js: a file 11 hours old is still used")
ok(src.count("streamWorld(s, f);") == 3, "all three places that load listings place stream rows")
ok("Promise.all([getBundle0(), streamWorlds()])" in src, "the listings wait for the stream worlds file (bounded)")
ok('"data/stream-worlds-public.json' in src and '"data/stream-worlds.json' not in src, "the board reads the public hashed file, never the private list")
blk = src[src.index("  var STREAM_W = "):src.index("  var FILES = [")]
ok("STREAM_ZEN" not in src and not re.search(r'world\s*=\s*"Windia"|\|\|\s*"Windia"', blk), "the stream code never defaults to Windia")

# 8. pump wiring
pump = open(os.path.join(ROOT, ".github", "workflows", "pump.yml"), encoding="utf-8").read()
i_sw, i_snap = pump.find("streamworld.py data"), pump.find("snapshot.py /tmp/main . data/summary.json")
ok(0 < i_sw < i_snap, "the pump decides stream worlds before it builds Windia's board")
m = re.search(r"for f in ([^;]*); do \[ -f /tmp/arch/data/\$f\.json \]", pump)
pubs = m.group(1).split()[2:] if m else []
ok("stream-worlds-public" in pubs and "stream-worlds" not in pubs, "only the hashed copy goes public")
# the live branch's .gitignore drops data/*.json except a short list (summary-public, ranks, report, names among the
# copied ones), so every other copied file must be force-added or it never reaches the site (Dec 21 2026: the hashed
# stream worlds file was copied but never committed, so members' raw boards saw no file at all)
forced = set()
for a in re.findall(r"git add -f ([^\n|&;]*)", pump):
    forced |= {x[len("data/"):-len(".json")] for x in a.split() if x.startswith("data/") and x.endswith(".json")}
unignored = {"summary-public", "ranks", "report", "names"}
ok("stream-worlds-public" in forced, "the pump force-adds the hashed stream worlds file to the public copy")
left = [f for f in pubs if f not in forced and f not in unignored]
ok(not left, "every copied public file is committed" + (" (not: %s)" % ", ".join(left) if left else ""))

for x in (d, d2, d4, e): shutil.rmtree(x, ignore_errors=True)
print("%d failed" % len(fails) if fails else "all passed")
sys.exit(1 if fails else 0)
