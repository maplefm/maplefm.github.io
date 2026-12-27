"""One equipment read under two spellings of the seller earns once, and nothing else is joined.

A scanner can read one shop twice and the seller come out with h for n, or capital I for small l, so credits.py
saw two listings and gave the first-stats (hover) credit twice. Join only what the reader really confuses, never two
honest sellers, and keep the worlds apart.

The rule: a read that repeats an earlier one by the same person, in the same known world, the same room and channel
actually read, with the same item, price, bundle and stats, within 30 minutes, whose seller differs ONLY by letters the
reader confuses (i/l, h/n; names are compared in lower case), AND whose shop shows at least two other listings the
first spelling's shop shows too (same item, price and bundle), is credited once. Two honest sellers with look-alike
names and identical gear in one room keep both credits unless their shops also match in two more listings. Digits, other letters, a letter added
or dropped, another world or an unknown world: two credits, as before. A listing hovered in both worlds is two
listings. Made-up sellers, items and scanners only.

    python3 tests/credit-two-spellings.py          exits 1 if any check fails
"""
import datetime, json, os, sys, tempfile, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import credits as C

fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)

NOW = int(time.time()) // 3600 * 3600 - 6 * 3600
def iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat()
STATS = {"SLOTS": 7, "UP": 0, "WATK": 40}
def row(t, seller, item="Synth Blade", price=150000, q=1, room="FM3", ch=4, x=STATS, w=None):
    r = {"s": seller, "i": item, "p": price, "q": q, "t": t, "r": room, "c": ch}
    if x is not None: r["x"] = dict(x)
    if w: r["w"] = w
    return r
def doc(who, at, rows): return {"src": "watcher-shop", "at": iso(at), "who": who, "inbox": who[:4].lower() + "0000", "rows": rows}
def zdoc(who, at, rows): return doc(who, at, [dict(r, w="Zenith") for r in rows])
def hovers(docs, zdocs=()):
    d = tempfile.mkdtemp(); json.dump(docs, open(os.path.join(d, "inbox.json"), "w"))
    if zdocs: json.dump(list(zdocs), open(os.path.join(d, "inbox-zenith.json"), "w"))
    C.KNOWN.clear() if isinstance(getattr(C, "KNOWN", None), set) else None
    obs = C.observations(d)
    since = min(NOW, C.SPELL_FROM) - 10 * 86400   # reaches back to the past week of check 5, whatever today is
    kept = C.credits(obs, since, NOW + 86400)
    return {r["name"]: r["hovers"] for r in C.tally(kept, obs, since, NOW + 86400)}
OTHERS = (("Synth Ore", 500), ("Synth Cap", 9000), ("Synth Potion", 40))   # the rest of one shop, not hovered
def shop(t, seller, others, room="FM3", ch=4, **kw):
    """a shop read: the hovered listing plus its other listings (no stats, so no hover credit of their own)"""
    return [row(t, seller, room=room, ch=ch, **kw)] + [row(t, seller, item=i, price=p, room=room, ch=ch, x=None) for i, p in others]
def pair(a, b, gap=60, z=False, others=OTHERS, b_others=None, **kw):
    """one scanner, the same listing read under seller a, then under seller b gap seconds later; by default both reads
    show the same shop (the same other listings), as one shop read twice does"""
    kb = {k[2:]: v for k, v in kw.items() if k.startswith("b_")}
    ka = {k: v for k, v in kw.items() if not k.startswith("b_")}
    D = zdoc if z else doc
    docs = [D("SynScan", NOW, shop(NOW, a, others, **ka)), D("SynScan", NOW + gap, shop(NOW + gap, b, others if b_others is None else b_others, **dict(ka, **kb)))]
    return hovers([], docs) if z else hovers(docs)

# 1. the real doubles: the reader's own confusions, credited once
h = pair("SynSeIler", "SynSeller")
ok("capital I against small l, a minute apart: one credit", h.get("SynScan") == 1, h)
h = pair("SynSeIler", "SynSeller", z=True)
ok("the same in Zenith: one credit", h.get("SynScan") == 1, h)
h = pair("Synhorth", "Synnorth", gap=54, z=True)
ok("h read for n (as on Dec 24, 54 s apart, Zenith): one credit", h.get("SynScan") == 1, h)
h = pair("SynSeIler", "SynSeller", gap=0, z=True)
ok("0 seconds apart, as on Dec 25: one credit", h.get("SynScan") == 1, h)
h = pair("SynSeIIer", "SynSeller")
ok("two l read as I: one credit", h.get("SynScan") == 1, h)
h = hovers([doc("SynScan", NOW, shop(NOW, "SynSeIler", OTHERS) + shop(NOW, "SynSeller", OTHERS))])
ok("both spellings in one upload: one credit", h.get("SynScan") == 1, h)
h = pair("SynSeIler", "SynSeller", x={"SLOTS": 7, "WATK": 40}, b_x=STATS)
ok("the same stats, one read without \"no upgrades used\": one credit", h.get("SynScan") == 1, h)

# 2. two honest sellers: never joined, same gear, same room, within 30 minutes
h = pair("SynSeIler", "SynSeller", others=(), b_others=())
ok("look-alike names (I/l), identical gear, one room, a minute apart, nothing else in either shop: two credits", h.get("SynScan") == 2, h)
h = pair("SynSeIler", "SynSeller", others=OTHERS, b_others=(("Synth Bow", 7000), ("Synth Glove", 3000)))
ok("look-alike names, identical gear, each shop with its own other listings: two credits", h.get("SynScan") == 2, h)
h = pair("Synhorth", "Synnorth", gap=1500, z=True, others=OTHERS, b_others=(OTHERS[0], ("Synth Glove", 3000)))
ok("look-alike names (h/n), Zenith, 25 minutes, the shops share only one other listing: two credits", h.get("SynScan") == 2, h)
h = pair("SynSeIler", "SynSeller", others=OTHERS, b_others=((OTHERS[0][0], 501), (OTHERS[1][0], 9001)))
ok("look-alike names, other listings with the same items at other prices: two credits", h.get("SynScan") == 2, h)
h = pair("SynSeIler", "SynSeller", others=OTHERS[:2], b_others=OTHERS[:2])
ok("one shop read twice that shows two more of the same listings: one credit", h.get("SynScan") == 1, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "SynSeIler"), row(NOW, "SynSeller")])])
ok("look-alike names, one listing each, both in one upload: two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW - 3 * 3600, shop(NOW - 3 * 3600, "SynSeller", OTHERS, x=None)),
            doc("SynScan", NOW, shop(NOW, "SynSeIler", OTHERS)), doc("SynScan", NOW + 60, [row(NOW + 60, "SynSeller")])])
ok("look-alike names, the second shop showed the same other listings only hours earlier: two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW, shop(NOW, "SynSeIler", OTHERS)), doc("SynScan", NOW + 60, [row(NOW + 60, "SynSeller")]),
            doc("SynScan", NOW + 90, shop(NOW + 90, "SynSeller", OTHERS, ch=5, x=None))])
ok("look-alike names, the same other listings only in another channel: two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW, shop(NOW, "SynSeIler", OTHERS)), doc("SynScan", NOW + 60, [row(NOW + 60, "SynSeller")])],
           [zdoc("SynScan", NOW + 90, shop(NOW + 90, "SynSeller", OTHERS, x=None))])
ok("look-alike names, the same other listings only in the other world: two credits", h.get("SynScan") == 2, h)
h = pair("Hero12", "Hero13", gap=300)
ok("names one digit apart (Hero12, Hero13), 5 minutes: two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "Hero12"), row(NOW, "Hero13")])])
ok("the same, both in one upload: two credits", h.get("SynScan") == 2, h)
h = pair("Hero12", "Hero13", gap=300, z=True)
ok("the same in Zenith: two credits", h.get("SynScan") == 2, h)
h = pair("SynSellor", "SynSeller")
ok("one other letter changed (o for e): two credits", h.get("SynScan") == 2, h)
h = pair("SynSeler", "SynSeller")
ok("a letter dropped: two credits", h.get("SynScan") == 2, h)
h = pair("SynSellerr", "SynSeller")
ok("a letter added: two credits", h.get("SynScan") == 2, h)
h = pair("SynSeIlor", "SynSeller")
ok("I for l plus one other letter: two credits", h.get("SynScan") == 2, h)
h = pair("Rowan", "Roman")
ok("w for m (not a known confusion): two credits", h.get("SynScan") == 2, h)
h = pair("Synth1", "Synthl")
ok("digit 1 against small l: two credits (digits never join)", h.get("SynScan") == 2, h)
h = pair("SynSeIler", "SynSeller", gap=4 * 3600)
ok("look-alike names hours apart: two credits", h.get("SynScan") == 2, h)

# 3. the worlds stay apart
h = hovers([doc("SynScan", NOW, [row(NOW, "SynSeIler")])], [zdoc("SynScan", NOW + 60, [row(NOW + 60, "SynSeller")])])
ok("look-alike names, one in Windia and one in Zenith, same room number: two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "Hero12")])], [zdoc("SynScan", NOW + 300, [row(NOW + 300, "Hero13")])])
ok("one digit apart across worlds: two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "SynSeller")])], [zdoc("SynScan", NOW + 300, [row(NOW + 300, "SynSeller")])])
ok("the same name in both worlds, identical gear (two shops): two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "SynSeller")])], [zdoc("SynOther", NOW + 300, [row(NOW + 300, "SynSeller")])])
ok("the same in both worlds, two scanners: one each", h.get("SynScan") == 1 and h.get("SynOther") == 1, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "SynSeIler"), row(NOW + 30, "SynSeller", w="Zenith")])])
ok("a Zenith row inside Windia's file (world unknown): two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "SynSeIler", w="Zenith"), row(NOW + 30, "SynSeller", w="Zenith")])])
ok("look-alike names, both with the world unknown: two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "SynSeller"), row(NOW + 30, "SynSeller", w="Zenith")])])
ok("the same listing with its world unknown: one credit, as before", h.get("SynScan") == 1, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "SynSeller", w="Zenith")])], [zdoc("SynScan", NOW + 60, [row(NOW + 60, "SynSeller")])])
ok("an unknown-world copy beside one known world: one credit, no extra", h.get("SynScan") == 1, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "SynSeller"), row(NOW + 30, "SynSeller", w="Zenith")])], [zdoc("SynScan", NOW + 60, [row(NOW + 60, "SynSeller")])])
ok("an unknown-world copy beside both worlds: two credits, not three", h.get("SynScan") == 2, h)
h = hovers([doc("SynOther", NOW - 60, [row(NOW - 60, "SynSeller", w="Zenith")]), doc("SynScan", NOW, [row(NOW, "SynSeller")])],
           [zdoc("SynScan", NOW + 60, [row(NOW + 60, "SynSeller")])])
ok("an earlier unknown-world read beside both worlds is left out: it takes neither world's credit", h.get("SynScan") == 2 and not h.get("SynOther"), h)

# 4. everything else must match too
for n, kw in (("another channel", {"b_ch": 5}), ("another room", {"b_room": "FM4"}), ("another price", {"b_price": 150001}),
              ("other stats", {"b_x": dict(STATS, WATK=41)}), ("one upgrade used against none", {"x": dict(STATS, UP=1), "b_x": STATS}),
              ("no room read", {"room": None, "ch": None})):
    h = pair("SynSeIler", "SynSeller", **kw)
    ok(n + ": two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW, [row(NOW, "SynSeIler")]), doc("SynOther", NOW + 60, [row(NOW + 60, "SynSeller")])])
ok("two different scanners: each keeps its own", h.get("SynScan") == 1 and h.get("SynOther") == 1, h)
h = pair("SynSeIler", "SynSeller", gap=1800)
ok("30 minutes apart: one credit", h.get("SynScan") == 1, h)
h = pair("SynSeIler", "SynSeller", gap=1801)
ok("just over 30 minutes: two credits", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", NOW, shop(NOW, "SynSeIler", OTHERS)), doc("SynScan", NOW + 60, shop(NOW + 60, "SynSeller", OTHERS)),
            doc("SynScan", NOW + 120, [row(NOW + 120, "SynSeller", item="Synth Shield")])])
ok("another item in the same shop still earns", h.get("SynScan") == 2, h)

# 5. no changes to past weeks: reads before the week of Dec 21 2026 keep the old rule
P = C.SPELL_FROM - 3 * 86400
h = hovers([doc("SynScan", P, shop(P, "SynSeIler", OTHERS)), doc("SynScan", P + 60, shop(P + 60, "SynSeller", OTHERS))])
ok("a past week's look-alike pair: two credits, as paid", h.get("SynScan") == 2, h)
h = hovers([doc("SynScan", P, [row(P, "SynSeller")])], [zdoc("SynScan", P + 300, [row(P + 300, "SynSeller")])])
ok("a past week's listing in both worlds: one credit, as paid", h.get("SynScan") == 1, h)

# 6. the letter rule itself
ok("misread_apart", C.misread_apart("syn1l", "syn1i") and C.misread_apart("horth", "north") and C.misread_apart("llll", "iiii")
   and not C.misread_apart("hero12", "hero13") and not C.misread_apart("abc", "abd") and not C.misread_apart("abc", "abcd")
   and not C.misread_apart("abc", "abc") and not C.misread_apart("syn1", "synl") and not C.misread_apart("rowan", "roman"))
ok("world_of: never Windia by default", C.world_of("inbox.json", {}) == "windia" and C.world_of("inbox.json", {"w": "Zenith"}) is None
   and C.world_of("inbox-zenith.json", {"w": "Zenith"}) == "zenith" and C.world_of("inbox-zenith.json", {}) == "zenith"
   and C.world_of("inbox-zenith.json", {"w": "Windia"}) is None and C.world_of("other.json", {}) is None)
print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)
