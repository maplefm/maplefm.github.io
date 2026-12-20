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


if __name__ == "__main__":
    unittest.main()
