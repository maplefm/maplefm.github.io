"""The pump's hook into the sales ledger (Cycle 6, K23; Cycle 7: finding G and the M3 safety wrapper). OFF unless both
SALES_LEDGER_DIR and SALES_LEDGER_SALT are set in the job's environment; with either missing, from_env() returns None
and tools/inbox.py behaves exactly as before.

tools/inbox.py calls, through Guarded (below), which never lets an error reach the pump:
  hook.see(scanner_hash, post_arrival, cleaned_row, now, upload_id)   every cleaned row, before trim_day can drop it
  hook.finish(now)                                                    once at the end of the pass

Which uploads are fed (finding G, Cycle 7). The pump rereads all 15 days the Worker holds on every pass. Until Cycle 7 a
post was skipped when its arrival second was not after the newest arrival already read from that scanner: arrivals are
whole seconds and uploads can arrive late, so a second upload in the same second, or a delayed one with an older
arrival, was skipped as "already read" and its sales never reached the ledger. Now an upload is identified by what it
is: the scanner's upload sequence number (seq, set by the scanner per upload, in milliseconds) and a CRC-32 of the
assembled upload (tools/inbox.py payloads(), where only complete multipart uploads exist). An upload is fed unless its
id is in the processed set; arrival time only decides how long the id is remembered (the Worker's 15-day hold + 2 days).

What is written when (a pass commits whole or not at all):
  1. before the first row is fed: pass-open.json names the pass (fsynced)
  2. rows are fed; each ledger holds the pass's new sightings in memory (its working memory, state.sqlite, notes them
     in a transaction not yet committed); nothing is written to the store yet (finding H's ledger)
  3. finish: each ledger writes this pass's sightings to its own segment files (<world>/<month>/<day>/<pass>.jsonl)
     and commits its working memory, stamped with this pass; every file this pass wrote is fsynced; with
     SALES_LEDGER_CACHE the working memory is copied out to the cache
  4. the pass's upload ids are appended to uploads/<arrival day>.tsv, each line tagged with the pass number (fsynced)
  5. checkpoint.json is replaced atomically with the pass number: THE commit point
  6. pass-open.json is removed
  7. old days are frozen (closed into <day>.jsonl.gz). Only after 5: a day closed before it could bake an uncommitted
     pass's sightings into a closed file, where 2's undo cannot reach them (a crash in between then wrote them twice).
     A failure here loses nothing: the pass is committed and the next pass freezes again.
A pass that dies anywhere before 5 is undone on the next start: its segment files are set aside under quarantine/,
its upload-id lines (pass number above the checkpoint's) are dropped, and a working memory stamped with it is rebuilt
from the day files. Its uploads are still in the Worker, so they are simply fed again. After 5 nothing is redone.
The working memory is trusted only when its stamp equals the checkpoint's for that world, so a cache that is ahead of
the store (a pass whose push was lost and reset away), behind it, or missing is rebuilt, never believed.
What the ledger is given for each row (defect X, Cycle 7). The ledger counts a sighting at the row's "t" and nothing
else (ledger.Ledger.see: the observation time; fs and ss are not read). In a cleaned row (inbox.py clean_row) "t" is
the scanner's own capture time of THIS sighting: FM Watcher stamps each shop row with the last time it read that
listing (scan/py/watcher.py, o["last"]), the partner tool's rows carry the second the Worker received them; clean_row
keeps it only inside the kept window and never later than the pass. inbox.py's "fs"/"ss" are the pump's bookkeeping,
not observations: "ss" is copied from an already-stored row of the same listing identity (also through an open row),
so after sold, relisted, sold again the second sale carries the first sale's "ss". The hook therefore gives the ledger
the row without fs/ss and with t = the row's own "t", or, for a row that carries none (or one clean_row turned away),
the upload's arrival at the Worker (the time of this upload, never of an earlier one); a row with neither is skipped
by the ledger and counted. Nothing inbox.py stores or publishes changes: the hook works on its own copy of the row.

Committed with the day files: checkpoint.json, uploads/, quarantine/, ledger-errors.json. state.sqlite is a cache;
with SALES_LEDGER_CACHE set it lives there (copied into the store for the pass, copied back and removed after).
"""
import datetime, json, os, shutil, sqlite3, time
from . import ledger

WORLDS = ("Windia", "Zenith")
KEEP = 3 * 86400     # only new uploads are fed, so a chain needs remembering for its 24 h window plus margin, not 16 days
HOLD = 17 * 86400    # the Worker holds a post 15 days from its arrival; an upload id is remembered 2 days longer
SCHEMA = "salesledger-hook/2"
CKPT, INTENT, ERRS, UPLOADS, QUAR = "checkpoint.json", "pass-open.json", "ledger-errors.json", "uploads", "quarantine"


def _day(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d")


def _fsync_dir(d):
    fd = os.open(d, os.O_RDONLY)
    try: os.fsync(fd)
    finally: os.close(fd)


def _durable_write(path, data):
    """the whole new file or the old one, never half: written beside, fsynced, renamed over, folder fsynced"""
    d = os.path.dirname(path); os.makedirs(d, exist_ok=True)
    tmp = os.path.join(d, "." + os.path.basename(path) + ".tmp")
    with open(tmp, "w") as f:
        f.write(data); f.flush(); os.fsync(f.fileno())
    os.replace(tmp, path); _fsync_dir(d)


def _append_durable(path, data):
    """appended and fsynced; a torn last line (a crash mid-write) is uncommitted and dropped on the next start"""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "a") as f:
        f.write(data); f.flush(); os.fsync(f.fileno())
    _fsync_dir(os.path.dirname(path))


def _copy_durable(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    tmp = os.path.join(os.path.dirname(dst), "." + os.path.basename(dst) + ".tmp")
    shutil.copyfile(src, tmp)
    with open(tmp, "rb+") as f: os.fsync(f.fileno())
    os.replace(tmp, dst); _fsync_dir(os.path.dirname(dst))


def _rm_db(p):
    """a state file and its journals (a stale journal must never meet another copy of the file)"""
    for s in ("", "-journal", "-wal", "-shm"):
        if os.path.exists(p + s): os.remove(p + s)


def _stamp(p):
    """the pass that last committed a working-memory file, or None (missing, unstamped or unreadable)"""
    if not os.path.exists(p): return None
    try:
        db = sqlite3.connect(p)
        try: r = db.execute("SELECT v FROM hook_meta WHERE k = 'pass'").fetchone()
        finally: db.close()
    except sqlite3.Error:
        return None
    return r[0] if r else None


def observed(row, h, arr):
    """what the ledger is given for one row: this sighting's own time as t, never inbox.py's carried fs/ss (module
    notes, defect X). A copy: the row inbox.py stores is not touched."""
    o = {k: v for k, v in row.items() if k not in ("fs", "ss")}
    t = row.get("t")
    if not (isinstance(t, int) and not isinstance(t, bool) and t > 0):
        t = arr if isinstance(arr, int) and not isinstance(arr, bool) and arr > 0 else None
    if t is None: o.pop("t", None)
    else: o["t"] = t
    o["src"] = h
    return o


class PumpHook:
    def __init__(self, root, salt, now=None, cache=None, budget=None):
        if not root or not salt: raise ValueError("SALES_LEDGER_DIR and SALES_LEDGER_SALT are both required")
        # seconds of feeding per pass: once spent, uploads not yet started wait for the next pass (whole uploads only,
        # never checkpointed, so nothing is skipped). Keeps a first start on 15 days of held uploads from stalling the pump.
        self.budget, self.t_feed, self.deferred = budget, None, set()
        now = int(now or time.time())
        self.root, self.salt, self.cache = root, salt, cache
        self.t0 = time.time()
        self.pass_id = "%d-%s" % (now, os.urandom(3).hex())
        cp = self._load(CKPT)
        if cp is not None and cp.get("schema") != SCHEMA: raise ValueError("unknown checkpoint schema")
        self.cp = cp or {"schema": SCHEMA, "n": 0, "pass": None, "t": 0, "state": {}}
        self.n = self.cp["n"] + 1               # this pass's number, if it commits
        self.set_aside = self._recover()
        self.done, self.hi = self._load_uploads(now)
        self.new = {}                           # scanner -> {upload id: arrival} fed this pass
        self.ledgers, self.opened, self.rebuilt = {}, False, 0
        self.fed = self.skipped_old = self.late = 0

    def _p(self, *a): return os.path.join(self.root, *a)

    def _load(self, name):
        p = self._p(name)
        if not os.path.exists(p): return None
        with open(p) as f: return json.load(f)    # unreadable: an error (visible), never a silent fresh start

    def _recover(self):
        """undo a pass that started writing and never committed (see the module notes)"""
        it = self._load(INTENT)
        if it is None: return 0
        x, moved = it.get("pass"), 0
        if x and x != self.cp.get("pass"):
            moved = self._set_aside(x)
            # a working memory it committed carries its stamp, not the checkpoint's, so _ledger() rebuilds it
        os.remove(self._p(INTENT)); _fsync_dir(self.root)
        return moved

    def _set_aside(self, x):
        """an uncommitted pass's segment files, moved under quarantine/ (its uploads are fed again)"""
        moved = 0
        for world in WORLDS:
            for d, _, files in os.walk(self._p(world)):
                if x + ".jsonl" not in files: continue
                src = os.path.join(d, x + ".jsonl")
                dst = self._p(QUAR, x, os.path.relpath(src, self.root))
                os.makedirs(os.path.dirname(dst), exist_ok=True); os.replace(src, dst); moved += 1
                if not os.listdir(d): os.rmdir(d)
        return moved

    def _load_uploads(self, now):
        """processed upload ids of the last HOLD days; lines of a pass after the checkpoint's are uncommitted: dropped"""
        done, hi, ud, cut = {}, {}, self._p(UPLOADS), _day(now - HOLD)
        for fn in sorted(os.listdir(ud)) if os.path.isdir(ud) else []:
            if not fn.endswith(".tsv") or fn[:10] < cut: continue
            p, keep, bad = os.path.join(ud, fn), [], 0
            with open(p) as f:
                for line in f:
                    v = line.rstrip("\n").split("\t")
                    if line.endswith("\n") and len(v) == 4 and all(x.isdigit() for x in (v[0], v[2], v[3])) and int(v[0]) <= self.cp["n"]:
                        done.setdefault(v[1], set()).add(int(v[2])); hi[v[1]] = max(hi.get(v[1], 0), int(v[3])); keep.append(line)
                    else:
                        bad += 1
            if bad: _durable_write(p, "".join(keep))
        return done, hi

    def _ledger(self, world, now):
        if world in self.ledgers: return self.ledgers[world]
        if not self.opened:                     # 1: the pass is named before anything of it is written
            _durable_write(self._p(INTENT), json.dumps({"pass": self.pass_id, "n": self.n}))
            self.opened = True
        p, want = self._p(world, "state.sqlite"), self.cp["state"].get(world)
        if self.cache:
            c = os.path.join(self.cache, world, "state.sqlite")
            _rm_db(p)                           # the store's copy is never trusted when the cache lives elsewhere
            if want and _stamp(c) == want:
                _copy_durable(c, p)
            else:
                ledger.rebuild_state(self.root, world, now, keep=KEEP); self.rebuilt += bool(want)
        elif not (want and _stamp(p) == want):  # missing, or not the checkpoint's (a lost pass, a stale copy): rebuilt
            _rm_db(p); ledger.rebuild_state(self.root, world, now, keep=KEEP); self.rebuilt += bool(want)
        L = ledger.Ledger(self.root, world, self.salt, pass_id=self.pass_id, keep=KEEP)
        L.db.execute("CREATE TABLE IF NOT EXISTS hook_meta(k TEXT PRIMARY KEY, v TEXT)")
        self.ledgers[world] = L
        return L

    def see(self, h, arr, row, now, up=None):
        """one cleaned row of upload `up` (None: an upload without an id is always fed; the ledger ignores repeats)"""
        if up is not None and up in self.done.get(h, ()):
            self.skipped_old += 1; return
        if up is not None and self.budget is not None:
            if (h, up) in self.deferred: return
            if self.t_feed is None: self.t_feed = time.time()
            elif up not in self.new.get(h, ()) and time.time() - self.t_feed > self.budget:
                self.deferred.add((h, up)); return
        world = row.get("w") if row.get("w") in WORLDS else "Windia"
        L = self._ledger(world, now)
        L.see(observed(row, h, arr), now)
        self.fed += 1
        if up is not None and up not in self.new.setdefault(h, {}):
            self.new[h][up] = arr or 0
            if arr and arr < self.hi.get(h, 0): self.late += 1   # finding G's case: arrived before one already read

    def finish(self, now):
        self._close_ledgers(now)
        self._sync()
        self._commit(now)
        self._freeze(now)
        self._prune(now)
        new = sum(L.stats["new"] for L in self.ledgers.values())
        # counts only (public job logs): never names, shops or prices
        extra = [s % n for s, n in (("%d delayed uploads fed", self.late), ("%d lost or stale caches rebuilt", self.rebuilt),
                                     ("%d segments of an unfinished pass set aside", self.set_aside),
                                     ("%d uploads left for the next pass (time budget)", len(self.deferred))) if n]
        print("sales ledger:", self.fed, "rows fed,", new, "new sales,", self.skipped_old, "rows from uploads already read,",
              sum(len(v) for v in self.new.values()), "uploads checkpointed" + ("; " + ", ".join(extra) if extra else ""))
        self.ledgers = {}

    def _close_ledgers(self, now):
        """3: each ledger writes its segments, then one sqlite commit per world holds its state and this pass's stamp
        (old days are frozen after the commit point, in _freeze)"""
        for L in self.ledgers.values():
            L.db.execute("INSERT OR REPLACE INTO hook_meta VALUES ('pass', ?)", (self.pass_id,))
            L.finish(now, freeze=False); L.db.close()

    def _freeze(self, now):
        """7: old days closed, after the commit point, so only committed segments go into a closed file"""
        if not self.ledgers or self.cp.get("pass") != self.pass_id: return
        for L in self.ledgers.values():
            L._freeze(now)
        for world in self.ledgers:
            for d, _, files in os.walk(self._p(world)):
                for fn in files:
                    fp = os.path.join(d, fn)
                    if fn.startswith(("state.sqlite", ".")) or fn.endswith(".jsonl") or os.path.getmtime(fp) < self.t0 - 2: continue
                    with open(fp, "rb") as f: os.fsync(f.fileno())    # closed days and index.json (segments: in _sync)
                _fsync_dir(d)

    def _sync(self):
        """every file the ledgers wrote this pass, and every folder of the store, on disk before the checkpoint moves"""
        for world in self.ledgers:
            for d, _, files in os.walk(self._p(world)):
                for fn in files:
                    fp = os.path.join(d, fn)
                    if fn.startswith("state.sqlite") or os.path.getmtime(fp) < self.t0 - 2: continue
                    with open(fp, "rb") as f: os.fsync(f.fileno())
                _fsync_dir(d)
            if self.cache:
                p = self._p(world, "state.sqlite")
                _copy_durable(p, os.path.join(self.cache, world, "state.sqlite")); _rm_db(p)
        if self.ledgers: _fsync_dir(self.root)

    def _commit(self, now):
        if not self.ledgers: return             # nothing was fed: nothing to commit, the checkpoint stays as it is
        by_day = {}
        for h, ups in self.new.items():
            for up, arr in ups.items():
                by_day.setdefault(_day(arr or now), []).append("%d\t%s\t%d\t%d\n" % (self.n, h, up, arr or now))
        for day, lines in sorted(by_day.items()):          # 4
            _append_durable(self._p(UPLOADS, day + ".tsv"), "".join(lines))
        cp = dict(self.cp, n=self.n, t=int(now), state=dict(self.cp["state"], **{w: self.pass_id for w in self.ledgers}))
        cp["pass"] = self.pass_id
        _durable_write(self._p(CKPT), json.dumps(cp, sort_keys=True))   # 5: the commit point
        self.cp = cp
        for h, ups in self.new.items():
            self.done.setdefault(h, set()).update(ups)
            self.hi[h] = max([self.hi.get(h, 0)] + list(ups.values()))
        os.remove(self._p(INTENT)); _fsync_dir(self.root)   # 6
        self.opened = False

    def _prune(self, now):
        """upload ids and set-aside segments past the Worker's hold, and the marks file of the old design"""
        cut = _day(now - HOLD)
        ud = self._p(UPLOADS)
        for fn in os.listdir(ud) if os.path.isdir(ud) else []:
            if fn.endswith(".tsv") and fn[:10] < cut: os.remove(os.path.join(ud, fn))
        qd = self._p(QUAR)
        for x in os.listdir(qd) if os.path.isdir(qd) else []:
            if x.split("-")[0].isdigit() and int(x.split("-")[0]) < now - HOLD: shutil.rmtree(os.path.join(qd, x))
        if self.ledgers and os.path.exists(self._p("marks.json")): os.remove(self._p("marks.json"))

    def abort(self):
        """after an error: this pass's uncommitted state dropped and its segments set aside at once, so no reader sees
        them; pass-open.json stays (unless the pass had committed), so the next start finishes whatever this could not"""
        for L in self.ledgers.values():
            try: L.db.rollback(); L.db.close()
            except Exception: pass
        self.ledgers = {}
        if self.opened and self.cp.get("pass") != self.pass_id: self._set_aside(self.pass_id)


# ---- the safety wrapper (M3): a ledger failure never stops or changes the market pump

def _note_error(root, stage, kind, now):
    """ledger-errors.json: counts, times, stage and exception type only (no message, row contents, names or prices)"""
    p = os.path.join(root, ERRS)
    try:
        with open(p) as f: e = json.load(f)
        if not isinstance(e, dict): e = {}
    except Exception:
        e = {}
    e["ledger_failing_passes"] = int(e.get("ledger_failing_passes") or 0) + 1
    e["failures_total"] = int(e.get("failures_total") or 0) + 1
    e.setdefault("first", int(now)); e["last"] = int(now)
    e["last_type"], e["last_stage"] = kind, stage
    for k, v in (("by_type", kind), ("by_stage", stage)):
        e.setdefault(k, {}); e[k][v] = int(e[k].get(v) or 0) + 1
    _durable_write(p, json.dumps(e, sort_keys=True))
    return e["ledger_failing_passes"]


def _note_ok(root, now):
    p = os.path.join(root, ERRS)
    if not os.path.exists(p): return
    with open(p) as f: e = json.load(f)
    if e.get("ledger_failing_passes"):
        e["ledger_failing_passes"] = 0; e["recovered"] = int(now)
        _durable_write(p, json.dumps(e, sort_keys=True))


class Guarded:
    """What tools/inbox.py holds. Every entry point catches any error (MemoryError, a full disk, sqlite, a bad
    setting): the ledger is then off for the rest of the pass, nothing of the pass is checkpointed (its uploads stay
    in the Worker and are fed again next pass), ledger-errors.json counts the failure (type and stage only) and one
    counts-only line goes to the log. inbox.py's own work and files are the same whether the ledger is on, off or
    failing."""

    def __init__(self, root, salt, now=None, cache=None, budget=None):
        self.root, self.hook = root, None
        try: self.hook = PumpHook(root, salt, now, cache, budget)
        except Exception as e: self._fail("start", e, now)

    def see(self, h, arr, row, now, up=None):
        if self.hook is None: return
        try: self.hook.see(h, arr, row, now, up)
        except Exception as e: self._fail("see", e, now)

    def finish(self, now):
        if self.hook is None: return
        try: self.hook.finish(now)
        except Exception as e: self._fail("finish", e, now); return
        self.hook = None
        try: _note_ok(self.root, now)
        except Exception: pass

    def _fail(self, stage, e, now):
        hk, self.hook = self.hook, None
        try:
            if hk is not None: hk.abort()
        except Exception: pass
        try: n = _note_error(self.root, stage, type(e).__name__, int(now or time.time()))
        except Exception: n = None
        try: done = hk is not None and hk.cp.get("pass") == hk.pass_id      # failed after its commit point (freezing)
        except Exception: done = False
        try:
            print("sales ledger: OFF for the rest of this pass after %s in %s; %s; failing passes in a row: %s" % (
                type(e).__name__, stage, "this pass was checkpointed before it, old days are frozen next pass" if done else
                "nothing of this pass checkpointed, its uploads are fed again next pass", "?" if n is None else n))
        except Exception: pass


SALT_LABEL = b"clubfm-sales-ledger-salt-v1"


def derived_salt(env=os.environ):
    """SALES_LEDGER_SALT=derive: the seller-hash salt is HMAC-SHA256(INBOX_KEY, label), so no new secret is needed.
    Never printed. Rotating INBOX_KEY changes every seller hash from then on (old days stay as they are)."""
    import hmac, hashlib
    key = env.get("INBOX_KEY")
    return hmac.new(key.encode(), SALT_LABEL, hashlib.sha256).hexdigest() if key else None


OFF_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "OFF")


def from_env(now=None):
    """None (ledger off) unless SALES_LEDGER_DIR and SALES_LEDGER_SALT are set, and always None while the file
    tools/salesledger/OFF exists: the pump re-reads main's tools every pass, so committing that file turns the ledger
    off at the next pass without restarting the pump (the job's environment only changes when a new job starts)."""
    if os.path.exists(OFF_FILE): return None
    root, salt = os.environ.get("SALES_LEDGER_DIR"), os.environ.get("SALES_LEDGER_SALT")
    if salt == "derive": salt = derived_salt()
    try: budget = float(os.environ["SALES_LEDGER_PASS_SECONDS"]) if os.environ.get("SALES_LEDGER_PASS_SECONDS") else None
    except ValueError: budget = None
    return Guarded(root, salt, now, os.environ.get("SALES_LEDGER_CACHE") or None, budget) if root and salt else None
