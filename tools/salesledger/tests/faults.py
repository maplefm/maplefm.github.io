"""Planted faults for the sales ledger: each copies the code, breaks one rule, runs the tests and expects the named
test to FAIL (an assertion) for that reason. A crash, an import error or an error in the named test counts as NOT
caught. Synthetic data only. L1-L12 are the Cycle 6 faults (anchors moved to the evidence-based ledger of finding H);
H1-H8 put back the ways finding H can return: order dependence, dropped late sightings, arrival-dependent ids."""
import concurrent.futures, os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.dirname(HERE)
FAULTS = [
    ("L1 relisted copy merged into the earlier sale",
     [("            if j < len(opens) and opens[j] < t: basis = \"relist\"", "            if False: basis = \"relist\"")],
     "test_same_seller_price_stats_relisted_is_two_sales"),
    ("L2 written sightings not checked (re-reads written again)",
     [("(_ki(k), t, _ki(src))).rowcount:", "(_ki(k), t, _ki(src))).rowcount and False:")],
     "test_each_pass_writes_its_own_segment_and_never_edits_an_earlier_one"),
    ("L3 24 h gap ignored", [("            elif t - prev > CHAIN_GAP: basis = \"gap>24h\"", "            elif False: basis = \"gap>24h\"")],
     "test_same_key_after_24h_quiet_is_a_new_sale"),
    ("L4 slot order dropped from the key", [("r.get(\"k\", \"\"), r.get(\"_o\", 0),", "r.get(\"k\", \"\"), 0,")],
     "test_two_identical_items_side_by_side_are_two_sales"),
    ("L5 seller stored as written", [("\"sk\": _h(self.salt, \"s\", sk) if sk else None}", "\"sk\": r.get(\"s\")}")],
     "test_no_names_shops_or_rooms_stored"),
    ("L6 retractions ignored on read", [("            if e in gone or count", "            if False or count")],
     "test_retraction_hides_an_event"),
    ("L7 every pass writes the same file", [("self.pass_id + \".jsonl\")", "\"pass.jsonl\")")],
     "test_each_pass_writes_its_own_segment_and_never_edits_an_earlier_one"),
    ("L8 open sightings kept forever in the cache",
     [("        self.db.execute(\"DELETE FROM opens WHERE t < ?\", (now - min(OPEN_KEEP, self.keep),))", "        pass")],
     "test_open_sightings_are_forgotten_after_three_days"),
    ("L9 rebuild forgets the sold sightings", [("for t, s in rec.get(\"s\", ()) if t >= lo_s))", "for t, s in rec.get(\"s\", ()) if False))")],
     "test_lost_state_is_rebuilt_from_the_day_files"),
    ("L10 seller spelling splits one seller", [("    return _NORM[0](s)", "    return s")], "test_seller_spelling_is_one_seller"),
    ("L11 open rows counted as sales", [("        if r.get(\"so\"):\n            self.stats[\"sightings\"]", "        if True:\n            self.stats[\"sightings\"]")],
     "test_open_listings_are_not_sales"),
    ("L12 future rows accepted", [(" or t > now + 300 or ", " or ")], "test_future_and_bad_rows_skipped"),
    # ---- finding H
    ("H1 an open sighting dropped while no sale of its listing is known (the Cycle 6 rule)",
     [("            self.stats[\"opens\"] += 1\n",
       "            self.stats[\"opens\"] += 1\n            if not self.db.execute(\"SELECT 1 FROM sold WHERE k = ?\", (_ki(k),)).fetchone(): return k\n")],
     "test_all_six_orders_in_one_pass"),
    ("H2 a late sighting for a closed day counted but not written",
     [("                    day, late = self._target(it[0] if kind == \"s\" else it, now)\n",
       "                    day, late = self._target(it[0] if kind == \"s\" else it, now)\n                    if late: self.stats[\"late\"] += 1; continue\n")],
     "test_late_sighting_for_a_closed_day_is_written_to_the_open_day_and_applied"),
    ("H3 event id from the first sighting written (arrival order), not the earliest observed",
     [("                    if k not in fields: fields[k] = {f: rec.get(f) for f in (\"i\", \"p\", \"q\", \"x\", \"sk\")}",
       "                    if k not in fields: fields[k] = {f: rec.get(f) for f in (\"i\", \"p\", \"q\", \"x\", \"sk\")}; fields[k][\"fw\"] = rec[\"s\"][0][0]"),
      ("            e = event_id(k, ev[\"first\"])", "            e = event_id(k, f[\"fw\"] if ev[\"basis\"] == \"first\" else ev[\"first\"])")],
     "test_all_six_orders_one_pass_each_with_cache_lost_between"),
    ("H4 sightings taken in the order they were read, not in observation-time order",
     [("    for t in sorted(at):", "    for t in at:")], "test_random_orders_passes_and_cache_loss_give_the_time_order_answer"),
    ("H5 a closing day drops all its open sightings",
     [("    kept = set(_run_ends(o, sorted(sold.get(k, ()))))", "    kept = set()")],
     "test_closing_a_day_thins_open_runs_but_one_late_sale_still_sees_the_relist"),
    ("H6 the 24 h gap measured from the sale's first sighting (a long resend becomes several sales)",
     [("            elif t - prev > CHAIN_GAP: basis", "            elif t - cur[\"first\"] > CHAIN_GAP: basis")],
     "test_resent_sale_is_one_event"),
    ("H7 a gap over 24 h counted as a sure sale (the ambiguity mark lost)",
     [("            elif t - prev > CHAIN_GAP: basis = \"gap>24h\"", "            elif t - prev > CHAIN_GAP: basis = \"relist\"")],
     "test_gap_over_24h_stays_marked_and_min_leaves_it_out"),
    ("H8 a late sighting written into its closed day's folder",
     [("        if not self._closed(day): return day, None", "        if True: return day, None")],
     "test_late_sighting_for_a_closed_day_is_written_to_the_open_day_and_applied"),
]


def run(fault):
    name, edits, want = fault
    tmp = tempfile.mkdtemp(); dst = os.path.join(tmp, "tools", "salesledger")
    try:
        shutil.copytree(SRC, dst, ignore=shutil.ignore_patterns("__pycache__"))
        shutil.copytree(os.path.join(SRC, "..", "equipprice"), os.path.join(tmp, "tools", "equipprice"), ignore=shutil.ignore_patterns("__pycache__"))
        p = os.path.join(dst, "ledger.py"); s = open(p).read()
        for a, b in edits:
            if s.count(a) != 1: return False, f"SETUP  {name}: anchor found {s.count(a)} times"
            s = s.replace(a, b)
        open(p, "w").write(s)
        r = subprocess.run([sys.executable, "-W", "ignore", "-m", "unittest", "discover", "-s", os.path.join(dst, "tests")], capture_output=True, text=True, cwd=tmp)
        out = r.stdout + r.stderr
        failed = set(re.findall(r"^FAIL: (\w+)", out, re.M)); errored = set(re.findall(r"^ERROR: (\w+)", out, re.M))
        ok = want in failed and want not in errored
        return ok, (("CAUGHT " if ok else "MISSED ") + name + f"  (failed: {', '.join(sorted(failed)) or '-'}" +
                    (f"; errors: {', '.join(sorted(errored))}" if errored else "") + ")")
    finally:
        shutil.rmtree(tmp)


if __name__ == "__main__":
    with concurrent.futures.ThreadPoolExecutor(max_workers=os.cpu_count() or 2) as ex:
        res = list(ex.map(run, FAULTS))
    for ok, line in res: print(line)
    caught = sum(ok for ok, _ in res)
    print(f"{caught} of {len(FAULTS)} planted faults caught by the intended test failing (errors and crashes do not count)")
