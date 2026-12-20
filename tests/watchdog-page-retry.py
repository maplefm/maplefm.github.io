"""Watchdog page checks (quest page incident, Dec 20 2026): a page that fails is asked again after a short wait and the
detail says whether it cleared (host blip) or is still failing (and which host answered). The check stays red in both
cases: the retry adds diagnosis, it never turns a failure green.

Runs the real page-check code from tools/watchdog.py against a local server. Offline.  Run: python3 tests/watchdog-page-retry.py
Fault run: the same assertions against a planted copy where a cleared retry turns the check green must FAIL (case 3)."""
import http.server, os, re, sys, threading, types
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails += 1

MODE = {"blip": 0}   # per-path: how many requests still fail
class H(http.server.BaseHTTPRequestHandler):
    server_version, sys_version = "GitHub.com", ""   # what GitHub Pages sends
    def log_message(self, *a): pass
    def _go(self, body=True):
        p = self.path.split("?")[0]
        left = MODE.get(p, 0)
        if left:
            MODE[p] = left - 1 if left > 0 else left   # negative = fails forever
            self.send_response(503); self.send_header("x-served-by", "cache-test-1"); self.end_headers()
            if body: self.wfile.write(b"Service Unavailable")
            return
        self.send_response(200); self.send_header("content-type", "text/html"); self.end_headers()
        if body: self.wfile.write(b"<h1>Pio quest</h1>")
    def do_GET(self): self._go()
    def do_HEAD(self): self._go(False)
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:%d" % srv.server_address[1]

src = open(os.environ.get("WATCHDOG", os.path.join(ROOT, "tools", "watchdog.py")), encoding="utf-8").read()
head = src[:src.index("checks, repairs = [], []")]            # imports, get(), constants
loop = src[src.index("# 1. Pages people land on"):src.index("# 1b.")]  # the page checks, as shipped
loop = re.sub(r"PAGES = \[.*?\n\]\n", "", loop, flags=re.S)

def run(pages):
    import time as real_time
    fake_time = types.SimpleNamespace(**{k: getattr(real_time, k) for k in dir(real_time) if not k.startswith("_")})
    fake_time.sleep = lambda s: None                          # no real waiting in the test
    ns = {"__name__": "wd_test"}
    exec(compile(head, "watchdog.py", "exec"), ns)
    ns.update(time=fake_time, SITE=BASE, PAGES=pages, checks=[], repairs=[])
    exec(compile("def check(name, ok, detail='', ms=None, fix=None):\n    checks.append({'name': name, 'ok': bool(ok), 'detail': detail, 'ms': ms, 'fix': fix})\n    return ok\n", "check", "exec"), ns)
    exec(compile(loop, "watchdog.py", "exec"), ns)
    return {c["name"]: c for c in ns["checks"]}

# 1. healthy page: green, "loads"
MODE.clear()
c = run([("Quest page", "/quest/pio/", "Pio")])["Quest page"]
ok("1. healthy page is green", c["ok"] and c["detail"] == "loads", c)

# 2. a 503 that clears on retry (what happened at 9:18 PM ET Dec 19): stays red, says it was a short host blip
MODE.clear(); MODE["/quest/pio/"] = 1
c = run([("Quest page", "/quest/pio/", "Pio")])["Quest page"]
ok("2. one-off 503: detail says status 503 and that it cleared", "status 503" in c["detail"] and "host blip" in c["detail"], c)
ok("3. one-off 503: the check stays red (retry never hides a failure)", c["ok"] is False, c)

# 4. a lasting 503: red, says still failing, names the answering host
MODE.clear(); MODE["/quest/pio/"] = -1
c = run([("Quest page", "/quest/pio/", "Pio")])["Quest page"]
ok("4. lasting 503: red, still failing, names the host", (not c["ok"]) and "still failing" in c["detail"] and "GitHub.com" in c["detail"], c)

# 5. page loads but lost its words: red, the retry also reports it
MODE.clear()
c = run([("Quest page", "/quest/pio/", "Nope")])["Quest page"]
ok("5. missing words: red with the missing text named", (not c["ok"]) and "missing 'Nope'" in c["detail"], c)

srv.shutdown()
print(("%d FAILED" % fails) if fails else "all passed")
sys.exit(1 if fails else 0)
