"""The pump reads the Worker's whole inbox, however many pages (Nov 29 2026: it stopped at 100,000 posts and the newest
3 hours of the partner's scans were never read), and says so if it ever stops short."""
import os, sys, datetime
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import inbox
fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)
TOTAL = 107144
def get(after):
    ids = range(after + 1, min(after + 2000, TOTAL) + 1)
    iso = lambda i: datetime.datetime.fromtimestamp(1795000000 + i, datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    return {"rows": [[iso(i), "m%d" % i, i] for i in ids], "last": ids[-1] if ids else after}
rows = inbox.fetch_worker_rows(get)
ok("reads past 100,000 posts to the newest", len(rows) == TOTAL and rows[-1][1] == "m%d" % TOTAL, len(rows))
ok("not flagged as stopped short", inbox.PULL["capped"] is False and inbox.PULL["pages"] == 54, inbox.PULL)
ok("records the newest post time", inbox.PULL["newest"] == 1795000000 + TOTAL, inbox.PULL)
inbox.PULL_PAGES = 3
inbox.fetch_worker_rows(get)
ok("a pull that stops short says so", inbox.PULL["capped"] is True and inbox.PULL["posts"] == 6000, inbox.PULL)
sys.exit(1 if fails else 0)
