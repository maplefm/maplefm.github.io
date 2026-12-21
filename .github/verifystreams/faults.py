"""Planted faults for verify_streams.py. A synthetic archive (git repo, branch live) with made-up stream publishes is
saved by the REAL writer (tools/streamvault.py run(), in-memory store, test-only key); the accounting record is made
by the real tools/accounting.py streams_day(). Then each fault is planted in a copy of the store and the verifier must
fail for the named reason. A crash never counts as a catch.

  INBOX_KEY=test-only python3 faults.py SITE_CHECKOUT
"""
import copy, contextlib, datetime, gzip, hashlib, io, json, os, subprocess, sys, tempfile, time

SITE = os.path.abspath(sys.argv[1])
HERE = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("INBOX_KEY", "test-only-key-02")
sys.path.insert(0, os.path.join(SITE, "tools")); sys.path.insert(0, HERE)
import streamvault, accounting, streamworld          # the writer, used only to build the synthetic store
import verify_streams as V                            # noqa: E402

T0 = int(datetime.datetime(2026, 12, 10, 6, tzinfo=datetime.timezone.utc).timestamp())
NOW = T0 + 3 * 86400


def mkrepo():
    d = tempfile.mkdtemp(prefix="arch-")
    g = lambda *a: subprocess.run(["git", "-C", d] + list(a), check=True, capture_output=True)
    g("init", "-q", "-b", "live"); g("config", "user.email", "t@example.invalid"); g("config", "user.name", "t")
    os.makedirs(os.path.join(d, "data"))
    rows = []
    for k in range(4):                  # 4 publishes across 2 days, a growing window, one sold flag flips
        t = T0 + k * 12 * 3600
        rows = rows + [{"s": "synthseller%d" % k, "i": "Synthetic Item %d" % k, "p": 1000 * (k + 1), "q": 1, "t": t, "c": 1}]
        if k == 2: rows[0] = dict(rows[0], so=True)
        posts = [{"by": "synthchan%d" % (k % 2), "src": "stream-shop", "at": t, "rows": [r for j, r in enumerate(rows) if j % 2 == k % 2] or rows[:1]},
                 {"by": "synthchanZ", "src": "stream-shop", "at": t, "rows": [{"s": "zsynth", "i": "Synthetic Z", "p": 5, "q": 1, "t": t}, {"s": "", "i": "Bad Row", "p": 1, "t": t}]}]
        json.dump(posts, open(os.path.join(d, "data", "streams.json"), "w"))
        env = dict(os.environ, GIT_COMMITTER_DATE="@%d" % (t + 60), GIT_AUTHOR_DATE="@%d" % (t + 60))
        subprocess.run(["git", "-C", d, "add", "-A"], check=True, env=env)
        subprocess.run(["git", "-C", d, "commit", "-q", "-m", "publish %d" % k], check=True, env=env)
    return d


def build():
    arch = mkrepo()
    store = {}
    get = lambda k: store.get(k)
    def put(k, b): store[k] = bytes(b)
    ls = lambda pre: {k: {"sha1": hashlib.sha1(v).hexdigest(), "size": len(v)} for k, v in store.items() if k.startswith(pre)}
    with contextlib.redirect_stdout(io.StringIO()):
        streamvault.run(arch, get, put, ls, now=NOW)
    pub = {"v": 2, "at": "x", "wh": [streamworld.public_key("synthchan0"), streamworld.public_key("synthchan1")],
           "zh": [streamworld.public_key("synthchanZ")], "pw": [], "px": [streamworld.pair_key("synthchan1", "synthseller3")]}
    class SW: pass
    place = lambda ch, r: (None if streamworld.pair_key(ch, r.get("s")) in set(pub["px"]) else
                           "Windia" if streamworld.public_key(ch) in set(pub["wh"]) else "Zenith" if streamworld.public_key(ch) in set(pub["zh"]) else None)
    idx = json.loads(store[streamvault.PRE + "index.json"])
    for d, e in idx.items():
        _, recs, _ = streamvault.S.open_sightings(d, store[e["key"]], e)
        rec = {"schema": accounting.SCHEMA, "day": d, "streams": accounting.streams_day(recs, place, True)}
        store["archive/accounting/%s.json" % d] = json.dumps(rec).encode()
    return arch, store, pub


def run(arch, store, pub):
    get = lambda k: store.get(k)
    ls = lambda pre: {k: {"sha1": hashlib.sha1(v).hexdigest(), "size": len(v)} for k, v in store.items() if k.startswith(pre)}
    V.FAIL.clear(); V.NOTE.clear()
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = V.main(arch, get=get, ls=ls, pub=pub, today="2026-12-13")
    return code, buf.getvalue()


def reseal(store, day, mutate):
    """change a day's current copy and keep its index entry consistent (a writer bug, not a broken file)"""
    idx = json.loads(store[streamvault.PRE + "index.json"]); e = idx[day]
    head, recs, _ = streamvault.S.open_sightings(day, store[e["key"]], e)
    recs = mutate(recs)
    _, plain = streamvault.S._pack_sightings(day, recs, head.get("posts", 0))
    blob = streamvault.S.seal(day, plain)
    store[e["key"]] = blob
    e.update(bytes=len(blob), sha1=hashlib.sha1(blob).hexdigest(), sightings=len(recs), sold=sum(bool(x["r"].get("so")) for x in recs),
             rejected=sum("bad" in x for x in recs))
    store[streamvault.PRE + "index.json"] = json.dumps(idx).encode()


fails = 0
def expect(name, res, want):
    global fails
    code, out = res
    caught = code == 1 and want in out
    print(("CAUGHT " if caught else "MISSED ") + name + ("" if caught else " | exit %s | %s" % (code, out.strip().splitlines()[-3:])))
    fails += not caught


arch, base, pub = build()
code, out = run(arch, base, pub)
print(out)
assert code == 0, "the clean synthetic store must pass"
day = sorted(d for d in json.loads(base[streamvault.PRE + "index.json"]))[0]

s = copy.deepcopy(base); reseal(s, day, lambda r: r[1:]); expect("F1 a row missing from the copy", run(arch, s, pub), "missing 1")
s = copy.deepcopy(base); reseal(s, day, lambda r: r + [r[0]]); expect("F2 a duplicate row", run(arch, s, pub), "duplicate rows")
s = copy.deepcopy(base); k = json.loads(s[streamvault.PRE + "index.json"])[day]["key"]; b = bytearray(s[k]); b[40] ^= 1; s[k] = bytes(b)
expect("F3 a corrupted byte", run(arch, s, pub), "differs from its index entry")
s = copy.deepcopy(base); k = json.loads(s[streamvault.PRE + "index.json"])[day]["key"]; del s[k]
expect("F4 the current copy gone from the store", run(arch, s, pub), "not in the store listing")
s = copy.deepcopy(base); reseal(s, day, lambda r: [dict(x, bad="incomplete") if i == 0 else x for i, x in enumerate(r)])
expect("F5 a complete row flagged incomplete", run(arch, s, pub), "wrong incomplete flag")
s = copy.deepcopy(base); reseal(s, day, lambda r: r + [dict(r[0], r=dict(r[0]["r"], p=999999))])
expect("F6 a row that no publish carried", run(arch, s, pub), "extra 1")
s = copy.deepcopy(base); a = json.loads(s["archive/accounting/%s.json" % day]); a["streams"]["Windia"]["collected_listings"] += 1
s["archive/accounting/%s.json" % day] = json.dumps(a).encode(); expect("F7 accounting off by one", run(arch, s, pub), "7 accounting")
d8 = [d for d in sorted(json.loads(base[streamvault.PRE + "index.json"])) if (json.loads(base["archive/accounting/%s.json" % d])["streams"].get("none") or {}).get("collected_listings")][0]
s = copy.deepcopy(base); a = json.loads(s["archive/accounting/%s.json" % d8]); n = a["streams"].pop("none")
a["streams"]["Windia"]["collected_listings"] += n["collected_listings"]; s["archive/accounting/%s.json" % d8] = json.dumps(a).encode()
expect("F8 listings of no world counted as Windia", run(arch, s, pub), "7 world %s Windia" % d8)
s = copy.deepcopy(base); idx = json.loads(s[streamvault.PRE + "index.json"]); e = idx[day]
old = dict(e); old["key"] = streamvault.PRE + day + ".v0-oldcopy.jsonl.gz.enc"
reseal(s, day, lambda r: r)                      # keep current
_, recs, _ = streamvault.S.open_sightings(day, base[e["key"]], e); recs = recs + [dict(recs[0], r=dict(recs[0]["r"], p=424242))]
_, plain = streamvault.S._pack_sightings(day, recs, 0); s[old["key"]] = streamvault.S.seal(day, plain)
idx = json.loads(s[streamvault.PRE + "index.json"]); idx[day]["old"] = [old]; s[streamvault.PRE + "index.json"] = json.dumps(idx).encode()
expect("F9 an older copy holds a row the current one lacks", run(arch, s, pub), "lacks 1 rows of an older copy")
s = copy.deepcopy(base); s[streamvault.PRE + "state.json"] = b"{}"
code, out = run(arch, s, pub); ok9 = code == 2
print(("CAUGHT " if ok9 else "MISSED ") + "F10 no checkpoint is 'could not run' (exit 2), never a pass"); fails += not ok9
print("%d planted fault(s) missed" % fails)
sys.exit(1 if fails else 0)
