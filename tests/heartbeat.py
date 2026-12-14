"""Tests for tools/heartbeat.py. A mock endpoint on 127.0.0.1 stands in for the monitoring provider. Nothing leaves
this machine, and no real ping address exists anywhere in this file.   python3 tests/heartbeat.py"""
import os, sys, json, time, tempfile, threading, subprocess, http.server
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import heartbeat as H
NOW = 1797242400
log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:300]))
    if not cond: fails.append(name)

class Mock(http.server.BaseHTTPRequestHandler):
    hits, mode, lock = [], "ok", threading.Lock()
    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0); body = self.rfile.read(n).decode("utf-8", "replace")
        with Mock.lock: Mock.hits.append((self.path, body))
        if Mock.mode == "slow": time.sleep(7)
        code = {"ok": 200, "slow": 200, "down": 503, "gone": 404}[Mock.mode]
        self.send_response(code); self.end_headers(); self.wfile.write(b"OK")
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Mock); threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:%d/ping/" % srv.server_address[1]
T = ("hc-ping.com", "127.0.0.1")
def env(**k): return {("HC_" + n.upper()): BASE + v for n, v in k.items()}
def reset(mode="ok"):
    Mock.hits.clear(); Mock.mode = mode
def data(**files):
    d = tempfile.mkdtemp(prefix="hb")
    for n, v in files.items(): json.dump(v, open(os.path.join(d, n.replace("_", "-", 1) if n.startswith("summary") else n), "w"))
    return d
WD_OK = {"ok": True, "at": NOW - 120, "checks": [{"name": "Fresh prices", "ok": True}, {"name": "Pages", "ok": True}]}
WD_RED = {"ok": False, "at": NOW - 120, "checks": [{"name": "Fresh prices", "ok": False}, {"name": "Pages", "ok": True}]}
said = []
kw = dict(hosts=T, out=said.append, sleep=lambda s: None)

# 1. successful completed work: watchdog and platform are separate signals
reset(); d = data(**{"watchdog.json": WD_OK}); e = env(watchdog="aaaaaaaa-1111", platform="bbbbbbbb-2222")
ok("success: watchdog completed sends a success", H.report("watchdog", "watchdog", d, now=NOW, env=e, **kw) == ("ok", "sent") and Mock.hits[-1][0] == "/ping/aaaaaaaa-1111")
ok("success: platform healthy sends its own success to its own check", H.report("platform", "platform", d, now=NOW, env=e, **kw) == ("ok", "sent") and Mock.hits[-1][0] == "/ping/bbbbbbbb-2222")
# 2. the monitor ran but the platform is not healthy: watchdog success, platform FAIL
reset(); d = data(**{"watchdog.json": WD_RED})
r1 = H.report("watchdog", "watchdog", d, now=NOW, env=e, **kw); r2 = H.report("platform", "platform", d, now=NOW, env=e, **kw)
ok("failed outcome: the watchdog completing and the platform being unhealthy are told apart", r1 == ("ok", "sent") and r2 == ("bad", "sent") and [h[0] for h in Mock.hits] == ["/ping/aaaaaaaa-1111", "/ping/bbbbbbbb-2222/fail"], Mock.hits)
ok("failed outcome: the failure signal names what is failing", "Fresh prices" in Mock.hits[-1][1], Mock.hits[-1])
# 3. a job that starts but never finishes: only a start is sent, never a success
reset(); H.ping("watchdog", "start", env=e, rid="11111111-1111-1111-1111-111111111111", **kw)
ok("starts but never finishes: only the start signal exists, so the provider's grace time expires", [h[0] for h in Mock.hits] == ["/ping/aaaaaaaa-1111/start?rid=11111111-1111-1111-1111-111111111111"], Mock.hits)
# 4. stale underlying data
reset(); d = data(**{"watchdog.json": dict(WD_OK, at=NOW - 3 * 3600)})
ok("stale data: an old status file is a failure for 'watchdog completed'", H.report("watchdog", "watchdog", d, now=NOW, env=e, **kw) == ("bad", "sent") and Mock.hits[-1][0].endswith("/fail"))
reset(); r = H.report("platform", "platform", d, now=NOW, env=e, **kw)
ok("stale data: platform health cannot be judged from an old file, so nothing is sent at all", r == ("unknown", "withheld") and Mock.hits == [], (r, Mock.hits))
reset(); d = data(**{"summary-public.json": {"at": (NOW - 50 * 60) * 1000, "rows": [1]}}); e3 = env(prices="cccccccc-3333")
ok("stale data: prices 50 minutes old send a failure, never a success", H.report("prices", "prices", d, now=NOW, env=e3, **kw) == ("bad", "sent") and Mock.hits[-1][0].endswith("/fail"))
reset(); d = data(**{"summary-public.json": {"at": (NOW - 5 * 60) * 1000, "rows": []}})
ok("stale data: a fresh price file with no rows is a failure", H.report("prices", "prices", d, now=NOW, env=e3, **kw)[0] == "bad")
reset(); d = data(**{"summary-public.json": {"at": (NOW - 5 * 60) * 1000, "rows": [1, 2, 3]}})
ok("prices: fresh with rows is a success", H.report("prices", "prices", d, now=NOW, env=e3, **kw) == ("ok", "sent") and "3 rows" in Mock.hits[-1][1])
# scan backup
e4 = env(vault="dddddddd-4444"); reset()
d = data(**{"vault.json": {"day": "2026-12-13", "rows": 41234, "sha": "a" * 40}})
ok("scan backup: yesterday saved with rows and a checksum is a success", H.report("vault", "vault", d, now=NOW, env=e4, **kw) == ("ok", "sent"))
d = data(**{"vault.json": {"day": "2026-12-09", "rows": 41234, "sha": "a" * 40}})
ok("scan backup: newest saved day five days old is a failure", H.report("vault", "vault", d, now=NOW, env=e4, **kw)[0] == "bad")
d = data(**{"vault.json": {"day": "2026-12-13", "rows": 0, "sha": ""}})
ok("scan backup: a saved day with no rows is a failure", H.report("vault", "vault", d, now=NOW, env=e4, **kw)[0] == "bad")
reset(); d = data()
ok("scan backup: no status file means cannot verify, and nothing is sent", H.report("vault", "vault", d, now=NOW, env=e4, **kw) == ("unknown", "withheld") and Mock.hits == [])
# 5. network timeout, provider unavailable: never raises, bounded, reported
reset("slow"); d = data(**{"watchdog.json": WD_OK}); t0 = time.time()
H.TIMEOUT = 1; r = H.report("watchdog", "watchdog", d, now=NOW, env=e, **kw); H.TIMEOUT = 5
ok("timeout: reported as undelivered, bounded in time, no exception", r == ("ok", "undelivered") and time.time() - t0 < 6 and len(Mock.hits) == H.TRIES, (r, round(time.time() - t0, 1)))
time.sleep(0.2); reset("down")
ok("provider unavailable: undelivered after bounded tries", H.report("watchdog", "watchdog", d, now=NOW, env=e, **kw) == ("ok", "undelivered") and len(Mock.hits) == H.TRIES)
ok("provider unavailable: three times in a row, still no exception and no growth in tries", [H.report("watchdog", "watchdog", d, now=NOW, env=e, **kw)[1] for _ in range(3)] == ["undelivered"] * 3 and len(Mock.hits) == H.TRIES * 4)
reset("ok")
ok("recovery after failure: the next success is delivered", H.report("watchdog", "watchdog", d, now=NOW, env=e, **kw) == ("ok", "sent"))
# 6. incorrect endpoint configuration
reset("gone")
ok("wrong check address: the provider answers 404 and it is reported as misconfigured, once, no retry", H.report("watchdog", "watchdog", d, now=NOW, env=e, **kw) == ("ok", "misconfigured") and len(Mock.hits) == 1)
reset()
for label, bad in (("not https", "http://hc-ping.com/aaaaaaaa-1111"), ("another host", "https://evil.example/aaaaaaaa-1111"), ("junk", "hello"), ("query string", "https://hc-ping.com/aaaaaaaa?x=1")):
    ok(f"wrong secret ({label}): misconfigured, nothing sent anywhere", H.ping("watchdog", env={"HC_WATCHDOG": bad}, **kw) == "misconfigured" and Mock.hits == [])
# 7. missing credentials: inactive, said out loud, never healthy
reset(); said.clear()
r = H.report("watchdog", "watchdog", d, now=NOW, env={}, **kw)
ok("unconfigured: reported INACTIVE, nothing sent", r == ("ok", "inactive") and Mock.hits == [] and any("INACTIVE" in s for s in said), (r, said))
ok("unconfigured: 'inactive' is its own state and is not among the delivered ones", "inactive" in H.STATES and r[1] != "sent")
r = H.report("vault", "vault", data(), now=NOW, env={}, **kw)
ok("unconfigured and unverifiable: still inactive, never 'sent'", r == ("unknown", "inactive"))
# 8. failure to persist a successful result
reset()
ok("not saved: work that was done but not saved sends a failure, not a success", H.report("watchdog", "watchdog", d, now=NOW, env=e, saved=False, **kw) == ("bad", "sent") and Mock.hits[-1][0].endswith("/fail") and "could not be saved" in Mock.hits[-1][1])
# 9. repeated success signals and concurrent execution
reset(); [H.report("watchdog", "watchdog", d, now=NOW, env=e, **kw) for _ in range(4)]
ok("repeated success: each is a plain idempotent ping", len(Mock.hits) == 4 and {h[0] for h in Mock.hits} == {"/ping/aaaaaaaa-1111"})
reset(); res = []
th = [threading.Thread(target=lambda: res.append(H.report("watchdog", "watchdog", d, now=NOW, env=e, **kw))) for _ in range(8)]
[t.start() for t in th]; [t.join() for t in th]
ok("concurrent: eight at once all deliver, none raise", res == [("ok", "sent")] * 8 and len(Mock.hits) == 8, res)
# 10. it must never break the job, and never show the address
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "heartbeat.py"), "watchdog", "--verify", "watchdog", "--dir", "/nonexistent"], capture_output=True, text=True, env={"PATH": os.environ["PATH"]})
ok("command line: unconfigured and unverifiable still exits 0", r.returncode == 0 and "WITHHELD" in r.stdout, (r.returncode, r.stdout))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "heartbeat.py"), "prices", "--verify", "prices", "--dir", d], capture_output=True, text=True, env={"PATH": os.environ["PATH"], "HC_PRICES": "https://hc-ping.com/zzzzzzzz-secret-part"})
ok("command line: the address is never printed", "zzzzzzzz" not in r.stdout + r.stderr and r.returncode == 0, r.stdout)
ok("no output line ever contains an address", not any("127.0.0.1" in s or "/ping/" in s for s in said), [s for s in said if "/ping/" in s][:1])
src = open(os.path.join(ROOT, "tools", "heartbeat.py")).read()
ok("no address is written in the code", "hc-ping.com/" not in src and "uuid" in src)
ok("the note sent with a ping is capped", len(("x" * 5000)[:900]) == 900 and "[:900]" in src)

# the scan backup's status, and the wiring (prepared; every signal is inactive until its secret exists)
import scanvault as SV
d2 = tempfile.mkdtemp(prefix="hbv"); vp = os.path.join(d2, "v", "vault.json")
st = SV.status({"2026-12-12": {"rows": 5, "sold": 1, "bytes": 9, "sha1": "b" * 40, "at": 1}, "2026-12-13": {"rows": 41234, "sold": 7, "bytes": 99, "sha1": "a" * 40, "at": NOW - 3600}}, vp)
ok("scan backup status: the newest saved day with its rows and checksum, nothing else", st == {"day": "2026-12-13", "rows": 41234, "sha": "a" * 40, "at": NOW - 3600, "days": 2} and json.load(open(vp)) == st, st)
ok("scan backup status: what it writes is what the heartbeat verifies", H.verify("vault", os.path.dirname(vp), NOW)[0] == "ok")
ok("scan backup status: no path or nothing saved writes nothing", SV.status({}, vp + "x") is None and SV.status({"2026-12-13": {}}, None) is None and not os.path.exists(vp + "x"))
W = {n: open(os.path.join(ROOT, ".github", "workflows", n + ".yml")).read() for n in ("watchdog", "scanvault", "pump")}
def stepof(text, name):
    i = text.index(name); j = text.find("\n      - ", i); return text[i:len(text) if j < 0 else j]
for n, name in (("watchdog", "- name: Outside heartbeat"), ("scanvault", "- name: Outside heartbeat")):
    stp = stepof(W[n], name)
    ok(f"wiring {n}: runs whatever happened before it, and can never fail the job", "if: always()" in stp and "continue-on-error: true" in stp, stp)
    ok(f"wiring {n}: the address comes only from a secret", "secrets.HC_" in stp and "hc-ping.com" not in W[n] and "http" not in stp)
ok("wiring watchdog: completed and platform health are two separate signals", "heartbeat.py watchdog --verify watchdog" in W["watchdog"] and "heartbeat.py platform --verify platform" in W["watchdog"])
ok("wiring scanvault: the signal follows the status the backup itself wrote after its read-back", "VAULT_STATUS=/tmp/vault/vault.json python3 tools/scanvault.py" in W["scanvault"] and "--verify vault --dir /tmp/vault" in W["scanvault"])
ok("wiring pump: at most one price signal per five minutes, only for a copy that was published, never able to stop the pump",
   "lasthb" in W["pump"] and "-ge 300" in W["pump"] and "--require-saved || true" in W["pump"] and "RESULT_SAVED=$saved" in W["pump"])
ok("wiring: four first checks, each with its own secret name", all(k in "".join(W.values()) for k in ("HC_WATCHDOG", "HC_PLATFORM", "HC_PRICES", "HC_VAULT")))

srv.shutdown()
print("\n".join(log)); print(f"{len(log) - len(fails)} of {len(log)} passed")
sys.exit(1 if fails else 0)
