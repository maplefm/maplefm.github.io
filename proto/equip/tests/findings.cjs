// Cycle 6 independent review findings A-F, as they touch the website's equipment model (synthetic data only).
// Run against any copy of the model: node findings.cjs <equip-model.js>. Exit 1 when a finding reproduces.
// The unchanged Cycle 5 model (git show 8baf5dea1dc:proto/equip/equip-model.js) must fail; the fixed one must pass.
"use strict";
const path = require("path");
const M = require(path.resolve(process.argv[2] || path.join(__dirname, "..", "equip-model.js")));
let fail = 0, pass = 0;
const check = (id, ok, msg) => { if (ok) pass++; else { fail++; console.log("FAIL " + id + "  " + msg); } };
const WG = () => ({ name: "Work Gloves", kind: "Glove", base: { WDEF: 6, CRIT: 1, SLOTS: 5 }, vals: [], copies: [] });
let id = 0;
const cp = (o) => Object.assign({ id: "s" + id++, k: "sold", st: "sold", u: 1e6, q: 1, ago: 60, seller: "SynSellerA", x: { WDEF: 6, CRIT: 1, ATT: 9 }, left: 0, used: 5, passed: 5 }, o);

// A: every price keeps its size. Whole millions, unit boundaries and the meso cap.
const A = [[1e8, "100M"], [1.1e8, "110M"], [1.2e8, "120M"], [1.5e8, "150M"], [2e8, "200M"], [5e8, "500M"], [999.9e6, "1B"], [999999, "1M"], [99999999, "100M"], [1e9, "1B"], [2147483647, "2.15B"], [1e7, "10M"], [1.05e6, "1.05M"], [12345, "12.3K"], [1499, "1,499"]];
A.forEach(([v, want]) => { const got = M.fmt(v); check("A", got === want, `fmt(${v.toLocaleString("en-US")}) = "${got}", expected "${want}"`); });
for (let k = 1; k <= 999; k++) [1e6, 1e3].forEach((u) => { const v = k * u, t = M.fmt(v), m = /^([\d.,]+)([KMB]?)$/.exec(t), back = m ? parseFloat(m[1].replace(/,/g, "")) * ({ K: 1e3, M: 1e6, B: 1e9, "": 1 })[m[2]] : NaN; if (!(Math.abs(back - v) / v <= 0.005)) check("A", false, `fmt(${v.toLocaleString("en-US")}) = "${t}" reads as ${back}`); else pass++; });
check("A", M.fmt(null) === "–" && M.fmt(NaN) === "–", "unknown price prints as a dash, never 0");

// B: three sales of 9 ATT from ONE seller (20M, 21M, 22M): no estimate
{ const it = WG(); it.copies.push(cp({ u: 20e6 }), cp({ u: 21e6 }), cp({ u: 22e6 }));
  const s = M.ladder(it, "ATT").steps.find((x) => x.v === 9);
  check("B", s && s.soldMid == null, `one seller, 3 sales: middle price ${s && s.soldMid}, expected none`);
  check("B", s && s.basis !== "sold", `one seller, 3 sales: basis "${s && s.basis}", expected not "sold"`); }
// B: the rule is met with 3 sales from 2 sellers
{ const it = WG(); it.copies.push(cp({ u: 20e6 }), cp({ u: 21e6, seller: "SynSellerB" }), cp({ u: 22e6 }));
  const s = M.ladder(it, "ATT").steps.find((x) => x.v === 9);
  check("B", s && s.soldMid === 21e6 && s.basis === "sold", `3 sales from 2 sellers: middle ${s && s.soldMid}, basis ${s && s.basis}, expected 21M sold`); }

// C: two rows from one seller plus one with no seller is still one seller. Blank, "?", "unknown", whitespace too.
[null, undefined, "", "  ", "?", "unknown", "Unknown", "-"].forEach((blank) => {
  const it = WG(); it.copies.push(cp({ u: 20e6 }), cp({ u: 21e6 }), cp({ u: 22e6, seller: blank }));
  const s = M.ladder(it, "ATT").steps.find((x) => x.v === 9);
  check("C", s && s.soldMid == null, `seller ${JSON.stringify(blank)} counted as a second seller (middle ${s && s.soldMid})`); });
// C: case and spacing differences are the same seller
{ const it = WG(); it.copies.push(cp({ u: 20e6 }), cp({ u: 21e6, seller: "synsellera " }), cp({ u: 22e6, seller: "SYNSELLERA" }));
  const s = M.ladder(it, "ATT").steps.find((x) => x.v === 9);
  check("C", s && s.soldMid == null, `"SynSellerA", "synsellera " and "SYNSELLERA" counted as different sellers`); }

// D: a partial read (WDEF 6, no ATT line, no slots line) leaves ATT unknown; a complete read leaves it 0
{ const it = WG(), part = { x: { WDEF: 6 }, left: null }, full = { x: { WDEF: 6, CRIT: 1 }, left: 5 };
  check("D", M.total(it, part, "ATT") === null, `partial read: ATT = ${M.total(it, part, "ATT")}, expected unknown (null)`);
  ["MATT", "STR", "DEX", "INT", "LUK", "HP", "MP", "MDEF", "ACC", "AVOID", "SPEED", "JUMP", "CRITDMG"].forEach((k) => check("D", M.total(it, part, k) === null, `partial read: ${k} = ${M.total(it, part, k)}, expected null`));
  check("D", M.total(it, full, "ATT") === 0, `complete read without an ATT line: ATT = ${M.total(it, full, "ATT")}, expected 0`);
  const big = { name: "Big", base: { WDEF: 40, SLOTS: 7 }, copies: [] };
  check("D", M.total(big, { x: { ATT: 1 }, left: 7 }, "WDEF") === null, `complete read missing a WDEF 40 line: expected unknown (40 can't roll to 0)`);
  const L = M.ladder(Object.assign(WG(), { copies: [cp({ x: { WDEF: 6 }, left: null, used: null })] }), "ATT");
  check("D", !L.steps.some((s) => s.v === 0) && L.unknown === 1, `partial read placed on the 0 ATT step (steps ${L.steps.map((s) => s.v)})`); }

// E: invalid rows never enter the evidence
{ const bad = [{ ago: -60 }, { ago: NaN }, { ago: undefined }, { u: 0 }, { u: -5e6 }, { u: NaN }, { u: Infinity }, { u: "21000000" }, { q: 0 }, { q: -1 }, { q: 1.5 }, { q: NaN }];
  bad.forEach((b) => {
    const it = WG(); it.copies.push(cp({ u: 20e6 }), cp({ u: 21e6, seller: "SynSellerB" }), cp(Object.assign({ seller: "SynSellerC", u: 99e6 }, b)));
    const s = M.ladder(it, "ATT").steps.find((x) => x.v === 9);
    check("E", s && s.soldMid == null && s.sold.length === 2, `bad row ${JSON.stringify(b)} accepted (sold ${s && s.sold.length}, middle ${s && s.soldMid})`); });
  const it = WG(); it.copies.push(cp({ k: "now", st: "up", u: -5e6, ago: 1 }));
  const L = M.ladder(it, "ATT"); check("E", L.steps.every((s) => s.cheapest == null || s.cheapest > 0) && L.invalid === 1, "a negative listing price became a 'cheapest' price"); }
// E: the same sale seen twice within 10 minutes counts once; two sales far apart count twice
{ const it = WG(); it.copies.push(cp({ u: 20e6, ago: 60 }), cp({ u: 20e6, ago: 62 }), cp({ u: 21e6, seller: "SynSellerB" }));
  const s = M.ladder(it, "ATT").steps.find((x) => x.v === 9);
  check("E", s && s.ev && s.ev.sales === 2 && s.soldMid == null, `one sale seen twice counted as ${s && s.ev && s.ev.sales} sales`);
  const it2 = WG(); it2.copies.push(cp({ u: 20e6, ago: 60 }), cp({ u: 20e6, ago: 3000 }), cp({ u: 21e6, seller: "SynSellerB" }));
  const s2 = M.ladder(it2, "ATT").steps.find((x) => x.v === 9);
  check("E", s2 && s2.ev && s2.ev.sales === 3, `two genuine sales two days apart counted as ${s2 && s2.ev && s2.ev.sales}`); }

// F: 9 ATT with 0 and 2 slots left is a same-stat comparison, split by slots left, never "exact"
{ const it = WG(); ["A", "B", "C"].forEach((x, i) => { it.copies.push(cp({ u: 20e6 + i * 1e6, seller: "Syn" + x, left: 0 }), cp({ u: 40e6 + i * 1e6, seller: "Syn" + x, left: 2, used: 3, passed: 3 })); });
  const s = M.ladder(it, "ATT").steps.find((x) => x.v === 9);
  check("F", s && s.exact === false && /stat only|mixed/i.test(s.comparison || ""), `mixed slots step labelled "${s && s.comparison}"`);
  const by = (s && s.bySlots) || [];
  check("F", by.length === 2 && (by.find((b) => b.left === 0) || {}).soldMid === 21e6 && (by.find((b) => b.left === 2) || {}).soldMid === 41e6, `split by slots left: ${JSON.stringify(by.map((b) => [b.left, b.soldMid]))}`); }

console.log((fail ? "FINDINGS REPRODUCE: " + fail + " failed, " : "all findings fixed: ") + pass + " passed");
process.exit(fail ? 1 : 0);
