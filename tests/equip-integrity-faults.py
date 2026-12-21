"""Planted faults for tools/equipintegrity.py (Cycle 5). Each fault is a one-line change to a copy of the checker; the
suite tests/equip-integrity.py must then FAIL the named test(s). A crash (traceback, no "FAIL" line) never counts.
Run: python3 tests/equip-integrity-faults.py"""
import os, re, shutil, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAULTS = [
    ("or-more-read-as-exact", 'lo, hi = (n, INF) if end == " or more"', 'lo, hi = (n, n) if end == " or more"', "squeezed ladder: every sale is still covered"),
    ("one-digit-grades-only", r'GRADE = re.compile(r"^(Clean |Scrolled )?\+?(-?\d+) ', r'GRADE = re.compile(r"^(Clean |Scrolled )?\+?(-?\d) ', "grade names: +1 to +40 ATT"),
    ("cap-at-15", "    if not key: return None", "    if not key or n > 15: return None", "missing 40 ATT grade: reported"),
    ("vanish-check-off", "                if not covers(cg, kind, key, v):", "                if False:", "reviewer case, next update"),
    ("public-ladder-off", "                    if q is None and (t[5]", "                    if False and q is None and (t[5]", "reviewer case, public copy"),
    ("public-compares-typical-only", "            pn = {(line, t[0]): t for line, tiers in pub[item].get(\"lad\") or [] for t in tiers}",
     "            pn = {(line, t[0]): t for line, tiers in r.get(\"lad\") or [] for t in tiers}", "reviewer case, public copy"),
    ("digit-check-tens-only", "b in (a % 10, a // 10)", "b in (a // 10,)", "dropped digit 12 read as 2"),
    ("unread-counted-as-clean", '        if not full_read(x): unread[r["i"]] += 1', '        if not full_read(x): cleanknown[r["i"]] += 1', "a Clean grade priced from sales whose stats were never read"),
    ("slots-unread-counted-as-clean", 'elif not x.get("UP") and (not bs or x.get("SLOTS") == bs): cleanknown', 'elif not x.get("UP"): cleanknown', "slots read but two short with no UP (failed scrolls) is not known clean"),
    ("partial-read-counted-as-read", '    return isinstance(x, dict) and "SLOTS" in x and any(', '    return isinstance(x, dict) and bool(x) or 0 and any(', "rows with a stray stat and no slots line count as unread too"),
    ("listing-conflict-off", "        if clash:", "        if clash and False:", "one listing read with different stats by two sources: warn"),
    ("hide-factor-40", "        if med >= mid * 4 or med <= mid / 4:", "        if med >= mid * 40 or med <= mid / 40:", "squeezed ladder: copies of 6 ATT and up"),
    ("window-zero", "WINDOW = 6 * DAY", "WINDOW = 0", "missing 12 ATT grade"),
    ("failed-slots-not-scrolled", "            used = up > 0 or (", "            used = up > 0 and (", "weapon: 47 ATT with 2 slots used"),
    ("source-named", "    bad = [\"source %s: %d of %d\" % (anon(w)", "    bad = [\"source %s: %d of %d\" % ((w)", "the report names no source"),
    ("spot-factor-1e6", "        if m2 > 0 and r[\"p\"] > m2 * 1000:", "        if m2 > 0 and r[\"p\"] > m2 * 1000000:", "a read 11 ATT copy at 80M"),
    ("spot-clean-copies-too", " or x.get(\"SLOTS\") is None or not x.get(\"UP\"): continue", " or x.get(\"SLOTS\") is None: continue", "a clean copy at 4,000x is a placeholder"),
    ("spot-joke-digits-kept", "        if len(str(int(r[\"p\"]))) >= 6 and len(set(str(int(r[\"p\"])))) == 1: continue", "        pass", "a scrolled copy at a one-digit joke price"),
    ("plausible-off", "        if why:\n            odd[who] += 1", "        if why and False:\n            odd[who] += 1", "stat plausibility: a never-scrolled copy outside the drop band"),
    ("plausible-band-zero", "            band = min(int(bv) // 10 + 1, 5)", "            band = 0", "stat plausibility: natural rolls inside the band are fine"),
    ("plausible-gain-1-per-slot", "v > bv + band + 5 * max(used, 0)", "v > bv + band + 1 * max(used, 0)", "stat plausibility: a 5-slot copy with WDEF 28"),
    ("plausible-threshold-half", "        if odd[w] / tot[w] > 0.02 or", "        if odd[w] / tot[w] > 0.5 or", "stat plausibility: a never-scrolled copy outside the drop band"),
    ("plausible-missing-ignored", "            if not isinstance(v, (int, float)): missing = True; continue", "            if not isinstance(v, (int, float)): continue", "stat plausibility: reads missing a line"),
    ("plausible-missing-as-zero", "            if not isinstance(v, (int, float)): missing = True; continue", "            if not isinstance(v, (int, float)): missing = True; v = 0", "stat plausibility: reads missing a line"),
    ("plausible-source-named", "            flag.append(\"source %s: %d of %d full reads break the rules (%s), %d miss a line\" %\n                        (anon(w),", "            flag.append(\"source %s: %d of %d full reads break the rules (%s), %d miss a line\" %\n                        ((w),", "stat plausibility: the report names no source"),
    ("plausible-old-reads", "or (r.get(\"t\") or 0) < now - DAY or not full_read(x): continue", "or not full_read(x): continue", "stat plausibility: reads older than 24 hours"),
    ("ambiguous-judged", "        if r.get(\"so\") and laddered and not ambiguous and", "        if r.get(\"so\") and laddered and", "a copy that also gained a stat the item has a base for"),
]
work = tempfile.mkdtemp()
caught = 0
for name, old, new, want in FAULTS:
    d = os.path.join(work, name); shutil.copytree(os.path.join(ROOT, "tools"), os.path.join(d, "tools")); shutil.copytree(os.path.join(ROOT, "tests"), os.path.join(d, "tests"))
    p = os.path.join(d, "tools", "equipintegrity.py"); s = open(p).read()
    if s.count(old) != 1: print("SETUP  %s: anchor found %d times" % (name, s.count(old))); continue
    open(p, "w").write(s.replace(old, new))
    r = subprocess.run([sys.executable, os.path.join(d, "tests", "equip-integrity.py")], capture_output=True, text=True, timeout=300)
    failed = [l[5:].split(" | ")[0] for l in r.stdout.splitlines() if l.startswith("FAIL ")]
    crashed = "Traceback" in r.stderr
    hit = [f for f in failed if f.startswith(want)]
    good = bool(hit) and not crashed
    caught += good
    print("%-7s %-30s named=%s crashed=%s all failing=%d" % ("CAUGHT" if good else "MISSED", name, bool(hit), crashed, len(failed)))
print("%d of %d planted faults caught by the named test failing (a crash never counts)" % (caught, len(FAULTS)))
sys.exit(0 if caught == len(FAULTS) else 1)
