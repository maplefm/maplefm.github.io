"""tools/privacygate.py on made-up repositories (Dec 18 2026): it arms itself, then keeps pay and named scanner data
out of the public copy and raises an alarm when pay data comes back to main. Run: python3 tests/privacy-gate.py"""
import json, os, re, subprocess, sys, tempfile
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
GATE = os.path.join(ROOT, "tools", "privacygate.py")
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails += 1
NAMES = ("Zorblax", "Quinbee")
def w(p, o): os.makedirs(os.path.dirname(p), exist_ok=True); json.dump(o, open(p, "w"))
def gate(main, arch, staged):
    r = subprocess.run([sys.executable, GATE, main, arch, staged], capture_output=True, text=True); return r
def git(d, *a): subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *a], cwd=d, capture_output=True, check=True)
named = {"at": 1, "scanners": {"Zorblax": {"rows24": 5}}, "flags": ["Zorblax (a1b2) and Quinbee (c3d4) ... check before paying either."]}
counts = {"at": 2, "summary": {"scanners": 2}, "flags": ["1 pair(s) of scanners read the same shops. Details on the admin page."], "detail": "private"}
old_pay = {"rate": 1, "unpaid_tags": ["c3d4"], "same_person": {"a1b2": "c3d4"}, "rollover": {"on": True, "hold": ["Zorblax"]}}
new_pay = {"rate": 1, "rollover": {"on": True}}

t = tempfile.mkdtemp(); main, arch, pub = (os.path.join(t, x) for x in ("main", "arch", "pub"))
staged = os.path.join(pub, "data"); os.makedirs(arch); os.makedirs(staged); git(pub, "init", "-q")
# 1. today: pay data on main, the old health format, no private detail yet: the gate stays out of the way
w(os.path.join(main, "data", "pay.json"), old_pay); w(os.path.join(main, "data", "payouts.json"), {"Zorblax": [{"amount": 1}]})
w(os.path.join(staged, "health.json"), named)
r = gate(main, arch, staged)
ok("1. not armed: exit 0 and the health file is left as it is today", r.returncode == 0 and json.load(open(os.path.join(staged, "health.json"))) == named, r.stdout)
ok("1. it says it is not armed yet", "main not armed yet, health not armed yet" in r.stdout, r.stdout)
# 2. the data step and the new health.py: both armed
os.remove(os.path.join(main, "data", "payouts.json")); w(os.path.join(main, "data", "pay.json"), new_pay)
w(os.path.join(arch, "health-detail.json"), named); w(os.path.join(staged, "health.json"), counts)
git(pub, "add", "-A"); git(pub, "commit", "-q", "-m", "live")
r = gate(main, arch, staged)
st = json.load(open(os.path.join(arch, "privacy-gate.json")))
ok("2. arms itself once main is clean and the private detail exists", r.returncode == 0 and st.get("main_armed") and st.get("health_armed"), (r.stdout, st))
ok("2. a counts-only health file is published", json.load(open(os.path.join(staged, "health.json"))) == counts)
# 3. someone undoes the code change: the old health.py writes the named file again
w(os.path.join(staged, "health.json"), named)
r = gate(main, arch, staged)
ok("3. the named health file is kept back (exit 1)", r.returncode == 1 and json.load(open(os.path.join(staged, "health.json"))) == counts, r.stdout)
# 4. with no earlier published copy the named file is removed, never published
t2 = tempfile.mkdtemp(); st2 = os.path.join(t2, "data"); os.makedirs(st2); git(t2, "init", "-q")
w(os.path.join(st2, "health.json"), named)
r = gate(main, arch, st2)
ok("4. no earlier copy: the named file is removed", r.returncode == 1 and not os.path.exists(os.path.join(st2, "health.json")), r.stdout)
# 5. someone undoes the data step on main: alarm
w(os.path.join(main, "data", "pay.json"), old_pay); w(os.path.join(main, "data", "payouts.json"), {"Zorblax": []})
r = gate(main, arch, staged)
ok("5. pay data back on main raises the alarm (exit 1)", r.returncode == 1 and "ALARM: pay data is back in the public repository" in r.stdout, r.stdout)
w(os.path.join(main, "data", "pay.json"), new_pay); os.remove(os.path.join(main, "data", "payouts.json"))
# 6. a private file in the public copy is never published, armed or not
t3 = tempfile.mkdtemp(); a3 = os.path.join(t3, "a"); s3 = os.path.join(t3, "d"); os.makedirs(a3); os.makedirs(s3)
for f in ("payouts.json", "pay-people.json", "health-detail.json", "credits.json"): w(os.path.join(s3, f), {"Zorblax": 1})
r = gate(main, a3, s3)
ok("6. private files are removed from the public copy", r.returncode == 1 and not [f for f in os.listdir(s3) if f != "health.json"], os.listdir(s3))
# 7. the gate's own output names nobody
ok("7. the gate's log names no scanner", not [n for n in NAMES if n in r.stdout], r.stdout)
# 8. the pump runs the gate on the public copy before staging it
pump = open(os.path.join(ROOT, ".github", "workflows", "pump.yml"), encoding="utf-8").read()
i, j = pump.find("privacygate.py /tmp/main /tmp/arch/data data"), pump.find("git add -A data", pump.find('cd "$PUB"'))
ok("8. the pump runs the gate on the public copy before it stages it", 0 < i < j, (i, j))
print("all passed" if not fails else "%d failed" % fails); sys.exit(1 if fails else 0)
