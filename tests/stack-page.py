"""Item pages: Price by stack (Dec 2 2026). A crate's page says it sells one at a time and in stacks, each at its own
price, from sales only (asking prices stay with members). No table for one size, for sizes with no sales, or equips."""
import os, sys
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(R, "tools"))
import itempages as P, vault
bad = []
h = P.stack_html([[1, 195000, 14], [11, 63600, 2]])
if "One at a time" not in h or "195K" not in h or "14 sold" not in h: bad.append("single row: " + h)
if "Stack of 11" not in h or "700K" not in h or "63.6K" not in h or "only 2 sold" not in h: bad.append("stack row: " + h)
if P.stack_html([[1, 195000, 14]]) or P.stack_html(None) or P.stack_html([[1, 100, 5], [1, 100, 5]]): bad.append("a table for one size")
if P.stack_html([[1, 195000, 14], [11, 0, 0]]): bad.append("a size with no sales shown")
if "stk" not in vault.KEEP: bad.append("stk not in the public summary")
js = open(os.path.join(R, "assets", "board.js"), encoding="utf-8").read()
i = js.index("function stackSummary"); body = js[i:i + 1400]
if "hi < lo * 20" not in body: bad.append("a bundle logged as one (arrows at 300 each beside 0.4) would get a stack table")
if "g.asks" in body: bad.append("stackSummary reads asking prices; the public pages get sales only")
if bad: print("\n".join(bad)); sys.exit(1)
print("ok")
