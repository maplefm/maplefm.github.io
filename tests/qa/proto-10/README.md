Build of the approved designs (Mega Deals, phone layout 1, Sold 1) for engine runs and for independent review.
Base: 3b2b0beb5 (PR 1039's head). overlay/ holds every changed or new file at its site path. Not released.
Run: see check.cjs. Results to results/<engine>.txt please.

Thread 02 copy (Dec 22 ~04:00Z): overlay/ (refreshed 03:40Z) is stored here as build.patch (diff -U0 against 3b2b0beb5, board.min.js left out and rebuilt with tools/bust.py's esbuild command; checked byte-identical), so no minified copy of the real names in board.js lands under tests/.
