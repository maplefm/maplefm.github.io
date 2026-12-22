# Spare copy of INBOX_KEY

INBOX_KEY is a GitHub secret. GitHub can use it but never shows it, and it locks the scan, stream and raw-post copies. If GitHub's copy were lost, those backups could not be opened. This makes a spare that only the owner's recovery key opens, the same key that opens the account backups (fingerprint `5cd6d0b51ae5780a`).

| File | What it does |
|---|---|
| `seal-job.mjs`, run by `.github/workflows/key-copy.yml` | By hand, on the owner's yes. Tries INBOX_KEY on the newest and oldest stored scan and stream copies, locks it to the public recovery key, stores the sealed file in the private bucket (`archive/keys/`) and on the private archive's branch `key-copy`. Changes nothing that exists |
| `page.mjs`, `owner-keys.mjs` | Builds the owner's offline page. It tells which of the owner's three keys (account recovery key, scanner signing key, INBOX_KEY) is in a file or a pasted text, each one proven by using it, and whether the spare copy works. Private: it holds a real encrypted backup as the test |
| `open-backup.mjs` | Opens stored copies with the sealed file and the recovery key. No GitHub, no Worker |

## Before a run
1. The owner has confirmed, with the page, that the recovery key is the right one and is kept in two places.
2. The exact commit on main has been reviewed. No file of this folder, of `worker-backup/src` or of the workflow differs from what was reviewed.
3. A full read-back of the stored copies has passed ("Scan vault" with the check box ticked).

The job runs only on main, only when the owner's account starts it, never as a re-run, and only at the commit typed in. It has no rights on this repository, uses no third-party action, and prints only lines of known shapes. Afterwards: read the log, compare the two stored files, do the read-back again, and let the owner open the spare on the page.

## If GitHub's INBOX_KEY is lost
1. Don't make up a new one. Scan intake and every old copy depend on the old one.
2. Open the owner's page (or build it with the sealed file), enter the recovery key, then "Only if GitHub has lost the key", and paste it into GitHub: Settings, Secrets and variables, Actions, INBOX_KEY.
3. Run "Scan vault" with the check box ticked. Every copy must read back.

## If GitHub itself is gone
Download the `.enc` files and the sealed file from the private bucket, then `node tools/keycopy/open-backup.mjs SEALED.json OUT FILE.enc ...`. A copy of this folder and `worker-backup/src/seal.js` is enough.

## Limits
- One recovery key opens the account backups and this spare. Lost: neither opens, but GitHub still has INBOX_KEY. Stolen: the thief also needs the files. Keep the page with the sealed file away from the recovery key.
- The sealed file counts only once the owner has opened it with the recovery key.
- Lose the recovery key and GitHub's copy together, and nothing opens the backups.
- If INBOX_KEY is ever changed on purpose, keep the old sealed file for good and seal the new key too.
- Anyone who can push a branch here can run a changed job and read the secrets. That was so before this and still is. A GitHub Environment limited to `main` would close it for the secrets inside it, but moving a secret there means entering it again, so it has to wait until the owner has the spare working.
- The yearly archive split renames the old archive and starts a new one. The `key-copy` branch stays in the renamed old one, which must be kept. The bucket's copy and the owner's page don't move.
