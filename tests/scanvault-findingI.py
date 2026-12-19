"""Finding I: the sightings layer decides by content, never by a record count; it notices missing, cut short, changed
and unreadable copies; never overwrites, deletes or shrinks a stored copy; survives interrupted uploads, two runs
racing on the index and an outdated index; makes every problem visible (exit 1, counts-only lines); and an
independent reader can restore every day. In-memory Worker (tests/scanvault_fake.py), made-up data, test-only key."""
import contextlib, gzip, io, json, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scanvault_fake as F
if os.environ.get("SCANVAULT_DIR"): sys.path.insert(0, os.environ["SCANVAULT_DIR"])     # tests/scanvault-faults.py
import scanvault as V

fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails.append(n)

TODAY = "2026-12-19"
D1, D2, D3, D4 = "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"
def mk(i, so=False, h="h001"):
    r = {"s": "Made Up Seller %d" % i, "i": "Made Up Item", "p": 100 + i, "q": 1, "t": 1765000000 + i}
    if so: r["so"] = True
    return {"h": h, "src": "watcher-shop", "arr": 1765000000 + i, "v": 2, "ver": "2026.12.1", "r": r}

W = None
def fresh():
    global W
    W = F.Worker()
    return W

clock = [1766000000]
class _T:                                  # each run a little later, so "checked longest ago" means something
    sleep = staticmethod(lambda s: None)
    @staticmethod
    def time(): return clock[0]
V.time = _T

def run(days, posts=None, sample=0, get=None, put=None):
    clock[0] += 3600
    V.PROBLEMS.clear()
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        ix = V.save_sightings(days, posts or {}, get or W.get, put or W.put, today=TODAY, ls=W.ls, sample=sample)
    run.out = out.getvalue()
    return ix, [p for p in V.PROBLEMS if p[0] == "sightings"]

def index():
    raw = W.data.get(V.PRE_SIGHT + "index.json")
    return json.loads(raw) if raw else {}

def recs_of(key, day):
    try: return [json.loads(x) for x in gzip.decompress(V.unseal(day, W.data[key])).decode().splitlines()[1:]]
    except Exception: return None          # unreadable: the checks below say so, the test goes on

def current(day):
    e = index().get(day) or {}
    return recs_of(e["key"], day) if e.get("key") in W.data else None

def sold(recs): return sum(bool(x["r"].get("so")) for x in recs)
def enc(day=None): return sorted(k for k in W.data if k.endswith(".enc") and (day is None or ("/" + day + ".") in k))
def downloads(): return [p for m, p in W.calls if m == "GET" and p.endswith(".enc")]
def restore():
    out = io.StringIO()
    with contextlib.redirect_stdout(out): return V.restore_sightings(W.get, W.ls)


# 1. the reviewer's scenario 1: one unsold observation, corrected to sold, same record count
fresh(); run({D1: [mk(1)]})
first = index()[D1]["key"]
ix, pr = run({D1: [mk(1, so=True)]})
cur = current(D1)
ok("same count, corrected to sold: the stored copy now counts the sale", cur is not None and sold(cur) == 1 and index()[D1]["sold"] == 1, (index().get(D1), cur and len(cur)))
ok("the unsold observation is kept too (rows as sent are never dropped)", cur is not None and len(cur) == 2)
ok("the earlier copy is kept under its own name and listed as old", first in W.data and [v["key"] for v in index()[D1].get("old", [])] == [first] and index()[D1]["key"] != first)
ok("a correction is not a problem", pr == [], pr)

# 2. changed content with unchanged counts, sold marker removed or added
fresh(); run({D1: [mk(1), mk(2, so=True)]})
ix, pr = run({D1: [mk(1), mk(3)]})                      # same count (2), one row different, the sold one gone
cur = current(D1)
ok("same count, different rows: the new row is saved", cur is not None and {x["r"]["s"] for x in cur} == {"Made Up Seller 1", "Made Up Seller 2", "Made Up Seller 3"}, cur and len(cur))
ok("a sold marker missing from the source is not lost from the store", cur is not None and sold(cur) == 1)
ix, pr = run({D1: [mk(1, so=True), mk(2, so=True), mk(3)]})
ok("an added sold marker on an existing row is saved", sold(current(D1) or []) == 2 and index()[D1]["sold"] == 2, index()[D1].get("sold"))

# 3. a partial or smaller source never replaces a complete copy
fresh(); run({D1: [mk(i) for i in range(10)]})
keys0, k0 = set(W.data), index()[D1]["key"]
ix, pr = run({D1: [mk(i) for i in range(4)]})
ok("a smaller source that differs writes nothing and keeps the copy current", set(W.data) == keys0 and index()[D1]["key"] == k0 and pr == [], (len(W.data), pr))
ix, pr = run({D1: [mk(i) for i in range(4)] + [mk(99)]})
cur = current(D1)
ok("a smaller source with one new row: the new copy holds all 11, never just the 5", cur is not None and len(cur) == 11 and index()[D1]["sightings"] == 11, cur and len(cur))
ok("nothing is ever deleted", keys0 <= set(W.data))

# 4. the reviewer's scenario 2: the object removed, the index kept
fresh(); run({D1: [mk(1), mk(2)]})
k = index()[D1]["key"]; del W.data[k]
ix, pr = run({D1: [mk(1), mk(2)]})
ok("a removed copy is noticed", any(p[1] == D1 and "missing" in p[2] for p in pr), pr)
ok("and saved again from the source under a new name", current(D1) is not None and len(current(D1)) == 2 and index()[D1]["key"] != k)
ok("the loss is recorded in the index", [v["key"] for v in index()[D1].get("lost", [])] == [k])
ix, pr = run({D1: [mk(1), mk(2)]})
ok("once recorded and repaired, the next run is clean", pr == [], pr)
fresh(); run({D1: [mk(1), mk(2)]}); run({D1: [mk(1), mk(2), mk(3)]})
del W.data[index()[D1]["key"]]
ix, pr = run({D1: [mk(3)]})                             # the current copy gone, the source now partial
cur = current(D1)
ok("current gone, source partial: rows come back from the older copy too (last known good kept)", cur is not None and len(cur) == 3 and pr, (cur and len(cur), pr))
fresh(); run({D1: [mk(1)]}); del W.data[index()[D1]["key"]]
ix, pr = run({})                                        # the day has left the Worker: nothing to rebuild from
ok("a copy lost with no source left is still reported", any(p[1] == D1 for p in pr), pr)

# 5. cut short, corrupted at rest, inconsistent with the index
fresh(); run({D1: [mk(1), mk(2)]})
k = index()[D1]["key"]; W.data[k] = W.data[k][:-7]
ix, pr = run({D1: [mk(1), mk(2)]})
ok("a copy cut short is found by the listing (no download needed)", any(p[1] == D1 and "changed size" in p[2] for p in pr) and k in W.data, pr)
ok("and the day is saved whole again", current(D1) is not None and len(current(D1)) == 2)
fresh(); run({D1: [mk(1), mk(2)]})
k = index()[D1]["key"]; b = bytearray(W.data[k]); b[-3] ^= 1; W.data[k] = bytes(b)    # same size, listing hash unchanged
ix, pr = run({D1: [mk(1), mk(2)]}, sample=0)
ok("corrupted at rest with the same size: the cheap check alone can't see it", pr == [], pr)
ix, pr = run({D1: [mk(1), mk(2)]}, sample=5)
ok("the full re-read of a sampled day finds it", any(p[1] == D1 and "changed" in p[2] for p in pr), pr)
ok("and the day is saved whole again, the damaged copy kept", current(D1) is not None and len(current(D1)) == 2 and k in W.data)
fresh(); run({D1: [mk(1), mk(2)]})
k = index()[D1]["key"]; W.data[k] = V.seal(D1, V.unseal(D1, W.data[k]))              # other bytes, same size, still decrypts
ix, pr = run({D1: [mk(1), mk(2)]}, sample=5)
ok("a copy replaced by other bytes that still decrypt is found by the full re-read", any(p[1] == D1 and "changed" in p[2] for p in pr), pr)
fresh(); run({D1: [mk(1), mk(2)]})
ix0 = index(); ix0[D1]["sightings"] = 7; W.put(V.PRE_SIGHT + "index.json", json.dumps(ix0).encode())
ix, pr = run({D1: [mk(1), mk(2)]}, sample=5)
ok("an index that disagrees with its copy is found", any(p[1] == D1 and "differs from the index" in p[2] for p in pr), pr)
fresh(); run({D1: [mk(1)]}); run({D1: [mk(1), mk(2)]})
old0 = (index()[D1].get("old") or [{"key": index()[D1]["key"]}])[0]["key"]; b = bytearray(W.data[old0]); b[-3] ^= 1; W.data[old0] = bytes(b)
ix, pr = run({D1: [mk(1), mk(2)]}, sample=5)
ok("a sampled day's older copies are re-read too", any(p[1] == D1 and old0.rsplit("/", 1)[-1] in p[2] for p in pr), pr)

# 6. only what needs it is downloaded
fresh(); run({d: [mk(1), mk(2)] for d in (D1, D2, D3, D4)})
W.calls.clear(); ix, pr = run({d: [mk(1), mk(2)] for d in (D1, D2, D3, D4)}, sample=0)
ok("an unchanged run downloads no copy (one listing does the check)", downloads() == [] and ("GET", "/store") in W.calls, W.calls)
W.calls.clear(); ix, pr = run({d: [mk(1), mk(2)] for d in (D1, D2, D3, D4)}, sample=2)
got = {p.split("/")[-1][:10] for p in downloads()}
ok("a bounded sample is re-read in full", len(got) == 2, got)
W.calls.clear(); ix, pr = run({d: [mk(1), mk(2)] for d in (D1, D2, D3, D4)}, sample=2)
ok("the sample rotates to the days checked longest ago", {p.split("/")[-1][:10] for p in downloads()} == {D1, D2, D3, D4} - got, downloads())
W.calls.clear(); ix, pr = run({D1: [mk(1), mk(2), mk(3)], D2: [mk(1), mk(2)]}, sample=0)
new = index()[D1]["key"]
ok("a changed day is downloaded once to compare, the new copy once to read it back", sorted(downloads()) == sorted(["/store/" + (index()[D1].get("old") or [{"key": "none"}])[-1]["key"], "/store/" + new]), downloads())

# 7. interrupted uploads and recovery
fresh(); run({D1: [mk(1)]}); good = index()[D1]["key"]
def boom(key, body):
    if key.endswith(".enc"): raise OSError("connection reset")
W.on_put = boom
ix, pr = run({D1: [mk(1), mk(2)]})
W.on_put = None
ok("an upload that fails is a problem", any(p[1] == D1 and "not saved whole" in p[2] for p in pr), pr)
ok("the last good copy stays current", index()[D1]["key"] == good and good in W.data)
ix, pr = run({D1: [mk(1), mk(2)]})
ok("the next run saves it and is clean", pr == [] and current(D1) is not None and len(current(D1)) == 2, pr)
fresh(); run({D1: [mk(1)]}); good = index()[D1]["key"]
W.on_put = lambda key, body: body[: len(body) // 2] if key.endswith(".enc") else None    # cut off midway: the Worker removes it
ix, pr = run({D1: [mk(1), mk(2)]})
W.on_put = None
ok("an upload cut off midway is a problem and nothing half-written is listed", pr and index()[D1]["key"] == good and all(not k.endswith(".enc") or k in (good,) for k in W.data), (pr, enc()))
fresh(); run({D1: [mk(1)]}); good = index()[D1]["key"]
W.on_get = lambda key, body: body[:-1] if key.endswith(".enc") and key != good else body
ix, pr = run({D1: [mk(1), mk(2)]})
W.on_get = None
ok("a copy that reads back different is a problem and is not listed", any("not saved whole" in p[2] for p in pr) and index()[D1]["key"] == good, pr)
W.calls.clear(); ix, pr = run({D1: [mk(1), mk(2)]})
ok("next run: the copy that was in fact stored whole is found and listed, no new upload", pr == [] and len(current(D1) or []) == 2 and not [c for c in W.calls if c[0] == "PUT" and c[1].endswith(".enc")], (pr, W.calls))

# 8. two runs racing on the index
fresh(); run({D1: [mk(1)]})
other = {"done": False}
def racing_put(key, body):                 # run B saves its own rows for the day between A's upload and A's index write
    W.put(key, body)
    if key.endswith(".enc") and not other["done"]:
        other["done"] = True
        V.save_sightings({D1: [mk(1), mk(5)]}, {}, W.get, W.put, today=TODAY, ls=W.ls, sample=0)
ix, pr = run({D1: [mk(1), mk(2)]}, put=racing_put)
cur = current(D1)
ok("two runs at once: the current copy holds both runs' rows", cur is not None and {x["r"]["s"] for x in cur} == {"Made Up Seller 1", "Made Up Seller 2", "Made Up Seller 5"}, cur and len(cur))
listed = {index()[D1]["key"]} | {v["key"] for v in index()[D1].get("old", [])}
ok("every copy either run wrote is listed and nothing was lost", set(enc(D1)) == listed, (enc(D1), listed))
fresh(); run({D1: [mk(1)], D2: [mk(1)]})
stale = W.data[V.PRE_SIGHT + "index.json"]
def late_put(key, body):                  # run B read the index early and writes its stale copy just after A's
    W.put(key, body)
    if key.endswith("index.json") and not other.get("late"):
        other["late"] = True; W.put(key, stale)
ix, pr = run({D1: [mk(1), mk(2)], D2: [mk(1), mk(3)]}, put=late_put)
ok("an index update lost to another run is noticed and redone in the same run", len(current(D1) or []) == 2 and len(current(D2) or []) == 2, (current(D1), current(D2)))
out, probs = restore()
ok("after the race an independent read agrees with the index", probs == [], probs)

# 9. an outdated or unreadable index
fresh(); run({D1: [mk(1)]}); oldix = W.data[V.PRE_SIGHT + "index.json"]
run({D1: [mk(1), mk(2)]}); W.put(V.PRE_SIGHT + "index.json", oldix)     # the index rolled back a version
ix, pr = run({D1: [mk(1)]})
ok("an outdated index: the newer copy is found and the day holds all its rows", len(current(D1) or []) == 2 and restore()[1] == [], (current(D1), restore()[1]))
W.put(V.PRE_SIGHT + "index.json", b"{not json")
ix, pr = run({D1: [mk(1)]})
ok("an unreadable index is a problem, kept aside, and rebuilt from the stored copies", any(p[1] == "index" for p in pr) and len(current(D1) or []) == 2 and any("index.bad-" in k for k in W.data), pr)
fresh(); run({D1: [mk(1)]})
k = index()[D1]["key"]; ix0 = index(); del ix0[D1]["key"]
legacy = V.PRE_SIGHT + D1 + ".jsonl.gz.enc"; W.put(legacy, W.data[k]); ix0[D1].pop("ids_sha1", None)
W.put(V.PRE_SIGHT + "index.json", json.dumps({D1: {x: ix0[D1][x] for x in ("sightings", "sold", "rejected", "posts", "bytes", "sha1", "plain_sha1", "at")}}).encode()); del W.data[k]
ix, pr = run({D1: [mk(1)]})
ok("a day saved by the first sightings code (no versions yet) is read and kept", pr == [] and len(current(D1) or []) == 1 and legacy in W.data, pr)

# 10. independent restoration
fresh(); run({D1: [mk(1), mk(2, so=True)], D2: [mk(3)]}); run({D1: [mk(1), mk(2, so=True), mk(4)]})
out, probs = restore()
ok("restore reads every day back: rows and sold counted from the copies", out.get(D1, {}).get("rows") == 3 and out[D1]["sold"] == 1 and out[D1]["copies"] == 2 and out.get(D2, {}).get("rows") == 1 and probs == [], (out, probs))
ix0 = index(); ix0[D1].update((ix0[D1].get("old") or [{}])[0]); W.put(V.PRE_SIGHT + "index.json", json.dumps(ix0).encode())
ok("restore does not trust the index: one naming an older, smaller copy as current is caught", any("lacks 1 row" in p[1] for p in restore()[1]), restore()[1])
fresh(); run({D1: [mk(1)]}); W.data[index()[D1]["key"]] = b"CFMS1" + b"0" * 40
ok("restore reports a copy it cannot read", any("unreadable" in p[1] for p in restore()[1]), restore()[1])
fresh(); run({D1: [mk(1), mk(2)]}); V.call = W.call
out = io.StringIO()
with contextlib.redirect_stdout(out):
    try: V.check_main(); code = 0
    except SystemExit as e: code = e.code
ok("--check-sightings prints counts only and exits 0 when whole", code in (0, None) and "1 days, 2 rows, 0 problem(s)" in out.getvalue() and "Made Up" not in out.getvalue(), out.getvalue())

# 11. through main(): sightings checked against their own index, and a problem exits 1 with a counts-only line
fresh(); V.call = W.call
os.environ["SCANVAULT_SIGHTINGS"] = "1"
at = F.yesterday_noon(); yday = at.date().isoformat()
arch = tempfile.mkdtemp(prefix="svI-"); os.makedirs(os.path.join(arch, "data"))
json.dump([], open(os.path.join(arch, "data", "inbox_block.json"), "w"))
json.dump({"ids": {"made-up": {"docs": {yday + "|watcher-shop": {"rows": {"a": {}, "b": {}}}}}}}, open(os.path.join(arch, "data", "inbox_state.json"), "w"))
sys.argv = ["scanvault.py", arch]
W.posts = [F.post("a" * 16, 1, [mk(1)["r"], mk(2)["r"]], at)]
seen, real = [], V.completeness
def spy(ix, *a, **k):
    seen.append(k.get("field", "rows") if all(k.get("field", "rows") in e for e in ix.values()) else "wrong index")
    return real(ix, *a, **k)
V.completeness = spy
def main():
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        try: V.main(); code = 0
        except SystemExit as e: code = 1 if e.code else 0
    return code, out.getvalue()
code, log = main()
ok("main: a whole run exits 0", code == 0, log)
ok("main: completeness reads the scans index for scans and the sightings index for sightings", seen == ["rows", "sightings"], seen)
for k in enc(yday): del W.data[k]
code, log = main()
ok("main: a removed sightings copy makes the run exit 1", code == 1, log)
ok("main: with a counts-only line for monitoring", "preservation: 1 problem(s) this run" in log, log)
ok("main: logs carry no seller or item text", "Made Up" not in log)
ix0 = json.loads(W.data[V.PRE_SIGHT + "index.json"]); del ix0[yday]; W.put(V.PRE_SIGHT + "index.json", json.dumps(ix0).encode())
for k in enc(yday): del W.data[k]
W.posts = [F.post("b" * 16, 9, [mk(7)["r"]], at - F.datetime.timedelta(days=2))]    # yesterday's posts gone from the source
code, log = main()
ok("main: a sightings day missing while the pump counted rows is reported and fails the run", "completeness (sightings): 1 recent days missing" in log and code == 1, log)
V.completeness = real
sys.exit(1 if fails else 0)
