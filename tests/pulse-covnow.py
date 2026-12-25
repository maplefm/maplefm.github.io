"""covnow.json (tools/pulse.py covnow, Dec 22 2026): when each Free Market spot was last read, public, for Earn's
"Where to scan now". Checks: newest read per spot; nothing fresher than 30 minutes (members' deal head start lasts up
to 25); times rounded down to 10 minutes; no names, sellers or counts in the file; chat posts, unplaced rows and
inferred rooms left out. Planted faults: the hold-back off, and names let through, must each be caught.
Run: python3 tests/pulse-covnow.py   (exit 1 on any failure)"""
import json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import pulse

class NoStreams:
    def windia_rows(self, d): return []

NOW = 1798000000
def doc(who, rows, src="watcher-shop"): return {"src": src, "who": who, "rows": rows}
inbox = [
    doc("ScannerAlpha", [{"r": "FM3", "c": 7, "s": "SellerOne", "t": NOW - 5 * 3600}, {"r": "FM3", "c": 7, "s": "SellerTwo", "t": NOW - 2 * 3600 - 59}]),
    doc("ScannerBeta", [{"r": "FM5", "c": 1, "s": "SellerThree", "t": NOW - 10 * 60}]),                 # too fresh: held back
    doc("ScannerBeta", [{"r": "FM5", "c": 1, "s": "SellerThree", "t": NOW - 40 * 60}]),
    doc("ScannerGamma", [{"r": "FM9", "c": 2, "s": "SellerFour", "t": NOW - 3600}], src="watcher-chat"),  # chat: no shop
    doc("ScannerGamma", [{"r": "", "c": 4, "s": "SellerFive", "t": NOW - 3600}]),                     # no room: not placed
    doc("ScannerGamma", [{"r": "FM8", "ri": 1, "c": 4, "s": "SellerSix", "t": NOW - 3600}]),           # inferred room
]
texts = {"inbox.json": json.dumps(inbox), "streams.json": "[]"}
fails = []
def check(name, ok, note=""):
    print(("ok   " if ok else "FAIL ") + name + (" | " + str(note) if note else ""))
    if not ok: fails.append(name)

def run(fn=pulse.covnow): return fn(None, NOW, texts, NoStreams())
c = run()
r10 = lambda t: t // 600 * 600
check("newest read per spot", c["last"].get("3|7") == r10(NOW - 2 * 3600 - 59), c["last"])
check("a read in the last 30 minutes is held back", c["last"].get("5|1") == r10(NOW - 40 * 60), c["last"].get("5|1"))
check("chat, unplaced and inferred rows left out", set(c["last"]) == {"3|7", "5|1"}, sorted(c["last"]))
check("times rounded down to 10 minutes", all(v % 600 == 0 for v in c["last"].values()) and c["asof"] % 600 == 0)
blob = json.dumps(c)
check("no scanner or seller names in the file", not any(n in blob for n in ("Scanner", "Seller")), blob[:120])
check("only spot and time", set(c) == {"v", "world", "asof", "last"} and all(isinstance(v, int) for v in c["last"].values()))
# planted faults: each must make the checks above fail
old = pulse.HOLD_BACK; pulse.HOLD_BACK = 0
c2 = run(); pulse.HOLD_BACK = old
check("planted fault: hold-back off is caught", c2["last"].get("5|1") != r10(NOW - 40 * 60))
def leaky(data_dir, now, texts=None, sw=None):
    x = pulse.covnow(data_dir, now, texts, sw); x["who"] = sorted({d["who"] for d in inbox}); return x
check("planted fault: names let through is caught", any(n in json.dumps(run(leaky)) for n in ("Scanner",)))
print(("FAIL " + str(len(fails))) if fails else "ok all")
sys.exit(1 if fails else 0)
