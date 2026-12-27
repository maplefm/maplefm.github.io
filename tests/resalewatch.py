"""Resale prediction accuracy monitor (tools/resalewatch.py, Development Cycle 8 owner section 7). Synthetic data only.

  python3 tests/resalewatch.py          every case; exit 1 on any failure

Covers: sealing before outcomes (encrypted, content-named, chained, write-once, config copied), the methods' rules,
outcome windows and units, late and missing ledger data, sealed predictions never recomputed, tampering, drift /
decline / overestimate / not-sealed flags with one alert per incident, world separation, read-only inputs, exit codes
and a log with no item names."""
import copy, gzip, hashlib, importlib.util, io, json, os, shutil, sys, tempfile, contextlib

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


print("the settings describe the site as it is")
site = lambda f: open(os.path.join(ROOT, f), encoding="utf-8").read()
os.environ.pop("DISCORD_HOOKS", None)
sp = importlib.util.spec_from_file_location("site_deals", os.path.join(ROOT, "tools", "discord.py"))
SD = importlib.util.module_from_spec(sp); sys.path.insert(0, os.path.join(ROOT, "tools")); sp.loader.exec_module(SD); sys.path.pop(0)
now5, keep = next((m["about"], m["keep"]) for m in rw.load_config()["methods"] if m.get("production"))
ok('FASTPCT = loadLS("fm-fast-pct", %g)' % round(100 * (1 - keep), 6) in site("assets/board.js"), "the board's own sell-fast figure is the one the settings name")
rule = lambda *o: SD.resale(1000, 500, "me", {(s, p, so): T0 - 60 for s, p, so in o}, T0)
want = {"only their upper limit": rule(("a", 1000, False)) == 1000 * keep and rule(("a", 5000, False)) == 1000 * keep,
        "just under the cheapest other shop": abs(rule(("a", 800, False), ("b", 900, False)) - 792) < 1e-6,
        "a quarter of the other sellers took or less": rule(("a", 700, True), ("b", 700, True), ("c", 900, True), ("d", 900, True)) == 700,
        "without either there is no estimate": rule() is None}
ok(all(w in now5 and t for w, t in want.items()), "what the settings say about Mega Deals is what tools/discord.py does")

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
try: r_ = rw.seal(st, "Windia", summary(), T0 + 3600, {"file": "x"}, c)
except ValueError: r_ = "refused"
ok(r_ is None, "a later run the same UTC day as a sealed day writes nothing")
try: rw.seal(st, "Windia", summary(at=T0 - 86400), T0 - 86400, {"file": "x"}, c); ok(False, "a back-dated seal (a day before the latest sealed) is refused")
except ValueError: ok(True, "a back-dated seal (a day before the latest sealed) is refused")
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
ok(any(p.startswith("invalid pred") and "does not match the name" in p for p in probs) and any(p.startswith("chain") for p in probs), "a rewritten prediction breaks its name and the next link")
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
ok(("drift", "prod-fast-5") in kinds, "24h sold-at rate under thread 07's alert line: drift flag")
ok(("decline", "prod-fast-5") in kinds, "24h sold-at rate far under its own 28 days before: decline flag")
ok(any(f["kind"] == "overestimate" for f in new), "median sale under 0.95 x resale price on 3+ of 7 days: overestimate flag")
ok(rep["worlds"]["Zenith"]["sealed_days"] == 0 and not any(f["world"] == "Zenith" for f in rep["flags"]), "Windia results never appear under Zenith")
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


print("drift line, patch and outage days, liquidity")
def drift_case(sold_of_12, world="Windia", equip=False, ledger=None, start=0, n=7, bad_day=()):
    d, st = fresh()
    for j in range(start, start + n):
        t = T0 + j * 86400
        rows = [{"item": "Synth %d" % i, "cat": "Equips" if equip else "Use", "kind": "sale", "basis": "24h", "typ": 1000,
                 "salesN": 50, "equip": equip} for i in range(12)]
        rw.seal(st, world, summary(world, rows, t), t, {"file": "x"}, c)
    evs = [ev("Synth %d" % i, 1000, T0 + j * 86400 + H) for j in range(start, start + n) for i in range(12)
           if i < (sold_of_12 if not bad_day or j in bad_day else 12)]
    nw = T0 + (start + n) * 86400 + 80 * H
    lr = ledger or ledger_dir(tempfile.mkdtemp(), nw)
    rw.score(st, lr, nw, lambda w, lo, hi: evs)
    return rw.build_report(st, nw, c, None, lr)
ok(not any(f["kind"] == "drift" for f in drift_case(10)[1]), "Windia 10 of 12 sold within 24 h (83%): above the 82% line, no flag")
ok(any(f["kind"] == "drift" for f in drift_case(9)[1]), "Windia 9 of 12 (75%): under the 82% line, drift flag")
ok(not any(f["kind"] == "drift" for f in drift_case(8, "Zenith")[1]), "Zenith 8 of 12 (67%): above its own 65% line, no flag")
ok(any(f["kind"] == "drift" for f in drift_case(7, "Zenith")[1]), "Zenith 7 of 12 (58%): under 65%, drift flag")
ok(not any(f["kind"] == "drift" for f in drift_case(0, equip=True)[1]), "equipment never moves the item-day drift rate (07: non-equipment population)")
def ledger_with(sold_by_day):
    base = tempfile.mkdtemp(); lr = ledger_dir(base, T0 + 40 * 86400)
    for w in ("Windia", "Zenith"):
        ix = json.load(open(os.path.join(lr, w, "index.json")))
        for day, n in sold_by_day.items(): ix["days"][day]["sold"] = n
        json.dump(ix, open(os.path.join(lr, w, "index.json"), "w"))
    return lr
out_day = rw._day(T0 + 6 * 86400)
lr = ledger_with({rw._day(T0 + j * 86400): (20 if j in (5, 6) else 1000) for j in range(-1, 8)})
ok(rw.excluded_days(lr, "Windia", c).get(out_day) == "outage", "a day with sold sightings under half the week's median is an outage day")
rep, new = drift_case(0, ledger=lr, n=9, bad_day=(5, 6))
W = rep["worlds"]["Windia"]
ok(W["excluded_days"].get(out_day) == "outage" and out_day not in W["last_days"] and not any(f["kind"] == "drift" for f in new),
   "outage days are listed apart and left out of the rolling rate: no drift from them")
rep, new = drift_case(0, n=9, bad_day=(5, 6))
ok(any(f["kind"] == "drift" for f in new), "the same collapse on ordinary days (ledger normal): drift flag (control)")
gp = json.load(open(os.path.join(os.path.dirname(rw.__file__), "gamepatch.json")))
pdays = [p_["date"] for p_ in gp["patches"] if p_.get("date")]
ok(pdays and all(rw.excluded_days("", "Windia", c).get(x) == "patch" for x in pdays), "game patch dates from gamepatch.json are patch days")
d, st = fresh()
k = rw.seal(st, "Windia", summary(), T0, {"file": "x"}, c, liq={"Synth Potion": 7})
P = {r["i"]: r for r in st.read(k)["rows"]}
ok(P["Synth Potion"]["lq"] == 7 and P["Synth Scroll"]["lq"] == 0, "liquidity (true sales in the 24 h before) is sealed per item")
evl = [ev("Synth Potion", 1000, T0 - 3 * H, e="a"), ev("Synth Potion", 1000, T0 - 2 * H, e="b"), ev("Synth Scroll", 9, T0 - 30 * H, e="c")]
ok(rw.liquidity(None, "Windia", T0, lambda w, a_, b_: [e_ for e_ in evl if a_ <= e_["t"] <= b_]) == {"Synth Potion": 2},
   "liquidity counts ledger sales in the 24 h before the seal only")
ok(rw._liq(0, c["bands"]["liquidity"]) == "0" and rw._liq(3, c["bands"]["liquidity"]) == "1-4" and rw._liq(150, c["bands"]["liquidity"]) == "100+"
   and rw._liq(None, c["bands"]["liquidity"]) == "not recorded", "liquidity bands 0 / 1-4 / ... / 100+ (07)")

print("deals")
import resaledeals as RD
DC = c["deals"]
KEY = RD.seller_key()
CATS = {"synth potion": "Use", "synth stars": "Stars", "synth gloves": "Equips"}
DAY0 = rw._day(T0); DAY1 = RD._nx(DAY0, 1); t1 = RD._t(DAY1)
SROWS = [{"item": "Synth Potion", "cat": "Use", "kind": "sale", "basis": "24h", "typ": 1000, "salesN": 50},
         {"item": "Synth Stars", "cat": "Stars", "kind": "sale", "basis": "3d", "typ": 300000, "salesN": 30},
         {"item": "Synth Old", "cat": "Etc", "kind": "sale", "basis": "old", "typ": 1000, "salesN": 3},
         {"item": "Synth Gloves", "cat": "Equips", "kind": "sale", "basis": "24h", "typ": 1000, "salesN": 60, "equip": True}]
def row(s, i, p, t, so=0, q=1, w=None, k=None):
    r = {"s": s, "i": i, "p": p, "t": t, "q": q}
    if so: r["so"] = 1
    if w: r["w"] = w
    if k: r["k"] = k
    return {"h": "x", "src": "p", "arr": t, "r": r}
V = {DAY0: [row("seller%d" % n, "Synth Potion", 1000 + 10 * n, t1 - 5 * H, so=1) for n in range(4)]
           + [row("carry", "Synth Potion", 300, t1 - 2 * H)],
     DAY1: [row("carry", "Synth Potion", 300, t1 + H),                       # carried over from the day before: not new
            row("dealer", "Synth Potion", 600, t1 + 2 * H),                  # 40% under: the day's first new deal
            row("dealer2", "Synth Potion", 500, t1 + 3 * H),                 # a later deal of the same item: not counted
            row("rival", "Synth Potion", 800, t1 + 2 * H + 60),              # competing ask open at the deal's first sighting
            row("cheap", "Synth Potion", 550, t1 + 2 * H + 60),              # under the buy price: not a competing ask
            row("dealer", "Synth Old", 100, t1 + 2 * H),                     # basis old: not deal-eligible
            row("dealer", "Synth Gloves", 100, t1 + 2 * H),                  # equipment: not deal-eligible
            row("buyer", "Synth Potion", 400, t1 + H, k="b"),                # a buy post (earlier and 60% under): never a deal
            row("zdealer", "Synth Potion", 200, t1 + H + 30, w="Zenith"),     # Zenith (earlier and cheaper): never in Windia's deals
            row("dealer", "Synth Stars", 150000, t1 + 5 * H, q=500)]}        # Stars priced per stack: 50% under
vault = rw.Vault(CATS, V)
L = vault.world("Windia", [DAY0, DAY1])
deals = RD.find_deals("Windia", DAY1, SROWS, L, DC)
by = {x["i"]: x for x in deals}
ok(set(by) == {"Synth Potion", "Synth Stars"}, "one deal per item a day, eligible rows only (no ask, old, equipment, buy post, other world)")
dp = by["Synth Potion"]
ok(dp["a"] == 600 and dp["t0"] == t1 + 2 * H, "the item's first NEW listing of the day (a listing carried over from the day before is not new)")
ok(dp["comp_min"] == 800 and dp["ncomp"] == 1, "competing ask = other sellers open at the first sighting, at or above the buy price")
ok(dp["recent_n"] == 4 and dp["recent_q25"] == 1010, "recent 25th percentile: other sellers' sales in the 24 h before, one vote each")
ok(dp["R"] == {"prod-fast-5": 950.0, "flat-10": 900.0, "var-5-15-true": None, "safe": 792.0, "safe-withhold": 792.0},
   "R: 5% / 10% under typical; safe = min(950, 0.99 x 800, 1010); 5/15 withheld when true sales are unknown")
for n_, want in ((25, 950.0), (19, 850.0)):
    xx = {x["i"]: x for x in RD.find_deals("Windia", DAY1, SROWS, L, DC, lambda i, t0: n_)}["Synth Potion"]
    ok(xx["true24"] == n_ and xx["R"]["var-5-15-true"] == want, "var-5-15-true with %d true sales in the 24 h before: %s" % (n_, want))
ok(RD.resale("var-5-15-true", dict(dp, typ=200000, true24=50)) == 170000.0, "var-5-15-true at 100K+ typical: 15% under")
stars = by.get("Synth Stars") or dict(dp, i="Synth Stars", a=0, off=0, R={k_: None for k_ in dp["R"]})
ok(stars["a"] == 150000.0 and abs(stars["off"] - 0.5) < 1e-9, "Stars are priced per stack")
ok(stars["R"]["safe-withhold"] is None and stars["R"]["safe"] == 285000.0,
   "no competing ask and under 3 recent sellers: safe-withhold withholds (no number); safe skips the missing terms")
zd = RD.find_deals("Zenith", DAY1, SROWS, vault.world("Zenith", [DAY0, DAY1]), DC)
ok([x["a"] for x in zd] == [200] and dp["a"] == 600, "each world's deals come from its own listings only")
# duplicate observations (thread 02, Dec 22): one sold copy seen by two scanners, re-read, flagged "_ok" on one pass only
def xrow(src, t, x, so=1):
    return {"h": "x", "src": src, "arr": t, "r": {"s": "dupseller", "i": "Synth Gloves", "p": 9000, "t": t, "q": 1, "so": so, "x": x}}
DUPS = [xrow("p", t1 + H, {"att": 5}, so=0), xrow("p", t1 + 2 * H, {"att": 5, "_ok": 1}), xrow("q", t1 + 2 * H + 60, {"att": 5}),
        xrow("p", t1 + 2 * H + 300, {"att": 5, "_ok": 1})]
DL1 = RD.day_listings(DAY1, DUPS, CATS, KEY)["Windia"]
DS = RD.sales_of(RD.merge([(DAY1, DL1), (RD._nx(DAY1, 1), RD.day_listings(RD._nx(DAY1, 1), [xrow("q", t1 + 30 * H, {"att": 5})], CATS, KEY)["Windia"])]))
ok(len(DL1) == 1 and [x_["t"] for x_ in DS.get("synth gloves", [])] == [t1 + 2 * H],
   "one sold copy seen by two scanners, re-read, the next day and with or without a reading flag: one listing, one sale, at its first sold sighting")
DL2 = RD.day_listings(DAY1, [xrow("p", t1 + 2 * H, {"att": 5}), xrow("p", t1 + 2 * H, {"att": 6})], CATS, KEY)["Windia"]
ok(len(DL2) == 2, "copies with different stats stay separate listings")
sales = [{"t": t1 + 10 * H, "u": 900, "s": "o1"}, {"t": t1 + 20 * H, "u": 700, "s": "o2"}, {"t": t1 + 30 * H, "u": 1000, "s": "o3"},
         {"t": t1 + 99 * H, "u": 5, "s": "o4"}, {"t": t1 + 11 * H, "u": 1, "s": dp["s"]}]
o = RD.score_deal(dp, sales, DC)
ok(o["n_after"] == 3 and o["mid"] == 900, "outcomes: other sellers' sales within 72 h of the first sighting only")
ok(o["m"]["prod-fast-5"] == {"shown": 1, "resold": 1, "over_high": 0, "within25": 1, "mid_le_buy": 0}, "5%: shown, resold at 950 (a 1,000 sale), not over-high (950 < 990), within 25%")
ov = RD.score_deal(dp, [{"t": t1 + 9 * H + j, "u": 100, "s": "o1"} for j in range(5)] + [{"t": t1 + 9 * H, "u": 900, "s": "o2"}, {"t": t1 + 9 * H, "u": 1000, "s": "o3"}], DC)
ok(ov["mid"] == 900 and ov["sellers_after"] == 3, "the middle is one vote per seller: five cheap sales by one seller count once")
o2 = RD.score_deal(dict(dp, R={"prod-fast-5": 1000.0}), [{"t": t1 + 9 * H, "u": 600, "s": "o1"}], DC)
ok(o2["m"]["prod-fast-5"] == {"shown": 1, "resold": 0, "over_high": 1, "within25": 0, "mid_le_buy": 1}, "a later middle at the buy price: over-high and profit-at-or-below-buy")
o4 = RD.score_deal(dict(dp, R={"prod-fast-5": 990.0}), [{"t": t1 + 9 * H, "u": 900, "s": "o1"}], DC)
ok(o4["m"]["prod-fast-5"]["over_high"] == 1, "over-high is R at or above 1.10 x the middle (07's spec: >=)")
o3 = RD.score_deal(stars, [], DC)
ok(o3["m"]["safe-withhold"]["shown"] == 0 and o3["m"]["prod-fast-5"]["over_high"] is None, "withheld = not shown; no later sales = over-high unknown, never counted as fine")
sm = RD.summarize([o["m"]["prod-fast-5"], o2["m"]["prod-fast-5"], o3["m"]["safe-withhold"]])
ok(sm == {"deals": 3, "shown": 2, "coverage": 0.6667, "resold": 0.5, "over_high": 0.5, "within25": 0.5, "mid_le_buy": 0.5, "with_later_sales": 2, "no_later_sale": 0},
   "rates: coverage over all deals, the rest over shown deals with later sales")

d, st = fresh()
k1 = rw.seal_deals(st, "Windia", DAY1, deals, {"vault_days": [DAY0, DAY1]}, c, t1 + 30 * H)
raw = open(os.path.join(d, k1), "rb").read()
ok(raw[:5] == b"CFMR1" and b"Synth" not in raw and "/deals/Windia/" in k1 and DAY1 in k1, "deals sealed encrypted, by world and day")
ok(rw.seal_deals(st, "Windia", DAY1, [], {}, c, t1 + 31 * H) is None, "a day is sealed once (a rerun writes nothing)")
try: rw.seal_deals(st, "Windia", DAY0, [], {}, c, t1 + 31 * H); ok(False, "an earlier day after a later one is refused")
except ValueError: ok(True, "an earlier day after a later one is refused")
k2 = rw.seal_deals(st, "Windia", RD._nx(DAY1, 1), [], {}, c, t1 + 50 * H)
ok(st.read(k2)["prev"] == {"key": k1, "sha256": rw._sha(st.read(k1))}, "deal files are hash-chained")
ok(rw.deals_to_seal(st, "Windia", RD._nx(DAY1, 5), c) == [RD._nx(DAY1, 2), RD._nx(DAY1, 3), RD._nx(DAY1, 4)], "catch-up: the last 3 finished days after the latest sealed")
d, st = fresh()
vg = rw.Vault(CATS, dict(V))
r_ = rw.seal_deal_days(st, vg, t1 + 2 * 86400 + 16 * H, c, lambda w, t: ("c0ffee", SROWS))
ok(("Windia", DAY1, "2 deals sealed") in r_, "nightly: finished deal days are sealed from the vault")
ok(("Windia", RD._nx(DAY1, 1), "waiting for the scan vault") in r_, "a day the vault does not hold yet waits (the next night seals it)")
ok(r_[0][1] == DAY0 and "left unsealed" in r_[0][2], "only a day about to leave the 3-day catch-up window is passed over (and flagged)")
kd = sorted(st.ls("deals/Windia/"))[0]
st_ = rw.score_deals(st, vg, t1 + 86400 + 72 * H + 3 * H)
ok(st_["pending"] >= 1 and st_["scored"] == 0, "scoring waits for every vault day of the 72 hours")
st_ = rw.score_deals(st, vg, t1 + 86400 + 6 * 86400)
ok(st_["pending"] >= 1 and st_["missing"] == 0, "vault days still missing inside the wait: pending")
st_ = rw.score_deals(st, vg, t1 + 12 * 86400)
sc = [st.read(x) for x in sorted(st.ls("deal-score/Windia/"))]
ok(st_["missing"] >= 1 and sc and sc[0]["status"] == "missing", "after 7 days a deal file whose vault days never came is recorded missing")
for j in range(1, 5): vg.days[RD._nx(DAY1, j)] = []
d, st = fresh()
rw.seal_deal_days(st, vg, t1 + 2 * 86400 + 16 * H, c, lambda w, t: ("c0ffee", SROWS))
vg.days[DAY1] = V[DAY1] + [row("o1", "Synth Potion", 900, t1 + 10 * H, so=1), row("o2", "Synth Potion", 1000, t1 + 12 * H, so=1)]
vg.cache.clear()
st_ = rw.score_deals(st, vg, t1 + 86400 + 72 * H + 3 * H)
sc = st.read(sorted(st.ls("deal-score/Windia/"))[0])
r0 = {x["i"]: x for x in sc["rows"]}["Synth Potion"]
ok(st_["scored"] >= 1 and sc["status"] == "scored" and r0["n_after"] == 2 and r0["m"]["prod-fast-5"]["resold"] == 1, "scored from the vault's sold sightings after the deal")
d, st = fresh()
k = rw.seal_deals(st, "Windia", DAY1, [dict(dp, R=dict(dp["R"], **{"prod-fast-5": 999.0}))], {}, c, t1 + 30 * H)
try: rw.score_deals(st, vg, t1 + 86400 + 72 * H + 3 * H); ok(False, "a sealed R that does not follow from its sealed inputs is refused")
except ValueError: ok(True, "a sealed R that does not follow from its sealed inputs is refused")

def deal_report(world, n_per_day, over_high_every, days=7, mid_le_buy_every=0):
    """synthetic scored deal days: n deals a day; every k-th deal's later middle is far below R"""
    d, st = fresh()
    for j in range(days):
        day = RD._nx(DAY1, j)
        dl = [dict(dp, i="Synth %d" % i) for i in range(n_per_day)]
        k = rw.seal_deals(st, world, day, dl, {}, c, RD._t(day) + 30 * H)
        rows = []
        for i, x in enumerate(dl):
            bad = over_high_every and i % over_high_every == 0
            mlb = mid_le_buy_every and i % mid_le_buy_every == 0
            u = 550 if mlb else 700 if bad else 1000
            rows.append(dict(RD.score_deal(x, [{"t": x["t0"] + H, "u": u, "s": "o"}], DC), i=x["i"]))
        m = rw.NAME.match(k)
        sd = {"schema": rw.SCHEMA_DEAL_SCORE, "deals": k, "deals_sha256": rw._sha(st.read(k)), "world": world, "status": "scored", "at": 0, "rows": rows}
        rw.claim_and_write(st, rw.cname("deal-score", world, day), "%sdeal-score/%s/%s-%s.%s.json.gz.enc" % (rw.PRE, world, m.group(1), m.group(2), rw._sha(sd)[:10]), sd)
    nw = RD._t(RD._nx(DAY1, days)) + 20 * H
    return rw.build_report(st, nw, c, None, ledger_dir(tempfile.mkdtemp(), nw))
rep, new = deal_report("Windia", 50, 0)
ok(rep["worlds"]["Windia"]["deals"]["status"]["safe-withhold"] == "checked" and not [f for f in new if f["kind"] == "deals"],
   "Windia 350 deals in 7 days, all fine: checked, no deal flag")
rep, new = deal_report("Windia", 40, 5)
ok(rep["worlds"]["Windia"]["deals"]["status"]["safe-withhold"].startswith("not enough data") and not [f for f in new if f["kind"] == "deals"],
   "Windia 280 deals (under 300): reported as not enough data, never as fine and never flagged")
ok(True, "(the 280 deals above run 20% over-high: too few to judge, so still no flag)")
rep, new = deal_report("Windia", 50, 5)
fl = [f for f in new if f["kind"] == "deals"]
ok(any("over_high" in f["what"] and f["what"].startswith("safe-withhold") for f in fl), "safe-withhold over-high 20% (alert over 12%): flagged")
ok(not any(f["what"].startswith("prod-fast-5") for f in fl), "today's 5% is reported side by side, not alerted on (07: alerts on safe-withhold)")
ok(rep["worlds"]["Windia"]["deals"]["methods"]["prod-fast-5"]["deals"] == 350, "today's 5% numbers are in the report")
rep, new = deal_report("Zenith", 25, 0)
ok(rep["worlds"]["Zenith"]["deals"]["status"]["safe-withhold"] == "checked" and rep["worlds"]["Windia"]["deals"]["methods"] == {},
   "Zenith checked on its own minimum (150) and never mixed into Windia")
rep, new = deal_report("Windia", 50, 0, mid_le_buy_every=10)
ok(any("mid_le_buy" in f["what"] for f in new if f["kind"] == "deals"), "profit shown but later middle at or below buy on 10% (alert over 5%): flagged")


print("overlapping runs and one authoritative record (owner's Dec 21 directive, sections 8 and 9)")
import threading
rows12 = [{"item": "Synth %d" % i, "cat": "Use", "kind": "sale", "basis": "24h", "typ": 1000, "salesN": 50} for i in range(12)]
ev12 = [ev("Synth %d" % i, 1000, T0 + H) for i in range(12)]
NOW4 = T0 + 4 * 86400
def night(st, cfgx=None):
    """score and report 4 days later, as the nightly job would"""
    rw.score(st, ledger_dir(tempfile.mkdtemp(), NOW4), NOW4, lambda w, lo, hi: ev12)
    return rw.build_report(st, NOW4, cfgx or c)
def items(rep, w="Windia"): return (rep["worlds"][w]["methods"].get("prod-fast-5") or {"last_7d": {"item_days": 0}})["last_7d"]["item_days"]
def kinds(rep): return sorted({f["kind"] for f in rep["flags"]})
# the reviewer's case
d, st = fresh(); empty = st.ls("pred/Windia/")
ka = rw.seal(st, "Windia", summary(rows=rows12), T0, {"file": "x"}, c, listing=dict(empty))
real_get = st.claims.get; st.claims.get = lambda n: None        # the second run checked before the first had claimed
kb = rw.seal(st, "Windia", summary(rows=rows12), T0 + 1, {"file": "x"}, c, listing=dict(empty))
st.claims.get = real_get
a = rw.authority(st, "pred", "Windia", rw._day(T0), rw.by_day(st.ls("pred/Windia/"), "pred")[rw._day(T0)])
ok(ka and kb is None and a["key"] == ka and a["claimed"] and len(st.ls("pred/Windia/")) == 1,
   "two runs that listed before either wrote: the claim refuses the second, ONE file, ONE authoritative record")
ok(rw.seal(st, "Windia", summary(rows=rows12), T0 + 2, {"file": "x"}, c) is None, "a third run that night writes nothing")
rep, new = night(st)
ok(items(rep) == 12 and len(st.ls("score/Windia/")) == 1 and not set(kinds(rep)) & {"duplicate-run", "unclaimed-file", "invalid-file"},
   "the one record is scored once: 12 item-days, not 24, and nothing to flag")
# a file written around the claim (not by this code): never counted, always flagged
xd = dict(st.read(ka), at=T0 + 3, config=dict(c, version="other"))
xk = "%spred/Windia/%s-%s.json.gz.enc" % (rw.PRE, rw._stamp(T0 + 3), rw._sha(xd)[:10]); st.write_once(xk, xd)
rep, new = rw.build_report(st, NOW4 + 1, c)
ok(items(rep) == 12 and any(f["kind"] == "duplicate-run" for f in new), "a file written around the claim never counts and is flagged (a new flag: the QA watch lists it)")
ok(any(f["kind"] == "duplicate-run" and "settings or code differ" in f["detail"] for f in rep["flags"]), "its different settings are named in the flag")
n_, probs = rw.check(st)
ok(any(p_.startswith("duplicate pred") for p_ in probs), "check lists it as a problem")
s2 = rw.seal(st, "Windia", summary(rows=rows12, at=T0 + 86400), T0 + 86400, {"file": "x"}, c)
ok((st.read(s2)["prev"] or {}).get("key") == ka, "the next day chains to the authoritative file, never to the extra one")
d, st = fresh(); xd["config"] = c; xd["at"] = T0
xk = "%spred/Windia/%s-%s.json.gz.enc" % (rw.PRE, rw._stamp(T0), rw._sha(xd)[:10]); st.write_once(xk, xd)
rep, new = night(st)
ok(items(rep) == 0 and "unclaimed-file" in kinds(rep), "a day with only a file no claim names: never scored, flagged unclaimed")
# a run that claims a day and dies before writing its file (killed, timed out)
d, st = fresh(); real_put3 = st._put
def die(k, b): raise SystemExit("killed")
st._put = die
try: rw.seal(st, "Windia", summary(rows=rows12), T0, {"file": "x"}, c)
except SystemExit: pass
st._put = real_put3
ok(st.claims.get(rw.cname("pred", "Windia", rw._day(T0))) is not None and len(st.ls("pred/Windia/")) == 0, "(setup) the day is claimed and no file was written")
ok(rw.seal(st, "Windia", summary(rows=rows12), T0 + 60, {"file": "x"}, c) is None, "a later run that night writes nothing (the day stays claimed)")
rep, new = night(st)
fl = {(f["kind"], f["what"]) for f in new}
ok(items(rep) == 0 and ("invalid-file", "predictions " + rw._day(T0)) in fl,
   "claimed, then died before writing: the day shows as missing (a NEW flag, so the step fails and the QA watch lists it), never as done")
n_, probs = rw.check(st)
ok(any("missing" in p_ for p_ in probs), "check lists the claimed-but-missing file")
# a claim that names the file of another day (a store fault or tampering)
d, st = fresh(); k0 = rw.seal(st, "Windia", summary(rows=rows12), T0, {"file": "x"}, c)
st.claims.claim(rw.cname("pred", "Windia", rw._day(T0 + 86400)), {"key": k0, "sha256": rw._sha(st.read(k0))})
rep, _ = night(st)
ok(items(rep) == 12 and any(f["kind"] == "invalid-file" and rw._day(T0 + 86400) in f["what"] for f in rep["flags"]),
   "a claim that names another day's file never counts (no day scored twice) and is flagged")
# the GitHub claim store (requests answered by a stand-in; the real one is exercised by the workflow rehearsal)
class FakeGH(rw.GitHubClaims):
    def __init__(self):
        super().__init__(token="t"); self.refs, self.commits, self.calls = {}, {}, []
    def _api(self, method, path, body=None):
        self.calls.append((method, path))
        if path == "/git/ref/heads/live": return 200, {"object": {"sha": "h"}}
        if method == "GET" and path.startswith("/git/commits/"):
            sha = path.rsplit("/", 1)[1]
            return (200, {"tree": {"sha": "t"}}) if sha == "h" else (200, {"message": self.commits[sha] + "\n"})
        if method == "POST" and path == "/git/commits":
            sha = "c%d" % len(self.commits); self.commits[sha] = body["message"]; return 201, {"sha": sha}
        if method == "POST" and path == "/git/refs":
            if "bad" in body["ref"]: return 422, {"message": "Reference name is invalid"}
            if body["ref"] in self.refs: return 422, {"message": "Reference already exists"}
            self.refs[body["ref"]] = body["sha"]; return 201, {}
        if path.startswith("/git/matching-refs/"):
            pre = "refs/" + path.split("/git/matching-refs/")[1].split("?")[0]
            return 200, [{"ref": r, "object": {"sha": v}} for r, v in self.refs.items() if r.startswith(pre)]
        if path.startswith("/git/ref/"):
            r = "refs/" + path[len("/git/ref/"):]
            return (200, {"object": {"sha": self.refs[r]}}) if r in self.refs else (404, None)
        return 500, None
g1 = FakeGH(); g2 = FakeGH(); g2.refs, g2.commits = g1.refs, g1.commits      # two runs, one repository
ok(g1.claim("pred/Windia/2026-12-21", {"key": "a", "sha256": "1"}) is True, "GitHub claims: the first claim of a day is made")
ok(g2.claim("pred/Windia/2026-12-21", {"key": "b", "sha256": "2"}) is False, "GitHub claims: a second run's claim of the same day is refused (ref exists)")
ok(g1.claim("pred/Windia/2026-12-21", {"key": "a", "sha256": "1"}) is True, "GitHub claims: a retried request whose first try had worked still holds the claim")
ok(g2.get("pred/Windia/2026-12-21") == {"key": "a", "sha256": "1"} and g2.get("pred/Windia/2026-12-22") is None, "GitHub claims: read back, and an unclaimed day is none")
ok(g2.days("pred", "Windia") == {"2026-12-21"} and g2.days("pred", "Zenith") == set(), "GitHub claims: days are per kind and world")
try: g1.claim("bad/Windia/2026-12-21", {"key": "x"}); ok(False, "GitHub claims: any other refusal raises (never read as 'someone else has it')")
except RuntimeError: ok(True, "GitHub claims: any other refusal raises (never read as 'someone else has it')")
# real threads, both worlds, different times and different settings
for label, specs in (("two threads, one world", [("Windia", 0, c), ("Windia", 1, c)]),
                     ("two threads per world", [("Windia", 0, c), ("Windia", 5, c), ("Zenith", 0, c), ("Zenith", 7, c)]),
                     ("two threads with different settings", [("Windia", 0, c), ("Windia", 3, dict(copy.deepcopy(c), version="other"))])):
    d, st = fresh(); gate = threading.Barrier(len(specs)); orig = st.ls
    def slow(prefix, orig=orig, gate=gate):
        out = orig(prefix)
        if prefix.startswith("pred/"):
            try: gate.wait(timeout=5)
            except threading.BrokenBarrierError: pass
        return out
    st.ls = slow
    res = []
    ts = [threading.Thread(target=lambda *a_: res.append(rw.seal(*a_)), args=(st, w, summary(w, rows12), T0 + dt, {"file": "x"}, cf)) for w, dt, cf in specs]
    [t.start() for t in ts]; [t.join() for t in ts]
    st.ls = orig
    rep, _ = night(st)
    ws = sorted({w for w, _, _ in specs})
    ok(all(items(rep, w) == 12 and len(st.ls("pred/%s/" % w)) == 1 for w in ws) and len(st.ls("score/Windia/")) == 1
       and len([r_ for r_ in res if r_]) == len(ws) and not set(kinds(rep)) & {"duplicate-run", "unclaimed-file", "invalid-file"},
       label + ": one file and one record per world, scored once, the other runs wrote nothing")
    if "settings" in label:
        a_ = rw.authority(st, "pred", "Windia", rw._day(T0), rw.by_day(st.ls("pred/Windia/"), "pred")[rw._day(T0)])
        ok(a_["key"] == st.claims.get(rw.cname("pred", "Windia", rw._day(T0)))["key"] and a_["doc"]["config"]["version"] in (c["version"], "other"),
           "different settings: whichever run claimed first is the record, with its own settings; the other wrote nothing")
    if "per world" in label:
        ok(not any(f["world"] == "Zenith" and "Windia" in f["what"] for f in rep["flags"]) and items(rep, "Zenith") == 12, "worlds stay apart under overlap")
# retries after interrupted writes
d, st = fresh(); real_put = st._put
def put_then_fail(k, b): real_put(k, b); raise ConnectionError("cut")
st._put = put_then_fail
try: rw.seal(st, "Windia", summary(rows=rows12), T0, {"file": "x"}, c); ok(False, "a write the client saw fail raises")
except ConnectionError: ok(True, "a write the client saw fail raises (the run exits 2, never 'clean')")
st._put = real_put
ok(rw.seal(st, "Windia", summary(rows=rows12), T0 + 60, {"file": "x"}, c) is None and len(st.ls("pred/Windia/")) == 1,
   "the retry finds the claim (and the file the store did keep) and writes nothing")
rep, _ = night(st)
ok(items(rep) == 12, "that file is the record and is scored")
d, st = fresh(); real_put2 = st._put; cuts = [1]
def cut_once(k, b):
    if cuts: cuts.pop(); return real_put2(k, b[: len(b) // 2])
    return real_put2(k, b)
st._put = cut_once
k1 = rw.seal(st, "Windia", summary(rows=rows12), T0, {"file": "x"}, c)
st._put = real_put2
rep, _ = night(st)
ok(k1 and items(rep) == 12 and "invalid-file" not in kinds(rep), "a write cut short once is written again by the claim holder and reads back whole")
d, st = fresh()
st._put = lambda k, b: real_put2(k, b[: len(b) // 2])     # the store keeps half the bytes, every time
try: rw.seal(st, "Windia", summary(rows=rows12), T0, {"file": "x"}, c); ok(False, "a cut-short write is caught at once by the read-back")
except Exception: ok(True, "a cut-short write is caught at once by the read-back")
st._put = real_put2
k2 = rw.seal(st, "Windia", summary(rows=rows12), T0 + 60, {"file": "x"}, c)
rep, _ = night(st)
ok(k2 is None and items(rep) == 0 and "invalid-file" in kinds(rep), "a claimed file that never read back whole: the day is never scored and is flagged")
# an incomplete listing of the store
d, st = fresh(); k1 = rw.seal(st, "Windia", summary(rows=rows12), T0, {"file": "x"}, c)
k2 = rw.seal(st, "Windia", summary(rows=rows12), T0 + 9, {"file": "x"}, c, listing={})
rep, _ = night(st)
ok(k1 and k2 is None and items(rep) == 12 and len(st.ls("pred/Windia/")) == 1, "a listing that missed a file: the claim still refuses the second writer")
# duplicate scoring (two scorers that both checked before either claimed)
d, st = fresh(); rw.seal(st, "Windia", summary(rows=rows12), T0, {"file": "x"}, c)
real_get = st.claims.get; st.claims.get = lambda n, g=real_get: None if n.startswith("score/") else g(n)
r1 = rw.score(st, ledger_dir(tempfile.mkdtemp(), NOW4), NOW4, lambda w, lo, hi: ev12)
r2 = rw.score(st, ledger_dir(tempfile.mkdtemp(), NOW4), NOW4 + 1, lambda w, lo, hi: ev12)
st.claims.get = real_get
rep, _ = rw.build_report(st, NOW4 + 2, c)
ok(r1["scored"] == 1 and r2["scored"] == 0 and len(st.ls("score/Windia/")) == 1 and items(rep) == 12 and "duplicate-score" not in kinds(rep),
   "two overlapping scorers: the claim refuses the second, one score file, the day counted once")
ok(rw.score(st, ledger_dir(tempfile.mkdtemp(), NOW4), NOW4 + 5, lambda w, lo, hi: ev12)["scored"] == 0, "a scored day is never scored again")
sk = sorted(st.ls("score/Windia/"))[0]; sx = dict(st.read(sk), at=1)
st.write_once(sk.rsplit(".", 4)[0] + ".%s.json.gz.enc" % rw._sha(sx)[:10], sx)
rep, _ = rw.build_report(st, NOW4 + 3, c)
ok(items(rep) == 12 and "duplicate-score" in kinds(rep), "a second score written around the claim: counted once, flagged")
# silent replacement of an original prediction
d, st = fresh(); k1 = rw.seal(st, "Windia", summary(rows=rows12), T0, {"file": "x"}, c)
dd = st.read(k1); dd["rows"][0]["p"]["prod-fast-5"] = 1.0
st._put(k1, st.v.seal(k1, gzip.compress(rw._canon(dd))))
rep, _ = night(st)
ok(items(rep) == 0 and "invalid-file" in kinds(rep) and len(st.ls("score/Windia/")) == 0, "a prediction rewritten in place is never scored and is flagged")
d, st = fresh(); k1 = rw.seal(st, "Windia", summary(rows=rows12), T0, {"file": "x"}, c)
rw.score(st, ledger_dir(tempfile.mkdtemp(), NOW4), NOW4, lambda w, lo, hi: ev12)
dd = st.read(k1); dd["rows"][0]["p"]["prod-fast-5"] = 1.0
st._put(k1, st.v.seal(k1, gzip.compress(rw._canon(dd))))
rep, _ = rw.build_report(st, NOW4, c)
ok(items(rep) == 0 and "invalid-file" in kinds(rep), "a prediction rewritten after it was scored: its score no longer counts, flagged")
# a file of the other world under this world's name, and a removed file
d, st = fresh(); kz = rw.seal(st, "Zenith", summary("Zenith", rows12), T0, {"file": "x"}, c)
zd = st.read(kz); fake = "%spred/Windia/%s" % (rw.PRE, kz.split("/")[-1])
st.write_once(fake, zd)
rep, _ = night(st)
ok(items(rep) == 0 and any(f["kind"] == "invalid-file" and f["world"] == "Windia" for f in rep["flags"]) and items(rep, "Zenith") == 12,
   "a Zenith file placed under Windia never counts for Windia, and is flagged")
d, st = fresh(); ks3 = [rw.seal(st, "Windia", summary(rows=rows12, at=T0 + j * 86400), T0 + j * 86400, {"file": "x"}, c) for j in range(3)]
os.remove(os.path.join(d, ks3[1]))
rep, _ = rw.build_report(st, T0 + 3 * 86400 + H, c)
ok({(f["kind"], f["what"]) for f in rep["flags"]} >= {("not-sealed", rw._day(T0 + 86400)), ("chain", "predictions " + rw._day(T0 + 2 * 86400))},
   "a removed prediction: its day shows as not sealed and the next link as broken")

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
   and len(os.listdir(os.path.join(d, "store", "archive", "resale", "report"))) == 1,
   "a second run the same UTC day seals nothing (no item-day counted twice); its identical report is the same file")
with contextlib.redirect_stdout(io.StringIO()):
    code = rw.main(["seal", arch, "--local", os.path.join(d, "store"), "--now", str(T0 + 86400)])
ok(code == 0 and len(os.listdir(os.path.join(d, "store", "archive", "resale", "pred", "Windia"))) == 2, "the next UTC day seals again")

import subprocess
d = tempfile.mkdtemp(); ga = os.path.join(d, "arch"); os.makedirs(os.path.join(ga, "data"))
env = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.invalid", GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@example.invalid")
subprocess.run(["git", "init", "-q", ga], check=True)
def commit_summaries(rows, t):
    for w, rel in rw.WORLDS: json.dump({"at": t * 1000, "world": w, "rows": rows}, open(os.path.join(ga, rel), "w"))
    e = dict(env, GIT_AUTHOR_DATE="@%d +0000" % t, GIT_COMMITTER_DATE="@%d +0000" % t)
    subprocess.run(["git", "-C", ga, "add", "-A"], check=True, env=e)
    subprocess.run(["git", "-C", ga, "commit", "-qm", "s"], check=True, env=e)
commit_summaries(SROWS, t1 - 26 * H)
commit_summaries([dict(r_, typ=r_["typ"] * 10) for r_ in SROWS], t1 + 6 * H)      # published during the deal day: must not be used
ledger_dir(os.path.join(ga, "data"), t1 + 2 * 86400)
vd = os.path.join(d, "vault"); os.makedirs(vd)
for day, recs in dict(V, **{RD._nx(DAY0, -1): []}).items():
    with open(os.path.join(vd, day + ".jsonl"), "w") as f: f.write("".join(json.dumps(x) + "\n" for x in recs))
out = io.StringIO()
with contextlib.redirect_stdout(out):
    code = rw.main(["run", ga, "--local", os.path.join(d, "store"), "--vault-local", vd, "--now", str(t1 + 86400 + 16 * H)])
st = rw.Store(os.path.join(d, "store"))
dk = sorted(st.ls("deals/Windia/"))
dd = st.read(dk[-1]) if dk else {}
ok(code == 0 and dd.get("day") == DAY1 and {x["i"] for x in dd["deals"]} == {"Synth Potion", "Synth Stars"},
   "a night run seals the finished deal day from the vault folder")
ok(all(x["typ"] in (1000.0, 300000.0) for x in dd.get("deals", [])) and len(dd.get("source", {}).get("summary_commit") or "") == 40,
   "typical = the summary published before the deal day began (a later commit is not used), its commit recorded")
ok("Synth" not in out.getvalue() and "seller" not in out.getvalue(), "the deal stages log counts only")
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
