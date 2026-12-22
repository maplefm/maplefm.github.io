"""The accounts backup's outside check (tools/backupwatch.py and its line in tools/watchdog.py). Offline, made-up names.
Run: python3 tests/backup-watch.py"""
import json, os, subprocess, sys, tempfile, time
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
ok("  with only incomplete copies, the first of them", B.last_good(mark(mark({}, cid(NOW - 50 * 3600) + ".incomplete", 50), cid(NOW - 44 * 3600) + ".incomplete", 44)) == NOW - 50 * 3600 and B.last_good(mark({}, "a.review", 30)) == NOW - 30 * 3600)
B.main(tmp, fetch=lambda: (lambda T: {B.V1 + cid(T - 3600) + "/manifest.json": {"size": 9, "at": iso(T - 3600)}, B.V1 + cid(T - 3600) + "/part-0001": {"size": 9, "at": iso(T - 3600)}, B.ST + cid(T - 3600) + ".incomplete": {"size": 0, "at": iso(T - 3600)}, B.ST + cid(T - 60 * 3600) + ".incomplete": {"size": 0, "at": iso(T - 60 * 3600)}})(int(time.time())))
ok("  and the reminder comes though no copy was ever complete", g(tmp, time.time()) == "Accounts backup, day 3", [g(tmp, time.time()), open(tmp).read()])
ok("the reminder is a line of its own, so the outside monitor still finds the check by its name", 'check("Accounts backup", *_ab)' in src and "check(backup_reminder(), False" in src)
r = v(mark(store(state="incomplete"), cid(NOW - 2 * 3600) + ".left-3-1", 2)); ok("an incomplete copy: the alert says how much is missing", not r[0] and "3 records, 1 whole tables" in r[1], r)
r = v(mark(store(state="review"), cid(NOW - 2 * 3600) + ".left-3-0", 2)); ok("  also when it is much smaller as well", not r[0] and "smaller" in r[1] and "3 records" in r[1], r)
ok("  and a mark that something is missing outweighs an ok", not v(mark(store(), cid(NOW - 2 * 3600) + ".left-1-0", 2))[0]); ok("  what an older copy lacked is no alarm now", v(mark(store(), cid(NOW - 8 * 3600) + ".left-1-0", 8))[0])
L = lambda state="ok", h=2, run="ok", **k: {"state": run, "last_copy": {"at": NOW - h * 3600, "state": state, "accounts": 60, "records": 400, **k}, "last_check": {"at": NOW, "damaged": 0}}
w = lambda x, *a: B.ready(x, NOW, *a)[0]
ok("release gate: a fresh complete backup passes, also in the first version's words", w(L()) and w(L(run="checked", complete=True, unread=0, left_out={"records": 0, "tables": 0})))
for n, x in [("incomplete", L("incomplete", complete=False, unread=1)), ("smaller than before", L("review")), ("called ok but lacking a record", L(unread=1)), ("called ok but lacking a table", L(left_out={"records": 0, "tables": 1})), ("called ok but not complete", L(complete=False)), ("7 hours old", L(h=7)), ("from the future", L(h=-1)), ("followed by a failed run", L(run="failed")), ("no copy", {"state": "failed", "last_copy": None}), ("an empty file", {}), ("a damaged stored copy", {**L(), "last_check": {"damaged": 1}})]: ok("  " + n + ": refused", not w(x), B.ready(x, NOW))
ok("  the limit can be set", w(L(h=7), 8) and not w(L(h=2), 1))
g = open(tmp + ".l", "w"); json.dump({**L(), "last_copy": {**L()["last_copy"], "at": time.time() - 60}}, g); g.close(); run = lambda *a: subprocess.run([sys.executable, os.path.join(ROOT, "tools", "backupwatch.py"), "--ready", tmp + ".l", *a], capture_output=True, text=True)
a, b = run(), run("0.001"); ok("  the command ends with 0 only when ready", a.returncode == 0 and a.stdout.startswith("READY") and b.returncode == 1 and b.stdout.startswith("NOT READY"), [a, b])
# the line for the daily copy outside Cloudflare
q = lambda read=0, now=NOW, on="1", last=None: ns["outside_copy"](read, on, tmp, now, last=last); put = lambda **k: json.dump({"detail": "x", "at": NOW, "busy": False, **k}, open(tmp, "w"))
put(ok=True); ok("copy outside Cloudflare: off, no line", q(on="0") is None); ok("  fine is fine, and GitHub answered now", q(5) == (True, "x", NOW))
put(ok=False); ok("  a real fault tells at once", q(NOW - 60)[0] is False)
put(ok=False, busy=True); ok("  GitHub not answering waits", q(NOW - 5 * 3600)[0] is True and q(NOW - 5 * 3600)[2] == NOW - 5 * 3600 and q()[0] is True); r = q(NOW - 7 * 3600); ok("    for 6 hours", r[0] is False and "7 hours" in r[1] and r[2] == NOW - 7 * 3600, r)
H, F = NOW - 5 * 3600, {"ok": False, "detail": "1 is gone"}; r = q(H, last=F); ok("    and a known fault stays meanwhile: no false all-clear", r == (False, "1 is gone", H), r); ok("    a known good one too", q(H, last={"ok": True, "detail": "y"})[0] is True); ok("    longer than that it is told as such", "7 hours" in q(NOW - 7 * 3600, last=F)[1])
put(ok=True); ok("  an answer replaces what was known", q(H, last=F) == (True, "x", NOW)); ok("    the last status is what it gets", 'c.get("name") == "Accounts backup elsewhere"' in src and "last=_last)" in src)
ok("  a daily run that failed is told, once it is switched on", 'if os.environ.get("ACCOUNTS_OUTSIDE_ON") == "1": EVERY["accounts-outside.yml"] = 34' in src)
put(ok=True, at=NOW - 4000); ok("  an old result is a failure", q()[0] is False); os.remove(tmp); r = q(); ok("  none too, and it says which check", r[0] is False and "outside Cloudflare" in r[1], r)
ok("  when GitHub last answered is kept in the status", '"outside_read": int(outside_read)' in src and "outside_copy(outside_read," in src)
y = open(os.path.join(ROOT, ".github/workflows/watchdog.yml")).read(); ok("the pump's key reaches one step of the watchdog", y.count("secrets.INBOX_PULL_KEY") == 1 and y.count("ACCOUNTS_BACKUP_ON: ") == 1); ok("the look at the copy outside Cloudflare can't hold the watchdog", "timeout 60 python3 /tmp/backupoutside.py check" in y)
w = open(os.path.join(ROOT, "worker/src/index.js")).read(); ok("the server's /store can't replace a backup", r"const STORE_KEY = /^(archive|public)\/" in w and 'req.method === "GET" && SEALED_KEY.test(key)' in w and B.V1.startswith("accounts-backup/"))
print("%d failed" % fails); sys.exit(1 if fails else 0)
