"""Finding H reproduction: does the ledger's answer depend on the order observations arrive in? Synthetic data only;
prints counts only. usage: findingH_repro.py [LEDGER_DIR]   (default: this checkout's tools/salesledger)

The evidence: one listing (same seller, item, price, stats, slot) seen SOLD at T0, seen OPEN (listed again) at T0+60 s,
seen SOLD again at T0+120 s. Read in time order that is two sales (sold, relisted, sold again); the evidence is the same
whatever order the three sightings reach the ledger in, so every arrival order must give the same answer.
Scenarios, each over all 6 arrival orders:
  A one pass             all three rows fed in one pass
  B one pass each        each row in its own pass, a minute of arrival apart
  C cache rebuilt        each row in its own pass; state.sqlite deleted and rebuilt from the day files before each pass
  D day boundary         as B, with T0 one minute before midnight UTC (the sales straddle two days)
  E late, day closed     the first two rows on time, the third 3 days later, after a pass that froze their day
"late: counted" is the ledger's stats["late"] summed over the 6 orders (old code: late rows NOT written; new code: late
sightings written as late records); "records on disk" counts records marked late in the store.
"""
import gzip, importlib.util, os, shutil, sys, tempfile, itertools
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(HERE)
spec = importlib.util.spec_from_file_location("ledger_under_test", os.path.join(SRC, "ledger.py"))
ledger = importlib.util.module_from_spec(spec); spec.loader.exec_module(ledger)

D = 86400
T_MID = 1_800_000_000 - 1_800_000_000 % D + 8 * 3600       # 08:00 UTC
T_EDGE = 1_800_000_000 - 1_800_000_000 % D + D - 60        # 23:59 UTC


def obs(t0):
    def row(t, so):
        r = {"i": "Work Gloves", "p": 10_000_000, "q": 1, "s": "synthetic-seller", "t": t, "_o": 0, "x": {"ATT": 9, "SLOTS": 5}, "src": "scan-a"}
        if so: r["so"] = True; r["ss"] = t
        return r
    return {"S0": row(t0, True), "O60": row(t0 + 60, False), "S120": row(t0 + 120, True)}


DROPPED = [0]; LATE_REC = [0]


def run(order, t0, mode):
    d = tempfile.mkdtemp()
    try:
        rows = obs(t0)
        if mode == "one pass":
            L = ledger.Ledger(d, "Windia", "salt", pass_id="p0")
            now = t0 + 180
            for name in order: L.see(rows[name], now)
            L.finish(now); L.db.close(); DROPPED[0] += L.stats.get("late", 0)
        else:
            for n, name in enumerate(order):
                now = t0 + 180 + 60 * n
                if mode == "late" and n == 2:            # a pass with nothing new 3 days on freezes the day first
                    L = ledger.Ledger(d, "Windia", "salt", pass_id="p-freeze"); L.finish(t0 + 3 * D); L.db.close()
                    now = t0 + 3 * D + 60
                if mode == "rebuild" and n:
                    os.remove(os.path.join(d, "Windia", "state.sqlite")); ledger.rebuild_state(d, "Windia", now)
                L = ledger.Ledger(d, "Windia", "salt", pass_id="p%d" % n)
                L.see(rows[name], now); L.finish(now); L.db.close(); DROPPED[0] += L.stats.get("late", 0)
        ev = ledger.read(d, "Windia")
        LATE_REC[0] += sum(l.count('"late":') for r, _, fs in os.walk(d) for f in fs if ".jsonl" in f
                           for l in (gzip.open if f.endswith(".gz") else open)(os.path.join(r, f), "rt"))
        low = sum(1 for e in ev if e.get("basis") != "gap>24h")
        return len(ev), low
    finally:
        shutil.rmtree(d)


SCEN = [("A one pass", T_MID, "one pass"), ("B one pass each", T_MID, "each"), ("C cache rebuilt", T_MID, "rebuild"),
        ("D day boundary", T_EDGE, "each"), ("E late, day closed", T_MID, "late")]
bad = 0
print("ledger under test:", os.path.relpath(SRC, os.path.dirname(os.path.dirname(SRC))) if SRC else SRC)
for title, t0, mode in SCEN:
    DROPPED[0] = LATE_REC[0] = 0
    res = {o: run(o, t0, mode) for o in itertools.permutations(["S0", "O60", "S120"])}
    counts = sorted({r[0] for r in res.values()})
    print(f"{title:22s} " + "  ".join(f"{'>'.join(o)}={r[0]}" for o, r in res.items()) + f"   distinct answers: {counts}; late: counted {DROPPED[0]}, records on disk {LATE_REC[0]}")
    if counts != [2]: bad += 1
print(f"{bad} of {len(SCEN)} scenarios give an answer other than 2 sales in some arrival order")
