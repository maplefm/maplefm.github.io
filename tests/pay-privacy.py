"""Payout privacy (Dec 18 2026): nothing public ties a scanner to pay.
Everything here uses made-up scanners (Zorblax, Quinbee, Ferrule) and made-up amounts.

Public repository files and the pump's public copy:
1. data/pay.json holds rules only: no person keys and no rollover hold list.
2. data/payouts.json is not in this repository.
3. The pump's public copy never includes the private pay or health files.
4. .gitignore keeps the private files out of this repository by accident.
Behaviour on made-up data:
5. tools/health.py: the public file and the job log carry counts only; the named detail goes to health-detail.json.
6. tools/credits.py: the job log names nobody; pay settings and payouts come from the private folder;
   with no payout record it stops and leaves credits.json as it was.
7. tools/payconfig.py: the private file wins; a pay-people.json in this repository's data folder is never read.
8. tools/paymigrate.py: splits, keeps the merged settings identical, refuses the unsafe cases.
9. tools/markpaid.py: refuses the public data folder; names nobody in its output.
Run: python3 tests/pay-privacy.py"""
import datetime, json, os, re, shutil, subprocess, sys, tempfile, time
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import payconfig
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails += 1
NAMES = ("Zorblax", "Quinbee", "Ferrule")
TAGS = ("a1b2", "c3d4", "e5f6")
def jload(p, d=None):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return d
def leaks(text): return [n for n in NAMES + TAGS if re.search(re.escape(n), text, re.I)]

# 1-4. the repository and the pump
pay = json.load(open(os.path.join(ROOT, "data", "pay.json"), encoding="utf-8"))   # rules for the made-up runs below
# The public pay.json person keys and data/payouts.json leave this repository in a separate change (the data step,
# tests/pay-public-data.py), so this code change can be undone on its own without touching data
tracked = subprocess.run(["git", "ls-files", "data/pay-people.json", "data/health-detail.json"], cwd=ROOT, capture_output=True, text=True).stdout.split()
ok("2. no private pay file or health detail is tracked here", not tracked, tracked)
pump = open(os.path.join(ROOT, ".github", "workflows", "pump.yml"), encoding="utf-8").read()
copy = re.search(r"for f in (hunt [^;]+); do \[ -f /tmp/arch/data/\$f\.json \]", pump)
pub_list = copy.group(1).split() if copy else []
ok("3. the pump's public copy list was found", bool(pub_list), "pattern not found")
ok("3. the public copy never includes private pay or health files", not set(pub_list) & {"pay-people", "payouts", "health-detail", "credits", "credits_ledger", "accuracy", "pulse"}, pub_list)
forced = re.findall(r"git add -f ([^|]+?)2>/dev/null", pump)
ok("3. nothing private is force-added to the public branch", not any(re.search(r"pay-people|payouts|health-detail|credits", f) for f in forced), forced)
gi = open(os.path.join(ROOT, ".gitignore"), encoding="utf-8").read() if os.path.exists(os.path.join(ROOT, ".gitignore")) else ""
ok("4. .gitignore keeps the private files out", all(p in gi for p in ("data/pay-people.json", "data/payouts.json", "data/health-detail.json")))

# 5. health.py on made-up scans: two scanners on the same shops, one not reading equipment stats
d = tempfile.mkdtemp(); data = os.path.join(d, "data"); os.makedirs(data)
now = time.time()
items = {"kinds": ["Equip:Glove"], "items": [["Work Gloves", 1, 0, 0, 0, 0, 10, {"SLOTS": 5, "WDEF": 2}]]}
rows = lambda n, read: [{"s": "S%d" % k, "i": "Work Gloves", "p": 1000, "q": 1, "t": now - 600 - k, "c": 3, "r": "FM2", "x": ({"SLOTS": 5, "WDEF": 2} if read else None)} for k in range(n)]
docs = [{"who": "Zorblax", "src": "watcher-shop", "ver": "2026.12.3.1", "rows": rows(30, False)},
        {"who": "Quinbee", "src": "watcher-shop", "ver": "2026.12.3.1", "rows": rows(30, True)}]
json.dump(docs, open(os.path.join(data, "inbox.json"), "w"))
shared = {str(k): {"s": "Seller%d" % k, "c": 3, "t": now - 3000 + k * 10} for k in range(6)}
shared2 = {str(k): dict(v, t=v["t"] + 60) for k, v in shared.items()}
state = {"ids": {"a1b2zzzz": {"nm": "Zorblax", "docs": {"x|watcher-shop": {"rows": shared}}},
                 "c3d4zzzz": {"nm": "Quinbee", "docs": {"y|watcher-shop": {"rows": shared2}}}},
         "drops": {"2026-12-17": {"bad row: e5f6 (p range)": 12}}}
json.dump(state, open(os.path.join(data, "inbox_state.json"), "w"))
out = os.path.join(data, "health.json")
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "health.py"), data, out], capture_output=True, text=True,
                   env=dict(os.environ, INBOX_PULL_KEY=""), cwd=d)
ok("5. health.py runs", r.returncode == 0, r.stderr[-400:])
pub = open(out, encoding="utf-8").read() if os.path.exists(out) else "{}"; det = jload(os.path.join(data, "health-detail.json"), {"scanners": {}, "flags": []})
ok("5. the detail names both scanners and the same-shops pair", "Zorblax" in det["scanners"] and any("Quinbee" in f and "same" in f for f in det["flags"]), det["flags"])
ok("5. the detail flags the unread equipment stats", any(f.startswith("Zorblax:") and "no stats read" in f for f in det["flags"]), det["flags"])
ok("5. the public file names no scanner and no tag", not leaks(pub), leaks(pub))
ok("5. the public file gives no pay advice", not re.search(r"pay|paid", pub, re.I))
pj = json.loads(pub); pj.setdefault("flag_kinds", {}); pj.setdefault("flags", []); pj.setdefault("summary", {}); pj.setdefault("drops", {})
ok("5. the public file still counts each kind of flag", pj["flag_kinds"].get("same-shops") == 1 and pj["flag_kinds"].get("unread-stats") == 1, pj["flag_kinds"])
ok("5. the public flags read as counts", any(f.startswith("1 pair(s) of scanners") for f in pj["flags"]) and pj["summary"].get("scanners") == 2, pj["flags"])
ok("5. dropped rows are totals per day, without tags", pj["drops"] == {"2026-12-17": 12}, pj["drops"])
ok("5. the job log names no scanner", not leaks(r.stdout + r.stderr), leaks(r.stdout + r.stderr))
# the watchdog's check, which reads the public file, carries the same counts only
wd_detail = "; ".join(pj["flags"])[:300]
ok("5. the watchdog's Scanner health detail would name nobody", not leaks(wd_detail) and "paying" not in wd_detail, wd_detail)

# 6. credits.py: dollar weeks, a private payout record and private pay settings
c = tempfile.mkdtemp()
json.dump(items, open(os.path.join(c, "itemdb.json"), "w"))
rules = {k: v for k, v in pay.items() if k not in payconfig.PERSON_KEYS}
rules.update({"unlock_verified": 0, "meso": {"from": "2099-01-05", "rate_per_100": 0.25, "weekly_cap": 25, "earners_from": "2099-01-05"}})
json.dump(rules, open(os.path.join(c, "pay.json"), "w"))
json.dump({"direct_pay": [], "same_person": {}, "unpaid_tags": ["e5f6"], "rank_as": {}, "off_ladder_names": []}, open(os.path.join(c, "pay-people.json"), "w"))
json.dump({"Zorblax": [{"date": "2026-11-02", "amount": 0.5, "via": "mesos"}]}, open(os.path.join(c, "payouts.json"), "w"))
ET = datetime.timezone(datetime.timedelta(hours=-5)); wk = datetime.datetime.now(ET) - datetime.timedelta(days=8)
def cdoc(who, tag, at, rws): return {"who": who, "inbox": tag + "xxxx", "src": "watcher-shop", "at": datetime.datetime.fromtimestamp(at, ET).isoformat(), "rows": rws}
R = lambda s, p, t, **k: dict({"s": s, "i": "Work Gloves", "p": p, "q": 1, "t": t, "c": 3, "r": "FM2"}, **k)
cdocs = []
for t0, step in ((int(wk.timestamp()), 900), (int(time.time()) - 3600, 60)):   # last week and this week, so the log has rows
  for k in range(40):
    s = "S%d-%d" % (t0, k); t = t0 + k * step
    cdocs.append(cdoc("Zorblax", "a1b2", t + 60, [R(s, 900000 + k, t), R(s, 900000 + k, t + 300, so=1)]))
    cdocs.append(cdoc("Quinbee", "c3d4", t + 120, [R(s, 900000 + k, t + 30), R(s, 900000 + k, t + 320, so=1)]))
json.dump(cdocs, open(os.path.join(c, "inbox.json"), "w")); json.dump({}, open(os.path.join(c, "links.json"), "w")); json.dump({}, open(os.path.join(c, "ledger.json"), "w"))
cout = os.path.join(c, "credits.json")
env = {k: v for k, v in os.environ.items() if k not in ("PAY_PEOPLE", "PAYOUTS_JSON", "EARNERS_JSON")}
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "credits.py"), c, cout, os.path.join(c, "pay.json"), os.path.join(c, "itemdb.json"),
                    os.path.join(c, "links.json"), os.path.join(c, "ledger.json")], capture_output=True, text=True, env=env, cwd=c)
ok("6. credits.py runs", r.returncode == 0, r.stderr[-400:])
ok("6. the job log names nobody and shows no pay", not leaks(r.stdout) and "$" not in r.stdout, r.stdout[-300:])
cj = json.load(open(cout)) if os.path.exists(cout) else {}
zb = [b for b in cj.get("balances") or [] if str(b.get("name", "")).lower() == "zorblax"]
ok("6. the private payout record is used", bool(zb) and abs(float(zb[0].get("paid", 0)) - 0.5) < 1e-9, zb[:1])

# 6b. no payout record: credits.py stops instead of treating every past payout as unpaid
c2 = tempfile.mkdtemp()
for f in ("itemdb.json", "pay.json", "pay-people.json", "inbox.json", "links.json", "ledger.json"): shutil.copy(os.path.join(c, f), os.path.join(c2, f))
c2out = os.path.join(c2, "credits.json"); open(c2out, "w").write('{"kept": true}')
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "credits.py"), c2, c2out, os.path.join(c2, "pay.json"), os.path.join(c2, "itemdb.json"),
                    os.path.join(c2, "links.json"), os.path.join(c2, "ledger.json")], capture_output=True, text=True, env=env, cwd=c2)
ok("6b. with no payout record credits.py stops and keeps the old credits.json",
   r.returncode != 0 and "no payout record" in r.stderr and json.load(open(c2out)) == {"kept": True}, (r.returncode, r.stderr[-200:]))

# 7. payconfig
pp = tempfile.mkdtemp()
json.dump({"unpaid_tags": ["e5f6"], "rollover_hold": ["Ferrule"]}, open(os.path.join(pp, "pay-people.json"), "w"))
m = payconfig.load(pp, os.path.join(c, "pay.json"))
ok("7. the private file wins", m.get("unpaid_tags") == ["e5f6"] and (m.get("rollover") or {}).get("hold") == ["Ferrule"] and m["_people_source"] == "private", m.get("_people_source"))
pubdata_pp = os.path.join(payconfig.PUBLIC_DATA, "pay-people.json")
made = not os.path.exists(pubdata_pp)
if made: json.dump({"unpaid_tags": ["zzzz"]}, open(pubdata_pp, "w"))
try:
    m2 = payconfig.load(payconfig.PUBLIC_DATA)
    ok("7. a pay-people.json in the public data folder is never read", m2.get("_people_source") != "private" and m2.get("unpaid_tags") != ["zzzz"], m2.get("_people_source"))
finally:
    if made: os.remove(pubdata_pp)

fake_legacy = os.path.join(payconfig.PUBLIC_DATA, "payouts.json"); made = not os.path.exists(fake_legacy)
if made: json.dump({}, open(fake_legacy, "w"))
try:
    ok("7. before the migration the old public payout record is still found", payconfig.payouts_path(tempfile.mkdtemp()) == fake_legacy)
    ok("7. once the private settings exist the old public payout record is never read", payconfig.payouts_path(pp) is None)
finally:
    if made: os.remove(fake_legacy)

# 8. paymigrate on a made-up public repository
pr = tempfile.mkdtemp(); os.makedirs(os.path.join(pr, "data")); arch = tempfile.mkdtemp()
legacy = dict(rules, direct_pay=["Ferrule"], same_person={"a1b2": "Zorblax"}, rank_as={"e5f6": "Partner"}, unpaid_tags=["e5f6"], off_ladder_names=["Ferrule"], rollover={"on": True, "hold": ["Quinbee"]})
json.dump(legacy, open(os.path.join(pr, "data", "pay.json"), "w"))
json.dump({"Zorblax": [{"date": "2026-11-02", "amount": 0.5, "via": "mesos"}]}, open(os.path.join(pr, "data", "payouts.json"), "w"))
mig = os.path.join(ROOT, "tools", "paymigrate.py")
r = subprocess.run([sys.executable, mig, pr, arch], capture_output=True, text=True)
ok("8. a dry run writes nothing and names nobody", r.returncode == 0 and not os.listdir(arch) and not leaks(r.stdout), r.stdout + r.stderr)
r = subprocess.run([sys.executable, mig, pr, os.path.join(pr, "data"), "--apply"], capture_output=True, text=True)
ok("8. refuses the public data folder as the archive", r.returncode != 0 and os.path.exists(os.path.join(pr, "data", "payouts.json")), r.stderr)
r = subprocess.run([sys.executable, mig, pr, arch, "--apply"], capture_output=True, text=True)
newpub = jload(os.path.join(pr, "data", "pay.json"), {})
ok("8. applied: merged settings identical, public file rules only, public payouts gone",
   r.returncode == 0 and "identical" in r.stdout and not [k for k in payconfig.PERSON_KEYS if k in newpub] and "hold" not in newpub.get("rollover", {})
   and not os.path.exists(os.path.join(pr, "data", "payouts.json")) and os.path.exists(os.path.join(arch, "payouts.json")), r.stdout + r.stderr)
ok("8. the output names nobody", not leaks(r.stdout + r.stderr), r.stdout)
json.dump({"Someone": []}, open(os.path.join(arch, "payouts.json"), "w"))
json.dump({"Zorblax": []}, open(os.path.join(pr, "data", "payouts.json"), "w"))
r = subprocess.run([sys.executable, mig, pr, arch, "--apply"], capture_output=True, text=True)
ok("8. refuses when the archive already has a different payout record", r.returncode != 0 and os.path.exists(os.path.join(pr, "data", "payouts.json")), r.stdout + r.stderr)

# 9. markpaid
cred = os.path.join(arch, "c.json"); json.dump({"balances": [{"name": "Ferrule", "owed": 7.25}]}, open(cred, "w"))
json.dump({"direct_pay": ["Ferrule"]}, open(os.path.join(arch, "pay-people.json"), "w"))
if os.path.exists(os.path.join(arch, "payouts.json")): os.remove(os.path.join(arch, "payouts.json"))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "markpaid.py"), cred, payconfig.PUBLIC_DATA, "2026-12-18"], capture_output=True, text=True)
ok("9. markpaid refuses the public data folder", r.returncode != 0 and "refused" in (r.stderr + r.stdout))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "markpaid.py"), cred, arch, "2026-12-18"], capture_output=True, text=True)
po = jload(os.path.join(arch, "payouts.json"), {})
ok("9. markpaid records in the private folder and names nobody", r.returncode == 0 and po.get("Ferrule", [{}])[0].get("amount") == 7.25 and not leaks(r.stdout) and "7.25" not in r.stdout, r.stdout + r.stderr)

for p in (d, c, pp, pr, arch): shutil.rmtree(p, ignore_errors=True)
print("%d failed" % fails if fails else "all passed")
sys.exit(1 if fails else 0)
