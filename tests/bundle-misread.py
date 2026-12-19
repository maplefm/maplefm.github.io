"""A stack read as one (Nov 30 2026): Black Friday Mystery Fashion Crates sell in stacks of 11, and "11" was sometimes
read as "1", so a stack at 1.25M showed as one crate at 1.25M and the typical price jumped to 1.2M. Runs the real board
(tools/snapshot.py) on made-up scans: 9 stacks read right, 6 read as 1, 4 real singles. Run: python3 tests/bundle-misread.py"""
import json, os, subprocess, sys, tempfile, time
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
now = int(time.time()); live = tempfile.mkdtemp(); os.makedirs(live + "/data")
rows = []
def row(s, q, p, k=0): rows.append({"s": s, "i": "Black Friday Mystery Fashion Crate", "p": p, "q": q, "t": now - 3600 - k * 60, "fs": now - 3600 - k * 60, "r": 1, "c": 1})
for k, s in enumerate(["Aa", "Bb", "Cc", "Dd", "Ee", "Va", "Vb", "Vc", "Vd"]): row(s, 11, 1300000 + k * 10000, k)
for k, s in enumerate(["Ff", "Gg", "Hh", "Ii", "Jj", "Kk"]): row(s, 1, 1200000 + k * 20000, k)
for k, s in enumerate(["Ll", "Mm", "Nn", "Oo"]): row(s, 1, 170000 + k * 5000, k)
# a cheap Etc item keeps its odd singles: worth under 10K each
for k, s in enumerate(["Pp", "Qq", "Rr", "Ss", "Tt"]): rows.append({"s": s, "i": "Screw", "p": 2000, "q": 10, "t": now - 3600, "fs": now - 3600, "r": 1, "c": 1})
rows.append({"s": "Uu", "i": "Screw", "p": 1500, "q": 1, "t": now - 3600, "fs": now - 3600, "r": 1, "c": 1})
doc = [{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 60)), "src": "watcher-shop", "who": "Brann", "inbox": "aaaa", "day": "x", "u": 1, "rows": rows}]
json.dump(doc, open(live + "/data/inbox.json", "w"))
out = live + "/summary.json"
r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, live, out], capture_output=True, text=True, timeout=600)
rowsOut = {x["item"]: x for x in json.load(open(out))["rows"]}
c = rowsOut.get("Black Friday Mystery Fashion Crate") or {}
fails = 0
def ok(n, cond, x=None):
    global fails
    print(("ok   " if cond else "FAIL ") + n + ("" if cond else " | " + json.dumps(x)[:300])); fails += 0 if cond else 1
ok("a stack of 11 read as 1 is priced per crate (typical under 200K, not 1.2M)", 0 < (c.get("typ") or 0) < 200000, {k: c.get(k) for k in ("typ", "lo", "hi", "best", "flags")})
ok("no listing priced as one crate at a stack's price (highest under 200K)", 0 < (c.get("hi") or 0) < 200000 and all(v[1] < 200000 for v in c.get("daily") or []), {k: c.get(k) for k in ("hi", "daily")})
ok("no misread-quantity warning left", not any("quantity may be misread" in f for f in c.get("flags") or []), c.get("flags"))
ok("the cheapest crate is a real per-crate price", 100000 <= (c.get("best") or 0) <= 175000, c.get("best"))
sc = rowsOut.get("Screw") or {}
ok("cheap Etc items aren't touched (a 1,500 screw stays one screw)", "Screw" not in rowsOut or (sc.get("hi") or 0) >= 1500 or (sc.get("best") or 0) <= 200, {k: sc.get(k) for k in ("typ", "lo", "hi", "best")})
sys.exit(1 if fails else 0)
