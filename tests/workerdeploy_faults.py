"""Plants one fault at a time in a copy of the deploy tool and shows which named check catches it.
   python3 tests/workerdeploy_faults.py
A fault counts as caught only when a named check reports FAIL and the suite still finished and printed its count.
A crashed run is reported as RUN CRASHED and does not count. Faults 1 to 22 are the Dec 16 set, re-pointed at the
current code where a line changed; then the Dec 18 ownership and recovery set; then the cycle 2 set (no automatic
put-back, unclear answers, deployment identity, split production, the quiet window, evidence)."""
import os, shutil, subprocess, sys, tempfile
SRC = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SUITES = ["tests/workerdeploy.py", "tests/workerdeploy_races.py", "tests/workerdeploy_safety.py"]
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
 ("another deploy during the run is not noticed", '''if look.get("deployment") != prior or look.get("split"): return done("abandoned"''', '''if False: return done("abandoned"'''),
 ("main moving during the run is not noticed", '''if git.main_head() != commit: return done("abandoned"''', '''if False: return done("abandoned"'''),
 ("an automatic put-back is made after failed checks (cycle 2: it must not be)", 'return done("needs-a-person", 4, "the new version failed its checks and is still live.', 'cf.promote(prev, note(PUT_BACK, None, run)) if prev else None; return done("put-back", 3, "the new version failed its checks and is still live.'),
 ("settings changing during the deploy is not noticed", 'if now != before: bad.append(', 'if False: bad.append('),
 ("the upload asks to keep none of production's settings", '"keep_bindings": exp["keep_kinds"]', '"keep_bindings": []'),
 ("the adapter will call another server's address", '''if ".." in path or not (path == "/scripts" or path == own or path.startswith(own + "/")): raise Refuse(''', '''if False: raise Refuse('''),
 ("rollback accepts any version", 'if to not in verified_versions(hist): return done(', 'if False: return done('),
 ("a version taken back counts as verified", 'if commit_of(h["message"]) and not nxt.startswith((PUT_BACK, ROLLED)): good.add(h["version"])', 'if commit_of(h["message"]): good.add(h["version"])'),
 ("a missing imported module is not noticed", 'if imp not in modules: out.append(("missing-module"', 'if False: out.append(("missing-module"'),
 ("an ignored or unclear promotion is reported as 'production unchanged'", 'return done("needs-a-person", 4, "the promotion %s and was not visible', 'return done("interrupted", 2, "production unchanged: the promotion %s and was not visible'),
 ("the running commit record is not required", 'if act and not was and not first_run: R.append(', 'if False: R.append('),
 # ---- Dec 18: ownership and verified recovery (re-pointed at the cycle 2 code) ----
 ("no ownership read after each health round (success claimed for someone else's release)", 'if not ok_after: rec["superseded_by"]', 'if False: rec["superseded_by"]'),
 ("a rollback the provider accepted but did not do is believed", 'return done("needs-a-person", 4, "returning to %s %s but is not visible', 'return done("rolled-back", 0, "returning to %s %s but is not visible'),
 ("an overwrite of a newer release by a hand rollback is not reported", 'if state == "overwrote":\n            rec["overwrote"] = f["overwrote"]\n            return done("needs-a-person", 4, "the return', 'if False:\n            rec["overwrote"] = f["overwrote"]\n            return done("needs-a-person", 4, "the return'),
 ("health is not checked after returning to the earlier version", 'if bad: return done("needs-a-person", 4, "%s is live again', 'if False: return done("needs-a-person", 4, "%s is live again'),
 ("an overwrite found in the deployment history is not recorded", 'if prior is not None and j is not None and j < i - 1: f["overwrote"]', 'if False: f["overwrote"]'),
 ("this run's promotion overwriting a newer release is not reported", 'if state == "overwrote":\n            rec["overwrote"] = f["overwrote"]\n            return done("needs-a-person", 4, "this run', 'if False:\n            rec["overwrote"] = f["overwrote"]\n            return done("needs-a-person", 4, "this run'),
 ("a hand rollback need not say what the operator believes is live", 'if not expect_active: return done(', 'if False: return done('),
 ("a hand rollback goes ahead when production has moved since the operator looked", 'if expect_active != act.get("deployment"):', 'if False:'),
 ("the adapter trusts the list order instead of each deployment's time", 'return sorted(d, key=lambda x: x.get("created_on") or "", reverse=True) if all(x.get("created_on") for x in d) else d', 'return d'),
 ("ownership is decided without this run's own deployment id", '    act = cf.active() or {}; return act.get("deployment") == deployment and not act.get("split"), act', '    act = cf.active() or {}; return True, act'),
 # ---- cycle 2 ----
 ("production is not read again after an unclear answer", 'for attempt in range(1 + (SETTLE_TRIES if unclear else 0)):', 'for attempt in range(1):'),
 ("a definite 4xx refusal is treated as an unclear answer", 'except Rejected as e: return None, "rejected:"', 'except Rejected as e: return None, "unclear:"'),
 ("a deploy answer naming another deployment is believed", 'if rid and rid != mine:\n            return done("needs-a-person", 4, "the provider\'s answer named deployment %s, but production shows this run\'s', 'if False:\n            return done("needs-a-person", 4, "the provider\'s answer named deployment %s, but production shows this run\'s'),
 ("a hand rollback accepts the live VERSION instead of the deployment", 'if expect_active != act.get("deployment"):', 'if expect_active not in (act.get("deployment"), act.get("version")):'),
 ("a hand rollback goes ahead while production is split", 'if act.get("split"): return done("refused", 2, "production is split', 'if False: return done("refused", 2, "production is split'),
 ("a deploy goes ahead while production is split", 'if act and (act.get("split") or not act.get("version")): R.append(("split-deployment"', 'if False: R.append(("split-deployment"'),
 ("the quiet window after someone else's deployment is ignored", 'if act and not ours(act.get("message")) and age is not None and age < QUIET_S:', 'if False:'),
 ("a rollback to the version already live is allowed", 'if to == act.get("version"): return done(', 'if False: return done('),
 ("the earlier verified version is not handed to the owner", 'rec["earlier_verified"] = describe(before) if prev else None', 'rec["earlier_verified"] = None'),
 ("the evidence of an overwritten deployment is reduced to its id", 'f["overwrote"] = [describe(h) for h in hist[j + 1:i]]', 'f["overwrote"] = [h.get("deployment") for h in hist[j + 1:i]]'),
]
caught = 0; out = []
for why, a, b in M:
    d = tempfile.mkdtemp(prefix="mutd")
    for sub in ("tools", "tests", "worker"):
        if os.path.isdir(os.path.join(SRC, sub)): shutil.copytree(os.path.join(SRC, sub), os.path.join(d, sub))   # worker/ is absent in the standalone package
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
