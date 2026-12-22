"""Planted faults for the resale prediction monitor: copies tools/ to a temp folder, changes one line of
tools/resalewatch.py at a time, and runs tests/resalewatch.py against the copy (RESALEWATCH_DIR). A fault counts as
caught only when the check named for it fails and nothing crashes (a traceback is not a catch). The unchanged copy must
pass first."""
import os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = open(os.path.join(HERE, "tools", "resalewatch.py")).read()
SUITE = "tests/resalewatch.py"

# (what the fault does, the line as it is, the line with the fault, a check that must fail because of it)
FAULTS = [
    ("sales from before the seal count as outcomes (hindsight)",
     '        if at < e["fs"] <= end: by.setdefault(e["i"], []).append(e)',
     '        if e["fs"] <= end: by.setdefault(e["i"], []).append(e)',
     "only sales after the seal and inside each window count (2 in 24h, 3 in 72h)"),
    ("a file is scored before the ledger has caught up (late sales read as unsold)",
     '            gap = "ledger off" if thru is None else "ledger processed only up to %s" % _stamp(thru) if thru < end + cfg["grace_h"] * 3600 \\',
     '            gap = "ledger off" if thru is None else "ledger processed only up to %s" % _stamp(thru) if False \\',
     "ledger not yet past the window plus grace: pending, not scored as unsold"),
    ("a file the ledger never caught up on is silently skipped",
     '                if now < end + cfg["max_wait_days"] * 86400: st["pending"] += 1; continue',
     '                st["pending"] += 1; continue',
     "ledger still behind after max_wait_days: recorded as missing with the reason, never as unsold"),
    ("the ledger's off switch is ignored",
     '        if os.path.exists(os.path.join(ledger_root, "OFF")): return None',
     '        pass',
     "the ledger's off switch means no outcomes, so nothing is scored"),
    ("Stars priced per star instead of per stack",
     '    if cat == "Stars": return float(sale["p"]), False',
     '    if cat == "Stars" and False: return float(sale["p"]), False',
     "Stars are priced per stack, as the board does"),
    ("an unread quantity is not counted",
     '    if not q: return float(sale["p"]), True          # quantity not read: counted, priced as one',
     '    if not q: return float(sale["p"]), False',
     "an outcome with no quantity read is counted (1)"),
    ("ask-priced rows get a resale price",
     '    if row.get("kind") != "sale": return None, "ask-priced"',
     '    if row.get("kind") not in ("sale", "ask"): return None, "ask-priced"',
     "ask-priced rows get no resale price, with the reason"),
    ("equipment counts as liquid in the variable method",
     '        liquid = (L.get("equip", True) or not row.get("equip")) and (row.get("salesN") or 0) >= L["salesN_min"] and typ < L["typ_max"]',
     '        liquid = (row.get("salesN") or 0) >= L["salesN_min"] and typ < L["typ_max"]',
     "equipment gets 15% from the variable method"),
    ("an existing file is written over",
     '        if key in listing: raise FileExistsError(key)',
     '        pass',
     "an existing file is never written over"),
    ("a back-dated seal is accepted",
     '    if prev_key and NAME.match(prev_key).group(1) >= _stamp(at): raise ValueError("a sealed file at or after this time exists: " + prev_key)',
     '    pass',
     "a back-dated seal is refused"),
    ("a summary of the other world is sealed",
     '    if summary.get("world") not in (None, world): raise ValueError("summary is for %s, not %s" % (summary.get("world"), world))',
     '    pass',
     "a Zenith summary is never sealed as Windia"),
    ("no chain link is written",
     '           "prev": {"key": prev_key, "sha256": _sha(prev_doc)} if prev_doc is not None else None, "rows": rows}',
     '           "prev": None, "rows": rows}',
     "the next file links to the one before (hash chain)"),
    ("check does not compare the chain",
     '            if d.get("prev") != want: problems.append("chain " + k)',
     '            pass',
     "a removed prediction file breaks the chain"),
    ("the resale store uses the inbox sightings key",
     '    m.MAGIC, m.KEY_LABEL = b"CFMR1", b"clubfm-resale-v1"',
     '    m.MAGIC, m.KEY_LABEL = b"CFMR1", b"clubfm-sightings-v1"',
     "resale files have their own key: the inbox sightings key cannot open them"),
    ("a missing score is not flagged",
     '                flags.append(("unscored", world, "%s: %s" % (m.group(1), s.get("why")))); continue',
     '                continue',
     "a missing score is a flag"),
    ("overestimate needs every day bad, not 3 of 7",
     '            if len(bad) >= O["days"]:',
     '            if len(bad) >= O["of_days"]:',
     "overestimate on 3 of the last 7 days: flagged"),
    ("an open incident alerts again every night",
     '        f = before.get((k, w, what))',
     '        f = None',
     "the next night: the same incidents stay listed with their first-seen date, no new alert"),
    ("a missed seal day is not flagged",
     '                if day not in have: flags.append(("not-sealed", world, day))',
     '                pass',
     "a day with no sealed file is flagged (only that day)"),
    ("new flags do not fail the step",
     '        if new: print("new flags: %d (report only: nothing was changed)" % len(new)); return 1',
     '        if new: print("new flags: %d (report only: nothing was changed)" % len(new)); return 0',
     "a night with a new flag exits 1 (the existing QA outcome watch lists it)"),
    ("drift counts only items that sold (unsold item-days vanish from the rate)",
     '            hb = "hit_%dh_of_all" % H[-1]',
     '            hb = "hit_%dh_of_sold" % H[-1]',
     "deal-eligible items that stop selling: drift (an item-day with no later sale is a miss)"),
    ("drift is measured on every item, not the deal-eligible population",
     '            pop = set(D["basis"])',
     '            pop = {"24h", "3d", "old", "clean", "ask", "hovered", "unknown"}',
     "items outside the deal-eligible population never move the drift rate"),
    ("a checkpoint past the window is trusted without the world's days",
     '                else ledger_days(ledger_root, world, doc["at"], end)',
     '                else None',
     "checkpoint past the window but no world folder: pending, then missing, never scored as unsold"),
    ("an indexed day with no sold sightings is trusted",
     '        if not (e.get("sold") or 0) > 0: return "ledger has no sold sightings for %s %s" % (world, day)',
     '        if day not in days: return "ledger has no sold sightings for %s %s" % (world, day)',
     "checkpoint past the window but days indexed with no sold sightings: pending, then missing, never scored as unsold"),
    ("a second run the same night seals again (item-days counted twice)",
     '    if prev_key and NAME.match(prev_key).group(1)[:10] == _day(at): return None     # once per world per UTC day: a second run that night (a manual dispatch, a re-run) seals nothing, so no item-day counts twice',
     '    pass',
     "a second run the same UTC day seals nothing (no item-day counted twice), and scoring and the report still run"),
]


def main():
    tmp = tempfile.mkdtemp(prefix="resalefaults-")
    try:
        tools = os.path.join(tmp, "tools")
        shutil.copytree(os.path.join(HERE, "tools"), tools, ignore=shutil.ignore_patterns("fonts", "__pycache__", "*.ttf", "*.woff*"))
        path = os.path.join(tools, "resalewatch.py")
        env = dict(os.environ, RESALEWATCH_DIR=tools, PYTHONDONTWRITEBYTECODE="1")
        run = lambda: subprocess.run([sys.executable, os.path.join(HERE, SUITE)], capture_output=True, text=True, env=env, cwd=HERE, timeout=600)
        p = run()
        base_ok = p.returncode == 0 and "FAIL" not in p.stdout and "Traceback" not in p.stdout + p.stderr
        print("baseline (no fault): %s" % ("passes" if base_ok else "FAILS, so no fault result means anything"))
        if not base_ok: print((p.stdout + p.stderr)[-2000:]); return 1
        caught = 0
        for i, (what, before, after, must) in enumerate(FAULTS, 1):
            n = SRC.count(before + "\n")
            if n != 1:
                print("%2d. %s: NOT PLANTED (line found %d times)" % (i, what, n)); continue
            open(path, "w").write(SRC.replace(before + "\n", after + "\n"))
            p = run(); out = p.stdout + p.stderr
            crashed = "Traceback" in out
            hit = ("FAIL " + must) in out
            fails = sorted(set(re.findall(r"^  FAIL (.+)$", out, re.M)))
            ok = hit and not crashed and p.returncode != 0
            caught += ok
            print("%2d. %s: %s" % (i, what, "caught" if ok else "NOT CAUGHT" + (" (crashed)" if crashed else "")))
            print("      expected to fail: %s" % must)
            print("      failed: %d check(s): %s" % (len(fails), "; ".join(fails)[:500]))
        open(path, "w").write(SRC)
        print("planted faults caught for the right reason: %d of %d" % (caught, len(FAULTS)))
        return 0 if caught == len(FAULTS) else 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
