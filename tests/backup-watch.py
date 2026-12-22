"""The accounts backup's outside check (tools/backupwatch.py and its line in tools/watchdog.py). Offline, made-up names.
Run: python3 tests/backup-watch.py"""
import json, os, sys, tempfile, time
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")); sys.path.insert(0, os.path.join(ROOT, "tools"))
import backupwatch as B
fails = 0
def ok(n, c, x=""):
    global fails; print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300])); fails += not c
NOW = 1798000000
iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
cid = lambda t: time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(t)) + "-0a1b2c3d"
def store(ages=(2, 8, 14), state="ok", checked=0.5, parts=True):
    f = {}
    for i, h in enumerate(ages):
        t = NOW - h * 3600; c = cid(t); f[B.V1 + c + "/manifest.json"] = {"size": 900, "at": iso(t)}
        if parts: f[B.V1 + c + "/part-0001"] = {"size": 5000, "at": iso(t)}
        f[B.ST + c + "." + (state if i == 0 else "ok")] = {"size": 0, "at": iso(t)}
    if checked is not None: f[B.ST + "checked"] = {"size": 0, "at": iso(NOW - checked * 3600)}
    return f
def mark(f, name, h): f[B.ST + name] = {"size": 0, "at": iso(NOW - h * 3600)}; return f
v = lambda f: B.verdict(f, NOW)
ok("a fresh, checked copy passes", v(store())[0], v(store()))
ok("the very first copy passes before any re-read", v(store((1,), checked=None))[0], v(store((1,), checked=None)))
for n, f, say in [("no copy at all", {}, "no account backup"), ("the newest copy is 9 hours old", store((9, 15)), "9 hours old"), ("the copy is much smaller", store(state="review"), "smaller"), ("a new kind of record", store(state="incomplete"), "leave something out"),
                  ("a stored copy is damaged", mark(store(), cid(NOW - 14 * 3600) + ".damaged", 3), "damaged"), ("the copies stopped being re-read", store(checked=9), "re-read"), ("a copy with no contents", store(parts=False), "no contents"),
                  ("runs keep failing: the reason is said", mark(store((9,)), cid(NOW - 3600) + ".failed-kv_list", 1), "kv list")]:
    r = v(f); ok(n + ": reported", r[0] is False and say in r[1], r)
ok("damage found on a copy that is gone since is not repeated", v(mark(store(), "20260101T000000Z-0a1b2c3d.damaged", 3))[0])
tmp = os.path.join(tempfile.mkdtemp(), "r.json"); os.environ.pop("ACCOUNTS_BACKUP_ON", None); B.main(tmp, fetch=lambda: 1 / 0); ok("switched off: nothing is asked or written", not os.path.exists(tmp))
os.environ["ACCOUNTS_BACKUP_ON"] = "1"
def down(): raise OSError("https://secret-address")
B.main(tmp, fetch=down, sleep=lambda s: None); r = json.load(open(tmp)); ok("no answer from the server: reported, without its words", r["ok"] is False and "secret" not in r["detail"], r)
src = open(os.environ.get("WATCHDOG", os.path.join(ROOT, "tools", "watchdog.py")), encoding="utf-8").read(); ns = {}; exec(compile(src[:src.index("checks, repairs = [], []")], "head", "exec"), ns); f = ns["accounts_backup"]
ok("watchdog: switched off, no line", f(tmp, on="0") is None); ok("watchdog: a failed check is a failed line", f(tmp, on="1")[0] is False)
json.dump({"ok": True, "detail": "fine", "at": time.time()}, open(tmp, "w")); ok("watchdog: a pass is a pass", f(tmp, on="1") == (True, "fine"))
ok("watchdog: an old result is a failure", f(tmp, on="1", now=time.time() + 7200)[0] is False); os.remove(tmp); ok("watchdog: no result is a failure", f(tmp, on="1")[0] is False)
g = ns["backup_reminder"]; put = lambda **k: json.dump({"detail": "x", "at": NOW, **k}, open(tmp, "w"))
put(ok=False, good=NOW - 20 * 3600); ok("a reminder: none on the first day", g(tmp, NOW) is None, g(tmp, NOW))
put(ok=False, good=NOW - 30 * 3600); a = g(tmp, NOW); ok("  one name for the second day", a == "Accounts backup, day 2" and g(tmp, NOW + 3600) == a, a); ok("  another for the third", g(tmp, NOW + 86400) == "Accounts backup, day 3")
put(ok=True, good=NOW - 90 * 86400); ok("  none while all is well", g(tmp, NOW) is None); put(ok=False, good=None); ok("  none without a date", g(tmp, NOW) is None)
ok("the last good copy is found by its mark", B.last_good(mark(store((30, 40)), cid(NOW - 3600) + ".failed-kv_get", 1)) == NOW - 30 * 3600); ok("  with none, the first failure", B.last_good(mark(mark({}, "a.failed-x", 9), "b.failed-x", 3)) == NOW - 9 * 3600)
ok("the reminder is a line of its own, so the outside monitor still finds the check by its name", 'check("Accounts backup", *_ab)' in src and "check(backup_reminder(), False" in src)
y = open(os.path.join(ROOT, ".github/workflows/watchdog.yml")).read(); ok("the pump's key reaches one step of the watchdog", y.count("secrets.INBOX_PULL_KEY") == 1 and y.count("ACCOUNTS_BACKUP_ON: ") == 1)
w = open(os.path.join(ROOT, "worker/src/index.js")).read(); ok("the server's /store still can't open or replace a backup", r"const STORE_KEY = /^(archive|public)\/" in w and B.V1.startswith("accounts-backup/"))
print("%d failed" % fails); sys.exit(1 if fails else 0)
