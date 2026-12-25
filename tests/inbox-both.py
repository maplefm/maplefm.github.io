"""A sale two scanners report stays in both days, also when one of the days is over the row limit. Made-up rows only."""
import os, sys, copy, datetime
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
import inbox
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)
now = datetime.datetime.now(datetime.timezone.utc); T = int(now.timestamp())
day = lambda n: (now - datetime.timedelta(days=n)).date().isoformat() + "|watcher-shop"
inbox.MAX_ROWS_DOC, inbox.OLD_ROWS_DOC = 300, 100
def row(s, i, p, t, so=True, w=None, **x): return dict({"s": s, "i": i, "p": p, "q": 1, "t": t}, **({"so": True} if so else {}), **({"w": w} if w else {}), **x)
def doc(rows): return {"at": now.isoformat(), "rows": {inbox.ident(r): r for r in rows}}
def busy(n, d=0, sold=True): return [row("Shop%d" % k, "Red Potion", 100 + k, T - 86400 * d - k, sold and k % 2 == 0) for k in range(n)]
OLD_SALE = lambda d=0, **k: row("Mira", "Red Potion", 5000, T - 86400 * d - 50000, **k)       # far older than the newest 300
def state(**who): return {"slots0_cleaned": 1, "ids": {h: {"h": 1, "nm": h, "docs": docs} for h, docs in who.items()}}
def run(st): return inbox.merge(copy.deepcopy(st), [])
def has(st, h, d, r): return inbox.ident(r) in st["ids"][h]["docs"][day(d)]["rows"]
def size(st, h, d): return len(st["ids"][h]["docs"][day(d)]["rows"])

# 1. the open day
alone = run(state(big={day(0): doc(busy(500) + [OLD_SALE()])}))
ok("an old sale nobody else reported is cut as before", not has(alone, "big", 0, OLD_SALE()) and size(alone, "big", 0) == 300)
st = run(state(big={day(0): doc(busy(500) + [OLD_SALE()])}, small={day(0): doc([OLD_SALE()])}))
ok("a sale another scanner reported stays", has(st, "big", 0, OLD_SALE()))
ok("on top of the limit: every row kept before is still kept", size(st, "big", 0) == 301 and set(alone["ids"]["big"]["docs"][day(0)]["rows"]) < set(st["ids"]["big"]["docs"][day(0)]["rows"]), size(st, "big", 0))
ok("the row is stored as it was read", st["ids"]["big"]["docs"][day(0)]["rows"].get(inbox.ident(OLD_SALE())) == OLD_SALE())
ok("the other scanner's day isn't touched", st["ids"]["small"]["docs"] == {day(0): doc([OLD_SALE()])})
ok("a second pass changes nothing", run(st)["ids"]["big"]["docs"] == st["ids"]["big"]["docs"])
# the other scanner spells the seller in other capitals, and reads it just after midnight
st = run(state(big={day(1): doc(busy(500, 1) + [OLD_SALE(1)])}, small={day(0): doc([dict(OLD_SALE(1), s="mIRA")])}))
ok("a sale read on the next date, in other capitals, stays", has(st, "big", 1, OLD_SALE(1)))
# 2. what doesn't count as the same sale
for why, other in (("another world", OLD_SALE(w="Zenith")), ("another price", dict(OLD_SALE(), p=5001)), ("another seller", dict(OLD_SALE(), s="Miro")), ("another item", dict(OLD_SALE(), i="Blue Potion")),
                   ("another bundle size", dict(OLD_SALE(), q=2)), ("a listing only seen open", OLD_SALE(so=False)), ("a buying shop", OLD_SALE(k="b"))):
    st = run(state(big={day(0): doc(busy(500) + [OLD_SALE()])}, small={day(0): doc([other])}))
    ok("no reason to keep it: " + why, not has(st, "big", 0, OLD_SALE()) and size(st, "big", 0) == 300)
st = run(state(big={day(0): doc(busy(500) + [OLD_SALE()])}, small={day(4): doc([OLD_SALE(4)])}))
ok("no reason to keep it: read four days apart", not has(st, "big", 0, OLD_SALE()))
st = run(state(big={day(0): doc(busy(500) + [OLD_SALE()])}, small={day(0).replace("shop", "chat"): doc([OLD_SALE()])}))
ok("no reason to keep it: read in chat", not has(st, "big", 0, OLD_SALE()))
st = run(state(big={day(0): doc(busy(500) + [OLD_SALE(so=False)])}, small={day(0): doc([OLD_SALE()])}))
ok("its own open row isn't kept for it", not has(st, "big", 0, OLD_SALE()))
# 3. a past day: cut to its smaller size, the shared sale stays; a day already cut gets nothing back
st = run(state(big={day(4): doc(busy(700, 4) + [OLD_SALE(4)])}, small={day(4): doc([OLD_SALE(4)])}))
ok("a past day keeps it too", has(st, "big", 4, OLD_SALE(4)) and size(st, "big", 4) == 101, size(st, "big", 4))
ok("and still after the next pass", run(st)["ids"]["big"]["docs"] == st["ids"]["big"]["docs"])
was = run(state(big={day(4): doc(busy(700, 4) + [OLD_SALE(4)])})); was["ids"]["small"] = {"h": 1, "nm": "small", "docs": {day(4): doc([OLD_SALE(4)])}}
ok("a past day cut earlier stays exactly as it is", run(was)["ids"]["big"]["docs"] == was["ids"]["big"]["docs"])
# 4. two busy feeds don't make each other keep everything; one scanner can't make a day grow without end
twin = busy(500) + [OLD_SALE()]
st = run(state(big={day(0): doc(twin)}, big2={day(0): doc(twin)}))
ok("two days over the limit don't keep each other's rows", (size(st, "big", 0), size(st, "big2", 0)) == (300, 300))
was = run(state(big2={day(0): doc(busy(500) + [dict(OLD_SALE(), t=T)])})); was["ids"]["big"] = {"h": 1, "nm": "big", "docs": {day(0): doc(twin)}}
ok("nor on a later pass, when one of them is already cut", not has(run(was), "big", 0, OLD_SALE()) and has(was, "big2", 0, OLD_SALE()))
st = run(state(big={day(0): doc(twin), day(1): doc([OLD_SALE(1)])}))
ok("a scanner's own other day is no second report", not has(st, "big", 0, OLD_SALE()))
inbox.KEEP_BOTH = 20; olds = [row("Mira", "Red Potion", 7000 + k, T - 50000 - k) for k in range(60)]
st = run(state(big={day(0): doc(busy(500) + olds)}, small={day(0): doc(olds)}))
ok("at most KEEP_BOTH on top, the newest ones", size(st, "big", 0) == 320 and has(st, "big", 0, olds[0]) and has(st, "big", 0, olds[19]) and not has(st, "big", 0, olds[20]), size(st, "big", 0))
inbox.KEEP_BOTH = 2000
# 5. publishing: the rows on top don't push an older day off the published copy, in either world
for w in (None, "Zenith"):
    mark = lambda rows: [dict(r, w=w) if w else r for r in rows]; sale = [OLD_SALE(w=w)]
    st = run(state(big={day(0): doc(mark(busy(500)) + sale), day(2): doc([row("Ann", "Cap", 9, T - 2 * 86400, w=w)])}, small={day(0): doc(sale)}))
    inbox.MAX_ROWS_ID = 301
    pub = [d for d in inbox.publish(st, w) if d["who"] == "big"]
    ok("the older day is still published" + (" (Zenith)" if w else ""), sorted(len(d["rows"]) for d in pub) == [1, 301], [len(d["rows"]) for d in pub])
    ok("no bookkeeping is published" + (" (Zenith)" if w else ""), not any("top" in d for d in pub)); inbox.MAX_ROWS_ID = 200000
ok("a day back under the limit has no count left", "top" not in run(dict(st, ids={"big": dict(st["ids"]["big"], docs={day(0): dict(doc(busy(50)), top={"": 1})})}))["ids"]["big"]["docs"][day(0)])
print(("%d failed" % len(fails)) if fails else "all checks passed"); sys.exit(1 if fails else 0)
