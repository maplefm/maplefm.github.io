// Arrows on the item card (owner decision CF-043, Dec 22 2026). Arrows sell one at a time and in bundles, and most sales
// carry no count, so when the last 7 days' prices (3 or more) don't agree (top tenth 10x or more the bottom tenth), the
// card says "Unclear" instead of a Sells for figure, and no deal, buying threshold or selling price is offered for it
// (owner v06 section 6). Runs the board's own priceUnclear() on made-up sales.
//   node tests/arrow-price-unclear.cjs [path/to/board.js]
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(process.argv[2] || path.join(__dirname, "..", "assets", "board.js"), "utf8");
const fails = []; let checks = 0;
const ok = (c, name) => { checks++; if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name); };
const done = () => { console.log(`\n${checks - fails.length}/${checks} passed`); process.exit(fails.length ? 1 : 0); };
const a = src.indexOf("var ARROWS = {"), b = src.indexOf("function priceV2(");
ok(a > 0 && b > a, "board.js has the arrow rule (priceUnclear)");
if (!(a > 0 && b > a)) done();
ok(/if \(unclear\) \{\s*hstat\("Sells for", el\("span", "hnone", "Unclear"\)[\s\S]{0,400}hnote\("may mix singles and bundles"\)/.test(src), "the card shows Unclear, with \"may mix singles and bundles\" (a possibility, not a fact)");
ok(!/sold singly and in bundles|Arrows sell one at a time and in bundles/.test(src), "no wording claims the bundles are proven");
ok(/var dl = i\.deal >= 0\.25 && !priceUnclear\(i\)/.test(src), "search results show no deal mark on an unclear arrow");
ok(/i\.deal >= 0\.15 && !priceUnclear\(i\) && \(i\.equip/.test(src), "Best Deals leaves out unclear arrows (no buying threshold)");
ok(/else if \(priceUnclear\(i\)\) \{ tr\.appendChild\(nameCell\(i\)\);[\s\S]{0,200}no safe selling price/.test(src) && /if \(i && !D\.preview && !priceUnclear\(i\)\) \{/.test(src), "Sell my items gives no selling price for an unclear arrow");
ok(/\} else if \(i\.v2 && i\.v2\.live && i\.typ\) \{/.test(src), "List at and Good buy under only show when the price is clear");
ok(/if \(unclear && !cw\) hnote\("single or bundle\?"\)/.test(src), "Cheapest now says \"single or bundle?\" on an unclear arrow");
ok(/if \(priceUnclear\(i\) && !i\.equip\) hs\.lastChild\.insertBefore\(el\("small", "hnote", "single or bundle\?"\)/.test(src), "Last sold says \"single or bundle?\" on an unclear arrow");
ok(/if \(i\.mv\[0\] != null && !priceUnclear\(i\)\)/.test(src), "an unclear arrow shows no 24h change");
ok(/if \(i\.mv\[x\[1\]\] == null \|\| priceUnclear\(i\)\) return;/.test(src), "an unclear arrow shows no 3 or 7 day change");
const SUB = { "Arrow A": "Arrow", "Bolt B": "Crossbow Bolt", "Star C": "Thrown", "Potion D": "Potion", "Bow E": "Bow" };
const ctx = { subKind: (n) => SUB[n] || "" };
vm.createContext(ctx); vm.runInContext(src.slice(a, b) + "\nthis.priceUnclear = priceUnclear;", ctx);
const NOW = 1.8e12, D = 864e5;
const S = (us, ageDays) => us.map((u, k) => ({ u, t: NOW - (ageDays || 0.5) * D - k * 1000 }));
const U = (item, us, extra, age) => ctx.priceUnclear(Object.assign({ item, sales: S(us, age) }, extra || {}), NOW);
ok(U("Bolt B", [1, 1, 1, 150, 200, 250, 300, 300, 300, 500, 1500]) === true, "a mix of 1-meso and bundle sales is unclear (Arrows for Crossbows case)");
ok(U("Arrow A", [4, 4, 4, 5, 5, 5, 4, 5, 4, 5]) === false, "sales that agree (Iron arrows at 4-5) keep their price");
ok(U("Arrow A", [300, 320, 333, 350, 400, 299, 310, 333, 350, 360]) === false, "bundles that agree keep their price");
ok(U("Arrow A", [100, 100, 100, 100, 100, 1000, 1000, 1000, 1000, 1000]) === true, "exactly 10x apart is unclear");
ok(U("Arrow A", [100, 100, 100, 100, 100, 999, 999, 999, 999, 999]) === false, "just under 10x is clear");
ok(U("Arrow A", [1, 1000]) === false, "fewer than 3 sales in 7 days: nothing to judge, card as before");
ok(U("Arrow A", [5, 5, 5]) === false, "3 agreeing sales are enough");
ok(U("Arrow A", [1, 1, 1, 1, 1, 300, 300, 300, 300, 300], null, 8) === false, "sales older than 7 days don't count (none left: card as before)");
ok(U("Arrow A", [1, 1000, 1]) === true, "3 sales that disagree are enough to say unclear");
ok(ctx.priceUnclear({ item: "Arrow A", sales: S([4, 4, 4], 0.5).concat(S([1, 300, 1000], 9)) }, NOW) === false, "only the last 7 days decide");
ok(U("Star C", [1, 1, 1, 1000, 1000, 1000]) === false, "throwing stars are not arrows (priced per set already)");
ok(U("Potion D", [1, 1, 1, 1000, 1000, 1000]) === false, "other items never get this");
ok(U("Arrow A", [1, 1, 1, 1000, 1000, 1000], { equip: true }) === false, "equipment never gets this");
ok(U("Bow E", [1, 1, 1, 1000, 1000, 1000]) === false, "a bow is not an arrow");
ok(U("Arrow A", [0, 0, 5, 5, 5]) === false, "sales with no price are ignored");
const I = { item: "Bolt B", sales: S([1, 300, 1000, 1, 300]) }, before = JSON.stringify(I); ctx.priceUnclear(I, NOW);
ok(JSON.stringify(I) === before, "the sales list is not changed");
done();
