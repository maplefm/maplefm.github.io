"""The pump's hook into the sales ledger (Cycle 6, K23). OFF unless both SALES_LEDGER_DIR and SALES_LEDGER_SALT are
set in the job's environment; with either missing, from_env() returns None and tools/inbox.py behaves exactly as before.

tools/inbox.py calls:
  hook.see(scanner_hash, post_arrival, cleaned_row)   for every cleaned row, before trim_day can drop it
  hook.finish(now)                                    once at the end of the pass
Only posts that arrived after the last pass are fed (a per-scanner arrival mark), so re-reading 15 days of posts
each pass costs the ledger nothing; a post with no arrival time is always fed (the ledger ignores repeats).
The working memory (state.sqlite) is a cache: if it is missing (a new job on a fresh runner), it is rebuilt from the
day files first. The marks file and the day files are what gets committed.
"""
import json, os, time
from . import ledger

WORLDS = ("Windia", "Zenith")
KEEP = 3 * 86400     # only new posts are fed, so a chain needs remembering for its 24 h window plus margin, not 16 days


class PumpHook:
    def __init__(self, root, salt, now=None):
        self.root, self.salt = root, salt
        self.pass_id = "%d-%s" % (now or time.time(), os.urandom(3).hex())
        self.mp = os.path.join(root, "marks.json")
        self.marks = json.load(open(self.mp)) if os.path.exists(self.mp) else {}
        self.top = dict(self.marks)
        self.ledgers = {}
        self.fed = self.skipped_old = 0

    def _ledger(self, world, now):
        if world not in self.ledgers:
            if not os.path.exists(os.path.join(self.root, world, "state.sqlite")):
                ledger.rebuild_state(self.root, world, now, keep=KEEP)
            self.ledgers[world] = ledger.Ledger(self.root, world, self.salt, pass_id=self.pass_id, keep=KEEP)
        return self.ledgers[world]

    def see(self, h, arr, row, now):
        if arr and arr <= self.marks.get(h, 0):
            self.skipped_old += 1; return
        world = row.get("w") if row.get("w") in WORLDS else "Windia"
        self._ledger(world, now).see(dict(row, src=h), now)
        self.fed += 1
        if arr: self.top[h] = max(self.top.get(h, 0), arr)

    def finish(self, now):
        for L in self.ledgers.values():
            L.finish(now); L.db.close()
        os.makedirs(self.root, exist_ok=True)
        ledger._atomic_write(self.mp, json.dumps(self.top, sort_keys=True))
        # counts only (public job logs): never names, shops or prices
        new = sum(L.stats["new"] for L in self.ledgers.values())
        print("sales ledger:", self.fed, "rows fed,", new, "new sales,", self.skipped_old, "rows from posts already read")
        self.ledgers = {}; self.marks = dict(self.top)


def from_env(now=None):
    root, salt = os.environ.get("SALES_LEDGER_DIR"), os.environ.get("SALES_LEDGER_SALT")
    return PumpHook(root, salt, now) if root and salt else None
