"""A lost world label (Nov 29 2026): the partner's Zenith rows came with no tag from 04:26 UTC and Zenith shops showed
on Windia's board. A shop the same scanner read tagged Zenith in the last day, sent again untagged, stays off Windia
(the board, its deals and sales) and isn't moved to Zenith either. Everything else is untouched."""
import json, os, sys, time, tempfile, shutil
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import inbox, discord as dc
import hashlib
# the made-up scanner abcd1234 plays the partner: since Dec 20 2026 only the partner's own install shows as "Partner"
inbox.SHOW_AS[hashlib.sha256(b"clubfm-show-as:abcd1234").hexdigest()] = "Partner"
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)))
    if not cond: fails.append(name)
now = int(time.time())
def row(s, sh, t, w=None, c=1, r="FM3", p=1000): return dict({"s": s, "i": "Blue Arten", "p": p, "q": 1, "t": t, "sh": sh, "c": c, "r": r}, **({"w": w} if w else {}))
rows = {"a": row("iazua", "6 ATT Gloves", now - 3600, "Zenith"), "b": row("iazua", "6 ATT Gloves", now - 60),
        "c": row("WinShop", "cheap stuff", now - 60, c=15, r="FM1"), "d": row("NoTitle", "", now - 3600, "Zenith", c=1, r="FM5"),
        "e": dict(row("NoTitle", "", now - 30, c=1, r="FM5"), sh=None), "f": row("iazua", "6 ATT Gloves", now - 3 * 86400)}
rows["e"].pop("sh")
state = {"ids": {"abcd1234": {"nm": "Partner", "docs": {"2026-11-30|watcher-shop": {"at": "2026-11-30T04:30:00+00:00", "rows": rows}}},
                 "ffff0000": {"nm": "Other", "docs": {"2026-11-30|watcher-shop": {"at": "2026-11-30T04:30:00+00:00", "rows": {"x": row("iazua", "6 ATT Gloves", now - 60)}}}}}}
win = inbox.publish(state); zen = inbox.publish(state, "Zenith")
ws = [(d["who"], r["s"], r.get("t")) for d in win for r in d["rows"]]
ok("the untagged copy of a Zenith shop stays off Windia", ("Partner", "iazua", now - 60) not in ws, ws)
ok("matched by seller, channel, room, item and price when no title was read", not any(w[1] == "NoTitle" for w in ws), ws)
ok("an ordinary Windia shop is kept", ("Partner", "WinShop", now - 60) in ws, ws)
ok("an untagged copy over a day older than the Zenith read is kept", ("Partner", "iazua", now - 3 * 86400) in ws, ws)
ok("another scanner's shop of the same name is kept (only the same scanner's labels count)", ("Other", "iazua", now - 60) in ws, ws)
ok("the count is reported", inbox.WRONGW[0] == 2, inbox.WRONGW[0])
zs = [(r["s"], r.get("t")) for d in zen for r in d["rows"]]
ok("and nothing untagged is moved into Zenith", sorted(zs) == sorted([("iazua", now - 3600), ("NoTitle", now - 3600)]), zs)
# the pump's 15-second deal check: Windia's fast rows from a Zenith shop are left out too
tmp = tempfile.mkdtemp(); data = os.path.join(tmp, "data"); os.makedirs(data)
json.dump(zen, open(os.path.join(data, "inbox-zenith.json"), "w"))
fd = os.path.join(tmp, "fast.json"); json.dump([{"at": "x", "src": "watcher-shop", "who": "Partner", "inbox": "fast-ab12", "rows": [row("iazua", "6 ATT Gloves", now - 20), row("WinShop", "cheap stuff", now - 20, c=15, r="FM1")]}], open(fd, "w"))
os.environ["FAST_DOCS"] = fd; dc.WORLD = ""
got = [r["s"] for who, d in dc.scan_docs(data) for r in d["rows"]]
ok("Windia's fast deal check never sees the Zenith shop", "iazua" not in got and "WinShop" in got, got)
shutil.rmtree(tmp, ignore_errors=True)
sys.exit(1 if fails else 0)
