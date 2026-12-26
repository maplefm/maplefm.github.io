"""Daily check after the market report: did a past day's saved sales drop?

python3 tools/reportdays.py STORE_BEFORE STORE_AFTER
tools/report.py replaces a saved day only with one that counts at least as many sales, so a saved day must never lose
sales and never disappear. One exception: a day saved before stream rows were placed by world, worked out again for the
first time under that rule, may fall by up to the rows it left out (report-store "swLeft"); it is printed, not a problem.
Prints each problem and exits 1, so the report job shows red; exits 0 when every saved day is as it should be.
Nothing is changed."""
import sys, json

def problems(before, after, note=print):
    tb, ta = (before or {}).get("tot") or {}, (after or {}).get("tot") or {}
    first = {d: n for d, n in ((after or {}).get("swLeft") or {}).items() if d not in ((before or {}).get("sw") or {})}
    out = []
    for d in sorted(tb):
        b, a = tb[d], ta.get(d)
        if not isinstance(b, dict): continue
        if not isinstance(a, dict):
            out.append("%s: saved day is gone" % d)
        elif (a.get("sales") or 0) < (b.get("sales") or 0):
            if d in first and (b.get("sales") or 0) - (a.get("sales") or 0) <= first[d]:
                note("market report days: %s worked out again without other worlds' stream rows: %s to %s sales" % (d, b.get("sales"), a.get("sales")))
                continue
            out.append("%s: sales fell from %s to %s" % (d, b.get("sales"), a.get("sales")))
    return out

if __name__ == "__main__":
    def load(p):
        try: return json.load(open(p, encoding="utf-8"))
        except Exception: return {}
    found = problems(load(sys.argv[1]), load(sys.argv[2]))
    for p in found: print("market report days:", p)
    if not found: print("market report days: every saved day is as it should be")
    sys.exit(1 if found else 0)
