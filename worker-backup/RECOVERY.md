# Recovering accounts, step by step

For the owner, or any engineer the owner asks. It needs no AI. You need: the **recovery key** (only the owner has it), a computer with [Node 22 or newer](https://nodejs.org), and a sign-in to the Cloudflare account.

**Putting real records back is the owner's decision each time.** `recover.mjs` only reads until the word `--apply` is added. Three other steps act at once: making new stores and changing the site's settings (D, steps 1 and 4), and the `restore` command in E.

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

Before a server release that needs a backup right before it: download `last.json`, then `python3 tools/backupwatch.py --ready last.json`. It says READY only for a complete copy under 6 hours old. An incomplete one never counts.

How long copies stay: every copy for 31 days, then one of each week for half a year: its first complete, undamaged one, if the week has any. The newest 8 always stay, and nothing is deleted while the newest copy is incomplete or much smaller than the one before. For its first 30 days a copy can't be deleted or changed, by a person or a program, as long as the bucket's lock rule on `accounts-backup/v1/` is there (R2, the bucket, Settings, Bucket lock rules). Whoever has full access to the Cloudflare account could remove the rule first.

The watchdog looks at the same files from outside, about every hour, and sends the owner a Discord message. The line starts with **Accounts backup**.

| Message says | Means | Do |
|---|---|---|
| "no account backup has been made", "the newest account backup is N hours old", "has no result" or "has no contents" | The backup Worker is not running or keeps failing | Dashboard, Workers & Pages, `clubfm-backup`: is the timer `41 * * * *` there, what do its logs say. The names in `status/` say why a run failed |
| "much smaller than the one before" | The last copy holds far fewer records than the one before. It was kept, and older copies are not being cleaned up | Find out where the records went first. If the drop is right, upload an empty file named `accounts-backup/accept/<copy name>` |
| "leave something out", with the number of records and tables | Everything else is safe. Either the site saves a kind of record the backup doesn't know, or some records couldn't be read | Open the copy's `manifest.json`: `skipped` with `unknown` means a new kind, add it to `src/kinds.js` and deploy. `unread` above 0 means records that failed. `recover.mjs one ACCOUNT_ID` says whether they belong to that player, and an earlier copy may have them |
| "stored account backups are damaged" | A stored copy no longer matches what was written | Use another copy. Find out who can write to the bucket |
| "are not being re-read" | Copies arrive, but the hourly check of old ones has stopped | Look at the logs of `clubfm-backup` |
| "the check of the account backups did not run" | The watchdog could not look. It says nothing about the copies | Look yourself, as above |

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

To use an older copy, add `--copy <copy name>` to any command. The names are the folders in `accounts-backup/v1/`.

**If `check` says a part is missing or damaged**, nothing has been written. Try the copy before it with `--copy`, and so on back. Leave the damaged one where it is.

## C. One player's records
The account id is the player's Discord user id: in Discord, Settings, Advanced, turn on Developer Mode, then right-click the player and choose Copy User ID. Type it into the command only. It never goes into a ticket, a commit or a chat.
It puts back what a player saved: lists, quests, builds and alerts. Pay, claims, the pay-to character and shop listings stay as they are now.
1. If another device or open page still shows the lists, the player takes a picture first. Then they close the site everywhere. Wait two minutes: Cloudflare's store can show an older answer for a minute, and an open page could save over what is put back.
2. Choose a copy from **before** the loss and add `--copy <copy name>` to every command below. Without it the newest copy is used, which may already lack the lists.
3. See what would change: `node worker-backup/tools/recover.mjs one ACCOUNT_ID --copy <copy name> --key ../key.txt --config ../recover.toml`. A line `written down or changed by the player since this copy` counts their own trades and sell-list entries that the copy doesn't have. Without that line none of those would go. The line doesn't count the watch list, quests, builds and alerts: what the player changed there since that copy is replaced without a question, so say so before you go on.
4. Put it back: the same command with `--apply`. It refuses, and writes nothing, when that line showed. Then ask the player: a later copy may have both, or they write the entries down and you add `--over-newer`.
5. It prints a line starting with `kept first`. Save it: the same command with what it names after `To undo` takes the restore back. Do it soon: trades written down between the restore and its undo go without a question (they are kept first, like everything).
6. Wait two minutes, then ask the player to open the site and look.

A line `left as it is now, although the copy differs` names what was not touched, for example a claim paid since. That is right. `--everything` puts those back too: a paid claim would read unpaid again. Only when the account itself is gone, and only after the owner has compared every claim with what was really sent. Undoing that needs `--everything` as well.

`changed again meanwhile and left alone` above 0 means the player saved during the restore. Run it again.

## D. Everything
Never put a whole copy over stores that still work: every player would lose what they saved since. The command refuses when it finds accounts there. Use new stores.
Choose a copy from before the damage and add `--copy <copy name>` to every command here. The newest one may already hold the damage.
1. `npx wrangler kv namespace create accounts-restored` and `npx wrangler d1 create inbox-restored`. Put both ids in `../recover.toml`. The bucket stays.
2. `recover.mjs all` counts. `recover.mjs all --apply` writes. A few hundred accounts took under a minute in tests on one machine; over the internet expect longer.
3. Run `recover.mjs all` once more after two minutes. `would write: 0` means everything is there. If step 2 stopped halfway, run it again with `--over-live` added: these are the new stores, not the live ones, so nothing is lost.
4. **This step changes the live site. The owner decides.** Dashboard, Workers & Pages, `clubfm-accounts`, Settings, Bindings: write down the store behind `ACCOUNTS` and behind `INBOX_DB`, then edit each to the new one and deploy. Do the same for `clubfm-backup`, and put the new ids in `worker-backup/wrangler.toml`, or its next deploy goes back to the old ones.
   - Check: sign in on the site in a private window with a test account and look at its saved lists. Without one, ask the owner to look at their own; nobody else signs in as the owner. Then look at `status/last.json` after the next copy.
   - Going back: set the same two bindings to the stores you wrote down. Don't delete the old ones.
5. **Pay nobody yet.** Claims paid since that copy read unpaid again. Compare every open claim with what was really sent in the game. If a payday ran since the copy or was running when it was made, an engineer looks before the site uses the new stores.
6. Players sign in again if asked. Scanner posts and other working tables that aren't account data start empty and fill up by themselves. `src/kinds.js` lists what isn't copied and why.

## E. The database alone (Cloudflare's Time Travel)
**Step 2 acts at once and has no trial run.** Built into Cloudflare, always on. It holds saved lists only once the site keeps them in the database (table `settings`); before that they are in the accounts store, which has no such history.
1. `npx wrangler d1 time-travel info <database name>` and write the current bookmark down: it is the way back.
2. `npx wrangler d1 time-travel restore <database name> --timestamp=<time, for example 2026-12-22T08:00:00Z>`

It turns back the **whole** database, scanner posts and claims too, and everything saved after that time is undone. For one player use C. It does not help when the database itself was deleted.

## What a restore leaves behind
Whenever a restore replaces something, the old state is first sealed in `accounts-backup/before/<copy name>/`. A recovery into empty stores replaces nothing and leaves nothing. That folder is not locked and is never cleaned up by itself: when a restore has been good for a month, its folder can be deleted by hand.

## If the recovery key is lost
Existing copies can't be opened by anyone. Make a new key on the recovery page, put its public half in `src/key.js` (and its fingerprint in `tests/backup-worker.mjs`), deploy, and the next copy opens with the new key.

## Rehearsing
Made-up accounts only. You need git and Node 22 or newer, no key and no sign-in. About a minute:
```
git clone --depth 1 https://github.com/maplefm/maplefm.github.io.git
cd maplefm.github.io
npm i --no-save wrangler@4
node --experimental-sqlite worker-backup/tools/cloud-test.mjs --local
```
The last line must read `all passed`. A line starting with `FAIL` names what broke. Warnings about SQLite are harmless.

- On the real Cloudflare: sign in first (`npx wrangler login`), then the last command without `--local`. It makes three test stores (accounts store, database, bucket) and deletes them. About 6 minutes. If it can't delete one, it prints the name to delete by hand.
- Every week by itself on GitHub (`backup-rehearsal` in smoke.yml).
