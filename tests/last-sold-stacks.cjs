// Last sold on the item card: the newest sale whose count is known, never one whose count wasn't read or is only guessed.
// A card with no such sale has no Last sold. Sales and listing tables leave such a count out: no 1, no guess, no note.
// Runs the board's own functions on made-up sales (no real names).
//   node tests/last-sold-stacks.cjs [path/to/board.js]
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(process.argv[2] || path.join(__dirname, "..", "assets", "board.js"), "utf8");
const fails = []; let checks = 0;
const ok = (c, name, extra) => { checks++; if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name + (c || extra === undefined ? "" : " | " + JSON.stringify(extra))); };
const css = fs.readFileSync(path.join(__dirname, "..", "assets", "board.css"), "utf8");
const done = () => { console.log(`\n${checks - fails.length}/${checks} passed`); process.exit(fails.length ? 1 : 0); };
const a = src.indexOf("function countUnread("), b = src.indexOf("function priceV2(");
ok(a > 0 && b > a, "board.js has the card's Last sold rules"); if (!(a > 0 && b > a)) done();
// declared once: a second function of the same name later in board.js would win, and this test would never see it
for (const f of ["countUnread", "saleStacks", "countKnown", "countGuessed", "lastThree", "knownSale", "shownU", "rowPrice"]) { const n = (src.match(new RegExp("function " + f + "\\(", "g")) || []).length; ok(n === 1, "function " + f + " is declared exactly once in board.js", n); }
const IDS = { "Charm A": 5130000, "Scroll B": 2040000, "Chair C": 3010001, "Bulb H": 3990012, "Table J": 3000078, "Chest K": 3020001, "Shades D": 1027002, "Ore E": 4001007, "Star G": 2070000 }, SUB = { "Star G": "Thrown", "Scroll B": "Scroll" };
const median = (a) => { a = a.slice().sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const ctx = { median, OFF_LADDER_WHO: { Partner: 1 }, idOf: (n) => IDS[n] || 0, subKind: (n) => SUB[n] || "" };
vm.createContext(ctx); vm.runInContext(src.slice(a, b) + "\nthis.knownSale = knownSale; this.lastThree = lastThree;", ctx);
const H = 36e5, T = 1.8e12, S = (who) => (u, h, q, more) => Object.assign({ who, u, p: u * (q || 1), t: T - h * H, q: q || 1 }, more || {}), P = S("Partner"), W = S("Watcher");
const L = (item, sales, more) => { const r = ctx.knownSale(Object.assign({ item, typ: 44444, sales }, more || {})); return r && r.u; };
ok(L("Charm A", [P(108000, 0.1), W(37899, 5)]) === 37899, "the newest sale's count wasn't read: the newest one with a known count is shown");
ok(L("Charm A", [P(44000, 0.1)]) === null, "also at a usual price: no Last sold when no sale has a known count");
ok(L("Charm A", [W(9, 30), W(37899, 5), W(50000, 9)]) === 37899, "the newest known sale, whatever the order of the list");
ok(L("Charm A", [W(108000, 0.1), P(37899, 0.5)]) === 108000, "a high price with a read count is shown: nothing is judged by its price");
ok(L("Charm A", [P(4000, 0.1, 10, { qg: 1 })]) === null, "a count guessed from the usual stack is not known");
ok(L("Charm A", [P(4000, 0.1, 10, { qg: 2 })]) === 4000, "a count read for the same listing by another look is known");
ok(L("Charm A", [P(4000, 0.1, 5)]) === 4000, "a count that came with the sale is known");
ok(L("Shades D", [P(9e6, 0.1)]) === 9e6 && L("Someone's Cap", [P(9e6, 0.1)], { equip: true }) === 9e6, "equipment is always one");
ok(L("Chair C", [P(100, 0.1)]) === 100, "a chair is always one"); ok(["Bulb H", "Table J", "Chest K"].every((n) => L(n, [P(100, 0.1)]) === null && L(n, [P(100, 0.1), W(90, 5)]) === 90), "ornaments, furniture and chests can be sold together: only a read count is shown"); ok(L("Star G", [P(9000, 0.1)]) === 9000, "throwing stars sell as one set");
ok(L("Ore E", [P(100, 0.1)]) === null && L("Scroll B", [P(100, 0.1)]) === null, "ores and scrolls can be sold together");
ok(L("Unknown F", [P(100, 0.1)]) === null && L("Unknown F", [W(100, 0.1)]) === 100, "an item without a game id counts as one that can be sold together");
ok(L("Charm A", []) === null && ctx.knownSale({ item: "Charm A" }) === null, "no sales, no Last sold");
const i0 = src.indexOf("var lastS = "), card = src.slice(i0, i0 + 1000);
ok(/var lastS = knownSale\(i\);/.test(card) && /else if \(lastS\) \{/.test(card), "the card's Last sold is that sale, and is left out without one");
ok(/money\(lastS\.p\)/.test(card) && /M\(lastS\.u\) \+ " each"/.test(card) && /" · stack of " \+ lastS\.q/.test(card), "a small stack shows its price, the price each and its size");
ok(!/count not read ·|"count not read"|may be a stack"/.test(src), "no note about a count in doubt on the card");
const r0 = src.indexOf("function listRow("), row = src.slice(r0, r0 + 3200);
ok(!/may be a |"may be |"not read"\)\); li\.appendChild\(lq\)/.test(row.slice(0, row.indexOf("var shop = "))) && !/\.lqn::before/.test(css), "no note about a count in doubt in the sales and listing tables");
ok(/var unread = blank \|\| !countKnown\(i, x\);/.test(row) && /unread \? null : whole \? "1 stack"/.test(row) && /\.lq\.lqn::after \{ content: none; \}/.test(css), "a count that isn't known leaves Stock empty: no 1 and no guess");
ok(/money\(whole \|\| guessed \? x\.p : x\.u\)/.test(row) && /if \(!mixed && !guessed && \(x\.n > 1 \|\| x\.q > 1\)\)/.test(row), "a guessed count: the price that was read, no size and no price each");
// Stock column and its sort, from the board's own functions
const sa = src.indexOf("  var SORTS = {"), sb = src.indexOf("\n  // the same sorts as the column headings"), ka = src.indexOf("  function stocked("), kb = src.indexOf("\n", ka);
Object.assign(ctx, { sname: (x) => x.who, pubT: (x) => x.t, listRank: () => 0 }); vm.runInContext(src.slice(sa, sb) + src.slice(ka, kb) + "\nthis.sortRows = sortRows; this.stocked = stocked;", ctx);
const C = { item: "Charm A" }, guess = P(100, 1, 11, { qg: 1 }), noCount = P(900, 2), one = W(300, 3), five = W(200, 4, 5), by = (k) => ctx.sortRows(C, [noCount, guess, one, five], k, true).map((x) => x.p).join();
ok(by("stock") === "1000,300,1100,900", "Most in stock: known counts first, rows without a count last", by("stock"));
ok(by("-stock") === "300,1000,1100,900", "the other way round, rows without a count still come last", by("-stock"));
ok(by("price") === "1000,300,900,1100", "Lowest price: a row with a guessed count stands by the price it shows, never by a price each worked out from the guess", by("price"));
ok(ctx.stocked(C, [noCount, guess]) === false && ctx.stocked(C, [guess, five]) === true, "no Stock column when no count above 1 is known");
// Last 3, middle price: the newest three sales with a known count
const M3 = (...s) => ctx.lastThree(C, s);
ok(M3(W(10, 1), P(500, 2), W(30, 3), P(7, 4, 11, { qg: 1 }), W(20, 5), W(99, 6)) === 20, "last three: unread and guessed counts are left out, the newest three known ones count");
ok(M3(W(10, 1), P(500, 2), W(30, 3)) === 0 && M3() === 0, "fewer than three known sales: no last three");
ok(/it\.last3 = !it\.equip \? lastThree\(it, l3\) :/.test(src), "the board's last three uses it");
// Cheapest now: never a listing whose count is only guessed
const na = src.indexOf("  function floorOf("), nb = src.indexOf("  // The public board leaves a fresh deal out");
Object.assign(ctx, { staleCheap: () => false }); vm.runInContext(src.slice(na, nb) + "\nthis.nowEligible = nowEligible;", ctx);
const EL = (buy) => ctx.nowEligible({ item: "Charm A", typ: 100, buy }, T).map((x) => x.p).join();
ok(EL([P(90, 1, 11, { qg: 1 }), one, P(900, 2)]) === "300,900", "a guessed stack isn't picked; listings with a real price are", EL([P(90, 1, 11, { qg: 1 }), one, P(900, 2)]));
ok(EL([P(90, 1, 11, { qg: 1 })]) === "" && EL([P(90, 1, 11, { qg: 2 }), W(95, 1, 5)]) === "990,475", "only guessed ones: no pick; a count that was read stays");
const front = fs.readFileSync(path.join(__dirname, "../assets/front.js"), "utf8");
ok(/F\.money\(F\.rowPrice\(i, l\)\)/.test(front) && !/F\.money\(l\.u\)/.test(front) && /rowPrice: rowPrice,/.test(src), "the front page's cheapest shops show the price a row is listed by, never one worked out from a guess");
ok(/!i \|\| countGuessed\(i, l\)\) return;/.test(src) && /x\.st !== "sold" && !countGuessed\(i, x\); \}\)\.reduce/.test(src), "no deal alert and no highlighted row on a guessed count");
// Price by stack: sizes that were read, three copies of each
const pa = src.indexOf("  function buyList("), pb = src.indexOf("  // the same sizes for the item pages");
Object.assign(ctx, { linkOn: () => false, linkHit: () => false, fmt: String }); vm.runInContext(src.slice(pa, pb) + "\nthis.stackModel = stackModel;", ctx);
const three = (f) => [0, 1, 2].map((k) => f(k)), SM = (sales) => { const r = ctx.stackModel({ item: "Charm A", sales, buy: [] }); return r && r.map((g) => g.q + "x" + g.sold.length).join(); };
const ones = three((k) => W(100 + k, 1 + k, 1, { s: "a" + k })), elevens = (more) => three((k) => P(90 + k, 1 + k, 11, Object.assign({ s: "b" + k }, more)));
ok(SM(ones.concat(elevens())) === "1x3,11x3", "sizes that were read have their box", SM(ones.concat(elevens())));
ok(SM(ones.concat(elevens({ qg: 1 }))) === null && SM(ones.concat(elevens().slice(0, 2))) === null, "a guessed size, or one read twice only, has none");
const c0 = src.indexOf("var cat0 = category(name), qty = r.q || 1;"), build = src.slice(c0, c0 + 2500);
ok(/qty = bundleSeen\[sl \+ "\|" \+ name \+ "\|" \+ r\.p\]; qg = 2;/.test(build) && /\{ qty = ub\.n; qg = 1; \}/.test(build) && /qty: qty, cat: cat0, qg: qg \}/.test(build), "the board marks where a filled-in count came from");
ok(/if \(o\.qg\) l\.qg = o\.qg;/.test(src) && /if \(qg\) seen\[key\]\.qg = qg;/.test(src), "the mark reaches every sale and listing the board builds");
ok(/dm3\[1\]\.replace\(\/\\\.0\$\/, ""\) \+ " times last/.test(src), "the out-of-date line says 10 times, not 10.0 times");
done();
