"""One week of the review gate in report-only mode (owner v08 section 9 part A, Dec 22 2026).

Every pull request merged into main in the window is judged as the gate would have judged it at the moment of its
merge: only review records written before the merge count, against the exact version that was merged. Nothing is
blocked and nothing is changed: this reads GitHub and the review records, and writes a report.

It measures the six things the owner asked for:
  1 missed reviews                 merged with no counting independent review (automatic page refreshes left out)
  2 incorrectly accepted           every accepted merge is listed for a spot check by a reviewer who did not build it
                                   (the gate cannot judge a review's quality; a person or thread 02 does)
  3 incorrectly blocked            would have been blocked although some review was recorded before the merge
  4 changes made after review      a review was recorded and the reviewed files changed afterwards
  5 routine automated operations   the item pages job's own merges: how many, left out, would any have been blocked
  6 modified versions released     merged while the only engineering reviews were of an earlier version
It also prints, per pull request, the sensitive areas it touched (tools/reviewgate-areas.json) and whether the merge
would have passed if only a person's engineering review counted.

  python3 tools/reviewweek.py --repo-dir D --since 2026-12-23T00:00:00Z [--until ...] [--store github|DIR] [--json OUT]
Needs: a clone of the site with full history (pull request heads are fetched), GH_TOKEN or GITHUB_TOKEN to list pull
requests, and ARCHIVE_TOKEN (or a signed-in gh) to read the review records.
"""
import argparse, datetime, json, os, re, subprocess, sys, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reviewgate as rg

SITE = "https://api.github.com/repos/maplefm/maplefm.github.io"
VISITOR = re.compile(r"^(assets/|[^/]+\.(html|css|js)$|(market|items|maps|monsters|quests|training|guides|earn|scan|windia|zenith|c|i|sk|niru|shop|report|recap)/)")


def visitor_facing(files):
    """a change a visitor sees (generated pages excluded): report only, to measure the rule before it is used"""
    return any(VISITOR.match(p) and not rg.GENERATED.match(p) for p, _ in files)


def gh(path, token):
    req = urllib.request.Request(SITE + path, headers={"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json", "User-Agent": "clubfm-reviewweek"})
    with urllib.request.urlopen(req, timeout=30) as r: return json.loads(r.read().decode())


def merged_prs(token, since, until):
    out, page = [], 1
    while True:
        rows = gh("/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100&page=%d" % page, token)
        for p in rows:
            if p.get("merged_at") and since <= p["merged_at"] <= until: out.append(p)
        if len(rows) < 100 or all((p.get("updated_at") or "") < since for p in rows): break
        page += 1
    return sorted(out, key=lambda p: p["merged_at"])


def judge(store, d, p):
    n, head, base = p["number"], p["head"]["sha"], p["base"]["sha"]
    subprocess.run(["git", "-C", d, "fetch", "-q", "origin", "pull/%d/head" % n, base], capture_output=True)
    mb = rg.git(d, "merge-base", base, head).strip()
    fp, files = rg.fingerprint(d, mb, head)
    who = (p.get("user") or {}).get("login", "")
    branch = p["head"]["ref"]
    vis = visitor_facing(files)
    row = {"pr": n, "title": p["title"][:90], "merged_at": p["merged_at"], "head": head[:10], "branch": branch, "author": who,
           "files": len(files), "areas": rg.areas(files, d, mb, head), "visitor_facing": vis}
    row["refresh"] = rg.refresh_only(files, branch, "github-actions[bot]" if who == "github-actions[bot]" else who)
    ok_ai, lines = rg.check(store, n, d, mb, head, vis, True, branch, who, until=p["merged_at"])
    ok_person, _ = rg.check(store, n, d, mb, head, vis, False, branch, who, until=p["merged_at"])
    row.update(reviewed=ok_ai, reviewed_by_person_rule=ok_person, lines=lines)
    row["any_review_before_merge"] = any(l.split()[0] in rg.KINDS for l in lines) or any("asks for changes" in l or "built the change" in l for l in lines)
    row["stale"] = any(l.startswith("no longer counts") for l in lines)
    row["only_stale_engineering"] = (not ok_ai) and any(l.startswith("no longer counts: independent-engineering") for l in lines)
    return row


def summary(rows, since, until):
    auto = [r for r in rows if r["author"] == "github-actions[bot]" or r["branch"].startswith("item-pages-")]
    other = [r for r in rows if r not in auto]
    m = {
        "1 missed reviews": [r["pr"] for r in rows if not r["reviewed"] and not r["refresh"]],
        "2 accepted, for a spot check": [r["pr"] for r in rows if r["reviewed"] and not r["refresh"]],
        "3 would be blocked although a review was recorded": [r["pr"] for r in rows if not r["reviewed"] and r["any_review_before_merge"]],
        "4 reviewed files changed after the review": [r["pr"] for r in rows if r["stale"]],
        "5 item pages job merges (total / left out / would be blocked)": [len(auto), sum(r["refresh"] for r in auto), sum(not r["reviewed"] for r in auto)],
        "6 merged with only an earlier version's engineering review": [r["pr"] for r in rows if r["only_stale_engineering"]],
    }
    out = ["# Review gate, report only: merges %s to %s" % (since, until), "",
           "%d merges into main: %d by the item pages job, %d others." % (len(rows), len(auto), len(other)), ""]
    for k, v in m.items(): out.append("- %s: %s" % (k, v if k.startswith("5") else ("%d %s" % (len(v), v if v else ""))))
    out += ["", "| PR | merged (UTC) | reviewed | if only a person counts | visitor | sensitive areas | title |", "|---|---|---|---|---|---|---|"]
    for r in rows:
        out.append("| %d | %s | %s | %s | %s | %s | %s |" % (r["pr"], r["merged_at"][5:16], "left out (refresh)" if r["refresh"] else ("yes" if r["reviewed"] else "NO"),
                   "-" if r["refresh"] else ("yes" if r["reviewed_by_person_rule"] else "no"), "yes" if r["visitor_facing"] else "", ", ".join(r["areas"]), r["title"].replace("|", "/")))
    return m, "\n".join(out)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--repo-dir", required=True); a.add_argument("--since"); a.add_argument("--until")
    a.add_argument("--hours", type=float, default=26); a.add_argument("--store", default="github"); a.add_argument("--json")
    x = a.parse_args()
    now = datetime.datetime.now(datetime.timezone.utc)
    until = x.until or now.strftime("%Y-%m-%dT%H:%M:%SZ")
    since = x.since or (now - datetime.timedelta(hours=x.hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or subprocess.run(["gh", "auth", "token"], capture_output=True, text=True).stdout.strip()
    store = rg.store_of(x.store)
    rows = []
    for p in merged_prs(token, since, until):
        print("judging #%d" % p["number"], file=sys.stderr, flush=True); rows.append(judge(store, x.repo_dir, p))
    m, text = summary(rows, since, until)
    print(text)
    if x.json:
        with open(x.json, "w") as f: json.dump({"since": since, "until": until, "measures": m, "rows": rows}, f, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
