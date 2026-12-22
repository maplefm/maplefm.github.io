"""Independent review tied to the exact version (owner decision CF-050, Dec 22 2026: option A, development only).

NOT ACTIVE. Nothing runs this on pull requests yet; it comes back to the owner before it is switched on.

What it enforces, once switched on:
  1. A pull request needs a review RECORD whose fingerprint matches the pull request as it is now. A label, a comment
     or a line in the pull request's description is never read, so none of them can stand in for a review.
  2. The fingerprint covers exactly what the pull request changes: every changed path and the content it has at the
     head (sha256 over "path<TAB>blob" lines, "-" for a deleted file). Any later change to a reviewed file, a file
     added or dropped, a file's mode changed (chmod +x), or a merge of main that touches one of those files gives a new
     fingerprint, so the old review no longer counts. A merge of main that touches none of them keeps the review of the
     change, but what is released is the whole merged version: until the exact version has passing automated tests and
     a second look of its own (thread 02's review, Dec 22), the gate says "main moved since the review".
  3. Each record says what kind of check it is, and the kinds are never mixed up:
       automated-tests            the checks GitHub ran (never enough on its own)
       ai-review                  a review by an AI session that did not build the change (never enough on its own)
       independent-engineering    a review by a reviewer who did not build the change, with its evidence
       human-usability            a person used it (needed only where the pull request is marked visitor-facing)
     The gate passes only with an independent-engineering record ("pass"), and, for a visitor-facing change, a
     human-usability record too. Its report lists every kind found, so nobody reads an AI review as a human one.
  4. The reviewer must not be the builder: the record names both, and they must differ however they are spelled
     ("Thread 02", "thread 2"). Each record also says whether an AI or a person did it, and the report always prints it.

What it cannot prove (stated to the owner): every Claude thread and the owner's own automation use the same GitHub
account, so a record shows that a review was recorded for this exact version, not who wrote it. Only a second
identity (option B) or the owner's own review (option C) would prove that inside GitHub.

  python3 tools/reviewgate.py fingerprint REPO_DIR BASE HEAD
  python3 tools/reviewgate.py record STORE --pr N --repo-dir D --base B --head H --kind K --builder T --reviewer R
                                     --reviewer-type ai|person --verdict pass|changes --evidence PATH-OR-URL [--visitor-facing]
  python3 tools/reviewgate.py check STORE --pr N --repo-dir D --base B --head H --ai-counts yes|no [--visitor-facing]

Every record says whether an AI or a person did it, and every report prints it. Whether an AI's independent engineering
review is enough (for routine repairs, say) is the owner's policy, passed as --ai-counts; there is no default. A usability
test is always a person's. HEAD must be the pull request's own head commit, not GitHub's test merge.
Every record, an automated-tests one too, names the thread that BUILT the change as --builder (for test results the
reviewer is e.g. "GitHub Actions"); a record whose builder is missing or equals its reviewer is refused.

STORE is a folder of records, <pr>/<fingerprint>-<kind>.json. Where the records will live once active (a branch of
the private archive, written only by the reviewing thread) is part of what comes back to the owner.
"""
import argparse, datetime, hashlib, json, os, re, subprocess, sys

KINDS = ("automated-tests", "ai-review", "independent-engineering", "human-usability")


def git(d, *a):
    return subprocess.run(["git", "-C", d] + list(a), check=True, capture_output=True, text=True).stdout


def changed(d, base, head):
    """[(path, blob or '-')] for every path the pull request changes, against where it left base."""
    mb = git(d, "merge-base", base, head).strip()
    paths = sorted(set(p for p in git(d, "diff", "--name-only", "--no-renames", mb, head).split("\n") if p))
    out = []
    for p in paths:
        ls = git(d, "ls-tree", head, "--", p).strip()   # "<mode> blob <sha>\t<path>"; a mode change (chmod +x) is a change
        out.append((p, "%s %s" % (ls.split()[0], ls.split()[2]) if ls else "-"))
    return out


def who(name):
    """One spelling per reviewer: case, spaces and leading zeros don't make two people ("Thread 02" = "thread 2")."""
    n = re.sub(r"\s+", " ", str(name or "").strip().lower())
    return re.sub(r"\b0+(\d)", r"\1", n)


def tree(d, head):
    return git(d, "rev-parse", head + "^{tree}").strip()


def fingerprint(d, base, head):
    files = changed(d, base, head)
    h = hashlib.sha256("".join("%s\t%s\n" % f for f in files).encode()).hexdigest()
    return h, files


def record(store, pr, d, base, head, kind, builder, reviewer, verdict, evidence, visitor, reviewer_type):
    if kind not in KINDS: raise SystemExit("kind must be one of " + ", ".join(KINDS))
    if reviewer_type not in ("ai", "person"): raise SystemExit("reviewer type must be ai or person")
    if kind == "human-usability" and reviewer_type != "person": raise SystemExit("a usability test is done by a person")
    if verdict not in ("pass", "changes"): raise SystemExit("verdict must be pass or changes")
    if not builder or not reviewer: raise SystemExit("a record names who built the change and who reviewed it")
    fp, files = fingerprint(d, base, head)
    rec = {"pr": int(pr), "head": git(d, "rev-parse", head).strip(), "tree": tree(d, head), "fingerprint": fp, "files": [list(f) for f in files],
           "kind": kind, "builder": builder, "reviewer": reviewer, "reviewer_type": reviewer_type, "verdict": verdict, "evidence": evidence,
           "visitor_facing": bool(visitor), "at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    os.makedirs(os.path.join(store, str(pr)), exist_ok=True)
    # one file per record: two reviews of the same kind for one version never overwrite each other
    path = os.path.join(store, str(pr), "%s-%s-%s-%s.json" % (fp[:16], kind, re.sub(r"[^a-z0-9]+", "-", who(reviewer)), rec["at"].replace(":", "")))
    n = 2
    while os.path.exists(path): path = re.sub(r"(-\d+)?\.json$", "-%d.json" % n, path); n += 1
    with open(path, "w") as f: json.dump(rec, f, indent=1, sort_keys=True)
    return path, rec


def check(store, pr, d, base, head, visitor, ai_counts):
    """(ok, lines). Counts: an independent-engineering pass on this change by someone other than the builder (by an AI
    only if the owner's policy ai_counts says so), plus a person's usability test for a visitor-facing change. If main has
    moved since that review (same change, different whole version), the exact version also needs passing automated
    tests and a second look, of any kind, by someone other than the builder: what is released is the whole version."""
    fp, files = fingerprint(d, base, head)
    now = tree(d, head)
    lines, found, stale = [], {}, []
    folder = os.path.join(store, str(pr))
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        try: rec = json.load(open(os.path.join(folder, name)))
        except (OSError, ValueError): lines.append("unreadable record: %s" % name); continue
        if rec.get("pr") != int(pr): lines.append("record for another pull request: %s" % name); continue
        if rec.get("fingerprint") != fp: stale.append(rec); continue
        if rec.get("kind") not in KINDS: lines.append("record of an unknown kind: %s" % name); continue
        if rec.get("reviewer_type") not in ("ai", "person"): lines.append("%s by %s does not say whether an AI or a person did it" % (rec["kind"], rec.get("reviewer"))); continue
        if rec["kind"] == "human-usability" and rec["reviewer_type"] != "person": lines.append("a usability test by an AI is not a usability test"); continue
        if not who(rec.get("builder")) or who(rec.get("builder")) == who(rec.get("reviewer")):
            lines.append("%s by %s does not count: the reviewer built the change" % (rec["kind"], rec.get("reviewer"))); continue
        if rec.get("verdict") != "pass":
            lines.append("%s by %s asks for changes" % (rec["kind"], rec.get("reviewer"))); continue
        found.setdefault(rec["kind"], []).append(rec)
    tag = lambda r: "%s, %s%s" % (r["reviewer"], "AI" if r["reviewer_type"] == "ai" else "a person", "" if r.get("tree") == now else ", before main moved")
    for k in KINDS:
        if k in found: lines.append("%-24s %s" % (k, "; ".join("%s (%s)" % (tag(r), r["evidence"]) for r in found[k])))
    for r in stale:
        lines.append("no longer counts: %s by %s was for %s; reviewed files changed since" % (r.get("kind"), r.get("reviewer"), str(r.get("head"))[:10]))
    missing = []
    eng = [r for r in found.get("independent-engineering", []) if ai_counts or r["reviewer_type"] == "person"]
    if not eng: missing.append("independent-engineering" + ("" if ai_counts or not found.get("independent-engineering") else " by a person (the owner's rule: an AI review is not enough)"))
    if visitor and not found.get("human-usability"): missing.append("human-usability")
    if eng and not any(r.get("tree") == now for r in eng):
        # same change, but the version around it moved: the exact version needs its own tests and a second look
        if not any(r.get("tree") == now for r in found.get("automated-tests", [])): missing.append("automated tests on this exact version (main moved since the review)")
        if not any(r.get("tree") == now for k in ("independent-engineering", "ai-review", "human-usability") for r in found.get(k, [])):
            missing.append("a second look at this exact version (main moved since the review)")
    lines.insert(0, "fingerprint %s over %d changed file(s), version %s; %s" % (fp[:16], len(files), now[:10], "reviewed" if not missing else "missing: " + "; ".join(missing)))
    return not missing, lines


def main():
    a = argparse.ArgumentParser()
    a.add_argument("cmd", choices=("fingerprint", "record", "check"))
    a.add_argument("store_or_dir")
    a.add_argument("rest", nargs="*")
    for o in ("--pr", "--repo-dir", "--base", "--head", "--kind", "--builder", "--reviewer", "--verdict", "--evidence", "--reviewer-type"): a.add_argument(o)
    a.add_argument("--ai-counts", choices=("yes", "no"), help="the owner's policy: does an AI's independent engineering review count")
    a.add_argument("--visitor-facing", action="store_true")
    x = a.parse_args()
    if x.cmd == "fingerprint":
        fp, files = fingerprint(x.store_or_dir, *x.rest[:2])
        print(fp); [print("  %s %s" % (b[:10], p)) for p, b in files]; return 0
    if x.cmd == "record":
        path, rec = record(x.store_or_dir, x.pr, x.repo_dir, x.base, x.head, x.kind, x.builder, x.reviewer, x.verdict, x.evidence, x.visitor_facing, x.reviewer_type)
        print("recorded %s" % path); return 0
    if not x.ai_counts: raise SystemExit("check needs --ai-counts yes|no (the owner's policy; there is no default)")
    ok, lines = check(x.store_or_dir, x.pr, x.repo_dir, x.base, x.head, x.visitor_facing, x.ai_counts == "yes")
    print("\n".join(lines)); return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
