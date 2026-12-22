Build of the approved designs (Mega Deals, phone layout 1, Sold 1) for engine runs and for independent review. Not released.
Refreshed Dec 22 about 04:00Z. Base: main 89e0e6b3c. overlay/ holds every changed or new file at its site path, and it
includes PR 1038 (0cdc31489) and PR 1039, because the design will follow both.
Copy overlay/ over a checkout of that main, then see check.cjs. Results to results/<engine>.txt please.

Thread 02 copy (Dec 22 ~04:00Z): overlay/ is stored here as build.patch (diff -U0 against 89e0e6b3c, board.min.js left out and rebuilt with tools/bust.py's esbuild command; checked byte-identical), so no minified copy of the real names in board.js lands under tests/.

Refreshed Dec 22 ~05:00Z to the defects thread's overlay-2/ build (same base 89e0e6b3c; phone tabs Prices and Trade, computer front page with prices on the first screen, map pin, screen-reader names, 200% zoom, star tap area). board.min.js again rebuilt byte-identical.
