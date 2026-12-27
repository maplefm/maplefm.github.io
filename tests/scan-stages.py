"""Every scan upload is kept with its real times, or counted with the reason it wasn't (tools/inbox.py, tools/scanstages.py).
Made-up scanners and names only, no network."""
import collections, base64, datetime, hmac, json, os, re, sys, time, zlib
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."); sys.path.insert(0, os.path.join(ROOT, "tools"))
import inbox, scanstages
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:400]))
    if not c: fails.append(n)
NOW = int(time.time()); DAY = 86400
inbox.INBOX_KEY = "made-up"
iso = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(timespec="seconds")
KEY, SID = "ab" * 32, "1234567890abcdef"

def post(docs=None, sid=SID, key=KEY, seq=None, arr=None, n=1, only=None, raw=None, via=None, bad_sig=False, seller="Marigold", world="Zenith", t=None, clock=0, ver="2026.12.3.1"):
    """One upload as FM Watcher sends it, as the server's stored rows. clock: how far the PC's clock is off."""
    arr = arr or NOW - 60; t = (t or arr - 30) + clock; seq = seq or int((arr + clock) * 1000)
    docs = docs if docs is not None else [{"at": iso(t), "src": "watcher-shop", "rows": [{"i": "Elixir", "p": 4400, "q": 1, "s": seller, "t": int(t), "w": world, "_o": 0}]}]
    z = raw or base64.b64encode(zlib.compress(json.dumps(docs).encode())).decode(); cut = -(-len(z) // n); out = []
    for k in range(n):
        if only is not None and k not in only: continue
        part = z[k * cut:(k + 1) * cut]
        sig = hmac.new(bytes.fromhex(key), ("%s|%s|%s|%s|%s" % (sid, seq, k, n, part)).encode(), "sha256").hexdigest()
        m = {"v": 3, "id": sid, "nm": "", "ign": "", "ver": ver, "fp": [0, 0], "seq": seq, "k": k, "n": n, "z": part, "sig": "0" * 64 if bad_sig else sig, "reg": key}
        if via: m["via"] = via
        out.append([iso(arr), json.dumps(m)])
    return out
fresh = lambda: {"slots0_cleaned": 1, "ids": {}}
def rows(st, w="Zenith"): return [r for me in st["ids"].values() for d in me["docs"].values() for r in d["rows"].values() if (r.get("w") or "Windia") == w]
why = lambda st: sorted(x[2] for x in st["stages"]["lost"].values())

# ---- a kept upload, and every way one can be lost
st = inbox.merge(fresh(), post())
ok("a good upload is kept, with its tool, world and times", len(rows(st)) == 1 and st["stages"]["last"].get("watcher|Zenith") == {"arr": NOW - 60, "row": NOW - 90} and not why(st), st["stages"])
ok("the browser scanner is told apart", "browser|Zenith" in inbox.merge(fresh(), post(via="b"))["stages"]["last"])
for name, kw in (("signature", {"bad_sig": True}), ("form", {"seq": 10 ** 14}), ("unreadable", {"raw": "not base64 zlib"}), ("incomplete", {"n": 2, "only": [0], "arr": NOW - 7200}),
                 ("date", {"t": NOW - 20 * DAY}), ("rows", {"docs": [{"at": iso(NOW - 90), "src": "watcher-shop", "rows": [{"i": "", "p": 0, "q": 0, "s": "", "t": NOW}]}]})):
    st = inbox.merge(fresh(), post(**kw)); ok("nothing kept is counted, with the reason: " + name, why(st) == [name] and not rows(st), (st["stages"], rows(st)))
st = inbox.merge(inbox.merge(fresh(), post()), post(key="cd" * 32, seq=(NOW + 1) * 1000))
ok("nothing kept is counted, with the reason: key", why(st) == ["key"], st["stages"])
wd = lambda st: [x[4] for x in st["stages"]["lost"].values()]
ok("and its world, when it can be read", (wd(inbox.merge(fresh(), post(t=NOW - 20 * DAY))), wd(inbox.merge(fresh(), post(t=NOW - 20 * DAY, world="Windia"))), wd(inbox.merge(fresh(), post(bad_sig=True)))) == (["Zenith"], ["Windia"], [""]))
ok("every reason has its words", set(scanstages.REASONS) == {"form", "signature", "key", "incomplete", "unreadable", "date", "clock", "rows"})
two = post(n=2, arr=NOW - 7200); st = inbox.merge(fresh(), two[:1])
ok("a missing part counts as lost after an hour", why(st) == ["incomplete"])
ok("not before", why(inbox.merge(fresh(), post(n=2, only=[0], arr=NOW - 600))) == [])
st = inbox.merge(st, two); ok("and no longer once it arrives", why(st) == [] and len(rows(st)) == 1, st["stages"])
st = inbox.merge(fresh(), post(bad_sig=True)); st = inbox.merge(st, post(bad_sig=True))
ok("the same post read twice counts once", len(st["stages"]["lost"]) == 1)
ok("no scanner, name or seller in what is written", not re.search("marigold|" + SID + "|" + inbox.hid(SID)[:4], json.dumps(inbox.merge(fresh(), post() + post(bad_sig=True, seq=5000))["stages"]).lower()))

# ---- the server keeps uploads a day longer than their rows are kept here: one that was in date when it came and is read again
# after that has only aged out. It is no failed upload, and doesn't fill the list of them
OLD = (NOW // DAY - 14) * DAY - 60   # the last minute of the newest day that isn't kept any more, whatever the time is now
st = inbox.merge(fresh(), post(arr=OLD)); ok("an upload that was in date when it came and is past its days now: not kept, and no failed upload", not rows(st) and not why(st), st["stages"])
st = inbox.merge(fresh(), post(arr=NOW - 9 * DAY, t=NOW - 16 * DAY)); ok("nor one that brought the last week again", not rows(st) and not why(st), st["stages"])
st = inbox.merge(fresh(), post(arr=NOW - 9 * DAY, t=NOW - 25 * DAY)); ok("one that was too old when it came still counts", why(st) in (["date"], ["clock"]), st["stages"])
OTHER = {"sid": "ab" * 8, "key": "ef" * 32}
aged = [x for i in range(2100) for x in post(seq=OLD * 1000 + i, arr=OLD, **OTHER)]
st = inbox.merge(fresh(), post(**OTHER)); st = inbox.merge(st, aged + post(t=NOW - 20 * DAY))
ok("2,100 aged uploads of a scanner we know don't push a first-time player's failed one off the list", why(st) == ["date"], (len(st["stages"]["lost"]), collections.Counter(why(st))))

# ---- a PC whose clock runs ahead: kept, at the real time
real = NOW - 90
for name, off in (("26 hours ahead", 26 * 3600), ("12 hours ahead", 12 * 3600), ("a year ahead", 365 * DAY)):
    st = inbox.merge(fresh(), post(clock=off)); r = rows(st)
    ok("clock %s: kept, at its real time" % name, len(r) == 1 and 0 <= real - r[0]["t"] <= 2 and len(st["stages"]["moved"]) == 1 and not why(st), (r, st["stages"]))
st = inbox.merge(fresh(), post()); ok("a right clock is left alone", rows(st)[0]["t"] == real and not st["stages"]["moved"])
st = inbox.merge(fresh(), post(clock=26 * 3600, t=NOW - 3 * DAY)); ok("old reads stay old, also with a clock that runs ahead", 0 <= NOW - 3 * DAY - rows(st)[0]["t"] <= 2, rows(st))
st = inbox.merge(fresh(), post([{"at": iso(NOW - 60 + 90000), "src": "watcher-shop", "rows": [{"i": "Elixir", "p": 4400, "q": 1, "s": "Marigold", "t": NOW - 60 + 90000, "_o": 0}]}], seq=(NOW - 60 + 86400) * 1000))
ok("a read later than the upload that carries it is not moved", not st["stages"]["moved"], st["stages"])

# ---- an old upload never looks fresh: held up, sent again, or from a clock that runs behind
for name, late in (("5 hours", 5 * 3600), ("26 hours", 26 * 3600), ("3 days", 3 * DAY)):
    st = inbox.merge(fresh(), post(seq=(NOW - late) * 1000, t=NOW - late - 30)); ok("an upload %s late keeps the times it came with" % name, [x["t"] for x in rows(st)] == [NOW - late - 30] and not st["stages"]["moved"], rows(st))
st = inbox.merge(fresh(), post(t=NOW - 3 * DAY)); ok("old reads sent today are not made fresh", rows(st)[0]["t"] == NOW - 3 * DAY)
st = inbox.merge(fresh(), post(clock=-2 * DAY)); ok("a clock 2 days behind: kept, looking older, never newer", rows(st)[0]["t"] == real - 2 * DAY, rows(st))
st = inbox.merge(fresh(), post(clock=-16 * DAY)); ok("a clock 16 days behind: not kept, and the reason says clock", not rows(st) and why(st) == ["clock"], st["stages"])
st = inbox.merge(fresh(), post(seq=(NOW - 16 * DAY) * 1000, t=NOW - 16 * DAY - 30)); ok("an upload sent again after 16 days: not kept, the same reason", not rows(st) and why(st) == ["clock"], st["stages"])
kept = lambda st: json.dumps([st["ids"][h]["docs"] for h in st["ids"]], sort_keys=True)
for name, off in (("a right clock", 0), ("a clock 26 hours ahead", 26 * 3600), ("a clock 3 days ahead", 3 * DAY)):
    first = post(clock=off, arr=NOW - 30 * 3600); again = [[iso(NOW - 20), first[0][1]]]
    st = inbox.merge(fresh(), first); a = kept(st); b = kept(inbox.merge(st, again)); c = kept(inbox.merge(json.loads(json.dumps(st)), first + again))
    ok("the same upload sent again 30 hours later changes nothing, %s" % name, a == b == c and len(rows(st)) == 1, (a, b, c))
# a clock 2 days ahead, and one upload held up for 20 hours that was never seen before: its scanner's other uploads show how far
off, held = 2 * DAY, 20 * 3600
st = inbox.merge(fresh(), post(clock=off, arr=NOW - 21 * 3600)); late = post(seq=(NOW - held + off) * 1000 + 7, arr=NOW - 60, t=NOW - held - 30 + off - 0, seller="Primrose")
st = inbox.merge(st, late); r = [x for x in rows(st) if x["s"] == "Primrose"]; ok("an upload held up for 20 hours by a clock that runs ahead keeps its real age", r and abs(r[0]["t"] - (NOW - held - 30)) <= 5, (r, NOW - held - 30))
st = inbox.merge(fresh(), post(clock=6 * 3600, arr=NOW - 3 * DAY)); st = inbox.merge(st, post(clock=3600, seller="Primrose")); r = [x for x in rows(st) if x["s"] == "Primrose"]
ok("how far ahead is measured again after two days", r and 0 <= real - r[0]["t"] <= 2, r)
st = inbox.merge(fresh(), post()); st = inbox.merge(st, post(key="cd" * 32, clock=9 * DAY, seq=(NOW + 9 * DAY) * 1000)); ok("somebody without the scanner's key can't move its clock", "clk" not in st["ids"][inbox.hid(SID)], st["ids"])
once = post(arr=NOW - 5 * 3600); st = inbox.merge(fresh(), once); more = post(arr=NOW - 60, t=NOW - 5 * 3600 - 30, seq=NOW * 1000); st2 = inbox.merge(json.loads(json.dumps(st)), more)
ok("the 6-hourly full resend adds no row and makes none newer", len(rows(st2)) == 1 and rows(st2)[0]["t"] == rows(st)[0]["t"] and rows(st2)[0]["fs"] == rows(st)[0]["fs"], rows(st2))
bad = lambda st: [x[3] for x in st["stages"]["lost"].values()]
ok("a scanner with scans kept before is told from a stranger", bad(inbox.merge(inbox.merge(fresh(), post()), post(bad_sig=True, seq=NOW * 1000))) == [1] and bad(inbox.merge(fresh(), post(bad_sig=True))) == [0] and bad(inbox.merge(fresh(), post(t=NOW - 20 * DAY))) == [0])
st = inbox.merge(fresh(), post()); st["ids"][inbox.hid(SID)]["docs"] = {}; ok("also when its old scans have aged out", bad(inbox.merge(st, post(bad_sig=True, seq=NOW * 1000))) == [1])
inbox.shown_as, was = (lambda sid: "Partner"), inbox.shown_as; st = inbox.merge(fresh(), post(bad_sig=True)); inbox.shown_as = was
ok("the main feed's lost uploads carry its own name, not a player's", [x[1] for x in st["stages"]["lost"].values()] == ["main"], st["stages"])
ok("no read is ever newer than its arrival", all(r["t"] <= NOW - 60 for off in (1801, 7200, 90000, -90000, 0) for r in rows(inbox.merge(fresh(), post(clock=off)))))
many = fresh(); inbox.merge(many, post()); inbox.merge(many, post(bad_sig=True, seq=(NOW - 9000) * 1000, arr=NOW - 9000)); scanstages.MAX_LOST, was = 5, scanstages.MAX_LOST
for i in range(8): inbox.merge(many, post(bad_sig=True, sid="%016x" % (i + 1)))
scanstages.MAX_LOST = was; ok("junk from strangers never pushes out a known scanner's lost upload", len(bad(many)) == 5 and sum(bad(many)) == 1, many["stages"]["lost"])
for junk in (5, "x", [1, None, "a", []]):
    try: st = inbox.merge(fresh(), post([{"at": iso(NOW - 90), "src": "watcher-shop", "rows": junk}]) + post(sid="feedfacefeedface")); ok("rows that make no sense are counted, the next upload is kept: %s" % junk, len(rows(st)) == 1 and why(st) == ["rows"], st["stages"])
    except Exception as e: ok("rows that make no sense: %s" % junk, False, repr(e))
print("%d failed" % len(fails)); sys.exit(1 if fails else 0)
