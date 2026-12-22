"""When a Mega Deal counts as sent (owner, Dec 22 2026: the members' 10 minutes start when their post really went out).
Runs the real deals job with Discord played by a stand-in, no network: accepted, refused, unreachable, no clear answer,
and another world's queue. Then plants faults in a copy and expects these checks to name them. Made-up listings only.
Run: python3 tests/deal-delivery.py            DISCORD_PY=<file> checks another copy of tools/discord.py"""
import importlib.util, io, json, os, shutil, socket, subprocess, sys, tempfile, time, urllib.error
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY = os.environ.get("DISCORD_PY") or os.path.join(ROOT, "tools", "discord.py")
sys.path.insert(0, os.path.join(ROOT, "tools"))
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300])); fails += 0 if c else 1
real_time = time.time; CLOCK = [int(real_time())]; time.time = lambda: CLOCK[0]; time.sleep = lambda s: None
def world(name=""):
    """a fresh deals job with its own folder; .go(answer, ...) is one run, .calls the posts Discord was sent"""
    class W: pass
    w = W(); w.d = tempfile.mkdtemp(); w.calls = 0; os.makedirs(w.d + "/data")
    os.environ["DISCORD_HOOKS"] = json.dumps({"mega_deals": "https://discord.invalid/hook"})
    for k, v in (("DISCORD_WORLD", name), ("DISCORD_OUTBOX", w.d + "/data/discord_zenith_out.json" if name else "")):
        if v: os.environ[k] = v
        else: os.environ.pop(k, None)
    spec = importlib.util.spec_from_file_location("dd%s%d" % (name, id(w)), PY); D = importlib.util.module_from_spec(spec); spec.loader.exec_module(D)
    D.icon_url = lambda n: ""; w.D = D; w.scan = CLOCK[0] - 60
    sfx = "-zenith" if name else ""
    json.dump({"rows": [{"item": "Cromi", "kind": "sale", "typ": 1000000, "salesN": 9, "conf": "watched", "basis": "24h", "typWho": ["Brann", "Bo"]}], "who": [{"name": "Brann", "sales": 500}]}, open(w.d + "/data/summary%s.json" % sfx, "w"))
    def go(answer=None, price=500000, takes=0):
        def urlopen(req, timeout=0):
            if "discord.invalid" not in str(getattr(req, "full_url", req)): raise OSError("only the post counts here")
            w.calls += 1; CLOCK[0] += takes
            a = answer(w.calls) if callable(answer) else answer
            if isinstance(a, Exception): raise a
            return io.BytesIO(b'{"id":"1","channel_id":"2"}')
        D.urllib.request.urlopen = urlopen
        at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(CLOCK[0] - 5))
        json.dump([{"at": at, "src": "watcher-shop", "who": "Brann", "inbox": "ab12", "rows": [dict({"s": "SellerQ", "i": "Cromi", "p": price, "q": 1, "t": w.scan, "r": "FM2", "c": 3}, **({"w": "Zenith"} if name else {}))]}], open(w.d + "/data/inbox%s.json" % sfx, "w"))
        D.job_deals(w.d + "/data", w.d + "/data/summary%s.json" % sfx, w.d + "/data/state.json"); CLOCK[0] += 15
    w.go = go
    w.feed = lambda: json.load(open(w.d + "/data/discord_dealfeed%s.json" % ("_zenith" if name else "")))
    return w
http = lambda code: urllib.error.HTTPError("u", code, "x", {}, io.BytesIO(b"{}"))
w = world(); start = CLOCK[0]; w.go(takes=7)
f = w.feed(); ok("accepted: sent is when Discord answered, not when the run began", len(f) == 1 and f[0].get("sent") == start + 7, f)
w.go(); ok("and it is posted once", w.calls == 1, w.calls)
for name, bad in (("refused", lambda n: http(400)), ("rate limited", lambda n: http(429)), ("nobody at the address", lambda n: urllib.error.URLError(ConnectionRefusedError())), ("address not found", lambda n: urllib.error.URLError(socket.gaierror()))):
    w = world(); w.go(bad); f = w.feed()
    ok(f"{name}: in the members' tab, but not counted as sent", len(f) == 1 and not f[0].get("sent"), f)
    t2 = CLOCK[0]; n = w.calls; w.go(); f = w.feed()
    ok(f"{name}: the next run posts it, and the 10 minutes start then, in one record", w.calls == n + 1 and len(f) == 1 and f[0].get("sent") == t2, f)
    w.go(); ok(f"{name}: then never again", w.calls == n + 1, w.calls)
for name, e in (("timed out", TimeoutError()), ("Discord failing part way", http(502))):
    w = world(); w.go(e); w.go(); w.go(); f = w.feed()
    ok(f"{name}: it may have arrived, so it is never sent twice, and never counted as sent", w.calls == 1 and len(f) == 1 and not f[0].get("sent"), (w.calls, f))
w = world()
w.D.DEAL_WIN = 3600          # so only the number of tries can end it
for _ in range(60): w.go(lambda n: http(403))
f = w.feed(); ok("refused every time: it stops trying, with one record that never says sent", w.calls == getattr(w.D, "DEAL_TRIES", 0) and len(f) == 1 and not f[0].get("sent"), (w.calls, f))
w = world(); w.go(lambda n: http(400)); n = w.calls; CLOCK[0] = w.scan + w.D.DEAL_WIN + 30; w.go()
ok("no late post once the listing is 12 minutes old", w.calls == n and not w.feed()[0].get("sent"), (w.calls, n))
w = world(); json.dump({"rows": [{"item": "Cromi", "kind": "sale", "typ": 10000, "salesN": 9, "conf": "watched", "basis": "24h", "typWho": ["Brann", "Bo"]}], "who": [{"name": "Brann", "sales": 500}]}, open(w.d + "/data/summary.json", "w")); start = CLOCK[0]; w.go(price=5000)
f = w.feed(); ok("a small deal gets no post; its 10 minutes start once the members' tab has it", w.calls == 0 and f[0].get("ping") is False and f[0].get("sent") == start + getattr(w.D, "TAB_LAG", 0), f)
# another world: queued isn't sent. The Worker's receipt is
z = world("Zenith"); z.go(); f = z.feed(); box = json.load(open(z.d + "/data/discord_zenith_out.json"))
ok("Zenith: queued isn't sent", len(f) == 1 and not f[0].get("sent") and f[0].get("oid") == box[0]["id"], f)
ok("Zenith: the queue carries the last moment it may be posted, 12 minutes after the scan", box[0].get("until") == z.scan + z.D.DEAL_WIN, box[0].get("until"))
import zflush
os.environ["INBOX_PULL_KEY"] = "synthetic"; ans = {"posted": 0, "waiting": 1, "sent": {}}
class R(io.BytesIO): pass
zflush.urllib.request.urlopen = lambda req, timeout=0: R(json.dumps(ans).encode())
zflush.main(z.d + "/data/discord_zenith_out.json"); ok("Zenith: still waiting at the Worker, still not sent", not z.feed()[0].get("sent"), z.feed())
took = CLOCK[0] + 3; ans = {"posted": 1, "sent": {box[0]["id"]: took, "other": took}}
out = zflush.main(z.d + "/data/discord_zenith_out.json"); ok("Zenith: accepted, sent is the Worker's time", z.feed()[0].get("sent") == took, z.feed())
ok("Zenith: the public job log names no listing", "SellerQ" not in out and box[0]["id"] not in out, out)
ans["sent"][box[0]["id"]] = took + 500; zflush.main(z.d + "/data/discord_zenith_out.json"); ok("Zenith: a later receipt doesn't move it", z.feed()[0].get("sent") == took, z.feed())
if not os.environ.get("DISCORD_PY"):
    src = open(PY, encoding="utf-8").read()
    for name, a, b, want in (
        ("a tried post counts as sent", 'if how == "delivered": e["sent"]', 'if True: e["sent"]', "FAIL refused: in the members' tab, but not counted as sent"),
        ("a queued post counts as sent", 'elif how == "queued": e["oid"] = LAST.get("id")', 'elif how == "queued": e["oid"] = LAST.get("id"); e["sent"] = now', "FAIL Zenith: queued isn't sent"),
        ("the clock starts when the run began", 'e["sent"] = int(time.time())', 'e["sent"] = now', "FAIL accepted: sent is when Discord answered"),
        ("a refused post is dropped", "if e[\"tries\"] < DEAL_TRIES: continue", "if False: continue", "FAIL refused: the next run posts it"),
        ("an unclear answer is sent again", 'LAST = {"status": "uncertain", "code": type(e).__name__}', 'LAST = {"status": "failed", "code": type(e).__name__}', "FAIL timed out: it may have arrived")):
        d = tempfile.mkdtemp(); shutil.copytree(os.path.join(ROOT, "tools"), d + "/tools", ignore=shutil.ignore_patterns("__pycache__")); p = d + "/tools/discord.py"
        if src.count(a) != 1: ok("planted fault caught: " + name, False, "could not be planted"); continue
        open(p, "w", encoding="utf-8").write(src.replace(a, b))
        r = subprocess.run([sys.executable, os.path.abspath(__file__)], capture_output=True, text=True, env=dict(os.environ, DISCORD_PY=p)); ok("planted fault caught: " + name, want in r.stdout and "checks ran" in r.stdout, r.stdout[-300:] + r.stderr[-300:])
print((str(fails) + " failed" if fails else "all passed") + ", checks ran"); sys.exit(1 if fails else 0)
