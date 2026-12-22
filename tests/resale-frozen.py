"""The resale evaluation window is untouched (owner, Dec 22 2026, section 12C: "Preserve the untouched evaluation period").

Thread 07's final evaluation (tools/resalewatch.json "final_eval", FINAL-SPEC-v1 + amendment 1) scores the deal days of
Dec 23 2026 to Jan 5 2027 after Jan 9. Every deals file sealed in that window carries the code hash of the two files that
compute predictions and scores, and the final_eval and deals settings. If either changes inside the window, the
evaluation reports "window ended". This check makes that a failed check BEFORE such a change merges, not a surprise
after Jan 9.

Until score_after has passed, it fails when:
  - the code hash of tools/resalewatch.py + tools/resaledeals.py differs from the one the window runs on, or
  - the final_eval or deals settings differ.
A change that truly has to land inside the window (amendment 1 point 3: a storage, locking or alerting fix, with a
replay showing every sealed number byte-identical) updates the two hashes below in the same pull request, so the
change is deliberate and visible in review. After score_after the check passes by itself.
Run: python3 tests/resale-frozen.py
"""
import datetime, hashlib, json, os, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
os.environ.setdefault("INBOX_KEY", "synthetic-test-key")
import resalewatch as rw  # noqa: E402

# The code and settings the window runs on: main cb81e563b8 (PR 1045, switched on Dec 22 2026 09:57Z).
FROZEN_CODE = "a403ea869b5caeac328e221f3c59b86d22f064a136104228a3ba38c6833c4bd1"
FROZEN_SETTINGS = "0202533c1bdaacdcb6bc31bd4e6f15c5292c3531b53a7cf5b317c5b93d31bf9b"


def settings_sha(cfg):
    return hashlib.sha256((json.dumps(cfg.get("final_eval"), sort_keys=True) + json.dumps(cfg.get("deals"), sort_keys=True)).encode()).hexdigest()


def check(code, settings, cfg, now):
    """problems (empty = fine)"""
    F = cfg.get("final_eval") or {}
    if not F.get("score_after"): return ["tools/resalewatch.json has no final_eval.score_after"]
    end = datetime.datetime.fromisoformat(F["score_after"].replace("Z", "+00:00")).timestamp()
    if now >= end: return []
    out = []
    if code != FROZEN_CODE:
        out.append("tools/resalewatch.py or tools/resaledeals.py changed inside the frozen resale evaluation (until %s). "
                   "That ends thread 07's window. Only a fix allowed by amendment 1 point 3, with a byte-identical replay, may "
                   "land; then update FROZEN_CODE in this file in the same pull request." % F["score_after"])
    if settings != FROZEN_SETTINGS:
        out.append("the final_eval or deals settings in tools/resalewatch.json changed inside the frozen resale evaluation "
                   "(until %s). That ends thread 07's window." % F["score_after"])
    return out


if __name__ == "__main__":
    cfg = rw.load_config()
    bad = 0
    def ok(name, cond):
        global bad
        print(("  ok   " if cond else "  FAIL ") + name)
        bad += not cond
    # the check itself, on made-up values, so it can be trusted to fail
    before = datetime.datetime(2027, 1, 1, tzinfo=datetime.timezone.utc).timestamp()
    after = datetime.datetime(2027, 1, 9, 0, 0, 1, tzinfo=datetime.timezone.utc).timestamp()
    F = {"final_eval": {"score_after": "2027-01-09T00:00:00Z"}, "deals": {}}
    ok("a changed code hash inside the window is refused", len(check("0" * 64, FROZEN_SETTINGS, F, before)) == 1)
    ok("changed settings inside the window are refused", len(check(FROZEN_CODE, "0" * 64, F, before)) == 1)
    ok("after score_after any change passes", check("0" * 64, "0" * 64, F, after) == [])
    ok("a missing score_after is a problem, never a pass", check(FROZEN_CODE, FROZEN_SETTINGS, {}, before) != [])
    # the real files
    probs = check(rw.code_sha(), settings_sha(cfg), cfg, time.time())
    for p in probs: print("  " + p)
    ok("the resale code and settings are the ones the evaluation window runs on", not probs)
    print("%d failures" % bad)
    sys.exit(1 if bad else 0)
