"""Planted faults: copies tools/scanvault.py to a temp folder, changes one line at a time, and runs the scan vault tests
against each copy (SCANVAULT_DIR). A fault counts as caught only when the test named for it fails, and nothing
crashes (a traceback or an import error is not a catch). The unchanged copy must pass every suite first."""
import os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = open(os.path.join(HERE, "tools", "scanvault.py")).read()
SUITES = ["tests/scanvault.py", "tests/scanvault-sightings.py", "tests/scanvault-findingI.py"]

# (what the fault does, the line as it is, the line with the fault, a test that must fail because of it)
FAULTS = [
    ("decide by record count again (the original finding)",
     '    if cur and not (orphans or uncovered or salvage or force) and (not src or _ids_sha1(src) == cur.get("ids_sha1")):',
     '    if cur and not (orphans or uncovered or salvage or force) and (not src or len(src) <= cur.get("sightings", 0)):',
     "same count, corrected to sold: the stored copy now counts the sale"),
    ("skip the existence check of indexed copies",
     "        why = _listed_ok(v, files)",
     "        why = None",
     "a removed copy is noticed"),
    ("completeness reads the scans index (idx) for the sightings layer",
     '        for name, ix, field in (("scans", idx, "rows"), ("sightings", sidx, "sightings")):     # each layer against what the pump counted',
     '        for name, ix, field in (("scans", idx, "rows"), ("sightings", idx, "sightings")):',
     "main: completeness reads the scans index for scans and the sightings index for sightings"),
    ("drop the hash compare of a downloaded copy",
     '    if want and (len(blob) != want.get("bytes") or hashlib.sha1(blob).hexdigest() != want.get("sha1")):',
     '    if False:',
     "a copy replaced by other bytes that still decrypt is found by the full re-read"),
    ("drop the read-back of the copy just written",
     "                open_sightings(day, get(key), nv)       # the copy just written, downloaded and checked whole",
     "                pass",
     "a copy that reads back different is a problem and is not listed"),
    ("overwrite the current copy in place instead of a new name",
     '            key = "%s%s.v%d-%s.jsonl.gz.enc" % (PRE_SIGHT, day, 1 + max([_vnum(k) for k in known | set(orphans)] or [0]), hashlib.sha1(body).hexdigest()[:10])',
     '            key = (cur or {}).get("key") or "%s%s.v1-%s.jsonl.gz.enc" % (PRE_SIGHT, day, hashlib.sha1(body).hexdigest()[:10])',
     "the earlier copy is kept under its own name and listed as old"),
    ("forget the previous copy when a new one is written",
     "                if cur: old.append(cur)",
     "                pass",
     # the copy drops out of the index, and the same run finds it again as an unlisted copy: nothing is lost, but it
     # costs a download the test counts
     "a changed day is downloaded once to compare, the new copy once to read it back"),
    ("exit 0 although preservation problems were found",
     '    if PROBLEMS: raise SystemExit("scan vault: %d preservation problem(s); see the lines above" % len(PROBLEMS))',
     '    if False: raise SystemExit("scan vault: %d preservation problem(s); see the lines above" % len(PROBLEMS))',
     "main: a removed sightings copy makes the run exit 1"),
    ("write the source alone, not merged with the stored copy",
     '            add(recs); cur_ids = set(have); nposts = max(nposts, head.get("posts") or 0)',
     '            cur_ids = {_ident(x) for x in recs}; nposts = max(nposts, head.get("posts") or 0)',
     "a smaller source with one new row: the new copy holds all 11, never just the 5"),
    ("stop checking after the first pass (races and lost index updates left as they are)",
     '        todo = [d for d in alldays(index, files) if d not in failed and not _settled(d, index.get(d), files.get(d, {}), bool(days.get(d)))]',
     '        todo = []',
     "an index update lost to another run is noticed and redone in the same run"),
    ("ignore copies the index does not list",
     "    orphans = sorted(k for k in files if _day_of(k) == day and k not in known)",
     "    orphans = []",
     "next run: the copy that was in fact stored whole is found and listed, no new upload"),
    ("no rotating full re-read",
     '    reread = set(sorted((d for d in index if d < today and index[d].get("sha1")), key=lambda d: (index[d].get("checked", 0), d))[:sample])',
     '    reread = set()',
     "the full re-read of a sampled day finds it"),
    ("a lost copy is not reported",
     '        problem("sightings", day, "stored copy %s %s" % (v["key"].rsplit("/", 1)[-1], why))',
     '        pass',
     "a removed copy is noticed"),
    ("a missing sightings day does not fail the run",
     '                if name == "sightings": problem("sightings", day, "not saved, though the pump counted rows for it")',
     '                pass',
     "main: a sightings day missing while the pump counted rows is reported and fails the run"),
    ("the independent restore trusts the index's current copy",
     '        if ids != allids: probs.append((day, "the current copy lacks %d row(s) another copy holds" % len(allids - ids)))',
     '        pass',
     "restore does not trust the index: one naming an older, smaller copy as current is caught"),
    ("the old scans vault skips its existence check",
     '        if f and f.get("size") == e.get("bytes") and (not f.get("sha1") or f["sha1"] == e.get("sha1")): continue',
     '        continue',
     "a missing file is reported"),
]


def run_suites(d):
    env = dict(os.environ, SCANVAULT_DIR=d, PYTHONDONTWRITEBYTECODE="1")
    out, codes = "", []
    for t in SUITES:
        p = subprocess.run([sys.executable, os.path.join(HERE, t)], capture_output=True, text=True, env=env, cwd=HERE, timeout=300)
        out += p.stdout + p.stderr; codes.append(p.returncode)
    return codes, out


def main():
    tmp = tempfile.mkdtemp(prefix="svfaults-")
    try:
        path = os.path.join(tmp, "scanvault.py")
        open(path, "w").write(SRC)
        codes, out = run_suites(tmp)
        base_ok = codes == [0] * len(SUITES) and "FAIL" not in out and "Traceback" not in out
        print("baseline (no fault): %s" % ("all suites pass" if base_ok else "FAILS, so no fault result means anything"))
        if not base_ok: print(out[-2000:]); return 1
        caught = 0
        for i, (what, before, after, must) in enumerate(FAULTS, 1):
            n = SRC.count(before + "\n")
            if n != 1:
                print("%2d. %s: NOT PLANTED (line found %d times)" % (i, what, n)); continue
            open(path, "w").write(SRC.replace(before + "\n", after + "\n"))
            codes, out = run_suites(tmp)
            crashed = "Traceback" in out
            hit = ("FAIL " + must) in out
            fails = sorted(set(re.findall(r"^FAIL (.+?)(?: \| |$)", out, re.M)))
            ok = hit and not crashed and any(codes)
            caught += ok
            print("%2d. %s: %s" % (i, what, "caught" if ok else "NOT CAUGHT" + (" (crashed)" if crashed else "")))
            print("      expected to fail: %s" % must)
            print("      failed: %d check(s): %s" % (len(fails), "; ".join(fails)[:600]))
        print("planted faults caught for the right reason: %d of %d" % (caught, len(FAULTS)))
        return 0 if caught == len(FAULTS) else 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
