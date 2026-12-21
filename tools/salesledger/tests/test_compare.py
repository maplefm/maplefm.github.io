"""tools/salesledger/compare.py: the ledger the real inbox.py builds and the vault's sightings copy of the same posts
agree sighting for sighting, and a sighting missing on either side is counted on the right side (planted faults).
Uses test_inbox_guard's made-up posts and run (no names, no real data)."""
import copy, gzip, json, os, shutil, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE); sys.path.insert(0, TOOLS)
import test_inbox_guard as G                         # noqa: E402
HAVE = G.HAVE_INBOX and os.path.exists(os.path.join(TOOLS, "scanvault.py"))


@unittest.skipUnless(HAVE, "tools/inbox.py and tools/scanvault.py not beside the ledger")
class Compare(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ.setdefault("INBOX_KEY", "test-only-key")
        import scanvault, inbox
        from salesledger import compare, ledger
        cls.V, cls.I, cls.C, cls.L = scanvault, inbox, compare, ledger
        inbox.INBOX_KEY = ""
        _, cls.led, _ = G.InboxGuard.run_variant("on")
        cls.now = G.FIX + 600
        cls.vault, _ = scanvault.sightings_of(G.posts(2), set(), now=cls.now)
        cls.days = sorted(cls.vault)

    @classmethod
    def tearDownClass(cls):
        G.InboxGuard.tearDownClass()

    def run_cmp(self, led=None, vault=None):
        rows = self.C.compare(led or self.led, vault or self.vault, "synthetic-salt", self.now, self.I.clean_row, self.days)
        return {(r["world"], r["day"]): r for r in rows}

    def total(self, rows, k, world=None):
        return sum(r[k] for (w, _), r in rows.items() if world in (None, w))

    def test_agree_sighting_for_sighting(self):
        rows = self.run_cmp()
        self.assertEqual(self.total(rows, "vault_only"), 0, rows)
        self.assertEqual(self.total(rows, "ledger_only"), 0, rows)
        self.assertEqual(self.total(rows, "both", "Windia"), 6, rows)        # A B C D E F (A's resend is the same sighting)
        self.assertEqual(self.total(rows, "both", "Zenith"), 1, rows)
        self.assertEqual(self.total(rows, "ledger_sales_best", "Windia"), 6, rows)
        self.assertEqual(self.total(rows, "vault_rows_pump_rejects"), 0, rows)

    def test_counts_only(self):
        text = json.dumps(list(self.run_cmp().values()))
        for s in (G.CANARY, "Work Gloves", "Synth"): self.assertNotIn(s, text)

    def test_fault_ledger_missing_a_sale(self):
        """planted: one sold sighting removed from the ledger's files -> vault only 1, nothing else moves"""
        work = tempfile.mkdtemp(prefix="cmpfault-"); led = os.path.join(work, "ledger")
        shutil.copytree(self.led, led)
        removed = 0
        for d, _, fs in os.walk(os.path.join(led, "Windia")):
            for f in fs:
                p = os.path.join(d, f)
                if not (f.endswith(".jsonl") or f.endswith(".jsonl.gz")): continue
                op = gzip.open if f.endswith(".gz") else open
                with op(p, "rt") as fh: lines = fh.read().splitlines()
                keep = []
                for line in lines:
                    rec = json.loads(line)
                    if not removed and rec.get("r") == "obs" and rec.get("s") and rec.get("p") == 1_000_000 + ord("C"):
                        removed += 1; continue
                    keep.append(line)
                with op(p, "wt") as fh: fh.write("".join(x + "\n" for x in keep))
        self.assertEqual(removed, 1)
        rows = self.run_cmp(led=led)
        shutil.rmtree(work)
        self.assertEqual(self.total(rows, "vault_only"), 1, rows)
        self.assertEqual(self.total(rows, "ledger_only"), 0, rows)

    def test_fault_vault_missing_a_row(self):
        """planted: one sold row taken out of the vault copy -> ledger only 1"""
        vault = copy.deepcopy(self.vault)
        for day, recs in vault.items():
            for x in recs:
                if x["r"].get("so") and x["r"].get("p") == 1_000_000 + ord("E"):
                    recs.remove(x); break
        rows = self.run_cmp(vault=vault)
        self.assertEqual(self.total(rows, "ledger_only"), 1, rows)
        self.assertEqual(self.total(rows, "vault_only"), 0, rows)

    def test_fault_changed_stat(self):
        """planted: the ledger holds a different ATT for one sale -> it shows on both sides, never as agreement"""
        vault = copy.deepcopy(self.vault)
        for recs in vault.values():
            for x in recs:
                if x["r"].get("so") and x["r"].get("p") == 1_000_000 + ord("B"): x["r"]["x"] = {"ATT": 10}
        rows = self.run_cmp(vault=vault)
        self.assertEqual((self.total(rows, "vault_only"), self.total(rows, "ledger_only")), (1, 1), rows)


def _p(tag):
    return 1_000_000 + ord(tag)


@unittest.skipUnless(HAVE, "tools/inbox.py and tools/scanvault.py not beside the ledger")
class FindingL(unittest.TestCase):
    """Finding L (Cycle 8): a sighting on either side only, any missing or unreadable input, an empty or incomplete
    window and a day gone from both systems are each reported, per world, and a comparison that could not be done
    never exits 0. The fixture day is 2027-01-15 (G.FIX); the checks run the next day."""
    DAY, NEXT = "2027-01-15", "2027-01-16"

    @classmethod
    def setUpClass(cls):
        os.environ.setdefault("INBOX_KEY", "test-only-key")
        import scanvault, inbox
        from salesledger import compare, ledger
        cls.V, cls.I, cls.C, cls.L = scanvault, inbox, compare, ledger
        inbox.INBOX_KEY = ""
        _, cls.led, _ = G.InboxGuard.run_variant("on")
        cls.vault, _ = scanvault.sightings_of(G.posts(2), set(), now=G.FIX + 600)
        cls.now = G.FIX + 86400
        cls.ex = {"ledger_start": cls.DAY, "explained": []}

    @classmethod
    def tearDownClass(cls):
        G.InboxGuard.tearDownClass()

    def setUp(self):
        self.work = tempfile.mkdtemp(prefix="findingL-")
        self.addCleanup(shutil.rmtree, self.work, True)

    # helpers -------------------------------------------------------------------------------------------------------
    def ledger_copy(self):
        led = os.path.join(self.work, "ledger"); shutil.copytree(self.led, led); return led

    def edit_ledger(self, led, world, keep):
        """rewrite every ledger file of a world through keep(record) -> record or None; returns records dropped"""
        dropped = 0
        for d, _, fs in os.walk(os.path.join(led, world)):
            for f in fs:
                if not f.endswith(".jsonl"): continue
                fp = os.path.join(d, f)
                out = []
                with open(fp) as fh: lines = fh.read().splitlines()
                for line in lines:
                    rec = keep(json.loads(line))
                    if rec is None: dropped += 1
                    else: out.append(json.dumps(rec))
                with open(fp, "w") as fh: fh.write("".join(x + "\n" for x in out))
        return dropped

    def drop_sale(self, tag):
        return lambda r: None if r.get("r") == "obs" and r.get("s") and r.get("p") == _p(tag) else r

    def vault_without(self, tag, move_to=None):
        v = copy.deepcopy(self.vault)
        for recs in list(v.values()):
            for x in list(recs):
                if x["r"].get("so") and x["r"].get("p") == _p(tag):
                    recs.remove(x)
                    if move_to: v.setdefault(move_to, []).append(x)
        return v

    def run_all(self, led=None, vault=None, n=1, now=None, ex=None, index="ok", broken_copy=False, raise_get=False):
        vault = self.vault if vault is None else vault
        store = {"copy/" + d: recs for d, recs in vault.items()}
        index_doc = {d: {"sha1": "0" * 40, "key": "copy/" + d} for d in vault}
        def get_file(key):
            if raise_get: raise OSError("planted: store unreachable")
            if key == "index":
                return None if index == "missing" else (b"{not json" if index == "junk" else json.dumps(index_doc).encode())
            return store.get(key)
        def open_copy(d, blob, cur):
            if broken_copy: raise self.V.Bad("planted: will not decrypt")
            return None, blob
        return self.C.run(led or self.led, n, now or self.now, "synthetic-salt", self.I.clean_row, get_file,
                          lambda d, e: e, open_copy, "index", ex or self.ex)

    def state(self, rows, world, day=None):
        return next(r for r in rows if r["world"] == world and r["day"] == (day or self.DAY))

    # 0. control --------------------------------------------------------------------------------------------------
    def test_control_reconciled_exit_0(self):
        res, rows, problems, days, _ = self.run_all()
        self.assertEqual((res, problems, days), ("reconciled", [], [self.DAY]), rows)
        self.assertEqual({r["state"] for r in rows}, {"reconciled"})
        self.assertEqual(self.C.EXIT[res], 0)

    # 1, 2. each direction fails -------------------------------------------------------------------------------------
    def test_1_backup_only_fails(self):
        led = self.ledger_copy(); self.assertEqual(self.edit_ledger(led, "Windia", self.drop_sale("C")), 1)
        res, rows, *_ = self.run_all(led=led)
        self.assertEqual(res, "discrepancy")
        self.assertEqual((self.state(rows, "Windia")["state"], self.state(rows, "Windia")["vault_only"]), ("discrepancy", 1))

    def test_2_ledger_only_fails(self):
        """the reviewer's case: ledger_only=1 used to exit 0"""
        res, rows, *_ = self.run_all(vault=self.vault_without("E"))
        w = self.state(rows, "Windia")
        self.assertEqual((res, w["state"], w["ledger_only"], w["ledger_only_pending"]), ("discrepancy", "discrepancy", 1, 0))
        self.assertEqual(self.C.EXIT[res], 1)

    # 3. missing / unreadable index ----------------------------------------------------------------------------------
    def test_3_missing_index_not_compared(self):
        """the reviewer's second case: no index used to exit 0"""
        for how in ("missing", "junk"):
            res, rows, problems, *_ = self.run_all(index=how)
            self.assertEqual((res, rows), ("not_compared", []), how)
            self.assertTrue(problems, how)
            self.assertEqual(self.C.EXIT[res], 2)

    # 4. missing ledger day ------------------------------------------------------------------------------------------
    def test_4_missing_ledger_day(self):
        led = self.ledger_copy(); shutil.rmtree(os.path.join(led, "Zenith", "2027-01", self.DAY))
        res, rows, *_ = self.run_all(led=led)
        z = self.state(rows, "Zenith")
        self.assertEqual((res, z["state"], z["ledger_day"]), ("discrepancy", "discrepancy", False))
        self.assertIn("ledger has no file", z["why"])
        self.assertEqual(self.state(rows, "Windia")["state"], "reconciled")      # 11: the other world is judged alone

    # 5. missing expected backup day ---------------------------------------------------------------------------------
    def test_5_missing_backup_day(self):
        res, rows, problems, *_ = self.run_all(vault={})
        self.assertEqual((res, problems), ("discrepancy", []))
        for w in ("Windia", "Zenith"):
            self.assertIn("backup has no copy", self.state(rows, w)["why"])

    # 6. empty or incomplete window ----------------------------------------------------------------------------------
    def test_6_empty_window_not_compared(self):
        res, rows, problems, days, before = self.run_all(ex={"ledger_start": "2027-02-01", "explained": []})
        self.assertEqual((res, rows, days), ("not_compared", [], []))
        self.assertEqual(before, [self.DAY])

    def test_6_incomplete_window_reports_each_missing_day(self):
        """three days asked, only the fixture day held: the two others are reported, not dropped from the window"""
        res, rows, problems, days, _ = self.run_all(n=3, now=G.FIX + 3 * 86400, ex={"ledger_start": None, "explained": []})
        self.assertEqual(days, ["2027-01-15", "2027-01-16", "2027-01-17"])
        self.assertEqual(res, "discrepancy")
        self.assertEqual(len(rows), 6)
        for r in rows:
            if r["day"] != self.DAY: self.assertEqual(r["state"], "discrepancy")

    def test_6_days_before_ledger_are_not_judged_and_not_counted_as_agreement(self):
        res, rows, problems, days, before = self.run_all(n=2, now=G.FIX + 86400, ex={"ledger_start": self.DAY, "explained": []})
        self.assertEqual((days, before, res), ([self.DAY], ["2027-01-14"], "reconciled"))
        self.assertFalse(any(r["day"] == "2027-01-14" for r in rows))

    # 7. failed reads ------------------------------------------------------------------------------------------------
    def test_7_unreadable_backup_copy_not_compared(self):
        res, rows, problems, *_ = self.run_all(broken_copy=True)
        self.assertEqual(res, "not_compared"); self.assertIn("unreadable", problems[0])

    def test_7_store_unreachable_not_compared(self):
        res, rows, problems, *_ = self.run_all(raise_get=True)
        self.assertEqual((res, rows), ("not_compared", []))

    def test_7_unreadable_ledger_file_not_compared(self):
        led = self.ledger_copy()
        seg = os.path.join(led, "Windia", "2027-01", self.DAY)
        with open(os.path.join(seg, sorted(os.listdir(seg))[0]), "a") as fh: fh.write("{torn write\n")
        res, rows, problems, *_ = self.run_all(led=led)
        self.assertEqual(res, "not_compared"); self.assertIn("ledger Windia", problems[0])

    def test_7_missing_ledger_not_compared(self):
        res, rows, problems, *_ = self.run_all(led=os.path.join(self.work, "nothing-here"))
        self.assertEqual(res, "not_compared")
        os.makedirs(os.path.join(self.work, "empty"))
        self.assertEqual(self.run_all(led=os.path.join(self.work, "empty"))[0], "not_compared")

    # 8. unexpectedly empty -------------------------------------------------------------------------------------------
    def test_8_world_day_empty_on_both_sides(self):
        led = self.ledger_copy()
        self.edit_ledger(led, "Zenith", lambda r: None if r.get("r") == "obs" else r)
        v = copy.deepcopy(self.vault)
        for recs in v.values(): recs[:] = [x for x in recs if x["r"].get("w") != "Zenith"]
        res, rows, *_ = self.run_all(led=led, vault=v)
        z = self.state(rows, "Zenith")
        self.assertEqual((z["vault_sold_sightings"], z["ledger_sold_sightings"], z["state"]), (0, 0, "discrepancy"))
        self.assertIn("unexpectedly empty", z["why"])
        self.assertEqual(res, "discrepancy")

    # 9. delayed uploads ----------------------------------------------------------------------------------------------
    def test_9_late_upload_found_in_a_later_backup_copy(self):
        """sighting E observed on the 15th, uploaded two days late: it sits in the 17th's copy and still matches"""
        v = self.vault_without("E", move_to="2027-01-17")
        res, rows, *_ = self.run_all(vault=v, now=G.FIX + 3 * 86400, n=3, ex={"ledger_start": self.DAY,
            "explained": [{"world": w, "day": d, "vault_only": 0, "ledger_only": 0, "ledger_day": False,
                           "backup_day": d == "2027-01-17", "why": "synthetic: no posts"} for w in ("Windia", "Zenith")
                          for d in ("2027-01-16", "2027-01-17")]})
        w = self.state(rows, "Windia")
        self.assertEqual((w["state"], w["vault_only"], w["ledger_only"]), ("reconciled", 0, 0), rows)
        self.assertEqual(res, "reconciled")

    def test_9_backup_ahead_of_a_running_ledger_is_pending(self):
        led = self.ledger_copy(); self.edit_ledger(led, "Windia", self.drop_sale("E"))
        arr_e = next(x["arr"] for x in self.vault[self.DAY] if x["r"].get("p") == _p("E"))
        rows = self.C.compare(led, self.vault, "synthetic-salt", arr_e + 600, self.I.clean_row, [self.DAY], None, arr_e - 1)
        w = self.state(rows, "Windia")
        self.assertEqual((w["state"], w["vault_only"], w["vault_only_pending"]), ("pending", 1, 1))
        # the same gap with a ledger that last committed 7 hours ago: a stopped ledger is never "pending"
        rows = self.C.compare(led, self.vault, "synthetic-salt", arr_e - 1 + 7 * 3600, self.I.clean_row, [self.DAY], None, arr_e - 1)
        w = self.state(rows, "Windia")
        self.assertEqual((w["state"], w["vault_only_pending"]), ("discrepancy", 0))
        self.assertIn("ledger last committed 7.0 h ago", w["why"])

    def test_9_ledger_ahead_of_the_backup_is_pending_except_on_the_oldest_day(self):
        led = self.ledger_copy()
        seg = os.path.join(led, "Windia", "2027-01", self.DAY)
        for f in os.listdir(seg):                       # every Windia pass read after the backup's newest saved day
            os.rename(os.path.join(seg, f), os.path.join(seg, "1800060000-" + f.split("-", 1)[1]))
        v = self.vault_without("E")
        rows = self.C.compare(led, v, "synthetic-salt", self.now, self.I.clean_row, ["2027-01-14", self.DAY])
        w = self.state(rows, "Windia")
        self.assertEqual((w["state"], w["ledger_only"], w["ledger_only_pending"]), ("pending", 1, 1))
        rows = self.C.compare(led, v, "synthetic-salt", self.now, self.I.clean_row, [self.DAY])
        self.assertEqual(self.state(rows, "Windia")["state"], "discrepancy")   # leaving the window: reported

    # 10. explained exceptions ---------------------------------------------------------------------------------------
    def test_10_explained_exception_exact_counts_only(self):
        v = self.vault_without("E")
        ok = {"ledger_start": self.DAY, "explained": [{"world": "Windia", "day": self.DAY, "vault_only": 0, "ledger_only": 1, "why": "synthetic"}]}
        res, rows, *_ = self.run_all(vault=v, ex=ok)
        self.assertEqual((res, self.state(rows, "Windia")["state"]), ("reconciled", "explained"))
        v2 = self.vault_without("E"); v2 = {d: [x for x in r if x["r"].get("p") != _p("F")] for d, r in v2.items()}
        res, rows, *_ = self.run_all(vault=v2, ex=ok)
        self.assertEqual((res, self.state(rows, "Windia")["state"]), ("discrepancy", "discrepancy"))

    def test_10_shipped_exceptions_file(self):
        ex = self.C.load_exceptions()
        self.assertEqual(ex["ledger_start"], "2026-12-19")
        for e in ex["explained"]:
            self.assertTrue(e.get("why")); self.assertIn(e.get("world"), self.C.WORLDS)

    # 11. both worlds judged alone ------------------------------------------------------------------------------------
    def test_11_one_world_fails_alone(self):
        v = copy.deepcopy(self.vault)
        for recs in v.values(): recs[:] = [x for x in recs if not (x["r"].get("so") and x["r"].get("p") == _p("Z"))]
        res, rows, *_ = self.run_all(vault=v)
        self.assertEqual((self.state(rows, "Windia")["state"], self.state(rows, "Zenith")["state"]), ("reconciled", "discrepancy"))
        self.assertEqual(res, "discrepancy")

    # 12. a day gone from both ---------------------------------------------------------------------------------------
    def test_12_day_missing_from_both(self):
        res, rows, *_ = self.run_all(n=2, now=G.FIX + 2 * 86400, ex={"ledger_start": self.DAY, "explained": []})
        for w in ("Windia", "Zenith"):
            r = self.state(rows, w, self.NEXT)
            self.assertEqual((r["state"], r["backup_day"], r["ledger_day"]), ("discrepancy", False, False))
            self.assertIn("missing from both", r["why"])
        self.assertEqual(res, "discrepancy")

    # main(): exit codes, annotation, status file, counts only ------------------------------------------------------
    def main_with(self, **kw):
        import io, contextlib
        V, C = self.V, self.C
        vault = kw.get("vault", self.vault)
        saved = (V.get_file, V._current, V.open_sightings, C.time.time, os.environ.get("GITHUB_ACTIONS"))
        index_doc = {d: {"sha1": "0" * 40, "key": "copy/" + d} for d in vault}
        V.get_file = lambda key: (None if kw.get("no_index") else json.dumps(index_doc).encode()) if key.endswith("index.json") else vault.get(key[5:])
        V._current = lambda d, e: e
        V.open_sightings = lambda d, blob, cur: (None, blob)
        C.time.time = lambda: self.now
        os.environ["GITHUB_ACTIONS"] = "true"
        from salesledger import hook
        salt = hook.derived_salt
        hook.derived_salt = lambda env=os.environ: "synthetic-salt"
        status = os.path.join(self.work, "status.json")
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out):
                code = C.main([kw.get("led", self.led), "--days", "1", "--status", status])
        finally:
            V.get_file, V._current, V.open_sightings, C.time.time, gha = saved
            hook.derived_salt = salt
            if gha is None: os.environ.pop("GITHUB_ACTIONS", None)
            else: os.environ["GITHUB_ACTIONS"] = gha
        with open(status) as fh: return code, out.getvalue(), json.load(fh)

    def test_main_exit_codes_annotation_and_status(self):
        code, text, st = self.main_with()
        self.assertEqual((code, st["result"]), (0, "reconciled"))
        self.assertIn("::notice title=Ledger vs backup::", text)
        code, text, st = self.main_with(vault=self.vault_without("E"))
        self.assertEqual((code, st["result"], st["exit"]), (1, "discrepancy", 1))
        self.assertIn("::error title=Ledger vs backup::", text)
        code, text, st = self.main_with(no_index=True)
        self.assertEqual((code, st["result"]), (2, "not_compared"))
        self.assertIn("::error title=Ledger vs backup::", text)
        for s in (G.CANARY, "Work Gloves", "Synth", "synthetic-salt"):
            self.assertNotIn(s, text + json.dumps(st))

    def test_main_without_key_is_not_compared(self):
        import io, contextlib
        from salesledger import hook
        salt = hook.derived_salt
        hook.derived_salt = lambda env=os.environ: None
        try:
            with contextlib.redirect_stdout(io.StringIO()) as out:
                code = self.C.main([self.led, "--days", "1"])
        finally:
            hook.derived_salt = salt
        self.assertEqual(code, 2); self.assertIn("NOT COMPARED", out.getvalue())


class Summary(unittest.TestCase):
    """thread 02's note (Dec 21): a window whose only differences are pending must not read as plain agreement"""
    def row(self, day, state):
        return {"world": "Windia", "day": day, "state": state, "why": "", "vault_sold_sightings": 1, "vault_sold_listings": 1,
                "ledger_sold_sightings": 1, "ledger_sold_listings": 1, "both": 1, "vault_only": 0, "vault_only_pending": 0,
                "ledger_only": 0, "ledger_only_pending": 0, "ledger_sales_best": 1, "ledger_sales_min": 1}

    def test_summary_names_pending_and_explained_days(self):
        from salesledger import compare
        days = ["2027-01-01", "2027-01-02", "2027-01-03"]
        rows = [self.row(days[0], "reconciled"), self.row(days[1], "explained"), self.row(days[2], "pending")]
        _, summary = compare.report("reconciled", rows, [], days, [], days[0])
        self.assertEqual(summary, "1 agree, 1 pending, 1 explained of 3 world-days (2027-01-01 to 2027-01-03)")
        _, summary = compare.report("reconciled", rows[:1], [], days[:1], [], days[0])
        self.assertEqual(summary, "1 agree of 1 world-days (2027-01-01 to 2027-01-01)")


if __name__ == "__main__":
    unittest.main()
