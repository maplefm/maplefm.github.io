"""The pump hook: off by default, feeds every upload exactly once (finding G), commits a pass whole or not at all,
rebuilds its cache, and never lets a ledger failure reach the pump (M3). Synthetic data only.
Crash tests fork a child pass that dies (os._exit) at one failure boundary, then retry in a fresh hook."""
import contextlib, errno, glob, gzip, io, json, os, re, shutil, sqlite3, sys, tempfile, unittest
from unittest import mock
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(os.path.dirname(HERE)))
from salesledger import hook, ledger  # noqa: E402

T0 = 1_800_000_000
CANARY = "CanaryHookSeller77"
CRASH = 77


def row(s="a", t=T0, p=10_000_000, so=True, w=None):
    r = {"i": "Work Gloves", "p": p, "q": 1, "s": s, "t": t, "_o": 0, "x": {"ATT": 10, "SLOTS": 5}, "fs": t}
    if so: r["so"] = True; r["ss"] = t
    if w: r["w"] = w
    return r


def feed(H, posts, now):
    for h, arr, up, rows in posts:
        for r in rows: H.see(h, arr, r, now, up)


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.cache = None
        for k in ("SALES_LEDGER_DIR", "SALES_LEDGER_SALT", "SALES_LEDGER_CACHE"): os.environ.pop(k, None)

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)
        if self.cache: shutil.rmtree(self.cache, ignore_errors=True)

    def run_pass(self, posts, now):
        H = hook.PumpHook(self.dir, "salt", now, self.cache)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            feed(H, posts, now); H.finish(now)
        return H, buf.getvalue()

    def guarded_pass(self, posts, now):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            G = hook.Guarded(self.dir, "salt", now, self.cache)
            feed(G, posts, now); G.finish(now)
        return G, buf.getvalue()

    def sellers(self, world="Windia"):
        """{seller letter: sightings} by price tag; every sale must appear exactly once. read() alone: it derives
        everything from the day files and never looks at state.sqlite (finding H)"""
        evs = ledger.read(self.dir, world)
        tags = [e["p"] for e in evs]
        self.assertEqual(len(tags), len(set(tags)), "a sale was recorded twice")
        return {chr(e["p"] - 10_000_000) if e["p"] > 10_000_000 else "?": e["n"] for e in evs}

    def sightings(self, world="Windia"):
        """every sighting written to the store (segments and closed days, never the set-aside ones), as (listing, t,
        scanner) for sold and (listing, t) for open ones. Reading would ignore a repeat, but the hook commits a pass
        whole or not at all, so a committed store never holds one: a repeat means a pass was half kept and redone."""
        out = []
        for p in glob.glob(os.path.join(self.dir, world, "*", "*", "*.jsonl")) + glob.glob(os.path.join(self.dir, world, "*", "*.jsonl.gz")):
            with (gzip.open(p, "rt") if p.endswith(".gz") else open(p)) as f: recs = [json.loads(l) for l in f]
            for r in recs:
                if r.get("r") != "obs": continue
                out += [("s", r["id"], t, src) for t, src in r.get("s", ())] + [("o", r["id"], t) for t in r.get("o", ())]
        return out

    def assert_written_once(self, why=""):
        for w in ("Windia", "Zenith"):
            ss = self.sightings(w); self.assertEqual(len(ss), len(set(ss)), "%s: a sighting written twice %s" % (w, why))


def S(letter, t=T0, w=None):
    """a sale whose price tags it with a letter (made-up seller of the same letter)"""
    return row("Synth" + letter, t=t, p=10_000_000 + ord(letter), w=w)


class Hook(Base):
    def test_off_unless_both_settings_are_present(self):
        self.assertIsNone(hook.from_env())
        os.environ["SALES_LEDGER_DIR"] = self.dir; self.assertIsNone(hook.from_env())
        os.environ["SALES_LEDGER_SALT"] = "x"; self.assertIsNotNone(hook.from_env())

    def test_uploads_already_read_are_not_fed_again(self):
        posts = [("h1", T0, 1, [S("a"), S("b")])]
        H1, _ = self.run_pass(posts, T0 + 60)
        H2, _ = self.run_pass(posts + [("h1", T0 + 600, 2, [S("c", t=T0 + 600)])], T0 + 660)
        self.assertEqual((H1.fed, H2.fed, H2.skipped_old), (2, 1, 2))
        self.assertEqual(self.sellers(), {"a": 1, "b": 1, "c": 1})

    def test_upload_without_id_is_fed_and_not_double_counted(self):
        self.run_pass([("h1", 0, None, [S("a")])], T0 + 60); self.run_pass([("h1", 0, None, [S("a")])], T0 + 120)
        self.assertEqual(self.sellers(), {"a": 1})

    def test_worlds_go_to_their_own_ledger(self):
        self.run_pass([("h1", T0, 1, [S("a"), S("z", w="Zenith"), S("q", w="Nowhere")])], T0 + 60)
        self.assertEqual((len(ledger.read(self.dir, "Windia")), len(ledger.read(self.dir, "Zenith"))), (2, 1))

    def test_fresh_runner_rebuilds_the_cache_and_counts_nothing_twice(self):
        self.run_pass([("h1", T0, 1, [S("a")])], T0 + 60)
        os.remove(os.path.join(self.dir, "Windia", "state.sqlite"))
        self.run_pass([("h1", T0, 1, [S("a")]), ("h1", T0 + 600, 2, [S("a", t=T0 + 600)])], T0 + 660)
        self.assertEqual(self.sellers(), {"a": 2})

    def test_log_line_has_counts_only(self):
        _, out = self.run_pass([("h1", T0, 1, [row(CANARY)])], T0 + 60)
        self.assertNotIn(CANARY, out); self.assertNotIn("Work Gloves", out); self.assertNotIn("10000000", out)
        self.assertRegex(out.strip(), r"^sales ledger: \d+ rows fed, \d+ new sales, \d+ rows from uploads already read, \d+ uploads checkpointed(; [\w ,]+)?$")


class ObservationTime(Base):
    """defect X: the ledger counts a sighting at the row's own capture time, never at inbox.py's carried fs/ss"""

    def test_carried_ss_never_reaches_the_ledger(self):
        sold1, open2, sold2 = S("a", t=T0), dict(S("a", t=T0 + 600), so=False), S("a", t=T0 + 1200)
        for r in (open2, sold2): r["ss"] = r["fs"] = T0                 # what inbox.py stores: the first sale's ss
        open2.pop("so")
        keep = json.dumps(sold2, sort_keys=True)
        for n, (r, arr) in enumerate(((sold1, T0 + 5), (open2, T0 + 605), (sold2, T0 + 1205))):
            self.run_pass([("h1", arr, n + 1, [r])], arr + 60)
        self.assertEqual(json.dumps(sold2, sort_keys=True), keep)       # inbox.py's row is not touched
        self.assertEqual([(e["fs"], e["basis"]) for e in ledger.read(self.dir, "Windia")], [(T0, "first"), (T0 + 1200, "relist")])

    def test_row_without_a_time_is_seen_at_its_uploads_arrival(self):
        r = S("a"); del r["t"]
        o = hook.observed(r, "h1", T0 + 7)
        self.assertEqual((o["t"], o["src"], "fs" in o, "ss" in o, "t" in r), (T0 + 7, "h1", False, False, False))
        self.assertNotIn("t", hook.observed(r, "h1", 0))                 # neither: the ledger skips and counts it
        self.assertEqual(hook.observed(S("a", t=T0 - 50), "h1", T0 + 7)["t"], T0 - 50)


class FindingG(Base):
    def test_findingG_four_passes(self):
        """the independent reviewer's case: B (same second as A), C (older arrival, unseen) and D are all recorded"""
        held = []
        for n, post in enumerate([("h1", T0, 101, [S("A")]), ("h1", T0, 102, [S("B")]), ("h1", T0 - 1, 99, [S("C")]),
                                  ("h1", T0 + 1, 103, [S("D")])]):
            held.append(post); self.run_pass(list(held), T0 + 60 * (n + 1))
        self.assertEqual(self.sellers(), {"A": 1, "B": 1, "C": 1, "D": 1})

    def test_same_second_distinct_uploads_are_both_fed(self):
        H, _ = self.run_pass([("h1", T0, 1, [S("a")]), ("h1", T0, 2, [S("b")])], T0 + 60)
        self.assertEqual(H.fed, 2)
        H, _ = self.run_pass([("h1", T0, 1, [S("a")]), ("h1", T0, 2, [S("b")]), ("h1", T0, 3, [S("c")])], T0 + 120)
        self.assertEqual((H.fed, H.skipped_old), (1, 2))
        self.assertEqual(self.sellers(), {"a": 1, "b": 1, "c": 1})

    def test_delayed_upload_with_older_arrival_is_fed(self):
        self.run_pass([("h1", T0, 5, [S("a")])], T0 + 60)
        H, out = self.run_pass([("h1", T0, 5, [S("a")]), ("h1", T0 - 3600, 4, [S("b", t=T0 - 3700)])], T0 + 120)
        self.assertEqual((H.fed, H.late), (1, 1)); self.assertIn("1 delayed uploads fed", out)
        self.assertEqual(self.sellers(), {"a": 1, "b": 1})

    def test_resent_upload_with_the_same_id_is_deduplicated(self):
        a2 = S("a", t=T0 + 300)
        self.run_pass([("h1", T0, 1, [S("a"), a2])], T0 + 400)
        H, _ = self.run_pass([("h1", T0, 1, [S("a"), a2]), ("h1", T0 + 5, 1, [S("a"), a2])], T0 + 500)   # resent copy
        self.assertEqual((H.fed, H.skipped_old), (0, 4))
        self.assertEqual(self.sellers(), {"a": 2})        # two sightings, never four

    def test_ids_are_per_scanner(self):
        self.run_pass([("h1", T0, 7, [S("a")]), ("h2", T0, 7, [S("b")])], T0 + 60)
        self.assertEqual(self.sellers(), {"a": 1, "b": 1})

    def test_restart_between_passes_keeps_the_processed_set(self):
        self.run_pass([("h1", T0, 1, [S("a")])], T0 + 60)
        H = hook.PumpHook(self.dir, "salt", T0 + 120)          # a new process: the set comes from the files
        self.assertIn(1, H.done["h1"])
        H2, _ = self.run_pass([("h1", T0, 1, [S("a")]), ("h1", T0 + 100, 2, [S("b")])], T0 + 180)
        self.assertEqual((H2.fed, H2.skipped_old), (1, 1)); self.assertEqual(self.sellers(), {"a": 1, "b": 1})

    def test_pass_with_nothing_new_leaves_the_checkpoint_alone(self):
        self.run_pass([("h1", T0, 1, [S("a")])], T0 + 60)
        cp = open(os.path.join(self.dir, "checkpoint.json")).read()
        self.run_pass([("h1", T0, 1, [S("a")])], T0 + 120)
        self.assertEqual(open(os.path.join(self.dir, "checkpoint.json")).read(), cp)
        self.assertFalse(os.path.exists(os.path.join(self.dir, "pass-open.json")))

    def test_processed_ids_are_pruned_after_the_hold(self):
        old = T0 - 20 * 86400
        self.run_pass([("h1", old, 1, [S("a", t=T0 - 100)]), ("h1", T0, 2, [S("b")])], T0 + 60)
        ud = os.path.join(self.dir, "uploads")
        self.assertEqual(sorted(os.listdir(ud)), [hook._day(T0) + ".tsv"])     # the 20-day-old id is not kept
        q = os.path.join(self.dir, "quarantine", "%d-abcdef" % (T0 - 18 * 86400)); os.makedirs(q)
        q2 = os.path.join(self.dir, "quarantine", "%d-abcdef" % (T0 - 86400)); os.makedirs(q2)
        open(os.path.join(self.dir, "marks.json"), "w").write("{}")
        self.run_pass([("h1", T0 + 30, 3, [S("c")])], T0 + 120)
        self.assertEqual((os.path.exists(q), os.path.exists(q2), os.path.exists(os.path.join(self.dir, "marks.json"))), (False, True, False))
        H = hook.PumpHook(self.dir, "salt", T0 + 16 * 86400)
        self.assertEqual(H.done.get("h1"), {2, 3})                               # inside the hold: still remembered
        H = hook.PumpHook(self.dir, "salt", T0 + 18 * 86400)
        self.assertEqual(H.done.get("h1"), None)                                 # past it: forgotten

    def test_segments_are_fsynced_before_the_checkpoint_moves(self):
        order, real_fsync, real_replace = [], os.fsync, os.replace
        def fs(fd):
            try: order.append(("fsync", os.readlink("/proc/self/fd/%d" % fd)))
            except OSError: pass
            return real_fsync(fd)
        def rp(a, b): order.append(("replace", str(b))); return real_replace(a, b)
        H = hook.PumpHook(self.dir, "salt", T0 + 60)
        feed(H, [("h1", T0, 1, [S("a")])], T0 + 60)
        with mock.patch("os.fsync", fs), mock.patch("os.replace", rp), contextlib.redirect_stdout(io.StringIO()):
            H.finish(T0 + 60)
        seg = [i for i, (k, p) in enumerate(order) if k == "fsync" and p.endswith(H.pass_id + ".jsonl")]
        ids = [i for i, (k, p) in enumerate(order) if k == "fsync" and "/uploads/" in p]
        cp = [i for i, (k, p) in enumerate(order) if k == "replace" and p.endswith("checkpoint.json")]
        self.assertTrue(seg and ids and cp, order)
        self.assertLess(max(seg), min(cp)); self.assertLess(max(ids), min(cp))


# ---- crash at every failure boundary, then retry

BOUNDARIES = ["before_segment", "mid_segment", "torn_segment", "before_ledger_finish", "ledger_finish_after_state_commit", "mid_freeze",
              "before_upload_ids", "torn_upload_ids", "during_checkpoint_write", "after_checkpoint"]


def _plant(boundary):
    """in the child: die at the boundary (process death: nothing flushed, no finally blocks)"""
    die = lambda *a, **k: os._exit(CRASH)
    n = [0]
    # the ledger keeps a pass's sightings in memory and writes them, one segment file per day, in finish (finding H)
    if boundary == "before_segment":
        ledger.Ledger._write = die
    elif boundary in ("mid_segment", "torn_segment"):
        class Torn:                              # half the bytes reach the file, then the process dies
            def __init__(self, f): self.f = f
            def __enter__(self): return self
            def __exit__(self, *a): self.f.close()
            def write(self, data): self.f.write(data[: len(data) // 2]); self.f.flush(); os._exit(CRASH)
        def op(p, mode="r", *a, **k):
            if str(p).endswith(".jsonl") and "a" in mode:
                n[0] += 1
                if boundary == "mid_segment" and n[0] == 2: os._exit(CRASH)   # the first segment whole, not the next
                if boundary == "torn_segment": return Torn(open(p, mode, *a, **k))
            return open(p, mode, *a, **k)
        ledger.open = op                         # the ledger module's open (its segment writes); nothing else changes
    elif boundary == "before_ledger_finish":
        ledger.Ledger.finish = die
    elif boundary == "ledger_finish_after_state_commit":
        real = ledger.Ledger.finish
        def fin(self, *a, **k): real(self, *a, **k); os._exit(CRASH)          # segments written, state committed
        ledger.Ledger.finish = fin
    elif boundary == "mid_freeze":
        real = ledger._atomic_write
        ledger._atomic_write = lambda p, *a: os._exit(CRASH) if p.endswith("index.json") else real(p, *a)
    elif boundary == "before_upload_ids":
        hook._append_durable = die
    elif boundary == "torn_upload_ids":
        def torn(path, data):
            with open(path, "a") as f: f.write(data[: len(data) // 2]); f.flush()
            os._exit(CRASH)
        hook._append_durable = torn
    elif boundary == "during_checkpoint_write":
        real = os.replace
        os.replace = lambda a, b: os._exit(CRASH) if str(b).endswith("checkpoint.json") else real(a, b)
    elif boundary == "after_checkpoint":
        real = os.remove
        os.remove = lambda p: os._exit(CRASH) if str(p).endswith("pass-open.json") else real(p)
    elif boundary == "cache_copy_out":
        real = hook._copy_durable
        hook._copy_durable = lambda a, b: os._exit(CRASH) if "cache" in b and not b.endswith(".tmp") and "store" not in b else real(a, b)


class Crashes(Base):
    NOW = T0 + 4 * 86400

    def crash_pass(self, posts, now, boundary):
        sys.stdout.flush()
        pid = os.fork()
        if pid == 0:
            try:
                sys.stdout = open(os.devnull, "w")
                _plant(boundary)
                H = hook.PumpHook(self.dir, "salt", now, self.cache)
                feed(H, posts, now); H.finish(now)
            except BaseException:
                os._exit(3)
            os._exit(0)
        return os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])

    def scenario(self, boundary):
        N = self.NOW
        first = [("h1", N - 900, 1, [S("z", t=N - 950)])]                  # committed before the crash: the day is known
        self.run_pass(first, N - 800)
        crashing = first + [("h1", N - 600, 2, [S("a", t=N - 650), S("b", t=N - 640)]), ("h2", N - 600, 2, [S("c", t=N - 630, w="Zenith")]),
                            ("h1", N - 599, 3, [S("o", t=N - 3 * 86400)])]       # an old day: frozen in the same pass
        code = self.crash_pass(crashing, N - 500, boundary)
        self.assertEqual(code, CRASH, "the child did not reach the boundary " + boundary)
        retry = crashing + [("h1", N - 100, 4, [S("a", t=N - 150)])]       # a later sighting of a: one sale, 2 sightings
        H, out = self.run_pass(retry, N)
        self.run_pass(retry, N + 60)                                       # and a quiet pass after it
        self.assertEqual(self.sellers(), {"z": 1, "a": 2, "b": 1, "o": 1}, boundary)
        self.assertEqual(self.sellers("Zenith"), {"c": 1}, boundary)
        self.assert_written_once("after " + boundary)
        H = hook.PumpHook(self.dir, "salt", N + 120)
        self.assertEqual((H.done.get("h1"), H.done.get("h2")), ({1, 2, 3, 4}, {2}), boundary)
        self.assertFalse(os.path.exists(os.path.join(self.dir, "pass-open.json")))
        return out

    def test_crash_before_segment_write(self): self.scenario("before_segment")
    def test_crash_mid_segment_write(self): self.scenario("mid_segment")
    def test_crash_with_a_torn_segment(self): self.scenario("torn_segment")
    def test_crash_after_segment_write_before_ledger_finish(self): self.scenario("before_ledger_finish")
    def test_crash_during_finish_after_state_commit(self): self.scenario("ledger_finish_after_state_commit")
    def test_crash_during_finish_mid_freeze(self): self.scenario("mid_freeze")
    def test_crash_before_upload_ids_written(self): self.scenario("before_upload_ids")
    def test_crash_with_a_torn_upload_id_line(self): self.scenario("torn_upload_ids")
    def test_crash_during_checkpoint_write(self): self.scenario("during_checkpoint_write")
    def test_crash_after_checkpoint_before_pass_closed(self): self.scenario("after_checkpoint")

    def test_crash_while_copying_the_cache_out(self):
        self.cache = tempfile.mkdtemp(prefix="cache")
        self.scenario("cache_copy_out")

    def test_unfinished_pass_is_set_aside_not_deleted(self):
        out = self.scenario("mid_segment")
        self.assertIn("segments of an unfinished pass set aside", out)
        self.assertTrue(glob.glob(os.path.join(self.dir, "quarantine", "*", "Windia", "*", "*", "*.jsonl")))


class Cache(Base):
    def setUp(self):
        super().setUp(); self.cache = tempfile.mkdtemp(prefix="cache")

    def test_state_lives_in_the_cache_not_the_store(self):
        self.run_pass([("h1", T0, 1, [S("a")])], T0 + 60)
        self.assertFalse(os.path.exists(os.path.join(self.dir, "Windia", "state.sqlite")))
        self.assertEqual(hook._stamp(os.path.join(self.cache, "Windia", "state.sqlite")), json.load(open(os.path.join(self.dir, "checkpoint.json")))["state"]["Windia"])
        H, _ = self.run_pass([("h1", T0, 1, [S("a")]), ("h1", T0 + 600, 2, [S("a", t=T0 + 600)])], T0 + 660)
        self.assertEqual(H.rebuilt, 0)
        self.assertFalse(os.path.exists(os.path.join(self.dir, "Windia", "state.sqlite")))
        self.assertEqual(self.sellers(), {"a": 2})     # read() needs no cache beside the store: the day files say it all

    def test_missing_cache_is_rebuilt(self):
        self.run_pass([("h1", T0, 1, [S("a")])], T0 + 60)
        shutil.rmtree(self.cache); os.makedirs(self.cache)
        H, _ = self.run_pass([("h1", T0, 1, [S("a")]), ("h1", T0 + 600, 2, [S("a", t=T0 + 600)])], T0 + 660)
        self.assertEqual(H.rebuilt, 1)
        self.assertEqual(self.sellers(), {"a": 2})

    def test_cache_ahead_of_a_store_whose_push_was_lost_is_not_believed(self):
        self.run_pass([("h1", T0, 1, [S("a")])], T0 + 60)
        snap = tempfile.mkdtemp(); shutil.rmtree(snap); shutil.copytree(self.dir, snap)     # what origin/live holds
        self.run_pass([("h1", T0, 1, [S("a")]), ("h1", T0 + 100, 2, [S("b")])], T0 + 160)   # committed, push lost
        shutil.rmtree(self.dir); shutil.copytree(snap, self.dir); shutil.rmtree(snap)      # git reset --hard
        H, _ = self.run_pass([("h1", T0, 1, [S("a")]), ("h1", T0 + 100, 2, [S("b")])], T0 + 220)
        self.assertEqual((H.rebuilt, H.fed), (1, 1))
        self.assertEqual(self.sellers(), {"a": 1, "b": 1})

    def test_store_state_ahead_of_a_reset_store_is_not_believed(self):
        self.cache = None
        self.run_pass([("h1", T0, 1, [S("a")])], T0 + 60)
        snap = tempfile.mkdtemp(); shutil.rmtree(snap)
        shutil.copytree(self.dir, snap, ignore=shutil.ignore_patterns("state.sqlite*"))     # state.sqlite untracked
        self.run_pass([("h1", T0, 1, [S("a")]), ("h1", T0 + 100, 2, [S("b")])], T0 + 160)
        st = open(os.path.join(self.dir, "Windia", "state.sqlite"), "rb").read()
        shutil.rmtree(self.dir); shutil.copytree(snap, self.dir); shutil.rmtree(snap)
        open(os.path.join(self.dir, "Windia", "state.sqlite"), "wb").write(st)             # survives the reset
        H, _ = self.run_pass([("h1", T0, 1, [S("a")]), ("h1", T0 + 100, 2, [S("b")])], T0 + 220)
        self.assertEqual(H.rebuilt, 1); self.assertEqual(self.sellers(), {"a": 1, "b": 1})


# ---- the safety wrapper (M3)

ALLOWED = {"ledger_failing_passes", "failures_total", "first", "last", "last_type", "last_stage", "by_type", "by_stage", "recovered"}


class Wrapper(Base):
    P1 = [("h1", T0, 1, [row(CANARY, p=10_000_000 + ord("a")), S("b")]), ("h1", T0 + 1, 2, [S("c")])]

    def errs(self):
        p = os.path.join(self.dir, "ledger-errors.json")
        if not os.path.exists(p): return None
        with open(p) as f: return json.load(f)

    def assert_counts_only(self, out):
        e = self.errs(); self.assertIsNotNone(e, "no diagnostic written"); raw = json.dumps(e)
        self.assertTrue(set(e) <= ALLOWED, e)
        for bad in (CANARY, "Work Gloves", "10000097", "Synth", "disk"): self.assertNotIn(bad, raw); self.assertNotIn(bad, out)
        line = [l for l in out.splitlines() if l.startswith("sales ledger")]
        self.assertEqual(len(line), 1, out); self.assertIn("OFF", line[0])

    def failing(self, target, exc, after=0):
        n = [0]; real = target[1]
        def f(*a, **k):
            n[0] += 1
            if n[0] > after: raise exc
            return real(*a, **k)
        return mock.patch.object(target[0], target[2], f)

    def test_memory_error_in_see_is_contained_and_the_pass_is_fed_again(self):
        with self.failing((ledger.Ledger, ledger.Ledger.see, "see"), MemoryError(), after=1):
            G, out = self.guarded_pass(self.P1, T0 + 60)
        self.assertIsNone(G.hook); self.assert_counts_only(out)
        e = self.errs(); self.assertEqual((e["ledger_failing_passes"], e["last_stage"], e["last_type"]), (1, "see", "MemoryError"))
        self.assertEqual(self.sellers(), {})
        G, out = self.guarded_pass(self.P1, T0 + 120)
        self.assertEqual(self.sellers(), {"a": 1, "b": 1, "c": 1})
        self.assertEqual((self.errs()["ledger_failing_passes"], self.errs()["recovered"]), (0, T0 + 120))

    def cache_full(self, after):
        """the ledger's working memory (state.sqlite) fills the disk while a row is recorded: Ledger.see is where a
        pass touches the disk before finish (finding H: segments are written in finish)"""
        real, n = ledger._state_db, [0]
        class Full:
            def __init__(s, db): s._db = db
            def __getattr__(s, k): return getattr(s._db, k)
            def execute(s, sql, *a):
                if sql.startswith("INSERT OR IGNORE INTO sold"):
                    n[0] += 1
                    if n[0] > after: raise sqlite3.OperationalError("database or disk is full")
                return s._db.execute(sql, *a)
        return mock.patch.object(ledger, "_state_db", lambda d: Full(real(d)))

    def segment_full(self):
        """the disk fills while a segment file is written: half its bytes land, then ENOSPC"""
        class Half:
            def __init__(s, f): s.f = f
            def __enter__(s): return s
            def __exit__(s, *a): s.f.close()
            def write(s, data): s.f.write(data[: len(data) // 2]); s.f.flush(); raise OSError(errno.ENOSPC, "No space left on device")
        def op(p, mode="r", *a, **k):
            f = open(p, mode, *a, **k)
            return Half(f) if str(p).endswith(".jsonl") and "a" in mode else f
        return mock.patch.object(ledger, "open", op, create=True)

    def disk_full(self, ctx, stage):
        with ctx: G, out = self.guarded_pass(self.P1, T0 + 60)
        self.assert_counts_only(out); self.assertEqual((self.errs()["failures_total"], self.errs()["last_stage"]), (1, stage))
        self.guarded_pass(self.P1, T0 + 120)
        self.assertEqual(self.sellers(), {"a": 1, "b": 1, "c": 1}, "an upload was checkpointed without its records")
        self.assert_written_once()

    def test_disk_full_inside_the_ledger_loses_nothing(self):
        self.disk_full(self.cache_full(after=1), "see")

    def test_disk_full_while_writing_a_segment_loses_nothing(self):
        self.disk_full(self.segment_full(), "finish")
        self.assertTrue(glob.glob(os.path.join(self.dir, "quarantine", "*", "Windia", "*", "*", "*.jsonl")))   # set aside, kept

    def test_failed_pass_leaves_nothing_readers_see(self):
        """segments written and state committed, then the pass fails before its commit point (the checkpoint cannot be
        written): nothing of it may stay where read() looks"""
        real = hook._durable_write
        def full(p, data):
            if p.endswith("checkpoint.json"): raise OSError(errno.ENOSPC, "No space left on device")
            return real(p, data)
        with mock.patch.object(hook, "_durable_write", full):
            G, out = self.guarded_pass(self.P1, T0 + 60)
        self.assert_counts_only(out); self.assertEqual(self.errs()["last_stage"], "finish")
        self.assertEqual(self.sellers(), {}, "an uncommitted pass's records are visible to readers")
        self.guarded_pass(self.P1, T0 + 120)
        self.assertEqual(self.sellers(), {"a": 1, "b": 1, "c": 1}); self.assert_written_once()

    def test_failure_while_freezing_after_the_commit_loses_nothing(self):
        """old days are frozen after the commit point: a failure there leaves a committed pass, frozen next time"""
        old = [("h1", T0 - 4 * 86400, 9, [S("o", t=T0 - 4 * 86400)])]
        self.guarded_pass(old, T0 - 4 * 86400 + 60)
        with self.failing((ledger.Ledger, ledger.Ledger._freeze, "_freeze"), OSError(errno.ENOSPC, "No space left on device")):
            G, out = self.guarded_pass(old + self.P1, T0 + 60)
        self.assert_counts_only(out); self.assertIn("this pass was checkpointed", out)
        self.assertEqual(self.sellers(), {"o": 1, "a": 1, "b": 1, "c": 1})
        self.assertFalse(glob.glob(os.path.join(self.dir, "Windia", "*", "*.jsonl.gz")))      # not frozen yet
        G, out = self.guarded_pass(old + self.P1 + [("h1", T0 + 100, 3, [S("d", t=T0 + 90)])], T0 + 120)
        self.assertIn("1 rows fed", out)                                                     # nothing fed again but d
        self.assertTrue(glob.glob(os.path.join(self.dir, "Windia", "*", "*.jsonl.gz")))       # the next pass froze it
        self.assertEqual(self.sellers(), {"o": 1, "a": 1, "b": 1, "c": 1, "d": 1}); self.assert_written_once()

    def test_sqlite_error_in_finish_is_contained(self):
        with self.failing((ledger.Ledger, ledger.Ledger.finish, "finish"), sqlite3.OperationalError("disk I/O error")):
            G, out = self.guarded_pass(self.P1, T0 + 60)
        self.assert_counts_only(out); self.assertEqual(self.errs()["last_stage"], "finish")
        self.assertFalse(os.path.exists(os.path.join(self.dir, "checkpoint.json")))
        self.guarded_pass(self.P1, T0 + 120)
        self.assertEqual(self.sellers(), {"a": 1, "b": 1, "c": 1})

    def test_bad_settings_are_contained(self):
        f = os.path.join(self.dir, "a-file"); open(f, "w").write("x")
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            G = hook.Guarded(f, "salt", T0); feed(G, self.P1, T0); G.finish(T0)
        self.assertIsNone(G.hook); self.assertRegex(buf.getvalue(), r"^sales ledger: OFF .* in see; .*: \?\n$")
        with contextlib.redirect_stdout(io.StringIO()):
            G = hook.Guarded(self.dir, "", T0)
        self.assertEqual(self.errs()["last_stage"], "start")

    def test_unreadable_checkpoint_is_an_error_not_a_fresh_start(self):
        self.guarded_pass(self.P1, T0 + 60)
        with open(os.path.join(self.dir, "checkpoint.json"), "w") as f: f.write("{not json")
        G, out = self.guarded_pass(self.P1, T0 + 120)
        self.assertEqual((self.errs()["last_stage"], self.errs()["last_type"]), ("start", "JSONDecodeError"))
        self.assertEqual(self.sellers(), {"a": 1, "b": 1, "c": 1})

    def test_a_persistent_failure_stays_visible(self):
        with self.failing((ledger.Ledger, ledger.Ledger.see, "see"), RuntimeError()):
            for i in range(3): self.guarded_pass(self.P1, T0 + 60 * (i + 1))
        e = self.errs(); self.assertIsNotNone(e, "a failing ledger left no diagnostic")
        self.assertEqual((e["ledger_failing_passes"], e["failures_total"], e["by_type"], e["first"], e["last"]),
                         (3, 3, {"RuntimeError": 3}, T0 + 60, T0 + 180))
        self.guarded_pass(self.P1, T0 + 240)
        e = self.errs(); self.assertEqual((e["ledger_failing_passes"], e["failures_total"]), (0, 3))
        self.assertEqual(self.sellers(), {"a": 1, "b": 1, "c": 1})

    def test_no_exception_ever_leaves_the_wrapper(self):
        for meth in ("see", "finish", "_tally", "_write", "_freeze"):
            with self.subTest(meth=meth), self.failing((ledger.Ledger, getattr(ledger.Ledger, meth), meth), ZeroDivisionError()):
                self.guarded_pass(self.P1, T0 + 60)       # raising here fails the test
        with mock.patch.object(hook.PumpHook, "__init__", side_effect=MemoryError()):
            self.guarded_pass(self.P1, T0 + 60)


if __name__ == "__main__":
    unittest.main()


class Budget(Base):
    """SALES_LEDGER_PASS_SECONDS: once a pass has fed for that long, uploads not yet started wait for the next pass,
    whole; nothing is checkpointed for them, so nothing is skipped (a first start on 15 days of uploads)."""
    def test_spent_budget_defers_whole_uploads_and_the_next_pass_feeds_them(self):
        posts = [("h1", T0 + i, 1000 + i, [row(chr(97 + i), T0 + i, 10_000_000 + 97 + i), row(chr(97 + i), T0 + i, 10_000_000 + 97 + i, so=False)])
                 for i in range(6)]
        clock = iter([0, 0, 0, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100] + [100] * 50)
        H = hook.PumpHook(self.dir, "salt", T0 + 10, None, budget=5)
        with mock.patch.object(hook.time, "time", side_effect=lambda: next(clock)):
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf): feed(H, posts, T0 + 10)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf): H.finish(T0 + 10)
        first = buf.getvalue()
        self.assertIn("left for the next pass", first)
        fed_first = set(H.new.get("h1", {}))
        self.assertTrue(0 < len(fed_first) < 6, fed_first)
        self.assertTrue(all((h, up) not in {("h1", u) for u in fed_first} for h, up in H.deferred))
        self.run_pass(posts, T0 + 20)                 # no budget: everything not yet read is fed, nothing twice
        self.assertEqual(sorted(self.sellers()), [chr(97 + i) for i in range(6)])
        _, out = self.run_pass(posts, T0 + 30)
        self.assertIn("0 rows fed", out)

    def test_an_upload_already_started_is_finished_even_past_the_budget(self):
        posts = [("h1", T0, 7, [row("a", T0, 10_000_097), row("b", T0, 10_000_098)])]
        clock = iter([0, 100, 100, 100] + [100] * 20)
        H = hook.PumpHook(self.dir, "salt", T0 + 10, None, budget=5)
        with mock.patch.object(hook.time, "time", side_effect=lambda: next(clock)):
            feed(H, posts, T0 + 10)
        self.assertEqual(H.fed, 2)
        self.assertFalse(H.deferred)


class DerivedSalt(unittest.TestCase):
    def test_derive_uses_inbox_key_and_needs_it(self):
        a = hook.derived_salt({"INBOX_KEY": "made-up-key-1"}); b = hook.derived_salt({"INBOX_KEY": "made-up-key-2"})
        self.assertTrue(a and b and a != b and "made-up" not in a)
        self.assertIsNone(hook.derived_salt({}))
        with mock.patch.dict(os.environ, {"SALES_LEDGER_DIR": tempfile.mkdtemp(), "SALES_LEDGER_SALT": "derive"}, clear=False):
            os.environ.pop("INBOX_KEY", None)
            self.assertIsNone(hook.from_env(T0))      # no key: the ledger stays off rather than hashing with nothing
            os.environ["INBOX_KEY"] = "made-up-key-1"
            g = hook.from_env(T0)
            self.assertIsNotNone(g.hook); self.assertEqual(g.hook.salt, a)
            os.environ.pop("INBOX_KEY", None)


class KillSwitch(unittest.TestCase):
    def test_off_file_turns_the_ledger_off_whatever_the_environment(self):
        d = tempfile.mkdtemp(); self.addCleanup(shutil.rmtree, d, True)
        with mock.patch.dict(os.environ, {"SALES_LEDGER_DIR": d, "SALES_LEDGER_SALT": "salt"}):
            self.assertIsNotNone(hook.from_env(T0))
            off = os.path.join(d, "OFF"); open(off, "w").close()
            with mock.patch.object(hook, "OFF_FILE", off):
                self.assertIsNone(hook.from_env(T0))
