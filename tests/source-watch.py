"""Partner feed watch (tools/sourcewatch.py, Dec 19 2026): every state on made-up stores, every planted fault caught by
the check meant to catch it, a real bargain left alone, and no seller or scanner in the report. No network."""
import json, os, random, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "tools"))
import sourcewatch as S

NOW = 1_797_700_000
fails = 0


def ok(n, c, note=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + (" | " + str(note) if note else ""))
    if not c: fails += 1


def store(world="W", quiet_h=0, now=NOW, strip_stats=False, no_sold=False, swap=False, price_x=1.0, bargain=False, future=False, ours=()):
    """7 days of a made-up partner feed, 120 rows an hour, newest row quiet_h hours ago; faults hit the last 6 h."""
    rnd = random.Random(7)
    rows = []
    for k in range(7 * 24 * 120):
        t = now - k * 30 - quiet_h * 3600
        if t < now - 7 * 86400: break
        i = rnd.randrange(100); recent = t >= now - 6 * 3600
        r = {"t": t, "s": "%sseller%d" % ("z" if (world == "Z") != (swap and recent) else "w", rnd.randrange(400)), "i": "Item %d" % i,
             "p": int(1000 * (i + 1) * rnd.uniform(0.9, 1.1) * (price_x if recent else 1)), "q": 1}
        if i < 50 and not (strip_stats and recent): r["x"] = {"ATT": 1 + i % 9, "WDEF": 3}
        if rnd.random() < 0.3 and not (no_sold and recent): r["so"] = 1
        rows.append(r)
    if bargain: rows.append({"t": NOW - 600, "s": "wseller1", "i": "Item 42", "p": 10, "q": 1})
    if future: rows.append({"t": NOW + 86400, "s": "wseller1", "i": "Item 3", "p": 4000, "q": 1})
    return [{"who": "Partner", "inbox": "9c9cabcd", "rows": rows}, {"who": "pebblo", "inbox": "1a2b3c4d", "rows": list(ours)}]


HIST = [{"t": NOW - k * 1800, "stats": 1.0, "sold": 0.3} for k in range(1, 40)]
ZEN = store("Z")


def bad(rep):
    return sorted(k for k, v in (rep.get("checks") or {}).items() if v.get("bad"))


r = S.world_report(store(), ZEN, NOW, HIST)
ok("a normal feed is ok and no check fires", r["status"] == "ok" and bad(r) == [] and set(r["checks"]) == {"stats", "sold", "world", "price"}, (r["status"], bad(r)))
r = S.world_report(store(quiet_h=3), ZEN, NOW, HIST)
ok("3 h without his rows is quiet", r["status"] == "quiet" and 175 <= r["partner_last_min"] <= 185, (r["status"], r["partner_last_min"]))
r = S.world_report(store(quiet_h=7), ZEN, NOW, HIST)
ok("7 h without his rows is down", r["status"] == "down", r["status"])
r = S.world_report([{"who": "pebblo", "rows": [{"t": NOW - 60, "s": "a", "i": "b", "p": 1}]}], ZEN, NOW, HIST)
ok("no rows of his at all (Dec 10-11) is down, ours still seen", r["status"] == "down" and r["partner_last_min"] is None and r["ours_last_min"] == 1, r)
r = S.world_report(store(quiet_h=7, future=True), ZEN, NOW, HIST)
ok("a row dated tomorrow does not count as arriving", r["status"] == "down", r["status"])
for name, kw, want in (("stats stop being read", {"strip_stats": True}, ["stats"]), ("sold markers stop", {"no_sold": True}, ["sold"]),
                       ("worlds mixed up (Nov 28)", {"swap": True}, ["world"]), ("prices read 10x", {"price_x": 10.0}, ["price"])):
    r = S.world_report(store(**kw), ZEN, NOW, HIST)
    ok("planted: %s -> wrong, caught by %s only" % (name, want[0]), r["status"] == "wrong" and bad(r) == want, (r["status"], bad(r)))
r = S.world_report(store(bargain=True), ZEN, NOW, HIST)
ok("one real bargain (a tenth of usual) is left alone", r["status"] == "ok" and bad(r) == [], (r["status"], bad(r)))
r = S.world_report(store(strip_stats=True), ZEN, NOW, HIST[:5])
ok("with too little history, stats and sold are learning, not judged", r["status"] == "ok" and "learning" in r["checks"]["stats"].get("note", ""), r["checks"].get("stats"))
r = S.world_report(None, ZEN, NOW, HIST)
ok("an unreadable store says so", r["status"] == "unreadable", r["status"])

# overlap with our own scanners: 10 shared listings, 4 equipment read by both, 1 disagrees
base = store()[0]["rows"]
mine = []
for k, h in enumerate([x for x in base if x["t"] >= NOW - 86400][:10]):
    m = dict(h, t=h["t"] + 60)
    if k < 4: m["x"] = dict(h.get("x") or {"ATT": 2}); h.setdefault("x", {"ATT": 2})
    else: m.pop("x", None)
    if k == 0: m["x"] = {"ATT": 99}
    mine.append(m)
o = S.overlap([{"who": "Partner", "rows": base}, {"who": "pebblo", "rows": mine}], NOW)
ok("overlap counts shared listings, both-read equipment and stat agreement", (o["seen_by_both"], o["equip_read_by_both"], o["stats_agree"]) == (10, 4, 3), o)

# the whole tool: report file, incidents across passes, history, privacy
d = tempfile.mkdtemp(); fw, fz, out = (os.path.join(d, x) for x in ("w.json", "z.json", "out.json"))
json.dump(ZEN, open(fz, "w"))
seq = [0, 3, 7, 7, 0, 0]
for k, q in enumerate(seq):
    json.dump(store(quiet_h=q, now=NOW + k * 1800), open(fw, "w")); json.dump(store("Z", now=NOW + k * 1800), open(fz, "w"))
    p = subprocess.run([sys.executable, os.path.join(HERE, "..", "tools", "sourcewatch.py"), "--inbox", fw, "--other", fz, "--out", out, "--now", str(NOW + k * 1800)], capture_output=True, text=True)
    if p.returncode: break
rep = json.load(open(out)) if os.path.exists(out) else {}
inc = [i for i in rep.get("incidents") or [] if i["world"] == "Windia"]
ok("the tool runs pass after pass", p.returncode == 0, p.stderr[-300:])
ok("one outage spell is one incident: worst down, closed once he is back", len(inc) == 1 and inc[0]["worst"] == "down" and inc[0]["open"] is False, inc)
ok("history kept per world for the next pass", len((rep.get("history") or {}).get("Windia") or []) == 3, (rep.get("history") or {}).get("Windia"))
raw = open(out).read()
ok("the report names no seller and no install tag", "wseller" not in raw and "zseller" not in raw and "9c9c" not in raw and "1a2b" not in raw and "pebblo" not in raw)
open(fw, "w").write("{not json")
p = subprocess.run([sys.executable, os.path.join(HERE, "..", "tools", "sourcewatch.py"), "--inbox", fw, "--other", fz, "--out", out, "--now", str(NOW + 9000)], capture_output=True, text=True)
rep = json.load(open(out))
ok("a broken store file is reported as unreadable, the tool does not crash", p.returncode == 0 and rep["worlds"]["Windia"]["status"] == "unreadable", p.stderr[-200:])

# the pump step: guarded, report-only, private, survives a crash
pump = open(os.path.join(HERE, "..", ".github", "workflows", "pump.yml")).read()
step = pump[pump.find("partner feed watch, REPORT ONLY"):]; step = step[:step.find("\n            fi\n")]
ok("the pump runs it only while tools/sourcewatch.py exists (rollback = remove the file)", "[ -f $T/sourcewatch.py ]" in step)
ok("a crash or a timeout never stops the pump", "timeout 60 python3 $T/sourcewatch.py" in step and step.count("|| true") >= 1)
pub = [l for l in pump.splitlines() if "cp /tmp/arch/data/$f.json data/" in l or "cp \"$f\" data/" in l]
ok("its report stays private: not in the public copy list", len(pub) >= 1 and not any("source-watch" in l for l in pub), len(pub))
sys.exit(1 if fails else 0)
