"""Price-label calibration (tools/labelcalib.py and the label_calibration check in tools/priceintegrity.py; Cycle 8
section 9, Dec 21 2026). Made-up items and prices only. Each label is scored against the next whole day's middle sale.
Run: python3 tests/labelcalib.py"""
import json, os, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import labelcalib as LC
import priceintegrity as PI

fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400]))
    if not c: fails += 1

DAY = LC.DAY
D0 = 20800                                     # a made-up UTC day number
def at(day, hour=23): return day * DAY + hour * 3600000

def row(i, typ, conf, basis="24h", daily=(), equip=False):
    r = {"item": "Test Item %d" % i, "typ": typ, "conf": conf, "basis": basis, "kind": "sale" if conf != "lead" else "ask",
         "daily": [[d * DAY, v] for d, v in daily]}
    if equip: r["equip"] = True
    return r

def board(day, rows): return {"at": at(day), "rows": rows}

def history(n_days, spec):
    """spec(conf_index, item, day) -> (typ, next-day middle) ; runs the tool once per day, returns the state"""
    st = {}
    for d in range(D0, D0 + n_days + 1):
        rows = []
        for i in range(120):
            conf = ("verified", "watched", "lead")[i % 3]
            typ, nxt = spec(conf, i, d)
            rows.append(row(i, typ, conf, daily=[(dd, spec(conf, i, dd - 1)[1]) for dd in range(D0, d + 1)]))
        st = LC.run(board(d, rows), st, at(d))
    return st

good = lambda conf, i, d: (1000, 1000 * (1.05 if i % 2 else 0.95))
S = history(8, good)
r = S["report"]
ok("calibration: every label right within 25% is ok, 7 days scored", r["status"] == "ok" and r["days_scored"] == 7 and not r["flags"], r)
ok("calibration: each label scored separately with 40 items a day", all(r["labels"][k]["points"] == 40 * 7 for k in ("verified", "watched", "lead")), r["labels"])
ok("calibration: a day is scored only once the next day is over (today and yesterday's snapshots not scored)",
   r["days_scored"] == 7 and sorted(int(k) for k in S["snaps"])[-1] == D0 + 8, (r["days_scored"], list(S["snaps"])))

# 60% of Verified prices off by 40% next day: Verified (floor 80%) is overstated, and it scores under Watched
def verified_off(conf, i, d):
    if conf == "verified" and i % 5 < 3: return (1000, 1400)
    return good(conf, i, d)
r = history(8, verified_off)["report"]
fl = {(f["flag"], f["label"]) for f in r["flags"]}
ok("calibration: Verified right only 40% of the time is overstated (floor 80%)", r["status"] == "warn" and ("overstated", "verified") in fl, r["flags"])
ok("calibration: Verified scoring under Watched is flagged as inverted", ("inverted", "verified") in fl, r["flags"])
ok("calibration: Watched and Lead still hold, so only Verified is named", not any(f["label"] != "verified" for f in r["flags"]), r["flags"])

# Lead: floor 40%. Right half the time holds; right a third of the time does not
def lead_half(conf, i, d): return (1000, 3000) if conf == "lead" and i % 2 else good(conf, i, d)
def lead_third(conf, i, d): return (1000, 3000) if conf == "lead" and i % 3 else good(conf, i, d)
ok("calibration: Lead right 50% of the time holds its 40% floor", history(8, lead_half)["report"]["status"] == "ok")
ok("calibration: Lead right a third of the time is overstated", ("overstated", "lead") in {(f["flag"], f["label"]) for f in history(8, lead_third)["report"]["flags"]})

# too few: one day of 40 per label never judges
r = history(2, verified_off)["report"]
ok("calibration: under 50 scored items a label is not judged (too_few, no flags)", r["days_scored"] == 1 and r["status"] == "too_few" and not r["flags"], r)

# the target is the NEXT day's middle sale: a board that tracks today's sales exactly is still wrong if tomorrow moves
st = {}
mid = lambda d: 1000 if d % 2 == 0 else 2000
for d in range(D0, D0 + 9):
    rows = [row(i, mid(d), ("verified", "watched", "lead")[i % 3], daily=[(dd, mid(dd)) for dd in range(D0, d + 1)]) for i in range(120)]
    st = LC.run(board(d, rows), st, at(d))
ok("calibration: scored against the next day's middle sale, not the same day's", all(v["within25"] == 0 for v in st["report"]["labels"].values()) and st["report"]["labels"],
   st["report"]["labels"])

# equipment is left out on purpose (its typical is the clean copy, its daily middle mixes versions)
st = {}
for d in range(D0, D0 + 9):
    rows = [row(i, 1000, "verified", daily=[(dd, 9000) for dd in range(D0, d + 1)], equip=True) for i in range(80)]
    st = LC.run(board(d, rows), st, at(d))
ok("calibration: equipment rows are not scored", st["report"]["status"] == "too_few" and not st["snaps"], st["report"])

# the next day with no sales is not scored (no target), never counted as a miss
st = {}
for d in range(D0, D0 + 9):
    rows = [row(i, 1000, "watched", daily=[]) for i in range(80)]
    st = LC.run(board(d, rows), st, at(d))
ok("calibration: items with no sale the next day are not scored", st["report"]["labels"] == {} and st["report"]["status"] == "too_few", st["report"])

# a day's last run replaces that day's snapshot; only 9 days are kept
st = LC.run(board(D0, [row(1, 1000, "watched")]), {}, at(D0, 1))
st = LC.run(board(D0, [row(1, 2000, "watched")]), st, at(D0, 22))
ok("calibration: a day's last run replaces its snapshot", list(st["snaps"]) == [str(D0)] and st["snaps"][str(D0)]["Test Item 1"][0] == 2000, st["snaps"])
st = history(15, good)
ok("calibration: 9 days of snapshots are kept", len(st["snaps"]) == 9 and min(int(k) for k in st["snaps"]) == D0 + 15 - 8, sorted(st["snaps"]))

# bad inputs: no crash, nothing judged
for name, s in (("no rows", {}), ("bad values", {"rows": [{"item": "X", "typ": float("nan"), "conf": "watched"}, {"item": "Y", "typ": -5, "conf": "verified"},
                                                          {"item": "Z", "typ": 10, "conf": "made-up"}, "junk"]})):
    out = LC.run(s, {"snaps": {"junk": 1, str(D0): "x"}}, at(D0))
    ok("calibration: %s gives no snapshot and no crash" % name, out["snaps"] == {} and out["report"]["status"] == "too_few", out)

# 2. the check in the integrity report
def chk(labels, now=at(D0 + 9)):
    R = PI.check({"at": now, "rows": [{"item": "Test Item 1", "typ": 1000, "kind": "sale", "salesN": 9, "n": 9}]}, now=now, labels=labels)
    return R.checks.get("label_calibration") or {}
good_state = history(8, good)
ok("integrity: a fresh calibration that holds is ok", chk(good_state, at(D0 + 8, 23)).get("status") == "ok", chk(good_state, at(D0 + 8, 23)))
bad_state = history(8, verified_off)
c = chk(bad_state, at(D0 + 8, 23))
ok("integrity: an overstated label is a warning naming the label", c.get("status") == "warn" and "verified overstated" in c.get("note", ""), c)
c = chk(good_state, at(D0 + 10, 1))
ok("integrity: a calibration more than 24 hours old is a warning", c.get("status") == "warn" and "has not run" in c.get("note", ""), c)
ok("integrity: a missing calibration file is a warning", chk({}).get("status") == "warn")
ok("integrity: without --labels the check is not run", "label_calibration" not in PI.check({"at": at(D0), "rows": []}, now=at(D0)).checks)
c = chk(history(1, good), at(D0 + 1, 23))
ok("integrity: too few scored items is ok and says not judged yet", c.get("status") == "ok" and "not judged yet" in c.get("note", ""), c)

# 3. the command lines: counts only in the log
tmp = tempfile.mkdtemp()
sp, lp = os.path.join(tmp, "s.json"), os.path.join(tmp, "l.json")
json.dump(board(D0, [row(i, 1000, "watched") for i in range(5)]), open(sp, "w"))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "labelcalib.py"), sp, lp, str(at(D0))], capture_output=True, text=True)
ok("command line: exit 0, one line of counts, no item names, state written", r.returncode == 0 and r.stdout.count("\n") == 1 and "Test Item" not in r.stdout
   and "Test Item 1" in json.load(open(lp))["snaps"][str(D0)], (r.returncode, r.stdout, r.stderr[-300:]))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "priceintegrity.py"), "--summary", sp, "--labels", lp, "--now", str(at(D0)), "--out", os.path.join(tmp, "o.json")],
                   capture_output=True, text=True)
o = json.load(open(os.path.join(tmp, "o.json")))
ok("command line: priceintegrity --labels adds label_calibration", r.returncode == 0 and o["checks"]["label_calibration"]["status"] == "ok", (r.stdout, r.stderr[-300:], o["checks"].get("label_calibration")))

print("%d failed" % fails if fails else "all passed")
sys.exit(1 if fails else 0)
