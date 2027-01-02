// The "steady" mark on equipment in the public price files: one clean price that fits most clean sales.
// Runs the board's own function on made-up sales, and the public files' own functions on made-up rows.
//   node tests/steady-clean.cjs [path/to/board.js]
const fs = require("fs"), path = require("path"), vm = require("vm"), { execFileSync } = require("child_process");
const root = path.join(__dirname, ".."), src = fs.readFileSync(process.argv[2] || path.join(root, "assets", "board.js"), "utf8");
const fails = []; let checks = 0;
const ok = (c, name, extra) => { checks++; if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name + (c || extra === undefined ? "" : " | " + JSON.stringify(extra))); };
const a = src.indexOf("  var STEADY = {"), b = src.indexOf("  // the sales an item names beside its price.", a);
ok(a > 0 && b > a && (src.match(/function steadyClean\(/g) || []).length === 1, "board.js has the rule once");
const DAY = 864e5, T = 1.8e12;
const ctx = { DAY, cleanTyp: (i) => !!(i.equip && i.basis === "clean" && i.typ > 0), fullBase: (n) => ({ s: n === "Cape" ? {} : { SLOTS: 7 } }), pxp: (l) => !!(l.x && l.x._tip), slotsUsed: (n, l) => (l.x && l.x.SLOTS != null && n !== "Cape" ? 7 - l.x.SLOTS : null) };
vm.createContext(ctx); vm.runInContext(src.slice(a, b) + "\nthis.steadyClean = steadyClean;", ctx);
const S = (u, d, more) => Object.assign({ u, t: T - (d || 1) * DAY, x: { SLOTS: 7 } }, more || {});
const I = (sales, more) => ctx.steadyClean(Object.assign({ item: "Sword", equip: true, kind: "sale", basis: "clean", typ: 100, sales }, more || {}), T);
const near = [S(100), S(90), S(125), S(75)], far = (n) => Array.from({ length: n }, (_, k) => S(k % 2 ? 126 : 74));
ok(I(near.concat(far(4))) === true, "half of the clean sales within 25%, both edges counted: steady");
ok(I(near.concat(far(5))) === false, "fewer than half: not steady");
ok(I(near) === false && I(near.concat([S(101)])) === true, "four clean sales are too few, five are enough");
ok(I(near.concat([S(100, 15)])) === false && I(near.concat([S(100, 13.9)])) === true, "only the last 14 days count");
ok(I(near.concat([S(100, 1, { x: { SLOTS: 6 } })])) === false, "a scrolled copy isn't a clean sale");
ok(I(near.concat([S(100, 1, { x: null })])) === false && I(near.concat([S(100, 1, { x: { SLOTS: 7, _tip: 1 } })])) === false && I(near.concat([S(100, 1, { x: {} })])) === false, "a copy whose stats or slots weren't read says nothing");
ok(I(near.concat(far(4))) === true && I(near.concat(far(4), [S(900, 1, { pricey: true })])) === false, "a clean sale the typical sets aside as far off counts too");
ok(I(near.concat([S(100), S(5000, 1, { x: { SLOTS: 7, ATT: 9 } }), S(5000, 1, { x: { SLOTS: 7, ATT: 9 } }), S(5000), S(5000), S(5000), S(5000)])) === false, "clean copies with better stats count against the one price");
ok([{ basis: "3d" }, { check: true }, { kind: "ask" }, { typ: 0 }, { equip: false }].every((m) => I(near.concat([S(100)]), m) === false), "no clean price, a doubted one, an asking price or another kind of item: never steady");
ok(I(near.concat([S(100)]).map((x) => Object.assign({}, x, { x: {} })), { item: "Cape" }) === true, "equipment that can't be scrolled needs no slots read");
ok(/if \(steadyClean\(i, Date\.now\(\)\)\) o\.steady = true;/.test(src), "the price run writes the mark, and nothing when it isn't steady");
const py = `
import sys,json; sys.path.insert(0,'tools'); import vault
r=[{'item':'Sword','typ':100,'equip':True,'basis':'clean','kind':'sale','salesN':9,'n':9,'steady':True,'flags':[],'mv':[None]},{'item':'Bow','typ':100,'equip':True,'basis':'clean','kind':'sale','salesN':9,'n':9,'flags':[],'mv':[None]}]
print(json.dumps([['steady' in vault.KEEP],[x.get('steady') for x in vault.public_prices({'rows':r})['rows']]]))`;
const out = JSON.parse(execFileSync("python3", ["-c", py], { cwd: root, encoding: "utf8" }));
ok(out[0][0] === true && out[1][0] === true && out[1][1] === null, "both public files carry it, and leave it out when it isn't there", out);
console.log(`\n${checks - fails.length}/${checks} passed`); process.exit(fails.length ? 1 : 0);
