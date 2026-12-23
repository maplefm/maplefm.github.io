#!/usr/bin/env python3
"""Runs independent tests side by side, a few at a time, and prints each one's whole output in the order given.
Fails if any of them fails, is killed or can't start. Nothing is run twice and nothing is left out.
Run: python3 tests/together.py [-j 3] "node tests/a.cjs phone" "node tests/b.cjs" ..."""
import subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor

a = sys.argv[1:]; n = 3
if a[:1] == ["-j"]: n = int(a[1]); a = a[2:]
if not a: sys.exit("no tests given")


def run(c):
    t = time.time(); r = subprocess.run(c, shell=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")
    return r.returncode, r.stdout, time.time() - t


bad = []
with ThreadPoolExecutor(n) as ex:
    for c, (code, out, secs) in zip(a, ex.map(run, a)):
        print("== %s (%d s)\n%s" % (c, secs, out.rstrip()), flush=True)
        if code: bad.append("%s: exit %s" % (c, code))
print("\n".join(["FAILED"] + bad) if bad else "all %d passed" % len(a)); sys.exit(1 if bad else 0)
