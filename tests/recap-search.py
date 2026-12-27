#!/usr/bin/env python3
"""Every weekly recap has the site's one search box (the header holds it twice: in its row on phones, under it on computers, never both at once), the script behind it, and no second search.

Older recaps kept the search of the week they were made: no suggestions while typing. Run: python3 tests/recap-search.py"""
import glob, os, sys
ROOT = os.environ.get("ROOT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
pages, bad = sorted(glob.glob(os.path.join(ROOT, "recap", "20*", "index.html"))), []
for p in pages:
    s = open(p, encoding="utf-8").read(); week = os.path.basename(os.path.dirname(p))
    for name, n, want in (("search box", s.count("data-ssform"), 2 if "sn-one" in s else 1), ("search script", s.count("/assets/sitesearch.js"), 1), ("second search", s.count("sn-site"), 0), ("old search", s.count('name="q"'), 0)):
        if n != want: bad.append(f"{week}: {name} {n}, expected {want}")
print("\n".join(bad) if bad else f"{len(pages)} recaps, one working search on each"); sys.exit(1 if bad or not pages else 0)
