"""Daily market accounting (Cycle 8, section 5): collected, retained, rejected, quarantined and used, per source, world
and day, from the sightings copy, the streams copy, the sales ledger's absence and the working store. Made-up rows,
in-memory store (tests/scanvault_fake.py), test-only key. Counts only in what it writes and prints."""
import contextlib, io, json, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scanvault_fake as F
import accounting as A, scanvault, streamvault, streamworld

fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails.append(n)

DAY, NOW = "2026-12-19", 1797724800 + 3600          # Dec 20 01:00 UTC
T = 1797638400 + 3600
def r(i, **kw):
    x = {"s": "Madeup Seller %d" % i, "i": "Madeup Item %d" % i, "p": 1000 + i, "q": 1, "t": T + i}
    x.update(kw); return x

sight = [
    {"h": "a1", "src": "watcher-shop", "arr": T, "r": r(1)},
    {"h": "a1", "src": "watcher-shop", "arr": T, "r": r(1, t=T + 500)},           # the same listing seen again
    {"h": "a1", "src": "watcher-shop", "arr": T, "r": r(2, so=True)},
    {"h": "a1", "src": "watcher-shop", "arr": T, "r": r(3, s=""), "bad": "s empty"},  # rejected: no seller
    {"h": "a1", "src": "watcher-shop", "arr": T, "r": r(4, w="Zenith")},
    {"h": "a1", "src": "watcher-shop", "arr": T, "r": r(5, w="Bera"), "bad": "?"},     # a world the site doesn't keep
]
arch = tempfile.mkdtemp(prefix="acct-")
os.makedirs(os.path.join(arch, "data"))
json.dump([{"day": DAY, "rows": [r(1)]}, {"day": "2026-12-18", "rows": [r(9)] * 4}], open(os.path.join(arch, "data", "inbox.json"), "w"))
json.dump([{"day": DAY, "rows": [r(4, w="Zenith")]}], open(os.path.join(arch, "data", "inbox-zenith.json"), "w"))
json.dump({"v": 1, "zenith": ["chan_z"]}, open(os.path.join(arch, "data", "stream-worlds.json"), "w"))

streams = [
    {"h": "chan_w", "src": "stream-shop", "arr": T, "up": "a" * 40, "r": r(10, c=1)},
    {"h": "chan_w", "src": "stream-shop", "arr": T + 60, "up": "b" * 40, "r": r(10, c=2)},     # same listing, read again
    {"h": "chan_w", "src": "stream-shop", "arr": T + 60, "up": "b" * 40, "r": r(11, su=1, so=True)},
    {"h": "chan_z", "src": "stream-shop", "arr": T, "up": "a" * 40, "r": r(12)},
    {"h": "chan_u", "src": "stream-chat", "arr": T, "up": "a" * 40, "r": r(13)},
    {"h": "chan_w", "src": "stream-shop", "arr": T, "up": "a" * 40, "r": {"s": "", "i": "x", "p": None, "t": T}, "bad": "incomplete"},
]

# no current classification file (the v1 file is not one): every stream row is held back, none counted as Windia
place, note = A.placer(arch)
ok("no classification: the note says every stream row is quarantined", "quarantined" in note and "no current world classification" in note, note)
rec = A.day_record(DAY, arch, sight, None, streams, True, place, note, NOW)
w, z, o = rec["inbox"]["Windia"], rec["inbox"]["Zenith"], rec["inbox"]["other"]
ok("inbox collected rows: every distinct row sent", (w["collected_rows"], z["collected_rows"], o["collected_rows"]) == (4, 1, 1), rec["inbox"])
ok("inbox collected listings: one listing seen twice counts once", w["collected_listings"] == 2, w)
ok("inbox rejected: the row with no seller, with its reason", w["rejected_rows"] == 1 and w["rejected_why"] == {"s empty": 1}, w)
ok("inbox quarantined: the row of a world the site doesn't keep", o["quarantined_rows"] == 1 and o["rejected_rows"] == 0, o)
ok("inbox used: rows of that day in the working store, by world", w["used_rows"] == 1 and z["used_rows"] == 1, (w, z))
ok("inbox not used: listings the working store does not carry", w["not_used_listings"] == 1, w)
ok("inbox retained sold: null when the ledger was not read", w["retained_sold"] is None)
ok("streams, no classification: nothing placed on Windia or Zenith", set(rec["streams"]) == {"none"}, rec["streams"])
sn = rec["streams"]["none"]
ok("streams, no classification: all 4 listings quarantined, none used", (sn["collected_listings"], sn["quarantined_listings"], sn["used_listings"]) == (4, 4, 0), sn)
ok("streams: a listing read twice is one listing", sum(v["collected_listings"] for v in rec["streams"].values()) == 4, rec["streams"])
ok("streams: incomplete row counted as rejected, never as a listing", sn["rejected_rows"] == 1, sn)
ok("streams retained rows: the stored copy's lines (the incomplete line included)", sn["retained_rows"] == 6, sn)

# the real finding M rule (PR 1001): a current v2 public file places chan_w on Windia and chan_z on Zenith; chan_u is
# undecided and is held back
import datetime
json.dump({"v": streamworld.VERSION, "at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
           "wh": [streamworld.public_key("chan_w")], "zh": [streamworld.public_key("chan_z")]},
          open(os.path.join(arch, "data", "stream-worlds-public.json"), "w"))
place, note = A.placer(arch)
ok("finding M rule named", "StreamWorlds" in note, note)
rec1 = A.day_record(DAY, arch, sight, None, streams, True, place, note, NOW)
sw, sz, sn = rec1["streams"]["Windia"], rec1["streams"]["Zenith"], rec1["streams"]["none"]
ok("streams M: decided channels placed on their worlds", (sw["used_listings"], sz["used_listings"]) == (2, 1), rec1["streams"])
ok("streams M: undecided channel quarantined, not Windia", sn["quarantined_listings"] == 1 and sn["used_listings"] == 0, sn)
ok("streams M retained rows by world", (sw["retained_rows"], sz["retained_rows"]) == (4, 1), (sw, sz))
json.dump({"v": streamworld.VERSION, "at": "2026-01-01T00:00:00+00:00", "wh": [streamworld.public_key("chan_w")], "zh": []},
          open(os.path.join(arch, "data", "stream-worlds-public.json"), "w"))
place_stale, note_stale = A.placer(arch)
ok("streams M: a stale classification file places nothing", place_stale("chan_w", {"s": "x"}) is None and "quarantined" in note_stale, note_stale)
os.remove(os.path.join(arch, "data", "stream-worlds-public.json"))

# a stream copy read from git history (not stored): retained is null
class FakeSW:
    ok = True
    def __init__(self, data_dir): pass
    def row_world(self, ch, seller): return {"chan_w": "Windia", "chan_z": "Zenith"}.get(ch)
real_SW = streamworld.StreamWorlds
streamworld.StreamWorlds = FakeSW
place, note = A.placer(arch)
streamworld.StreamWorlds = real_SW
rec2 = A.day_record(DAY, arch, sight, None, streams, False, place, note, NOW)
ok("finding M rule named", "StreamWorlds" in note, note)
ok("streams M: undecided channel quarantined, not Windia", rec2["streams"]["none"]["quarantined_listings"] == 1 and rec2["streams"]["Windia"]["collected_listings"] == 2, rec2["streams"])
ok("streams from git history: retained is null and a note says so", rec2["streams"]["Windia"]["retained_rows"] is None and any("git history" in n for n in rec2["notes"]), rec2)

# a missing sightings copy is a note, never zeros
rec3 = A.day_record(DAY, arch, None, None, None, False, place, note, NOW)
ok("no copy: noted, no counts made up", rec3["inbox"] == {} and rec3["streams"] == {} and len(rec3["notes"]) == 3, rec3)

# the sales ledger's sold sightings for the day
lr = os.path.join(arch, "data", "ledger"); os.makedirs(os.path.join(lr, "Windia", "2026-12"))
line = {"r": "obs", "sk": "k1", "i": "Madeup Item 2", "p": 1002, "q": 1, "s": [[T + 2, "watcher-shop"]]}
import gzip
with gzip.open(os.path.join(lr, "Windia", "2026-12", DAY + ".jsonl.gz"), "wt") as f: f.write(json.dumps(line) + "\n")
rec4 = A.day_record(DAY, arch, sight, lr, streams, True, A.placer(arch)[0], note, NOW)
ok("inbox retained sold: the ledger's sold sightings of the day", rec4["inbox"]["Windia"]["retained_sold"] == 1, rec4["inbox"]["Windia"])

# counts only: no seller, item or channel names in a record
blob = json.dumps([rec, rec2, rec3, rec4])
ok("records hold counts only", "Madeup" not in blob and "chan_" not in blob, blob[:200])

# end to end: main() reads the sightings and streams copies from the store and writes one record per day
W = F.Worker()
for mod in (scanvault, streamvault.S):
    mod.get_file, mod.put_file, mod.list_files, mod.call = W.get, W.put, W.ls, W.call     # never the network
with contextlib.redirect_stdout(io.StringIO()):
    scanvault.save_sightings({DAY: sight}, {DAY: 1}, get=W.get, put=W.put, ls=W.ls, today="2026-12-20")
    streamvault.S.save_sightings({DAY: streams}, {DAY: 2}, get=W.get, put=W.put, ls=W.ls, today="2026-12-20")
A.time.time = lambda: NOW
out = io.StringIO(); sys.argv = ["accounting.py", arch, "--days", "1", "--out", os.path.join(arch, "out.json")]
with contextlib.redirect_stdout(out): A.main()
got = json.loads(W.get(A.PRE + DAY + ".json"))
ok("main: one record for the finished day, stored and read back", got["day"] == DAY and got["inbox"]["Windia"]["collected_rows"] == 4 and set(got["streams"]) == {"none"} and got["streams"]["none"]["retained_rows"] == 6, got)
ok("main: the log holds counts only", "Madeup" not in out.getvalue() and "chan_" not in out.getvalue(), out.getvalue()[:300])

print("\naccounting: %d failed" % len(fails))
sys.exit(1 if fails else 0)
