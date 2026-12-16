"""Two backups at once (Stage 6, Dec 15 2026). A deterministic harness: no threads, no sleeps, no luck.

A run is stopped at a named point (the moment it is about to make a particular write or read) and a second, complete
action is carried out before it goes on. That is exactly how the reviewer forced the fault this file exists for: an
older run passed its pointer comparison, a newer run published, and the older run then wrote the pointer last.

Twenty scenarios. For each one the harness records the recovery point before, who ran, what each tried to publish, what
each reported, the recovery point after, how many objects were written, whether the copy that was verified before can
still be read back, and whether what the runs reported is the truth about the pointer. `print` shows the table.

Everything is made up. The bucket is the in-memory one from tools/kvbackup_cf.py, which refuses a write whose condition
does not hold, as the proposed /store route does. One section plays TODAY's deployed route, which cannot.

Run: python3 tests/kvbackup_race.py            python3 tests/kvbackup_race.py print
"""
import os, sys, json, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "tools"))
spec = importlib.util.spec_from_file_location("kvt", os.path.join(HERE, "kvbackup.py")); T = importlib.util.module_from_spec(spec); spec.loader.exec_module(T)
import kvbackup as B, kvbackup_cf as C

LOG, TABLE = [], []
def ok(name, cond, detail=""):
    LOG.append(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(detail)[:300]))

PASS = "correct horse battery staple one"
ENV = {"ACCOUNTS_BACKUP": "on", "ACCOUNTS_BACKUP_CF_ACCOUNT": "synthetic-account", "ACCOUNTS_BACKUP_NAMESPACE": "synthetic-namespace", "ACCOUNTS_BACKUP_KV_TOKEN": "x", "INBOX_PULL_KEY": "x", "ACCOUNTS_BACKUP_PASSPHRASE": PASS}
def baseline(v=1, n=14): return {"source": C.source_of(ENV), "min_records": n, "families": {"acct:": 6}, "approved": "2026-12-15, synthetic", "version": v}
NOW = T.NOW


_real_key, _keys = C._key, {}
def _remembered_key(passphrase, salt):
    k = (passphrase, bytes(salt))
    if k not in _keys: _keys[k] = _real_key(passphrase, salt)
    return _keys[k]
C._key = _remembered_key

class Bucket(C.MemoryBucket):
    """The conditional in-memory bucket, with named stopping points and faults.
       stop_at(method, name, fn, nth=1)   just before the nth call of `method` on an object whose name ends with `name`, do fn() once
       fail[(method, name)] = n      that call raises n times WITHOUT doing anything (a timeout before the store acted)
       lost[(method, name)] = n      that call does its work and THEN raises n times (the answer was lost)"""
    def __init__(self):
        super().__init__(); self.stops, self.fail, self.lost, self.list_fail, self.hide = [], {}, {}, 0, None
    def stop_at(self, method, name, fn, nth=1): self.stops.append([method, name, fn, nth])
    def _store(self, name, body): self.ptr_writes = getattr(self, "ptr_writes", 0) + (name == "LATEST.json"); super()._store(name, body)
    def _pre(self, method, name):
        for s in list(self.stops):
            if s[0] == method and name.endswith(s[1]):
                s[3] -= 1
                if s[3] == 0: self.stops.remove(s); s[2]()
        for (m, suffix), n in list(self.fail.items()):
            if m == method and name.endswith(suffix) and n: self.fail[(m, suffix)] = n - 1; raise IOError("no answer from the store")
    def _post(self, method, name):
        for (m, suffix), n in list(self.lost.items()):
            if m == method and name.endswith(suffix) and n: self.lost[(m, suffix)] = n - 1; raise IOError("the answer was lost")
    def get_tagged(self, name): self._pre("get_tagged", name); return super().get_tagged(name)
    def put(self, name, body):                                     # a plain write passes the same stopping points and faults as a conditional one
        self._pre("put", name); self._pre("put_if", name); super().put(name, body); self._post("put", name); self._post("put_if", name)
    def put_if(self, name, body, etag=None, absent=False):
        self._pre("put_if", name); r = super().put_if(name, body, etag=etag, absent=absent)
        if r: self._post("put_if", name)
        return r
    def list(self, prefix=""):
        if self.list_fail: self.list_fail -= 1; raise IOError("the listing is unavailable")
        return [n for n in super().list(prefix) if not (self.hide and self.hide in n)]
    def list_meta(self, prefix=""):
        if self.list_fail: self.list_fail -= 1; raise IOError("the listing is unavailable")
        return {n: a for n, a in super().list_meta(prefix).items() if not (self.hide and self.hide in n)}


def dest_of(bucket, pw=PASS): return C.SealedBucket(bucket, pw)
def pointer(bucket, pw=PASS):
    try: return json.loads(dest_of(bucket, pw).get("LATEST.json").decode())["id"]
    except Exception: return None
def recoverable(bucket, bid, pw=PASS):
    if not bid: return None
    try: B.load_verified(dest_of(bucket, pw), bid, NOW + 10 ** 6); return True
    except Exception: return False
def chain(bucket, pw=PASS):
    """The pointer's backup and every backup it names as coming before it."""
    out, cur = [], pointer(bucket, pw)
    while cur and cur not in out:
        out.append(cur)
        try: cur = json.loads(dest_of(bucket, pw).get(f"backups/{cur}/manifest.json").decode()).get("previous")
        except Exception: break
    return out

class World:
    """One destination with a verified first backup, and a way to start runs against it."""
    def __init__(self, n=20, established=True):
        self.src, self.bucket, self.said, self.runs = T.synth(n), Bucket(), [], []
        C.provision(env=ENV, bucket=self.bucket, now=NOW - 60, confirm_new=True, out=self.said.append)
        if established:
            C.run(env=ENV, allow=True, store=self.src, bucket=self.bucket, now=NOW, out=self.said.append, sleep=T.nosleep, baseline=None, run_id="disc0000")
            r = C.run(env=ENV, allow=True, store=self.src, bucket=self.bucket, now=NOW + 10, out=self.said.append, sleep=T.nosleep, baseline=baseline(), run_id="first000")
            assert r["state"] == "published", r
        self.initial = pointer(self.bucket); self.writes0 = self.bucket.writes
    def run(self, label, at, base="v1", env=ENV, **kw):
        b = baseline() if base == "v1" else base
        r = C.run(env=env, allow=True, store=kw.pop("store", self.src), bucket=kw.pop("bucket", self.bucket), now=NOW + at, out=self.said.append, sleep=T.nosleep, baseline=b, run_id=kw.pop("run_id", ("".join(c for c in label.lower() if c.isalnum()) + "0000000")[:8]), **kw)
        self.runs.append((label, r)); return r

def record(n, title, w, note=""):
    """One row of the table, and the two questions asked of every scenario."""
    final = pointer(w.bucket); ch = chain(w.bucket)
    claims = [(lab, r.get("id")) for lab, r in w.runs if r.get("state") == "published"]
    # the truth test: a run may say "published" only if its backup is the recovery point or one the recovery point was built on
    honest = all(i in ch for _, i in claims) and (final == w.initial or any(i == final for _, i in claims) or note in ("by hand", "pointer removed by the test"))
    row = {"n": n, "scenario": title, "initial_recovery_point": w.initial, "executions": [lab for lab, _ in w.runs], "candidates": {lab: r.get("id") for lab, r in w.runs},
           "reported": {lab: r.get("state") + (" (" + str(r.get("why")) + ")" if r.get("why") else "") for lab, r in w.runs}, "final_recovery_point": final,
           "storage_writes": w.bucket.writes - w.writes0, "prior_verified_copy_recoverable": recoverable(w.bucket, w.initial), "reports_match_the_pointer": honest}
    TABLE.append(row); return row


def main():
    # ------------------------------------------------------------------ 1. the reviewer's finding
    def sec_1():
        w = World(); nb = {}
        w.bucket.stop_at("put_if", "LATEST.json", lambda: nb.update(r=w.run("B", 200)))
        a = w.run("A", 100); b = nb["r"]; row = record(1, "An older run finishing after a newer one", w)
        ok("S1 the newer run published", b["state"] == "published" and pointer(w.bucket) == b["id"], row)
        ok("S1 the older run did not move the recovery point back", row["final_recovery_point"] == b["id"] and row["final_recovery_point"] != a["id"], row)
        ok("S1 the older run did not report success", a["state"] == "superseded" and a["recovery_point"] == b["id"], a)
        ok("S1 the older run's export is kept, complete, and is not the pointer", recoverable(w.bucket, a["id"]) and a["id"] not in chain(w.bucket), a)
        ok("S1 the copy that was verified before both runs can still be read back", row["prior_verified_copy_recoverable"] is True)
        ok("S1 what the runs reported is the truth about the pointer", row["reports_match_the_pointer"], row)
        ok("S1 the older run's refused write stored nothing: the pointer was written once since the start, by the newer run", w.bucket.ptr_writes - 1 == 1, w.bucket.ptr_writes)

    # ------------------------------------------------------------------ 2. both read the pointer before either writes
    def sec_2():
        w = World(); nb = {}
        w.bucket.stop_at("put_if", "part-00001.jsonl.gz", lambda: nb.update(r=w.run("B", 100)))      # A has read the pointer and its tag; B now does the same
        a = w.run("A", 100, run_id="aaaa0001"); b = nb["r"]; row = record(2, "Two runs reading the pointer at the same moment", w)
        ok("S2 exactly one of two runs that read the same pointer published", [a["state"], b["state"]].count("published") == 1 and [a["state"], b["state"]].count("superseded") == 1, row)
        ok("S2 the pointer names the one that published", row["final_recovery_point"] == (a if a["state"] == "published" else b)["id"] and row["reports_match_the_pointer"], row)

    # ------------------------------------------------------------------ 3. same second
    def sec_3():
        w = World(); nb = {}
        w.bucket.stop_at("put_if", "part-00001.jsonl.gz", lambda: nb.update(r=w.run("B", 100, run_id="bbbb0003")))
        a = w.run("A", 100, run_id="aaaa0003"); b = nb["r"]; row = record(3, "Two runs starting in the same second", w)
        ok("S3 two runs in one second write into two different folders", a["id"] != b["id"] and a["id"][:16] == b["id"][:16], (a["id"], b["id"]))
        ok("S3 both exports are complete and neither holds the other's parts", recoverable(w.bucket, a["id"]) and recoverable(w.bucket, b["id"]))
        ok("S3 one published, one was superseded", sorted([a["state"], b["state"]]) == ["published", "superseded"] and row["reports_match_the_pointer"], row)

    # ------------------------------------------------------------------ 4. interrupted publication
    def sec_4():
        w = World(); w.bucket.fail[("put_if", "LATEST.json")] = 99
        a = w.run("A", 100); row = record(4, "A run cut off as it publishes", w)
        ok("S4 a run that cannot write the pointer fails and says so", a["state"] == "failed" and a["why"] == "publish", a)
        ok("S4 the recovery point is the one from before", row["final_recovery_point"] == w.initial and row["prior_verified_copy_recoverable"], row)
        w.bucket.fail.clear(); nxt = w.run("N", 200)
        ok("S4 the next run publishes normally on top of the last verified backup", nxt["state"] == "published" and chain(w.bucket)[:2] == [nxt["id"], w.initial], chain(w.bucket))

    # ------------------------------------------------------------------ 5. published, answer lost
    def sec_5():
        w = World(); w.bucket.lost[("put_if", "LATEST.json")] = 1
        n0 = w.bucket.ptr_writes; a = w.run("A", 100); row = record(5, "The pointer is written and the answer is lost", w)
        ok("S5 the run finds its own pointer by reading back and reports published", a["state"] == "published" and row["final_recovery_point"] == a["id"], a)
        ok("S5 it did not write the pointer a second time", w.bucket.ptr_writes - n0 == 1, w.bucket.ptr_writes - n0)

    # ------------------------------------------------------------------ 6. the same execution, run twice
    def sec_6():
        w = World(); a = w.run("A", 100, run_id="same0006"); ptr_tag = w.bucket.tags["LATEST.json"]
        again = w.run("A-again", 100, run_id="same0006"); row = record(6, "The same execution started a second time", w)
        ok("S6 the first execution published", a["state"] == "published")
        ok("S6 the repeat does not write over the first one's objects or its pointer", again["state"] in ("failed", "published") and (again["state"] == "failed" or again["id"] == a["id"]) and w.bucket.tags["LATEST.json"] == ptr_tag and recoverable(w.bucket, a["id"]), again)
        ok("S6 the repeat does not claim a second publication", again["state"] != "published" and row["final_recovery_point"] == a["id"], again)

    # ------------------------------------------------------------------ 7. a timeout during the conditional write
    def sec_7():
        w = World(); w.bucket.fail[("put_if", "LATEST.json")] = 1
        a = w.run("A", 100); row = record(7, "No answer to the conditional write, once", w)
        ok("S7 after one timeout the run checks the pointer is unchanged, tries the same conditional write again and publishes", a["state"] == "published" and row["final_recovery_point"] == a["id"], a)
        w = World(); nb = {}; w.bucket.fail[("put_if", "LATEST.json")] = 1
        w.bucket.stop_at("get_tagged", "LATEST.json", lambda: nb.update(r=w.run("B", 200)), nth=2)   # A's read-back after its timeout: B publishes just before it
        a = w.run("A", 100); row7 = record(7.5, "No answer to the conditional write, and another run publishes before the retry", w)
        ok("S7 a retry after a timeout is still conditional: it cannot overwrite a run that published in between", a["state"] == "superseded" and row7["final_recovery_point"] == nb["r"]["id"], row7)

    # ------------------------------------------------------------------ 8. a storage conflict on an object that must not change
    def sec_8():
        w = World(); d = dest_of(w.bucket); bid = "%s-%s" % (__import__("time").strftime("%Y%m%dT%H%M%SZ", __import__("time").gmtime(NOW + 100)), "clash008")
        d.put_new(f"backups/{bid}/manifest.json", b"someone else's manifest"); before = w.bucket.d[f"backups/{bid}/manifest.json"]
        a = w.run("A", 100, run_id="clash008"); row = record(8, "An object already exists where the run would write", w)
        ok("S8 the run fails; the object that was there is untouched", a["state"] == "failed" and w.bucket.d[f"backups/{bid}/manifest.json"] == before, a)
        ok("S8 the recovery point is the one from before", row["final_recovery_point"] == w.initial and row["prior_verified_copy_recoverable"])

        w = World(); d = dest_of(w.bucket)
        w.bucket.stop_at("put_if", "manifest.json", lambda: d.put_new(f"backups/{bid.replace('clash008', 'clash08b')}/manifest.json", b"written between this run's check and its write"))
        a = w.run("A", 100, run_id="clash08b"); record(8.5, "An object appears between the run's check and its write", w)
        ok("S8 an object that appears between the check and the write is not written over either: the store refuses", a["state"] == "failed" and w.bucket.d[f"backups/{bid.replace('clash008', 'clash08b')}/manifest.json"] != b"" and d.get(f"backups/{bid.replace('clash008', 'clash08b')}/manifest.json") == b"written between this run's check and its write" and pointer(w.bucket) == w.initial, a)

    # ------------------------------------------------------------------ 9. the pointer is missing
    def sec_9():
        w = World(); del w.bucket.d["LATEST.json"]; reads = len(w.src.d); w.src.fail_get = set(w.src.d)      # any read of the accounts store would raise
        a = w.run("A", 100); row = record(9, "The recovery pointer is missing", w, note="pointer removed by the test")
        ok("S9 a run on an established destination with no pointer stops: recovery required", a["state"] == "failed" and a["why"] == "pointer_missing", a)
        ok("S9 it read nothing from the accounts store and wrote nothing", w.bucket.writes == w.writes0 and "LATEST.json" not in w.bucket.d, w.bucket.writes - w.writes0)

    # ------------------------------------------------------------------ 10. the pointer is wrong
    def sec_10():
        w = World(); d = dest_of(w.bucket)
        w.bucket.put("LATEST.json", C.seal(json.dumps({"id": w.initial, "manifest_sha256": "0" * 64, "records": 1, "finished": "x"}).encode(), PASS, "LATEST.json"))
        a = w.run("A", 100); row = record(10, "The pointer does not match the backup it names", w)
        ok("S10 a pointer that does not match its manifest: the run stops and writes no backup", a["state"] == "failed" and a["why"] == "pointer_does_not_verify" and not any(n.startswith("backups/") and "-a0000000" in n for n in w.bucket.d), a)
        w = World(); w.bucket.put("LATEST.json", C.seal(json.dumps({"id": "20200101T000000Z-nothere0", "manifest_sha256": "0" * 64, "records": 1, "finished": "x"}).encode(), PASS, "LATEST.json"))
        a = w.run("A", 100)
        ok("S10 a pointer naming a backup that is not there: the same", a["state"] == "failed" and a["why"] == "pointer_does_not_verify", a)

    # ------------------------------------------------------------------ 11. two repairs at once
    def sec_11():
        w = World(); del w.bucket.d["LATEST.json"]; nb = {}; d = dest_of(w.bucket)
        w.bucket.stop_at("put_if", "LATEST.json", lambda: nb.update(r=C.repair_pointer(env=ENV, bucket=w.bucket, baseline=baseline(), now=NOW + 300, confirm=True, out=w.said.append)))
        ra = C.repair_pointer(env=ENV, bucket=w.bucket, baseline=baseline(), now=NOW + 300, confirm=True, out=w.said.append)
        w.runs = []; row = record(11, "Two people repairing the pointer at once", w, note="by hand")
        ok("S11 one repair writes the pointer and the other finds it written", nb["r"]["state"] == "repaired" and ra["state"] == "already" and ra["id"] == nb["r"]["id"] == w.initial, (ra, nb))
        ok("S11 the pointer is back on the last verified backup", pointer(w.bucket) == w.initial and recoverable(w.bucket, w.initial))
        nxt = w.run("N", 400); ok("S11 the next run publishes on top of it", nxt["state"] == "published" and chain(w.bucket)[:2] == [nxt["id"], w.initial])

    # ------------------------------------------------------------------ 12. an older baseline finishing after a newer one
    def sec_12():
        w = World(); nb = {}; v2 = baseline(2, 14)
        w.bucket.stop_at("put_if", "LATEST.json", lambda: nb.update(r=w.run("B(v2)", 200, base=v2)))
        a = w.run("A(v1)", 100); b = nb["r"]; row = record(12, "A run under baseline 1 finishing after a run under baseline 2", w)
        ok("S12 the run under the newer baseline published", b["state"] == "published" and row["final_recovery_point"] == b["id"], row)
        ok("S12 the run under the older baseline did not replace it", a["state"] == "superseded", a)
        late = w.run("C(v1)", 300); ok("S12 a later run still using baseline 1 is held, not published", late["state"] == "held" and "older than version 2" in str(late["suspicious"]) and pointer(w.bucket) == b["id"], late)

    # ------------------------------------------------------------------ 13. key rotation overlapping a backup
    def sec_13():
        # Rotation is a NEW destination with a new passphrase; the old one is left alone. A backup to the old destination is in
        # flight while the new one is provisioned and takes its first export.
        w = World(); new_bucket, PASS2 = Bucket(), "an entirely different passphrase two"; env2 = dict(ENV, ACCOUNTS_BACKUP_PASSPHRASE=PASS2); nb = {}
        def rotate():
            nb["p"] = C.provision(env=env2, bucket=new_bucket, now=NOW + 150, confirm_new=True, out=w.said.append)
            nb["r"] = C.run(env=env2, allow=True, store=w.src, bucket=new_bucket, now=NOW + 160, out=w.said.append, sleep=T.nosleep, baseline=None, run_id="rot00013")
        w.bucket.stop_at("put_if", "LATEST.json", rotate)
        a = w.run("A", 100); row = record(13, "A key rotation overlapping a backup", w)
        ok("S13 the backup to the old destination publishes there, readable with the old passphrase", a["state"] == "published" and pointer(w.bucket) == a["id"] and recoverable(w.bucket, a["id"]), a)
        ok("S13 the new destination has its own identity and holds only a discovery export, not a recovery point", nb["p"]["state"] == "provisioned" and nb["r"]["state"] == "discovery" and pointer(new_bucket, PASS2) is None, nb)
        ok("S13 neither passphrase opens the other destination", C.destination(w.bucket, dest_of(w.bucket, PASS2), C.source_of(ENV))["why"] == "marker_does_not_open" and C.destination(new_bucket, dest_of(new_bucket, PASS), C.source_of(ENV))["why"] == "marker_does_not_open")

    # ------------------------------------------------------------------ 14. a wrong passphrase during a concurrent run
    def sec_14():
        w = World(); nb = {}; wrong = dict(ENV, ACCOUNTS_BACKUP_PASSPHRASE="not the passphrase at all, sorry")
        def bad(): n0 = w.bucket.writes; nb["r"] = w.run("B(wrong passphrase)", 150, env=wrong); nb["wrote"] = w.bucket.writes - n0
        w.bucket.stop_at("put_if", "LATEST.json", bad)
        a = w.run("A", 100); row = record(14, "A run with the wrong passphrase during a good run", w)
        ok("S14 the run with the wrong passphrase stops and writes nothing at all", nb["r"]["state"] == "failed" and nb["r"]["why"] == "marker_does_not_open" and nb["wrote"] == 0, nb)
        ok("S14 the good run is not disturbed", a["state"] == "published" and row["final_recovery_point"] == a["id"], a)

    # ------------------------------------------------------------------ 15. two provisioning requests
    def sec_15():
        bucket = Bucket(); nb = {}; said = []
        bucket.stop_at("put_if", C.MARKER, lambda: nb.update(r=C.provision(env=ENV, bucket=bucket, now=NOW, confirm_new=True, out=said.append)))
        pa = C.provision(env=ENV, bucket=bucket, now=NOW, confirm_new=True, out=said.append)
        mk = json.loads(dest_of(bucket).get(C.MARKER).decode())
        TABLE.append({"n": 15, "scenario": "Two provisioning requests at once", "initial_recovery_point": None, "executions": ["P1", "P2"], "candidates": {"P1": pa.get("id"), "P2": nb["r"].get("id")}, "reported": {"P1": pa["state"], "P2": nb["r"]["state"]},
                      "final_recovery_point": None, "storage_writes": bucket.writes, "prior_verified_copy_recoverable": None, "reports_match_the_pointer": pa.get("id") == nb["r"].get("id") == mk["id"]})
        ok("S15 one of two provisioning requests makes the destination; the other is told it already exists", nb["r"]["state"] == "provisioned" and pa["state"] == "already", (pa, nb))
        ok("S15 there is one identity, and both requests name it", pa["id"] == nb["r"]["id"] == mk["id"] and sum(1 for n in bucket.d if n == C.MARKER) == 1, (pa, nb, mk["id"]))

    # ------------------------------------------------------------------ 16. clocks that disagree
    def sec_16():
        w = World(); a = w.run("A", 7200); b = w.run("B(clock 1 hour behind)", 3600); row = record(16, "A later run whose clock is an hour behind", w)
        ok("S16 a run that started after the last one published is the newer backup, whatever its clock says", b["state"] == "published" and row["final_recovery_point"] == b["id"] and b["id"] < a["id"], row)
        ok("S16 'newest' is by the store's own upload order, not by the name a runner's clock gave", C.attempts(dest_of(w.bucket))[0] == b["id"] and sorted([a["id"], b["id"]], reverse=True)[0] == a["id"], C.attempts(dest_of(w.bucket))[:3])
        del w.bucket.d["LATEST.json"]; rp = C.repair_pointer(env=ENV, bucket=w.bucket, baseline=baseline(), now=NOW + 9000, confirm=True, out=w.said.append)
        ok("S16 a repair after that puts the pointer on the run that really was last", rp["state"] == "repaired" and rp["id"] == b["id"], rp)
        w = World(); nb = {}
        w.bucket.stop_at("put_if", "LATEST.json", lambda: nb.update(r=w.run("B(clock behind)", -3000)))
        a = w.run("A", 100); record(16.5, "Overlapping runs whose clocks disagree", w)
        ok("S16 with clocks that disagree and runs that overlap, the one the store let through is the pointer and the other is superseded", nb["r"]["state"] == "published" and a["state"] == "superseded" and pointer(w.bucket) == nb["r"]["id"], (a, nb))

    # ------------------------------------------------------------------ 17. the source changes during the export
    def sec_17():
        w = World(40); changed = {"n": 0}; real_get = w.src.get
        def get(k):
            changed["n"] += 1
            if changed["n"] == 3:
                w.src.seed("acct:newcomer", json.dumps({"id": "newcomer", "name": "Arrived mid-export", "watchers": []})); w.src.d.pop(sorted(x for x in w.src.d if x.startswith("alerts:"))[0], None)
            return real_get(k)
        w.src.get = get; a = w.run("A", 100); row = record(17, "The accounts store changes while it is being read", w)
        man = json.loads(dest_of(w.bucket).get(f"backups/{a['id']}/manifest.json").decode()); _, recs = B.load_verified(dest_of(w.bucket), a["id"], NOW + 200)
        ok("S17 the export notices what came and went, says so, and still verifies", a["state"] == "published" and man["window"]["added"] == 1 and man["window"]["removed"] + man["window"]["vanished"] == 1 and recoverable(w.bucket, a["id"]), man["window"])
        ok("S17 the backup holds the store as it was at the end of the window", any(r["k"] == "acct:newcomer" for r in recs), len(recs))

    # ------------------------------------------------------------------ 18. incomplete object publication
    def sec_18():
        w = World(); w.bucket.fail[("put_if", "manifest.json")] = 99
        a = w.run("A", 100); row = record(18, "A run cut off after its parts, before its manifest", w)
        ok("S18 parts with no manifest are not a backup: failed, and not listed as an attempt", a["state"] == "failed" and any("-a0000000/part-" in n for n in w.bucket.d) and a["id"] not in C.attempts(dest_of(w.bucket)), a)
        ok("S18 the recovery point is the one from before, and still reads back", row["final_recovery_point"] == w.initial and row["prior_verified_copy_recoverable"])

    # ------------------------------------------------------------------ 19. the listing is unavailable, or behind
    def sec_19():
        w = World(); w.bucket.list_fail = 1; w.src.fail_get = set(w.src.d)
        a = w.run("A", 100); row = record(19, "The storage listing is unavailable", w)
        ok("S19 no listing: the run stops, reads nothing from the accounts store and writes nothing", a["state"] == "failed" and a["why"] == "listing_unavailable" and w.bucket.writes == w.writes0, a)
        w = World(); w.bucket.hide = "baselines/"; w.src.fail_get = set(w.src.d)
        a = w.run("A", 100); record(19.5, "The listing is behind and does not show the accepted baseline yet", w)
        ok("S19 a listing that is behind is never read as 'this destination is new': recovery required, nothing written", a["state"] == "failed" and a["why"] == "pointer_without_accepted_baseline" and w.bucket.writes == w.writes0, a)

    # ------------------------------------------------------------------ 20. a job that slept
    def sec_20():
        w = World(); clock = {"t": 1000.0}
        w.bucket.stop_at("put_if", "manifest.json", lambda: clock.update(t=clock["t"] + 8 * 3600))   # the runner is frozen for 8 hours before it gets to publishing
        a = w.run("A", 100, mono=lambda: clock["t"]); row = record(20, "A run resuming after 8 hours asleep", w)
        ok("S20 a run that woke up hours later does not publish what it read before it slept", a["state"] == "failed" and a["why"] == "too_slow" and row["final_recovery_point"] == w.initial, a)
        w = World(); clock = {"t": 1000.0}; nb = {}
        def sleep_and_overtaken(): nb.update(r=w.run("B", 5000)); clock.update(t=clock["t"] + 8 * 3600)
        w.bucket.stop_at("put_if", "manifest.json", sleep_and_overtaken)
        a = w.run("A", 100, mono=lambda: clock["t"]); record(20.5, "A run resuming after 8 hours, another having published meanwhile", w)
        ok("S20 and if another run published while it slept, the recovery point is that run's", a["state"] == "failed" and pointer(w.bucket) == nb["r"]["id"], a)

    # ------------------------------------------------------------------ L. today's deployed route cannot refuse a write
    def sec_L():
        class Plain:                                       # what /store does today: put, get, list. No tags, no conditions.
            def __init__(self): self.d, self.writes = {}, 0
            def put(self, n, b): self.writes += 1; self.d[n] = bytes(b)
            def get(self, n): return self.d.get(n)
            def list(self, prefix=""): return sorted(n for n in self.d if n.startswith(prefix))
        plain = Plain(); said = []
        try: pv = C.provision(env=ENV, bucket=plain, now=NOW, confirm_new=True, out=said.append)
        except Exception as e: pv = {"state": "raised", "why": repr(e)[:120]}
        ok("L1 against a store with no conditional write, provisioning refuses and writes nothing", pv["state"] == "refused" and pv["why"] == "store_not_conditional" and plain.writes == 0, pv)
        class Ignores(C.MemoryBucket):                      # a store that takes the condition and ignores it: the dangerous kind
            def put_if(self, name, body, etag=None, absent=False): self._store(name, body); return True
        ig = Ignores()
        try: pv = C.provision(env=ENV, bucket=ig, now=NOW, confirm_new=True, out=said.append)
        except Exception as e: pv = {"state": "raised", "why": repr(e)[:120]}
        ok("L2 against a store that accepts a condition and ignores it, the self-test catches it before the marker is written", pv["state"] == "refused" and pv["why"] == "store_not_conditional" and C.MARKER not in ig.d, pv)
        class IgnoresCreateOnly(C.MemoryBucket):            # honours a tag, but lets a create-only write replace an object
            def put_if(self, name, body, etag=None, absent=False):
                if absent: self._store(name, body); return True
                return super().put_if(name, body, etag=etag, absent=absent)
        class IgnoresTag(C.MemoryBucket):                   # honours create-only, but accepts a write naming a stale tag
            def put_if(self, name, body, etag=None, absent=False):
                if not absent: self._store(name, body); return True
                return super().put_if(name, body, etag=etag, absent=absent)
        for label, cls, want in (("lets a create-only write replace an object", IgnoresCreateOnly, "create-only"), ("accepts a write naming a stale tag", IgnoresTag, "wrong tag")):
            st = cls(); why = C.conditional_selftest(st); pv = C.provision(env=ENV, bucket=cls(), now=NOW, confirm_new=True, out=said.append)
            st2 = cls(); pv2 = C.provision(env=ENV, bucket=st2, now=NOW, confirm_new=True, out=said.append)
            ok(f"L2 the self-test names a store that {label}", bool(why) and want in why, why)
            ok(f"L2 and provisioning on such a store is refused before the marker is written", pv2["state"] == "refused" and pv2["why"] == "store_not_conditional" and C.MARKER not in st2.d, pv2)
            w2 = World(); w2.bucket.__class__ = type("Half", (Bucket,), {"put_if": lambda self, name, body, etag=None, absent=False, _c=cls: _c.put_if(self, name, body, etag=etag, absent=absent)})
            w2.src.fail_get = set(w2.src.d); r2 = w2.run("A", 100)
            ok(f"L3 an established destination whose store starts to {label[0:40]}: the run fails before reading the accounts store, pointer untouched", r2["state"] == "failed" and r2["why"] == "store_not_conditional" and pointer(w2.bucket) == w2.initial, r2)
        ok("L2 the self-test passes on a store that honours both conditions, and leaves only its scratch object", C.conditional_selftest(C.MemoryBucket()) is None and (lambda m: (C.conditional_selftest(m), sorted(m.d))[1] == [C.PROBE])(C.MemoryBucket()))
        w = World(); w.bucket.__class__ = type("Downgraded", (Bucket,), {"put_if": lambda self, name, body, etag=None, absent=False: (self._store(name, body), True)[1]})
        w.src.fail_get = set(w.src.d); a = w.run("A", 100)
        ok("L3 an established destination whose store stops refusing stale writes: the run fails before it reads the accounts store, and the pointer is untouched", a["state"] == "failed" and a["why"] == "store_not_conditional" and pointer(w.bucket) == w.initial, a)

    # ------------------------------------------------------------------ I. the invariants, stated once more over every scenario
    def sec_I():
        rows = [r for r in TABLE if r["initial_recovery_point"]]
        ok("I1 in no scenario did the copy verified at the start stop being readable", all(r["prior_verified_copy_recoverable"] for r in rows), [r["n"] for r in rows if not r["prior_verified_copy_recoverable"]])
        ok("I2 in no scenario did a run report 'published' for a backup the pointer is not built on", all(r["reports_match_the_pointer"] for r in TABLE), [r["n"] for r in TABLE if not r["reports_match_the_pointer"]])
        ok("I3 in every scenario the final recovery point is the initial one or a backup some run reported publishing", all(r["final_recovery_point"] == r["initial_recovery_point"] or r["final_recovery_point"] in r["candidates"].values() for r in rows), "")
        ok("I4 twenty scenarios were exercised", len({int(r["n"]) for r in TABLE}) == 20, sorted({int(r["n"]) for r in TABLE}))

    for name, fn in (("1", sec_1), ("2", sec_2), ("3", sec_3), ("4", sec_4), ("5", sec_5), ("6", sec_6), ("7", sec_7), ("8", sec_8), ("9", sec_9), ("10", sec_10), ("11", sec_11), ("12", sec_12), ("13", sec_13), ("14", sec_14), ("15", sec_15), ("16", sec_16), ("17", sec_17), ("18", sec_18), ("19", sec_19), ("20", sec_20), ("L", sec_L), ("I", sec_I)):
        try: fn()
        except Exception as e:
            import traceback
            LOG.append("FAIL " + ("S" + name if name.isdigit() else name) + " DID NOT COMPLETE (this line is not counted as detecting a fault) | " + type(e).__name__ + ": " + str(e)[:160] + " | at " + traceback.format_exc().strip().splitlines()[-3].strip()[:140])

if __name__ == "__main__":
    try: main()
    except SystemExit: raise
    except BaseException as e:
        import traceback
        LOG.append("FAIL the harness stopped before finishing | " + type(e).__name__ + ": " + str(e)[:200] + " | at " + traceback.format_exc().strip().splitlines()[-3].strip()[:160])
    if len(sys.argv) > 1 and sys.argv[1] == "print":
        for r in TABLE: print(json.dumps(r))
    print("\n".join(LOG)); fails = [l for l in LOG if l.startswith("FAIL")]
    print(f"\n{len(LOG) - len(fails)} passed, {len(fails)} failed"); sys.exit(1 if fails else 0)
