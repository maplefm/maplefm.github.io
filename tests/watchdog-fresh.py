"""Fresh prices says why prices are stale (Dec 18 2026): quiet scanners or a stopped pump. Runs the whole watchdog
against a fake GitHub and a fake site, no network, synthetic data only.
   python3 tests/watchdog-fresh.py [path/to/watchdog.py]
Each scenario prints "ok   <name>" or "FAIL <name>: why". A scenario whose watchdog run crashes prints
"CRASH <name>" and counts as a failure of the harness, never as a caught fault."""
import io, json, os, runpy, subprocess, sys, tempfile, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WD = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, "tools", "watchdog.py")

if os.environ.get("WDF_CHILD"):
    # child: fake network, then the real watchdog
    import urllib.request, urllib.error
    sc = json.loads(os.environ["WDF_CHILD"]); NOWMS = sc["now"] * 1000
    log = open(os.environ["WDF_LOG"], "a")

    class R(io.BytesIO):
        def __init__(self, status, body):
            super().__init__(body.encode()); self.status = status

    def fake(req, timeout=None):
        url = req.full_url if hasattr(req, "full_url") else req
        method = req.get_method() if hasattr(req, "get_method") else "GET"
        if method == "POST":
            log.write(json.dumps({"post": url}) + "\n"); log.flush()
            return R(204, "")
        if "live/data/live.sig" in url:
            if sc.get("sig") is None:
                raise urllib.error.HTTPError(url, 404, "nf", {}, None)
            return R(200, json.dumps({"at": NOWMS - sc["sig"] * 60000, "v": "abc"}))
        if "live/data/summary-public.json" in url:
            return R(200, json.dumps({"rows": [{"i": i} for i in range(300)], "at": NOWMS}))
        if "live/data/health.json" in url:
            return R(200, json.dumps({"flags": [], "at": NOWMS}))
        if "api.github.com" in url:
            if sc.get("gh_down"):
                raise urllib.error.URLError("down")
            iso = lambda m: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(sc["now"] - m * 60))
            if "/commits?sha=live" in url:
                cs = [{"commit": {"message": msg, "committer": {"date": iso(age)}}} for msg, age in sc.get("commits", [])]
                return R(200, json.dumps(cs))
            if "/actions/workflows/pump.yml/runs" in url or "/actions/runs?" in url:
                runs = [{"id": 1, "name": "Live pump", "event": "workflow_dispatch", "status": "in_progress" if sc.get("pump_running") else "completed",
                         "conclusion": None if sc.get("pump_running") else "success", "run_attempt": 1,
                         "created_at": iso(30), "updated_at": iso(1)}]
                return R(200, json.dumps({"workflow_runs": runs}))
            raise urllib.error.HTTPError(url, 404, "nf", {}, None)
        raise urllib.error.HTTPError(url, 404, "nf", {}, None)

    urllib.request.urlopen = fake
    time.time = lambda: sc["now"]
    stub = tempfile.mkdtemp(); os.makedirs(os.path.join(stub, "playwright"))
    open(os.path.join(stub, "playwright", "__init__.py"), "w").write("raise ImportError('no browser in tests')\n")
    sys.path.insert(0, stub)
    sys.argv = [WD, os.environ["WDF_OUT"]]
    runpy.run_path(WD, run_name="__main__")
    sys.exit(0)


def run(sc, token=True):
    d = tempfile.mkdtemp(); out, logp = os.path.join(d, "wd.json"), os.path.join(d, "log")
    open(logp, "w").close()
    env = dict(os.environ, WDF_CHILD=json.dumps(sc), WDF_LOG=logp, WDF_OUT=out, GITHUB_REPOSITORY="example/site")
    env.pop("GITHUB_TOKEN", None)
    if token:
        env["GITHUB_TOKEN"] = "synthetic-test-token"
    p = subprocess.run([sys.executable, os.path.abspath(__file__), WD], env=env, capture_output=True, text=True, timeout=120)
    if p.returncode != 0 or not os.path.exists(out):
        return None, p.stderr[-400:]
    wd = json.load(open(out))
    fp = [c for c in wd["checks"] if c["name"] == "Fresh prices"][0]
    posts = [json.loads(l)["post"] for l in open(logp) if l.strip()]
    return {"ok": fp["ok"], "detail": fp["detail"], "fix": fp["fix"], "pump_restart": any("pump.yml/dispatches" in u for u in posts)}, ""


NOW = 1797000000
CASES = [
    # name, scenario, token, expectations
    ("dec17-replay-quiet-scanners", {"now": NOW, "sig": 120, "commits": [("Watchdog status", 1), ("Live pump: prices and ranks", 3)], "pump_running": True}, True,
     {"ok": False, "fix": "scanners", "has": "scanners are quiet", "pump_restart": False}),
    ("pump-stopped-gets-restarted", {"now": NOW, "sig": 120, "commits": [("Watchdog status", 2), ("Live pump: prices and ranks", 95)], "pump_running": False}, True,
     {"ok": False, "fix": "pump", "has": "no pump is running", "pump_restart": True}),
    ("pump-hung-is-named", {"now": NOW, "sig": 90, "commits": [("Live pump: prices and ranks", 60)], "pump_running": True}, True,
     {"ok": False, "fix": "pump", "has": "may be stuck", "pump_restart": False}),
    ("newest-commit-not-the-pump", {"now": NOW, "sig": 100, "commits": [("Watchdog status", 1), ("Share images", 4), ("Live pump: prices and ranks", 80)], "pump_running": False}, True,
     {"ok": False, "fix": "pump", "has": "no pump is running", "pump_restart": True}),
    ("fresh-is-green", {"now": NOW, "sig": 5, "commits": [], "pump_running": True}, True,
     {"ok": True, "fix": None, "has": "updated 5 min ago", "pump_restart": False}),
    ("just-under-45-is-green", {"now": NOW, "sig": 44, "commits": [], "pump_running": True}, True,
     {"ok": True, "fix": None, "has": "updated 44 min ago", "pump_restart": False}),
    ("at-45-is-red", {"now": NOW, "sig": 46, "commits": [("Live pump: prices and ranks", 2)], "pump_running": True}, True,
     {"ok": False, "fix": "scanners", "has": "no new scans for 46 min", "pump_restart": False}),
    ("no-token-keeps-old-wording", {"now": NOW, "sig": 120, "commits": [], "pump_running": False}, False,
     {"ok": False, "fix": "pump", "has": "updated 120 min ago", "pump_restart": False}),
    ("github-down-is-unknown-not-a-guess", {"now": NOW, "sig": 120, "gh_down": True}, True,
     {"ok": False, "fix": "pump", "has": "updated 120 min ago"}),
    ("no-signature", {"now": NOW, "sig": None, "commits": [], "pump_running": True}, True,
     {"ok": False, "fix": "pump", "has": "no signature"}),
]

fails = 0
for name, sc, token, want in CASES:
    got, err = run(sc, token)
    if got is None:
        print(f"CRASH {name}: {err.strip().splitlines()[-1] if err.strip() else 'no output'}"); fails += 1; continue
    why = []
    if got["ok"] != want["ok"]: why.append(f"ok {got['ok']} want {want['ok']}")
    if got["fix"] != want["fix"]: why.append(f"fix {got['fix']!r} want {want['fix']!r}")
    if want["has"] not in got["detail"]: why.append(f"detail {got['detail']!r} lacks {want['has']!r}")
    if "pump_restart" in want and got["pump_restart"] != want["pump_restart"]: why.append(f"pump restart {got['pump_restart']} want {want['pump_restart']}")
    print(("FAIL " + name + ": " + "; ".join(why)) if why else ("ok   " + name + ": " + got["detail"]))
    fails += bool(why)
sys.exit(1 if fails else 0)
