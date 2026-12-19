"""Public job logs (Dec 18 2026; ranks, accuracy and watchdog added Dec 19): the pump's and watchdog's tools print counts only, and a crash prints no exception message.
Made-up scanners only (Zorblax, Quinbee; tags a1b2, c3d4).  Run: python3 tests/log-privacy.py"""
import datetime, json, os, re, subprocess, sys, tempfile, time
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails += 1
NAMES, TAGS = ("Zorblax", "Quinbee"), ("a1b2", "c3d4")
def leaks(t): return [n for n in NAMES + TAGS if re.search(re.escape(n), t, re.I)]
env = {k: v for k, v in os.environ.items() if k not in ("PAY_DEBUG", "PAY_PEOPLE", "PAYOUTS_JSON", "EARNERS_JSON", "INBOX_PULL_KEY")}

# 1. health.py: two scanners on the same shops, one not reading equipment stats; the log gives counts only
d = tempfile.mkdtemp(); now = time.time()
json.dump({"kinds": ["Equip:Glove"], "items": [["Work Gloves", 1, 0, 0, 0, 0, 10, {"SLOTS": 5}]]}, open(os.path.join(d, "itemdb.json"), "w"))
rows = lambda read: [{"s": "S%d" % k, "i": "Work Gloves", "p": 1000, "q": 1, "t": now - 600 - k, "c": 3, "r": "FM2", "x": ({"SLOTS": 5} if read else None)} for k in range(30)]
json.dump([{"who": "Zorblax", "src": "watcher-shop", "ver": "2026.12.3.1", "rows": rows(False)},
           {"who": "Quinbee", "src": "watcher-shop", "ver": "2026.12.3.1", "rows": rows(True)}], open(os.path.join(d, "inbox.json"), "w"))
sh = {str(k): {"s": "Seller%d" % k, "c": 3, "t": now - 3000 + k * 10} for k in range(6)}
json.dump({"ids": {"a1b2zzzz": {"nm": "Zorblax", "docs": {"x|watcher-shop": {"rows": sh}}},
                   "c3d4zzzz": {"nm": "Quinbee", "docs": {"y|watcher-shop": {"rows": {k: dict(v, t=v["t"] + 60) for k, v in sh.items()}}}}}},
          open(os.path.join(d, "inbox_state.json"), "w"))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "health.py"), d, os.path.join(d, "health.json")], capture_output=True, text=True, env=env, cwd=d)
ok("1. health.py runs", r.returncode == 0, r.stderr[-300:])
flags = (json.load(open(os.path.join(d, "health.json"))).get("flags") or []) if os.path.exists(os.path.join(d, "health.json")) else []
ok("1. the made-up case raises flags (so the log check means something)", len(flags) >= 1, flags)
ok("1. the health job log names no scanner", not leaks(r.stdout + r.stderr), leaks(r.stdout + r.stderr))

# 2. credits.py: a paid week; the log shows no names and no dollar amounts
c = tempfile.mkdtemp(); ET = datetime.timezone(datetime.timedelta(hours=-5)); wk = datetime.datetime.now(ET) - datetime.timedelta(days=8)
json.dump({"items": [["Work Gloves", 1, 0, 0, 0, 0, 10]], "kinds": []}, open(os.path.join(c, "itemdb.json"), "w"))
json.dump({"unlock_verified": 0, "unpaid_tags": [], "meso": {"from": "2099-01-05", "rate_per_100": 0.25, "weekly_cap": 25, "earners_from": "2099-01-05"}},
          open(os.path.join(c, "pay.json"), "w"))
json.dump({}, open(os.path.join(c, "payouts.json"), "w"))
docs = []
for t0, step in ((int(wk.timestamp()), 900), (int(time.time()) - 3600, 60)):
    for k in range(40):
        s, t = "S%d-%d" % (t0, k), t0 + k * step
        R = lambda p, tt, **x: dict({"s": s, "i": "Work Gloves", "p": p, "q": 1, "t": tt, "c": 3, "r": "FM2"}, **x)
        docs.append({"who": "Zorblax", "inbox": "a1b2xxxx", "src": "watcher-shop", "at": datetime.datetime.fromtimestamp(t + 60, ET).isoformat(), "rows": [R(900000 + k, t), R(900000 + k, t + 300, so=1)]})
        docs.append({"who": "Quinbee", "inbox": "c3d4xxxx", "src": "watcher-shop", "at": datetime.datetime.fromtimestamp(t + 120, ET).isoformat(), "rows": [R(900000 + k, t + 30), R(900000 + k, t + 320, so=1)]})
json.dump(docs, open(os.path.join(c, "inbox.json"), "w")); json.dump({}, open(os.path.join(c, "links.json"), "w")); json.dump({}, open(os.path.join(c, "ledger.json"), "w"))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "credits.py"), c, os.path.join(c, "credits.json"), os.path.join(c, "pay.json"), os.path.join(c, "itemdb.json"),
                    os.path.join(c, "links.json"), os.path.join(c, "ledger.json"), "", os.path.join(c, "payouts.json")], capture_output=True, text=True, env=env, cwd=c)
ok("2. credits.py runs", r.returncode == 0, r.stderr[-300:])
cj = json.load(open(os.path.join(c, "credits.json"))) if os.path.exists(os.path.join(c, "credits.json")) else {}
ok("2. the made-up week has contributors (so the log check means something)", any(w.get("rows") for w in cj.get("weeks") or []))
ok("2. the credits job log names nobody and shows no pay", not leaks(r.stdout + r.stderr) and "$" not in r.stdout, r.stdout[-300:])

# 3. a crash in a pay tool prints the error's type and place, never its message
q = tempfile.mkdtemp(); sp = os.path.join(q, "boom.py")
open(sp, "w").write("import sys; sys.path.insert(0, %r); import quietlog; quietlog.install()\nowed = {}\nowed['Zorblax']\n" % os.path.join(ROOT, "tools"))
r = subprocess.run([sys.executable, sp], capture_output=True, text=True, env=env)
ok("3. a crash still fails the job", r.returncode != 0, r.returncode)
ok("3. the crash log says KeyError and where", "KeyError" in r.stderr and "boom.py:3" in r.stderr, r.stderr[-200:])
ok("3. the crash log withholds the message (no scanner name)", not leaks(r.stderr), r.stderr[-200:])
r = subprocess.run([sys.executable, sp], capture_output=True, text=True, env=dict(env, PAY_DEBUG="1"))
ok("3. PAY_DEBUG=1 shows the full traceback on your own computer", "Zorblax" in r.stderr)
for t in ("credits", "health", "ranks", "accuracy", "markpaid"):
    ok("3. tools/%s.py installs the quiet crash log" % t, "quietlog.install()" in open(os.path.join(ROOT, "tools", t + ".py"), encoding="utf-8").read())

# 4. ranks.py: the reviewer's case (Dec 19 2026): its normal output printed the top five scanner names
k = tempfile.mkdtemp(); ET4 = datetime.timezone(datetime.timedelta(hours=-5))
rows4 = [{"s": "Seller%d" % i, "i": "Work Gloves", "p": 1000, "q": 1, "t": now - 600 - i, "c": 3, "r": "FM2", "so": 1} for i in range(7)]
json.dump([{"who": "Zorblax", "inbox": "a1b2zzzz", "src": "watcher-shop", "at": datetime.datetime.fromtimestamp(now - 500, ET4).isoformat(), "rows": rows4}],
          open(os.path.join(k, "inbox.json"), "w"))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "ranks.py"), k, os.path.join(k, "ranks.json"), os.path.join(k, "links.json")], capture_output=True, text=True, env=env, cwd=k)
ok("4. ranks.py runs", r.returncode == 0, r.stderr[-300:])
rj = json.load(open(os.path.join(k, "ranks.json"))) if os.path.exists(os.path.join(k, "ranks.json")) else {}
ok("4. the made-up scanner is on the ladder (so the log check means something)", "Zorblax" in (rj.get("who") or {}), list(rj.get("who") or {}))
ok("4. the ranks job log names no scanner", not leaks(r.stdout + r.stderr), (r.stdout + r.stderr)[-200:])
ok("4. the ranks job log still says how many scanners", re.search(r"^1 scanners$", r.stdout, re.M), r.stdout[-200:])

# 5. accuracy.py: a source that is off (equipment read as stacks) and a cross-check miss; the log gives counts only
a = tempfile.mkdtemp()
json.dump({"kinds": ["Equip:Glove", "Etc"], "items": [["Work Gloves", 1082002, 0, 0, 0, 0, 10], ["Snail Shell", 4000019, 0, 0, 0, 1, 1]]}, open(os.path.join(a, "itemdb.json"), "w"))
docs5 = []
for i in range(250):
    t = int(now) - 3000 + i
    docs5.append({"who": "Zorblax", "src": "watcher-shop", "at": "x", "rows": [{"s": "Seller%d" % (i % 60), "i": "Work Gloves", "p": 5000, "q": 2, "t": t, "c": 3, "r": "FM2"}]})
    docs5.append({"who": "Quinbee", "src": "watcher-shop", "at": "x", "rows": [{"s": "Seller%d" % (i % 60), "i": "Snail Shell", "p": 7 + i, "q": 1, "t": t + 5, "c": 3, "r": "FM2"}]})
json.dump(docs5, open(os.path.join(a, "inbox.json"), "w"))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "accuracy.py"), "report", a, os.path.join(a, "accuracy.json")], capture_output=True, text=True, env=env, cwd=a)
ok("5. accuracy.py runs", r.returncode == 0, r.stderr[-300:])
aj = json.load(open(os.path.join(a, "accuracy.json"))) if os.path.exists(os.path.join(a, "accuracy.json")) else {}
ok("5. the made-up sources are judged off (so the log check means something)", any("Zorblax" in x for x in aj.get("off") or []), aj.get("off"))
ok("5. the accuracy job log names no source", not leaks(r.stdout + r.stderr), (r.stdout + r.stderr)[-200:])

# 6. watchdog.py: a failing Scanner health check prints a count, never the names in its detail
import ast
src = open(os.path.join(ROOT, "tools", "watchdog.py"), encoding="utf-8").read()
tree = ast.parse(src); ns = {}
mod = ast.Module(body=[n for n in tree.body if (isinstance(n, ast.FunctionDef) and n.name == "log_detail") or
                       (isinstance(n, ast.Assign) and any(getattr(t, "id", "") == "NAMED_CHECKS" for t in n.targets))], type_ignores=[])
exec(compile(mod, "watchdog.py", "exec"), ns)
ok("6. watchdog.py has the public log filter", "log_detail" in ns and "log_detail(c)" in src)
if "log_detail" in ns:
    bad6 = {"name": "Scanner health", "ok": False, "detail": "Zorblax (a1b2) and Quinbee (c3d4) read the same 6 shops: check before paying either; Zorblax: 87% of equipment rows came in with no stats read"}
    out6 = ns["log_detail"](bad6)
    ok("6. a failing health check prints no scanner name", not leaks(out6), out6)
    ok("6. it still says how many flags", out6.startswith("2 flags"), out6)
    ok("6. a stale health file still says how stale", ns["log_detail"]({"name": "Scanner health", "ok": False, "detail": "health check last ran 7 h ago"}) == "health check last ran 7 h ago")
    ok("6. other checks print as before", ns["log_detail"]({"name": "Fresh prices", "ok": False, "detail": "updated 40 min ago"}) == "updated 40 min ago")

# 7. markpaid.py (run by hand, never by a workflow): prints a count, never a name or an amount
m = tempfile.mkdtemp(); os.makedirs(os.path.join(m, "tools")); os.makedirs(os.path.join(m, "data"))
for f in ("markpaid.py", "quietlog.py", "payconfig.py"):
    if os.path.exists(os.path.join(ROOT, "tools", f)):
        open(os.path.join(m, "tools", f), "w").write(open(os.path.join(ROOT, "tools", f), encoding="utf-8").read())
json.dump({"balances": [{"name": "Zorblax", "owed": 12.5}, {"name": "Quinbee", "owed": 3}]}, open(os.path.join(m, "credits.json"), "w"))
if "ARCHIVE_DATA_DIR" in open(os.path.join(m, "tools", "markpaid.py"), encoding="utf-8").read():   # after the payout privacy move
    ad = os.path.join(m, "arch"); os.makedirs(ad); json.dump({}, open(os.path.join(m, "data", "pay.json"), "w"))
    json.dump({"direct_pay": ["Zorblax"]}, open(os.path.join(ad, "pay-people.json"), "w"))
    args, pop = [os.path.join(m, "credits.json"), ad, "2026-12-19"], os.path.join(ad, "payouts.json")
else:
    json.dump({"direct_pay": ["Zorblax"]}, open(os.path.join(m, "data", "pay.json"), "w"))
    args, pop = [os.path.join(m, "credits.json"), "2026-12-19"], os.path.join(m, "data", "payouts.json")
r = subprocess.run([sys.executable, os.path.join(m, "tools", "markpaid.py")] + args, capture_output=True, text=True, env=env, cwd=m)
po = json.load(open(pop)) if os.path.exists(pop) else {}
ok("7. markpaid.py still records the hand payment", r.returncode == 0 and po.get("Zorblax") == [{"date": "2026-12-19", "amount": 12.5, "via": "direct"}] and "Quinbee" not in po, (r.stderr[-200:], po))
ok("7. its output names nobody and shows no amount", not leaks(r.stdout + r.stderr) and "12.5" not in r.stdout and "marked 1 payout" in r.stdout, r.stdout)

print("all passed" if not fails else "%d failed" % fails); sys.exit(1 if fails else 0)
