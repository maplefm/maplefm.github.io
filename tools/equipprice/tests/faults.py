"""Planted faults for the exact-stat engine. Each one edits a copy of the code; a fault counts as caught only when a
named test FAILS (an ERROR or crash never counts). Run: python3 tests/faults.py"""
import os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
F = [
    ("F1 values folded into 'or more' at 4", "engine.py", 'if k in r["stats"]: vals.setdefault(r["stats"][k], []).append(r)',
     'if k in r["stats"]: vals.setdefault(min(r["stats"][k], 4) if k == "ATT" else r["stats"][k], []).append(r)', "test_every_att_1_to_15_is_its_own_value"),
    ("F2 a fixed cap drops values over 8", "engine.py", 'rec["check"] = sorted(k for k, v in rec["stats"].items() if v > plausible_max(item_info, k))',
     'rec["check"] = sorted(k for k, v in rec["stats"].items() if v > min(8, plausible_max(item_info, k)))', "test_every_att_1_to_15_is_its_own_value"),
    ("F3 double digits read as their last digit", "engine.py", '        else: stats[k] = n',
     '        else: stats[k] = n % 10 if k == "ATT" else n', "test_double_digits_stay_double_digits"),
    ("F4 unread stats become clean 0", "engine.py", '    read = bool(stats) or slots is not None',
     '    read = True; slots = 5 if slots is None else slots; up = 0 if up is None else up; stats = stats or {"WDEF": 6}', "test_unread_is_counted_never_clean_or_zero"),
    ("F5 partial reads filled with zeros", "engine.py", 'rec["full"] = bool(read and stats and slots is not None and not bad)',
     'rec["full"] = bool(read and stats and not bad)', "test_partial_read_fills_nothing"),
    ("F6 neighbour's price borrowed", "engine.py", '    elif asks or cur:\n        e.update(basis="asking only", estimate=None)',
     '    elif asks or cur:\n        e.update(basis="asking only", estimate=None, borrowed=True)', None),
    ("F7 one seller counts as a market", "engine.py", 'SOLD_MIN, SOLD_SELLERS = RULES["sold_min"], RULES["sold_sellers"]',
     'SOLD_MIN, SOLD_SELLERS = RULES["sold_min"], 1', "test_one_seller_three_sales_is_not_a_market"),
    ("F8 seller names kept and listed", "engine.py", [('return hashlib.sha256(("eqp|" + n).encode()).hexdigest()[:12] if n else None', "return s if n else None"),
     ('"sellers": len({r["seller"] for r in L if r["seller"]}),', '"sellers": len({r["seller"] for r in L if r["seller"]}), "who": sorted({str(r["seller"]) for r in L}),')], None, "test_no_seller_names_in_output"),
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
    ("F20 one sale shown as the public estimate", "public.py", '"estimate": e["estimate"] if e["basis"] == "sold" and exact else None',
     '"estimate": e["estimate"] if e["basis"] == "sold" and exact else (e.get("sales_seen") or [None])[0]', "test_member_only_fields_dropped"),
    ("F21 fresh sales held back like deals", "public.py", 'if r.get("so") or fs <= now - hold_s: yield r', 'if fs <= now - hold_s: yield r', "test_a_sold_held_copy_is_a_sale_not_a_hold"),
    # Cycle 6: review findings B-F, the shared rules, and the browser copy (assets/equip-evidence.js)
    ("F22 an unknown seller counts as a second seller", "engine.py", 'sellers_sold = {r["seller"] for r in sold_rows if r["seller"]}',
     'sellers_sold = {r["seller"] for r in sold_rows}', "test_02_C__seller_missing_is_unknown__never_a_second_seller"),
    ("F23 future-dated rows accepted", "engine.py", '    if t > now + SKEW: return "seen after the pricing time"\n', '', "test_12_E__future_dated_sale"),
    ("F24 negative quantity accepted", "engine.py", [('    if _int(r.get("q", 1) if r.get("q") is not None else 1, 1, RULES["max_quantity"]) is None: return "bad quantity"\n', ''),
     ('q = _int(r.get("q"), 1, RULES["max_quantity"]) if r.get("q") is not None else 1', 'q = r.get("q") if r.get("q") is not None else 1')], None, "test_13_E__negative_quantity"),
    ("F25 a malformed stat becomes 0", "engine.py", '        if n is None: bad.append(k)', '        if n is None: stats[k] = 0', "test_28_E_D__ATT_NaN_flags_the_read__it_is_neither_0_nor_priced"),
    ("F26 exact lines ignore slots and condition", "engine.py", '    return (st, r["slots"], cond)',
     '    return (st, 5, "clean")', "test_36_F__same_ATT__different_slots_left_and_condition_are_differen"),
    ("F27 site copy: unknown seller counted", "../../assets/equip-evidence.js", 'soldRows.forEach(function (r) { if (r.seller) saleSellers[r.seller] = 1; });',
     'soldRows.forEach(function (r) { saleSellers[String(r.seller)] = 1; });', "vectors.cjs"),
    ("F28 site copy: one seller is a market", "../../assets/equip-evidence.js", 'sold_min: 3, sold_sellers: 2,', 'sold_min: 3, sold_sellers: 1,', "vectors.cjs"),
    ("F29 site copy: future rows accepted", "../../assets/equip-evidence.js", '    if (t > now + RULES.future_skew_seconds) return "seen after the pricing time";\n', '', "vectors.cjs"),
    ("F30 site copy: unknown ATT becomes 0 on a partial read", "../../assets/equip-evidence.js", 'rec.full = !!(read && nStats && slots !== null && !bad.length);',
     'rec.full = !!(read && nStats);', "vectors.cjs"),
    ("F31 a placeholder seller (\"?\", \"unknown\") counts as a person", "engine.py",
     '    if not any(c.isalnum() for c in s) or s in PLACEHOLDER_SELLERS: return None\n', '', "test_17_C__thread_01_s_case__Alpha____and_unknown_give_no_estimate"),
    ("F32 site copy: a placeholder seller counts as a person", "../../assets/equip-evidence.js",
     '    if (!/[\\p{L}\\p{N}]/u.test(n) || PLACEHOLDER_SELLERS.indexOf(n) >= 0) return null;\n', '', "vectors.cjs"),
    # Cycle 7, reviewer finding J (tests/test_finding_j.py): exact lines must survive into the public copy
    ("F33 pooled middle published as the stat row's estimate", "public.py", "        o.update(_evidence(e, False))\n        if pooled:",
     "        o.update(_evidence(e, True))\n        if pooled:", "test_pooled_row_has_no_estimate_and_names_both_lines"),
    ("F34 exact lines dropped from the public copy (version 1 shape)", "public.py", '"lines": lines, "stats": stats', '"lines": [], "stats": stats',
     "test_two_exact_lines_survive_with_their_own_prices"),
    ("F35 a line with an unread part called exact", "public.py", 'if not k or e.get("comparison") != "exact" or "?" in str(k) or parse_key(k) is None: return False',
     'if not k or parse_key(k) is None: return False', "test_condition_not_known_is_not_exact_without_the_registry"),
    ("F36 one sale line taken as exact although other sales had no line", "public.py",
     'one = by.get(keys[0]) if keys is not None and len(keys) == 1 and not e.get("sales_without_line") else None',
     'one = by.get(keys[0]) if keys else None', "test_slots_not_read_never_pooled_and_never_exact"),
    ("F37 the engine stops naming each sale's line", "engine.py", 'e["sale_line_keys"] = sorted({k for k in ids if k is not None})',
     'e["sale_line_keys"] = sorted({k for k in ids if k is not None})[:1]', "test_pooled_row_has_no_estimate_and_names_both_lines"),
    ("F38 an id-less key called exact", "public.py", 'return str(k).split("|", 1)[0] not in ("", "0")', 'return True',
     "test_a_key_without_a_game_id_is_never_exact"),
    ("F39 the public copy made from an engine run without the registry", "public.py", 'if rv is None and not test_only_without_registry:',
     'if False:', "test_build_refuses_without_registry"),
    ("F40 items not stamped with the registry version", "public.py", '{"sv": ITEM_SV, "rv": rv,', '{"sv": ITEM_SV, "rv": None,',
     "test_registry_version_on_the_file_and_every_item"),
    # Cycle 8, reviewer finding O: identical copies in one shop are separate listings; repeat sightings are not
    ("F41 copy number left out of the de-duplication key", "engine.py", 'r["fs"], r["slots"], r.get("copy", 0))', 'r["fs"], r["slots"])',
     "test_58_O__three_identical_copies_in_one_shop__first_seen_together__"),
    ("F42 the row's copy number never read", "engine.py", '"copy": _int(r.get("_o"), 0, 999) or 0,', '"copy": 0,',
     "test_60_O__two_identical_copies_both_seen_sold_are_two_sales"),
    ("F43 every sighting counted as a new copy", "engine.py", 'r["fs"], r["slots"], r.get("copy", 0))', 'r["fs"], r["slots"], r.get("copy", 0), r["t"])',
     "test_59_O__the_same_three_copies_seen_again_in_a_later_post_stay_thr"),
    ("F44 site copy: copy number left out of the key", "../../assets/equip-evidence.js", 'r.fs, r.slots, r.copy || 0]);', 'r.fs, r.slots]);', "vectors.cjs"),
]
F = [f for f in F if f[4] is not None]   # F6 and F11 were placeholders that change no behaviour; not counted

def run(tmp):
    r = subprocess.run([sys.executable, "-m", "unittest", "-v", "tests.test_engine", "tests.test_contract", "tests.test_vectors", "tests.test_finding_j"], cwd=tmp, capture_output=True, text=True, timeout=300)
    fails = re.findall(r"^FAIL: (test_\w+)", r.stderr, re.M); errs = re.findall(r"^ERROR: (test_\w+)", r.stderr, re.M)
    j = subprocess.run(["node", "tests/vectors.cjs"], cwd=tmp, capture_output=True, text=True, timeout=120)
    if j.returncode == 1 and re.search(r"^FAIL ", j.stdout, re.M): fails.append("vectors.cjs")      # a case disagreed
    elif j.returncode != 0: errs.append("vectors.cjs")                                               # a crash never counts
    return fails, errs

caught = 0
for name, fn, a, b, want in F:
    tmp = tempfile.mkdtemp(); dst = os.path.join(tmp, "tools", "equipprice"); shutil.copytree(HERE, dst, ignore=shutil.ignore_patterns("__pycache__", "out"))
    os.makedirs(os.path.join(tmp, "assets")); shutil.copy(os.path.join(HERE, "..", "..", "assets", "equip-evidence.js"), os.path.join(tmp, "assets"))
    p = os.path.join(dst, fn); s = open(p).read()
    edits = a if isinstance(a, list) else [(a, b)]
    bad = [x for x, _ in edits if s.count(x) != 1]
    if bad: print(f"SETUP   {name}: anchor not found once (not caught)"); continue
    for x, y in edits: s = s.replace(x, y, 1)
    open(p, "w").write(s)
    fails, errs = run(dst)
    strip = lambda n: re.sub(r"^test_\d+_", "", n)       # vector tests are numbered; adding a case renumbers them
    ok = strip(want) in {strip(f) for f in fails}
    caught += ok
    print(f"{'CAUGHT' if ok else 'MISSED'}  {name} -> FAIL={fails} ERROR={errs}")
    shutil.rmtree(tmp)
print(f"{caught} of {len(F)} planted faults caught by the named failing test")
