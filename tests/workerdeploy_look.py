"""The look-only run: reads production with the credential, names every refusal, writes nothing. Stand-ins only.
  python3 tests/workerdeploy_look.py"""
import os, sys, io, json, contextlib, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "tools"), os.path.join(ROOT, "tests")]
with contextlib.redirect_stdout(io.StringIO()):
    try: import workerdeploy as W; import importlib.util as u; sp = u.spec_from_file_location("rehearsal", os.path.join(ROOT, "tests", "workerdeploy.py")); T = u.module_from_spec(sp); sp.loader.exec_module(T)
    except SystemExit: pass
fails = []; n = 0; modes = []; Real = W.Cloudflare
def ok(name, cond, detail=""):
    global n; n += 1; print(("ok   " if cond else "FAIL ") + name + ("" if cond else "  " + str(detail)[:300]))
    if not cond: fails.append(name)
W.node_check = lambda name, src: True
def look(cf=None, gh=None, commit=None, exp=None, verified=True):
    cf = cf or T.FCF(); exp = dict(exp or T.EXP, verified=verified); out = io.StringIO()
    W.Git, W.GitHub, W.Cloudflare = (lambda root: T.FGit()), (lambda r, t: gh or T.FGH()), (lambda a, t, w, read_only=False: (modes.append(read_only), cf)[1])
    os.environ.update(DEPLOY_AUDIT=os.path.join(tempfile.mkdtemp(), "audit.json"), CLOUDFLARE_API_TOKEN="SECRETVALUE-token", CLOUDFLARE_ACCOUNT_ID="SECRETVALUE-account", DEPLOY_APPROVED="environment:production-worker")
    real = json.load; W.json.load = lambda f: exp
    try:
        with contextlib.redirect_stdout(out): code = W.main(["look", "--commit", commit or T.C["c2"]])
    except Exception as e: code = "crashed: " + type(e).__name__
    finally: W.json.load = real
    try: said = json.loads(out.getvalue())
    except ValueError: said = {}
    return code, {"refusals": [], "live": {}, "settings": None, **said}, cf, out.getvalue()
def why(r): return [x[0] for x in r["refusals"]]
def wrote(cf): return [c for c in cf.calls if c.startswith(("upload", "promote"))]

code, r, cf, text = look()
ok("all in order: exit 0, no refusal", code == 0 and r["refusals"] == [], r)
ok("nothing is uploaded or promoted, even with approval and everything in order", not wrote(cf) and cf.active()["version"] == "v0", cf.calls)
ok("it did read production: the credential's reach and the settings", {"list", "settings"} <= set(cf.calls), cf.calls)
ok("it says what is live and how many settings there are", r["live"].get("version") == "v0" and r["settings"] == 3, r)
ok("no value, token or account is printed", "SECRETVALUE" not in text)
code, r, cf, _ = look(verified=False)
ok("the settings list not marked verified yet: reported, exit 0", code == 0 and why(r) == ["expectation-unverified"], r)
code, r, cf, _ = look(cf=T.FCF(running=None))
ok("production without a commit record yet: reported, exit 0", code == 0 and why(r) == ["unknown-running-commit"], r)
code, r, cf, text = look(cf=T.FCF(sees=("clubfm-accounts", "fieldbook-tracker")))
ok("a key that reaches another server: exit 2, and the other server is not named", code == 2 and why(r) == ["credential-too-broad"] and "fieldbook" not in text, r)
code, r, cf, _ = look(cf=T.FCF(bindings=[{"name": "ACCOUNTS", "kind": "kv_namespace"}, {"name": "SITE", "kind": "plain_text"}]))
ok("a setting missing in production: exit 2", code == 2 and why(r) == ["missing-binding"] and not wrote(cf), r)
code, r, cf, _ = look(gh=T.FGH(checks={"smoke": "failure", "market": "success"}))
ok("a failed site check says nothing about the key: listed, exit 0", code == 0 and why(r) == ["checks"], r)
code, r, cf, _ = look(gh=T.FGH(env=False))
ok("no approval place for releases yet: listed, exit 0", code == 0 and why(r) == ["approval-unavailable"], r)
class Down(T.FCF):
    def visible_workers(self): raise ConnectionError("SECRETVALUE-address")
code, r, cf, text = look(cf=Down())
ok("Cloudflare not answering: exit 2, said plainly, no address printed", code == 2 and why(r) == ["unreachable"] and "SECRETVALUE" not in text, r)
def with_reach(opens=(), unclear=()): c = T.FCF(); c.opens, c.unclear = list(opens), list(unclear); return look(cf=c)
code, r, cf, _ = with_reach(["databases"])
ok("a key that also opens databases: exit 2, and it says so", code == 2 and why(r) == ["credential-too-broad"] and "databases" in str(r["refusals"]), r)
code, r, cf, _ = with_reach(unclear=["file storage"])
ok("a right that could not be checked: exit 2, never taken for a no", code == 2 and why(r) == ["credential-reach-unknown"], r)
cf = T.FCF(); cf.opens = ["databases"]; code, rec, cf = T.run(cf=cf)
ok("a real deploy refuses that key too, before anything is written", code == 2 and T.reasons(rec) == ["credential-too-broad"] and T.untouched(cf), rec)
ok("look opens Cloudflare read-only", modes and all(modes), modes)

# the real reader, against made-up answers: addresses by their ending -> (status, body)
def answers(over=None, zones=(200, {"result": []})):
    asked = []
    def urlopen(req, timeout=0):
        path = req.full_url.split("/client/v4", 1)[1].split("?")[0]; asked.append((req.get_method(), path))
        st, body = zones if path == "/zones" else next((v for k, v in (over or {}).items() if path.endswith(k)), (403, None))
        if st == "down": raise ConnectionError("SECRETVALUE-address")
        if st != 200: raise W.urllib.error.HTTPError(req.full_url, st, "no", {}, None)
        x = io.BytesIO(json.dumps(body).encode()); x.status = 200; return x
    W.urllib.request.urlopen = urlopen; return asked
real = Real("acct", "tok", "clubfm-accounts", read_only=True)
asked = answers(); ok("a narrow key opens nothing else", real.reach() == ([], []))
ok("nine places are asked, each only read", len(asked) == 9 and all(m == "GET" for m, _ in asked), asked)
found = []
for name, path in Real.ELSEWHERE.items():
    answers({path: (200, {"result": []})}); found.append(real.reach() == ([name], []))
ok("each of the eight kinds of right is found by itself, even when its list is empty", len(found) == 8 and all(found), found)
answers(zones=(200, {"result": [{"name": "SECRETVALUE"}]})); ok("a right on a web address is found, and its name is not repeated", real.reach() == (["web addresses"], []))
bad = []
for st in (404, 429, 500, "down"):
    answers({"/d1/database": (st, None)}, zones=(st, None)); bad.append(real.reach() == ([], ["databases", "web addresses"]))
ok("missing, busy, broken or no answer is unknown, not a no", all(bad), bad)
asked = answers()
try: real.upload({"index.js": ""}, {}); wrote_it = True
except Exception as e: wrote_it = getattr(e, "code", "") != "read-only"
ok("read-only: an upload is refused before anything is sent", not wrote_it and not asked, asked)
wf = open(os.path.join(ROOT, "tools", "worker-deploy.proposed.yml")).read()
ok("the job offers look, and runs it with its own command", "options: [plan, look, deploy, rollback]" in wf and '[ "$ACTION" = look ]; then\n            python3 tools/workerdeploy.py look --commit "$COMMIT"' in wf)
t = open(os.path.join(ROOT, ".github", "workflows", "server-look.yml")).read(); body = "\n".join(l.split("#")[0] for l in t.splitlines())
ok("the trial job can only look: one command, by hand, on main, no other key", body.count("tools/workerdeploy.py") == 1 and "tools/workerdeploy.py look " in body and "DEPLOY_APPROVED" not in body
   and body.split("on:\n")[1].split("permissions")[0].split() == ["workflow_dispatch:"] and "refs/heads/main" in body and sorted(set(__import__("re").findall(r"secrets\.(\w+)", body))) == ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_LOOK_KEY"])
ok("the trial job writes nowhere and gives the key to one step", ": write" not in body and body.count("secrets.CLOUDFLARE_LOOK_KEY") == 1 and body.index("secrets.") > body.index("- name: Look"))
for k in ("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"): os.environ.pop(k, None)
o = io.StringIO()
with contextlib.redirect_stdout(o): code = W.main(["look", "--commit", T.C["c2"]])
ok("without a key it says so and stops", code == 2 and "no credential" in o.getvalue(), o.getvalue())
print("\n%d checks, %d failed" % (n, len(fails))); sys.exit(1 if fails else 0)
