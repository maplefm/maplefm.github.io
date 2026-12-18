"""The live pump rides out a GitHub blip (Dec 18 2026). Runs the pump's Loop and Start-the-next-run steps from the
workflow file in a sandbox with fake git, gh and clock (tests/wfshim.py): no network, no tokens.
   python3 tests/pump-loop.py [path/to/pump.yml]
Prints "ok   <name>" or "FAIL <name>: why" per scenario; a scenario that cannot run prints "CRASH <name>"."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wfshim

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WF = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, ".github", "workflows", "pump.yml")
EX = {"github.repository": "example/site", "github.token": "x"}


def loop(plan):
    return wfshim.run(wfshim.expand(wfshim.step(WF, "pump", "Loop"), EX), plan, env={"ARCHIVE_TOKEN": "synthetic", "INBOX_PULL_KEY": "synthetic"})


def nextrun(plan, outcome, failed_runs="0"):
    d = wfshim.sandbox()
    open(d + "/pumpruns", "w").write(failed_runs + "\n")
    return wfshim.run(wfshim.expand(wfshim.step(WF, "pump", "Start the next run"), dict(EX, **{"steps.loop.outcome": outcome})), plan, sandbox_dir=d)


passes = lambda log: sum(1 for l in log if l.startswith("python3 ") and "inbox.py" in l)
sleeps = lambda log: [int(l.split()[1]) for l in log if l.startswith("sleep ")]
dispatches = lambda log: sum(1 for l in log if l.startswith("gh workflow run pump.yml"))


def t_blip():
    rc, out, log, _ = loop("pubfetch:3\n")
    assert rc == 0, f"run ended with {rc} on one failed fetch"
    assert passes(log) >= 20, f"only {passes(log)} passes"
    assert "pass skipped (1 in a row)" in out, "skip not logged"

def t_arch_blip():
    rc, out, log, _ = loop("archfetch:5\n")
    assert rc == 0, f"run ended with {rc} on one failed archive fetch"
    assert "pass skipped" in out, "skip not logged"

def t_gives_up():
    rc, out, log, _ = loop("pubfetch:all\n")
    assert rc != 0, "a pump that cannot fetch for 10 passes kept running"
    assert "10 passes in a row" in out, "no reason given"
    assert passes(log) == 0, "a pass ran on stale data"
    n = sum(1 for l in log if l.startswith("git -C") and " fetch " in l)
    assert n == 10, f"gave up after {n} fetches, want 10"

def t_counter_resets():
    # nine failures, a good pass, nine more: never ten in a row, so the run lives
    rc, out, log, _ = loop("pubfetch:" + ",".join(str(i) for i in list(range(2, 11)) + list(range(12, 21))) + "\n")
    assert rc == 0, f"ended with {rc}: the skip count did not reset after a good pass"
    assert "pass skipped (9 in a row)" in out and "(10 in a row)" not in out, "count wrong"

def t_setup_fetch_retry():
    rc, out, log, _ = loop("setupfetch:1,2\n")
    assert rc == 0 and passes(log) > 0, f"set-up fetch blip ended the run ({rc})"
    assert sleeps(log)[:2] == [15, 30], f"set-up waits {sleeps(log)[:2]}"

def t_setup_clone_retry():
    rc, out, log, _ = loop("clone:1\n")
    assert rc == 0 and passes(log) > 0, f"clone blip ended the run ({rc})"

def t_setup_gives_up():
    rc, out, log, _ = loop("setupfetch:all\n")
    assert rc != 0, "set-up that never works reported success"
    n = sum(1 for l in log if l.startswith("git fetch -q origin main"))
    assert n == 5, f"{n} set-up tries, want 5"

def t_next_normal():
    rc, out, log, _ = nextrun("", "success")
    assert rc == 0 and dispatches(log) == 1, f"rc {rc}, {dispatches(log)} starts"
    assert sleeps(log) == [], f"a finished run waited {sleeps(log)}"

def t_next_backoff():
    rc, out, log, _ = nextrun("", "failure", "3")
    assert rc == 0 and dispatches(log) == 1, f"rc {rc}, {dispatches(log)} starts"
    assert sleeps(log) == [240], f"waited {sleeps(log)}, want [240] after 3 failed runs"

def t_next_backoff_cap():
    rc, out, log, _ = nextrun("", "failure", "6")
    assert sleeps(log) == [600], f"waited {sleeps(log)}, want the 600 s cap"

def t_next_first_failure():
    rc, out, log, _ = nextrun("", "skipped", "0")
    assert sleeps(log) == [30], f"waited {sleeps(log)}, want [30] when checkout failed"

def t_next_api_down():
    rc, out, log, _ = nextrun("pumpruns:all\n", "failure")
    assert sleeps(log) == [240], f"waited {sleeps(log)}, want [240] when GitHub can't say"
    assert rc == 0 and dispatches(log) == 1

def t_next_retry():
    rc, out, log, _ = nextrun("dispatch:1,2\n", "success")
    assert rc == 0, f"two failed starts ended the step ({rc})"
    assert dispatches(log) == 3, f"{dispatches(log)} tries"

def t_next_down():
    rc, out, log, _ = nextrun("dispatch:all\n", "success")
    assert rc != 0, "never started the next run but reported success"
    assert dispatches(log) == 5, f"{dispatches(log)} tries, want 5"


TESTS = [("loop-survives-one-fetch-blip", t_blip), ("loop-survives-archive-fetch-blip", t_arch_blip),
         ("loop-gives-up-after-10-failed-fetches", t_gives_up), ("loop-skip-count-resets", t_counter_resets),
         ("setup-fetch-retries", t_setup_fetch_retry), ("setup-clone-retries", t_setup_clone_retry),
         ("setup-gives-up-after-5", t_setup_gives_up), ("next-run-after-full-run-no-wait", t_next_normal),
         ("next-run-backs-off-after-failures", t_next_backoff), ("next-run-backoff-capped", t_next_backoff_cap),
         ("next-run-waits-after-checkout-failure", t_next_first_failure), ("next-run-waits-when-api-down", t_next_api_down),
         ("next-run-start-retried", t_next_retry), ("next-run-start-gives-up-after-5", t_next_down)]
fails = 0
for name, f in TESTS:
    try:
        f(); print("ok   " + name)
    except AssertionError as e:
        print(f"FAIL {name}: {e}"); fails += 1
    except Exception as e:
        print(f"CRASH {name}: {type(e).__name__}: {e}"); fails += 1
sys.exit(1 if fails else 0)
