# Sealed key copy

Makes a sealed copy of INBOX_KEY that only the owner's recovery key opens (the public half is in `worker-backup/src/key.js`). It changes no secret, no backup and no stored file.

| File | What it does |
|---|---|
| `seal-job.mjs`, run by `.github/workflows/key-copy.yml` | By hand only. Tries the key on stored copies, locks it to the public recovery key, stores the sealed file and reads it back |
| `page.mjs`, `owner-keys.mjs` | Builds the owner's offline page, which tells whether a file or a pasted text holds the right key. Never commit the built page |
| `open-backup.mjs` | Opens stored copies with the sealed file and the recovery key |

The job runs only on main, only when the repository's owner starts it, never as a re-run, and only at the commit typed in. It has no rights on this repository, uses no third-party action, and prints only lines of known shapes.

Tests, with made-up keys only: `tests/key-copy.mjs`, `tests/key-copy-real.py`, `tests/key-copy-page.mjs`. The guide for the owner and for maintainers is kept with the project's private records.
