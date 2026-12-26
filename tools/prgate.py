"""Merge a job's own pull request only after the required checks pass on its exact head (owner, Dec 22 2026, 12A).

Why: pull requests that a job opens with its GITHUB_TOKEN start no pull_request workflows (GitHub's rule against loops),
so the checks never run on them. The daily item pages job therefore merged its PR unchecked, and the rule that makes
GitHub enforce the checks on main has been off since Oct 23. GitHub does let a job start a workflow by hand
(workflow_dispatch), and the check runs that workflow reports land on the commit it ran on, which is the PR's head.
So this script starts the check workflow on the PR's branch, waits for the required checks on that exact commit,
and merges only if every one of them succeeded. No exemption from any rule is needed.

  python3 tools/prgate.py --repo OWNER/NAME --pr N [--workflow smoke.yml] [--checks smoke,market,stability]
                          [--input required_only=true] [--wait-min 80] [--rounds 3] [--method squash] [--dry-run]

Each round:
  1. The PR must be open. If main has moved past the PR's base, the branch is brought up to date first (GitHub's
     update-branch), because the rule requires the checks to pass on the revision that merges.
  2. Start the workflow on the PR's branch. If GitHub refuses the inputs (an older workflow file on that branch), start it
     once more without them.
  3. Wait for every required check run from GitHub Actions on the head commit, started after step 2. A check that
     ends in anything but success ends the run: exit 1, nothing merged. Only when every one that did not pass was
     cancelled (another run took its concurrency slot) are the checks started again in the next round.
  4. Merge with the head commit named (sha), so a push in between makes GitHub refuse instead of merging something
     untested. If main moved in the meantime, start the next round.
Exit codes: 0 merged (or, with --dry-run, would merge), 1 a check failed or the PR closed, 2 timed out, out of rounds,
or GitHub could not be reached. Never merges on 1 or 2.
"""
import argparse, json, os, sys, time, urllib.error, urllib.request

ACTIONS_APP = 15368          # GitHub Actions' app id: only its check runs count, as in the rule


class GitHub:
    def __init__(self, repo, token, base="https://api.github.com"):
        self.root, self.token = "%s/repos/%s/" % (base, repo), token

    def call(self, method, path, body=None):
        """(status, json or None). Network errors and 5xx are retried 3 times."""
        data = json.dumps(body).encode() if body is not None else None
        for i in range(4):
            req = urllib.request.Request(self.root + path, data=data, method=method, headers={
                "Authorization": "Bearer " + self.token, "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "clubfm-prgate"})
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    raw = r.read()
                    return r.status, (json.loads(raw) if raw else None)
            except urllib.error.HTTPError as e:
                if e.code >= 500 and i < 3: time.sleep(5 * (i + 1)); continue
                try: return e.code, json.loads(e.read() or b"null")
                except ValueError: return e.code, None
            except (urllib.error.URLError, OSError):
                if i < 3: time.sleep(5 * (i + 1)); continue
                raise


def iso(t):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))


def latest_runs(runs, names, since):
    """{name: the newest check run of that name from GitHub Actions started at or after since (ISO)}"""
    out = {}
    for r in runs:
        if r.get("name") not in names or (r.get("app") or {}).get("id") != ACTIONS_APP: continue
        if (r.get("started_at") or "") < since: continue
        if r["name"] not in out or (r.get("started_at") or "", r.get("id", 0)) > (out[r["name"]].get("started_at") or "", out[r["name"]].get("id", 0)):
            out[r["name"]] = r
    return out


def gate(gh, pr, workflow, checks, inputs, wait_s, rounds, method, dry, now=time.time, sleep=time.sleep, say=print, poll=60):
    names = set(checks)
    for rnd in range(1, rounds + 1):
        st, p = gh.call("GET", "pulls/%d" % pr)
        if st != 200: say("could not read PR %d (%s)" % (pr, st)); return 2
        if p.get("state") != "open": say("PR %d is %s: nothing merged" % (pr, p.get("state"))); return 1
        head, branch, base = p["head"]["sha"], p["head"]["ref"], p["base"]["ref"]
        st, cmp = gh.call("GET", "compare/%s...%s" % (head, base))
        if st != 200: say("could not compare with %s (%s)" % (base, st)); return 2
        if cmp.get("ahead_by", 0) > 0:
            say("round %d: %s has %d commit(s) the PR lacks: bringing the branch up to date" % (rnd, base, cmp["ahead_by"]))
            st, _ = gh.call("PUT", "pulls/%d/update-branch" % pr, {"expected_head_sha": head})
            if st not in (200, 202): say("update-branch refused (%s): nothing merged" % st); return 1
            t_end = now() + 300
            while now() < t_end:
                sleep(10)
                st, p2 = gh.call("GET", "pulls/%d" % pr)
                if st == 200 and p2["head"]["sha"] != head: head = p2["head"]["sha"]; break
            else:
                say("the branch did not move after update-branch"); return 2
        since = iso(now() - 5)
        st, _ = gh.call("POST", "actions/workflows/%s/dispatches" % workflow, {"ref": branch, "inputs": inputs})
        if st == 422 and inputs:
            say("the workflow on %s does not take %s: started without inputs" % (branch, ",".join(inputs)))
            st, _ = gh.call("POST", "actions/workflows/%s/dispatches" % workflow, {"ref": branch, "inputs": {}})
        if st != 204: say("could not start %s on %s (%s)" % (workflow, branch, st)); return 2
        say("round %d: started %s on %s at %s, waiting for %s on %s" % (rnd, workflow, branch, since, ", ".join(checks), head[:10]))
        t_end = now() + wait_s
        while True:
            sleep(poll)
            st, cr = gh.call("GET", "commits/%s/check-runs?per_page=100&filter=all" % head)
            if st == 200:
                got = latest_runs(cr.get("check_runs") or [], names, since)
                bad = {n: r.get("conclusion") for n, r in got.items() if r.get("status") == "completed" and r.get("conclusion") != "success"}
                if bad and set(bad.values()) == {"cancelled"}:
                    # GitHub cancels a waiting job when another run takes its place in the same concurrency slot (thread 02,
                    # Dec 22): not an answer about this head. Start the checks again next round; nothing merges on it.
                    say("round %d: %s cancelled on %s (another run took its slot): starting the checks again" % (rnd, ", ".join(sorted(bad)), head[:10]))
                    break
                if bad:
                    say("checks failed on %s: %s. Nothing merged." % (head[:10], ", ".join("%s=%s" % kv for kv in sorted(bad.items()))))
                    return 1
                if len(got) == len(names) and all(r.get("status") == "completed" for r in got.values()):
                    break
            if now() >= t_end:
                say("timed out after %d min waiting for the checks on %s. Nothing merged." % (wait_s // 60, head[:10])); return 2
        if bad: continue
        say("all required checks passed on %s" % head[:10])
        if dry: say("dry run: would merge PR %d at %s" % (pr, head[:10])); return 0
        st, m = gh.call("PUT", "pulls/%d/merge" % pr, {"merge_method": method, "sha": head})
        if st == 200 and (m or {}).get("merged"):
            say("merged PR %d at %s as %s" % (pr, head[:10], (m.get("sha") or "")[:10])); return 0
        say("round %d: GitHub did not merge (%s: %s)" % (rnd, st, (m or {}).get("message")))
        if st not in (405, 409): return 2      # 405 = not mergeable yet (base moved / checks), 409 = head moved
    say("out of rounds: nothing merged"); return 2


def main(argv=None):
    a = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    a.add_argument("--repo", required=True); a.add_argument("--pr", type=int, required=True)
    a.add_argument("--workflow", default="smoke.yml"); a.add_argument("--checks", default="smoke,market,stability")
    a.add_argument("--input", action="append", default=[], help="name=value for the workflow")
    a.add_argument("--wait-min", type=int, default=80); a.add_argument("--rounds", type=int, default=3)
    a.add_argument("--method", default="squash", choices=("merge", "squash", "rebase"))
    a.add_argument("--dry-run", action="store_true")
    o = a.parse_args(argv)
    tok = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    if not tok: print("GH_TOKEN is not set"); return 2
    inputs = dict(x.split("=", 1) for x in o.input)
    try:
        return gate(GitHub(o.repo, tok), o.pr, o.workflow, [c for c in o.checks.split(",") if c], inputs,
                    o.wait_min * 60, o.rounds, o.method, o.dry_run)
    except (urllib.error.URLError, OSError) as e:
        print("GitHub could not be reached: %s. Nothing merged." % e); return 2


if __name__ == "__main__":
    sys.exit(main())
