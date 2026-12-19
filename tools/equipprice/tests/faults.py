"""Planted faults for the exact-stat engine. Each one edits a copy of the code; a fault counts as caught only when a
named test FAILS (an ERROR or crash never counts). Run: python3 tests/faults.py"""
import os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
F = [
    ("F1 values folded into 'or more' at 4", "engine.py", 'if k in r["stats"]: vals.setdefault(r["stats"][k], []).append(r)',
     'if k in r["stats"]: vals.setdefault(min(r["stats"][k], 4) if k == "ATT" else r["stats"][k], []).append(r)', "test_every_att_1_to_15_is_its_own_value"),
    ("F2 a fixed cap drops values over 8", "engine.py", 'rec["check"] = sorted(k for k, v in rec["stats"].items() if v > plausible_max(item_info, k))',
     'rec["check"] = sorted(k for k, v in rec["stats"].items() if v > min(8, plausible_max(item_info, k)))', "test_every_att_1_to_15_is_its_own_value"),
    ("F3 double digits read as their last digit", "engine.py", 'stats = {k: v for k, v in x.items() if k in STATS',
     'stats = {k: (v % 10 if isinstance(v, int) and k == "ATT" else v) for k, v in x.items() if k in STATS', "test_double_digits_stay_double_digits"),
    ("F4 unread stats become clean 0", "engine.py", 'read = bool(stats) or ("SLOTS" in x and isinstance(x.get("SLOTS"), int))',
     'read = True; x = x or {"SLOTS": 5, "UP": 0}; stats = stats or {}', "test_unread_is_counted_never_clean_or_zero"),
    ("F5 partial reads filled with zeros", "engine.py", 'rec["full"] = bool(read and stats and rec["slots"] is not None)',
     'rec["full"] = bool(read and stats)', "test_partial_read_fills_nothing"),
    ("F6 neighbour's price borrowed", "engine.py", '    elif asks or cur:\n        e.update(basis="asking only", estimate=None)',
     '    elif asks or cur:\n        e.update(basis="asking only", estimate=None, borrowed=True)', None),
    ("F7 one seller counts as a market", "engine.py", "SOLD_MIN, SOLD_SELLERS = 3, 2", "SOLD_MIN, SOLD_SELLERS = 3, 1", "test_one_seller_three_sales_is_not_a_market"),
    ("F8 seller names kept and listed", "engine.py", [('return hashlib.sha256(("eqp|" + str(s)).encode()).hexdigest()[:12] if s is not None else None', "return s"),
     ('"sellers": len({r["seller"] for r in L}),', '"sellers": len({r["seller"] for r in L}), "who": sorted({str(r["seller"]) for r in L}),')], None, "test_no_seller_names_in_output"),
    ("F9 misread values dropped instead of flagged", "engine.py", '    ok = [r for r in read if not r["check"]]',
     '    ok = [r for r in read if not r["check"]]; read = ok', "test_implausible_value_is_kept_and_flagged_not_priced"),
    ("F10 no de-duplication", "engine.py", "    recs = dedupe(recs)", "    pass", "test_same_listing_in_many_posts_counts_once_and_keeps_sold"),
    ("F11 old values forgotten", "engine.py", "    L = by.get", "    L = by.get", None),
    ("F12 stack read as unit", "engine.py", '"u": p / q,', '"u": p,', "test_stack_price_is_per_unit"),
    ("F13 history dropped outside the window", "engine.py", '    recs = dedupe(recs)\n', '    recs = [r for r in dedupe(recs) if r["t"] >= now - window_d * DAY]\n', "test_old_value_keeps_history"),
    ("F14 lines merged into single stats", "engine.py", 'if k in r["stats"] and r["stats"][k] != (info["base"].get(k) or 0))',
     'if k in r["stats"] and r["stats"][k] != (info["base"].get(k) or 0))[:1]', "test_lines_keep_combinations_apart"),
    ("F15 compare: open grade read as closed", "compare.py", '(v["value"] >= lim if g["dir"] == "more" else v["value"] <= lim)',
     '(v["value"] == lim)', "test_open_grade_lists_the_values_it_folds"),
    ("F16 neighbour estimate used as the price", "engine.py", '    if cur: e.update(cheapest_now=cur[0])',
     '    if cur: e.update(cheapest_now=cur[0])\n    if e.get("estimate") is None and e["basis"] == "asking only": e["estimate"] = asks[0] if asks else None', "test_rare_value_without_sales_has_no_estimate"),
    # connected tools and the public copy (tests/test_contract.py)
    ("F17 cheapest ask in the public copy", "public.py", '"sales": e["sales"],', '"sales": e["sales"], "cheapest_now": e.get("cheapest_now"),', "test_member_only_fields_dropped"),
    ("F18 head start ignored", "public.py", 'if r.get("so") or fs <= now - hold_s: yield r', 'yield r', "test_held_deal_never_public"),
    ("F19 a new major version accepted", "public.py", 'if major != READS[fam]:', 'if major < READS[fam]:', "test_minor_ok_major_refused"),
    ("F20 one sale shown as the public estimate", "public.py", '"estimate": e["estimate"] if e["basis"] == "sold" else None',
     '"estimate": e["estimate"] if e["basis"] == "sold" else (e.get("sales_seen") or [None])[0]', "test_member_only_fields_dropped"),
    ("F21 fresh sales held back like deals", "public.py", 'if r.get("so") or fs <= now - hold_s: yield r', 'if fs <= now - hold_s: yield r', "test_a_sold_held_copy_is_a_sale_not_a_hold"),
]
F = [f for f in F if f[4] is not None]   # F6 and F11 were placeholders that change no behaviour; not counted

def run(tmp):
    r = subprocess.run([sys.executable, "-m", "unittest", "-v", "tests.test_engine", "tests.test_contract"], cwd=tmp, capture_output=True, text=True, timeout=300)
    fails = re.findall(r"^FAIL: (test_\w+)", r.stderr, re.M); errs = re.findall(r"^ERROR: (test_\w+)", r.stderr, re.M)
    return fails, errs

caught = 0
for name, fn, a, b, want in F:
    tmp = tempfile.mkdtemp(); dst = os.path.join(tmp, "e"); shutil.copytree(HERE, dst, ignore=shutil.ignore_patterns("__pycache__", "out"))
    p = os.path.join(dst, fn); s = open(p).read()
    edits = a if isinstance(a, list) else [(a, b)]
    bad = [x for x, _ in edits if s.count(x) != 1]
    if bad: print(f"SETUP   {name}: anchor not found once (not caught)"); continue
    for x, y in edits: s = s.replace(x, y, 1)
    open(p, "w").write(s)
    fails, errs = run(dst)
    ok = want in fails
    caught += ok
    print(f"{'CAUGHT' if ok else 'MISSED'}  {name} -> FAIL={fails} ERROR={errs}")
    shutil.rmtree(tmp)
print(f"{caught} of {len(F)} planted faults caught by the named failing test")
