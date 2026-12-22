# Front page prototypes (Dec 22 2026)
Three designs, one overlay. Not linked from the site and not loaded by any live page.
- `<html data-front="a">`: search page. `b`: price board with a side panel. `c`: price list with deals and sales beside it.
- Base: the build of draft PR 1060 (8224c4168d0). Add `front.css` in the head and `front.js` at the end of the body of its index.html.
- Reads only what the page already loads, plus /data/sitesearch.json. No AI, no new service, no cost. Last look-ups stay in the browser (localStorage `fm-front-recent`).
- `icons.json`: item name to icon id, taken from data/itemdb.json.
