"""Public job logs (Dec 18 2026): the pump's tools print counts only, and a crash prints no exception message.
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
for t in ("credits", "health", "ranks"):
    ok("3. tools/%s.py installs the quiet crash log" % t, "quietlog.install()" in open(os.path.join(ROOT, "tools", t + ".py"), encoding="utf-8").read())

print("all passed" if not fails else "%d failed" % fails); sys.exit(1 if fails else 0)
