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
# the per-scanner detail is private since Dec 18 2026 (health-detail.json next to the public file)
h = json.load(open(os.path.join(d, "health-detail.json"))); S = h["scanners"]; U = h["unread"]
pub = open(out).read()
ok("the public file names no scanner", not any(n in pub for n in ("Lazy", "Good", "Few", "partner tool")), pub[:300])
ok("a scanner's equipment rows in the last 24 hours, shop rows only", S["Lazy"]["eq24"] == 40 and S["Good"]["eq24"] == 35, (S["Lazy"]["eq24"], S["Good"]["eq24"]))
ok("unread counted when the slots and a stat aren't both read", S["Lazy"]["equnread24"] == 30 and S["Lazy"]["unread_rate24"] == 0.75)
ok("over half unread with 20+ rows is flagged, with its items", any(f.startswith("Lazy: 75% of equipment rows") and "Work Gloves 30" in f for f in h["flags"]), h["flags"])
ok("under half is not flagged", not any(f.startswith("Good:") for f in h["flags"]))
ok("under 20 equipment rows is not judged", not any(f.startswith("Few:") for f in h["flags"]))
ok("per tool: FM Watcher by version, the partner's tool apart", U["tools"]["FM Watcher 2026.11.21.1"]["eq24"] == 85 and U["tools"]["partner tool"]["eq24"] == 40, U["tools"])
ok("overall rate", U["eq24"] == 125 and U["equnread24"] == 45 and U["rate24"] == 0.36, U)
sys.exit(1 if fails else 0)
