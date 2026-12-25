"""A repeated upload never earns twice. Made-up installs, sellers and items, synthetic posts only, no live address.
Runs the real path: tools/inbox.py reads the posts and writes the site's copy, tools/credits.py credits from that copy.

    python3 tests/credit-resend.py          exits 1 if any check fails
"""
import base64, datetime, json, os, sys, tempfile, time, zlib
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import inbox, credits as C

fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)

NOW = int(time.time()) // 60 * 60
SC, WT = "e5e5e5e5e5e5e5e5", "f6f6f6f6f6f6f6f6"     # the scanner and a witness, two made-up installs
def iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat()
def row(t, sold=False, n=0, stats=False, item="Synth Blade", price=150000, seller="SynSellerOne"):
    r = {"s": seller, "i": item, "p": price, "q": 1, "t": t, "_o": n, "r": "FM3", "c": 4}
    if sold: r["so"] = True
    if stats: r["x"] = {"SLOTS": 7, "UP": 0, "WATK": 40}
    return r
SEQ = [0]
def post(sid, rows, at, name):
    SEQ[0] += 1
    z = base64.b64encode(zlib.compress(json.dumps([{"src": "watcher-shop", "at": iso(at), "rows": rows}]).encode())).decode()
    return [iso(at), json.dumps({"v": 2, "id": sid, "seq": SEQ[0], "k": 0, "n": 1, "z": z, "ver": "2026.12.24.5", "nm": name})]
def sales(posts):
    """sale credits per scanner name, and first-stats (hover) credits, from these posts through both tools"""
    inbox.DROPS.clear()
    st = inbox.merge({"ids": {}}, sorted(posts, key=lambda p: p[0]), set())
    d = tempfile.mkdtemp(); json.dump(inbox.publish(st), open(os.path.join(d, "inbox.json"), "w"))
    C.STRICT = True; C.KNOWN.clear() if hasattr(C, "KNOWN") and isinstance(C.KNOWN, set) else None
    obs = C.observations(d)
    got = C.credits(obs, NOW - 10 * 86400, NOW + 86400)
    sale = {}
    for t, who, seller, price, others, consistent, wit, cold in got:
        if consistent and others: sale[who] = sale.get(who, 0) + 1
    hov = {}
    for k, (t, who) in C.HOVERS.items(): hov[who] = hov.get(who, 0) + 1
    return sale, hov

# the store keeps one row per listing (its newest look), so a sale counts as watched when someone else saw it sold too
base = [post(WT, [row(NOW - 1700, sold=True)], NOW - 1690, "Witness"),          # the witness saw it sold
        post(SC, [row(NOW - 3600)], NOW - 3590, "Scanner")]                     # the scanner saw it for sale
sold = post(SC, [row(NOW - 1800, sold=True)], NOW - 1790, "Scanner")            # then saw it sold
s, _ = sales(base + [sold])
ok("R0 one sale, seen sold by the scanner and a witness: 1 credit", s.get("Scanner") == 1, s)
s, _ = sales(base + [sold, list(sold)])
ok("R1 the same upload arriving twice: still 1", s.get("Scanner") == 1, s)
again = post(SC, [row(NOW - 900, sold=True)], NOW - 890, "Scanner")               # 15 minutes later, a new upload, same slot
s, _ = sales(base + [sold, again])
ok("R2 the same sold slot sent again in a new upload 15 minutes later: still 1 credit in all", sum(s.values()) == 1, s)
# known, not a double credit: the store keeps a listing's newest look, so the scanner's later re-read moves its sale
# time after the witness's, and the one credit goes to whoever now looks first (here the witness)
late = post(SC, [row(NOW - 600, sold=True)], NOW - 590, "Scanner")
s, _ = sales(base + [sold, again, late, list(late)])
ok("R3 sent four times, two of them identical: still 1 credit in all", sum(s.values()) == 1, s)
two = post(SC, [row(NOW - 1800, sold=True, n=0), row(NOW - 1800, sold=True, n=1)], NOW - 1790, "Scanner")
open2 = post(SC, [row(NOW - 3600, n=0), row(NOW - 3600, n=1)], NOW - 3590, "Scanner")
w2 = post(WT, [row(NOW - 1700, sold=True, n=0), row(NOW - 1700, sold=True, n=1)], NOW - 1690, "Witness")
s, _ = sales([w2, open2, two, list(two)])
ok("R4 two copies of one listing sold (and that upload twice): 2, not 4 and not 1", s.get("Scanner") == 2, s)
# next day: the sold slot is still in the shop (mesos not collected) and is read again in a new day file
nd = NOW + 86400 - 3600 if datetime.datetime.fromtimestamp(NOW, datetime.timezone.utc).hour < 23 else NOW + 3600
s, _ = sales(base + [sold, post(SC, [row(nd - 7200, sold=True)], nd - 7190, "Scanner")])
ok("R5 the uncollected sold slot read again the next day: still 1", s.get("Scanner") == 1, s)
eq = post(SC, [row(NOW - 3000, stats=True, item="Synth Helm", price=90000)], NOW - 2990, "Scanner")
_, h = sales([eq, list(eq), post(SC, [row(NOW - 2000, stats=True, item="Synth Helm", price=90000)], NOW - 1990, "Scanner")])
ok("R6 an equipment read with stats, sent three times: 1 first-stats credit", h.get("Scanner") == 1, h)
print(len(fails), "failed"); sys.exit(1 if fails else 0)
