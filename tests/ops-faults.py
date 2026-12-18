"""Planted faults for the Dec 18 2026 reliability fixes: each fault is put into a copy of the file, the named test must
fail on it with a FAIL line (an assertion), and no scenario may CRASH. A crash is not a caught fault.
   python3 tests/ops-faults.py"""
import os, shutil, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WD, PUMP, IP = "tools/watchdog.py", ".github/workflows/pump.yml", ".github/workflows/itempages.yml"
T = {WD: "tests/watchdog-fresh.py", PUMP: "tests/pump-loop.py", IP: "tests/itempages-merge.py"}
FAULTS = [
    # name, file, text, replacement, the test that must catch it
    ("W1 quiet scanners blamed even when the pump stopped", WD, "pump_age < pump_limit:", "pump_age < 10 ** 9:", "pump-stopped-gets-restarted"),
    ("W2 stale prices shown green while the pump runs", WD, 'return False, base + f"; the pump is running', 'return True, base + f"; the pump is running', "dec17-replay-quiet-scanners"),
    ("W3 pump restarted while one is running", WD, 'if not fresh and not running("Live pump"):', "if not fresh:", "dec17-replay-quiet-scanners"),
    ("W4 any commit counted as the pump publishing", WD, 'if m.startswith("Live pump") or m.startswith("Pump:"):', "if True:", "newest-commit-not-the-pump"),
    ("W5 freshness limit off by one", WD, "if sig_age < limit:", "if sig_age <= limit + 1:", "at-45-is-red"),
    ("P1 skip count never resets", PUMP, "            skipped=0\n            git reset", "            git reset", "loop-skip-count-resets"),
    ("P2 a failed fetch ends the run again", PUMP, "              sleep 30; continue", "              sleep 30; exit 1", "loop-survives-one-fetch-blip"),
    ("P3 a pump that cannot fetch never gives up", PUMP, "[ $skipped -ge 10 ]", "[ $skipped -ge 100000 ]", "loop-gives-up-after-10-failed-fetches"),
    ("P4 no wait after a failed run", PUMP, 'echo "this run ended early; waiting $w s before the next"; sleep $w', 'echo "this run ended early"', "next-run-backs-off-after-failures"),
    ("P5 wait not capped", PUMP, "[ $w -gt 600 ] && w=600", "true", "next-run-backoff-capped"),
    ("P6 next-run start not retried", PUMP, "gh workflow run pump.yml --ref main -R ${{ github.repository }} && exit 0", "gh workflow run pump.yml --ref main -R ${{ github.repository }}; exit $?", "next-run-start-retried"),
    ("I1 static-price check dropped", IP, "          python3 tests/static-price.py /tmp/summary.json .\n", "", "static-price-failure-stops-merge"),
    ("I2 sitefacts result ignored", IP, "python3 tests/sitefacts.py . /tmp/itemguide.json /tmp/world.json; fi", "python3 tests/sitefacts.py . /tmp/itemguide.json /tmp/world.json || true; fi", "sitefacts-failure-stops-merge"),
    ("I3 page-count bar lowered", IP, '-gt 500 ||', '-gt 50 ||', "too-few-item-pages-stops-merge"),
    ("I4 Zenith check run without a Zenith copy", IP, """if grep -q '"rows"' /tmp/summary-zenith.json; then python3 tests/worldhub.py /tmp/summary.json /tmp/summary-zenith.json .; fi""", "python3 tests/worldhub.py /tmp/summary.json /tmp/summary-zenith.json .", "no-zenith-copy-still-merges-windia"),
]
caught = 0
for name, f, a, b, want in FAULTS:
    src = open(os.path.join(ROOT, f)).read()
    if src.count(a) != 1:
        print(f"NOT PLANTED {name}: text found {src.count(a)} times"); continue
    d = tempfile.mkdtemp(); tgt = os.path.join(d, os.path.basename(f))
    open(tgt, "w").write(src.replace(a, b))
    p = subprocess.run([sys.executable, os.path.join(ROOT, T[f]), tgt], capture_output=True, text=True, timeout=300)
    lines = p.stdout.splitlines()
    crash = [l for l in lines if l.startswith("CRASH")]
    hit = any(l.startswith("FAIL " + want + ":") for l in lines)
    if p.returncode != 0 and hit and not crash:
        caught += 1; print(f"caught   {name}  <- {want}")
    else:
        print(f"MISSED   {name}: exit {p.returncode}, {'crash: ' + crash[0] if crash else 'named test did not fail'}")
    shutil.rmtree(d, ignore_errors=True)
print(f"{caught} of {len(FAULTS)} planted faults caught by the named test")
sys.exit(0 if caught == len(FAULTS) else 1)
