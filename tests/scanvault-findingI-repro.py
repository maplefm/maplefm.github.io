"""Finding I, reproduced through main() with an in-memory Worker (tests/scanvault_fake.py): no network, made-up data,
test-only key. Prints what the stored sightings hold after each scenario; it does not judge, so the same script runs
on the code before and after the fix. Counts only."""
import gzip, json, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scanvault_fake as F
if os.environ.get("SCANVAULT_DIR"): sys.path.insert(0, os.environ["SCANVAULT_DIR"])
import scanvault as V

W = F.Worker(); V.call = W.call
os.environ["SCANVAULT_SIGHTINGS"] = "1"
at = F.yesterday_noon(); day = at.date().isoformat(); T = int(at.timestamp())
arch = tempfile.mkdtemp(prefix="svrepro-"); os.makedirs(os.path.join(arch, "data"))
json.dump([], open(os.path.join(arch, "data", "inbox_block.json"), "w"))
json.dump({"ids": {"made-up-hash": {"docs": {day + "|watcher-shop": {"rows": {"one": {}}}}}}}, open(os.path.join(arch, "data", "inbox_state.json"), "w"))   # the pump counted 1 row
sys.argv = ["scanvault.py", arch]
seen = []
real_comp = V.completeness
def spy(index, *a, **k):
    seen.append("sightings index" if any("sightings" in (e or {}) for e in index.values()) else "scans index" if index else "empty index")
    return real_comp(index, *a, **k)
V.completeness = spy


def run(label):
    seen.clear()
    try: V.main(); code = 0
    except SystemExit as e: code = e.code if isinstance(e.code, int) else 1
    print("%s: main() exit %s; completeness was given: %s" % (label, code, ", ".join(seen) or "nothing"))


def scans():
    raw = W.data.get(V.PRE + "index.json"); e = (json.loads(raw) if raw else {}).get(day)
    if not e: return "no index entry"
    blob = W.data.get(V.PRE + day + ".jsonl.gz")
    if blob is None: return "index lists %d rows, %d sold; the file is MISSING" % (e["rows"], e["sold"])
    recs = [json.loads(x) for x in gzip.decompress(blob).decode().splitlines()[1:]]
    return "index lists %d rows, %d sold; the file holds %d rows, %d sold" % (e["rows"], e["sold"], len(recs), sum(bool(r.get("so")) for r in recs))


def stored():
    raw = W.data.get(V.PRE_SIGHT + "index.json")
    e = (json.loads(raw) if raw else {}).get(day)
    if not e: return "no index entry"
    key = e.get("key") or V.PRE_SIGHT + day + ".jsonl.gz.enc"
    blob = W.data.get(key)
    if blob is None: return "index lists %d rows, %d sold; the file is MISSING" % (e["sightings"], e["sold"])
    lines = gzip.decompress(V.unseal(day, blob)).decode().splitlines()
    recs = [json.loads(x) for x in lines[1:]]
    return "index lists %d rows, %d sold; the file holds %d rows, %d sold; %d sightings objects in the store" % (
        e["sightings"], e["sold"], len(recs), sum(bool(r["r"].get("so")) for r in recs),
        sum(1 for k in W.data if k.startswith(V.PRE_SIGHT) and k.endswith(".enc")))


row = {"s": "Made Up Seller", "i": "Work Gloves", "p": 1000, "q": 1, "t": T}
print("Scenario 1: one unsold observation saved, then corrected to sold (same record count)")
W.posts = [F.post("a" * 16, 1, [row], at)]
run("  run 1"); print("  after run 1: sightings:", stored()); print("    (old scans vault, for comparison: %s)" % scans())
W.posts = [F.post("a" * 16, 1, [dict(row, so=True)], at)]
run("  run 2"); print("  after run 2: sightings:", stored()); print("    (old scans vault, for comparison: %s)" % scans())

print("Scenario 2: the encrypted object (and, for comparison, the old vault's file) removed from the store, the indexes kept, same input again")
gone = [k for k in W.data if k.startswith(V.PRE_SIGHT) and k.endswith(".enc")] + [V.PRE + day + ".jsonl.gz"]
for k in gone: del W.data[k]; W.meta.pop(k, None)
print("  removed %d object(s)" % len(gone))
run("  run 3"); print("  after run 3: sightings:", stored()); print("    (old scans vault, for comparison: %s)" % scans())

print("Scenario 3 (idx vs sidx): which index the completeness check reads is shown on each run line above")
