"""Planted faults for the Windia-only exact-stat values (tools/equipprice/exbuild.py, Cycle 8 R6/R17). Each copies tools/
(without fonts) and the two data files the build reads, breaks one rule, runs test_exbuild and expects the named test
to FAIL (an assertion). An error, a crash or a skipped suite counts as NOT caught. Synthetic data only."""
import concurrent.futures, os, re, shutil, subprocess, sys, tempfile
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
FAULTS = [
    ("X1 Zenith built like Windia", [("    if world != WORLD: raise ValueError(\"exact-stat values are released", "    if False: raise ValueError(\"exact-stat values are released")],
     "test_windia_only"),
    ("X2 Zenith summaries get the values", [("    if world != WORLD or not isinstance(out, dict): return out", "    if not isinstance(out, dict): return out")],
     "test_windia_only"),
    ("X3 no world on the values", [("dict(it, w=world, at=int(now))", "dict(it, at=int(now))")], "test_exact_lines_survive_with_world_and_build_time"),
    ("X4 no build time on the values (staleness can't be seen)", [("dict(it, w=world, at=int(now))", "dict(it, w=world)")],
     "test_exact_lines_survive_with_world_and_build_time"),
    ("X5 a failed build publishes half a summary", [("        return summary\n\n\nFILE_SV", "        return {\"rows\": []}\n\n\nFILE_SV")],
     "test_fallback_leaves_the_summary_exactly_as_it_was"),
    ("X6 ambiguous long chains counted as two sales", [("count=\"min\")", "count=\"best\")")], "test_ambiguous_long_chain_is_left_out"),
    ("X7 an unreconciled ledger is accepted", [("    if st.get(\"result\") != \"reconciled\": raise NotBuilt", "    if False: raise NotBuilt")],
     "test_requires_a_recent_reconciled_ledger"),
    ("X8 an old reconciliation is accepted", [("now - at > max_age_h * 3600", "now - at > 9999 * max_age_h * 3600")],
     "test_requires_a_recent_reconciled_ledger"),
    ("X9 the window ignored (old sales priced)", [("since=now - window_d * 86400, ", "")], "test_window_is_14_days"),
    ("X10 the summary's other fields rewritten", [("        if isinstance(r, dict) and r.get(\"item\") in ex: r[\"ex\"] = ex[r[\"item\"]]",
                                                  "        if isinstance(r, dict) and r.get(\"item\") in ex: r[\"ex\"] = ex[r[\"item\"]]; r[\"typ\"] = None")],
     "test_attach_touches_only_ex"),
    ("X11 the file has no world in its header", [('return {"sv": FILE_SV, "w": world, ', 'return {"sv": FILE_SV, ')], "test_separate_file_header_and_items"),
    ("X12 the file is stamped without the registry version", [('    if not rv: raise NotBuilt("no registry version', '    if False: raise NotBuilt("no registry version')],
     "test_separate_file_header_and_items"),
    ("X13 a failed build leaves a broken file", [("        try: os.remove(tmp)\n        except OSError: pass\n", "        open(path, \"w\").write(\"{\")\n")],
     "test_separate_file_written_whole_or_not_at_all"),
    ("X14 written straight to the published name (torn file)", [("        with open(tmp, \"w\") as f: json.dump(doc, f", "        with open(path, \"w\") as f: json.dump(doc, f")],
     "test_separate_file_written_whole_or_not_at_all"),
    ("X15 a Zenith file is written", [("    if world != WORLD:\n        return False\n    tmp", "    if False:\n        return False\n    tmp")],
     "test_separate_file_written_whole_or_not_at_all"),
]


def run(fault):
    name, edits, want = fault
    tmp = tempfile.mkdtemp(prefix="exfault-")
    try:
        shutil.copytree(os.path.join(ROOT, "tools"), os.path.join(tmp, "tools"), ignore=shutil.ignore_patterns("__pycache__", "fonts"))
        os.makedirs(os.path.join(tmp, "data"))
        for f in ("itemdb.json", "equip-registry.json"): shutil.copy(os.path.join(ROOT, "data", f), os.path.join(tmp, "data", f))
        p = os.path.join(tmp, "tools", "equipprice", "exbuild.py"); s = open(p).read()
        for a, b in edits:
            if s.count(a) != 1: return False, f"SETUP  {name}: anchor found {s.count(a)} times"
            s = s.replace(a, b)
        with open(p, "w") as fh: fh.write(s)
        r = subprocess.run([sys.executable, "-W", "ignore", "-m", "unittest", "-v", "tools/equipprice/tests/test_exbuild.py"],
                           capture_output=True, text=True, cwd=tmp, timeout=600)
        out = r.stdout + r.stderr
        if "skipped '" in out: return False, f"MISSED {name}  (suite skipped)"
        failed = set(re.findall(r"^FAIL: (\w+)", out, re.M)); errored = set(re.findall(r"^ERROR: (\w+)", out, re.M))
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
