"""One-time production check of the Worker release with PRs 1013 + 1014 (deployed Dec 21 2026 12:20:26Z), thread 02.
Read-only GETs. Prints counts and pass/fail only: never a tag, key value, row, seller or listing.
  python3 check1013.py TAGS_FILE     (env INBOX_PULL_KEY; TAGS_FILE = one install tag per line, built from the archive)"""
import json, os, re, sys, urllib.request, urllib.error
API = "https://api.maplefm.gg"
TAGS = [t.strip() for t in open(sys.argv[1]) if t.strip()]
FAIL = []
def res(ok, m): print(("ok   " if ok else "FAIL ") + m, flush=True); FAIL.append(m) if not ok else None
def get(path, key=None):
    h = {"User-Agent": "clubfm-prodcheck-02"}
    if key: h["Authorization"] = "Bearer " + key
    try:
        with urllib.request.urlopen(urllib.request.Request(API + path, headers=h), timeout=120) as r: return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e: return e.code, e.read().decode("utf-8", "replace")
def tag_hits(body): return sum(body.count('"inbox":"' + t) + body.count('"inbox":"fast-' + t) + body.count('"inbox": "' + t) for t in TAGS)
def exact(body): return sum(body.count('"' + t + '"') + body.count('"fast-' + t + '"') for t in TAGS)   # a bare value equal to a tag (could be a seller name)
print("install tags known from the archive: %d" % len(TAGS))
res(len(TAGS) > 0, "the tag list is not empty (else the absence checks below prove nothing)")
for world in ("", "zenith"):
    q = "?world=" + world if world else ""
    st, body = get("/data/live" + q)
    try: d = json.loads(body)
    except ValueError: d = None
    docs = [x for v in (d or {}).values() if isinstance(v, list) for x in v if isinstance(x, dict)]
    keys = [x.get("inbox") for x in docs if x.get("inbox") is not None]
    bad = [k for f, v in (d or {}).items() if isinstance(v, list) for k in (x.get("inbox") for x in v if isinstance(x, dict)) if k is not None and not (re.fullmatch(r"m-[0-9a-f]{12}", str(k)) or (f == "data/fast.json" and re.fullmatch(r"pub-[0-9a-f]{12}", str(k))))]
    res(st == 200 and len(docs) > 0, "/data/live %s signed out: %d documents (status %d)" % (world or "windia", len(docs), st))
    res(not bad, "/data/live %s: all %d document keys are m- or pub- stand-ins (%d other)" % (world or "windia", len(keys), len(bad)))
    res(tag_hits(body) == 0, "/data/live %s: no install tag as a document key (%d hits, %d bytes)" % (world or "windia", tag_hits(body), len(body)))
    print("note /data/live %s: %d bare values equal to a tag anywhere in the body (0 expected; a seller could share the text)" % (world or "windia", exact(body)))
for world in ("", "zenith"):
    q = "?world=" + world if world else ""
    st, body = get("/data/fast" + q)
    try: d = json.loads(body)
    except ValueError: d = None
    docs = (d or {}).get("docs") if isinstance(d, dict) else d
    docs = docs if isinstance(docs, list) else []
    nonpub = sum(1 for x in docs if isinstance(x, dict) and x.get("inbox") is not None and not str(x["inbox"]).startswith("pub-"))
    res(st == 200 and nonpub == 0 and tag_hits(body) == 0, "/data/fast %s: %d documents, %d without a pub- key, %d tag hits (status %d)" % (world or "windia", len(docs), nonpub, tag_hits(body), st))
st, body = get("/scanners/presence")
res(st == 200 and tag_hits(body) == 0 and exact(body) == 0, "/scanners/presence: %d tag keys, %d bare tag values (status %d)" % (tag_hits(body), exact(body), st))
for path in ("/inbox/held?count=1", "/inbox/held?after=0"):
    st, body = get(path)
    res(st == 403, "%s without the key: status %d (403 expected)" % (path, st))
st, body = get("/inbox/held?count=1", os.environ.get("INBOX_PULL_KEY"))
try: c = json.loads(body)
except ValueError: c = None
cc = (c or {}).get("counts") if isinstance(c, dict) else None
nums = {k: v for k, v in cc.items() if isinstance(v, (int, float)) and not isinstance(v, bool)} if isinstance(cc, dict) else {}
res(st == 200 and isinstance(cc, dict) and "rows" not in (c or {}), "/inbox/held?count=1 with the pump key: status %d, counts only (fields %s): %s" % (st, ",".join(sorted(cc or {})), json.dumps(nums, sort_keys=True)))
st, body = get("/public/earners")
try: e = json.loads(body); n = len(e) if isinstance(e, list) else len(e.get("earners") or e.get("rows") or []) if isinstance(e, dict) else -1
except ValueError: n = -1
res(st == 200 and n >= 0, "/public/earners (Earn route alive): status %d, %d entries" % (st, n))
st, _ = get("/admin/payouts")
res(st in (401, 403), "/admin/payouts without sign-in: status %d (401/403 expected, not an error)" % st)
print("RESULT:", "all checks passed" if not FAIL else "%d check(s) failed" % len(FAIL))
sys.exit(1 if FAIL else 0)
