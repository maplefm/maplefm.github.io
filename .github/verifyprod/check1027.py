"""One-time production check of the Worker release with PR 1027 (Dec 21 2026 13:36Z), thread 02. Read-only GETs, no
sign-in. Prints counts and pass/fail only: never a tag or a name."""
import json, random, sys, urllib.request, urllib.error
API = "https://api.maplefm.gg"; FAIL = []
def res(ok, m): print(("ok   " if ok else "FAIL ") + m, flush=True); FAIL.append(m) if not ok else None
def get(path):
    try:
        with urllib.request.urlopen(urllib.request.Request(API + path, headers={"User-Agent": "clubfm-prodcheck-02"}), timeout=60) as r: return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e: return e.code, e.read().decode("utf-8", "replace")
for label, path in (("cached", "/public/earners"), ("fresh", "/public/earners?nocache=%d" % random.randrange(10**9))):
    st, body = get(path)
    try: d = json.loads(body)
    except ValueError: d = None
    tags = (d or {}).get("tags") if isinstance(d, dict) else None
    ok = st == 200 and isinstance(tags, dict)
    res(ok, "/public/earners (%s): status %d, shape {from, tags}: %s" % (label, st, ok))
    if ok:
        vals = list(tags.values())
        res(all(v is True for v in vals), "/public/earners (%s): %d tags, %d values true, %d values anything else" % (label, len(vals), sum(1 for v in vals if v is True), sum(1 for v in vals if v is not True)))
        res(isinstance(d.get("from"), str) and len(d["from"]) == 10, "/public/earners (%s): 'from' date present" % label)
st, body = get("/earn/status")
try: s = json.loads(body)
except ValueError: s = None
res(st == 200 and isinstance(s, dict) and s.get("signedIn") is False, "/earn/status signed out: status %d, signedIn false" % st)
st, _ = get("/admin/payouts"); res(st in (401, 403), "/admin/payouts without sign-in: status %d" % st)
st, body = get("/public/links"); res(st == 200, "/public/links (chosen names, by design): status %d" % st)
print("RESULT:", "all checks passed" if not FAIL else "%d check(s) failed" % len(FAIL))
sys.exit(1 if FAIL else 0)
