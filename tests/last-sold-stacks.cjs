// Last sold on the item card (owner decision CF-030, Dec 22 2026). The card shows the newest sale, always: never an older
// one in its place. When that sale's count wasn't read (the partner feed sends none) and it costs 2x or more what the item
// sells for, on an item that can stack, the card adds "may be a stack". A sale whose count was read shows the stack's price
// with the price each. Runs the board's own functions on made-up sales (no real names).
//   node tests/last-sold-stacks.cjs [path/to/board.js]
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(process.argv[2] || path.join(__dirname, "..", "assets", "board.js"), "utf8");
const fails = []; let checks = 0;
const ok = (c, name, extra) => { checks++; if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name + (c || extra === undefined ? "" : " | " + JSON.stringify(extra))); };
const done = () => { console.log(`\n${checks - fails.length}/${checks} passed`); process.exit(fails.length ? 1 : 0); };
const a = src.indexOf("var AMMO = {"), b = src.indexOf("function priceV2(");
ok(a > 0 && b > a, "board.js has the card's Last sold rules (newestSale, maybeStack)");
if (!(a > 0 && b > a)) done();
const card = src.slice(src.indexOf("var lastS = "), src.indexOf("var lastS = ") + 1200);
ok(/var lastS = newestSale\(i\);/.test(card), "the card's Last sold is the newest sale");
ok(/maybeStack\(i, lastS\)/.test(card) && /if \(lsk\) hs\.lastChild\.insertBefore\(el\("small", "hnote", "may be a stack"\)/.test(card), "the card labels a possible stack \"may be a stack\", under its label");
ok(/lsk \? "lsk" : null/.test(card), "a possible stack gets its own class (styled, testable)");
ok(/if \(!lsk && \(lastS\.q \|\| 1\) > 1/.test(card) && /short\(lastS\.u\) \+ " each"/.test(card), "a sale whose count was read shows the price each");
ok(!/lastSold\(/.test(src), "nothing swaps the newest sale for an older one (no lastSold skip)");
const IDS = { "Charm A": 5130000, "Scroll B": 2040000, "Rack C": 3000078, "Shades D": 1027002, "Ore E": 4001007, "Arrow F": 2060000, "Star G": 2070000 };
const SUB = { "Arrow F": "Arrow", "Star G": "Thrown", "Charm A": "Cash", "Ore E": "Monster Drop", "Rack C": "Furniture", "Scroll B": "Scroll" };
const ctx = { idOf: (n) => IDS[n] || 0, subKind: (n) => SUB[n] || "" };
vm.createContext(ctx); vm.runInContext(src.slice(a, b) + "\nthis.newestSale = newestSale; this.maybeStack = maybeStack;", ctx);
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
const S = charm([P(108000, 0.1), P(37899, 0.5)]), before = JSON.stringify(S); ctx.maybeStack(S, ctx.newestSale(S));
ok(JSON.stringify(S) === before, "the sales list is not changed");
done();
