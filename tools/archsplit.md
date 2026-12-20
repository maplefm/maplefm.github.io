# R5: archive separation by period (thread 06, Cycle 8, Dec 20 2026)

**Status:** tooling *implemented and tested offline* (stacked draft PR on PR 1006). Nothing was created, moved, pruned or deleted. The owner approved R5 as "yearly archive separation, no pruning or deletion; verify historical accessibility, cross-year queries, completeness and recovery before transitioning".

## 1. Measured facts

| Measure | Value | Source |
|---|---|---|
| Archive repository size | 10.18 GB (GitHub API, Dec 20 22:53Z) | `repos/maplefm/clubfm-archive` size |
| Age | 74 days (created Oct 7) | API |
| Average growth | about 0.14 GB a day since Oct 7 | size / age |
| Recent growth | about 0.20-0.24 GB a day (Dec) | object sizes by path, thread 06 |
| Commits | 64,106 on `live`; 435 a day on Nov 20, about 830-850 on Dec 1-10, 1,232 on Dec 19 | `git rev-list` |
| What grows | rewritten-every-pass working files: inbox_state 62 MB/day, inbox.json 56, summary.json 34, ledger 22.5, summary-public 17, inbox-zenith 14, summary-zenith-public 11, summary-zenith 9 | per-path blob sizes |
| Latest state (one tree) | about 290 MB | HEAD tree |

GitHub's published guidance ([repository limits](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits), read Dec 20 from GitHub's docs source):
- The recommended maximum on-disk size is **10 GB**. The archive passed it on Dec 20.
- Pushes are limited at 2 GB.
- GitHub's own advice for managing size is to "store programmatically generated files outside of Git, such as in object storage", which is recommendation 1 below.

## 2. What a yearly split gives

At 0.2-0.24 GB a day, one year is **about 70-90 GB per repository**: 7-9 times GitHub's recommended maximum. A yearly split does not, on its own, keep any period near the guidance. The current 2026 repository would already be at roughly 12-13 GB when 2027 starts.

## 3. Recommendation (owner decision)

1. **Reduce churn first** (largest effect, separate engineering work): about 80% of growth is working files rewritten every pump pass (inbox_state, inbox*.json, summaries). Their history adds nothing that is not already preserved elsewhere: every scanner row is in the sightings vault, every sale is in the ledger, every stream row will be in the stream copy (PR 1006), and the summaries are rebuilt each pass. Moving them out of git, or committing them hourly instead of every pass, would cut growth to roughly 0.03-0.05 GB a day. **This needs no deletion of history**; it only stops adding to it.
2. **Then split by period**, with the period set by measured growth: monthly at today's rate (about 6-7 GB a month), yearly once churn is reduced (about 11-18 GB a year). The tooling takes any period name.
3. **Before any split:** stream preservation (PR 1006) must be on, with its backfill verified (thread 03: git history is today the only copy of about 90% of stream rows). The stream copy carries on across a split by itself, but a run that is behind stops and says so.

## 4. How a split works (tools/archsplit.py)

- **seed OLD NEW PERIOD NAME:** writes one commit into an empty new repository. Its tree is exactly the old repository's last tree, plus `data/lineage.json` (old repository, last commit, tree and commit count). Every tool that reads the working files keeps working unchanged. **The old repository is not touched.**
- **verify OLD NEW:** checks four things:
  - the seed holds every file of the old last tree, byte for byte;
  - it holds nothing extra besides lineage;
  - every content object is present;
  - the old branch still ends at the recorded commit with the recorded commit count.
- **Reading across periods:** `chain()` orders the clones by lineage, and `log()` lists every commit that changed given paths across all periods, oldest first, leaving out the seed (it is a copy, not a change).
- **Stream copy across a split:** when its checkpoint is the old period's last commit, it continues from the seed. Any other checkpoint stops the run with a message, so the old period must be finished first.

### Tests (offline, made-up repositories)
- `tests/archsplit.py`: 21 checks. The old repository is unchanged by any ref or commit. The new one has exactly one commit, with byte-identical working files and no old history. verify catches a moved old branch, a changed file, a missing file and an extra file. Cross-period reading returns 35 = 30 + 5 publishes, with the seed left out. A query spanning the boundary returns both sides. The stream copy carries on across the boundary and every row is stored once. A stream copy behind the boundary stops. A fresh clone of the old period restores every recorded commit.
- `tests/archsplit-faults.py`: **9 of 9 planted faults caught for the intended reason.**

## 5. Transition (when the owner decides; each step needs the owner where marked)

Two ways to make the new period the working one:

| | A: new working repository per period (recommended) | B: frozen copy, then restart the working repository |
|---|---|---|
| History | old repository untouched, nothing rewritten | old history pushed to a new frozen repository; the working repository's `live` is then reset to the seed (a **force push**: owner authority, rule 8.11/9.8) |
| Changes each period | repository name in 8 workflows (covmap, datamove, news, pulseseed, pump, report, scanvault, weekly), the Worker (`ARCH_RAW`, commits call, earn.js credits): **a Worker deploy**; token scopes (ARCHIVE_TOKEN and the Worker's read token) extended to the new repository | none in code or tokens; the frozen repository needs read access only for history tools |
| Risk | configuration drift between 11 places (mitigation: one setting, prepared as a follow-up) | a rewrite of the working repository's branch; anyone holding old clones must re-clone |

Steps for A:
1. **Owner:** create the private repository and extend the two tokens' scopes. These are credentials and permissions changes.
2. Seed it from the old `live` with `archsplit.py seed`, then run `archsplit.py verify`, with zero problems required.
3. Let the stream copy finish the old period, so its checkpoint equals lineage `previous.head`.
4. **Owner:** approve pushing the seed, the switch of the 8 workflows (a PR), and the Worker deploy. Do all of it in one quiet window between pump passes.
5. Verify afterwards:
   - the first pump pass commits to the new repository;
   - the board, the Worker's archive reads and Earn credits read from it;
   - the stream copy carries on;
   - the old repository's commit count is unchanged.
6. Rollback: point the workflows and the Worker back to the old repository, which is unchanged. Commits made to the new repository in between can be replayed onto it from the new repository, since nothing is deleted.

Nothing in this document deletes, prunes or rewrites anything. Option B's reset would be the only history rewrite, and it is not recommended.
