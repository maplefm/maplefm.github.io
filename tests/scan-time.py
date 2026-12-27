"""The time behind the header's Live and Delayed, as the price job writes it (owner Dec 23 2026).
summary-public.json carries "scan": the newest time a SHOP was scanned. A trade chat post, a stream row or the moment the
board was built must never move it, and each world has its own. The page shows Loading for a copy without it.
Runs the real builder (tools/snapshot.py) on made-up rows. Run: python3 tests/scan-time.py [repo root]"""
import json, os, subprocess, sys, tempfile, time
root = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
bad = 0
def ok(n, c, d=""):
    global bad
    print("ok  " if c else "FAIL", n, "" if c else "| " + str(d)[:500]); bad += not c
def stamp(t): return time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(t))
def rows(now, newest, w=None):
    out = []
    for k in range(14):
        t = now - int((3 + k * 9) * 3600); out.append({"s": "Buyer%d" % k, "i": "Steel Plate", "p": 98000 + k * 300, "q": 1, "t": t - 600, "fs": t - 600, "ss": t, "so": True, "r": "FM4", "c": 3})
    for k in range(3): out.append({"s": "Open%d" % k, "i": "Steel Plate", "p": 99500 + k * 900, "q": 1, "t": now - newest - k * 3600, "fs": now - newest - k * 3600, "r": "FM%d" % (5 + k), "c": 2})
    if w: [r.update(w=w) for r in out]
    return out
for world, name in (("", "summary-public.json"), ("zenith", "summary-zenith-public.json")):
    now = int(time.time()); live = tempfile.mkdtemp(); os.makedirs(live + "/data"); W = "Zenith" if world else None
    fresh = {"s": "Talker", "i": "Bronze Ore", "p": 5000, "q": 1, "t": now - 5, "ns": 1}
    if W: fresh["w"] = W
    docs = [{"at": stamp(now - 10), "src": "watcher-shop", "who": "Synth", "inbox": "aaaa", "day": "x", "u": 1, "rows": rows(now, 40 * 60, W)},
            {"at": stamp(now - 4), "src": "watcher-chat", "who": "Synth", "inbox": "aaaac", "day": "x", "u": 1, "rows": [fresh]},
            {"at": stamp(now - 4), "src": "stream", "by": "synthstream", "who": "synthstream", "rows": [dict(fresh, s="Streamed", r="FM3", c=2)]}]
    json.dump(docs, open(live + "/data/inbox%s.json" % ("-zenith" if world else ""), "w"))
    # seconds old, and still no shop scan: a row without a time of its own (the job leaves it out: tools/snapshot.py trim; the
    # page's own rule for it is in tests/live-pill.cjs), and the hourly made-up scan
    odd = {"at": stamp(now - 3), "src": "watcher-shop", "who": "Synth", "inbox": "aaaad", "day": "x", "u": 1, "rows": [dict({k: v for k, v in fresh.items() if k not in ("t", "ns")}, s="Timeless", r="FM4", c=2), dict(fresh, s="test-1", i="Club FM test item", r="FM1", c=1, ns=0)]}
    docs.append(odd); json.dump(docs, open(live + "/data/inbox%s.json" % ("-zenith" if world else ""), "w"))
    env = dict(os.environ, SNAP_OUT=live + "/snap.json"); env.pop("INBOX_PULL_KEY", None); env.pop("SNAP_WORLD", None)
    if world: env["SNAP_WORLD"] = "zenith"
    r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, live + "/summary.json"], capture_output=True, text=True, timeout=900, env=env)
    f = os.path.join(live, name); k = (json.load(open(f)).get("kpi") or {}) if os.path.isfile(f) else {}
    ok((W or "Windia") + ": the price job writes the newest shop scan, 40 minutes old", abs((k.get("scan") or 0) / 1000 - (now - 2400)) < 2, [k, now, r.stdout[-300:], r.stderr[-300:]])
    ok((W or "Windia") + ": the chat post, the stream row and the hourly made-up scan, seconds old, are in the board, and none of them moves it", (k.get("last") or 0) / 1000 > now - 60, k)
    ok((W or "Windia") + ": a row without a time of its own stays out of the board, the made-up scan's is in it", '"Timeless"' not in open(live + "/snap.json").read() and '"test-1"' in open(live + "/snap.json").read())
    try: B = json.load(open(live + "/snap.json"))["D"]
    except Exception as e: B = {"error": str(e)}
    ok((W or "Windia") + ": the board file says the same time, and carries nothing left over from the build", abs((B.get("scanAt") or 0) / 1000 - (now - 2400)) < 2 and "_scanT" not in B, [B.get("scanAt"), sorted(B)[:60], B.get("error")])
    # the small file with only this time (the sign in the header of the other pages reads it). A fault while writing it, here a folder
    # in its place, must not stop the job: the finished board is sent to the server after it
    f = os.path.join(live, "scan-%s.json" % (world or "windia")); k = json.load(open(f)) if os.path.isfile(f) else {}
    ok((W or "Windia") + ": the small file has the same time, and besides it only when it was built", sorted(k) == ["at", "scan"] and abs(k["scan"] / 1000 - (now - 2400)) < 2, k)
    if os.path.isfile(f): os.remove(f)
    os.mkdir(f)
    r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, live + "/summary.json"], capture_output=True, text=True, timeout=900, env=env)
    ok((W or "Windia") + ": when that small file can't be written the job says so and still finishes", r.returncode == 0 and "scan time IsADirectoryError" in r.stdout, [r.returncode, r.stdout[-200:], r.stderr[-300:]])
print("%d failed" % bad if bad else "all passed"); sys.exit(1 if bad else 0)
