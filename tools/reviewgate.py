"""Independent review tied to the exact version (owner decision CF-050, Dec 22 2026: option A, development only).

NOT ACTIVE. Nothing runs this on pull requests yet; it comes back to the owner before it is switched on.

What it enforces, once switched on:
  1. A pull request needs a review RECORD whose fingerprint matches the pull request as it is now. A label, a comment
     or a line in the pull request's description is never read, so none of them can stand in for a review.
  2. The fingerprint covers exactly what the pull request changes: every changed path and the content it has at the
     head (sha256 over "path<TAB>blob" lines, "-" for a deleted file). Any later change to a reviewed file, a file
     added or dropped, or a merge of main that touches one of those files gives a new fingerprint, so the old review
     no longer counts. A merge of main that touches none of them keeps it: the reviewed change is the same.
  3. Each record says what kind of check it is, and the kinds are never mixed up:
       automated-tests            the checks GitHub ran (never enough on its own)
       ai-review                  a review by an AI session that did not build the change (never enough on its own)
       independent-engineering    a review by a reviewer who did not build the change, with its evidence
       human-usability            a person used it (needed only where the pull request is marked visitor-facing)
     The gate passes only with an independent-engineering record ("pass"), and, for a visitor-facing change, a
     human-usability record too. Its report lists every kind found, so nobody reads an AI review as a human one.
  4. The reviewer must not be the builder: the record names both, and they must differ.

What it cannot prove (stated to the owner): every Claude thread and the owner's own automation use the same GitHub
account, so a record shows that a review was recorded for this exact version, not who wrote it. Only a second
identity (option B) or the owner's own review (option C) would prove that inside GitHub.

  python3 tools/reviewgate.py fingerprint REPO_DIR BASE HEAD
  python3 tools/reviewgate.py record STORE --pr N --repo-dir D --base B --head H --kind K --builder T --reviewer R
                                     --verdict pass|changes --evidence PATH-OR-URL [--visitor-facing]
  python3 tools/reviewgate.py check STORE --pr N --repo-dir D --base B --head H [--visitor-facing]

STORE is a folder of records, <pr>/<fingerprint>-<kind>.json. Where the records will live once active (a branch of
the private archive, written only by the reviewing thread) is part of what comes back to the owner.
"""
import argparse, datetime, hashlib, json, os, subprocess, sys

KINDS = ("automated-tests", "ai-review", "independent-engineering", "human-usability")


def git(d, *a):
    return subprocess.run(["git", "-C", d] + list(a), check=True, capture_output=True, text=True).stdout


def changed(d, base, head):
    """[(path, blob or '-')] for every path the pull request changes, against where it left base."""
    mb = git(d, "merge-base", base, head).strip()
    paths = sorted(set(p for p in git(d, "diff", "--name-only", "--no-renames", mb, head).split("\n") if p))
    out = []
    for p in paths:
        try: blob = git(d, "rev-parse", "%s:%s" % (head, p)).strip()
        except subprocess.CalledProcessError: blob = "-"
        out.append((p, blob))
    return out


def fingerprint(d, base, head):
    files = changed(d, base, head)
    h = hashlib.sha256("".join("%s\t%s\n" % f for f in files).encode()).hexdigest()
    return h, files


def record(store, pr, d, base, head, kind, builder, reviewer, verdict, evidence, visitor):
    if kind not in KINDS: raise SystemExit("kind must be one of " + ", ".join(KINDS))
    if verdict not in ("pass", "changes"): raise SystemExit("verdict must be pass or changes")
    if not builder or not reviewer: raise SystemExit("a record names who built the change and who reviewed it")
    fp, files = fingerprint(d, base, head)
    rec = {"pr": int(pr), "head": git(d, "rev-parse", head).strip(), "fingerprint": fp, "files": [list(f) for f in files],
           "kind": kind, "builder": builder, "reviewer": reviewer, "verdict": verdict, "evidence": evidence,
           "visitor_facing": bool(visitor), "at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    os.makedirs(os.path.join(store, str(pr)), exist_ok=True)
    path = os.path.join(store, str(pr), "%s-%s.json" % (fp[:16], kind))
    with open(path, "w") as f: json.dump(rec, f, indent=1, sort_keys=True)
    return path, rec


def check(store, pr, d, base, head, visitor):
    """(ok, lines): ok only with a matching independent-engineering pass (and human-usability if visitor-facing)."""
    fp, files = fingerprint(d, base, head)
    lines, found, stale = [], {}, []
    folder = os.path.join(store, str(pr))
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        try: rec = json.load(open(os.path.join(folder, name)))
        except (OSError, ValueError): lines.append("unreadable record: %s" % name); continue
        if rec.get("pr") != int(pr): lines.append("record for another pull request: %s" % name); continue
        if rec.get("fingerprint") != fp: stale.append(rec); continue
        if rec.get("kind") not in KINDS: lines.append("record of an unknown kind: %s" % name); continue
        if not rec.get("builder") or rec.get("builder") == rec.get("reviewer"):
            lines.append("%s by %s does not count: the reviewer built the change" % (rec["kind"], rec.get("reviewer"))); continue
        if rec.get("verdict") != "pass":
            lines.append("%s by %s asks for changes" % (rec["kind"], rec.get("reviewer"))); continue
        found.setdefault(rec["kind"], []).append(rec)
    for k in KINDS:
        if k in found: lines.append("%-24s %s" % (k, ", ".join("%s (%s)" % (r["reviewer"], r["evidence"]) for r in found[k])))
    for r in stale:
        lines.append("no longer counts: %s by %s was for %s; reviewed files changed since" % (r.get("kind"), r.get("reviewer"), str(r.get("head"))[:10]))
    need = ["independent-engineering"] + (["human-usability"] if visitor else [])
    missing = [k for k in need if k not in found]
    lines.insert(0, "fingerprint %s over %d changed file(s); %s" % (fp[:16], len(files), "reviewed" if not missing else "missing: " + ", ".join(missing)))
    return not missing, lines


def main():
    a = argparse.ArgumentParser()
    a.add_argument("cmd", choices=("fingerprint", "record", "check"))
    a.add_argument("store_or_dir")
    a.add_argument("rest", nargs="*")
    for o in ("--pr", "--repo-dir", "--base", "--head", "--kind", "--builder", "--reviewer", "--verdict", "--evidence"): a.add_argument(o)
    a.add_argument("--visitor-facing", action="store_true")
    x = a.parse_args()
    if x.cmd == "fingerprint":
        fp, files = fingerprint(x.store_or_dir, *x.rest[:2])
        print(fp); [print("  %s %s" % (b[:10], p)) for p, b in files]; return 0
    if x.cmd == "record":
        path, rec = record(x.store_or_dir, x.pr, x.repo_dir, x.base, x.head, x.kind, x.builder, x.reviewer, x.verdict, x.evidence, x.visitor_facing)
        print("recorded %s" % path); return 0
    ok, lines = check(x.store_or_dir, x.pr, x.repo_dir, x.base, x.head, x.visitor_facing)
    print("\n".join(lines)); return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
