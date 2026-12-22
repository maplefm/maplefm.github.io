"""Planted faults for tools/labelcalib.py and the label_calibration check (Cycle 8 section 9). Each fault is a one-line
change to a copy of the tool; tests/labelcalib.py must then FAIL the named test. A crash (traceback, no "FAIL" line)
never counts. Run: python3 tests/labelcalib-faults.py"""
import os, shutil, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAULTS = [  # (name, file, old, new, the test that must fail)
    ("same-day-target", "labelcalib.py", "        target = d + 1\n", "        target = d\n", "calibration: scored against the next day"),
    ("score-unfinished-day", "labelcalib.py", "if (target + 1) * DAY > now_ms or", "if target * DAY > now_ms or", "calibration: a day is scored only once the next day is over"),
    ("verified-floor-lowered", "labelcalib.py", '"verified": 0.80,', '"verified": 0.30,', "calibration: Verified right only 40% of the time is overstated"),
    ("lead-floor-raised", "labelcalib.py", '"lead": 0.40}', '"lead": 0.55}', "calibration: Lead right 50% of the time holds"),
    ("inverted-off", "labelcalib.py", "v[\"within25\"] < w[\"within25\"] - INVERT_GAP:", "v[\"within25\"] < w[\"within25\"] - 1:", "calibration: Verified scoring under Watched is flagged as inverted"),
    ("judge-on-one-day", "labelcalib.py", "MIN_POINTS = 50\n", "MIN_POINTS = 1\n", "calibration: under 50 scored items a label is not judged"),
    ("equipment-scored", "labelcalib.py", 'if not isinstance(r, dict) or r.get("equip") or r.get("lad"): continue', 'if not isinstance(r, dict): continue', "calibration: equipment rows are not scored"),
    ("no-sale-counts-as-miss", "labelcalib.py", "            if not tgt: continue\n", "            if not tgt: tgt = 1\n", "calibration: items with no sale the next day are not scored"),
    ("first-run-of-day-kept", "labelcalib.py", "    if snap: snaps[today] = snap\n", "    if snap: snaps.setdefault(today, snap)\n", "calibration: a day's last run replaces its snapshot"),
    ("stale-not-checked", "priceintegrity.py", "if not at or (ref and ref - at > 86400000):", "if not at:", "integrity: a calibration more than 24 hours old"),
    ("missing-file-ok", "priceintegrity.py", '    if labels is not None:\n        rep = (labels or {}).get("report") or {}', '    if labels:\n        rep = (labels or {}).get("report") or {}', "integrity: a missing calibration file is a warning"),
    ("warn-reported-ok", "priceintegrity.py", '        elif rep.get("status") == "warn":', '        elif False:', "integrity: an overstated label is a warning"),
    ("names-in-log", "labelcalib.py", '    print("label calibration: %s,', '    print(list(out["snaps"].get(str(now // DAY), {}))[:1], "label calibration: %s,', "command line: exit 0, one line of counts, no item names"),
]
work = tempfile.mkdtemp(); caught = 0
for name, f, old, new, want in FAULTS:
    d = os.path.join(work, name); shutil.copytree(os.path.join(ROOT, "tools"), os.path.join(d, "tools")); shutil.copytree(os.path.join(ROOT, "tests"), os.path.join(d, "tests"))
    p = os.path.join(d, "tools", f); s = open(p).read()
    if s.count(old) != 1: print("SETUP  %s: anchor found %d times" % (name, s.count(old))); continue
    open(p, "w").write(s.replace(old, new))
    r = subprocess.run([sys.executable, os.path.join(d, "tests", "labelcalib.py")], capture_output=True, text=True, timeout=300)
    failed = [l[5:].split(" | ")[0] for l in r.stdout.splitlines() if l.startswith("FAIL ")]
    crashed = "Traceback" in r.stderr
    good = any(x.startswith(want) for x in failed) and not crashed
    caught += good
    print("%-7s %-24s named=%s crashed=%s all failing=%d" % ("CAUGHT" if good else "MISSED", name, any(x.startswith(want) for x in failed), crashed, len(failed)))
print("%d of %d planted faults caught by the named test failing (a crash never counts)" % (caught, len(FAULTS)))
sys.exit(0 if caught == len(FAULTS) else 1)
