"""Planted faults for the pump hook and its safety wrapper (finding G, M3): each copies tools/inbox.py, statefile.py, scanstages.py,
salesledger/ and equipprice/ to a temporary folder, breaks one rule in hook.py or inbox.py, runs the ledger tests and
expects the named test to FAIL (an assertion) for that reason. A crash or an import error (ERROR) counts as NOT caught.
Synthetic data only.   python3 tools/salesledger/tests/hook_faults.py"""
import os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.dirname(HERE); TOOLS = os.path.dirname(SRC)
H, I = "salesledger/hook.py", "inbox.py"
FAULTS = [
    ("H1 back to the per-scanner arrival mark (arr <= mark)", H,
     "        if up is not None and up in self.done.get(h, ()):", "        if arr and arr <= self.hi.get(h, 0):",
     "test_findingG_four_passes"),
    ("H2 uploads told apart by arrival second only", H,
     "        if up is not None and up in self.done.get(h, ()):", "        up = arr\n        if up is not None and up in self.done.get(h, ()):",
     "test_same_second_distinct_uploads_are_both_fed"),
    ("H3 checkpoint moved before the segments are closed and fsynced", H,
     "        self._close_ledgers(now)\n        self._sync()\n        self._commit(now)", "        self._commit(now)\n        self._close_ledgers(now)\n        self._sync()",
     "test_segments_are_fsynced_before_the_checkpoint_moves"),
    ("H4 upload checkpointed when read, before its records are written", H,
     "        L.see(observed(row, h, arr), now)\n", "        if up is not None: _append_durable(self._p(UPLOADS, _day(arr or now) + '.tsv'), '%d\\t%s\\t%d\\t%d\\n' % (self.cp['n'], h, up, arr or now))\n        L.see(observed(row, h, arr), now)\n",
     "test_crash_before_segment_write"),
    ("H5 ledger errors swallowed per row (upload checkpointed without its records)", H,
     "        L.see(observed(row, h, arr), now)\n", "        try: L.see(observed(row, h, arr), now)\n        except Exception: pass\n",
     "test_disk_full_inside_the_ledger_loses_nothing"),
    ("H6 wrapper swallows the error without a diagnostic", H,
     "        try: n = _note_error(self.root, stage, type(e).__name__, int(now or time.time()))\n        except Exception: n = None",
     "        n = None", "test_a_persistent_failure_stays_visible"),
    ("H7 wrapper lets the exception escape to inbox.py", H,
     "        except Exception as e: self._fail(\"see\", e, now)", "        except Exception as e: self._fail(\"see\", e, now); raise",
     "test_failure_in_see"),
    ("H8 an unfinished pass is not undone on the next start", H,
     "            moved = self._set_aside(x)", "            pass", "test_crash_mid_segment_write"),
    ("H9 cache believed without its stamp (lost push)", H,
     "            if want and _stamp(c) == want:", "            if os.path.exists(c):",
     "test_cache_ahead_of_a_store_whose_push_was_lost_is_not_believed"),
    ("H10 store state believed without its stamp (reset store)", H,
     "        elif not (want and _stamp(p) == want):", "        elif not os.path.exists(p):",
     "test_store_state_ahead_of_a_reset_store_is_not_believed"),
    ("H11 uncommitted upload-id lines believed", H,
     " and int(v[0]) <= self.cp[\"n\"]:", ":", "test_crash_during_checkpoint_write"),
    ("H12 processed ids never pruned", H,
     "HOLD = 17 * 86400", "HOLD = 10 ** 9", "test_processed_ids_are_pruned_after_the_hold"),
    ("H13 failing-passes counter never grows", H,
     "    e[\"ledger_failing_passes\"] = int(e.get(\"ledger_failing_passes\") or 0) + 1", "    e[\"ledger_failing_passes\"] = 1",
     "test_a_persistent_failure_stays_visible"),
    ("H14 failing-passes counter not reset after a good pass", H,
     "        e[\"ledger_failing_passes\"] = 0; e[\"recovered\"] = int(now)", "        e[\"recovered\"] = int(now)",
     "test_memory_error_in_see_is_contained_and_the_pass_is_fed_again"),
    ("H15 a failed pass's segments left where readers see them", H,
     "        if self.opened and self.cp.get(\"pass\") != self.pass_id: self._set_aside(self.pass_id)", "        pass",
     "test_failed_pass_leaves_nothing_readers_see"),
    ("H16 upload id is the seq alone (a changed upload under an old seq is skipped)", I,
     "seq << 32 | zlib.crc32(blob)", "seq << 32", "test_same_seq_new_content_is_another_upload"),
]
caught = 0
for name, rel, a, b, want in FAULTS:
    tmp = tempfile.mkdtemp(); dst = os.path.join(tmp, "tools")
    shutil.copytree(SRC, os.path.join(dst, "salesledger"), ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copytree(os.path.join(TOOLS, "equipprice"), os.path.join(dst, "equipprice"), ignore=shutil.ignore_patterns("__pycache__"))
    for f in ("inbox.py", "statefile.py", "scanstages.py"): shutil.copy(os.path.join(TOOLS, f), dst)
    p = os.path.join(dst, rel); s = open(p).read()
    if s.count(a) != 1: print(f"SETUP  {name}: anchor found {s.count(a)} times"); shutil.rmtree(tmp); continue
    open(p, "w").write(s.replace(a, b))
    r = subprocess.run([sys.executable, "-W", "ignore", "-m", "unittest", "discover", "-s", os.path.join(dst, "salesledger", "tests")],
                       capture_output=True, text=True, cwd=tmp, env={k: v for k, v in os.environ.items() if not k.startswith("SALES_LEDGER")})
    out = r.stdout + r.stderr
    failed = set(re.findall(r"^FAIL: (\w+)", out, re.M)); errored = set(re.findall(r"^ERROR: (\w+)", out, re.M))
    ok = want in failed
    caught += ok
    print(("CAUGHT " if ok else "MISSED ") + name + f"  (wanted {want}; failed: {', '.join(sorted(failed)) or '-'}" + (f"; errors: {', '.join(sorted(errored))}" if errored else "") + ")")
    shutil.rmtree(tmp)
print(f"{caught} of {len(FAULTS)} planted faults caught by the intended test failing (errors and crashes do not count)")
sys.exit(0 if caught == len(FAULTS) else 1)
