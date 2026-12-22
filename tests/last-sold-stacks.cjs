// Last sold on the item card (owner decision CF-030, Dec 22 2026). The card shows the newest sale, always: never an older
// one in its place. When that sale's count wasn't read (the partner feed sends none) and it costs 2x or more what the item
// sells for, on an item that can stack, the card adds "may be a stack". A sale whose count was read shows the stack's price
// with the price each. Under the label the card writes what is known of the count, visible on phones too (owner v06
// section 5): "1 sold", "stack of N", or "count not read"; sales and listing tables say "not read" instead of 1.
// Runs the board's own functions on made-up sales (no real names).
//   node tests/last-sold-stacks.cjs [path/to/board.js]
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(process.argv[2] || path.join(__dirname, "..", "assets", "board.js"), "utf8");
const fails = []; let checks = 0;
const ok = (c, name, extra) => { checks++; if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name + (c || extra === undefined ? "" : " | " + JSON.stringify(extra))); };
const css = fs.readFileSync(path.join(__dirname, "..", "assets", "board.css"), "utf8");
const done = () => { console.log(`\n${checks - fails.length}/${checks} passed`); process.exit(fails.length ? 1 : 0); };
const a = src.indexOf("var AMMO = {"), b = src.indexOf("function priceV2(");
ok(a > 0 && b > a, "board.js has the card's Last sold rules (newestSale, maybeStack)");
if (!(a > 0 && b > a)) done();
// every rule this test runs is declared once in the whole file: a second function with the same name later in board.js
// wins (hoisting), and the test, which cuts the rules out by text, would never see it (Dec 22 2026: a second canStack(name,
// cat) at line 1236 replaced the card's, so equipment cards said "count not read")
for (const f of ["saleStacks", "saleCount", "maybeStack", "newestSale", "countUnread"]) {
  const n = (src.match(new RegExp("function " + f + "\\(", "g")) || []).length;
  ok(n === 1, "function " + f + " is declared exactly once in board.js", n);
}
const card = src.slice(src.indexOf("var lastS = "), src.indexOf("var lastS = ") + 1200);
ok(/var lastS = newestSale\(i\);/.test(card), "the card's Last sold is the newest sale");
ok(/maybeStack\(i, lastS\)/.test(card) && /var lnote = saleCount\(i, lastS\);/.test(card) && /if \(lnote\) hs\.lastChild\.insertBefore\(el\("small", "hnote" \+ \(lnote\[2\] \? "" : " hinfo"\), lnote\[0\]\)/.test(card), "the card writes what is known of the count under its label, visible without hover");
const row = src.slice(src.indexOf("function listRow("), src.indexOf("function listRow(") + 2600);
ok(/var unread = !\(x\.n > 1\) && countUnread\(x\) && saleStacks\(i\);/.test(row) && /if \(unread\) lq\.appendChild\(el\("small", "unk", "not read"\)\)/.test(row) && /"lq" \+ \(unread \? " lqn" : ""\)/.test(row) && /\.lq\.lqn::before \{ content: "count "; \}/.test(css) && /\.lq\.lqs::after \{ content: " sold"; \}/.test(css), "sales and listing tables say a count was not read instead of showing 1");
ok(/lsk \? "lsk" : null/.test(card), "a possible stack gets its own class (styled, testable)");
ok(/if \(!lsk && \(lastS\.q \|\| 1\) > 1/.test(card) && /short\(lastS\.u\) \+ " each"/.test(card), "a sale whose count was read shows the price each");
ok(!/lastSold\(/.test(src), "nothing swaps the newest sale for an older one (no lastSold skip)");
const IDS = { "Charm A": 5130000, "Scroll B": 2040000, "Rack C": 3000078, "Shades D": 1027002, "Ore E": 4001007, "Arrow F": 2060000, "Star G": 2070000 };
const SUB = { "Arrow F": "Arrow", "Star G": "Thrown", "Charm A": "Cash", "Ore E": "Monster Drop", "Rack C": "Furniture", "Scroll B": "Scroll" };
const ctx = { idOf: (n) => IDS[n] || 0, subKind: (n) => SUB[n] || "", fmt: (n) => String(n) };
vm.createContext(ctx); vm.runInContext(src.slice(a, b) + "\nthis.newestSale = newestSale; this.maybeStack = maybeStack; this.saleCount = saleCount;", ctx);
const H = 36e5, T = 1.8e12;
const P = (u, h, q) => ({ who: "Partner", u, p: u * (q || 1), t: T - h * H, q: q || 1 });
const W = (u, h, q) => ({ who: "Watcher", u, p: u * (q || 1), t: T - h * H, q: q || 1 });
const N = (i) => { const r = ctx.newestSale(i); return r && r.u; };
const M = (i) => ctx.maybeStack(i, ctx.newestSale(i));
const charm = (sales, extra) => Object.assign({ item: "Charm A", typ: 44444, sales }, extra || {});
// the Dec 22 case: newest partner sale at 108K, Sells for 44.4K: shown, and labelled
ok(N(charm([P(108000, 0.1), P(37899, 0.5)])) === 108000, "the newest sale is shown, never replaced (108K stays 108K)");
ok(M(charm([P(108000, 0.1), P(37899, 0.5)])) === true, "...and is labelled may be a stack (Safety Charm case)");
ok(M(charm([P(88888, 0.1)])) === true, "exactly 2x is labelled");
ok(M(charm([P(88887, 0.1)])) === false, "just under 2x is not labelled");
ok(M(charm([W(108000, 0.1)])) === false, "our own scanner's sale (count read) is not labelled");
ok(M(charm([P(108000, 0.1, 3)])) === false, "a sale with a real count over 1 is not labelled");
ok(M(charm([P(10, 0.1)])) === false, "low sales are not labelled (a pricing-rule question, CF-028)");
ok(M(charm([P(108000, 0.1)], { equip: true })) === false, "items the board marks as equipment are never labelled");
ok(M({ item: "Shades D", typ: 149999, sales: [P(999999, 0.1)] }) === false, "equipment ids are never labelled (they can't stack)");
ok(M({ item: "Ore E", typ: 25999, sales: [P(70000, 0.1)] }) === true, "etc items stack and are checked");
ok(M({ item: "Arrow F", typ: 300, sales: [P(1500, 0.1)] }) === false, "arrows are left to their own rule");
ok(M({ item: "Star G", typ: 3000, sales: [P(9000, 0.1)] }) === false, "throwing stars are left alone (priced per set)");
ok(M(charm([P(1000, 0.1)], { typ: 99 })) === false, "Sells for under 100 mesos is no yardstick");
ok(M(charm([P(1000, 0.1)], { typ: 100 })) === true, "from 100 mesos the label applies");
ok(M(charm([P(1000, 0.1)], { typ: 0 })) === false, "with no Sells for, no label");
ok(M({ item: "Unknown F", typ: 100, sales: [P(1000, 0.1)] }) === false, "an item with no game id is left alone");
ok(M(charm([W(30000, 0.1), P(108000, 0.5)])) === false, "only the newest sale counts: an older high one changes nothing");
ok(N(charm([])) === null && ctx.maybeStack(charm([]), null) === false, "no sales: nothing shown, no label");
ok(N({ item: "Charm A", typ: 44444 }) === null, "missing sales list: nothing shown");
// what the card says of the count (owner v06 section 5): known single, known stack, count not read
const C = (i) => { const r = ctx.saleCount(i, ctx.newestSale(i)); return r && r[0]; };
ok(C(charm([P(108000, 0.1)])) === "count not read · may be a stack", "an unread count at 2x or more: count not read, may be a stack");
ok(C(charm([P(40000, 0.1)])) === "count not read", "an unread count at a usual price still says the count wasn't read");
ok((ctx.saleCount(charm([P(40000, 0.1)]), P(40000, 0.1)) || [])[2] === 1 && (ctx.saleCount(charm([W(40000, 0.1)]), W(40000, 0.1)) || [])[2] === 0, "unread counts are warnings, read counts are plain notes");
ok(C(charm([W(40000, 0.1)])) === "1 sold", "a single read by our watchers: 1 sold");
ok(C(charm([W(40000, 0.1, 5)])) === "stack of 5", "a stack read by our watchers: stack of 5");
ok(C(charm([W(40, 0.1, 200)])) === "200 sold · price each", "a big stack read by our watchers: N sold, price each");
ok(C({ item: "Shades D", typ: 5e6, equip: true, sales: [P(9e6, 0.1)] }) === null, "equipment gets no count note (it never stacks)");
ok(C({ item: "Rack C", typ: 100, sales: [P(100, 0.1)] }) === null && M({ item: "Rack C", typ: 100, sales: [P(1000, 0.1)] }) === false, "setup items (furniture, chairs) never stack: no count note, no may-be-a-stack");
ok(C({ item: "Ore E", typ: 100, sales: [P(100, 0.1)] }) === "count not read" && C({ item: "Unknown F", typ: 100, sales: [P(100, 0.1)] }) === null, "items without a game id get no count note");
ok(ctx.saleCount(charm([]), null) === null, "no sale: no count note");
// a count the sale didn't carry but the board filled in (Dec 22 2026, thread 09 found 26 in Windia): guessed from the
// item's usual stack (qg 1) says "may be", as a warning; read for the same listing by another look (qg 2) is a read count
const G = (q, qg) => Object.assign(P(4000, 0.1, q), { qg });
const g1 = ctx.saleCount(charm([G(10, 1)]), G(10, 1)) || [], g2 = ctx.saleCount(charm([G(10, 2)]), G(10, 2)) || [];
ok(g1[0] === "may be a stack of 10" && g1[2] === 1 && /isn't confirmed/.test(g1[1]), "a count guessed from the usual stack: may be a stack of N, a warning", g1);
ok(g2[0] === "stack of 10" && g2[2] === 0 && /another scanner/.test(g2[1]), "a count read for the same listing by another look: stack of N, says by whom", g2);
const build = src.slice(src.indexOf("var cat0 = category(name), qty = r.q || 1;"), src.indexOf("var cat0 = category(name), qty = r.q || 1;") + 2500);
ok(/qty = bundleSeen\[sl \+ "\|" \+ name \+ "\|" \+ r\.p\]; qg = 2;/.test(build) && /\{ qty = ub\.n; qg = 1; \}/.test(build) && /qty: qty, cat: cat0, qg: qg \}/.test(build), "the board marks where a filled-in count came from");
ok(/if \(o\.qg\) l\.qg = o\.qg;/.test(src) && /if \(qg\) seen\[key\]\.qg = qg;/.test(src), "the mark reaches every sale and listing the board builds");
ok(/var guessed = !\(x\.n > 1\) && x\.q > 1 && x\.qg === 1 && saleStacks\(i\);/.test(row) && /\(guessed \? "may be " : ""\)/.test(row) && /else if \(guessed\) lq\.appendChild\(el\("small", "unk", "not read"\)\)/.test(row), "sales and listing tables say may be and not read for a guessed count");
const S = charm([P(108000, 0.1), P(37899, 0.5)]), before = JSON.stringify(S); ctx.maybeStack(S, ctx.newestSale(S));
ok(JSON.stringify(S) === before, "the sales list is not changed");
done();
