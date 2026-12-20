"""Equipment rows with no stats read, per scanner and tool (Nov 30 2026): tools/health.py counts them for the last 24
hours, names a scanner over half unread (20+ equipment rows) with its items, and leaves out chat, buy ads and
anything but equipment with slots. The morning summary's lines come from the same file (tests/unread-audit-worker.mjs).
Run: python3 tests/unread-audit.py"""
import json, os, subprocess, sys, tempfile, time
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
now = int(time.time()); fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails += 1
row = lambda i, x=None, **k: dict({"s": "Shop", "i": i, "p": 1000, "q": 1, "t": now - 600, "c": 3, "r": "FM7", "fs": now - 590}, **({"x": x} if x else {}), **k)
READ = {"SLOTS": 5, "CRIT": 1, "WDEF": 6}
docs = [
    {"who": "Lazy", "src": "watcher-shop", "ver": "2026.11.21.1", "rows": [row("Work Gloves") for _ in range(30)] + [row("Work Gloves", READ) for _ in range(10)]},
    {"who": "Good", "src": "watcher-shop", "ver": "2026.11.21.1", "rows": [row("Work Gloves", READ) for _ in range(30)] + [row("Work Gloves") for _ in range(5)]},
    {"who": "Few", "src": "watcher-shop", "ver": "2026.11.21.1", "rows": [row("Work Gloves") for _ in range(10)]},
    {"who": "Lazy", "src": "watcher-chat", "ver": "2026.11.21.1", "rows": [row("Work Gloves") for _ in range(50)]},
    {"who": "Good", "src": "watcher-shop", "ver": "2026.11.21.1", "rows": [row("Elixir") for _ in range(50)] + [row("Work Gloves", k="b") for _ in range(50)] + [row("Work Gloves", t=now - 2 * 86400) for _ in range(50)]},
    {"who": "Partner", "src": "watcher-shop", "rows": [row("Work Gloves", READ) for _ in range(40)]},
]
d = tempfile.mkdtemp(); json.dump(docs, open(os.path.join(d, "inbox.json"), "w")); json.dump({}, open(os.path.join(d, "inbox_state.json"), "w"))
out = os.path.join(d, "h.json")
subprocess.run([sys.executable, os.path.join(ROOT, "tools", "health.py"), d, out], check=True, capture_output=True, env=dict(os.environ, INBOX_PULL_KEY=""))
h = json.load(open(out)); S = h["scanners"]; U = h["unread"]
ok("a scanner's equipment rows in the last 24 hours, shop rows only", S["Lazy"]["eq24"] == 40 and S["Good"]["eq24"] == 35, (S["Lazy"]["eq24"], S["Good"]["eq24"]))
ok("unread counted when the slots and a stat aren't both read", S["Lazy"]["equnread24"] == 30 and S["Lazy"]["unread_rate24"] == 0.75)
ok("over half unread with 20+ rows is flagged, with its items", any(f.startswith("Lazy: 75% of equipment rows") and "Work Gloves 30" in f for f in h["flags"]), h["flags"])
ok("under half is not flagged", not any(f.startswith("Good:") for f in h["flags"]))
ok("under 20 equipment rows is not judged", not any(f.startswith("Few:") for f in h["flags"]))
ok("per tool: FM Watcher by version, the partner's tool apart", U["tools"]["FM Watcher 2026.11.21.1"]["eq24"] == 85 and U["tools"]["partner tool"]["eq24"] == 40, U["tools"])
ok("overall rate", U["eq24"] == 125 and U["equnread24"] == 45 and U["rate24"] == 0.36, U)

# Dec 20 2026: the flag says how many unread rows another scanner read in full (the same seller, item and price within
# 6 hours, so the copy is priced from that read), and each scanner carries its watcher's own hover counts
HV = {"rest": 135, "brief": 12, "panel": 135, "shots": 189, "read": 89, "unread": 38, "cut": 36, "nostats": 25, "matched": 77, "nomatch": 4, "got": 62}
seen = [row("Work Gloves", s="Seen%d" % k, p=1000 + k) for k in range(15)]
alone = [row("Work Gloves", s="Alone%d" % k, p=1000 + k) for k in range(10)]
late = [row("Work Gloves", s="Late%d" % k, p=1000 + k) for k in range(5)]
docs2 = [
    {"who": "Hover", "src": "watcher-shop", "ver": "2026.12.3.1", "day": "2026-12-19", "hv": dict(HV, rest=1), "rows": []},
    {"who": "Hover", "src": "watcher-shop", "ver": "2026.12.3.1", "day": "2026-12-20", "hv": dict(HV, junk="x", secret=5), "rows": seen + alone + late},
    {"who": "Hover", "src": "watcher-chat", "ver": "2026.12.3.1", "day": "2026-12-21", "hv": {"rest": 999}, "rows": []},
    {"who": "Other", "src": "watcher-shop", "ver": "2026.12.3.1", "rows": [dict(r, x=READ) for r in seen] + [dict(r, x=READ, t=now - 8 * 3600) for r in late]},
]
d2 = tempfile.mkdtemp(); json.dump(docs2, open(os.path.join(d2, "inbox.json"), "w")); json.dump({}, open(os.path.join(d2, "inbox_state.json"), "w"))
subprocess.run([sys.executable, os.path.join(ROOT, "tools", "health.py"), d2, os.path.join(d2, "h.json")], check=True, capture_output=True, env=dict(os.environ, INBOX_PULL_KEY=""))
h2 = json.load(open(os.path.join(d2, "h.json"))); H = h2["scanners"]["Hover"]
ok("unread rows another scanner read in full within 6 hours are counted, others not", H["equnread24"] == 30 and H["equnread_elsewhere24"] == 15, (H["equnread24"], H["equnread_elsewhere24"]))
ok("the flag says so", any(f.startswith("Hover: 100% of equipment rows") and f.endswith("Another scanner read 15 of them in full") for f in h2["flags"]), h2["flags"])
ok("listings other scanners read count for each unread copy of them (the first market: one shop, one price)", h["scanners"]["Lazy"]["equnread_elsewhere24"] == 30 and H["equnread_elsewhere24"] == 15)
ok("the watcher's hover counts are carried, newest shop day, known counts only", H.get("hover") == dict(HV, day="2026-12-20"), H.get("hover"))
sys.exit(1 if fails else 0)
