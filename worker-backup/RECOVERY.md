# Recovering accounts, step by step

For the owner, or any engineer the owner asks. It needs no AI. You need: the **recovery key** (only the owner has it), a computer with [Node 22 or newer](https://nodejs.org), and a sign-in to the Cloudflare account.

**Putting real records back is the owner's decision each time.** Everything up to the word `--apply` only reads.

## Which way
| What happened | Do | Newest state you get back |
|---|---|---|
| One player's lists are wrong or gone | [C](#c-one-players-records) | The last copy, up to 6 hours old |
| A mistake damaged the database minutes or days ago | [E](#e-the-database-alone-cloudflares-time-travel) | Any minute of the last 30 days, database only |
| The accounts store or the database is gone | [D](#d-everything) | The last copy, up to 6 hours old |
| You only want to know the backups work | [A](#a-are-the-backups-running) and [B](#b-does-a-copy-open) | |

## A. Are the backups running
Cloudflare dashboard, R2, the site's private bucket, folder `accounts-backup/`:
- `status/last.json`: when the last copy was made, its state, how many accounts. The state should be `ok` or `checked`, and the last copy under 7 hours old.
- `v1/`: one folder per copy, named by its UTC time.

The watchdog reads the same names every hour or less and sends the owner a Discord message when a copy is late, missing, damaged, much smaller or incomplete.

| Message says | Means | Do |
|---|---|---|
| no backup, or the newest is old | The backup Worker is not running or keeps failing | Dashboard, Workers & Pages, `clubfm-backup`: is the timer `41 * * * *` there, what do its logs say. The names in `status/` say why a run failed |
| much smaller | The last copy holds far fewer records than the one before. It was kept, and older copies are not being cleaned up | Find out where the records went first. If the drop is right, upload an empty file named `accounts-backup/accept/<copy name>` |
| a new kind of record | The site saves something the backup doesn't know | Add it to `src/kinds.js` and deploy |
| damaged | A stored copy no longer matches | Use another copy. Find out who can write to the bucket |

## B. Does a copy open
1. Open the recovery page (the file saved together with the recovery key; `node worker-backup/tools/recovery-page.mjs page.html` makes it again).
2. In the dashboard, open one folder in `accounts-backup/v1/` and download `manifest.json` and every `part-` file.
3. In part 2 of the page, choose those files, paste the recovery key, press **Test this backup**. It shows totals only. Nothing leaves the computer.
4. Delete the downloaded files.

Do this a few times a year. It is the only test of the real key.

## Getting ready for C and D
```
git clone --depth 1 https://github.com/maplefm/maplefm.github.io.git
cd maplefm.github.io
npm i --no-save wrangler@4
npx wrangler login
```
1. Copy `worker-backup/tools/recover.example.toml` to a file outside the folder, for example `../recover.toml`, and fill it in.
2. Put the recovery key in a text file outside the folder, for example `../key.txt`. Delete it when you are done.
3. `node worker-backup/tools/recover.mjs check --key ../key.txt --config ../recover.toml` must say `opens` and `all parts whole`.

To use an older copy, add `--copy <copy name>` to any command.

## C. One player's records
The account id is the player's Discord user id.
1. Ask the player to close the site everywhere, and wait two minutes: Cloudflare's store can show an older answer for a minute.
2. See what would change: `node worker-backup/tools/recover.mjs one ACCOUNT_ID --key ../key.txt --config ../recover.toml`
3. Put it back: the same command with `--apply`.
4. It prints a line starting with `kept first`. Save it: the same command with that `--copy` name undoes the restore.
5. Wait two minutes, then ask the player to open the site and look.

`changed again meanwhile and left alone` above 0 means the player saved during the restore. Run it again.

## D. Everything
Never put a whole copy over stores that still work. Use new ones.
1. `npx wrangler kv namespace create accounts-restored` and `npx wrangler d1 create inbox-restored`. Put both ids in `../recover.toml`. The bucket stays.
2. `recover.mjs all` counts. `recover.mjs all --apply` writes. A few hundred accounts took under a minute in tests on one machine; over the internet expect longer.
3. Run `recover.mjs all` once more after two minutes. `would write: 0` means everything is there.
4. Point the site's Worker **and** `clubfm-backup` at the new stores (the `ACCOUNTS` and `INBOX_DB` bindings of each).
5. Players sign in again if asked. Scanner posts and other working tables that aren't account data start empty and fill up by themselves. `src/kinds.js` lists what isn't copied and why.

## E. The database alone (Cloudflare's Time Travel)
Built into Cloudflare, always on. It holds saved lists only once the site keeps them in the database (table `settings`); before that they are in the accounts store, which has no such history.
1. `npx wrangler d1 time-travel info <database name>` and write the current bookmark down: it is the way back.
2. `npx wrangler d1 time-travel restore <database name> --timestamp=<time, for example 2026-12-22T08:00:00Z>`

It turns back the **whole** database, scanner posts and claims too, and everything saved after that time is undone. For one player use C. It does not help when the database itself was deleted.

## If the recovery key is lost
Existing copies can't be opened by anyone. Make a new key on the recovery page, put its public half in `src/key.js` (and its fingerprint in `tests/backup-worker.mjs`), deploy, and the next copy opens with the new key.

## Rehearsing
- On this computer, nothing created: `node --experimental-sqlite worker-backup/tools/cloud-test.mjs --local`
- On the real Cloudflare, with made-up accounts in two test stores it makes and deletes: the same without `--local`. About 6 minutes.
- Every week by itself on GitHub (`backup-rehearsal` in smoke.yml).
