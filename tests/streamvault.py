"""Stream preservation (Cycle 8, section 5): thread 03's six recovery cases and the rules in tools/streamvault.py,
against a made-up archive history (a local git repository, read through a blob-filtered partial clone like the job's)
and the in-memory Worker store (tests/scanvault_fake.py). Made-up channels, sellers and items; test-only key."""
import contextlib, gzip, io, json, os, shutil, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scanvault_fake as F
if os.environ.get("STREAMVAULT_DIR"): sys.path.insert(0, os.environ["STREAMVAULT_DIR"])     # tests/streamvault-faults.py
else: sys.path.insert(0, os.path.join(F.HERE, "tools"))
import streamvault as SV

fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails.append(n)

T0 = 1797638400                    # 2026-12-19 00:00 UTC (made-up history Dec 19-21; "now" is Dec 22 or later)
D19, D20, D21 = "2026-12-19", "2026-12-20", "2026-12-21"
NOW = T0 + 3 * 86400 + 3600        # Dec 22 01:00 UTC

def row(i, t, so=False, c=1, s=None, **kw):
    r = {"s": s or "Madeup Seller %d" % i, "i": "Madeup Item %d" % (i % 7), "p": 1000 + i, "q": 1, "r": "FM%d" % (i % 20 + 1), "t": t, "c": c}
    if so: r["su"] = 1; r["so"] = True
    r.update(kw)
    return r

class Hist:
    """the archive repository: each publish() is one commit of data/streams.json, like the reader's"""
    def __init__(self):
        self.base = tempfile.mkdtemp(prefix="svtest-")
        self.origin = os.path.join(self.base, "origin")
        self.g("init", "-q", "-b", "live", self.origin, cwd=self.base)
        self.g("config", "uploadpack.allowFilter", "true"); self.g("config", "uploadpack.allowAnySHA1InWant", "true")
        self.g("config", "user.name", "made up"); self.g("config", "user.email", "made@up.invalid")
        os.makedirs(os.path.join(self.origin, "data"))
        self.clone = None
    def g(self, *a, cwd=None, t=None):
        env = dict(os.environ)
        if t is not None: env.update(GIT_COMMITTER_DATE="@%d +0000" % t, GIT_AUTHOR_DATE="@%d +0000" % t)
        return subprocess.run(["git"] + list(a), cwd=cwd or self.origin, env=env, check=True, capture_output=True).stdout.decode()
    def publish(self, t, posts, path="data/streams.json"):
        with open(os.path.join(self.origin, path), "w") as f: json.dump(posts, f)
        self.g("add", path); self.g("commit", "-q", "-m", "streams", t=t)
        return self.g("rev-parse", "HEAD").strip()
    def partial(self):
        """the job's view: a blob-filtered clone with no file contents, fetched as needed"""
        if self.clone: shutil.rmtree(self.clone)
        self.clone = os.path.join(self.base, "clone%d" % len(os.listdir(self.base)))
        subprocess.run(["git", "clone", "-q", "--filter=blob:none", "--no-checkout", "-b", "live", "file://" + self.origin, self.clone], check=True, capture_output=True)
        return self.clone
    def update(self):
        subprocess.run(["git", "-C", self.clone, "fetch", "-q", "--update-head-ok", "--filter=blob:none", "origin", "+live:live"], check=True, capture_output=True)
        return self.clone

def post(by, rows, at="2026-12-19T00:00:00-06:00", src="stream-shop"):
    return {"at": at, "by": by, "rows": rows, "src": src}

def go(W, gitdir, now=NOW, mx=None, sample=0):
    """one run; an exception is returned as {"error": ...} so a check can fail on it without the suite crashing"""
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        try: res = SV.run(gitdir, W.get, W.put, W.ls, now=now, max_commits=mx, sample=sample)
        except BaseException as e: res = {"error": type(e).__name__, "publishes": -1, "rebuilt": 0, "checkpoint_moved": False}
    return res, list(SV.PROBLEMS), out.getvalue()

def key_of(W, day):
    ix = json.loads(W.get("archive/streams/index.json") or b"{}")
    return (ix.get(day) or {}).get("key")

def lines_of(W, day, key=None):
    key = key or key_of(W, day)
    if not key or key not in W.data: return []
    return [json.loads(l) for l in gzip.decompress(SV.S.unseal(day, W.data[key])).decode().split("\n")[1:-1]]

def stored(W):
    """day -> set of (channel, src, row) the store holds, read back independently"""
    out, probs = SV.check(W.get, W.ls)
    got = {}
    for k in W.data:
        d = SV.S._day_of(k)
        if not d: continue
        lines = gzip.decompress(SV.S.unseal(d, W.data[k])).decode().split("\n")[1:-1]
        for l in lines:
            x = json.loads(l); got.setdefault(d, set()).add(json.dumps([x["h"], x["src"], x["r"]], sort_keys=True))
    return got, out, probs

def replay(h, before):
    """every distinct row the git history carries, by day, straight from the publishes (the test's own reading)"""
    log = h.g("log", "--format=%H %ct", "live").split("\n")
    got = {}
    for line in log:
        if not line: continue
        sha, ct = line.split(); ct = int(ct)
        if ct >= before: continue
        for p in json.loads(h.g("show", "%s:data/streams.json" % sha)):
            for r in p["rows"]:
                got.setdefault(SV.day_of(r["t"]), set()).add(json.dumps([p["by"], p["src"], r], sort_keys=True))
    return got

MID = lambda d: SV.utc_midnight(d)

def base_history():
    h = Hist()
    a = [row(i, T0 + 600 + i) for i in range(6)]
    b = [row(10 + i, T0 + 86400 + 900 + i) for i in range(5)]
    c = [row(20 + i, T0 + 2 * 86400 + 900 + i) for i in range(4)]
    h.publish(T0 + 700, [post("chan_a", a[:3])])
    h.publish(T0 + 900, [post("chan_a", a[:3]), post("chan_b", a[3:])])
    for k in range(5):          # the window repeats the same rows in every publish
        h.publish(T0 + 1000 + k * 180, [post("chan_a", a[:3]), post("chan_b", a[3:], at="2026-12-19T00:%02d:00-06:00" % (10 + k))])
    h.publish(T0 + 86400 + 1000, [post("chan_a", a[:3]), post("chan_b", a[3:] + b)])
    a2 = [dict(a[0], c=2)] + a[1:3]                     # the read count of one row went up: a changed row
    a2[1] = dict(a2[1], su=1, so=True)                 # and one row sold
    h.publish(T0 + 86400 + 2000, [post("chan_a", a2), post("chan_b", a[3:] + b)])
    h.publish(T0 + 2 * 86400 + 1000, [post("chan_a", a2), post("chan_b", a[3:] + b), post("chan_c", c, src="stream-chat")])
    return h, a, b, c

# 1. a first run saves every finished day; the stored rows equal the git-history replay (restore test, case 6)
h, a, b, c = base_history()
W = F.Worker()
res, probs, log = go(W, h.partial())
ok("first run: no problems", not probs, probs)
ok("first run: every publish read, checkpoint moved", res["publishes"] == 10 and res["checkpoint_moved"], res)
got, out, cprobs = stored(W)
ok("restore: independent read finds no problem", not cprobs, cprobs)
ok("restore: stored rows equal the git replay, every day", got == replay(h, MID("2026-12-22")), {d: len(v) for d, v in got.items()})
ok("three days stored", sorted(got) == [D19, D20, D21], sorted(got))
st = json.loads(W.get("archive/streams/state.json") or b"{}")
ok("state: checkpoint is the last publish", (st.get("through") or {}).get("sha") == h.g("rev-parse", "live").strip() and st.get("commits") == 10, st.get("through"))
ok("encrypted: CFMT1 files, no seller or channel text in the store", all(v[:5] == b"CFMT1" for k, v in W.data.items() if k.endswith(".enc")) and not any(b"Madeup" in v or b"chan_" in v for k, v in W.data.items() if k.endswith(".enc")))
ok("log holds counts only (no seller, item or channel names)", "Madeup" not in log and "chan_" not in log, log[:300])
import hashlib, hmac
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
k19 = key_of(W, D19)
inbox_key = hmac.new(os.environ["INBOX_KEY"].encode(), b"clubfm-sightings-v1", hashlib.sha256).digest()
try: blob = W.data[k19]; AESGCM(inbox_key).decrypt(blob[5:17], blob[17:], D19.encode()); cross = True
except Exception: cross = False
ok("its own key: the inbox sightings key cannot open a streams copy", k19 and not cross)
ok("the inbox sightings store is untouched", not any(k.startswith("archive/sightings/") for k in W.data) and any(k.startswith("archive/streams/") for k in W.data))

# 4. duplicates: one row in many publishes is one line; a changed read count or a sold flip is a new line; records()
#    makes them one listing, sold once, reads as metadata
day19 = lines_of(W, D19)
ok("duplicates: 6 rows in 9 publishes -> 6 lines, plus 2 changed versions = 8", len(day19) == 8, len(day19))
recs = SV.records(day19)
ok("records: 6 listings on Dec 19", len(recs) == 6, len(recs))
sold = [e for e in recs.values() if e["sold"]]
ok("records: one sold listing, sold once", len(sold) == 1)
ok("records: reads is metadata, the largest read count", max([e["reads"] for e in recs.values()] or [0]) == 2)
ok("records: first and last publish kept", all(e["first"] <= e["last"] for e in recs.values()) and any(e["first"] != e["last"] for e in recs.values()))
ok("upload id: each line names the publish (commit) that first carried it", all(len(x["up"]) == 40 for x in day19))

# two channels showing the same row are two observations, never merged
hx = Hist(); same = row(1, T0 + 100)
hx.publish(T0 + 200, [post("chan_x", [same]), post("chan_y", [same])])
Wx = F.Worker(); go(Wx, hx.partial())
gx, _, _ = stored(Wx)
ok("same row on two channels: two lines", len(gx.get(D19, ())) == 2, gx)
shutil.rmtree(hx.base)

# 2. nothing new: a second run reads nothing and writes nothing
before = dict(W.data)
res, probs, log = go(W, h.update())
ok("rerun with nothing new: no problems, nothing written", not probs and W.data == before and res["publishes"] == 0, (probs, res))

# 3. a late publish: a row for Dec 19 first published on Dec 22 goes into a NEW copy of Dec 19; the old copy stays
late = row(99, T0 + 5000)
h.publish(MID("2026-12-22") + 600, [post("chan_a", a[:3] + [late])])
res, probs, log = go(W, h.update(), now=NOW + 86400)
ix = json.loads(W.get("archive/streams/index.json") or b"{}")
ok("late publish: no problems", not probs, probs)
e19 = ix.get(D19) or {}
ok("late publish: Dec 19 has a second copy, the first is kept", e19.get("key") != k19 and any(v["key"] == k19 for v in e19.get("old", [])) and k19 in W.data, e19.get("key"))
got, out, cprobs = stored(W)
ok("late publish: the late row is stored on its own day", any('"Madeup Seller 99"' in x for x in got.get(D19, ())))
ok("late publish: restore still clean", not cprobs, cprobs)

# 1. a missing day object is reported and rebuilt from git history in the same run
k20 = key_of(W, D20)
W.data.pop(k20, None); W.meta.pop(k20, None)
res, probs, log = go(W, h.update(), now=NOW + 86400)
ok("missing copy: reported (this run exits 1)", any(p[1] == D20 and "missing" in p[2] for p in probs), probs)
ok("missing copy: rebuilt from history in the same run", res["rebuilt"] == 1 and "rebuilt from git history" in log, (res, log[-400:]))
got, out, cprobs = stored(W)
ok("missing copy: after the rebuild, Dec 20 equals the git replay", got.get(D20) == replay(h, MID("2026-12-23"))[D20])
res, probs, log = go(W, h.update(), now=NOW + 86400)
ok("missing copy: the next run is clean", not probs, probs)

# 2. an interrupted write: nothing indexed points at a partial copy, the checkpoint does not move, the next run finishes
h.publish(MID("2026-12-22") + 3600, [post("chan_d", [row(200 + i, MID("2026-12-22") + 3000 + i) for i in range(3)])])
th = (json.loads(W.get("archive/streams/state.json") or b"{}").get("through"))
W.on_put = lambda k, body: body[: len(body) // 2] if "2026-12-22" in k and k.endswith(".enc") else None
res, probs, log = go(W, h.update(), now=NOW + 86400)
W.on_put = None
ix = json.loads(W.get("archive/streams/index.json") or b"{}")
ok("interrupted write: reported", any("2026-12-22" == p[1] for p in probs), probs)
ok("interrupted write: the index lists no copy of the day", "2026-12-22" not in ix or not ix["2026-12-22"].get("sha1"), ix.get("2026-12-22"))
ok("interrupted write: checkpoint not moved", (json.loads(W.get("archive/streams/state.json") or b"{}").get("through")) == th)
res, probs, log = go(W, h.update(), now=NOW + 86400)
ok("interrupted write: the next run saves it whole", not probs and key_of(W, "2026-12-22"), probs)

# 5. overlapping periods and order: chunked backfill (two publishes a run) gives exactly the same stored rows
W2 = F.Worker()
g2 = h.partial()
for k in range(20):
    res, probs, log = go(W2, g2, now=NOW + 86400, mx=2)
    ok("chunked backfill run %d: no problems" % k, not probs, probs) if probs else None
    if res["publishes"] == 0: break
got2, _, p2 = stored(W2)
got1, _, _ = stored(W)
ok("chunked backfill: same rows as one run, every day", got1 == got2 and not p2, ({d: len(v) for d, v in got1.items()}, {d: len(v) for d, v in got2.items()}))
ok("chunked backfill: checkpoint reaches the end", (json.loads(W2.get("archive/streams/state.json") or b"{}").get("through") or {}).get("sha") == h.g("rev-parse", "live").strip())
ok("chunked backfill: each later day has a single copy (no version churn from chunking)",
   all(not e.get("old") for d, e in json.loads(W2.get("archive/streams/index.json") or b"{}").items() if d != D19 and d != D20))

# today is never read: a publish of the current UTC day waits for the next night
h.publish(MID("2026-12-23") + 60, [post("chan_e", [row(300, MID("2026-12-23") + 30)])])
res, probs, log = go(W, h.update(), now=MID("2026-12-23") + 7200)
ok("today's publishes wait for tomorrow", res["publishes"] == 0 and not key_of(W, "2026-12-23"), res)

# incomplete rows are kept, marked, and never become listings
h.publish(MID("2026-12-23") + 120, [post("chan_e", [{"s": "", "i": "Madeup Item 1", "p": None, "t": MID("2026-12-23") + 100}])])
res, probs, log = go(W, h.update(), now=MID("2026-12-24") + 60)
d23 = lines_of(W, "2026-12-23")
ok("incomplete row: kept and marked", sum("bad" in x for x in d23) == 1 and len(d23) == 2, d23)
ok("incomplete row: never a listing", len(SV.records(d23)) == 1 and len(d23) == 2)

# the checkpoint is gone from history (rewritten or pruned): stop and say so, read nothing
W.put("archive/streams/state.json", json.dumps({"schema": SV.SCHEMA, "through": {"sha": "0" * 40, "t": 1}, "commits": 1, "days": {}}).encode())
before = {k: v for k, v in W.data.items() if k.endswith(".enc")}
res, probs, log = go(W, h.update(), now=MID("2026-12-24") + 60)
ok("checkpoint not in history: reported, nothing read or written", any(p[1] == "checkpoint" for p in probs) and res["publishes"] == 0 and "error" not in res and {k: v for k, v in W.data.items() if k.endswith(".enc")} == before, (probs, res))

# an unreadable checkpoint stops the run (never read as "start over")
W.put("archive/streams/state.json", b"{not json")
res, probs, log = go(W, h.update(), now=MID("2026-12-24") + 60)
ok("unreadable checkpoint: the run stops", res.get("error") is not None and {k: v for k, v in W.data.items() if k.endswith(".enc")} == before, res)

shutil.rmtree(h.base)
print("\nstream vault: %d failed" % len(fails))
sys.exit(1 if fails else 0)
