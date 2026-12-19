"""Defect regression register check (Cycle 7, owner section 11: every independently found defect stays guarded).

python3 check-defects.py DEFECTS.json CHECKOUT_DIR

For each defect marked "guarded on main", the guarding test must exist in the checkout AND be named in some
.github/workflows/*.yml (so it really runs). Prints counts by status and every problem. Exit 1 on any problem, else 0.
Plain Python, no network.
"""
import sys, os, json, glob, collections

def main():
    if len(sys.argv) != 3:
        print(__doc__); sys.exit(2)
    defects = json.load(open(sys.argv[1])); root = sys.argv[2]
    wf = ""
    for f in glob.glob(os.path.join(root, ".github", "workflows", "*.yml")):
        wf += open(f, encoding="utf-8").read() + "\n"
    if not wf:
        print("no workflow files found under", root, ": could not run"); sys.exit(2)
    counts = collections.Counter(d["status"] for d in defects)
    problems = []
    for d in defects:
        if d["status"] != "guarded on main":
            continue
        t = d.get("test")
        if not t:
            problems.append("%s: marked guarded on main but names no test" % d["id"]); continue
        if not os.path.exists(os.path.join(root, t)):
            problems.append("%s: test %s missing from the checkout" % (d["id"], t)); continue
        if t not in wf:
            problems.append("%s: test %s exists but no workflow runs it" % (d["id"], t))
    print("defects registered:", len(defects))
    for s, n in sorted(counts.items()):
        print("  %-28s %d" % (s, n))
    for d in defects:
        if d["status"] == "no test yet":
            print("  no test yet:", d["id"], "-", d["description"][:110])
    for p in problems:
        print("PROBLEM", p)
    print("RESULT:", "ok" if not problems else "%d problem(s)" % len(problems))
    sys.exit(1 if problems else 0)

if __name__ == "__main__":
    main()
