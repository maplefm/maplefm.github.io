"""Planted faults for stream preservation: copies tools/ to a temp folder, changes one line of tools/streamvault.py at
a time, and runs tests/streamvault.py against the copy (STREAMVAULT_DIR). A fault counts as caught only when the check
named for it fails and nothing crashes (a traceback is not a catch). The unchanged copy must pass first."""
import os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = open(os.path.join(HERE, "tools", "streamvault.py")).read()
SUITE = "tests/streamvault.py"

# (what the fault does, the line as it is, the line with the fault, a check that must fail because of it)
FAULTS = [
    ("the checkpoint moves although a day was not saved whole",
     "    whole = not failed_days and all((index.get(d) or {}).get(\"sha1\") for d in days)",
     "    whole = True",
     "interrupted write: checkpoint not moved"),
    ("rows of different channels are one observation",
     "                    ident = hashlib.sha1(dump([by, src, r]).encode()).digest()",
     "                    ident = hashlib.sha1(dump([src, r]).encode()).digest()",
     "same row on two channels: two lines"),
    ("today's unfinished publishes are read",
     "    try: pubs = publishes(gitdir, after=after, before=utc_midnight(today))",
     "    try: pubs = publishes(gitdir, after=after, before=None)",
     "today's publishes wait for tomorrow"),
    ("a lost day is not rebuilt from history",
     "        if d >= today or ((index.get(d) or {}).get(\"sha1\") and d not in hurt): continue",
     "        continue",
     "missing copy: rebuilt from history in the same run"),
    ("a checkpoint missing from history silently starts over",
     "    except Gone:",
     "    except ZeroDivisionError:",
     "checkpoint not in history: reported, nothing read or written"),
    ("an unreadable checkpoint is read as a fresh start",
     "    st = json.loads(raw)                     # an unreadable checkpoint stops the run (never read as \"start over\")",
     "    st = json.loads(raw) if raw.startswith(b\"{\\\"\") else {\"schema\": SCHEMA, \"through\": None, \"commits\": 0, \"days\": {}}",
     "unreadable checkpoint: the run stops"),
    ("a late row is filed under the publish day, not its own day",
     "                    day = day_of(t) if isinstance(t, (int, float)) and 1.5e9 < t <= ct + 3600 else day_of(ct)",
     "                    day = day_of(ct)",
     "late publish: the late row is stored on its own day"),
    ("incomplete rows are dropped instead of kept",
     "                    if not (r.get(\"s\") and r.get(\"i\") and isinstance(r.get(\"p\"), (int, float))): x[\"bad\"] = \"incomplete\"",
     "                    if not (r.get(\"s\") and r.get(\"i\") and isinstance(r.get(\"p\"), (int, float))): continue",
     "incomplete row: kept and marked"),
    ("the streams copy uses the inbox sightings key",
     "    m.KEY_LABEL = b\"clubfm-stream-sightings-v1\"",
     "    m.KEY_LABEL = b\"clubfm-sightings-v1\"",
     "its own key: the inbox sightings key cannot open a streams copy"),
    ("the streams copy is written under the inbox sightings prefix",
     "PRE = \"archive/streams/\"",
     "PRE = \"archive/sightings/\"",
     "the inbox sightings store is untouched"),
    ("a changed read count makes a second listing",
     "        k = (x.get(\"h\"), x.get(\"src\"), day_of(r[\"t\"]) if isinstance(r.get(\"t\"), (int, float)) else None,",
     "        k = (x.get(\"h\"), x.get(\"src\"), r.get(\"c\"), day_of(r[\"t\"]) if isinstance(r.get(\"t\"), (int, float)) else None,",
     "records: 6 listings on Dec 19"),
    ("the rebuild message names the store problem away (problems hidden)",
     "    S.PROBLEMS_RAW((\"streams\" if layer == \"sightings\" else layer), day, what)",
     "    return",
     "missing copy: reported (this run exits 1)"),
]


def main():
    tmp = tempfile.mkdtemp(prefix="streamfaults-")
    try:
        tools = os.path.join(tmp, "tools")
        shutil.copytree(os.path.join(HERE, "tools"), tools, ignore=shutil.ignore_patterns("fonts", "__pycache__", "*.ttf", "*.woff*"))
        path = os.path.join(tools, "streamvault.py")
        env = dict(os.environ, STREAMVAULT_DIR=tools, PYTHONDONTWRITEBYTECODE="1")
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
            fails = sorted(set(re.findall(r"^FAIL (.+?)(?: \| |$)", out, re.M)))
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
