"""The browser scanner's sending without waiting (scan/src/scanglue.py): the watcher's own sending steps, walked one
upload at a time, so the worker can send each with fetch and keep reading frames meanwhile.
python3 tests/fmwatcher-browser-send.py [repo root]. Made-up shops only; nothing leaves this computer."""
import sys, os, json, shutil, tempfile, types, datetime
ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), ".."))
tmp = tempfile.mkdtemp(); src = os.path.join(tmp, "w"); shutil.copytree(os.path.join(ROOT, "scan", "py"), src)
shutil.copy(os.path.join(ROOT, "scan", "src", "scanglue.py"), src)
js = types.ModuleType("js"); js.grab_rect = lambda *a: None; js.frame_info = lambda *a: None; sys.modules["js"] = js
sys.path.insert(0, src); os.chdir(src)
import watcher, scanglue
fails = 0
def ok(name, cond, info=""):
    global fails
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(info)[:300]))
    fails += 0 if cond else 1

NET = []
def no_net(req, timeout=0): NET.append(req); raise AssertionError("the browser path must not wait on urlopen")
watcher.urllib.request.urlopen = no_net
scanglue.init("", "")
cfg = scanglue.ST["cfg"]
today = datetime.date.today().isoformat() + "T00:00:00"
def docs(n=1, seller="Testseller"):
    return [{"at": today, "src": "t", "rows": [{"s": seller, "i": "Salad", "p": 100 + i, "q": 1, "_o": i, "w": "Zenith"} for i in range(n)]}]
def reset():
    d = watcher.send_inbox.__defaults__[0]; d.update(sent={}, full=0, refused={}); d.pop("started", None)
    scanglue.SEND.update(g=None, req=None, out=False, result=None)

reset()
ok("a sending starts", scanglue._send(cfg, docs()) is True)
r = scanglue.send_next()
ok("its upload is handed out, as a form post to the inbox", r and json.loads(r)["method"] == "POST" and "/inbox" in json.loads(r)["url"] and json.loads(r)["body"].startswith("m="), r[:120])
ok("the same upload isn't handed out twice", scanglue.send_next() == "")
ok("no second sending starts while one is out", scanglue._send(cfg, docs()) is False)
ok("while it is out, the outcome isn't known yet", scanglue.send_result() is None)
scanglue.send_answer(200, '{"ok":true}')
ok("Club FM's ok: confirmed", scanglue.send_result() is True)
ok("the watcher's own urlopen was never used", not NET, NET)
sent = dict(watcher.send_inbox.__defaults__[0]["sent"])
ok("the confirmed prices are marked sent, as on the desktop", len(sent) == 1, sent)
ok("nothing new: the next sending has no upload to hand out", scanglue._send(cfg, docs()) is True and scanglue.send_next() == "" and scanglue.send_result() is True)

for st, txt, why in ((0, "", "no answer (no internet, or timed out)"), (200, "<html>wifi login</html>", "a page from something in between"),
                     (503, "", "a server error"), (429, "", "asked to slow down")):
    reset()
    scanglue._send(cfg, docs()); scanglue.send_next(); scanglue.send_answer(st, txt)
    ok("%s: not confirmed, the prices stay unsent" % why, scanglue.send_result() is False and not watcher.send_inbox.__defaults__[0]["sent"])
reset(); scanglue.ST["log"].clear()
scanglue._send(cfg, docs()); scanglue.send_next(); scanglue.send_answer(0, "")
ok("no answer at all: the player is told Club FM can't be reached (not 'receipt unconfirmed')", any("Can't reach Club FM" in str(x) for x in scanglue.ST["log"]), scanglue.ST["log"][-3:])
reset(); scanglue.ST["log"].clear()
scanglue._send(cfg, docs()); scanglue.send_next(); scanglue.send_answer(200, "<html>wifi login</html>")
ok("an answer without Club FM's ok: the player is told receipt is unconfirmed", any("Receipt unconfirmed" in str(x) for x in scanglue.ST["log"]), scanglue.ST["log"][-3:])
reset()
scanglue._send(cfg, docs()); scanglue.send_next(); scanglue.send_answer(400, "")
ok("refused (400): not confirmed", scanglue.send_result() is False)
ok("refused prices aren't handed out again until a restart", scanglue._send(cfg, docs()) is True and scanglue.send_next() == "")
reset()
scanglue._send(cfg, docs()); scanglue.send_next(); scanglue.send_abort()
ok("stopped half way (the worker had a problem): not confirmed, nothing marked sent, a new sending can start", scanglue.send_result() is False and not watcher.send_inbox.__defaults__[0]["sent"] and scanglue._send(cfg, docs()) is True)

# a big sending in several parts: each part goes out after the answer to the one before
reset()
scanglue._send(cfg, [{"at": today, "src": "t", "rows": [{"s": "Seller%04d" % i, "i": "Item %05d" % (i * 7919 % 99991), "p": 1000 + i * 37, "q": 1 + i % 3, "_o": i, "w": "Zenith"} for i in range(3500)]}])
parts = 0
while parts < 50:                     # a fault that hands out the same upload again must fail here, not hang
    r = scanglue.send_next()
    if not r: break
    parts += 1; scanglue.send_answer(200, '{"ok":true}')
ok("a big sending goes out part by part, each after the answer before it (%d parts)" % parts, 2 <= parts < 50 and scanglue.send_result() is True, parts)

# the desktop still waits for each answer itself, with the same steps
reset(); calls = []
class R:
    def __init__(self, b): self.b = b
    def read(self): return self.b
    def __enter__(self): return self
    def __exit__(self, *a): pass
watcher.urllib.request.urlopen = lambda req, timeout=0: (calls.append(req), R(b'{"ok":true}'))[1]
ok("desktop: send_inbox sends and waits as before, confirmed", watcher.send_inbox(cfg, docs()) is True and len(calls) == 1)
reset()
def fail(req, timeout=0): raise watcher.urllib.error.URLError("no route")
watcher.urllib.request.urlopen = fail
ok("desktop: no internet is not confirmed and nothing is marked sent", watcher.send_inbox(cfg, docs()) is False and not watcher.send_inbox.__defaults__[0]["sent"])

# the worker side (scan/worker.js): sends with fetch, keeps reading meanwhile, one sending at a time
wj = open(os.path.join(ROOT, "scan", "worker.js"), encoding="utf-8").read()
ok("worker: uploads go out with fetch, not the waiting request", "await fetch(r.url" in wj and "glue.send_next()" in wj and "glue.send_answer(st, txt)" in wj)
ok("worker: a frame's look doesn't wait for the upload (pump is started, not awaited)", "    pump();" in wj)
ok("worker: a server that never answers is given up on", "ac.abort()" in wj and "60000" in wj)
ok("worker: nothing to send leaves no sending in progress", "if (!r) return Promise.resolve();" in wj)
print(fails, "failed"); sys.exit(1 if fails else 0)
