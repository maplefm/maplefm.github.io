# Sealed key copy

Makes a sealed copy of INBOX_KEY that only the owner's recovery key opens (the public half is in `worker-backup/src/key.js`). It changes no secret, no backup and no stored file.

| File | What it does |
|---|---|
| `seal-job.mjs`, run by `.github/workflows/key-copy.yml` | By hand only. Tries the key on stored copies, locks it to the public recovery key, stores the sealed file and reads it back |
| `page.mjs` | Builds the owner's offline page, which tells whether a file or a pasted text holds the right key. Never commit the built page |
| `open-backup.mjs` | Opens stored copies with the sealed file and the recovery key |

Tests, with made-up keys only: `tests/key-copy.mjs`, `tests/key-copy-real.py`, `tests/key-copy-page.mjs`. The guide for the owner and for maintainers is kept with the project's private records.

Limits of how the repository's secrets are protected are recorded privately.
