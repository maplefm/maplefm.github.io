"""tools/look.py: asks for a look only when the server is silent, and not too often. No network. python3 tests/look.py [folder of look.py]"""
import glob, importlib.util, io, json, os, re, subprocess, sys, tempfile, contextlib, urllib.request
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
s = importlib.util.spec_from_file_location("look", os.path.join(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "tools"), "look.py")); L = importlib.util.module_from_spec(s); s.loader.exec_module(L)
def _no(*a, **k): raise OSError("no network in this test")
urllib.request.urlopen = _no
fails = n = 0
def ok(name, c, x=None):
    global fails, n; n += 1; fails += not c; print(("ok   " if c else "FAIL ") + name + ("" if c else " | %r" % (x,)))
T, M, H, KEY = 1800000000, 60, 3600, "made-up-key"
def go(server, state=None, now=T, github=204, key=KEY):
    """returns the word, the state, the requests to GitHub, the questions to the server, the waits"""
    it, asked, sent, w = iter(server), [], [], []
    def call(url, body=None, head=None):
        if url == L.ASK: asked.append(head); return next(it)
        sent.append((url, body, head)); return github
    try: a = L.look(key, state or {}, now, call, w.append)
    except Exception as e: a = ("crashed %r" % e, None)
    return a[0], a[1], sent, asked, w
a = go([200]); ok("it answers: one question, nothing asked for", a[0] == "fine" and not a[2] and len(a[3]) == 1 and not a[4], a)
a = go([0, 200]); ok("back after 20 seconds: nothing asked for", a[0] == "fine" and not a[2] and a[4] == [20], a)
a = go([0, 0]); ok("silent twice: asked once, and remembered", a[0] == "asked" and len(a[2]) == 1 and a[1] == {"last": T, "times": 1} and a[4] == [20], a)
u, b, h = a[2][0] if a[2] else ("", b"{}", {}); ok("it starts that one job on main, with the key in the header only", u.endswith("/owner-alarm.yml/dispatches") and json.loads(b) == {"ref": "main"} and h.get("Authorization") == "Bearer " + KEY and KEY not in u + b.decode(), a)
ok("the key never goes to the server", a[3] == [None, None], a[3])
ok("a server error is silence, being turned away isn't", [go([c, c])[0] for c in (500, 502, 503, 522, 530)] == ["asked"] * 5 and [go([c, c])[0] for c in (301, 401, 403, 404, 429)] == ["fine"] * 5)
ok("54 minutes later not again, after 55 it does", go([0, 0], {"last": T - 54 * M, "times": 1})[0] == "waits" and go([0, 0], {"last": T - 55 * M, "times": 1})[1] == {"last": T, "times": 2})
ok("after three in a row only every 6 hours", go([0, 0], {"last": T - 5 * H, "times": 3})[0] == "waits" and go([0, 0], {"last": T - 6 * H, "times": 3})[1] == {"last": T, "times": 4})
three = {"last": T - H, "times": 3}; ok("an answer 6 hours after the last request: the count starts again, not before", go([200], dict(three))[1] == three and go([200], {"last": T - 6 * H, "times": 3})[1] == {} and go([0, 200], {"last": T - 7 * H, "times": 3})[1] == {})
a = go([0, 0], {"last": 5, "times": 1}, github=404); ok("GitHub refuses: said, not remembered, so tried again next time", a[0] == "refused 404" and a[1] == {"last": 5, "times": 1}, a)
a = go([0, 0], key=""); ok("without the key nothing at all", a[0] == "off" and not a[2] and not a[3], a)
def day(up):
    """a day, asked every 10 minutes: how many jobs were started"""
    st, k = {}, 0
    for i in range(144):
        r = go([200 if up(i) else 0] * 2, st, T + i * 600); st = r[1]; k += len(r[2])
    return k
ok("a day of silence starts 6 jobs, a day without trouble none", day(lambda i: False) == 6 and day(lambda i: True) == 0, [day(lambda i: False), day(lambda i: True)])
ok("coming and going all day, seen by one price job: no more than 7 starts", all(0 < day(f) <= 7 for f in (lambda i: i % 2, lambda i: i % 3, lambda i: i % 12 < 6, lambda i: i % 40 < 20)), [day(f) for f in (lambda i: i % 2, lambda i: i % 3, lambda i: i % 12 < 6, lambda i: i % 40 < 20)])
def run(key, answers, before=None):
    p = tempfile.mkdtemp() + "/s.json"; o = io.StringIO(); it = iter(answers)
    if before is not None: open(p, "w").write(before)
    keep = L.look, sys.argv, os.environ.get("LOOK_KEY"); sys.argv = ["look.py", p]; os.environ["LOOK_KEY"] = key
    real = keep[0]; L.look = lambda k, st, now: (o.write("" if k == key.strip() else "key not trimmed"), real(k, st, now, lambda u, *a: next(it), lambda s: None))[1]
    try:
        with contextlib.redirect_stdout(o): L.main()
    except Exception as e: o.write("crashed %r" % e)
    finally: L.look, sys.argv = keep[:2]; os.environ.pop("LOOK_KEY")
    return o.getvalue(), open(p).read() if os.path.exists(p) else None
r = run(KEY, [0, 0, 204]); ok("the state is kept in the file, and the key is never printed", r[0] == "look: asked\n" and json.loads(r[1] or "{}").get("times") == 1, r)
ok("a broken state file is an empty one", all(run(KEY, [0, 0, 204], b)[0] == "look: asked\n" for b in ("", "[]", '{"last": null}', "{"))); ok("nothing is printed while all is well", run(KEY, [200]) == ("", None) and run("", []) == ("", None))
r = run(KEY + "\n", [0, 0, 401]); ok("a refused key is said by number only", r[0] == "look: refused 401\n", r)
# the job file
yml = {os.path.basename(p): open(p, encoding="utf-8").read() for p in glob.glob(os.path.join(ROOT, ".github", "workflows", "*.yml"))}
# the second place only reads how that repository's timed jobs ended (tools/aftercheck.py jobs); tests/aftercheck.py holds it to one step
ok("the key is in two job files, once each", {k: t.count("secrets.LOOK_KEY") for k, t in yml.items() if "LOOK_KEY" in t} == {"pump.yml": 1, "watchdog.yml": 1})
loop = yml["pump.yml"].split("- name: Loop")[1].split("run: |")[1]; lines = [l.strip() for l in loop.split("\n") if l.strip() and not l.strip().startswith("#")]
ok("the pump drops it before anything else runs and hands it to look.py alone", lines[1].startswith('lookkey="${LOOK_KEY:-}"; unset LOOK_KEY') and [l for l in lines[2:] if "lookkey" in l or "LOOK_KEY" in l] == ['if [ $(( now - lastlook )) -ge 600 ] && [ -f $T/look.py ]; then LOOK_KEY="$lookkey" timeout 60 python3 $T/look.py /tmp/look.json || true; lastlook=$now; fi'])
print("%d of %d failed" % (fails, n) if fails else "all %d passed" % n); sys.exit(1 if fails else 0)
