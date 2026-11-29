"""A sold slot sent again on a later day (the partner resends every sold slot he passes) is one sale, not two.
tools/inbox.py publish() leaves out a later-day copy of a sold row from the same sender when seller, item, price,
bundle, side, stats, world and slot order match and the earlier copy was last seen within 24 hours.
Run: python3 tests/resent-sold.py   (exit 1 on any failure)"""
import sys, os, json
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(ROOT, "tools")); sys.argv = ["x"]
import inbox
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)
H = 3600
def row(s, i, p, t, fs=None, so=True, x=None, o=0, w=None):
    r = {"s": s, "i": i, "p": p, "q": 1, "t": t, "fs": fs or t, "so": so, "_o": o}
    if x: r["x"] = x
    if w: r["w"] = w
    return r
def state(days):
    docs = {}
    for day, rows in days.items():
        docs[day + "|watcher-shop"] = {"at": day + "T23:00:00+00:00", "rows": {inbox.ident(r): r for r in rows}}
    return {"ids": {"abcd" + "0" * 60: {"nm": "Tester", "docs": docs, "h": 1}}}
T = 1795900000
glove = {"STR": 5, "WDEF": 70, "SLOTS": 0, "UP": 0}
def sold(st, world=None):
    return sorted((d["day"], r["s"], r["i"]) for d in inbox.publish(st, world) for r in d["rows"] if r.get("so"))
# same slot seen 27 minutes apart across midnight: one sale
st = state({"2026-11-28": [row("1541", "Gold Dragon", 20000, T, T - 4 * H, x=glove)],
            "2026-11-29": [row("1541", "Gold Dragon", 20000, T + 1600, x=glove)]})
ok("resend across midnight is one sale", sold(st) == [("2026-11-28", "1541", "Gold Dragon")], sold(st))
# three days in a row, each within 24h of the last: still one sale
st = state({"2026-11-27": [row("A", "Elixir", 600, T - 40 * H)], "2026-11-28": [row("A", "Elixir", 600, T - 20 * H)],
            "2026-11-29": [row("A", "Elixir", 600, T)]})
ok("chained three days is one sale", len(sold(st)) == 1, sold(st))
# more than 24h apart: a new sale
st = state({"2026-11-27": [row("A", "Elixir", 600, T - 30 * H)], "2026-11-29": [row("A", "Elixir", 600, T)]})
ok("over 24h apart is two sales", len(sold(st)) == 2, sold(st))
# different stats, price or slot order: different sales
st = state({"2026-11-28": [row("A", "Work Gloves", 3000, T - H, x={"DEX": 1})], "2026-11-29": [row("A", "Work Gloves", 3000, T, x={"DEX": 2})]})
ok("different stats are two sales", len(sold(st)) == 2)
st = state({"2026-11-28": [row("A", "Elixir", 600, T - H)], "2026-11-29": [row("A", "Elixir", 650, T)]})
ok("different price is two sales", len(sold(st)) == 2)
st = state({"2026-11-28": [row("A", "Elixir", 600, T - H, o=0), row("A", "Elixir", 600, T - H, o=1)],
            "2026-11-29": [row("A", "Elixir", 600, T, o=0), row("A", "Elixir", 600, T, o=1)]})
ok("two identical slots resent stay two sales", len(sold(st)) == 2, sold(st))
# unsold listings are never touched
st = state({"2026-11-28": [row("A", "Elixir", 600, T - H, so=False)], "2026-11-29": [row("A", "Elixir", 600, T, so=False)]})
ok("open listings untouched", sum(len(d["rows"]) for d in inbox.publish(st)) == 2)
# worlds kept apart: a Zenith copy never removes a Windia one, and Zenith dedupes on its own
st = state({"2026-11-28": [row("A", "Elixir", 600, T - H), row("A", "Elixir", 4400, T - H, w="Zenith")],
            "2026-11-29": [row("A", "Elixir", 600, T), row("A", "Elixir", 4400, T, w="Zenith")]})
ok("Windia deduped on its own", len(sold(st)) == 1 and len(sold(st, "Zenith")) == 1, (sold(st), sold(st, "Zenith")))
print("FAILED:", fails) if fails else print("all passed")
sys.exit(1 if fails else 0)
