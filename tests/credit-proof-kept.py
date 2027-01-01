"""A sale that was proven once stays proven, and nothing is credited that never was.

A sale earns when the scanner saw the listing open before, or someone else saw it sold too. A scanner's file keeps only its
latest look at a listing, so the look that proved a sale can be gone on the next run, and the credit went with it. From the
date in pay.json "proof_from" on, credits.py remembers each proven sale in the private ledger. Without that date nothing
changes. Made-up sellers, items and scanners only.

    python3 tests/credit-proof-kept.py          exits 1 if any check fails
"""
import datetime, json, os, subprocess, sys, tempfile
from zoneinfo import ZoneInfo
ROOT = os.environ.get("SITE_ROOT") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ET = ZoneInfo("America/New_York")
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)

now = datetime.datetime.now(ET)
MON = (now - datetime.timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
LAST = MON - datetime.timedelta(days=7)                          # last week: always over, always inside the inbox
def at(day, h, m=0): return int((LAST + datetime.timedelta(days=day, hours=h, minutes=m)).timestamp())
def row(t, sold=0, seller="SynSeller", item="Synth Ore", price=5000, q=1): return dict({"s": seller, "i": item, "p": price, "q": q, "t": t, "r": "FM3", "c": 4}, **({"so": True} if sold else {}))
def doc(who, rows, tag=None): return {"src": "watcher-shop", "at": datetime.datetime.fromtimestamp(max(r["t"] for r in rows) + 60, datetime.timezone.utc).isoformat(), "who": who, "inbox": (tag or who.lower()[-4:]) + "00", "rows": rows}

class Site:
    """credits.py run again and again on changing scans, with one ledger, as the pump does"""
    def __init__(self, since=LAST, links=None, **pay):
        self.d = tempfile.mkdtemp(); self.led = os.path.join(self.d, "led"); json.dump({}, open(self.led, "w")); self.links = links or {}
        self.pay = dict({"strict": True, "rate_per_100": 1, "witness_credit": 0.25}, **pay)
        if since: self.pay["proof_from"] = since.date().isoformat()
    def run(self, *docs, zenith=()):
        p = lambda n: os.path.join(self.d, n); os.makedirs(p("data"), exist_ok=True)
        zen = [dict(d, rows=[dict(r, w="Zenith") for r in d["rows"]]) for d in zenith]
        for n, x in (("data/inbox.json", docs), ("data/inbox-zenith.json", zen), ("pay", self.pay), ("links", self.links), ("none", {})): json.dump(x, open(p(n), "w"))
        r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "credits.py"), p("data"), p("out"), p("pay"), p("none"), p("links"), self.led, p("none"), p("none")], capture_output=True, text=True)
        if r.returncode: raise SystemExit("CRASHED\n" + r.stderr)
        o = json.load(open(p("out"))); self.ledger = json.load(open(self.led))
        return {x["tag"]: x for x in [w for w in o["weeks"] if w["start"] == LAST.date().isoformat()][0]["rows"]}
def got(rows, tag="anna"): r = rows.get(tag) or {}; return r.get("verified", 0), r.get("self", 0), r.get("dropped", 0)

A = doc("SynAnna", [row(at(2, 10), 1)]); PROOF = doc("SynBert", [row(at(2, 11), 1)]); LATER = doc("SynBert", [row(at(2, 12), 0, item="Synth Cap")])

s = Site(since=None); r1 = got(s.run(A, PROOF)); r2 = got(s.run(A, LATER))
ok("without the date: the old rule, the sale loses its proof", (r1, r2) == ((1, 0, 0), (0, 0, 1)), (r1, r2)); ok("... and the ledger remembers nothing", "proven" not in s.ledger)
s = Site(); r1 = got(s.run(A, PROOF)); r2 = got(s.run(A, LATER)); r3 = got(s.run(A))
ok("the look that proved it is gone: the sale stays credited", (r1, r2, r3) == ((1, 0, 0),) * 3, (r1, r2, r3))
ok("... the ledger holds no seller or item", not any(x in json.dumps(s.ledger["proven"]).lower() for x in ("synseller", "synth ore")), s.ledger["proven"])
s = Site(); s.run(A, PROOF); r = got(s.run(A, PROOF)); ok("the same scans again: still one credit", r == (1, 0, 0), r)
s = Site(); r = got(s.run(A, LATER)); ok("never proven: never credited", r == (0, 0, 1), r)

two = doc("SynAnna", [row(at(2, 10), 1), row(at(2, 10), 1)])
s = Site(); s.run(A, PROOF); r = got(s.run(two)); ok("one proven, a second one sold later and not proven: one credit", r == (1, 0, 1), r)
r = got(s.run(two, doc("SynBert", [row(at(2, 13), 1), row(at(2, 13), 1)]))); ok("... until someone sees that one sold too: two", r == (2, 0, 0), r)
r = got(s.run(two)); ok("... and both stay", r == (2, 0, 0), r)
moved = doc("SynAnna", [row(at(2, 15), 1)]); s = Site(); s.run(A, PROOF); r = got(s.run(moved)); ok("the scanner looks at the sold slot again later: still that one sale", r == (1, 0, 0), r)
far = doc("SynAnna", [row(at(4, 15), 1)]); s = Site(); s.run(A, PROOF); r = got(s.run(far)); ok("the same listing sold two days later isn't that sale", r == (0, 0, 1), r)
other = doc("SynAnna", [row(at(2, 10), 1, seller="SynOther")]); s = Site(); s.run(A, PROOF); r = got(s.run(other)); ok("another seller's sale doesn't use the proof", r == (0, 0, 1), r)
s = Site(); s.run(A, PROOF); r = s.run(doc("SynCarl", [row(at(2, 10), 1)])); ok("another scanner's sale doesn't use the proof", got(r, "carl") == (0, 0, 1), got(r, "carl"))
s = Site(since=LAST + datetime.timedelta(days=3)); s.run(A, PROOF); r = got(s.run(A)); ok("a sale before the date keeps the old rule", r == (0, 0, 1), r)
P1, SEEN = doc("SynAnna", [row(at(3, 9), 1)]), doc("SynBert", [row(at(4, 8, 30), 1), row(at(4, 8, 30), 1)])
s = Site(); s.run(P1, SEEN); r = got(s.run(doc("SynAnna", [row(at(2, 12), 1)]), doc("SynAnna", [row(at(3, 10), 1), row(at(3, 10), 1)]), SEEN))
ok("an earlier sale that turns up unproven doesn't take the proof of the one still proven", r == (1, 0, 1), r)
s = Site(); s.run(A, PROOF); r = got(s.run(A, doc("SynAnna", [row(at(2, 20), 0)]), doc("SynAnna", [row(at(3, 9), 1)])))
ok("the shop restocks and the same listing sells again, seen open first: the proven sale stays, the new one counts half", r == (1, 1, 0), r)

# how it was proven counts the same afterwards
own = doc("SynAnna", [row(at(2, 9), 0), row(at(2, 10), 1)]); s = Site(); r1 = got(s.run(own)); r2 = got(s.run(A))
ok("seen open first by the same scanner, that look gone: half a credit, as before", (r1, r2) == ((0, 1, 0),) * 2, (r1, r2))
s = Site(); w = lambda rows: [x["witnessed"] for x in rows.values() if "SynBert".lower() in x["person"]]; r1 = w(s.run(A, PROOF)); r2 = w(s.run(A, LATER)); ok("the scanner who confirmed the sale keeps that credit too", r1 == r2 == [1], (r1, r2))
P2, L2 = (dict(d, inbox="be4700") for d in (PROOF, LATER)); s = Site(unpaid_tags=["be47"]); s.run(A, P2); r = s.run(A, L2); ok("a scanner paid outside the site proves it and still earns nothing", got(r) == (1, 0, 0) and not any("synbert" in x["person"] for x in r.values()), list(r))
s = Site(); s.run(A, PROOF); s.links = {"anna": "SynOne", "bert": "SynOne"}; r = s.run(A, LATER); ok("two scanners that turn out to be one person don't prove each other", got(r) == (0, 0, 1), got(r))
s = Site(); s.run(A, PROOF); s.links = {"anna": "SynOne"}; r = s.run(A); ok("a scanner linked to its account later keeps its proven sales", got(r) == (1, 0, 0), got(r))

# a scanner's name changes when it is linked to an account ("Guest-aa00" becomes the account's name); its install tag doesn't
SOLD, SEEN, CAP = [row(at(2, 10), 1)], [row(at(2, 11), 1)], [row(at(2, 12), 0, item="Synth Cap")]
def by(rows): return {x["person"]: (x["verified"], x["dropped"], x["witnessed"]) for x in rows.values()}
G = [doc("Guest-aa00", SOLD, "aa00"), doc("Guest-bb00", SEEN, "bb00")]
for n, docs in (("the seller of the credit uploads last", [doc("SynOne", SEEN, "bb00"), doc("SynOne", SOLD, "aa00")]), ("the witness uploads last", [doc("SynOne", SOLD, "aa00"), doc("SynOne", SEEN, "bb00")]), ("the witness's scans are gone", [doc("SynOne", SOLD, "aa00")])):
    s = Site(); s.run(*G); s.links = {"aa00": "SynOne", "bb00": "SynOne"}; r = by(s.run(*docs)); ok("two scanners linked to one account, " + n + ": they no longer prove each other", r == {"synone": (0, 1, 0)}, r)
for n, seen in (("its look still there", SEEN), ("its look gone", CAP)):
    s = Site(); s.run(*G); s.links = {"bb00": "SynBobby"}; r = by(s.run(G[0], doc("SynBobby", seen, "bb00"))); ok("a witness links its account, " + n + ": paid once, under the new name", r == {"guest-aa00": (1, 0, 0), "synbobby": (0, 0, 1)}, r)
s = Site(unpaid_tags=["bb00"]); s.run(*G); r = by(s.run(G[0])); ok("a scanner paid outside the site, its scans gone: still no pay for it", r == {"guest-aa00": (1, 0, 0)}, r)
s = Site(links={"aa00": "SynOne", "cc00": "SynOne"}); s.run(doc("SynOne", SOLD, "aa00"), doc("SynOne", CAP, "cc00"), G[1]); r = by(s.run(doc("SynOne", CAP, "cc00"), doc("SynOne", SOLD, "aa00"), doc("Guest-bb00", CAP, "bb00")))
ok("one account with two scanners keeps a proven sale, whichever uploads last", r.get("synone") == (1, 0, 0), r)
s = Site(links={"aa00": "SynOne", "cc00": "SynOne"}); s.run(doc("SynOne", SOLD, "aa00"), doc("SynOne", SEEN, "cc00"), G[1]); r = by(s.run(doc("SynOne", SEEN, "cc00")))
ok("... and also when the scanner that made it has no scans left", r.get("synone") == (1, 0, 0), r)
# the bonus for a room nobody else had read in a day: the looks that rule it out can be gone on a later run too
cr = lambda rows: rows["anna"]["credits"]
BEFORE = doc("SynBert", [row(at(2, 9), 0, item="Synth Cap"), row(at(2, 11), 1)])
s = Site(cold_bonus=0.5); r = [cr(s.run(A, BEFORE)), cr(s.run(A, LATER)), cr(s.run(A))]; ok("someone else had read the room before, those looks gone: the sale stays, and no bonus comes on top", r == [1, 1, 1], r)
s = Site(cold_bonus=0.5); r = [cr(s.run(A, PROOF)), cr(s.run(A, LATER)), cr(s.run(A))]; ok("nobody else had read the room: the sale keeps its bonus", r == [1.5, 1.5, 1.5], r)
s = Site(cold_bonus=0.5); r = [cr(s.run(A, PROOF)), cr(s.run(A, BEFORE)), cr(s.run(A))]; ok("an earlier look turns up later: no bonus from then on", r == [1.5, 1, 1], r)
# the same listing in both worlds is two listings: neither takes the other's proof, and a proven sale stays proven while the other world gets or loses it
OPEN, LATER_A = doc("SynCarl", [row(at(2, 12), 0)]), doc("SynAnna", [row(at(2, 14), 1)])
def worlds(n, want, *runs):
    s = Site(); r = [got(s.run(*win, zenith=zen)) for win, zen in runs]; ok("both worlds, " + n, r[-1] == want, r)
worlds("a proven Zenith sale, its proof gone, then Windia gets the same listing: stays proven", (1, 0, 0), ((), (A, PROOF)), ((OPEN,), (A, LATER)))
worlds("a proven Zenith sale and an unproven one in Windia by the same scanner: one credit", (1, 0, 1), ((), (A, PROOF)), ((LATER_A,), (A, PROOF)))
worlds("... and still one once the proof is gone", (1, 0, 1), ((), (A, PROOF)), ((LATER_A,), (A, PROOF)), ((LATER_A,), (A, LATER)))
worlds("both proven, then Windia's listing is gone: Zenith's sale stays", (1, 0, 0), ((LATER_A, PROOF), (A, PROOF)), ((), (A, LATER)))
worlds("a proven Windia sale, then an unproven one in Zenith: one credit", (1, 0, 1), ((A, PROOF), ()), ((A,), (LATER_A,)))
worlds("a proven Zenith sale leaves the files, an unproven one in Windia: no credit", (0, 0, 1), ((), (A, PROOF)), ((LATER_A,), ()))
print("%d failed" % len(fails) if fails else "all passed"); sys.exit(1 if fails else 0)
