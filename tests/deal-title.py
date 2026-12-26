#!/usr/bin/env python3
"""A Mega Deal's post title: the estimated profit first, then the item and its price. python3 tests/deal-title.py
Never more profit and never a lower price than the post itself says, only a long name is cut, and the post's first money
line calls the profit an estimate before fees."""
import os, random, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import discord as D
fails = []
def ok(name, cond, got=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else f"  {got}"))
    if not cond: fails.append(name)
def back(s): return float(s[:-1]) * {"B": 1e9, "M": 1e6, "K": 1e3}[s[-1]] if s[-1] in "BMK" else float(s)

T = D.deal_title
ok("one item", T("Blade of Harmony", 3200000, 1, 1265000) == "+1.26M est. profit · Blade of Harmony · 3.2M", T("Blade of Harmony", 3200000, 1, 1265000))
ok("a stack says each and how many", T("Stirge Wing", 864, 40, 25100) == "+25.1K est. profit · Stirge Wing · 864 each ×40", T("Stirge Wing", 864, 40, 25100))
ok("the smallest deal that posts", T("Pan Lid", 9999, 1, 10000) == "+10K est. profit · Pan Lid · 10K", T("Pan Lid", 9999, 1, 10000))
for n, down, up in ((950, "950", "950"), (999, "999", "999"), (1000, "1K", "1K"), (1001, "1K", "1.01K"), (99999, "99.9K", "100K"), (999999, "999K", "1M"), (999001, "999K", "1M"),
                    (999000, "999K", "999K"), (1000000, "1M", "1M"), (9999999, "9.99M", "10M"), (229445, "229K", "230K"), (41500000, "41.5M", "41.5M"), (999000000, "999M", "999M"), (999000001, "999M", "1B"), (1000000000, "1B", "1B"), (1250000000, "1.25B", "1.25B"), (2147483647, "2.14B", "2.15B")):
    ok(f"{n:,} as {down} and {up}", (D.short(n), D.short(n, True)) == (down, up), (D.short(n), D.short(n, True)))
rnd = random.Random(7); bad = []
for _ in range(200000):
    n = int(10 ** rnd.uniform(0, 9.4)); a, b = back(D.short(n)), back(D.short(n, True))
    if a > n + 1e-3 or b < n - 1e-3 or n - a > n * .011 or b - n > n * .011: bad.append((n, a, b))
ok("200,000 amounts: profit never above, price never below, both within 1.1%", not bad, bad[:3])
t = T("x" * 300, 2147483647, 1000, 2147483647)
ok("a very long name is cut, the profit and the price stay", len(t) <= D.DEAL_TITLE and t.startswith("+2.14B est. profit · x") and t.endswith("… · 2.15B each ×1000"), t)
ok("no name", T(None, 5, 1, 5) == "+5 est. profit · ? · 5", T(None, 5, 1, 5))
src = open(D.__file__, encoding="utf-8").read()
ok("the deal post uses it, and says before fees", "thread=deal_title(" in src and "Est. profit before fees **" in src and "to flip" not in src)
print("ALL PASS" if not fails else f"{len(fails)} FAILED"); sys.exit(1 if fails else 0)
