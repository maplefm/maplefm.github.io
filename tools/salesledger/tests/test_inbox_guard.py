"""The ledger seen from tools/inbox.py (M3 safety wrapper, finding G end to end). The real inbox.main() runs in a child
process on made-up Worker posts with a fixed clock, with the ledger off, on, and failing at each entry point; every
file inbox.py writes must be byte-identical to the ledger-off run, and so must every log line but the ledger's own.
Skipped where tools/inbox.py is not beside tools/salesledger (the ledger's own fault harness copies only the ledger)."""
import base64, datetime, json, os, shutil, subprocess, sys, tempfile, unittest, zlib
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(os.path.dirname(HERE))
HAVE_INBOX = os.path.exists(os.path.join(TOOLS, "inbox.py")) and os.path.exists(os.path.join(TOOLS, "statefile.py"))
sys.path.insert(0, TOOLS)

FIX = 1_800_000_000                                   # the fixed clock of pass 1 (pass 2 is 10 minutes later)
S1, S2 = "0123456789abcdef", "fedcba9876543210"       # made-up scanner install ids
CANARY = "CanaryInboxSeller42"

DRIVER = r'''
import sys, os, json, datetime as _dt
TOOLS, work, variant, clock = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
sys.path.insert(0, TOOLS)
if variant == "import_broken": sys.modules["salesledger.hook"] = None
class FDT(_dt.datetime):
    @classmethod
    def now(cls, tz=None): return _dt.datetime.fromtimestamp(clock, tz or _dt.timezone.utc)
class FD(_dt.date):
    @classmethod
    def today(cls): return _dt.datetime.fromtimestamp(clock, _dt.timezone.utc).date()
class M: datetime, date, timedelta, timezone = FDT, FD, _dt.timedelta, _dt.timezone
import inbox
inbox.datetime = M; inbox.INBOX_KEY = ""
posts = json.load(open(os.path.join(work, "posts.json")))
inbox.fetch_rows = lambda: posts
if variant.startswith("fail_"):
    import errno, sqlite3
    from salesledger import hook, ledger
    def boom(obj, name, exc, after=0, when=None):
        real, n = getattr(obj, name), [0]
        def f(*a, **k):
            if when is None or when(*a):
                n[0] += 1
                if n[0] > after: raise exc
            return real(*a, **k)
        setattr(obj, name, f)
    if variant == "fail_start": boom(hook.PumpHook, "__init__", MemoryError())
    if variant == "fail_see": boom(ledger.Ledger, "see", MemoryError(), after=2)
    if variant == "fail_finish": boom(ledger.Ledger, "finish", sqlite3.OperationalError("disk I/O error"))
    if variant == "fail_disk":                  # the working memory (state.sqlite) fills the disk while rows are fed
        real_db, nins = ledger._state_db, [0]
        class Full:
            def __init__(s, db): s._db = db
            def __getattr__(s, k): return getattr(s._db, k)
            def execute(s, sql, *a):
                if sql.startswith("INSERT OR IGNORE INTO sold"):
                    nins[0] += 1
                    if nins[0] > 1: raise sqlite3.OperationalError("database or disk is full")
                return s._db.execute(sql, *a)
        ledger._state_db = lambda d: Full(real_db(d))
    if variant == "fail_segment":               # the disk fills while a segment file is written: half of it lands
        class Half:
            def __init__(s, f): s.f = f
            def __enter__(s): return s
            def __exit__(s, *a): s.f.close()
            def write(s, data): s.f.write(data[: len(data) // 2]); s.f.flush(); raise OSError(errno.ENOSPC, "No space left on device")
        ledger.open = lambda p, mode="r", *a, **k: Half(open(p, mode, *a, **k)) if str(p).endswith(".jsonl") and "a" in mode else open(p, mode, *a, **k)
    if variant == "fail_checkpoint": boom(hook, "_durable_write", OSError(errno.ENOSPC, "No space"), when=lambda p, *a: p.endswith("checkpoint.json"))
a = os.path.join(work, "arch")
sys.argv = ["inbox.py", a + "/inbox.json", a + "/inbox_block.json", a + "/inbox_state.json", a + "/links.json"]
inbox.main()
'''


def iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def sale(letter, t, w=None, s=None):
    r = {"s": s or "Synth" + letter, "i": "Work Gloves", "p": 1_000_000 + ord(letter), "q": 1, "t": t, "so": True, "_o": 0, "x": {"ATT": 9}}
    if w: r["w"] = w
    return r


def upload(sid, seq, arr, rows, parts=1, only=None, at=None):
    """a v2 upload as the Worker hands it over: one post per part, [arrival, message]"""
    docs = [{"src": "watcher-shop", "at": iso(at or arr - 30).replace("Z", "+00:00"), "rows": rows}]
    z = base64.b64encode(zlib.compress(json.dumps(docs).encode())).decode()
    cut = [z[i * len(z) // parts:(i + 1) * len(z) // parts] for i in range(parts)]
    return [[iso(arr), json.dumps({"v": 2, "id": sid, "seq": seq, "k": k, "n": parts, "z": cut[k]})] for k in range(parts) if only is None or k in only]


def posts(p):
    T = FIX - 600
    out = upload(S1, T * 1000, T, [sale("A", T - 60), dict(sale("O", T - 60), so=False)]) \
        + upload(S1, T * 1000 + 7, T, [sale("B", T - 50)]) \
        + upload(S1, T * 1000 + 9, T + 2, [sale("C", T - 40), sale("Z", T - 40, w="Zenith")], parts=2) \
        + upload(S2, T * 1000, T + 3, [sale("D", T - 30, s=CANARY)]) \
        + upload(S1, (T + 5) * 1000, T + 5, [sale("F", T - 20)], parts=2, only=None if p == 2 else {0})
    if p == 2:
        out += upload(S1, (T - 100) * 1000, T - 100, [sale("E", T - 200)])        # delayed: older arrival than A
        out += upload(S1, T * 1000, T + 400, [sale("A", T - 60), dict(sale("O", T - 60), so=False)], at=T - 30)   # A resent
    return out


@unittest.skipUnless(HAVE_INBOX, "tools/inbox.py not beside the ledger")
class InboxGuard(unittest.TestCase):
    RUNS = {}

    @classmethod
    def run_variant(cls, v, fail_pass2=False):
        key = (v, fail_pass2)
        if key in cls.RUNS: return cls.RUNS[key]
        work = tempfile.mkdtemp(prefix="inboxguard-"); os.makedirs(os.path.join(work, "arch"))
        led = os.path.join(work, "ledger")
        env = {k: x for k, x in os.environ.items() if not k.startswith("SALES_LEDGER")}
        if v != "off":
            env.update(SALES_LEDGER_DIR=led, SALES_LEDGER_SALT="synthetic-salt")
            if v == "bad_env": open(led, "w").write("not a folder")
        res = []
        for p in (1, 2):
            json.dump(posts(p), open(os.path.join(work, "posts.json"), "w"))
            pv = v if p == 1 or fail_pass2 or v in ("off", "bad_env", "import_broken") else "on"
            r = subprocess.run([sys.executable, "-c", DRIVER, TOOLS, work, pv, str(FIX + 600 * (p - 1))], env=env, capture_output=True, text=True, timeout=300)
            files = {}
            for d, _, fs in os.walk(os.path.join(work, "arch")):
                for f in fs: files[os.path.relpath(os.path.join(d, f), work)] = open(os.path.join(d, f), "rb").read()
            res.append({"code": r.returncode, "err": r.stderr[-2000:], "files": files,
                        "log": [l for l in r.stdout.splitlines() if not l.startswith("sales ledger")],
                        "ledger_log": [l for l in r.stdout.splitlines() if l.startswith("sales ledger")]})
        cls.RUNS[key] = (res, led, work)
        return cls.RUNS[key]

    @classmethod
    def tearDownClass(cls):
        for _, _, work in cls.RUNS.values(): shutil.rmtree(work, ignore_errors=True)
        cls.RUNS = {}

    def events(self, led, world="Windia"):
        from salesledger import ledger
        evs = ledger.read(led, world) if os.path.isdir(led) else []
        tags = sorted(chr(e["p"] - 1_000_000) for e in evs)
        self.assertEqual(len(tags), len(set(tags)), "a sale recorded twice")
        return "".join(tags)

    def same_as_off(self, v, fail_pass2=False):
        off, _, _ = self.run_variant("off")
        res, led, _ = self.run_variant(v, fail_pass2)
        for p in (0, 1):
            self.assertEqual(res[p]["code"], 0, "%s pass %d: inbox.py stopped: %s" % (v, p + 1, res[p]["err"]))
            self.assertEqual(sorted(res[p]["files"]), sorted(off[p]["files"]), v)
            for f in off[p]["files"]:
                self.assertEqual(res[p]["files"][f], off[p]["files"][f], "%s pass %d: %s differs from the ledger-off run" % (v, p + 1, f))
            self.assertEqual(res[p]["log"], off[p]["log"], v)
        return res, led

    def test_ledger_on_changes_nothing_and_records_every_upload_once(self):
        res, led = self.same_as_off("on")
        self.assertEqual(self.events(led), "ABCDEF")           # same second (A, B), multipart (C, F), delayed (E), resent A once
        self.assertEqual(self.events(led, "Zenith"), "Z")
        self.assertRegex(res[1]["ledger_log"][0], r"^sales ledger: \d+ rows fed, 2 new sales, \d+ rows from uploads already read, 2 uploads checkpointed; 1 delayed uploads fed$")
        self.assertEqual(self.events(led), "ABCDEF")
        for d, _, fs in os.walk(led):
            for f in fs:
                if not f.startswith("state.sqlite"): self.assertNotIn(CANARY.encode(), open(os.path.join(d, f), "rb").read())

    def test_multipart_upload_is_fed_only_once_complete(self):
        res, led = self.same_as_off("on")
        self.assertRegex(res[0]["ledger_log"][0], r"^sales ledger: \d+ rows fed, 5 new sales, .*, 4 uploads checkpointed$")

    def check_failure(self, v, stage, kind, recovers=True):
        res, led = self.same_as_off(v)
        line = res[0]["ledger_log"]
        self.assertEqual(len(line), 1, line); self.assertIn("OFF", line[0]); self.assertIn(kind, line[0])
        self.assertNotIn(CANARY, line[0]); self.assertNotIn("Work Gloves", line[0])
        if stage is None: return led
        e = json.load(open(os.path.join(led, "ledger-errors.json")))
        self.assertEqual((e["last_stage"], e["last_type"], e["failures_total"]), (stage, kind, 1))
        self.assertNotIn(CANARY, json.dumps(e)); self.assertNotIn("Synth", json.dumps(e)); self.assertNotIn("space", json.dumps(e))
        if recovers:                                        # pass 2 runs healthy: everything is fed, nothing twice
            self.assertEqual((self.events(led), self.events(led, "Zenith")), ("ABCDEF", "Z"), v)
            self.assertEqual(e["ledger_failing_passes"], 0)
        return led

    def test_failure_at_start(self): self.check_failure("fail_start", "start", "MemoryError")
    def test_failure_in_see(self): self.check_failure("fail_see", "see", "MemoryError")
    def test_failure_in_finish(self): self.check_failure("fail_finish", "finish", "OperationalError")
    def test_disk_full_inside_the_ledger(self): self.check_failure("fail_disk", "see", "OperationalError")
    def test_disk_full_while_writing_a_segment(self): self.check_failure("fail_segment", "finish", "OSError")
    def test_disk_full_at_the_checkpoint(self): self.check_failure("fail_checkpoint", "finish", "OSError")
    def test_bad_settings(self): self.check_failure("bad_env", None, "")
    def test_ledger_that_cannot_be_imported(self): self.check_failure("import_broken", None, "could not load")

    def test_persistent_failure_is_counted_per_pass(self):
        res, led = self.same_as_off("fail_see", fail_pass2=True)
        e = json.load(open(os.path.join(led, "ledger-errors.json")))
        self.assertEqual((e["ledger_failing_passes"], e["failures_total"]), (2, 2))
        self.assertIn("failing passes in a row: 2", res[1]["ledger_log"][0])
        self.assertFalse(os.path.exists(os.path.join(led, "checkpoint.json")))   # nothing claimed as read


@unittest.skipUnless(HAVE_INBOX, "tools/inbox.py not beside the ledger")
class SoldRelistedSoldAgain(unittest.TestCase):
    """Defect X (thread 02): inbox.py copies "ss" (when the pump first saw the listing sold) from an already-stored row
    with the same listing identity, through an open row too, so the second sale of a relisted listing carries the
    first sale's "ss". The ledger must count each sighting at its own time: sold, open again, sold again = 2 sales.
    Three real inbox.main() passes, one upload each, ten minutes apart; the earlier uploads stay in the Worker."""

    def test_second_sale_of_a_relisted_listing_is_its_own_sale(self):
        import statefile
        work = tempfile.mkdtemp(prefix="inbox-x-"); os.makedirs(os.path.join(work, "arch"))
        try:
            led = os.path.join(work, "ledger")
            env = {k: x for k, x in os.environ.items() if not k.startswith("SALES_LEDGER")}
            env.update(SALES_LEDGER_DIR=led, SALES_LEDGER_SALT="synthetic-salt")
            L = sale("L", 0)                                            # one listing: seller, item, price, stats, _o
            seen = [(FIX - 120, True), (FIX + 480, False), (FIX + 1080, True)]   # sold, open (relisted), sold again
            held = []
            for p, (t, so) in enumerate(seen):
                clock = FIX + 600 * p
                held += upload(S1, clock * 1000, clock - 5, [dict(L, t=t, so=so)], at=t)
                json.dump(held, open(os.path.join(work, "posts.json"), "w"))
                r = subprocess.run([sys.executable, "-c", DRIVER, TOOLS, work, "on", str(clock)], env=env, capture_output=True, text=True, timeout=300)
                self.assertEqual(r.returncode, 0, r.stderr[-2000:])
            st = statefile.load(os.path.join(work, "arch", "inbox_state.json"))
            rows = [r for me in st["ids"].values() for d in me["docs"].values() for r in d["rows"].values() if r.get("i") == L["i"]]
            self.assertEqual(len(rows), 1)                              # one listing identity, stored once
            # the carry-over is really there: the stored row is the third sighting, with the first pass's "ss"
            self.assertEqual((rows[0]["t"], rows[0].get("so"), rows[0]["ss"]), (FIX + 1080, True, FIX))
            from salesledger import ledger
            evs = ledger.read(led, "Windia")
            self.assertEqual([(e["fs"], e["basis"]) for e in evs], [(FIX - 120, "first"), (FIX + 1080, "relist")])
        finally:
            shutil.rmtree(work, ignore_errors=True)


@unittest.skipUnless(HAVE_INBOX, "tools/inbox.py not beside the ledger")
class UploadIds(unittest.TestCase):
    def ids(self, rows):
        import inbox
        return [(g[0], g[-1]) for g in inbox.payloads(rows, set(), FIX)]

    def test_same_seq_new_content_is_another_upload(self):
        a = self.ids(upload(S1, FIX * 1000, FIX, [sale("A", FIX)]))
        b = self.ids(upload(S1, FIX * 1000, FIX, [sale("B", FIX)]))
        self.assertEqual(len(a), 1); self.assertNotEqual(a, b)
        self.assertEqual(a, self.ids(upload(S1, FIX * 1000, FIX + 99, [sale("A", FIX)], at=FIX - 30)))   # resent: same id

    def test_reused_key_end_to_end(self):
        """two different uploads under one (scanner, seq), same millisecond (the Worker's partner posts), single-part and
        2-part with parts interleaved, then the same posts resent: real inbox.main, the ledger on. Every sale once."""
        work = tempfile.mkdtemp(prefix="inbox-reused-"); os.makedirs(os.path.join(work, "arch"))
        try:
            led = os.path.join(work, "ledger")
            env = {k: x for k, x in os.environ.items() if not k.startswith("SALES_LEDGER")}
            env.update(SALES_LEDGER_DIR=led, SALES_LEDGER_SALT="synthetic-salt")
            T = FIX - 300
            a, b = upload(S1, T * 1000, T, [sale("A", T - 20)]), upload(S1, T * 1000, T, [sale("B", T - 20)])
            c, d = upload(S1, T * 1000 + 1, T, [sale("C", T - 10)], parts=2), upload(S1, T * 1000 + 1, T, [sale("D", T - 10)], parts=2)
            logs = []
            for p, held in enumerate([a + b + [c[0], d[0], c[1], d[1]],
                                      a + b + [c[0], d[0], c[1], d[1]] + upload(S1, T * 1000, T + 200, [sale("A", T - 20)], at=T - 30) + [d[1], c[0]]]):
                json.dump(held, open(os.path.join(work, "posts.json"), "w"))
                r = subprocess.run([sys.executable, "-c", DRIVER, TOOLS, work, "on", str(FIX + 600 * p)], env=env, capture_output=True, text=True, timeout=300)
                self.assertEqual(r.returncode, 0, r.stderr[-2000:])
                logs.append([l for l in r.stdout.splitlines() if l.startswith("sales ledger")][0])
            from salesledger import ledger
            evs = ledger.read(led, "Windia")
            self.assertEqual(sorted(chr(e["p"] - 1_000_000) for e in evs), ["A", "B", "C", "D"])
            self.assertRegex(logs[0], r"^sales ledger: 4 rows fed, 4 new sales, 0 rows from uploads already read, 4 uploads checkpointed$")
            self.assertRegex(logs[1], r"^sales ledger: 0 rows fed, 0 new sales, 4 rows from uploads already read, 0 uploads checkpointed$")
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def test_incomplete_multipart_upload_has_no_id_yet(self):
        self.assertEqual(self.ids(upload(S1, FIX * 1000, FIX, [sale("A", FIX)], parts=3, only={0, 2})), [])
        self.assertEqual(len(self.ids(upload(S1, FIX * 1000, FIX, [sale("A", FIX)], parts=3))), 1)


if __name__ == "__main__":
    unittest.main()
