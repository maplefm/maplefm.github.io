// Made-up market data for the equipment prototype's tests (no real players, no real listings): Work Gloves at every
// attack total from 0 to 25 plus 99, each listed once now and sold once, with prices that rise steeply (so a 4x rule
// on a merged group would drop the top ones), and the awkward cases: a copy with no stats read, a copy whose crit line
// (a stat the item normally has) was not read, a copy whose slots were not read, an older listing only, a sale only.
"use strict";
const STATS = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "HP", "MP", "WDEF", "MDEF", "ACC", "AVOID", "SPEED", "JUMP", "CRIT", "CRITDMG"];
const X = (o) => Object.keys(o).sort((a, b) => STATS.indexOf(a) - STATS.indexOf(b)).map((k) => STATS.indexOf(k) + ":" + o[k]).join(",");
const VALUES = Array.from({ length: 26 }, (_, i) => i).concat([99]);
// price of a v-ATT copy: steep on purpose (10 ATT is about 40x a 2 ATT one)
const price = (v) => v === 0 ? 2000 : Math.round(300000 * Math.pow(1.45, v));
function build() {
  const sellers = ["SynSeller01", "SynSeller02", "SynSeller03", "SynSeller04", "SynSeller05"];
  const rows = [];
  // [k(0 now,1 older,2 sold), u, q, ago, st(1 up,2 old), seller, ch, room, x, left, used, passed, ok]
  VALUES.forEach((v, i) => {
    const x = { WDEF: 6, CRIT: 1 }; if (v) x.ATT = v;
    const used = v === 0 ? 0 : 5, passed = v === 0 ? 0 : 5;
    rows.push([0, price(v), 1, 10 + i, 1, i % 5, 1 + (i % 20), "FM" + (1 + (i % 22)), X(x), 5 - used, used, passed, 1]);
    rows.push([2, Math.round(price(v) * 0.95), 1, 600 + i, 0, (i + 1) % 5, 0, "", X(x), 5 - used, used, passed, 1]);
  });
  rows.push([0, 5000, 1, 3, 1, 0, 2, "FM3", null, -1, -1, -1, 0]);                              // nothing read
  rows.push([0, 7000000, 1, 4, 1, 1, 2, "FM4", X({ ATT: 7, WDEF: 6 }), -1, -1, -1, 1]);         // popup cut off before crit and slots: crit unknown (Cycle 6 finding D)
  rows.push([0, 8000000, 1, 5, 1, 2, 2, "FM5", X({ ATT: 8, WDEF: 6, CRIT: 1 }), -1, -1, -1, 0]);  // slots not read
  rows.push([1, 123456789, 1, 2000, 2, 3, 9, "FM9", X({ ATT: 30, WDEF: 6, CRIT: 1 }), 0, 5, 5, 1]); // 30 ATT: an older listing only
  rows.push([2, 222222222, 1, 4000, 0, 4, 0, "", X({ ATT: 31, WDEF: 6, CRIT: 1 }), 0, 5, 5, 1]);   // 31 ATT: one sale only
  const world = { at: "2026-12-15T04:28:19.000Z", sellers, items: { "Work Gloves": { kind: "Glove", wep: false, base: { WDEF: 6, CRIT: 1, SLOTS: 5 }, vals: ["ATT", "MATT", "CRIT"], key: "ATT", c: rows } } };
  return { note: "synthetic test data", stats: STATS, worlds: { Windia: world, Zenith: JSON.parse(JSON.stringify(world)) } };
}
module.exports = { build, VALUES, price };
