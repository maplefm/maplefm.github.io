"""Independent review tied to the exact version (owner decision CF-050, Dec 22 2026: option A, development only).

REPORT ONLY (owner v08 section 9 part A): .github/workflows/reviewgate.yml judges each day's merges with it and blocks
nothing (tools/reviewweek.py). It becomes a required check only after the week's results go back to the owner.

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

STORE is a folder of records (<pr>/<name>.json, for tests) or "github": refs in the private archive,
refs/reviews/site/<pr>/<name>, each a parentless commit whose message is the record (the same way the resale monitor
claims a day). They are not branches: no clone sees them, nothing is added to any branch, and GitHub refuses to create a
name twice, so a record is never overwritten. Reading and writing use ARCHIVE_TOKEN (the jobs' existing key) or, in a
reviewer's session, its own GitHub sign-in. The repository is named by its id, so the Dec 31 rename keeps them.

Automatic page refreshes (owner, Dec 22 v08: "Restrict the generated-page exception to verified automatic content
refreshes. Changes to templates, generators, calculations and functionality still require review"): a pull request is
left out only when ALL of these hold: it comes from the item pages job's own branch (item-pages-YYYYMMDD-HHMMSS), it was
opened by GitHub Actions, and every file it changes is one the job itself writes (REFRESH_DIRS and REFRESH_FILES, the
job's own `git add` list). Templates, generators and calculations live elsewhere (tools/, assets/), so touching any of
them needs a review even on that branch.
"""
import argparse, datetime, fnmatch, hashlib, json, os, re, subprocess, sys, time, urllib.error, urllib.request

# exactly what the item pages job commits (its `git add -A` line in .github/workflows/itempages.yml; tests/reviewgate.py
# fails if the two ever differ): generated output only. The templates, generators and stylesheets that make these
# pages live in tools/ and assets/, so a change to them is never a refresh.
REFRESH_DIRS = ("windia", "zenith", "item", "c", "items", "guides", "map", "monster", "quest", "training", "maps", "monsters",
                "quests", "crafting", "recap", "i")
REFRESH_FILES = ("sitemap.xml", "index.html", "data/item_pages_ever.json", "data/lastmod.json", "data/lastmod_pages.json",
                 "data/seo_batches.json", "data/mobs.json", "data/play.json", "data/itemdb.json", "data/sitesearch.json",
                 "data/questroute.json")
GENERATED = re.compile(r"^(?:(?:%s)/.+|%s)$" % ("|".join(map(re.escape, REFRESH_DIRS)), "|".join(map(re.escape, REFRESH_FILES))))
REFRESH_BRANCH = re.compile(r"^item-pages-\d{8}-\d{6}$")
KINDS = ("automated-tests", "ai-review", "independent-engineering", "human-usability")


class GitHubStore:
    """records as refs in the private archive (see the module notes)"""
    API = "https://api.github.com/repositories/1409445613"          # maplefm/clubfm-archive, by id
    NS = "refs/reviews/site/"
    def __init__(self, token=None):
        self.token = token or os.environ.get("ARCHIVE_TOKEN") or os.environ.get("GH_TOKEN")
        if not self.token:
            try: self.token = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True, check=True).stdout.strip()
            except (OSError, subprocess.CalledProcessError): pass
        if not self.token: raise SystemExit("no key to read the review records (ARCHIVE_TOKEN)")
        self.tree = None
    def _api(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        for attempt in range(4):
            req = urllib.request.Request(self.API + path, data=data, method=method, headers={"Authorization": "Bearer " + self.token,
                  "Accept": "application/vnd.github+json", "User-Agent": "clubfm-reviewgate", "Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=30) as r: return r.status, json.loads(r.read().decode() or "null")
            except urllib.error.HTTPError as e:
                if e.code >= 500 and attempt < 3: time.sleep(3 * (attempt + 1)); continue
                try: return e.code, json.loads(e.read().decode() or "null")
                except ValueError: return e.code, None
            except (urllib.error.URLError, OSError):
                if attempt < 3: time.sleep(3 * (attempt + 1)); continue
                raise
    def records(self, pr):
        out, page = [], 1
        while True:
            s, r = self._api("GET", "/git/matching-refs/%s%d/?per_page=100&page=%d" % (self.NS[5:], int(pr), page))
            if s != 200 or not isinstance(r, list): raise SystemExit("review records unreadable (%s)" % s)
            for x in r:
                s2, c = self._api("GET", "/git/commits/" + x["object"]["sha"])
                if s2 != 200: out.append((x["ref"], None)); continue
                try: out.append((x["ref"].rsplit("/", 1)[1], json.loads(c["message"].strip())))
                except ValueError: out.append((x["ref"].rsplit("/", 1)[1], None))
            if len(r) < 100: break
            page += 1
        return out
    def add(self, pr, name, rec):
        if self.tree is None:
            s, r = self._api("GET", "/git/ref/heads/live")
            if s != 200: raise SystemExit("archive unreadable (%s)" % s)
            s, c = self._api("GET", "/git/commits/" + r["object"]["sha"]); self.tree = c["tree"]["sha"]
        s, c = self._api("POST", "/git/commits", {"message": json.dumps(rec, sort_keys=True), "tree": self.tree, "parents": []})
        if s != 201: raise SystemExit("review record not written (%s)" % s)
        s, r = self._api("POST", "/git/refs", {"ref": "%s%d/%s" % (self.NS, int(pr), name), "sha": c["sha"]})
        if s != 201: raise SystemExit("review record refused (%s %s)" % (s, str((r or {}).get("message", ""))[:80]))
        return self.NS + "%d/%s" % (int(pr), name)


class FolderStore:
    def __init__(self, path): self.path = path
    def records(self, pr):
        folder, out = os.path.join(self.path, str(pr)), []
        for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
            try: out.append((name, json.load(open(os.path.join(folder, name)))))
            except (OSError, ValueError): out.append((name, None))
        return out
    def add(self, pr, name, rec):
        os.makedirs(os.path.join(self.path, str(pr)), exist_ok=True)
        path, n = os.path.join(self.path, str(pr), name + ".json"), 2
        while os.path.exists(path): path = os.path.join(self.path, str(pr), "%s-%d.json" % (name, n)); n += 1
        with open(path, "w") as f: json.dump(rec, f, indent=1, sort_keys=True)
        return path


def store_of(s): return s if hasattr(s, "records") else GitHubStore() if s == "github" else FolderStore(s)


AREAS = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "reviewgate-areas.json"), encoding="utf-8"))


def areas(files, d=None, base=None, head=None):
    """sensitive areas a change touches (owner v08 section 9 part B); report only during the trial"""
    def hit(p, x):
        if x == "@workflow-with-secrets":
            if not p.startswith(".github/workflows/") or d is None: return False
            return any("secrets." in git_quiet(d, "show", "%s:%s" % (r, p)) for r in (base, head) if r)
        return fnmatch.fnmatch(p, x)
    return sorted({a for a, pats in AREAS["areas"].items() for p, _ in files if any(hit(p, x) for x in pats)})


def git_quiet(d, *a):
    r = subprocess.run(["git", "-C", d] + list(a), capture_output=True, text=True)
    return r.stdout if r.returncode == 0 else ""


def refresh_only(files, branch, author):
    """a verified automatic content refresh: the item pages job's branch, opened by GitHub Actions, generated pages only"""
    return bool(files) and bool(REFRESH_BRANCH.match(branch or "")) and author in ("github-actions[bot]", "app/github-actions") \
        and all(GENERATED.match(p) for p, _ in files)


def git(d, *a):
    return subprocess.run(["git", "-C", d] + list(a), check=True, capture_output=True, text=True).stdout


def changed(d, base, head):
    """[(path, blob or '-')] for every path the pull request changes, against where it left base."""
    mb = git(d, "merge-base", base, head).strip()
    paths = sorted(set(p for p in git(d, "diff", "--name-only", "--no-renames", mb, head).split("\n") if p))
    # one read of the whole tree ("<mode> <type> <sha>\t<path>"), so 4,000 generated pages take a second, not an hour.
    # A mode change (chmod +x) is a change; a path gone at the head is "-".
    tree_at = {}
    for row in git(d, "ls-tree", "-r", "-z", "--full-tree", head).split("\0"):
        if row:
            meta, path = row.split("\t", 1); mode, _, sha = meta.split()
            tree_at[path] = "%s %s" % (mode, sha)
    return [(p, tree_at.get(p, "-")) for p in paths]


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
    name = "%s-%s-%s-%s" % (fp[:16], kind, re.sub(r"[^a-z0-9]+", "-", who(reviewer)), rec["at"].replace(":", "").replace("-", ""))
    path = store_of(store).add(pr, name, rec)   # one record per name; a folder adds -2, GitHub refuses a second create
    return path, rec


def check(store, pr, d, base, head, visitor, ai_counts, branch="", author="", until=None):
    """(ok, lines). Counts: an independent-engineering pass on this change by someone other than the builder (by an AI
    only if the owner's policy ai_counts says so), plus a person's usability test for a visitor-facing change. If main has
    moved since that review (same change, different whole version), the exact version also needs passing automated
    tests and a second look, of any kind, by someone other than the builder: what is released is the whole version."""
    fp, files = fingerprint(d, base, head)
    now = tree(d, head)
    if refresh_only(files, branch, author):
        return True, ["fingerprint %s over %d changed file(s), version %s; left out: an automatic page refresh (item pages job, generated pages only)" % (fp[:16], len(files), now[:10])]
    lines, found, stale = [], {}, []
    for name, rec in store_of(store).records(pr):
        if not isinstance(rec, dict): lines.append("unreadable record: %s" % name); continue
        if until and str(rec.get("at", "")) > until:
            lines.append("recorded after the merge, does not count for it: %s by %s at %s" % (rec.get("kind"), rec.get("reviewer"), rec.get("at"))); continue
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
    a.add_argument("--branch", default=""); a.add_argument("--author", default="")
    a.add_argument("--report-only", action="store_true", help="always exit 0 (the one-week trial, owner v08 section 9)")
    a.add_argument("--json", help="also write the result to this file")
    a.add_argument("--visitor-facing", action="store_true")
    x = a.parse_args()
    if x.cmd == "fingerprint":
        fp, files = fingerprint(x.store_or_dir, *x.rest[:2])
        print(fp); [print("  %s %s" % (b[:10], p)) for p, b in files]; return 0
    if x.cmd == "record":
        path, rec = record(x.store_or_dir, x.pr, x.repo_dir, x.base, x.head, x.kind, x.builder, x.reviewer, x.verdict, x.evidence, x.visitor_facing, x.reviewer_type)
        print("recorded %s" % path); return 0
    if not x.ai_counts: raise SystemExit("check needs --ai-counts yes|no (the owner's policy; there is no default)")
    ok, lines = check(x.store_or_dir, x.pr, x.repo_dir, x.base, x.head, x.visitor_facing, x.ai_counts == "yes", x.branch, x.author)
    print("\n".join(lines))
    if x.json:
        with open(x.json, "w") as f: json.dump({"pr": int(x.pr), "head": git(x.repo_dir, "rev-parse", x.head).strip(), "reviewed": ok, "lines": lines}, f, indent=1)
    return 0 if ok or x.report_only else 1


if __name__ == "__main__":
    sys.exit(main())
