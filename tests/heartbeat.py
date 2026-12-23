"""tools/heartbeat.py, tools/heartbeat_setup.py and the job files, against a stand-in for the outside monitor on this machine.
The stand-in follows the monitor's published rules: a check is new until its first signal; it goes down on a failure signal or
when a signal is later than its time plus its grace; each change to down, or back up from down, is one e-mail. Its clock is
moved by hand. Nothing leaves this machine and every key is made up."""
import contextlib, datetime, glob, http.server, io, json, os, re, socket, sys, tempfile, threading, time, uuid
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); sys.path.insert(0, os.path.join(ROOT, "tools"))
import heartbeat as H, heartbeat_setup as S
KEY, API, T0 = "made-up-ping-key-012345", "made-up-api-key", 1797920000
fails = 0
def ok(n, c, x=""):
    global fails; fails += not c; print(("ok   " if c else "FAIL ") + n, "| " + str(x)[:300] if x != "" else "")

class Mon:
    now, checks, mails, mode, channels, limit, lost, doubled = T0, {}, [], "ok", ["email"], 20, 0, False
def turn(c, to):
    if c["status"] == to: return
    if to == "down" or c["status"] == "down": Mon.mails.append((Mon.now, c["name"][7:], to))
    c["status"] = to
def tick(sec):
    end = Mon.now + sec
    while Mon.now < end:
        Mon.now += min(60, end - Mon.now)
        for c in Mon.checks.values():
            if c["status"] == "up" and Mon.now > c["last"] + c["timeout"] + c["grace"]: turn(c, "down")
class Web(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def say(self, code, b):
        b = b if isinstance(b, bytes) else json.dumps(b).encode(); self.send_response(code); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.headers.get("X-Api-Key") != API: return self.say(401, {})
        self.say(200, {"channels": [{"kind": k} for k in Mon.channels]} if "channels" in self.path else {"checks": list(Mon.checks.values())})
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path.startswith("/api/"):
            if self.headers.get("X-Api-Key") != API: return self.say(401, {})
            if self.path.endswith("/pause"): next(c for c in Mon.checks.values() if self.path.split("/")[-2] in c["ping_url"])["status"] = "paused"; return self.say(200, {})
            j = json.loads(body); c = Mon.checks.get(j["slug"]) if j.get("unique") == ["name"] else None
            if j["slug"] in Mon.checks and not c: Mon.doubled = True
            if not c and len(Mon.checks) >= Mon.limit: return self.say(403, {})
            c = Mon.checks.setdefault(j["slug"], {"status": "new", "last": 0, "ping_url": "https://hc-ping.com/" + str(uuid.uuid4())})
            c.update({k: j[k] for k in ("name", "slug", "timeout", "grace")}, channels="x" * (len(Mon.channels) if j.get("channels") == "*" else 0)); return self.say(201, c)
        if Mon.mode == "busy" and Mon.lost < 2: Mon.lost += 1; return self.say(503, b"")
        if Mon.mode in ("OK (not found)", "OK (rate limited)"): return self.say(200, Mon.mode.encode())
        m = re.fullmatch(r"/([\w-]+)/([\w-]+?)(/fail)?", self.path); c = Mon.checks.get(m.group(2)) if m and m.group(1) == KEY else None
        if not c: return self.say(404, b"not found")
        c["last"], c["note"] = Mon.now, body.decode(); turn(c, "down" if m.group(3) else "up"); self.say(200, b"OK")
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Web); threading.Thread(target=srv.serve_forever, daemon=True).start()
HOST = "http://127.0.0.1:%d" % srv.server_port; A = dict(api=HOST + "/api/v3"); quiet = lambda *_: None
os.environ["HC_PING_KEY"] = KEY; said = io.StringIO()
def run(*a, now=None, **k):
    with contextlib.redirect_stdout(said): return H.main(list(a), now=now or Mon.now, host=HOST, say=print, sleep=lambda s: None, **k)
def stops(f, *a, **k):
    try: f(*a, **k); return ""
    except SystemExit as e: return str(e)

# making the checks
ok("no e-mail address in the monitor: setup says so", (setattr(Mon, "channels", ["sms"]), "no e-mail" in stops(S.setup, API, say=quiet, **A))[1]); Mon.channels = ["email"]
ok("a wrong API key: setup says so", "HC_API_KEY" in stops(S.setup, "wrong", say=quiet, **A))
made = [stops(S.setup, API, say=quiet, **A) for _ in (1, 2)]
ok("setup makes every check once, also when run twice", made == ["", ""] and not Mon.doubled and sorted(Mon.checks) == sorted("clubfm-" + c for c in H.CHECKS) and all(c["channels"] for c in Mon.checks.values()), made)
ok("all checks and the test check fit the free plan", len(H.CHECKS) + 1 <= 20)
ok("status before any signal: every one needs a look", "%d of" % len(H.CHECKS) in stops(S.status, API, say=quiet, **A))
Mon.limit = 3; Mon.checks, kept = {}, Mon.checks; ok("the plan is full: setup says so", "used up" in stops(S.setup, API, say=quiet, **A)); Mon.limit, Mon.checks = 20, kept
tried = stops(S.test, API, KEY, say=quiet, sleep=tick, host=HOST, **A)
ok("the alarm test gives down, up, down, up on the test check only, then rests it", not tried and [m[1:] for m in Mon.mails] == [("test", "down"), ("test", "up")] * 2 and Mon.checks["clubfm-test"]["status"] == "paused", [m[1:] for m in Mon.mails])
ok("the alarm test with a wrong ping key says so", "HC_PING_KEY" in stops(S.test, API, "wrong-key-0123456789", say=quiet, sleep=tick, host=HOST, **A)); Mon.mails.clear()

# the files the jobs hold
D = tempfile.mkdtemp(); P = lambda n: os.path.join(D, n); put = lambda n, x: json.dump(x, open(P(n), "w"))
NAMES = [n for g in H.GROUPS.values() for n in g]
def wd(bad=(), gone=(), at=None, read=None, pub=None):
    at = Mon.now if at is None else at; w = {"at": at, "archive_read": at if read is None else read, "checks": [{"name": n, "ok": n not in bad, "detail": "why " + n} for n in NAMES if n not in gone]}
    put("mine.json", w); put("pub.json", dict(w, at=at if pub is None else pub)); return P("mine.json"), P("pub.json")
def prices(age=300, scan=600, rows=1000, src_age=60, **zen):
    for w, f in (("Windia", "summary-public.json"), ("Zenith", "summary-zenith-public.json")):
        put(f, {"at": (Mon.now - (zen.get("age_z", age) if w == "Zenith" else age)) * 1000, "rows": [0] * rows})
    put("source-watch.json", {"at": Mon.now - src_age, "worlds": {"Windia": {"partner_last_min": scan / 60}, "Zenith": {"partner_last_min": None if zen.get("scan_z", scan) is None else zen.get("scan_z", scan) / 60}}}); return D, D
got = lambda r: {k: v for k, v in r.items() if v != "sent"}
state = lambda n: Mon.checks["clubfm-" + n]["status"]

r = H.watchdog(*wd(), Mon.now); ok("all fine: the watchdog and every group are good", set(r) == {"watchdog", *H.GROUPS} and all(v[0] is True for v in r.values()))
for g, names in H.GROUPS.items():
    r = H.watchdog(*wd(bad=names[-1:]), Mon.now); ok("%s red: only %s is bad, and says why" % (names[-1], g), [k for k, v in r.items() if v[0] is False] == [g] and "why" in r[g][1])
r = H.watchdog(*wd(gone=["Board on a phone"]), Mon.now); ok("a check that did not run is unknown, never good", r["site"][0] is None, r["site"][1])
r = H.watchdog(*wd(read=Mon.now - 4000), Mon.now); ok("the archive only partly read is unknown, never good", r["archive"][0] is None)
ok("a leftover status file says nothing", H.watchdog(*wd(at=Mon.now - 1300), Mon.now) == {})
ok("a later run has reported: this one says nothing", H.watchdog(*wd(pub=Mon.now + 30), Mon.now) == {})
ok("the online copy can't be read: nothing", H.watchdog(wd()[0], P("none.json"), Mon.now) == {})
ok("the result was never saved online: the watchdog is bad", H.watchdog(*wd(pub=Mon.now - 6000), Mon.now)["watchdog"][0] is False)
r = H.pump(*prices(), True, Mon.now); ok("fresh prices and scans in both worlds: good", len(r) == 4 and all(v[0] is True for v in r.values()), r)
r = H.pump(*prices(age_z=95 * 60), True, Mon.now); ok("Zenith quiet, its prices 95 minutes old: normal, no alarm", all(v[0] is True for v in r.values()), r)
r = H.pump(*prices(age=2000, age_z=300), True, Mon.now); ok("Windia's prices 33 minutes old: bad, only Windia", [k for k, v in r.items() if v[0] is False] == ["prices-windia"], r)
r = H.pump(*prices(age_z=121 * 60), True, Mon.now); ok("only Zenith's prices old: only that is bad", [k for k, v in r.items() if v[0] is False] == ["prices-zenith"])
r = H.pump(*prices(rows=5), True, Mon.now); ok("a nearly empty price file is bad", r["prices-windia"][0] is False)
r = H.pump(*prices(), False, Mon.now); ok("prices not saved online are bad", r["prices-windia"][0] is False and r["prices-zenith"][0] is False)
r = H.pump(*prices(scan_z=4 * 3600), True, Mon.now); ok("no Zenith shops for 4 hours: only that is bad", [k for k, v in r.items() if v[0] is False] == ["scans-zenith"], r["scans-zenith"][1])
r = H.pump(*prices(scan=2.5 * 3600), True, Mon.now); ok("a feed quiet for 2.5 hours is not yet an alarm", r["scans-windia"][0] is True and r["scans-zenith"][0] is True)
r = H.pump(*prices(scan_z=None), True, Mon.now); ok("no Zenith shops at all: bad", r["scans-zenith"][0] is False)
r = H.pump(*prices(scan=170 * 60, src_age=1200), True, Mon.now); ok("the report's own age counts", r["scans-windia"][0] is False)
r = H.pump(*prices(src_age=9000), True, Mon.now); ok("an old report on the feeds is unknown", r["scans-windia"][0] is None and r["prices-windia"][0] is True)
Y, YY = "2026-12-21", "2026-12-20"; N = 1797950000
ok("night good: both copies done and yesterday saved", H.vault("success", "success", Y, N)["vault"][0] is True, H.vault("success", "success", Y, N))
ok("night bad: a copy failed, or yesterday is missing, or no day", not any(H.vault(*a, N)["vault"][0] for a in (("failure", "success", Y), ("success", "failure", Y), ("success", "success", YY), ("success", "success", ""))))
ok("a stopped night is unknown", H.vault("success", "cancelled", Y, N)["vault"][0] is None)

# a week, with the real functions and the monitor's clock
def hours(n, pump=True, dog=True, p={}, w={}):
    for i in range(int(n * 6)):
        tick(600)
        if pump: run("pump", *prices(**p), "1")
        if dog and i % 6 == 0: run("watchdog", *wd(**w))
hours(48); ok("48 healthy hours: no e-mail, everything up", not Mon.mails and all(state(c) == "up" for c in H.CHECKS if c != "vault"), Mon.mails)
t = Mon.now; hours(3, pump=False); first = [(m[1], round((m[0] - t) / 3600, 1)) for m in Mon.mails]
ok("price updates stop: both worlds told within about an hour", {m[0] for m in first} >= {"prices-windia", "prices-zenith"} and all(h <= 1.2 for n, h in first if n.startswith("prices")), first)
Mon.mails.clear(); hours(2); ok("prices back: all-clears", {m[1:] for m in Mon.mails} >= {("prices-windia", "up"), ("prices-zenith", "up")}); Mon.mails.clear()
t = Mon.now; hours(4.6, dog=False); ok("the longest watchdog gap seen (4.6 h): no e-mail", not Mon.mails, Mon.mails)
hours(1); hours(7, dog=False); ok("the watchdog stops: one e-mail about it, the groups wait", [m[1] for m in Mon.mails] == ["watchdog"], Mon.mails)
hours(1); Mon.mails.clear(); t = Mon.now; hours(20, pump=False, dog=False)
ok("everything stops (GitHub down): every check reports it by itself, prices first", {m[1] for m in Mon.mails} == set(H.CHECKS) - {"vault"} and Mon.mails[0][1].startswith("prices"), len(Mon.mails))
hours(2); Mon.mails.clear(); hours(3, w=dict(bad=["Accounts backup"])); ok("account backup red: one e-mail, not one per run", [m[1:] for m in Mon.mails] == [("account-backups", "down")], Mon.mails)
hours(1); ok("and one all-clear", [m[1:] for m in Mon.mails] == [("account-backups", "down"), ("account-backups", "up")]); Mon.mails.clear()
hours(14, w=dict(gone=["Discord feeds"])); ok("a check that stopped being made is noticed after 13 hours", [m[1:] for m in Mon.mails] == [("discord", "down")], Mon.mails)

# sending
one = {"jobs": (True, "x")}; sent = lambda **k: H.send(one, k.pop("key", KEY), host=HOST, say=lambda *a: print(*a, file=said), sleep=lambda s: None)["jobs"]
Mon.mode = "busy"; ok("a busy monitor is tried again", sent() == "sent" and Mon.lost == 2)
Mon.lost = 0; day = str(datetime.date.fromordinal(datetime.date(1970, 1, 1).toordinal() + int(Mon.now // 86400) - 1))
ok("the nightly job, which runs once a day, is patient too", run("vault", "success", "success", day) == {"vault": "sent"} and Mon.lost == 2)
for m in ("OK (not found)", "OK (rate limited)"): Mon.mode = m; ok('the answer "%s" does not count as sent' % m, sent() == "refused")
Mon.mode = "ok"; ok("an unknown key does not count as sent", sent(key="another-made-up-key-0123") == "refused")
ok("something that is no key is never sent", sent(key="https://example.test/x") == "refused")
was = dict(Mon.checks["clubfm-jobs"]); ok("an unknown result sends nothing at all", H.send({"jobs": (None, "x")}, KEY, host=HOST, say=quiet)["jobs"] == "quiet" and Mon.checks["clubfm-jobs"] == was)
ok("no key: switched off, nothing sent", sent(key="") == "off")
ok("the monitor can't be reached: said, never raised", H.send(one, KEY, host="http://127.0.0.1:1", say=quiet, sleep=lambda s: None)["jobs"] == "undelivered")
hang = socket.create_server(("127.0.0.1", 0)); t = time.time(); r = H.main(["pump", *prices(), "1"], now=Mon.now, host="http://127.0.0.1:%d" % hang.getsockname()[1], say=quiet)
ok("a monitor that hangs costs a price update under 20 seconds", set(r.values()) == {"undelivered"} and len(r) == 4 and time.time() - t < 19, "%.1f s" % (time.time() - t))
ok("missing files and wrong arguments never raise", [run("watchdog", "/none", "/none"), run("pump", "/none", "/none", "1") and 1, run("nonsense"), run("vault")] == [{}, 1, None, None])
ok("the key is in no log line", KEY not in said.getvalue() and "heartbeat" in said.getvalue())

# the job files and the names this relies on
src = open(os.path.join(ROOT, "tools", "watchdog.py"), encoding="utf-8").read()
ok("every check name in GROUPS is one the watchdog makes", all('"%s"' % n in src or n in ("Board on a phone", "Board on a desktop") for n in NAMES), [n for n in NAMES if '"%s"' % n not in src])
yml = {os.path.basename(p): open(p, encoding="utf-8").read() for p in glob.glob(os.path.join(ROOT, ".github", "workflows", "*.yml"))}
ok("the ping key is in four job files only, once each", {n: t.count("secrets.HC_PING_KEY") for n, t in yml.items() if "HC_PING_KEY" in t} == {"pump.yml": 1, "watchdog.yml": 1, "scanvault.yml": 1, "monitor-setup.yml": 1})
ok("the API key is in the setup job only", [n for n, t in yml.items() if "HC_API_KEY" in t] == ["monitor-setup.yml"] and "schedule" not in yml["monitor-setup.yml"])
loop = yml["pump.yml"].split("- name: Loop")[1].split("run: |")[1]; lines = [l.strip() for l in loop.split("\n") if l.strip() and not l.strip().startswith("#")]
ok("the pump drops the key from its environment first, and hands it to heartbeat.py alone", lines[0] == 'hbkey="${HC_PING_KEY:-}"; unset HC_PING_KEY' and [l.startswith('HC_PING_KEY="$hbkey" timeout 20 python3 $T/heartbeat.py pump ') and l.count("hbkey") == 1 for l in lines[1:] if "hbkey" in l or "HC_PING_KEY" in l] == [True])
ok("a problem here can't stop a job", '$saved || true;' in loop and all("continue-on-error: true" in yml[n].split("Outside monitor", 1)[1][:400] for n in ("watchdog.yml", "scanvault.yml")))
print("%d failed" % fails if fails else "all passed"); sys.exit(1 if fails else 0)
