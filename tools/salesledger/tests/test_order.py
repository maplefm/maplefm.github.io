"""Finding H: the ledger's answer must not depend on the order or the passes in which sightings arrive, nor on the
cache. Synthetic data only (made-up sellers, scanners and prices)."""
import gzip, itertools, json, os, random, shutil, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import ledger  # noqa: E402

D = 86400; H = 3600
T0 = 1_800_000_000 - 1_800_000_000 % D + 8 * H          # 08:00 UTC
SALT = "test-salt"


def row(t, so, p=10_000_000, s="seller-a", src="scan-1"):
    r = {"i": "Work Gloves", "p": p, "q": 1, "s": s, "t": t, "_o": 0, "x": {"ATT": 9, "SLOTS": 5}, "src": src}
    if so: r["so"] = True; r["ss"] = t
    return r


def view(evs):
    """what a reader gets, everything included (ids too)"""
    return [(e["e"], e["p"], e["s"], e["fs"], e["t"], e["n"], e["basis"], e["span_over_24h"], e["scanners"]) for e in evs]


def oracle(obs):
    """the rule written out plainly, independently of ledger.derive: (price, fs, t, n, basis, scanners) per sale"""
    out = []
    for p in sorted({o[0] for o in obs}):
        sold = {(t, src) for q, t, so, src in obs if q == p and so}
        opens = {t for q, t, so, src in obs if q == p and not so}
        times = sorted({t for t, _ in sold})
        groups = []
        for i, t in enumerate(times):
            if i == 0: groups.append(([t], "first")); continue
            prev = times[i - 1]
            if any(prev < o < t for o in opens): groups.append(([t], "relist"))
            elif t - prev > D: groups.append(([t], "gap>24h"))
            else: groups[-1][0].append(t)
        for ts, basis in groups:
            sightings = {(t, s) for t, s in sold if ts[0] <= t <= ts[-1]}
            out.append((p, ts[0], ts[-1], len(sightings), basis, len({s for _, s in sightings})))
    return sorted(out, key=lambda x: (x[1], x[0]))


def project(evs):
    return sorted(((e["p"], e["fs"], e["t"], e["n"], e["basis"], e["scanners"]) for e in evs), key=lambda x: (x[1], x[0]))


class Base(unittest.TestCase):
    def setUp(self): self.dir = tempfile.mkdtemp()

    def tearDown(self): shutil.rmtree(self.dir, ignore_errors=True)

    def fresh(self):
        shutil.rmtree(self.dir); self.dir = tempfile.mkdtemp()

    def feed(self, rows, now, pass_id=None, freeze=True, keep=ledger.STATE_KEEP):
        L = ledger.Ledger(self.dir, "Windia", SALT, pass_id=pass_id, keep=keep)
        for r in rows: L.see(r, now)
        L.finish(now, freeze=freeze); L.db.close()
        return L

    def events(self, **kw): return ledger.read(self.dir, "Windia", **kw)


class SoldOpenSold(Base):
    """sold at T0, listed again at T0+60 s, sold again at T0+120 s: two sales whatever the arrival order"""
    OBS = {"S0": row(T0, True), "O60": row(T0 + 60, False), "S120": row(T0 + 120, True)}

    def check(self, feed_order):
        want = None
        for order in itertools.permutations(self.OBS):
            self.fresh(); feed_order([self.OBS[n] for n in order])
            got = view(self.events())
            self.assertEqual([g[6] for g in got], ["first", "relist"], order)
            if want is None: want = got
            self.assertEqual(got, want, order)                # same events, same ids, whatever the order

    def test_all_six_orders_in_one_pass(self):
        self.check(lambda rows: self.feed(rows, T0 + 180))

    def test_all_six_orders_one_pass_each_with_cache_lost_between(self):
        def f(rows):
            for n, r in enumerate(rows):
                if n == 1: os.remove(os.path.join(self.dir, "Windia", "state.sqlite"))           # lost, not rebuilt
                if n == 2:
                    os.remove(os.path.join(self.dir, "Windia", "state.sqlite")); ledger.rebuild_state(self.dir, "Windia", T0 + 300)
                self.feed([r], T0 + 180 + 60 * n, pass_id="p%d" % n)
        self.check(f)

    def test_all_six_orders_across_midnight(self):
        t = T0 - 8 * H + D - 60                                # 23:59 UTC: the second sale is on the next day
        obs = {"S0": row(t, True), "O60": row(t + 60, False), "S120": row(t + 120, True)}
        for order in itertools.permutations(obs):
            self.fresh()
            for n, name in enumerate(order): self.feed([obs[name]], t + 180 + 60 * n, pass_id="p%d" % n)
            self.assertEqual([e["basis"] for e in self.events()], ["first", "relist"], order)

    def test_all_six_orders_with_the_last_one_after_its_day_closed(self):
        want = None
        for order in itertools.permutations(self.OBS):
            self.fresh()
            for n, name in enumerate(order[:2]): self.feed([self.OBS[name]], T0 + 180 + 60 * n, pass_id="p%d" % n)
            self.feed([], T0 + 3 * D, pass_id="p8")                                      # the day closes
            gz = [os.path.join(r, f) for r, _, fs in os.walk(self.dir) for f in fs if f.endswith(".gz")]
            self.assertEqual(len(gz), 1); before = open(gz[0], "rb").read()
            self.feed([self.OBS[order[2]]], T0 + 3 * D + 60, pass_id="p9")
            self.assertEqual(open(gz[0], "rb").read(), before)                            # the closed file is untouched
            got = view(self.events())
            self.assertEqual(len(got), 2, order)
            if want is None: want = got
            self.assertEqual(got, want, order)


class Evidence(Base):
    def test_late_sighting_for_a_closed_day_is_written_to_the_open_day_and_applied(self):
        self.feed([row(T0, True), row(T0 + 60, False)], T0 + 120)
        self.feed([], T0 + 3 * D)                                       # T0's day is frozen now
        L = self.feed([row(T0 + 120, True)], T0 + 3 * D + 60, pass_id="late-pass")
        self.assertEqual(L.stats["late"], 1)
        seg = [os.path.join(r, f) for r, _, fs in os.walk(self.dir) for f in fs if f == "late-pass.jsonl"]
        self.assertEqual(len(seg), 1)
        self.assertIn(ledger._day(T0 + 3 * D), seg[0])                  # in the current open day, not the closed one
        rec = json.loads(open(seg[0]).read())
        self.assertEqual((rec["late"], rec["s"][0][0]), ([ledger._day(T0)], T0 + 120))
        self.assertEqual([e["basis"] for e in self.events()], ["first", "relist"])

    def test_duplicate_sightings_do_not_inflate(self):
        rows = [row(T0, True), row(T0, True), row(T0, True, src="scan-2"), row(T0 + H, True)]
        self.feed(rows, T0 + H); self.feed(rows, T0 + 2 * H)              # re-read in the next pass too
        os.remove(os.path.join(self.dir, "Windia", "state.sqlite")); self.feed(rows, T0 + 3 * H)   # and with no cache
        ev = self.events()
        self.assertEqual([(e["n"], e["scanners"]) for e in ev], [(3, 2)])  # T0 by two scanners, T0+1h: one sale

    def test_gap_over_24h_stays_marked_and_min_leaves_it_out(self):
        self.feed([row(T0, True), row(T0 + 30 * H, True)], T0 + 30 * H)
        ev = self.events()
        self.assertEqual([e["basis"] for e in ev], ["first", "gap>24h"])
        self.assertEqual(ledger.counts(ev), {"best": 2, "min": 1})
        self.assertEqual(len(self.events(count="min")), 1)
        self.feed([row(T0 + 20 * H, False)], T0 + 31 * H)                # an open sighting in between settles it
        self.assertEqual([e["basis"] for e in self.events()], ["first", "relist"])
        self.assertEqual(ledger.counts(self.events()), {"best": 2, "min": 2})

    def test_closing_a_day_thins_open_runs_but_one_late_sale_still_sees_the_relist(self):
        # open every 10 min from 09:00 to 12:00, sold at 08:00 and 13:00; the day closes; then a sale at 10:30 arrives
        rows = [row(T0, True), row(T0 + 5 * H, True)] + [row(T0 + H + m * 600, False) for m in range(19)]
        self.feed(rows, T0 + 5 * H)
        self.feed([], T0 + 3 * D)
        idx = json.load(open(os.path.join(self.dir, "Windia", "index.json")))["days"][ledger._day(T0)]
        self.assertEqual((idx["opens"], idx["opens_dropped"]), (2, 17))
        self.feed([row(T0 + 2 * H + 1800, True)], T0 + 3 * D + 60)
        self.assertEqual([e["basis"] for e in self.events()], ["first", "relist", "relist"])

    def test_a_crash_between_closing_a_day_and_removing_its_segments_loses_nothing(self):
        self.feed([row(T0, True), row(T0 + 60, False), row(T0 + 120, True)], T0 + 180)
        ddir = os.path.join(self.dir, "Windia", ledger._day(T0)[:7], ledger._day(T0))
        saved = {f: open(os.path.join(ddir, f)).read() for f in os.listdir(ddir)}
        want = view(self.events())
        self.feed([], T0 + 3 * D, pass_id="close")                       # closes the day
        os.makedirs(ddir)
        for f, b in saved.items(): open(os.path.join(ddir, f), "w").write(b)   # as if the crash came before the removal
        self.feed([], T0 + 3 * D + 60, pass_id="again")
        self.assertFalse(os.path.exists(ddir)); self.assertEqual(view(self.events()), want)
        os.makedirs(ddir); open(os.path.join(ddir, "stray.jsonl"), "w").write(ledger._line(
            {"r": "obs", "id": json.loads(saved[sorted(saved)[0]].splitlines()[0])["id"], "o": [T0 + 90]}))
        self.feed([], T0 + 3 * D + 120, pass_id="third")                 # a stray write to a closed day is kept, not lost
        self.assertTrue(os.path.exists(os.path.join(ddir, "stray.jsonl")))

    def test_an_older_cache_is_emptied_not_trusted(self):
        import sqlite3
        os.makedirs(os.path.join(self.dir, "Windia"))
        db = sqlite3.connect(os.path.join(self.dir, "Windia", "state.sqlite"))
        db.execute("CREATE TABLE chains(k TEXT PRIMARY KEY, e TEXT)"); db.commit(); db.close()
        self.feed([row(T0, True)], T0)
        self.assertEqual(len(self.events()), 1)


def scenario(rnd):
    """a few listings over 3 days: sales, relists, quiet gaps over 24 h, several scanners, repeated posts. Returns the
    observations (price, t, sold, scanner) and the rows with their arrival times."""
    obs = []
    for n in range(rnd.randint(1, 4)):
        p = 10_000_000 + n
        t = T0 + rnd.randrange(12 * H)
        for _ in range(rnd.randint(1, 4)):                               # sale cycles: seen open, then seen sold
            for _ in range(rnd.choice((0, 0, 1, 2, 3))):
                obs.append((p, t, False, None)); t += rnd.choice((30, 60, 600, 3 * H))
            for _ in range(rnd.randint(1, 4)):
                obs.append((p, t, True, rnd.choice(("scan-1", "scan-2", "scan-3")))); t += rnd.choice((0, 60, 900, 2 * H, 20 * H))
            t += rnd.choice((60, 600, 6 * H, 26 * H))
    obs += [o for o in obs if rnd.random() < .1]                         # the same sighting posted twice
    very_late = set()
    rows = []
    for p, t, so, src in obs:
        u = rnd.random()
        if u < .6: delay = rnd.randrange(600)
        elif u < .9: delay = rnd.randrange(30 * H)
        elif so and p in very_late: delay = rnd.randrange(600)
        else:
            delay = rnd.randrange(int(2.5 * D), 4 * D)                    # after its day closed (one sold per listing:
            if so: very_late.add(p)                                       # see ledger.py "Where the evidence ends")
        rows.append((t + delay, row(t, so, p=p, src=src or "scan-1")))
    return [(p, t, so, src) for p, t, so, src in obs], rows


class Property(Base):
    def test_random_orders_passes_and_cache_loss_give_the_time_order_answer(self):
        rnd = random.Random(20261219)
        n_events = n_relist = n_gap = n_late = 0
        for case in range(500):
            obs, rows = scenario(rnd)
            # reference: every sighting fed in observation-time order, in one pass
            self.fresh()
            last = max(a for a, _ in rows)
            self.feed([r for _, r in sorted(rows, key=lambda x: x[1]["t"])], last, pass_id="ref")
            ref = self.events()
            self.assertEqual(project(ref), oracle(obs), f"case {case}: reference differs from the plain rule")
            # the same sightings in arrival order (shuffled within a pass), cut into random passes, cache lost at random
            self.fresh()
            rows.sort(key=lambda x: x[0])
            keep = rnd.choice((3 * D, ledger.STATE_KEEP))
            i = 0; pn = 0
            while i < len(rows):
                j = i + rnd.randint(1, 6); batch = rows[i:j]; i = j
                if rnd.random() < .3: batch.reverse()                        # a backfill feeding newest first
                rnd.shuffle(batch) if rnd.random() < .5 else None
                sp = os.path.join(self.dir, "Windia", "state.sqlite")
                now = max(a for a, _ in batch)
                u = rnd.random()
                if os.path.exists(sp) and u < .15: os.remove(sp); ledger.rebuild_state(self.dir, "Windia", now, keep=keep)
                elif os.path.exists(sp) and u < .25: os.remove(sp)
                L = self.feed([r for _, r in batch], now, pass_id="%04d" % pn, keep=keep); pn += 1
                n_late += L.stats["late"]
            self.feed([], last + 1, pass_id="%04d" % pn)
            self.assertEqual(view(self.events()), view(ref), f"case {case}: arrival order changed the answer")
            n_events += len(ref); n_relist += sum(e["basis"] == "relist" for e in ref); n_gap += sum(e["basis"] == "gap>24h" for e in ref)
        # the cases really cover what they claim to
        self.assertGreater(n_relist, 100); self.assertGreater(n_gap, 50); self.assertGreater(n_late, 50)
        print(f"\nproperty: 500 cases, {n_events} sale events ({n_relist} relist, {n_gap} gap>24h), {n_late} late sightings", file=sys.stderr)


if __name__ == "__main__":
    unittest.main()
