"""Workflow integration tests for outside monitoring (Dec 16 2026).

tests/heartbeat.py proves the script. This file proves the WIRING: it parses the job files as GitHub would, works out
the environment each monitoring step really receives for a given set of repository secrets, runs the step's own shell
lines in a sandbox, and watches what reaches a mock provider on 127.0.0.1. Nothing leaves this machine. Every key and
address here is made up.   python3 tests/heartbeat_workflows.py [--list]"""
import os, sys, re, json, time, stat, shutil, tempfile, threading, subprocess, http.server
import yaml
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY = sys.executable
KEY = "SYNTHkey0123456789abcdefWIRING"            # a made-up project ping key, the shape the script accepts
log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:400]))
    if not cond: fails.append(name)

# ---- a mock provider that also keeps each check's state the way a dead man's switch does ------------------------------
class Provider(http.server.BaseHTTPRequestHandler):
    hits, mode, lock, clock = [], "ok", threading.Lock(), [0.0]
    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0); body = self.rfile.read(n).decode("utf-8", "replace")
        code = {"ok": 200, "down": 503, "gone": 404, "conflict": 409}[Provider.mode]
        with Provider.lock: Provider.hits.append({"path": self.path, "body": body, "code": code, "t": Provider.clock[0]})
        self.send_response(code); self.end_headers(); self.wfile.write(b"OK")
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Provider); threading.Thread(target=srv.serve_forever, daemon=True).start()
PORT = srv.server_address[1]
def reset(mode="ok"):
    Provider.hits.clear(); Provider.mode = mode
def parse(path):
    """/<key>/<slug>[/fail|/start]?create=1  or  /ping/<uuid>[/fail]  ->  (key, slug, signal, created)"""
    p, _, q = path.partition("?"); parts = p.strip("/").split("/")
    sig = "success"
    if parts[-1] in ("fail", "start"): sig = parts.pop()
    return parts[0], parts[1] if len(parts) > 1 else "", sig, "create=1" in q
def state(slug, now, period, grace):
    """What the provider would show for one check: new, up or down."""
    mine = [h for h in Provider.hits if h["code"] == 200 and parse(h["path"])[1] == slug and parse(h["path"])[2] != "start"]
    if not mine: return "new"
    last = mine[-1]
    if parse(last["path"])[2] == "fail": return "down"
    return "down" if now > last["t"] + period + grace else "up"

# ---- reading a job file the way GitHub does ---------------------------------------------------------------------------
WF = {"pump": ".github/workflows/pump.yml", "watchdog": ".github/workflows/watchdog.yml", "scanvault": ".github/workflows/scanvault.yml", "selftest": "tools/monitor-selftest.proposed.yml"}
DOC = {k: yaml.safe_load(open(os.path.join(ROOT, v))) for k, v in WF.items()}
TXT = {k: open(os.path.join(ROOT, v)).read() for k, v in WF.items()}
def hb_steps(name):
    out = []
    for jn, job in (DOC[name].get("jobs") or {}).items():
        for st in job.get("steps") or []:
            if "heartbeat.py" in str(st.get("run") or ""): out.append((jn, job, st))
    return out
def subst(v, secrets, inputs):
    v = re.sub(r"\$\{\{\s*secrets\.([A-Z0-9_]+)\s*\}\}", lambda m: secrets.get(m.group(1), ""), str(v))      # an unset secret is an empty string
    return re.sub(r"\$\{\{\s*inputs\.([a-z_]+)\s*\}\}", lambda m: inputs.get(m.group(1), ""), v)
def step_env(name, job, st, secrets, inputs=None):
    """Workflow env, then job env, then step env, later ones winning: what the step's shell starts with."""
    e = {}
    for src in (DOC[name].get("env"), job.get("env"), st.get("env")):
        for k, v in (src or {}).items(): e[k] = subst(v, secrets, inputs or {})
    return e

# ---- running a step's own shell lines in a sandbox --------------------------------------------------------------------
SHIM = r'''
import sys, os, importlib.util
a = sys.argv[1:]
if not a or not a[0].endswith("heartbeat.py"): os.execv(REALPY, [REALPY] + a)
spec = importlib.util.spec_from_file_location("heartbeat", a[0]); H = importlib.util.module_from_spec(spec); spec.loader.exec_module(H)
hosts = ("hc-ping.com", "127.0.0.1", "127.0.0.1:%d" % PORT) if PORT else ("127.0.0.1:1",)
b = a[1:]
if hasattr(H, "main"): sys.exit(H.main(b, hosts=hosts, sleep=lambda s: None))
# the script as it stood before Dec 16 had no main(): the same lines, with the test host handed in
if b[:1] == ["--selftest"] and len(b) == 2 and b[1] in H.TEST_CHECKS: H.selftest(b[1], hosts=hosts, sleep=lambda s: None); sys.exit(0)
if not b or b[0].startswith("--"): sys.exit(4)
d = b[b.index("--dir") + 1] if "--dir" in b else "data"
if "--start" in b: H.ping(b[0], "start", hosts=hosts); sys.exit(0)
kind = b[b.index("--verify") + 1]
saved = os.environ.get("RESULT_SAVED", "1") == "1" if "--require-saved" in b else True
H.report(b[0], kind, d, saved=saved, published=(b[b.index("--published") + 1] if "--published" in b else None), hosts=hosts, sleep=lambda s: None)
'''
def sandbox(provider_up=True):
    sb = tempfile.mkdtemp(prefix="hbwf"); binp = os.path.join(sb, "bin"); os.makedirs(binp)
    for d in ("tmp/main/tools", "tmp/pub", "tmp/vault", "work/data", "work/tools", "pub/data", "pubsrc"): os.makedirs(os.path.join(sb, d))
    for d in ("tmp/main/tools", "work/tools"): shutil.copy(os.path.join(ROOT, "tools", "heartbeat.py"), os.path.join(sb, d, "heartbeat.py"))
    open(os.path.join(sb, "shim.py"), "w").write("REALPY=%r\nPORT=%d\n" % (PY, PORT if provider_up else 0) + SHIM)
    sh = {"python3": '#!/bin/bash\nexec %s %s/shim.py "$@"\n' % (PY, sb),
          # git, as far as these steps use it: the tool and the published copy come from fixtures, a fetch succeeds
          "git": '#!/bin/bash\ncase "$*" in\n  "show FETCH_HEAD:tools/heartbeat.py") cat %s/work/tools/heartbeat.py;;\n  "show FETCH_HEAD:data/watchdog.json") cat %s/pubsrc/watchdog.json 2>/dev/null || exit 1;;\n  *"rev-parse HEAD") echo aaaa;;\n  *"rev-parse origin/live") [ "${SHIM_SAVED:-1}" = 1 ] && echo aaaa || echo bbbb;;\n  *) exit 0;;\nesac\n' % (sb, sb),
          "probe": '#!/bin/bash\nenv | grep -E "^HC_" | cut -d= -f1 | sort | tr "\\n" " " >> %s/probe.txt; echo >> %s/probe.txt\n' % (sb, sb)}
    for n, t in sh.items():
        p = os.path.join(binp, n); open(p, "w").write(t); os.chmod(p, os.stat(p).st_mode | stat.S_IEXEC)
    return sb
def run(script, env, sb, cwd="work", extra=None):
    script = script.replace("/tmp/", sb + "/tmp/")
    e = {"PATH": os.path.join(sb, "bin") + ":/usr/bin:/bin", "HOME": sb}; e.update(env); e.update(extra or {})
    r = subprocess.run(["bash", "-c", script], cwd=os.path.join(sb, cwd), env=e, capture_output=True, text=True, timeout=60)
    return r.returncode, r.stdout + r.stderr
def pump_script():
    """The key hand-off (if the job file has one), an unrelated child process, then the pump's own heartbeat lines."""
    st = hb_steps("pump")[0][2]["run"].split("\n")
    pre = ""
    if any("heartbeat-key:begin" in l for l in st):
        i = next(k for k, l in enumerate(st) if "heartbeat-key:begin" in l); j = next(k for k, l in enumerate(st) if "heartbeat-key:end" in l)
        pre = "\n".join(st[i:j + 1])
    i = next(k for k, l in enumerate(st) if "lasthb ))" in l and "-ge 300" in l); j = next(k for k in range(i, len(st)) if st[k].strip() == "fi")
    return 'PUB="$SB_PUB"; now=1000; lasthb=0\n' + pre + "\nprobe\n" + "\n".join(st[i:j + 1]) + "\nprobe\n"
def write(sb, rel, obj, age_s=0):
    p = os.path.join(sb, rel); json.dump(obj, open(p, "w"))
    if age_s: os.utime(p, (time.time() - age_s, time.time() - age_s))
NOWS = time.time()
WD_OK = {"ok": True, "at": NOWS - 120, "checks": [{"name": "Fresh prices", "ok": True}, {"name": "Pages", "ok": True}]}
WD_RED = {"ok": False, "at": NOWS - 120, "checks": [{"name": "Fresh prices", "ok": False}, {"name": "Pages", "ok": True}]}
PRICES = {"at": int((NOWS - 60) * 1000), "rows": [[1, 2, 3]]}
VAULT = {"day": time.strftime("%Y-%m-%d", time.gmtime(NOWS)), "rows": 1200, "sha": "ab" * 20}
def fixtures(sb, wd=WD_OK, pub=WD_OK, prices=PRICES, vault=VAULT):
    if wd is not None: write(sb, "work/data/watchdog.json", wd)
    if pub is not None: write(sb, "pubsrc/watchdog.json", pub)
    if prices is not None: write(sb, "pub/data/summary-public.json", prices)
    if vault is not None: write(sb, "tmp/vault/vault.json", vault)
def all_four(secrets, provider_up=True, mode="ok", **fx):
    """Runs the monitoring lines of the three production job files as their steps would, with these repository secrets.
    Returns (signals seen by the provider, everything the steps printed, the sandbox)."""
    reset(mode); sb = sandbox(provider_up); fixtures(sb, **fx); out = ""
    jn, job, st = hb_steps("pump")[0]
    rc, o = run(pump_script(), step_env("pump", job, st, secrets), sb, extra={"SB_PUB": os.path.join(sb, "pub"), "SHIM_SAVED": fx.get("saved", "1") if isinstance(fx.get("saved"), str) else "1"}); out += o
    for name in ("watchdog", "scanvault"):
        jn, job, st = hb_steps(name)[0]
        rc2, o = run(st["run"], step_env(name, job, st, secrets), sb); out += o; rc = rc or rc2
    return [parse(h["path"]) + (h["code"],) for h in Provider.hits], out, sb, rc
def slugs(sig, signal="success"): return sorted(s[1] for s in sig if s[2] == signal)
IND = {"HC_PRICES": "http://127.0.0.1:%d/ping/ind-prices-0001" % PORT, "HC_WATCHDOG": "http://127.0.0.1:%d/ping/ind-watchdog-0002" % PORT,
       "HC_PLATFORM": "http://127.0.0.1:%d/ping/ind-platform-0003" % PORT, "HC_VAULT": "http://127.0.0.1:%d/ping/ind-vault-0004" % PORT}
FOUR = ["clubfm-platform", "clubfm-prices", "clubfm-vault", "clubfm-watchdog"]

# ===== 1. only the shared key =========================================================================================
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY})
ok("1 shared key only: all four production checks send a success, by name", slugs(sig) == FOUR, (sig, out))
ok("1 shared key only: every signal carries the shared key and asks the provider to create the check", all(s[0] == KEY and s[3] for s in sig) and len(sig) == 4, sig)
ok("1 shared key only: the key is never printed", KEY not in out and "INACTIVE" not in out, out)
ok("1 shared key only: no step fails", rc == 0, out)

# ===== 2. only the four individual addresses ===========================================================================
sig, out, sb, rc = all_four(dict(IND))
ok("2 individual keys only: each check goes to its own address", sorted(s[1] for s in sig) == ["ind-platform-0003", "ind-prices-0001", "ind-vault-0004", "ind-watchdog-0002"] and all(s[0] == "ping" for s in sig), (sig, out))
ok("2 individual keys only: nothing is sent by name and nothing is created", not any(s[3] for s in sig) and not any("clubfm-" in s[1] for s in sig), sig)
ok("2 individual keys only: no address is printed", not any(v.split("/ping/")[1] in out for v in IND.values()), out)

# ===== 3. shared key plus one individual override ======================================================================
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY, "HC_VAULT": IND["HC_VAULT"]})
ok("3 shared key with an override: the overridden check uses its own address", ("ping", "ind-vault-0004", "success", False, 200) in sig, sig)
ok("3 shared key with an override: the other three still go by name", slugs([s for s in sig if s[0] == KEY]) == ["clubfm-platform", "clubfm-prices", "clubfm-watchdog"] and len(sig) == 4, sig)

# ===== 4. nothing configured ===========================================================================================
sig, out, sb, rc = all_four({})
ok("4 no configuration: nothing is sent", sig == [], sig)
ok("4 no configuration: all four say INACTIVE, none says sent", out.count("INACTIVE") == 4 and "sent" not in out, out)
ok("4 no configuration: no step fails", rc == 0, out)

# ===== 5. an invalid shared key ========================================================================================
for bad in ("short", "has spaces in it 0123456789", "https://hc-ping.com/" + KEY):
    sig, out, sb, rc = all_four({"HC_PING_KEY": bad})
    ok("5 invalid shared key %r: nothing is sent, all four say MISCONFIGURED" % bad[:12], sig == [] and out.count("MISCONFIGURED") == 4 and rc == 0, (sig, out))
    ok("5 invalid shared key %r: the bad value is not printed" % bad[:12], bad not in out, out)

# ===== 6. the old individual secrets are gone, the shared key is valid =================================================
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY, "HC_PRICES": "", "HC_WATCHDOG": "", "HC_PLATFORM": "", "HC_VAULT": ""})
ok("6 legacy secrets missing or empty: the shared key alone still reaches all four", slugs(sig) == FOUR, (sig, out))

# ===== 7. each of the four responsibilities, from its own job file =====================================================
for name, want in (("pump", ["clubfm-prices"]), ("watchdog", ["clubfm-platform", "clubfm-watchdog"]), ("scanvault", ["clubfm-vault"])):
    steps = hb_steps(name)
    ok("7 %s: exactly one step runs the monitoring script" % name, len(steps) == 1, [s[2].get("name") for s in steps])
    jn, job, st = steps[0]; e = step_env(name, job, st, {"HC_PING_KEY": KEY})
    ok("7 %s: with only the shared key in the repository, that step's environment holds it" % name, e.get("HC_PING_KEY") == KEY, sorted(k for k in e if k.startswith("HC_")))
    reset(); sb = sandbox(); fixtures(sb)
    rc, o = run(pump_script() if name == "pump" else st["run"], e, sb, extra={"SB_PUB": os.path.join(sb, "pub")})
    ok("7 %s: its own shell lines deliver %s" % (name, " and ".join(want)), slugs([parse(h["path"]) for h in Provider.hits]) == want, (Provider.hits, o))

# ===== 8. the alarm test, with only the shared key =====================================================================
jn, job, st = hb_steps("selftest")[0]
for which, slug, signal in (("ok", "clubfm-test-ok", "success"), ("fail", "clubfm-test-fail", "fail"), ("ok-fail", "clubfm-test-fail", "success"), ("silent", "clubfm-test-silent", "success")):
    reset(); sb = sandbox(); e = step_env("selftest", job, st, {"HC_PING_KEY": KEY}, {"which": which})
    rc, o = run(subst(st["run"], {}, {"which": which}), e, sb)
    got = [parse(h["path"]) for h in Provider.hits]
    ok("8 alarm test %s: one %s signal to %s and nothing else" % (which, signal, slug), got == [(KEY, slug, signal, True)], (got, o))
    ok("8 alarm test %s: it cannot reach a production check" % which, not any(g[1] in FOUR for g in got) and KEY not in o)
reset(); sb = sandbox(); rc, o = run(subst(st["run"], {}, {"which": "prices"}), step_env("selftest", job, st, {"HC_PING_KEY": KEY}, {"which": "prices"}), sb)
ok("8 alarm test: a production check's name is refused", Provider.hits == [], Provider.hits)
ok("8 alarm test: the job file can only be started by hand and holds no production secret name", list((DOC["selftest"].get(True) or DOC["selftest"].get("on")).keys()) == ["workflow_dispatch"] and not re.search(r"HC_(PRICES|WATCHDOG|PLATFORM|VAULT)", TXT["selftest"]))

# ===== 9. the provider cannot be reached ===============================================================================
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, provider_up=False)
ok("9 provider unreachable: every check says UNDELIVERED and no step fails", out.count("UNDELIVERED") == 4 and rc == 0 and KEY not in out, out)
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, mode="down")
ok("9 provider answering 503: tried, UNDELIVERED four times, no step fails, key not printed", out.count("UNDELIVERED") == 4 and rc == 0 and KEY not in out and len(sig) >= 4, (out, sig))

# ===== 10. the provider answers with an explicit refusal ===============================================================
for mode, code in (("gone", 404), ("conflict", 409)):
    sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, mode=mode)
    ok("10 provider answers %d: MISCONFIGURED four times, one try each, no step fails" % code, out.count("MISCONFIGURED") == 4 and len(sig) == 4 and rc == 0, (out, sig))
    ok("10 provider answers %d: never reported as sent" % code, "sent" not in out, out)

# ===== 11 and 12. a missed run, then recovery ==========================================================================
SCHED = {"clubfm-prices": (15 * 60, 15 * 60), "clubfm-watchdog": (60 * 60, 45 * 60), "clubfm-platform": (60 * 60, 45 * 60), "clubfm-vault": (24 * 3600, 12 * 3600)}   # (period, grace) proposed in the commissioning guide
Provider.clock[0] = 0.0
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY})
ok("11 missed run: right after a good run all four are up", all(state(s, 60, *SCHED[s]) == "up" for s in FOUR), [(s, state(s, 60, *SCHED[s])) for s in FOUR])
for s in FOUR:
    per, gr = SCHED[s]
    ok("11 missed run: %s is still up one second before its deadline and down one second after, with no further signal" % s, state(s, per + gr - 1, per, gr) == "up" and state(s, per + gr + 1, per, gr) == "down")
ok("11 missed run: a check that has never signalled shows as new, never as up", state("clubfm-never-created", 10, 60, 60) == "new")
keep = list(Provider.hits)
Provider.clock[0] = 40 * 3600.0                      # every deadline has passed; now the jobs run again
sig2, out, sb, rc = all_four({"HC_PING_KEY": KEY}); Provider.hits[:0] = keep
ok("12 recovery: one good run brings all four back up", all(state(s, 40 * 3600 + 60, *SCHED[s]) == "up" for s in FOUR), [(s, state(s, 40 * 3600 + 60, *SCHED[s])) for s in FOUR])
Provider.clock[0] = 0.0
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, wd=WD_RED, pub=WD_RED)
ok("12 recovery: a red site sends the failure signal for platform and it shows down", ("clubfm-platform" in slugs(sig, "fail")) and state("clubfm-platform", 60, *SCHED["clubfm-platform"]) == "down", sig)
keep = list(Provider.hits); Provider.clock[0] = 600.0
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}); Provider.hits[:0] = keep
ok("12 recovery: the next healthy run clears it", state("clubfm-platform", 660, *SCHED["clubfm-platform"]) == "up", sig)

# ===== 13. a result that a later run has already superseded ============================================================
newer = dict(WD_OK, at=NOWS - 30); older = dict(WD_OK, at=NOWS - 600)
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, wd=older, pub=newer)
ok("13 superseded: the older run sends no platform success", "clubfm-platform" not in slugs(sig) and "WITHHELD" in out, (sig, out))
ok("13 superseded: it still reports that the check itself completed", "clubfm-watchdog" in slugs(sig), sig)

# ===== 14. the work ran but the business outcome failed ================================================================
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, wd=WD_RED, pub=WD_RED)
ok("14 failed outcome: a red site is a failure signal for platform, never a success", "clubfm-platform" in slugs(sig, "fail") and "clubfm-platform" not in slugs(sig), sig)
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, vault=dict(VAULT, rows=0))
ok("14 failed outcome: a backup that saved no rows is a failure signal for vault", "clubfm-vault" in slugs(sig, "fail") and "clubfm-vault" not in slugs(sig), sig)
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, prices=dict(PRICES, rows=[]))
ok("14 failed outcome: a price file with no rows is a failure signal for prices", "clubfm-prices" in slugs(sig, "fail"), sig)
reset(); sb = sandbox(); fixtures(sb); jn, job, st = hb_steps("pump")[0]
rc, o = run(pump_script(), step_env("pump", job, st, {"HC_PING_KEY": KEY}), sb, extra={"SB_PUB": os.path.join(sb, "pub"), "SHIM_SAVED": "0"})
got = [parse(h["path"]) for h in Provider.hits]
ok("14 failed outcome: prices built but not published is a failure signal, never a success", slugs(got, "fail") == ["clubfm-prices"] and slugs(got) == [], (got, o))

# ===== 15. the published evidence is missing or stale ==================================================================
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, prices=dict(PRICES, at=int((NOWS - 3 * 3600) * 1000)))
ok("15 stale evidence: three-hour-old prices are a failure signal, not a success", "clubfm-prices" in slugs(sig, "fail") and "clubfm-prices" not in slugs(sig), sig)
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, prices=None)
ok("15 missing evidence: no price file means no signal at all for prices", not any(s[1] == "clubfm-prices" for s in sig) and "WITHHELD" in out, (sig, out))
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, pub=None)
ok("15 missing evidence: when the published copy cannot be read, the platform success is withheld", "clubfm-platform" not in slugs(sig), (sig, out))
sig, out, sb, rc = all_four({"HC_PING_KEY": KEY}, wd=dict(WD_OK, at=NOWS - 3 * 3600), pub=dict(WD_OK, at=NOWS - 3 * 3600))
ok("15 stale evidence: a three-hour-old status file sends no platform success and a failure for the watchdog check", "clubfm-platform" not in slugs(sig) and "clubfm-watchdog" in slugs(sig, "fail"), sig)
reset(); sb = sandbox(); fixtures(sb, vault=None); write(sb, "tmp/vault/vault.json", VAULT, age_s=7200); jn, job, st = hb_steps("scanvault")[0]
rc, o = run(st["run"], step_env("scanvault", job, st, {"HC_PING_KEY": KEY}), sb)
ok("15 stale evidence: a backup status file left over from an earlier run sends nothing", Provider.hits == [] and "WITHHELD" in o, (Provider.hits, o))

# ===== who can see the key ==============================================================================================
for name in ("pump", "watchdog", "scanvault", "selftest"):
    d = DOC[name]
    ok("exposure %s: no monitoring secret at workflow level" % name, not any(k.startswith("HC_") for k in (d.get("env") or {})), list((d.get("env") or {}).keys()))
    for jn, job in d["jobs"].items():
        ok("exposure %s/%s: no monitoring secret at job level" % (name, jn), not any(k.startswith("HC_") for k in (job.get("env") or {})))
        for st in job.get("steps") or []:
            has = [k for k in (st.get("env") or {}) if k.startswith("HC_")]
            if has: ok("exposure %s: only the step that runs the monitoring script is handed a monitoring secret (%s)" % (name, st.get("name")), "heartbeat.py" in str(st.get("run")), has)
for name in ("watchdog", "scanvault", "selftest"):
    st = hb_steps(name)[0][2]; progs = set(re.findall(r"(?:^|[;&|]\s*|\n\s*)(python3|node|curl|gh|pip|npm|wget)\b[^\n]*", st["run"])); targets = re.findall(r"python3 (\S+)", st["run"])
    ok("exposure %s: the step holding the key runs the monitoring script and nothing else that could read it" % name, progs <= {"python3"} and all(t.endswith("heartbeat.py") for t in targets), (progs, targets))
runp = hb_steps("pump")[0][2]["run"]; lines = [l for l in runp.split("\n") if l.strip() and not l.strip().startswith("#")]
ok("exposure pump: the first thing the long step does is take the key out of the environment", "heartbeat-key:begin" in runp and lines[0].strip().startswith("hb_") and "unset HC_PING_KEY HC_PRICES" in "\n".join(lines[:3]), lines[:3])
ok("exposure pump: the key is handed back only on the line that runs the monitoring script", all("heartbeat.py" in l for l in runp.split("\n") if re.search(r"HC_(PING_KEY|PRICES)=", l) and "hb_" in l and "unset" not in l and not l.strip().startswith("hb_")) and len([l for l in runp.split("\n") if 'HC_PING_KEY="$hb_key"' in l]) == 1)
reset(); sb = sandbox(); fixtures(sb); jn, job, st = hb_steps("pump")[0]
rc, o = run(pump_script(), step_env("pump", job, st, {"HC_PING_KEY": KEY, "HC_PRICES": IND["HC_PRICES"]}), sb, extra={"SB_PUB": os.path.join(sb, "pub")})
probe = open(os.path.join(sb, "probe.txt")).read().split("\n") if os.path.exists(os.path.join(sb, "probe.txt")) else ["missing"]
ok("exposure pump: an unrelated program started by the same step sees no monitoring secret, before or after the signal", probe[:2] == ["", ""], probe)
ok("exposure pump: and the monitoring script still received its secret", len(Provider.hits) == 1, Provider.hits)
ok("source: the pump takes the script from its copy of main, the watchdog from the fetched main, the backup from its checkout", "/tmp/main/tools/heartbeat.py" in TXT["pump"] and "git show FETCH_HEAD:tools/heartbeat.py" in TXT["watchdog"] and "python3 tools/heartbeat.py vault" in TXT["scanvault"])
ok("no address or key is written in any job file", not re.search(r"hc-ping\.com|healthchecks\.io", "".join(TXT.values())) and KEY not in "".join(TXT.values()))

print("\n".join(log)); print("\n%d checks, %d failed" % (len(log), len(fails)))
sys.exit(1 if fails else 0)
