"""Resale prediction accuracy monitor (tools/resalewatch.py, Development Cycle 8 owner section 7). Synthetic data only.

  python3 tests/resalewatch.py          every case; exit 1 on any failure

Covers: sealing before outcomes (encrypted, content-named, chained, write-once, config copied), the methods' rules,
outcome windows and units, late and missing ledger data, sealed predictions never recomputed, tampering, drift /
decline / overestimate / not-sealed flags with one alert per incident, world separation, read-only inputs, exit codes
and a log with no item names."""
import copy, gzip, hashlib, io, json, os, shutil, sys, tempfile, contextlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.environ.get("RESALEWATCH_DIR") or os.path.join(ROOT, "tools"))     # tests/resalewatch-faults.py
os.environ["INBOX_KEY"] = "synthetic-test-key"
import resalewatch as rw

FAILS = []
def ok(cond, what):
    print(("  ok   " if cond else "  FAIL ") + what)
    if not cond: FAILS.append(what)

T0 = 1798000000                         # a synthetic seal time
H = 3600


def cfg(**kw):
    c = copy.deepcopy(rw.load_config())
    c["drift"]["min_item_days"] = kw.get("min_n", 500)
    c["overestimate"]["min_item_days"] = kw.get("min_o", 100)
    return c


def summary(world="Windia", rows=None, at=T0):
    rows = rows if rows is not None else [
        {"item": "Synth Potion", "cat": "Use", "kind": "sale", "basis": "24h", "typ": 1000, "salesN": 50},
        {"item": "Synth Scroll", "cat": "Scrolls", "kind": "sale", "basis": "3d", "typ": 500000, "salesN": 40},
        {"item": "Synth Rare", "cat": "Etc", "kind": "sale", "basis": "old", "typ": 2000, "salesN": 3},
        {"item": "Synth Asked", "cat": "Etc", "kind": "ask", "basis": "ask", "typ": 9000, "salesN": 0},
        {"item": "Synth Stars", "cat": "Stars", "kind": "sale", "basis": "24h", "typ": 300000, "salesN": 30},
        {"item": "Synth Gloves", "cat": "Equips", "kind": "sale", "basis": "clean", "typ": 50000, "salesN": 60, "equip": True, "rk": "ATT"}]
    return {"at": at * 1000 - 60000, "world": world, "rows": rows}


def ev(i, p, t, q=1, x=None, e=None):
    return {"i": i, "p": p, "q": q, "fs": t, "t": t, "x": x, "e": e or "%s-%d-%d" % (i, p, t)}


def fresh():
    d = tempfile.mkdtemp(prefix="resalewatch-")
    return d, rw.Store(d)


def ledger_dir(base, through, worlds=("Windia", "Zenith"), sold=1, files=True):
    """a ledger whose checkpoint is at `through`, with every UTC day from T0 - 1 day to `through` indexed (sold sightings
    = sold) and its closed-day file on disk when files is True. Outcomes themselves come from the injected reader."""
    p = os.path.join(base, "ledger"); os.makedirs(p, exist_ok=True)
    with open(os.path.join(p, "checkpoint.json"), "w") as f:
        json.dump({"t": through, "state": {"Windia": "%d-aaaaaa" % through, "Zenith": "%d-bbbbbb" % through}}, f)
    for w in worlds:
        days, t = {}, T0 - 86400
        while t <= through + 86400:
            day = rw._day(t); days[day] = {"closed": True, "records": 1, "sold": sold}
            if files:
                os.makedirs(os.path.join(p, w, day[:7]), exist_ok=True)
                open(os.path.join(p, w, day[:7], day + ".jsonl.gz"), "wb").close()
            t += 86400
        json.dump({"days": days}, open(os.path.join(p, w, "index.json") if os.path.isdir(os.path.join(p, w)) else (os.makedirs(os.path.join(p, w)) or os.path.join(p, w, "index.json")), "w"))
    return p


print("sealing")
d, st = fresh()
c = cfg()
k1 = rw.seal(st, "Windia", summary(), T0, {"file": "x"}, c)
raw = open(os.path.join(d, k1), "rb").read()
ok(raw[:5] == b"CFMR1" and b"Synth" not in raw and raw[5:7] != b"\x1f\x8b", "the sealed file is encrypted (no item name readable)")
doc = st.read(k1)
ok(rw._sha(doc)[:10] == rw.NAME.match(k1).group(2), "the file name carries the hash of its content")
ok(doc["prev"] is None and doc["config"]["version"] == c["version"], "first file: no chain link, full config copied")
P = {r["i"]: r for r in doc["rows"]}
ok(P["Synth Potion"]["p"] == {"prod-fast-5": 950.0, "flat-10": 900.0, "var-5-15": 950.0}, "liquid cheap item: 5% / 10% / 5%")
ok(P["Synth Scroll"]["p"]["var-5-15"] == 425000.0, "an item over 100K gets 15% from the variable method")
ok(P["Synth Rare"]["p"]["var-5-15"] == 1700.0, "a slow seller gets 15% from the variable method")
ok(P["Synth Gloves"]["p"]["var-5-15"] == 42500.0, "equipment gets 15% from the variable method")
ok(P["Synth Asked"]["p"] == {} and P["Synth Asked"]["why"]["prod-fast-5"] == "ask-priced", "ask-priced rows get no resale price, with the reason")
k2 = rw.seal(st, "Windia", summary(at=T0 + 86400), T0 + 86400, {"file": "x"}, c)
ok(st.read(k2)["prev"] == {"key": k1, "sha256": rw._sha(doc)}, "the next file links to the one before (hash chain)")
try: rw.seal(st, "Windia", summary(), T0 + 3600, {"file": "x"}, c); ok(False, "a back-dated seal is refused")
except ValueError: ok(True, "a back-dated seal is refused")
try: rw.seal(st, "Windia", summary(world="Zenith"), T0 + 2 * 86400, {"file": "x"}, c); ok(False, "a Zenith summary is never sealed as Windia")
except ValueError: ok(True, "a Zenith summary is never sealed as Windia")
try: st.write_once(k1, {"x": 1}); ok(False, "an existing file is never written over")
except FileExistsError: ok(True, "an existing file is never written over")

import importlib.util as _iu
_sv = _iu.spec_from_file_location("_inboxstore", os.path.join(os.path.dirname(rw.__file__), "scanvault.py")); _m = _iu.module_from_spec(_sv); _sv.loader.exec_module(_m); _m.MAGIC = b"CFMR1"   # same file mark: only the key differs
try: _m.unseal(k1, raw); ok(False, "resale files have their own key: the inbox sightings key cannot open them")
except Exception: ok(True, "resale files have their own key: the inbox sightings key cannot open them")

print("outcome windows and units")
events = [ev("Synth Potion", 2000, T0 - 10),            # before the seal: not an outcome
          ev("Synth Potion", 1900, T0),                 # at the seal second: not an outcome (strictly after)
          ev("Synth Potion", 900, T0 + 2 * H),          # 24h: under R
          ev("Synth Potion", 1000, T0 + 5 * H),         # 24h: over R
          ev("Synth Potion", 1200, T0 + 30 * H),        # 24-72h
          ev("Synth Potion", 5000, T0 + 73 * H),        # after 72h: not an outcome
          ev("Synth Stars", 310000, T0 + H, q=500),     # Stars: per stack, not per star
          ev("Synth Scroll", 900000, T0 + H, q=2),      # 450,000 each
          ev("Synth Rare", 1500, T0 + H, q=0),          # quantity unread: priced as one, counted
          ev("Synth Gloves", 40000, T0 + H, x={"ATT": 10, "SLOTS": 7}),
          ev("Synth Gloves", 41000, T0 + 2 * H, x={"ATT": 10, "SLOTS": 7}),
          ev("Synth Gloves", 300000, T0 + 3 * H, x={"ATT": 14, "SLOTS": 0}),
          ev("Synth Gloves", 45000, T0 + 4 * H, x=None)]
rows, qu = rw.score_rows(doc, events)
R = {r["i"]: r for r in rows}
p = R["Synth Potion"]
ok(p["n"] == {"24": 2, "72": 3}, "only sales after the seal and inside each window count (2 in 24h, 3 in 72h)")
m = p["m"]["prod-fast-5"]
ok(m["hit24"] == 1 and m["hit72"] == 1 and m["share24"] == 0.5, "hit and share against R = 950")
ok(m["ratio24"] == round(950 / 950, 4) and m["err24"] == 0.0, "median 24h sale 950 / R 950 = 1.0, error 0")
ok(R["Synth Stars"]["m"]["prod-fast-5"]["ratio24"] == round(310000 / 285000, 4), "Stars are priced per stack, as the board does")
ok(R["Synth Scroll"]["m"]["prod-fast-5"]["ratio24"] == round(450000 / 475000, 4), "other bundles are priced per unit")
ok(qu == 1, "an outcome with no quantity read is counted (1)")
ok("Synth Asked" not in R, "rows with no resale price are not scored")
g = R["Synth Gloves"]["stat"]
ok(g == {"10": [2, 40500.0], "14": [1, 300000.0], "?": [1, 45000.0]}, "equipment outcomes are kept per actual stat, unread apart")

print("late and missing data")
d, st = fresh()
c = cfg()
k = rw.seal(st, "Windia", summary(), T0, {"file": "x"}, c)
base = tempfile.mkdtemp()
end = T0 + 72 * H
calls = []
def reader(world, lo, hi): calls.append(world); return [e for e in events]
r0 = rw.score(st, ledger_dir(base, end + 10 * H), end + H, reader)
ok(r0["pending"] == 1 and r0["scored"] == 0, "before the window plus grace has passed: pending")
r1 = rw.score(st, ledger_dir(base, end + H), end + 3 * H, reader)
ok(r1["pending"] == 1 and r1["scored"] == 0, "ledger not yet past the window plus grace: pending, not scored as unsold")
r2 = rw.score(st, ledger_dir(base, end + 3 * H), end + 4 * H, reader)
ok(r2["scored"] == 1 and calls == ["Windia"], "once the ledger has caught up: scored, from this world's ledger only")
r3 = rw.score(st, ledger_dir(base, end + 3 * H), end + 5 * H, reader)
ok(r3["scored"] == 0 and r3["pending"] == 0, "a scored file is never scored again")
d, st = fresh()
k = rw.seal(st, "Windia", summary(), T0, {"file": "x"}, c)
r4 = rw.score(st, ledger_dir(base, T0), end + 8 * 86400, reader)
sk = [x for x in st.ls("score/Windia/")]
ok(r4["missing"] == 1 and st.read(sk[0])["status"] == "missing" and st.read(sk[0])["rows"] is None,
   "ledger still behind after max_wait_days: recorded as missing with the reason, never as unsold")
rep, new = rw.build_report(st, end + 8 * 86400, c)
ok(any(f["kind"] == "unscored" for f in new), "a missing score is a flag")
for why, kw in (("no world folder", {"worlds": ("Zenith",)}), ("days indexed with no sold sightings", {"sold": 0}),
                ("day files missing", {"files": False})):
    d, st = fresh()
    rw.seal(st, "Windia", summary(), T0, {"file": "x"}, c)
    lb = tempfile.mkdtemp()
    a = rw.score(st, ledger_dir(lb, end + 3 * H, **kw), end + 4 * H, reader)
    b = rw.score(st, ledger_dir(lb, end + 3 * H, **kw), end + 8 * 86400, reader)
    s0 = st.read(list(st.ls("score/Windia/"))[0]) if st.ls("score/Windia/") else {}
    ok(a["pending"] == 1 and a["scored"] == 0 and b["missing"] == 1 and s0.get("status") == "missing",
       "checkpoint past the window but %s: pending, then missing, never scored as unsold" % why)
open(os.path.join(base, "ledger", "OFF"), "w").close()
ok(rw.ledger_through(os.path.join(base, "ledger"), "Windia") is None, "the ledger's off switch means no outcomes, so nothing is scored")

print("sealed predictions are what is scored")
d, st = fresh()
c = cfg()
k = rw.seal(st, "Windia", summary(), T0, {"file": "x"}, c)
c2 = copy.deepcopy(c); c2["methods"][0]["keep"] = 0.5; c2["version"] = "changed"
rw.score(st, ledger_dir(base := tempfile.mkdtemp(), end + 3 * H), end + 4 * H, lambda w, lo, hi: events)
s = st.read(list(st.ls("score/Windia/"))[0])
ok({r["i"]: r for r in s["rows"]}["Synth Potion"]["m"]["prod-fast-5"]["ratio24"] == 1.0, "a later config change never rescores sealed predictions")

print("tampering")
d, st = fresh()
ks = [rw.seal(st, "Windia", summary(at=T0 + j * 86400), T0 + j * 86400, {"file": "x"}, c) for j in range(3)]
n, probs = rw.check(st)
ok(n == 3 and probs == [], "an untouched store reads back clean")
dd = st.read(ks[1]); dd["rows"][0]["p"]["prod-fast-5"] = 1.0
st._put(ks[1], st.v.seal(ks[1], gzip.compress(rw._canon(dd))))
n, probs = rw.check(st)
ok(any(p.startswith("name") for p in probs) and any(p.startswith("chain") for p in probs), "a rewritten prediction breaks its name and the next link")
d, st = fresh()
ks = [rw.seal(st, "Windia", summary(at=T0 + j * 86400), T0 + j * 86400, {"file": "x"}, c) for j in range(3)]
os.remove(os.path.join(d, ks[1]))
n, probs = rw.check(st)
ok(any(p.startswith("chain") for p in probs), "a removed prediction file breaks the chain")
d, st = fresh()
k = rw.seal(st, "Windia", summary(), T0, {"file": "x"}, c)
blob = open(os.path.join(d, k), "rb").read()
newk = k.replace("2026", "2025") if "2026" in k else k[:-20] + "0000000000.json.gz.enc"
os.makedirs(os.path.dirname(os.path.join(d, newk)), exist_ok=True)
open(os.path.join(d, newk), "wb").write(blob)
try: st.read(newk); ok(False, "a file copied to another name does not open")
except Exception: ok(True, "a file copied to another name does not open")

print("flags")
def days_of(st, cfgx, n, potion_price, world="Windia", start=0):
    """n sealed and scored days; every item sells once at potion_price x typical within 24 hours"""
    for j in range(start, start + n):
        t = T0 + j * 86400
        rows = [{"item": "Synth %d" % i, "cat": "Use", "kind": "sale", "basis": "24h", "typ": 1000, "salesN": 50} for i in range(12)]
        rw.seal(st, world, summary(world, rows, t), t, {"file": "x"}, cfgx)
    evs = []
    for j in range(start, start + n):
        t = T0 + j * 86400
        for i in range(12): evs.append(ev("Synth %d" % i, int(1000 * potion_price(j)), t + H))
    return evs
d, st = fresh()
c = cfg(min_n=10, min_o=10)
evs = days_of(st, c, 30, lambda j: 1.0) + days_of(st, c, 7, lambda j: 0.5, start=30)
now = T0 + 37 * 86400 + 80 * H
rw.score(st, ledger_dir(tempfile.mkdtemp(), now), now, lambda w, lo, hi: evs)
rep, new = rw.build_report(st, now, c)
kinds = {(f["kind"], f["what"].split(" ")[0]) for f in new}
ok(("drift", "prod-fast-5") in kinds, "72h hit rate far under its baseline: drift flag")
ok(("decline", "prod-fast-5") in kinds, "72h hit rate far under its own 28 days before: decline flag")
ok(any(f["kind"] == "overestimate" for f in new), "median sale under 0.95 x resale price on 3+ of 7 days: overestimate flag")
ok(rep["worlds"]["Zenith"]["sealed_files"] == 0 and not any(f["world"] == "Zenith" for f in rep["flags"]), "Windia results never appear under Zenith")
rep2, new2 = rw.build_report(st, now + 86400, c, rep)
ok(not [f for f in new2 if f["kind"] != "not-sealed"] and all(f["first_seen"] == rep["day"] for f in rep2["flags"] if f["kind"] != "not-sealed"),
   "the next night: the same incidents stay listed with their first-seen date, no new alert")
d, st = fresh()
evs = days_of(st, c, 37, lambda j: 1.0)
rw.score(st, ledger_dir(tempfile.mkdtemp(), now), now, lambda w, lo, hi: evs)
rep, new = rw.build_report(st, now, c)
ok(not any(f["kind"] in ("drift", "decline", "overestimate") for f in new), "steady results: no drift, decline or overestimate flag")
def pop_case(basis, sells):
    """37 days of 12 items with the given published basis; they sell at typical for 30 days, then as `sells` says"""
    d, st = fresh()
    for j in range(37):
        t = T0 + j * 86400
        rows = [{"item": "Synth %d" % i, "cat": "Use", "kind": "sale", "basis": basis, "typ": 1000, "salesN": 50} for i in range(12)]
        rw.seal(st, "Windia", summary("Windia", rows, t), t, {"file": "x"}, c)
    evs = [ev("Synth %d" % i, 1000, T0 + j * 86400 + H) for j in range(37) for i in range(12) if j < 30 or sells]
    rw.score(st, ledger_dir(tempfile.mkdtemp(), now), now, lambda w, lo, hi: evs)
    return {f["kind"] for f in rw.build_report(st, now, c)[1]}
ok("drift" in pop_case("24h", False), "deal-eligible items that stop selling: drift (an item-day with no later sale is a miss)")
ok("drift" not in pop_case("old", False), "items outside the deal-eligible population never move the drift rate")
d2 = tempfile.mkdtemp(); a2 = os.path.join(d2, "arch"); os.makedirs(os.path.join(a2, "data"))
for w, rel in rw.WORLDS: json.dump(summary(w, at=T0 + 4 * 86400), open(os.path.join(a2, rel), "w"))
ledger_dir(os.path.join(a2, "data"), T0)
for j in (0, 1):
    for w, _ in rw.WORLDS: rw.seal(rw.Store(os.path.join(d2, "store")), w, summary(w, at=T0 + j * 86400), T0 + j * 86400, {"file": "x"}, c)
with contextlib.redirect_stdout(io.StringIO()):
    code = rw.main(["run", a2, "--local", os.path.join(d2, "store"), "--now", str(T0 + 4 * 86400)])
ok(code == 1, "a night with a new flag exits 1 (the existing QA outcome watch lists it)")
for bad, want in (({32, 34, 36}, True), ({32, 36}, False)):
    d, st = fresh()
    evs = days_of(st, c, 37, lambda j: 0.5 if j in bad else 1.0)
    rw.score(st, ledger_dir(tempfile.mkdtemp(), now), now, lambda w, lo, hi: evs)
    rep, new = rw.build_report(st, now, c)
    got = any(f["kind"] == "overestimate" for f in new)
    ok(got == want, "overestimate on %d of the last 7 days: %s" % (len(bad), "flagged" if want else "not flagged"))
d, st = fresh()
for j in (0, 1, 3):
    rw.seal(st, "Windia", summary(at=T0 + j * 86400), T0 + j * 86400, {"file": "x"}, c)
rep, new = rw.build_report(st, T0 + 4 * 86400 + H, c)
ok([f["what"] for f in new if f["kind"] == "not-sealed"] == [rw._day(T0 + 2 * 86400)], "a day with no sealed file is flagged (only that day)")

print("command line")
d = tempfile.mkdtemp()
arch = os.path.join(d, "arch"); os.makedirs(os.path.join(arch, "data"))
for w, rel in rw.WORLDS:
    json.dump(summary(w, at=T0), open(os.path.join(arch, rel), "w"))
ledger_dir(os.path.join(arch, "data"), T0)
before = {f: hashlib.sha256(open(os.path.join(dp, f), "rb").read()).hexdigest() for dp, _, fs in os.walk(arch) for f in fs}
out = io.StringIO()
with contextlib.redirect_stdout(out):
    code = rw.main(["run", arch, "--local", os.path.join(d, "store"), "--now", str(T0)])
after = {f: hashlib.sha256(open(os.path.join(dp, f), "rb").read()).hexdigest() for dp, _, fs in os.walk(arch) for f in fs}
ok(code == 0, "a normal first night exits 0")
ok(before == after, "the archive (summaries, ledger) is read, never written")
ok("Synth" not in out.getvalue(), "the log carries counts only, no item names")
with contextlib.redirect_stdout(io.StringIO()):
    code = rw.main(["run", arch, "--local", os.path.join(d, "store"), "--now", str(T0)])
ok(code == 0 and len(os.listdir(os.path.join(d, "store", "archive", "resale", "pred", "Windia"))) == 1
   and len(os.listdir(os.path.join(d, "store", "archive", "resale", "report"))) == 2,
   "a second run the same UTC day seals nothing (no item-day counted twice), and scoring and the report still run")
with contextlib.redirect_stdout(io.StringIO()):
    code = rw.main(["seal", arch, "--local", os.path.join(d, "store"), "--now", str(T0 + 86400)])
ok(code == 0 and len(os.listdir(os.path.join(d, "store", "archive", "resale", "pred", "Windia"))) == 2, "the next UTC day seals again")
os.remove(os.path.join(arch, "data", "summary-zenith-public.json"))
with contextlib.redirect_stdout(io.StringIO()):
    code = rw.main(["seal", arch, "--local", os.path.join(d, "store2"), "--now", str(T0)])
ok(code == 2, "a missing summary: exit 2, never a clean run")
with contextlib.redirect_stdout(io.StringIO()):
    code = rw.main(["check", "--local", os.path.join(d, "store")])
ok(code == 0, "check on the untouched store: 0")
try:
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        rw.main(["report", "--now", str(T0)])
    ok(False, "--now is refused without --local (no pretend time against the real store)")
except SystemExit: ok(True, "--now is refused without --local (no pretend time against the real store)")

print("%d failures" % len(FAILS))
sys.exit(1 if FAILS else 0)
