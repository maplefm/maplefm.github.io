"""Archive separation by period: the old repository is never changed, the new one starts from an exact
copy of its last state, history reads across the boundary as one, and the stream copy carries on across it without a
gap or a repeat. Made-up repositories and rows only; test-only key; in-memory store."""
import contextlib, gzip, io, json, os, shutil, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scanvault_fake as F
if os.environ.get("ARCHSPLIT_DIR"): sys.path.insert(0, os.environ["ARCHSPLIT_DIR"])      # tests/archsplit-faults.py
else: sys.path.insert(0, os.path.join(F.HERE, "tools"))
import archsplit as A, streamvault as SV

fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails.append(n)

T0 = 1797638400                       # 2026-12-19 00:00 UTC
base = tempfile.mkdtemp(prefix="archsplit-")
def g(d, *a, t=None):
    env = dict(os.environ, GIT_AUTHOR_NAME="made up", GIT_AUTHOR_EMAIL="made@up.invalid", GIT_COMMITTER_NAME="made up", GIT_COMMITTER_EMAIL="made@up.invalid")
    if t is not None: env.update(GIT_COMMITTER_DATE="@%d +0000" % t, GIT_AUTHOR_DATE="@%d +0000" % t)
    return subprocess.run(["git", "-C", d] + list(a), env=env, check=True, capture_output=True).stdout.decode()

def row(i, t): return {"s": "Madeup Seller %d" % i, "i": "Madeup Item %d" % (i % 5), "p": 500 + i, "q": 1, "t": t}

def commit(d, t, i, extra=True):
    os.makedirs(os.path.join(d, "data"), exist_ok=True)
    rows = [row(k, T0 + 60 * k) for k in range(max(0, i - 5), i + 1)]          # a moving window, like the reader's
    json.dump([{"at": "x", "by": "chan_a", "rows": rows, "src": "stream-shop"}], open(os.path.join(d, "data", "streams.json"), "w"))
    if extra: open(os.path.join(d, "data", "summary.json"), "w").write(json.dumps({"n": i}))
    open(os.path.join(d, "data", "blob.bin"), "wb").write(bytes(range(256)) * (i % 3 + 1))
    g(d, "add", "-A"); g(d, "commit", "-q", "-m", "pass %d" % i, t=t)

def refs(d): return g(d, "for-each-ref", "--format=%(refname) %(objectname)") + g(d, "rev-list", "--count", "--all")

old = os.path.join(base, "old"); g(base, "init", "-q", "-b", "live", old)
g(old, "config", "uploadpack.allowFilter", "true"); g(old, "config", "uploadpack.allowAnySHA1InWant", "true")
for i in range(30): commit(old, T0 + 600 * (i + 1), i)
before = refs(old)
old_head = A.head(old)

# seed
new = os.path.join(base, "new"); g(base, "init", "-q", "-b", "live", new)
g(new, "config", "uploadpack.allowFilter", "true"); g(new, "config", "uploadpack.allowAnySHA1InWant", "true")
# the seed commit's own date is fixed too (Dec 25 2026: it took the wall clock, so once real time passed NOW the stream
# copy's "before today" cut hid the seed and the planted fault "reads the seed as a publish" went uncaught)
os.environ["GIT_AUTHOR_DATE"] = os.environ["GIT_COMMITTER_DATE"] = "@%d +0000" % (T0 + 99999)
s = A.seed(old, new, "2027", "maplefm/clubfm-archive", now=T0 + 99999)
for k in ("GIT_AUTHOR_DATE", "GIT_COMMITTER_DATE"): os.environ.pop(k)
ok("seed: its commit date is the test's own, not the wall clock", int(g(new, "log", "-1", "--format=%ct", "live").strip()) == T0 + 99999)
ok("seed: the old repository is unchanged (every ref, every commit)", refs(old) == before)
ok("seed: the new repository has exactly one commit, with no parent", g(new, "rev-list", "--count", "live").strip() == "1" and A.seed_commit(new) == s)
ln = A.lineage(new)
ok("seed: lineage names the old repository, its last commit and its commit count", ln["previous"]["head"] == old_head and ln["previous"].get("commits") == 30 and ln["period"] == "2027", ln)
probs = A.verify(old, new)
ok("verify: a faithful seed passes", probs == [], probs)
g(new, "checkout", "-q", "live")
same = all(open(os.path.join(old, "data", f), "rb").read() == open(os.path.join(new, "data", f), "rb").read() for f in ("streams.json", "summary.json", "blob.bin"))
ok("seed: every working file reads byte for byte the same", same)
ok("seed: nothing of the old history is in the new repository (only the last state)", "pass 3" not in g(new, "log", "--all", "--format=%s"))
try: A.seed(old, new, "2027", "x"); refused = False
except SystemExit: refused = True
ok("seed: refuses a repository that already has a live branch", refused)

# the stream copy, run on the old period to its end
W = F.Worker()
gold = os.path.join(base, "oldclone"); subprocess.run(["git", "clone", "-q", "--filter=blob:none", "--no-checkout", "-b", "live", "file://" + old, gold], check=True, capture_output=True)
NOW = T0 + 3 * 86400
with contextlib.redirect_stdout(io.StringIO()): res = SV.run(gold, W.get, W.put, W.ls, now=NOW, sample=0)
ok("stream copy on the old period: every publish read", res["publishes"] == 30 and not SV.PROBLEMS, (res, SV.PROBLEMS))

# the new period moves on
for i in range(30, 35): commit(new, T0 + 600 * (i + 1), i)
gnew = os.path.join(base, "newclone"); subprocess.run(["git", "clone", "-q", "--filter=blob:none", "--no-checkout", "-b", "live", "file://" + new, gnew], check=True, capture_output=True)
with contextlib.redirect_stdout(io.StringIO()): res = SV.run(gnew, W.get, W.put, W.ls, now=NOW, sample=0)
ok("stream copy across the boundary: carries on from the seed, reads only the 5 new publishes", res["publishes"] == 5 and not SV.PROBLEMS and res["checkpoint_moved"], (res, SV.PROBLEMS))
ok("stream copy: checkpoint is the new period's last commit", json.loads(W.get("archive/streams/state.json"))["through"]["sha"] == A.head(new))
stored = set()
for k, v in W.data.items():
    d = SV.S._day_of(k)
    if d:
        for l in gzip.decompress(SV.S.unseal(d, v)).decode().split("\n")[1:-1]: stored.add(json.dumps(json.loads(l)["r"], sort_keys=True))
want = {json.dumps(row(k, T0 + 60 * k), sort_keys=True) for k in range(35)}
ok("stream copy across the boundary: every row of both periods stored, none twice", stored == want, (len(stored), len(want)))

# reading history across periods
order = A.chain([new, old])
ok("chain: periods ordered oldest first, whatever order they are given", order == [old, new] and A.chain([old, new]) == [old, new])
lg = A.log([new, old], ["data/streams.json"])
ok("log across periods: 35 publishes, the seed left out, oldest first", len(lg) == 35 and [x[2] for x in lg] == sorted(x[2] for x in lg) and s not in [x[1] for x in lg], len(lg))
ok("log across periods: the first 30 come from the old repository, the rest from the new", [x[0] for x in lg] == [old] * 30 + [new] * 5)
mid = A.log([old, new], ["data/streams.json"], since=T0 + 600 * 28, until=T0 + 600 * 32)
ok("a query that spans the boundary returns both sides", [x[0] for x in mid] == [old] * 3 + [new] * 2, [(os.path.basename(x[0]), x[2]) for x in mid])

# a stream copy behind the old period's end is not silently carried over: it must finish the old period first
W2 = F.Worker()
with contextlib.redirect_stdout(io.StringIO()): SV.run(gold, W2.get, W2.put, W2.ls, now=NOW, max_commits=10, sample=0)
with contextlib.redirect_stdout(io.StringIO()): res = SV.run(gnew, W2.get, W2.put, W2.ls, now=NOW, sample=0)
ok("stream copy behind the old period's end: stops and says so, reads nothing", res["publishes"] == 0 and any(p[1] == "checkpoint" for p in SV.PROBLEMS), (res, SV.PROBLEMS))

# verify catches what it must
old2 = os.path.join(base, "old2"); subprocess.run(["git", "clone", "-q", "-b", "live", "file://" + old, old2], check=True, capture_output=True)
commit(old2, T0 + 600 * 40, 40)
p2 = A.verify(old2, new)
ok("verify: the old branch moved after the seed copied it", any("no longer ends" in p for p in p2), p2)
bad = os.path.join(base, "bad"); g(base, "init", "-q", "-b", "live", bad)
A.seed(old, bad, "2027", "maplefm/clubfm-archive")
g(bad, "checkout", "-q", "live"); open(os.path.join(bad, "data", "summary.json"), "w").write("{}")
g(bad, "commit", "-q", "-a", "--amend", "--no-edit")
p3 = A.verify(old, bad)
ok("verify: a seed whose file differs from the old last tree", any("differ" in p for p in p3), p3)
bad2 = os.path.join(base, "bad2"); g(base, "init", "-q", "-b", "live", bad2)
A.seed(old, bad2, "2027", "maplefm/clubfm-archive")
g(bad2, "checkout", "-q", "live"); os.remove(os.path.join(bad2, "data", "blob.bin")); open(os.path.join(bad2, "data", "new.json"), "w").write("1")
g(bad2, "add", "-A"); g(bad2, "commit", "-q", "--amend", "--no-edit")
p4 = A.verify(old, bad2)
ok("verify: a seed missing a file, or holding one the old tree lacks", any("missing" in p for p in p4) and any("does not have" in p for p in p4), p4)
p5 = A.verify(old, old)
ok("verify: a repository with no lineage is not a seed", p5 and "no lineage" in p5[0], p5)

# a blob-filtered clone of the old period (how the real archive is read) seeds from a source URL holding the contents
thin = os.path.join(base, "thin"); subprocess.run(["git", "clone", "-q", "--bare", "--filter=blob:none", "-b", "live", "file://" + old, thin], check=True, capture_output=True)
fromurl = os.path.join(base, "fromurl"); g(base, "init", "-q", "-b", "live", fromurl)
A.seed(thin, fromurl, "2027", "maplefm/clubfm-archive-2026", source="file://" + old)
p6 = A.verify(thin, fromurl)
ok("seed from a source URL: a blob-filtered old clone gives a faithful seed", p6 == [] and A.lineage(fromurl)["previous"]["repo"] == "maplefm/clubfm-archive-2026", p6)
other = os.path.join(base, "other"); g(base, "init", "-q", "-b", "live", other); commit(other, T0, 0)
wrong = os.path.join(base, "wrong"); g(base, "init", "-q", "-b", "live", wrong)
try: A.seed(thin, wrong, "2027", "x", source="file://" + other); took = True
except (SystemExit, subprocess.CalledProcessError): took = False
ok("seed from a source URL: a source without the old last commit is refused", not took and not subprocess.run(["git", "-C", wrong, "rev-parse", "-q", "--verify", "live"], capture_output=True).stdout)

# recovery: the old period stays readable whole from its own repository
rc = os.path.join(base, "recover"); subprocess.run(["git", "clone", "-q", "--mirror", "file://" + old, rc], check=True, capture_output=True)
ok("recovery: a fresh clone of the old period has every commit the seed recorded", int(g(rc, "rev-list", "--count", ln["previous"]["head"])) == ln["previous"].get("commits"))

shutil.rmtree(base)
print("\narchive separation: %d failed" % len(fails))
sys.exit(1 if fails else 0)
