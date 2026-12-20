"""Reused upload keys: two different uploads under one (scanner id, seq) are both read, an exact resend once.

The Worker stamps a partner post with seq = Date.now(), so two posts it handles in the same millisecond share
(id, seq) with different contents. tools/inbox.py payloads() kept the parts of an upload under (id, seq) only, so the
later post replaced the earlier one before anything read it (Dec 4-19 2026: 819 rows, 258 of them sold, never
reached the site or the sales ledger). Synthetic posts only: made-up scanner ids, sellers and items; counts printed.

    python3 tests/inbox-reused-seq.py          exits 1 if any check fails
"""
import base64, datetime, json, os, sys, time, zlib
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import inbox

fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)

NOW = int(time.time())
SID, SID2 = "a1a1a1a1a1a1a1a1", "b2b2b2b2b2b2b2b2"          # made-up scanner install ids
SEQ = NOW * 1000                                             # one millisecond, reused


def iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def sale(tag, n=1, so=True):
    """n made-up rows of one made-up seller; the tag names the upload they belong to"""
    return [dict({"s": "SynSeller" + tag, "i": "Synth Item %s%d" % (tag, i), "p": 1000 + i, "q": 1, "t": NOW - 60, "_o": 0},
                 **({"so": True} if so else {})) for i in range(n)]


def z_of(rows):
    docs = [{"src": "watcher-shop", "at": iso(NOW - 60).replace("Z", "+00:00"), "rows": rows}]
    return base64.b64encode(zlib.compress(json.dumps(docs).encode())).decode()


def posts(sid, seq, rows, arr, n=1, u=None):
    """the Worker's posts of one upload, one per part: [arrival, message]; u: the Worker's own upload id (Cycle 8)"""
    z = z_of(rows); cut = [z[k * len(z) // n:(k + 1) * len(z) // n] for k in range(n)]
    return [[iso(arr), json.dumps(dict({"v": 2, "id": sid, "seq": seq, "k": k, "n": n, "z": cut[k], "ver": "simple.2"}, **({"u": u} if u else {})))] for k in range(n)]


def read(rows):
    """payloads() as merge() gets them: [(sid, -, sellers in the upload, arrival, upload id)]. The upload id (the
    sales ledger's, seq and CRC-32 of the upload) is there only where the ledger hook is; elsewhere it is None."""
    inbox.DROPS.clear()
    out = []
    for sid, nm, v, docs, reg, ver, arr, *up in inbox.payloads(rows, set(), NOW):
        sel = sorted({r["s"] for d in docs for r in d["rows"]})
        out.append((sid, None, sel, arr, up[0] if up else None))
    return out


def sellers(got): return sorted(s for g in got for s in g[2])


# R1 single-part uploads: same id and seq, different content, same millisecond (the partner's case)
A, B = posts(SID, SEQ, sale("A"), NOW - 30), posts(SID, SEQ, sale("B"), NOW - 30)
got = read(A + B)
ok("R1 two single-part uploads under one key are both kept", sellers(got) == ["SynSellerA", "SynSellerB"], got)
HAVE_IDS = bool(got) and got[0][4] is not None
ok("R1 they get different upload ids" + ("" if HAVE_IDS else " (no upload ids on this branch: n/a)"), not HAVE_IDS or len({g[4] for g in got}) == 2, got)

# R2 an exact resend (same content, later arrival) is one upload, with its first arrival and the same id
got2 = read(A + B + posts(SID, SEQ, sale("A"), NOW - 5))
ok("R2 an exact resend counts once", sellers(got2) == ["SynSellerA", "SynSellerB"], got2)
ok("R2 the resend keeps the first arrival and the same upload id", sorted((g[3], g[4]) for g in got2) == sorted((g[3], g[4]) for g in got), got2)

# R3 multipart uploads under one key, parts interleaved (two requests handled side by side): never mixed
A2, B2 = posts(SID, SEQ, sale("C", 60), NOW - 20, n=2), posts(SID, SEQ, sale("D", 60), NOW - 20, n=2)
got = read([A2[0], B2[0], A2[1], B2[1]])
ok("R3 two 2-part uploads under one key, interleaved, are both kept", sellers(got) == sorted(["SynSellerC", "SynSellerD"]), got)
ok("R3 each upload holds only its own rows (no part of one inside the other)", sorted(len(g[2]) for g in got) == [1, 1], got)

# R4 another order, plus an exact resend of one part
got = read([A2[0], B2[0], B2[1], A2[0], A2[1]])
ok("R4 any part order and a resent part: still exactly the two uploads", sellers(got) == ["SynSellerC", "SynSellerD"], got)

# R5 a complete upload and the first part of another one: the complete one is kept, the other waits (not mixed, not
# lost: it is read once its last part arrives)
got = read([A2[0], A2[1], B2[0]])
ok("R5 complete upload kept while a second one under its key is incomplete", sellers(got) == ["SynSellerC"], got)
got = read([A2[0], A2[1], B2[0], B2[1]])
ok("R5 and the second is read once complete", sellers(got) == ["SynSellerC", "SynSellerD"], got)
got = read([A2[0], B2[0], B2[1]])
ok("R5 the other way round", sellers(got) == ["SynSellerD"], got)

# R6 one key, a single-part and a 2-part upload
got = read(posts(SID, SEQ, sale("E"), NOW - 10) + posts(SID, SEQ, sale("F", 60), NOW - 10, n=2))
ok("R6 a 1-part and a 2-part upload under one key are both kept", sellers(got) == ["SynSellerE", "SynSellerF"], got)

# R7 ordinary traffic is read exactly as before: distinct keys, parts out of order, a resent part, an incomplete upload
G = posts(SID, SEQ + 1, sale("G"), NOW - 50); H = posts(SID, SEQ + 2, sale("H", 60), NOW - 49, n=3)
I = posts(SID2, SEQ + 1, sale("I"), NOW - 48); J = posts(SID2, SEQ + 3, sale("J", 60), NOW - 47, n=2)
got = read(G + [H[2], H[0], H[1], H[0]] + I + J[:1])
ok("R7 ordinary uploads: each once, in seq order, incomplete one left out",
   [(g[0], g[2]) for g in got] == [(SID, ["SynSellerG"]), (SID2, ["SynSellerI"]), (SID, ["SynSellerH"])], got)
ok("R7 the incomplete upload is counted as before", inbox.DROPS.get("incomplete upload") == 1, inbox.DROPS)
ok("R7 a multipart upload's arrival is its first part's", [g[3] for g in got if g[2] == ["SynSellerH"]] == [NOW - 49], got)

# R8 end to end through merge and publish: every sold row of both uploads reaches the site's copy
rows = posts(SID, SEQ, sale("K", 3), NOW - 30) + posts(SID, SEQ, sale("L", 4), NOW - 30)
docs = inbox.build(rows)
pub = sorted(r["s"] for d in docs for r in d["rows"] if r.get("so"))
ok("R8 published: all 7 sold rows of both uploads", pub == ["SynSellerK"] * 3 + ["SynSellerL"] * 4, "%d sold rows published" % len(pub))

# R9-R11 the Worker's own upload id u (Cycle 8, worker/src/upload.js): uploads under one (id, seq) with different u
# are grouped apart, so they never need the combination search, and one with the same bytes as another is still its own
U1, U2, U3 = "1" * 32, "2" * 32, "3" * 32
A3, B3 = posts(SID, SEQ, sale("M", 60), NOW - 20, n=2, u=U1), posts(SID, SEQ, sale("N", 60), NOW - 20, n=2, u=U2)
got = read([A3[0], B3[0], B3[1], A3[1]])
ok("R9 two 2-part uploads under one key with their own u: both kept, each whole", sellers(got) == ["SynSellerM", "SynSellerN"] and sorted(len(g[2]) for g in got) == [1, 1], got)
got = read(A3 + posts(SID, SEQ, sale("M", 60), NOW - 20, n=2, u=U3))
ok("R10 the same bytes in two uploads with different u: two uploads, two ids", len(got) == 2 and len({g[4] for g in got}) == 2, got)
got = read(A3 + A3[:1])
ok("R11 an exact resend of a part with the same u: one upload", sellers(got) == ["SynSellerM"] and len(got) == 1, got)
got = read([A3[0]] + posts(SID, SEQ, sale("O", 60), NOW - 20, n=2)[1:])
ok("R11 a part with u never completes an upload without it (or the other way round)", got == [] and inbox.DROPS.get("incomplete upload") == 2, (got, inbox.DROPS))
bad = [[iso(NOW - 20), json.dumps(dict(json.loads(p[1]), u="not-an-id"))] for p in posts(SID, SEQ + 9, sale("P"), NOW - 20)]
got = read(bad)
ok("R11 a malformed u is ignored (read as a post without one)", sellers(got) == ["SynSellerP"], got)

print("%d checks failed" % len(fails) if fails else "all checks passed")
sys.exit(1 if fails else 0)
