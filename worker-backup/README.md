# Accounts backup

Switched on Dec 22 2026 on the owner's yes, locked to the owner's public key (fingerprint `5cd6d0b51ae5780a`). Whether it is running right now: the watchdog's "Accounts backup" line and `accounts-backup/status/` in the private bucket, never this file.

A small Cloudflare Worker of its own. Every 6 hours it copies what players saved, seals the copy, stores it in the private bucket, reads it back and only then lists it. In the hours between, it re-reads stored copies. It has no web address and holds no secret.

| Question | Answer |
|---|---|
| What starts it | Cloudflare's own timer, hourly at :41 |
| What it reads | The accounts store (KV) and the account tables in `INBOX_DB`. `src/kinds.js` lists every kind and says why it is copied or not |
| What it writes | Only `accounts-backup/` in the private bucket. A finished part can't be written over |
| Credentials | None. It holds the owner's PUBLIC key, which can lock a copy but not open one |
| Who can open a copy | Only the holder of the recovery key: the owner |
| Claude or the owner's computer off | No effect |
| Cloudflare down | No copy until it is back, then the next hour makes one |
| A run fails | A marker says so and the next hour tries again |
| Who notices | `tools/backupwatch.py` on GitHub, hourly, lists the file names. Late, damaged, much smaller, not covering something new, or silent: the watchdog reports it to the owner as for any other check |
| How long copies stay | All for 31 days, then one of each week for 26 weeks (its first complete, undamaged one if there is any), always the newest 8. Nothing is deleted while the newest copy is incomplete or under review |
| Rehearsals | Weekly on GitHub with made-up accounts (`backup-rehearsal` in smoke.yml). With the real key: the owner, `recovery-page` part 2, a few times a year |

## A copy
- `v1/<time>-<random>/part-0001 ...`: records, gzip, AES-256-GCM with a key made for this copy.
- `v1/<id>/manifest.json`: written last. Counts per kind, hashes, and the copy's key locked to the public key (ECDH P-256, HKDF-SHA256, AES-256-GCM).
- `status/`: empty files whose names say how each run went, and `last.json` with counts for the owner's totals page.
- States: `ok`. `incomplete`: good, but something is left out. Either the store holds a kind nobody classified (its value was not read; add it to `src/kinds.js`), or up to 5 records could not be read (`unread` in the manifest). The marker `<id>.left-<records>-<tables>` and `left_out` in `last.json` say how much. While copies are incomplete, no earlier copy is deleted. More than 5 looks like an outage: no copy, tried again the next hour. If two runs in a row fail that way, the third accepts up to a tenth of all records missing. Their names are in the manifest's `left`, sealed; `recover.mjs check` counts them. `review`: complete, but a core kind is empty, has over 10% fewer records or holds over 25% less. After a person has looked, an empty file `accept/<id>` makes it the new normal.

## Switching on (each step needs the owner's yes)
1. The owner opens the recovery page (built by `tools/recovery-page.mjs`), makes the key, saves it twice, sends the PUBLIC key.
2. Put the public key in `src/key.js`, merge with green checks.
3. Deploy from the owner's signed-in wrangler: copy the database id, database name and bucket name from the live site server's settings into a scratch copy of `wrangler.toml`, then `npx wrangler deploy --config <that copy>`. Check afterwards: 3 bindings, one timer, no route, no address, and the site server untouched.
4. Bucket lock (Cloudflare's own protection, so not even a deploy mistake can remove a copy): `npx wrangler r2 bucket lock add <bucket> accounts-backup-30d accounts-backup/v1/ --retention-days 30`. It covers this folder only.
5. Within the hour the first copy appears. The owner downloads its files from the bucket and tests them on the recovery page.
6. Set `ACCOUNTS_BACKUP_ON: "1"` in watchdog.yml.

Going back: delete the Worker's timer (or the Worker). Stored copies stay.

## A second home (built Dec 22 2026, switched off)
`tools/backupoutside.py`, daily from `accounts-outside.yml`: the newest finished copy, still sealed, goes into the private archive on GitHub as a file of the release `account-backups`, is read back and compared. The site server hands out finished sealed copies to the pump's key for this (`SEALED_KEY`), read only. The watchdog's line is "Accounts backup elsewhere".
- Every run reads the newest stored copy and the 6 not read for longest again and compares them with the fingerprint in their label. The release's text lists what must be there. A copy that is damaged or gone is fetched again while Cloudflare still has it; otherwise it is reported as lost for three days.
- The watchdog's check reads no copy itself. It tells: none, none complete, older than 62 hours, damaged or gone, lost, not read again for 21 days, dated in the future, or the archive no longer private. GitHub not answering is told after 6 hours, everything else at once.
- Kept: 31 days, then one of each week for 26 weeks (a complete one if there is any), never fewer than 8. No lock: whoever can write to the archive can delete them. They protect against losing Cloudflare; the lock in the bucket protects against deletion.
- The archive is split once a year (first on Dec 31 2026). The next run makes the release in the new repository by itself. Copies from before stay in the old one, and nothing thins them out there: delete that release by hand half a year later. `ARCHIVE_TOKEN` has to reach the new repository with write access to its contents. Until the first run after a split the watchdog says that no copy is stored. While the name points to a moved repository, the job stops and says so.
- Same recovery key. Losing it makes these useless too.
- Before every copy the job asks the server for three things its key must not get (the status file, a copy kept before a restore, any other name). If one is handed out, or the answer is unclear, nothing is copied.
- Switching on (the owner's yes): deploy the site server with `SEALED_KEY`, set `ACCOUNTS_OUTSIDE_ON` to "1" in both workflows, run the job once by hand, look at the watchdog's line.
- Going back: both switches to "0", take `SEALED_KEY` out with the next deploy. Stored files can be deleted under Releases.

## Recovering
Step by step, for a person without any AI: [RECOVERY.md](RECOVERY.md). In short:
Putting real records back is always the owner's separate decision. `tools/recover.mjs` counts first and writes only with `--apply`.
- It removes nothing the copy doesn't have. Before it writes over anything, it seals what is there now (a player may have saved since the copy) with the same key, stores it under `accounts-backup/before/<id>/`, opens it again, and only then writes. If that fails, nothing is written. To undo: the same command with `--copy <id>`.
- A record that changes again after that is left alone and counted. Run it again.
- `before/` is never cleaned up by itself, the bucket lock doesn't cover it, and the hourly watch doesn't look at it.
- One player: `recover.mjs one ACCOUNT_ID`. Their lists go back as the newest save, or their own devices would put the damaged ones back.
- Everything: create a new store and database, name them in the config, `recover.mjs all --apply`, check, then point the site server at them. It refuses stores that already hold accounts, unless `--over-live` is added (the owner's decision).
- The database alone, last 30 days: Cloudflare's Time Travel is quicker.

## Limits
- A copy is not one instant: each record is read at some moment during the run (seconds).
- Up to 6 hours of changes can fall between two copies. `settings_old` covers part of that for saved lists.
- Copies live in the same Cloudflare account as the originals. They protect against mistakes, bugs and damage, not against losing the whole account. A second place is a later decision.
- A saved value that starts with a UTF-8 byte order mark may lose those three bytes. The server writes none.
- Lose the recovery key and no copy can be opened. That is why it is saved twice and tested.
- Whoever can deploy to this Cloudflare account could store a false copy. The lock stops them changing an old one.
- `tools/cloud-test.mjs` rehearses a recovery on the real Cloudflare in test stores of its own.
