"""Planted faults for the sales ledger: each copies the code, breaks one rule, runs the tests and expects the named
test to fail for that reason. A crash or an import error counts as NOT caught. Synthetic data only."""
import os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.dirname(HERE)
FAULTS = [
    ("L1 relisted copy merged into the earlier sale", "            if not relist:", "            if True:", "test_same_seller_price_stats_relisted_is_two_sales"),
    ("L2 written records not checked (re-reads duplicate)", "        if self._known(day, rec): return False", "        pass", "test_reread_after_a_crash_before_state_saved"),
    ("L3 24 h gap ignored", "        if ch and ch[\"first\"] - CHAIN_GAP <= t <= ch[\"last\"] + CHAIN_GAP:", "        if ch:", "test_same_key_after_24h_quiet_is_a_new_sale"),
    ("L4 slot order dropped from the key", "r.get(\"k\", \"\"), r.get(\"_o\", 0),", "r.get(\"k\", \"\"), 0,", "test_two_identical_items_side_by_side_are_two_sales"),
    ("L5 seller stored as written", "\"sk\": _h(self.salt, \"s\", sk) if sk else None,", "\"sk\": r.get(\"s\"),", "test_no_names_shops_or_rooms_stored"),
    ("L6 retractions ignored on read", "        if e in gone: continue", "        pass", "test_retraction_hides_an_event"),
    ("L7 every pass writes the same file", "self.pass_id + \".jsonl\")", "\"pass.jsonl\")", "test_each_pass_writes_its_own_segment_and_never_edits_an_earlier_one"),
    ("L8 open sightings kept forever", "        self.db.execute(\"DELETE FROM opens WHERE t < ?\", (now - OPEN_KEEP,))", "        pass", "test_open_sightings_are_forgotten_after_three_days"),
    ("L9 rebuild forgets the chains", "        if ch[\"last\"] + STATE_KEEP >= now:\n            db.execute", "        if False:\n            db.execute", "test_lost_state_is_rebuilt_from_the_day_files"),
    ("L10 seller spelling splits one seller", "    return \" \".join(s.split()).casefold() if", "    return s if", "test_seller_spelling_is_one_seller"),
    ("L11 open rows counted as sales", "        if not r.get(\"so\"):\n            self.db.execute", "        if False:\n            self.db.execute", "test_open_listings_are_not_sales"),
    ("L12 future rows accepted", " or t > now + 300 or ", " or ", "test_future_and_bad_rows_skipped"),
]
caught = 0
for name, a, b, want in FAULTS:
    tmp = tempfile.mkdtemp(); dst = os.path.join(tmp, "tools", "salesledger")
    shutil.copytree(SRC, dst, ignore=shutil.ignore_patterns("__pycache__")); shutil.copytree(os.path.join(SRC, "..", "equipprice"), os.path.join(tmp, "tools", "equipprice"), ignore=shutil.ignore_patterns("__pycache__"))
    p = os.path.join(dst, "ledger.py"); s = open(p).read()
    if s.count(a) != 1: print(f"SETUP  {name}: anchor found {s.count(a)} times"); shutil.rmtree(tmp); continue
    open(p, "w").write(s.replace(a, b))
    r = subprocess.run([sys.executable, "-W", "ignore", "-m", "unittest", "discover", "-s", os.path.join(dst, "tests")], capture_output=True, text=True, cwd=tmp)
    out = r.stdout + r.stderr
    failed = set(re.findall(r"^(?:FAIL): (\w+)", out, re.M)); errored = set(re.findall(r"^ERROR: (\w+)", out, re.M))
    ok = want in failed
    caught += ok
    print(("CAUGHT " if ok else "MISSED ") + name + f"  (failed: {', '.join(sorted(failed)) or '-'}" + (f"; errors: {', '.join(sorted(errored))}" if errored else "") + ")")
    shutil.rmtree(tmp)
print(f"{caught} of {len(FAULTS)} planted faults caught by the intended test failing (errors and crashes do not count)")
