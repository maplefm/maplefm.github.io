"""Every finished day of scans is stored whole, read back, and never replaced by a smaller copy."""
import base64, datetime, gzip, hashlib, json, os, sys, zlib
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
if os.environ.get("SCANVAULT_DIR"): sys.path.insert(0, os.environ["SCANVAULT_DIR"])     # tests/scanvault-faults.py: a planted fault
import scanvault as V, inbox      # scanvault first: inbox puts tools/ at the front of the path
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)
now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0); yd = now - datetime.timedelta(days=1); day = yd.date().isoformat()
inbox.MAX_ROWS_DOC = 50
def post(sid, seq, n, so=False):
    rows = [{"s": "shop%d" % i, "i": "Elixir", "p": 100 + i, "q": 1, "t": int(yd.timestamp()), "so": so, **({"w": "Zenith"} if i % 4 == 0 else {})} for i in range(n)]
    z = base64.b64encode(zlib.compress(json.dumps([{"src": "watcher-shop", "at": yd.isoformat(), "rows": rows}]).encode())).decode()
    return [yd.isoformat(), json.dumps({"v": 2, "id": sid, "seq": seq, "k": 0, "n": 1, "z": z})]
posts = [post("a" * 16, 1, 400), post("a" * 16, 2, 100, True), post("b" * 16, 3, 10)]
days = V.days_of(posts, {"ids": {}}, set())
ok("nothing is cut, both worlds and every scanner", len(days[day]) == 410 and len({r["h"] for r in days[day]}) == 2 and sum(r.get("w") == "Zenith" for r in days[day]) == 103, {d: len(r) for d, r in days.items()})
ok("sold marks are kept", sum(bool(r.get("so")) for r in days[day]) == 100)
R2 = {}; get, put = R2.get, R2.__setitem__
ls = lambda pre: {k: {"sha1": hashlib.sha1(v).hexdigest(), "size": len(v)} for k, v in R2.items() if k.startswith(pre)}
idx = V.save(days, get, put, ls=ls); key = V.PRE + day + ".jsonl.gz"
lines = gzip.decompress(R2[key]).decode().splitlines()
ok("stored whole with a header line", json.loads(lines[0])["rows"] == 410 and len(lines) == 411)
ok("the index lists it", json.loads(R2[V.PRE + "index.json"])[day]["rows"] == 410)
was = R2[key]; V.save({day: days[day][:50]}, get, put, ls=ls); ok("a smaller copy never replaces it", R2[key] == was)
V.save({day: days[day] + [{"s": "late"}]}, get, put, ls=ls); ok("late uploads are added", json.loads(R2[V.PRE + "index.json"])[day]["rows"] == 411)
V.save({now.date().isoformat(): [{"s": "x"}]}, get, put, ls=ls); ok("today waits until it is over", V.PRE + now.date().isoformat() + ".jsonl.gz" not in R2)
try: V.save({"2026-01-01": [{"s": "x"}]}, lambda k: b"bad" if k.endswith("gz") else R2.get(k), put, ls=ls); ok("a copy that reads back wrong stops the run", False)
except SystemExit: ok("a copy that reads back wrong stops the run", "2026-01-01" not in json.loads(R2[V.PRE + "index.json"]))
ok("a normal run finds nothing wrong", V.PROBLEMS == [], V.PROBLEMS)
# Finding I, the same weakness here: a stored file that vanished was never noticed (the count still matched)
del R2[key]; V.PROBLEMS.clear(); V.save(days, get, put, ls=ls)
ok("a missing file is reported", [p[:2] for p in V.PROBLEMS] == [("scans", day)], V.PROBLEMS)
ok("and saved again from the Worker's copy", key in R2 and json.loads(gzip.decompress(R2[key]).decode().splitlines()[0])["rows"] == 410)
V.PROBLEMS.clear(); V.save({day: days[day][:50]}, get, put, ls=ls); ok("once saved again, the next run is clean", V.PROBLEMS == [], V.PROBLEMS)
R2[key] = R2.get(key, b"0123456789abcdef")[:-10]; was = R2[key]; V.PROBLEMS.clear(); V.save(days, get, put, ls=ls)
ok("a file changed in the store is reported and left as it is (never overwritten)", [p[:2] for p in V.PROBLEMS] == [("scans", day)] and R2[key] == was, V.PROBLEMS)
sys.exit(1 if fails else 0)
