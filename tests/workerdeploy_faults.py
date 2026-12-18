"""Plants one fault at a time in a copy of the deploy tool and shows which named check catches it.
   python3 tests/workerdeploy_faults.py
A fault counts as caught only when a named check reports FAIL and the suite still finished and printed its count.
A crashed run is reported as RUN CRASHED and does not count. Faults 1 to 22 are the Dec 16 set, re-pointed at the
Dec 18 code where a line changed; 23 onward cover the ownership and recovery checks added on Dec 18."""
import os, shutil, subprocess, sys, tempfile
SRC = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SUITES = ["tests/workerdeploy.py", "tests/workerdeploy_races.py"]
M = [
 ("a commit that is not main's newest is accepted", 'if head != commit: R.append(("not-main-head"', 'if False: R.append(("not-main-head"'),
 ("failed site checks are ignored", "if bad: R.append((\"checks\"", "if False: R.append((\"checks\""),
 ("an unconfirmed expectation is accepted", 'if not exp.get("verified"): R.append(', 'if False: R.append('),
 ("a missing setting is ignored", 'if n not in have and not b.get("optional"): out.append(("missing-binding"', 'if False: out.append(("missing-binding"'),
 ("an unexpected setting is ignored", 'if n not in want: out.append(("unexpected-binding"', 'if False: out.append(("unexpected-binding"'),
 ("a kind the upload would drop is ignored", 'if k not in exp["keep_kinds"]: out.append(', 'if False: out.append('),
 ("a different compatibility date is ignored", 'if live.get("compatibility_date") != exp["compatibility_date"]: out.append(', 'if False: out.append('),
 ("a credential that sees other servers is accepted", 'if seen != [exp["worker"]]: R.append(', 'if False: R.append('),
 ("an older commit may overwrite a newer one", 'if was and was != commit and not git.is_ancestor(was, commit): R.append(', 'if False: R.append('),
 ("a missing approval environment is accepted", 'if not env or not env.get("reviewers"): R.append(', 'if False: R.append('),
 ("a run outside the approval environment is accepted", 'if not approved: R.append(("not-approved"', 'if False: R.append(("not-approved"'),
 ("another deploy during the run is not noticed", '''if (cf.active() or {}).get("deployment") != prior: return done("abandoned"''', '''if False: return done("abandoned"'''),
 ("main moving during the run is not noticed", '''if git.main_head() != commit: return done("abandoned"''', '''if False: return done("abandoned"'''),
 ("a failed check after promotion is not put back", 'try: cf.promote(prev, pmsg)', 'try: pass'),
 ("settings changing during the deploy is not noticed", 'if now != before: bad.append(', 'if False: bad.append('),
 ("the upload asks to keep none of production's settings", '"keep_bindings": exp["keep_kinds"]', '"keep_bindings": []'),
 ("the adapter will call another server's address", '''if ".." in path or not (path == "/scripts" or path == own or path.startswith(own + "/")): raise Refuse(''', '''if False: raise Refuse('''),
 ("rollback accepts any version", 'if to not in verified_versions(hist): return done(', 'if False: return done('),
 ("a version taken back after failing counts as verified", 'if commit_of(h["message"]) and not nxt.startswith(PUT_BACK): good.add(h["version"])', 'if commit_of(h["message"]): good.add(h["version"])'),
 ("a missing imported module is not noticed", 'if imp not in modules: out.append(("missing-module"', 'if False: out.append(("missing-module"'),
 ("a lost or empty answer on promotion is treated as success without reading production", '''            if f.get("live") == prior: return done("interrupted"''', '''            if False: return done("interrupted"'''),
 ("the running commit record is not required", 'if act and not was and not first_run: R.append(', 'if False: R.append('),
 # ---- Dec 18: ownership and verified recovery ----
 ("no ownership read after each health round (success claimed for, or put-back over, someone else's release)", 'if not ok_after: rec["superseded_by"]', 'if False: rec["superseded_by"]'),
 ("a put-back or rollback the provider accepted but did not do is believed", '    if state == "missing": return "needs-a-person", 4, "returning', '    if False: return "needs-a-person", 4, "returning'),
 ("an overwrite of a newer release by a put-back or rollback is not reported", '    if state == "overwrote": return "needs-a-person", 4, "the return', '    if False: return "needs-a-person", 4, "the return'),
 ("health is not checked after returning to the earlier version", '    if bad: return "needs-a-person", 4, "%s is live again', '    if False: return "needs-a-person", 4, "%s is live again'),
 ("an overwrite found in the deployment history is not recorded", 'if prior is not None and j is not None and j < i - 1: f["overwrote"]', 'if False: f["overwrote"]'),
 ("this run's promotion overwriting a newer release is not reported", '''        if state == "overwrote": rec["overwrote"] = f["overwrote"]; return done(''', '''        if False: rec["overwrote"] = f["overwrote"]; return done('''),
 ("a hand rollback need not say what the operator believes is live", 'if not expect_active: return done(', 'if False: return done('),
 ("a hand rollback goes ahead when production has moved since the operator looked", 'if expect_active not in (act.get("version"), act.get("deployment")): return done(', 'if False: return done('),
 ("the adapter trusts the list order instead of each deployment's time", 'return sorted(d, key=lambda x: x.get("created_on") or "", reverse=True) if all(x.get("created_on") for x in d) else d', 'return d'),
 ("ownership is decided by version instead of by this run's own deployment", '    act = cf.active() or {}; return act.get("deployment") == deployment, act', '    act = cf.active() or {}; return True, act'),
]
caught = 0; out = []
for why, a, b in M:
    d = tempfile.mkdtemp(prefix="mutd")
    for sub in ("tools", "tests", "worker"): shutil.copytree(os.path.join(SRC, sub), os.path.join(d, sub))
    p = os.path.join(d, "tools", "workerdeploy.py"); s = open(p).read()
    if s.count(a) != 1: out.append("NOT APPLIED  %s (%d matches)" % (why, s.count(a))); shutil.rmtree(d, ignore_errors=True); continue
    open(p, "w").write(s.replace(a, b))
    named, reported = [], True
    for suite in SUITES:
        r = subprocess.run([sys.executable, suite], cwd=d, capture_output=True, text=True, timeout=300)
        named += [l[5:90] for l in r.stdout.split("\n") if l.startswith("FAIL")]
        reported = reported and ("checks," in r.stdout and "Traceback" not in r.stderr)
    good = bool(named) and reported; caught += good
    out.append("%s  %s  ->  %d named, first: %s%s" % ("CAUGHT " if good else "MISSED ", why, len(named), named[0] if named else "-", "" if reported else "  [RUN CRASHED]"))
    shutil.rmtree(d, ignore_errors=True)
print("\n".join(out)); print("%d of %d planted faults caught by a named check" % (caught, len(M)))
sys.exit(0 if caught == len(M) else 1)
