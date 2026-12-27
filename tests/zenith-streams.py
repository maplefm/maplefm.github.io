"""Zenith's board reads the stream rows placed in Zenith (Dec 23 2026). tools/snapshot.py gave the Zenith build only
inbox-zenith.json, so rows from channels that play Zenith never reached Zenith's prices. Runs the real board
(tools/snapshot.py) on made-up scans and stream reads, both worlds: a whole Zenith channel's read counts for Zenith only,
a Windia channel's for Windia only, and a channel of unknown world, or a Zenith read holding one row that contradicts it,
for neither, and a row inside a Windia read that contradicts it for neither. The world of each channel comes from tools/streamworld.py, as in the pump. Run: python3 tests/zenith-streams.py"""
import json, os, subprocess, sys, tempfile, time
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
now = int(time.time())
iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(t))
def rows(item, sellers, p, t):
    return [{"s": s, "i": item, "p": p + k * 50, "q": 1, "t": t - k * 60, "fs": t - k * 60, "r": 1, "c": 1} for k, s in enumerate(sellers)]
W = ["SynW%02d" % k for k in range(20)]
Z = ["SynZ%02d" % k for k in range(20)]
U = ["SynNew%02d" % k for k in range(10)]
TZ = now - 20 * 3600            # the Zenith scan feed went quiet 20 hours ago
TS = now - 3600                 # the stream reads are an hour old
d = tempfile.mkdtemp(); os.makedirs(d + "/data")
scan = lambda sellers, item, p, t: [{"at": iso(t), "src": "watcher-shop", "who": "Brann", "inbox": "aaaa", "day": "x", "u": 1, "rows": rows(item, sellers, p, t)}]
json.dump(scan(W, "Synthetic Windia Scan", 3000, now - 2 * 3600), open(d + "/data/inbox.json", "w"))
json.dump(scan(Z, "Synthetic Zenith Scan", 1000, TZ), open(d + "/data/inbox-zenith.json", "w"))
stream = lambda by, item, sellers, p: {"src": "stream-shop", "by": by, "at": iso(TS), "rows": rows(item, sellers, p, TS)}
json.dump([
    stream("chan_zen", "Zenith Stream Item", Z[:10], 5000),
    dict(stream("chan_win", "Windia Stream Item", W[:10], 7000), rows=rows("Windia Stream Item", W[:10], 7000, TS) + rows("Stray Row Item", [Z[19]] * 6, 8000, TS)),   # one Zenith seller in a Windia read
    stream("chan_unk", "Unplaced Stream Item", U, 9000),
    stream("chan_zen", "Mixed Stream Item", Z[10:19] + [W[15]], 11000),   # a Zenith read with one Windia seller in it
], open(d + "/data/streams.json", "w"))
fails = 0
def ok(n, cond, x=None):
    global fails
    print(("ok   " if cond else "FAIL ") + n + ("" if cond else " | " + json.dumps(x)[:300]), flush=True); fails += 0 if cond else 1
r = subprocess.run([sys.executable, root + "/tools/streamworld.py", d + "/data"], capture_output=True, text=True, timeout=120)
pub = json.load(open(d + "/data/stream-worlds-public.json")) if os.path.isfile(d + "/data/stream-worlds-public.json") else {}
ok("stream worlds decided (one Zenith, one Windia channel)", r.returncode == 0 and len(pub.get("zh") or []) == 1 and len(pub.get("wh") or []) == 1, r.stdout[-200:] + r.stderr[-200:])
def board(zen):
    out = tempfile.mkdtemp() + "/summary.json"
    env = dict(os.environ, SNAP_WORLD="zenith" if zen else "")
    p = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, d, out], capture_output=True, text=True, timeout=600, env=env)
    try: return json.load(open(out))
    except Exception: return {"error": (p.stdout + p.stderr)[-300:]}
z, w = board(True), board(False)
ok("both boards built", "error" not in z and "error" not in w, [z.get("error"), w.get("error")])
zi, wi = {x["item"] for x in z.get("rows") or []}, {x["item"] for x in w.get("rows") or []}
ok("Zenith: its own scans", "Synthetic Zenith Scan" in zi, sorted(zi))
ok("Zenith: the Zenith channel's read counts", "Zenith Stream Item" in zi, sorted(zi))
ok("Zenith: never a Windia channel's read", "Windia Stream Item" not in zi, sorted(zi))
ok("Zenith: never a read of unknown world", "Unplaced Stream Item" not in zi, sorted(zi))
ok("Zenith: never a Zenith read holding a row that contradicts it", "Mixed Stream Item" not in zi, sorted(zi))
ok("Zenith: never Windia's scans", "Synthetic Windia Scan" not in zi, sorted(zi))
last = ((z.get("kpi") or {}).get("last") or 0) / 1000
ok("Zenith: the newest scan is the stream read's, not the quiet feed's", abs(last - TS) < 120, [last, TS, TZ])
scan_at = lambda b: ((b.get("kpi") or {}).get("scan") or 0) / 1000
ok("Zenith: the time the Live sign goes by is still the newest shop scan's, never the stream read's", abs(scan_at(z) - TZ) < 120 and TS - TZ > 120, [scan_at(z), TS, TZ])
ok("Windia: the same", abs(scan_at(w) - (now - 2 * 3600)) < 120, [scan_at(w), TS])
ok("Windia: its own scans and the Windia channel's read", {"Synthetic Windia Scan", "Windia Stream Item"} <= wi, sorted(wi))
ok("Windia: never the Zenith channel's read, an unplaced read or the mixed one", not ({"Zenith Stream Item", "Unplaced Stream Item", "Mixed Stream Item", "Synthetic Zenith Scan"} & wi), sorted(wi))
ok("Windia: never a row that contradicts its Windia read (its other rows count)", "Stray Row Item" not in wi, sorted(wi))
ok("Zenith: never a row of a Windia read either", "Stray Row Item" not in zi, sorted(zi))
src = open(root + "/tools/snapshot.py", encoding="utf-8").read()
ok("the Zenith build is given the stream files", '("inbox-zenith.json", "streams.json", "streams-vods.json") if ALT' in src)
print("%d failed" % fails if fails else "all passed")
sys.exit(1 if fails else 0)
