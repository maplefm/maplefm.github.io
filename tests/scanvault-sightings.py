"""Sightings (off unless SCANVAULT_SIGHTINGS=1): every distinct row as sent, encrypted, never fewer, read back; and the
completeness check. Made-up scanners and sellers only."""
import base64, datetime, gzip, hashlib, json, os, subprocess, sys, zlib
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(HERE, "tools"))
if os.environ.get("SCANVAULT_DIR"): sys.path.insert(0, os.environ["SCANVAULT_DIR"])     # tests/scanvault-faults.py: a planted fault
os.environ["INBOX_KEY"] = "test-only-key"
import scanvault as V, inbox      # scanvault first: inbox puts tools/ at the front of the path
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)
now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0); yd = now - datetime.timedelta(days=1); day = yd.date().isoformat()
T = int(yd.timestamp())
def post(sid, seq, rows, ver="2026.12.1", at=None):
    z = base64.b64encode(zlib.compress(json.dumps([{"src": "watcher-shop", "at": (at or yd).isoformat(), "rows": rows}]).encode())).decode()
    return [(at or yd).isoformat(), json.dumps({"v": 2, "id": sid, "seq": seq, "k": 0, "n": 1, "z": z, "nm": "SecretScannerName", "ver": ver})]
A, B = "a" * 16, "b" * 16
sale = {"s": "Seller One", "i": "Work Gloves", "p": 20000000, "q": 1, "t": T, "so": True, "_o": 0, "x": {"ATT": 10, "SLOTS": 0, "UP": 5}}
relist = dict(sale, t=T + 600); relist.pop("so")
sale2 = dict(sale, t=T + 1200)
posts = [post(A, 1, [sale, {"s": "x", "i": "Elixir", "p": 100, "q": 1, "t": T}]),
         post(A, 2, [sale, relist]),                     # the sale again (resend) and the same listing relisted
         post(A, 3, [sale2, {"s": "y", "i": "Elixir", "p": -5, "q": 1, "t": T}]),   # sold again; a bad price
         post(B, 4, [dict(sale, s="Seller Two")])]
sd, np = V.sightings_of(posts, set())
rows = sd[day]
ok("every distinct row kept: resend once, relist and second sale apart", len(rows) == 6, len(rows))
ok("both sales of the same listing are there", sum(1 for r in rows if r["r"].get("so") and r["r"]["s"] == "Seller One") == 2)
ok("the merged copy has only one row for that listing", sum(1 for r in V.days_of(posts, {"ids": {}}, set())[day] if r.get("s") == "Seller One") == 1)
ok("a rejected row is kept, marked with the pump's reason", [r["bad"] for r in rows if "bad" in r] == ["p range"], [r.get("bad") for r in rows])
ok("rows are stored as sent (no fixes)", any(r["r"] == relist for r in rows))
ok("scanner names and raw ids are not stored", "SecretScannerName" not in json.dumps(rows) and A not in json.dumps(rows))
ok("posts counted per day", np[day] == 4)
R2 = {}; get, put = R2.get, R2.__setitem__
ls = lambda pre: {k: {"sha1": hashlib.sha1(v).hexdigest(), "size": len(v)} for k, v in R2.items() if k.startswith(pre)}
idx = V.save_sightings(sd, np, get, put, ls=ls)
key = idx[day]["key"]
ok("stored under a versioned name the index lists", key.startswith(V.PRE_SIGHT + day + ".v1-") and key.endswith(".jsonl.gz.enc"), key)
blob = R2[key]
ok("stored encrypted: no seller or item text readable", b"Seller One" not in blob and b"Work Gloves" not in blob and blob[:5] == b"CFMS1")
lines = gzip.decompress(V.unseal(day, blob)).decode().splitlines()
ok("decrypts with the derived key to header + rows", json.loads(lines[0])["sightings"] == 6 and len(lines) == 7)
try: V.unseal("2000-01-01", blob); ok("a file can't be passed off as another day's", False)
except Exception: ok("a file can't be passed off as another day's", True)
os.environ["INBOX_KEY"] = "another-key"
try: V.unseal(day, blob); ok("a different key cannot read it", False)
except Exception: ok("a different key cannot read it", True)
os.environ["INBOX_KEY"] = "test-only-key"
was = dict(R2); V.save_sightings({day: rows[:2]}, np, get, put, ls=ls)
ok("a smaller copy never replaces it", R2[key] == was[key] and json.loads(R2[V.PRE_SIGHT + "index.json"])[day]["key"] == key and not [k for k in R2 if k not in was])
V.save_sightings({now.date().isoformat(): rows}, np, get, put, ls=ls); ok("today waits until it is over", not any(k.startswith(V.PRE_SIGHT + now.date().isoformat()) for k in R2))
V.PROBLEMS.clear()
V.save_sightings({"2026-01-01": rows}, np, lambda k: b"bad" if "2026-01-01" in k else R2.get(k), put, ls=ls)
ok("a copy that reads back wrong is a problem (the run exits 1) and is not listed", [p[:2] for p in V.PROBLEMS][:1] == [("sightings", "2026-01-01")] and not json.loads(R2[V.PRE_SIGHT + "index.json"]).get("2026-01-01", {}).get("sha1"), V.PROBLEMS)
del os.environ["INBOX_KEY"]
try: V.save_sightings({"2026-01-02": rows}, np, get, put, ls=ls); ok("no key: refuses rather than writing plain text", False)
except SystemExit: ok("no key: refuses rather than writing plain text", not any(k.startswith(V.PRE_SIGHT + "2026-01-02") for k in R2))
os.environ["INBOX_KEY"] = "test-only-key"
# completeness
today = "2026-12-19"
st = {"ids": {"h1": {"docs": {"2026-12-18|watcher-shop": {"rows": {str(i): {} for i in range(100)}}, "2026-12-17|watcher-shop": {"rows": {}},
                              "2026-12-06|watcher-shop": {"rows": {"a": {}}}, "2026-12-16|watcher-shop": {"rows": {}}},
                     "trim": {"2026-12-17|watcher-shop": {"sent": 1000}, "2026-12-16|watcher-shop": {"sent": 50}}}}}
index = {"2026-12-18": {"rows": 100}, "2026-12-17": {"rows": 700}}
rep = V.completeness(index, st, today)
ok("a day thinner than the pump counted is reported", rep["thin"] == [["2026-12-17", 700, 1000]], rep)
ok("missing days are reported", rep["missing"] == ["2026-12-16", "2026-12-06"], rep)
ok("a missing day the Worker deletes within 3 days is flagged to fail the run", rep["expiring"] == ["2026-12-06"], rep)
ok("a day nobody scanned is not missing", "2026-12-15" not in rep["missing"])
# off by default: main() never touches sightings unless switched on
src = open(os.path.join(HERE, "tools", "scanvault.py")).read()
ok("switch is off unless SCANVAULT_SIGHTINGS=1", 'os.environ.get("SCANVAULT_SIGHTINGS") == "1"' in src)
wf = open(os.path.join(HERE, ".github", "workflows", "scanvault.yml")).read()
ok("the nightly workflow switches it on and installs the decryption library", 'SCANVAULT_SIGHTINGS: "1"' in wf and "cryptography==" in wf)
sys.exit(1 if fails else 0)
