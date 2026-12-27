"""Planted faults for the ledger-vs-backup comparison (Finding L, Development Cycle 8): each copies tools/ (without
fonts), breaks one rule of salesledger/compare.py, runs test_compare and expects the named test to FAIL (an assertion)
for that reason. A crash, an import error or an error in the named test counts as NOT caught. Synthetic data only.
F1 and F2 are the reviewer's two cases put back; the rest put back each way a comparison could pass without being done."""
import concurrent.futures, os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); TOOLS = os.path.dirname(os.path.dirname(HERE))
FAULTS = [
    ("F1 a sighting in the ledger only does not fail (the reviewer's first case)",
     [("    if vo or lo:\n        why = []", "    if vo:\n        why = []")], "test_2_ledger_only_fails"),
    ("F2 a missing backup index counts as success (the reviewer's second case)",
     [("    if raw is None: return \"not_compared\", rows, [\"the backup index is missing\"], days, before",
       "    if raw is None: return \"reconciled\", rows, [], days, before")], "test_3_missing_index_not_compared"),
    ("F3 a day missing from both systems passes",
     [("return \"discrepancy\", \"the day is missing from both the backup and the ledger\"", "return \"reconciled\", \"\"")],
     "test_12_day_missing_from_both"),
    ("F4 a missing backup day passes", [("return \"discrepancy\", \"the backup has no copy of this day\"", "return \"reconciled\", \"\"")],
     "test_5_missing_backup_day"),
    ("F5 a missing ledger day passes", [("return \"discrepancy\", \"the ledger has no file for this day\"", "return \"reconciled\", \"\"")],
     "test_4_missing_ledger_day"),
    ("F6 a world-day empty on both sides passes",
     [("        return \"discrepancy\", \"no sold sighting on either side (unexpectedly empty)\"", "        return \"reconciled\", \"\"")],
     "test_8_world_day_empty_on_both_sides"),
    ("F7 an unreadable backup copy is skipped without a word",
     [("            problems.append(\"the backup copy of %s is unreadable (%s)\" % (d, type(e).__name__))", "            pass")],
     "test_7_unreadable_backup_copy_not_compared"),
    ("F8 only the day's and the next day's copies are read (a late upload is lost)",
     [("                if d >= _prev_day(day):", "                if d in (_prev_day(day), day, L._next_day(day)):")],
     "test_9_late_upload_found_in_a_later_backup_copy"),
    ("F9 a stopped ledger counts as still catching up",
     [("    fresh = _ok_t(checkpoint_t) and now - checkpoint_t <= LEDGER_STALE_HOURS * 3600", "    fresh = _ok_t(checkpoint_t)")],
     "test_9_backup_ahead_of_a_running_ledger_is_pending"),
    ("F10 in-flight allowed on the oldest day (a gap can leave the window unreported)",
     [("if day != days[0] and late_from and g[k] >= late_from", "if late_from and g[k] >= late_from")],
     "test_9_ledger_ahead_of_the_backup_is_pending_except_on_the_oldest_day"),
    ("F11 an exception explains its day whatever the counts",
     [("        if (r[\"vault_only\"], r[\"ledger_only\"]) == (ex.get(\"vault_only\", 0), ex.get(\"ledger_only\", 0)) \\\n",
       "        if True or (r[\"vault_only\"], r[\"ledger_only\"]) == (ex.get(\"vault_only\", 0), ex.get(\"ledger_only\", 0)) \\\n")],
     "test_10_explained_exception_exact_counts_only"),
    ("F12 one world's agreement hides the other's gap",
     [("    return \"reconciled\" if all(r[\"state\"] in OK_STATES for r in rows) else \"discrepancy\"",
       "    return \"reconciled\" if any(r[\"state\"] in OK_STATES for r in rows) else \"discrepancy\"")],
     "test_11_one_world_fails_alone"),
    ("F13 a comparison not done exits 0", [("EXIT = {\"reconciled\": 0, \"discrepancy\": 1, \"not_compared\": 2}",
                                            "EXIT = {\"reconciled\": 0, \"discrepancy\": 1, \"not_compared\": 0}")],
     "test_main_exit_codes_annotation_and_status"),
    ("F14 an unreadable ledger file is read as empty",
     [("            raise NotCompared(\"ledger %s %s unreadable (%s)\" % (world, day, type(e).__name__))", "            continue")],
     "test_7_unreadable_ledger_file_not_compared"),
    ("F15 the window is cut to the days that exist (a missing day is skipped, not reported)",
     [("        for day in days:\n            v = {}", "        for day in [x for x in days if x in vs or x in ldays]:\n            v = {}")],
     "test_6_incomplete_window_reports_each_missing_day"),
    ("F16 the copy of the day before is not read (a scanner behind UTC shows as ledger only)",
     [("                if d >= _prev_day(day):", "                if d >= day:")], "test_13_pacific_scanner_near_midnight_utc_agrees"),
    ("F17 the window's first day misses the copy from before the window",
     [("_prev_day(days[0]) <= x < today", "days[0] <= x < today")],
     "test_13_first_day_of_the_window_reads_the_copy_before_the_window"),
    ("F18 no allowance for a scanner ahead of UTC (its copy is saved a day later)",
     [("    late_from = covered_to - AHEAD_HOURS * 3600 if covered_to else 0", "    late_from = covered_to")],
     "test_14_ahead_scanner_is_pending_until_its_copy_is_saved_then_agrees"),
    ("F19 the allowance swallows a sighting whose copy is already saved (a real gap waits instead of failing)",
     [("    late_from = covered_to - AHEAD_HOURS * 3600 if covered_to else 0", "    late_from = 1 if covered_to else 0")],
     "test_14_early_sighting_missing_on_the_newest_day_fails_at_once"),
    ("F20 the day before is read for its own day too (a sighting counted twice, or on the wrong day)",
     [("for k, a in vs[d].get((w, day), {}).items(): _keep_min(v, k, a)",
       "for k, a in list(vs[d].get((w, day), {}).items()) + list(vs[d].get((w, _prev_day(day)), {}).items()): _keep_min(v, k, a)")],
     "test_13_pacific_scanner_near_midnight_utc_agrees"),
    ("F21 the allowance is too short for the farthest clock (UTC+11 instead of UTC+14)",
     [("AHEAD_HOURS = 14 ", "AHEAD_HOURS = 11 ")], "test_14_the_farthest_clock_ahead_has_exactly_fourteen_hours"),
    ("F22 the allowance is longer than any clock needs (a real gap waits a day)",
     [("AHEAD_HOURS = 14 ", "AHEAD_HOURS = 15 ")], "test_14_the_farthest_clock_ahead_has_exactly_fourteen_hours"),
]


def run(fault):
    name, edits, want = fault
    tmp = tempfile.mkdtemp(prefix="cmpfault-"); dst = os.path.join(tmp, "tools")
    try:
        shutil.copytree(TOOLS, dst, ignore=shutil.ignore_patterns("__pycache__", "fonts"))
        p = os.path.join(dst, "salesledger", "compare.py"); s = open(p).read()
        for a, b in edits:
            if s.count(a) != 1: return False, f"SETUP  {name}: anchor found {s.count(a)} times"
            s = s.replace(a, b)
        with open(p, "w") as f: f.write(s)
        env = {k: v for k, v in os.environ.items() if not k.startswith("SALES_LEDGER")}
        r = subprocess.run([sys.executable, "-W", "ignore", "-m", "unittest", "-v", "test_compare"], capture_output=True,
                           text=True, cwd=os.path.join(dst, "salesledger", "tests"), env=env, timeout=600)
        out = r.stdout + r.stderr
        failed = set(re.findall(r"^FAIL: (\w+)", out, re.M)); errored = set(re.findall(r"^ERROR: (\w+)", out, re.M))
        if re.search(r"skipped '", out): return False, f"MISSED {name}  (tests skipped: inbox.py or scanvault.py not found)"
        ok = want in failed and want not in errored
        return ok, (("CAUGHT " if ok else "MISSED ") + name + f"  (failed: {', '.join(sorted(failed)) or '-'}" +
                    (f"; errors: {', '.join(sorted(errored))}" if errored else "") + ")")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    with concurrent.futures.ThreadPoolExecutor(max_workers=os.cpu_count() or 2) as ex:
        res = list(ex.map(run, FAULTS))
    for ok, line in res: print(line)
    caught = sum(ok for ok, _ in res)
    print(f"{caught} of {len(FAULTS)} planted faults caught by the intended test failing (errors and crashes do not count)")
    sys.exit(0 if caught == len(FAULTS) else 1)
