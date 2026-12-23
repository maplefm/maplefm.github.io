"""The linked-scanner list is for the pump only (Dec 22 2026): tools/linksfetch.py and the pump job.

The pump sends its key; a refusal, a failure or a bad answer keeps the last good list, so linked scanners keep their
names and Earn its people; with no good list at all it says so (exit 2) and the pump skips ranks and credits for that
pass. Today's server ignores the key, so the pump can go live first. Made-up tags and names only."""
import http.server, json, os, subprocess, sys, tempfile, threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)

KEY = "k" * 40
LIST = {"1a2b": "Brightpaw", "3c4d": "Mossrunner", "stream:somechannel": "Tealfern"}
MODE = {"m": "new"}
SEEN = []; PATHS = []
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        auth = self.headers.get("Authorization") or ""
        SEEN.append(auth); PATHS.append((self.headers.get("Host") or "", self.path, auth))
        m = MODE["m"]
        if m == "old": code, body = 200, json.dumps(LIST)                       # today's server: no key needed
        elif m == "new": code, body = (200, json.dumps(LIST)) if auth == "Bearer " + KEY else (403, '{"error":"no"}')
        elif m == "500": code, body = 500, "oops"
        elif m == "html": code, body = 200, "<html>login</html>"
        elif m == "empty": code, body = 200, "{}"
        elif m == "array": code, body = 200, "[1,2]"
        elif m == "redirect":
            self.send_response(302); self.send_header("Location", "http://localhost:%d/elsewhere" % self.server.server_address[1]); self.end_headers(); return
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(body.encode())
srv = http.server.HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d/public/links" % srv.server_address[1]

d = tempfile.mkdtemp(); out, cache = os.path.join(d, "links.json"), os.path.join(d, "data", "links-last.json")
def run(mode, key=KEY, url=URL):
    MODE["m"] = mode
    env = dict(os.environ, LINKS_URL=url); env.pop("INBOX_PULL_KEY", None)
    if key: env["INBOX_PULL_KEY"] = key
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "linksfetch.py"), out, cache], capture_output=True, text=True, env=env, timeout=60)
    return r.returncode, r.stdout + r.stderr, (json.load(open(out)) if os.path.exists(out) else None)

# 1. pump first, against today's server (no key needed): works, and fills the cache
rc, log, got = run("old")
ok("today's server: the pump with its key still gets the list", rc == 0 and got == LIST, (rc, got))
ok("the key is sent as a Bearer header", SEEN[-1] == "Bearer " + KEY)
ok("the good list is kept in the private cache", json.load(open(cache)) == LIST)
# 2. the new server: the key gets the list
rc, log, got = run("new")
ok("new server: the pump's key gets the list", rc == 0 and got == LIST, (rc, got))
# 3. refusals and failures keep the last good list
for m, key in (("new", "wrong" + "k" * 35), ("new", ""), ("500", KEY), ("html", KEY), ("array", KEY), ("empty", KEY)):
    if os.path.exists(out): os.remove(out)
    rc, log, got = run(m, key)
    ok("%s%s: keeps the last good list" % (m, " (wrong or no key)" if m == "new" else ""), rc == 0 and got == LIST and json.load(open(cache)) == LIST, (rc, got))
del PATHS[:]
rc, log, got = run("redirect")
ok("a redirect: keeps the last good list", rc == 0 and got == LIST, (rc, got))
ok("a redirect: the key is never sent to the new address", not any(p == "/elsewhere" for h, p, a in PATHS), PATHS)
rc, log, got = run("old", KEY, "http://127.0.0.1:9/none")
ok("server unreachable: keeps the last good list", rc == 0 and got == LIST, (rc, got))
# 4. no good list at all: says so, empty list, exit 2
os.remove(cache)
rc, log, got = run("new", "")
ok("refused with no list kept: exit 2 and an empty list", rc == 2 and got == {}, (rc, got))
ok("nothing is cached from a refusal", not os.path.exists(cache))
# 4b. a refusal on a job's first pass, with last pass's published copies: the same names stand (board and deal posts)
sys.path.insert(0, os.path.join(ROOT, "tools")); import inbox as IB
def state(*scs):
    ids = {}
    for sid, nm in scs:
        ids[IB.hid(sid)] = {"h": 1, "nm": nm, "docs": {"2026-12-22|watcher-shop": {"at": "2026-12-22T20:00:00+00:00", "rows": {
            "a": {"s": "Synthshop", "i": "Ilbi", "p": 900000, "q": 1, "t": 1766433600, "c": 1, "r": "FM1"}}}}}
    return {"ids": ids}
st = state(("%x" % 0xa1, "Synthown"), ("%x" % 0xa2, "Synthother"), ("%x" % 0xa3, ""), ("%x" % 0xa4, "Brightpaw"))
tags = sorted(h[:4] for h in st["ids"])
real = {tags[0]: "Brightpaw", tags[1]: "Mossrunner", "stream:somechannel": "Tealfern"}
def shown(links):
    IB.LINKS.clear(); IB.LINKS.update({k[:4]: v for k, v in links.items() if isinstance(v, str) and v and not k.startswith("stream:")})
    return {d["inbox"]: d["who"] for d in IB.publish(st)}
before = shown(real)
pubf = os.path.join(d, "inbox.json"); json.dump(IB.publish(st), open(pubf, "w"))
os.path.exists(cache) and os.remove(cache)
MODE["m"] = "new"; env = dict(os.environ, LINKS_URL=URL); env.pop("INBOX_PULL_KEY", None)
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "linksfetch.py"), out, cache, pubf, os.path.join(d, "missing.json")], capture_output=True, text=True, env=env, timeout=60)
fb = json.load(open(out))
ok("first-pass refusal: exit 2, so ranks and credits still wait", r.returncode == 2, r.returncode)
ok("first-pass refusal: every scanner keeps the name it showed last pass", shown(fb) == before and len(before) == 4, (shown(fb), before))
ok("first-pass refusal: the stand-in names are never cached as the list", not os.path.exists(cache))
ok("first-pass refusal: the log holds counts only", not any(n in r.stdout + r.stderr for n in ("Brightpaw", "Mossrunner", "Synthown", "Synthother")), r.stdout)
os.remove(pubf); r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "linksfetch.py"), out, cache, pubf], capture_output=True, text=True, env=env, timeout=60)
ok("first-pass refusal with no published copy either: exit 2 and an empty list", r.returncode == 2 and json.load(open(out)) == {}, r.returncode)
# 5. logs: counts only, never names or the key
_, log1, _ = run("old")
_, log2, _ = run("500")
logs = log + log1 + log2
ok("logs hold no names and no key", not any(n in logs for n in ("Brightpaw", "Mossrunner", "Tealfern", "somechannel", KEY)), logs)
# 6. the pump job: key sent through the tool, ranks and credits wait without a list, no open fetch left
pump = open(os.path.join(ROOT, ".github", "workflows", "pump.yml"), encoding="utf-8").read()
ok("pump job: reads the list only through linksfetch.py", "linksfetch.py /tmp/links.json /tmp/links-last.json data/inbox.json data/inbox-zenith.json || LINKS_OK=0" in pump and "/public/links -o" not in pump)
ok("pump job: ranks wait when there is no list", '[ $(( n % 15 )) -eq 0 ] && [ "$LINKS_OK" = 1 ]; then python3 $T/ranks.py' in pump)
ok("pump job: credits wait when there is no list", '[ $(( n % 15 )) -eq 0 ] && [ "$LINKS_OK" = 1 ]; then curl -sS -m 20 https://api.maplefm.gg/public/kofi-income' in pump)
ok("pump job: the job has the key", "INBOX_PULL_KEY: ${{ secrets.INBOX_PULL_KEY }}" in pump)
copyline = next((l for l in pump.splitlines() if "for f in hunt hunt-zenith" in l), "")
ok("pump job: the cache is in no public copy", "links" not in copyline and "links-last" not in pump.replace("/tmp/links-last.json data/inbox.json data/inbox-zenith.json || LINKS_OK=0", ""), copyline[:100])
# the owner (v10 2.1): as little private data as possible, kept as briefly as possible. The last good list stays in the
# job's /tmp (gone when the job ends, at most 5.5 h), never in data/, which the pump commits to the archive with git add -A
ok("pump job: the last good list is never committed (kept in /tmp for the job only)", "data/links-last" not in pump and "/tmp/links-last.json" in pump)
srv.shutdown()
print("\n%d failed" % len(fails) if fails else "\nall passed")
sys.exit(1 if fails else 0)
