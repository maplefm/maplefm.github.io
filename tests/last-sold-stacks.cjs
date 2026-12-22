// Last sold on the item card (finding I-2, Dec 22 2026). The partner feed sends no quantity, so a stack it saw sell
// arrives as one item at the whole stack's price: 3 Safety Charms for 108K showed "Last sold 108K" beside "Sells for 44K".
// The card now passes over a sale whose count wasn't read when it costs 2x or more what the item sells for, on items
// that can stack. Runs the board's own lastSold() on made-up sales (no real names).
//   node tests/last-sold-stacks.cjs [path/to/board.js]
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(process.argv[2] || path.join(__dirname, "..", "assets", "board.js"), "utf8");
const fails = []; let checks = 0;
const ok = (c, name, extra) => { checks++; if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name + (c || extra === undefined ? "" : " | " + JSON.stringify(extra))); };
const a = src.indexOf("function countUnread("), b = src.indexOf("function priceV2(");
ok(a > 0 && b > a, "board.js has the card's lastSold() rule");
if (!(a > 0 && b > a)) { console.log(`\n${checks - fails.length}/${checks} passed`); process.exit(1); }
// the card must use it
ok(/var lastS = lastSold\(i\);/.test(src), "the item card's Last sold line uses lastSold()");
const IDS = { "Charm A": 5130000, "Scroll B": 2040000, "Rack C": 3000078, "Shades D": 1027002, "Ore E": 4001007 };
const ctx = { idOf: (n) => IDS[n] || 0 };
vm.createContext(ctx); vm.runInContext(src.slice(a, b) + "\nthis.lastSold = lastSold;", ctx);
const H = 36e5, T = 1.8e12;
const P = (u, h, q) => ({ who: "Partner", u, t: T - h * H, q: q || 1 });
const W = (u, h, q) => ({ who: "Watcher", u, t: T - h * H, q: q || 1 });
const L = (i) => { const r = ctx.lastSold(i); return r && r.u; };
// the Dec 22 case: newest partner sale is a 3-stack read as one
ok(L({ item: "Charm A", typ: 44444, sales: [P(108000, 0.1), P(37899, 0.5), P(41000, 3)] }) === 37899, "stack read as 1 at 2.4x is passed over (Safety Charm case)");
ok(L({ item: "Charm A", typ: 44444, sales: [P(88888, 0.1), P(40000, 1)] }) === 40000, "exactly 2x is passed over");
ok(L({ item: "Charm A", typ: 44444, sales: [P(88887, 0.1), P(40000, 1)] }) === 88887, "just under 2x is still shown");
ok(L({ item: "Charm A", typ: 44444, sales: [W(108000, 0.1), P(40000, 1)] }) === 108000, "our own watcher's sale (count read) is shown even when high");
ok(L({ item: "Charm A", typ: 44444, sales: [P(108000, 0.1, 3), P(40000, 1)] }) === 108000, "a partner sale with a real count over 1 is shown");
ok(L({ item: "Charm A", typ: 44444, sales: [P(108000, 0.1)] }) === 108000, "with no other sale, the newest still shows");
ok(L({ item: "Charm A", typ: 44444, sales: [P(108000, 0.1), P(120000, 2)] }) === 108000, "when every sale is high, the newest still shows");
ok(L({ item: "Charm A", typ: 44444, sales: [P(10, 0.1), P(40000, 1)] }) === 10, "low sales are not touched (that is P1, a pricing-rule question)");
ok(L({ item: "Shades D", typ: 149999, sales: [P(999999, 0.1), P(149999, 25)] }) === 999999, "equipment never changes (it can't stack)");
ok(L({ item: "Charm A", equip: true, typ: 44444, sales: [P(108000, 0.1), P(40000, 1)] }) === 108000, "items the board marks as equipment never change");
ok(L({ item: "Ore E", typ: 25999, sales: [P(70000, 0.1), P(29000, 8)] }) === 29000, "etc items stack and are checked");
ok(L({ item: "Charm A", typ: 99, sales: [P(1000, 0.1), P(90, 1)] }) === 1000, "Sells for under 100 mesos is no yardstick (1-meso Sells for), newest shows");
ok(L({ item: "Charm A", typ: 100, sales: [P(1000, 0.1), P(90, 1)] }) === 90, "from 100 mesos the rule applies");
ok(L({ item: "Rack C", typ: 0, sales: [P(100000, 0.1), W(19999, 9)] }) === 100000, "with no Sells for, the newest shows");
ok(L({ item: "Unknown F", typ: 100, sales: [P(1000, 0.1), P(100, 9)] }) === 1000, "an item with no game id is left alone");
ok(L({ item: "Charm A", typ: 44444, sales: [] }) === null, "no sales: nothing shown");
ok(L({ item: "Charm A", typ: 44444 }) === null, "missing sales list: nothing shown");
const S = { item: "Charm A", typ: 44444, sales: [P(108000, 0.1), P(37899, 0.5)] }, before = JSON.stringify(S); ctx.lastSold(S);
ok(JSON.stringify(S) === before, "the sales list is not changed (nothing dropped from counts or charts)");
console.log(`\n${checks - fails.length}/${checks} passed`);
process.exit(fails.length ? 1 : 0);
