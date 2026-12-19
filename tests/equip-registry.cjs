// Equipment-stat registry: rules, exact values, no caps, unknown never zero, parity with board.js and with the Python
// classifier. Usage: node tests/equip-registry.cjs [registry.json]   (default: tests/fixtures/equip-registry-mini.json)
// Env PY_REG=path/to/equip_registry.py swaps the Python module (planted-fault runs). ER_JS=path swaps the JS reader.
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const ROOT = path.join(__dirname, "..");
const E = require(process.env.ER_JS ? path.resolve(process.env.ER_JS) : path.join(ROOT, "assets/equip-registry.js"));
const REGF = path.resolve(process.argv[2] || path.join(__dirname, "fixtures/equip-registry-mini.json"));
const R = JSON.parse(fs.readFileSync(REGF, "utf8"));
let pass = 0, fail = 0;
function ok(c, m) { if (c) pass++; else { fail++; console.log("FAIL " + m); } }
const byName = n => Object.values(R.items).find(i => i.name === n);
const cls = (it, obs) => E.classify(it, R.categories[it.category], obs);

// 1. schema and the written rules
ok(R.schema === "clubfm.equip_registry/1", "schema");
["unknown_is_null", "slots_unknown_is_not_clean", "exact_values_kept", "ceiling_is_not_a_cap", "natural_roll"].forEach(k => ok(R.rules && R.rules[k], "rule " + k));

// 2. the board's own tables: same scroll lines and priced-stat order (no silent drift between site and registry)
const board = fs.readFileSync(path.join(ROOT, "assets/board.js"), "utf8");
const SCROLLS = JSON.parse(board.match(/var SCROLLS = (\{.*?\});/s)[1]);
const VALUE = new Function("return " + board.match(/var VALUE = (\{.*?\});/s)[1])();
Object.keys(R.categories).forEach(c => {
  const mine = R.categories[c].scroll_lines.map(l => [l.line, l.grades.map(g => [g.success_pct, g.adds])]);
  ok(JSON.stringify(mine) === JSON.stringify(SCROLLS[c] || []), "scroll lines match board for " + c);
  if (VALUE[c]) ok(JSON.stringify(R.categories[c].priced_stats_table) === JSON.stringify(VALUE[c]), "priced order matches board for " + c);
});

// 3. Work Gloves: every ATT 0..15, then 16..20 (Chaos +4 x 5 slots), then values no scroll table explains
const wg = byName("Work Gloves");
ok(wg && wg.slots === 5 && wg.base.CRIT === 1 && !wg.base.ATT, "Work Gloves base: 5 slots, 1 crit, no attack");
const keys = new Set();
for (let a = 0; a <= 99; a++) {
  const r = cls(wg, { stats: { ATT: a, CRIT: 1, WDEF: 6 }, slots_left: 0, tooltip_complete: true });
  ok(r.stats.ATT === a, "ATT " + a + " kept exactly (got " + r.stats.ATT + ")");
  keys.add(r.variant_key);
  if (a >= 1 && a <= 20) { ok(r.condition === "enhanced", "ATT " + a + " is enhanced"); ok(r.flags.length === 0, "ATT " + a + " needs no flag: " + r.flags); ok(r.scroll_gain.ATT[0] === a && r.scroll_gain.ATT[1] === a, "ATT " + a + " all from scrolls"); }
  if (a > 20) { ok(r.flags.indexOf("above_computed_ceiling:ATT") > -1, "ATT " + a + " flagged above ceiling"); ok(r.flags.indexOf("unexplained_by_scroll_table:ATT") > -1, "ATT " + a + " flagged for review"); }
}
ok(keys.size === 100, "100 ATT values give 100 different variants (got " + keys.size + ")");
// two digits are never read down to one: 10..15 differ from 1..5
for (let a = 10; a <= 15; a++) ok(cls(wg, { stats: { ATT: a }, slots_left: 0, tooltip_complete: true }).variant_key !== cls(wg, { stats: { ATT: a - 10 }, slots_left: 0, tooltip_complete: true }).variant_key, "ATT " + a + " differs from " + (a - 10));

// 4. unknown is never zero and never clean
let r = cls(wg, { stats: { ATT: null, CRIT: 1 }, slots_left: 0 });
ok(r.stats.ATT === null && r.unknown_stats.indexOf("ATT") > -1 && !r.complete, "ATT seen but unread stays unknown");
r = cls(wg, { stats: { CRIT: 1 }, slots_left: 0 });
ok(r.stats.ATT === null, "ATT missing from a partial read is unknown, not 0");
r = cls(wg, { stats: { CRIT: 1 }, slots_left: 0, tooltip_complete: true });
ok(r.stats.ATT === 0, "ATT missing from a complete read is 0 (the game shows no line at 0)");
r = cls(wg, { stats: { ATT: null }, slots_left: 0, tooltip_complete: true });
ok(r.stats.ATT === null, "a line seen but not read stays unknown even on a complete read");
r = cls(wg, { stats: { ATT: 9, CRIT: 1 }, slots_left: null, tooltip_complete: true });
ok(r.condition === "unknown" && r.slots_used === null, "slots not read: condition unknown, never clean");
ok(r.variant_key.indexOf("slots_left=?") > -1, "unknown slots shown as ? in the variant");
r = cls(wg, { stats: { CRIT: 1, WDEF: 6 }, slots_left: 5, tooltip_complete: true });
ok(r.condition === "clean" && r.natural.CRIT[0] === 0, "all slots left: clean, roll read exactly");
r = cls(wg, { stats: { CRIT: 3 }, slots_left: 5, tooltip_complete: true });
ok(r.stats.CRIT === 3 && r.flags.indexOf("outside_natural_roll:CRIT") > -1, "clean copy outside the roll band: kept and flagged");
r = cls(wg, { stats: { ATT: 4 }, slots_left: 9, tooltip_complete: true });
ok(r.flags.indexOf("slots_impossible") > -1 && r.condition === "unknown", "more slots left than the item has: flagged, not clean");
r = cls(wg, { stats: { ATT: "9" }, slots_left: 0 });
ok(r.stats.ATT === null && r.flags.indexOf("not_a_number:ATT") > -1, "text where a number belongs is unknown, flagged");
r = cls(wg, { stats: { ATT: 0, CRIT: 1, WDEF: 6 }, slots_left: 3, passed: 0, tooltip_complete: true });
ok(r.condition === "slots used, no gain", "two failed scrolls (0 passed read off the title): slots used, no gain");
r = cls(wg, { stats: { ATT: 0, CRIT: 1, WDEF: 6 }, slots_left: 3, tooltip_complete: true });
ok(r.condition === "slots used, gain uncertain" && r.scroll_gain.CRIT[1] === 1, "without the passed count, 1 crit could be a low roll plus a crit scroll: uncertain, not 'no gain'");
r = cls(wg, { stats: { ATT: 6 }, slots_left: 3, passed: 2, tooltip_complete: true });
ok(r.condition === "enhanced" && r.scroll_gain.ATT[0] === 6, "2 passes making +6 ATT: enhanced");
r = cls(wg, { stats: { ATT: 6 }, slots_left: 3, passed: 1, tooltip_complete: true });
ok(r.flags.indexOf("unexplained_by_scroll_table:ATT") > -1 && r.stats.ATT === 6, "+6 ATT from one pass is impossible: kept, flagged");
r = cls(wg, { stats: { STR: 7 }, slots_left: 0, tooltip_complete: true });
ok(r.flags.indexOf("stat_this_item_cannot_have:STR") > -1 && r.stats.STR === 7, "a stat gloves cannot have: kept, flagged (likely another item's tooltip)");
// thread 02's finding (91,117 real rows): a complete read sets stats the item lacks to 0, which must not be flagged
const hat = byName("Brown Skullcap");
r = cls(hat, { stats: Object.assign({}, hat.base), slots_left: hat.slots, tooltip_complete: true });
ok(r.flags.length === 0 && r.condition === "clean", "a clean hat at exactly its base stats, complete read: no flags (got " + r.flags + ")");
ok(r.stats.DEX === 0 && hat.valued_by_class.Bowman.indexOf("DEX") > -1, "its valued DEX the hat lacks reads 0, not unknown");
r = cls(hat, { stats: Object.assign({ DEX: 3 }, hat.base), slots_left: hat.slots, tooltip_complete: true });
ok(r.flags.indexOf("stat_this_item_cannot_have:DEX") > -1, "a real DEX value on a hat without DEX is still flagged");

// 4b. Cycle 6 finding D: a missing stat never becomes 0 unless the read is truly complete and the item can be at 0
r = cls(wg, { stats: { WDEF: 6 }, slots_left: null, tooltip_complete: true });
ok(r.stats.ATT === null && r.stats.CRIT === null, "reviewer case: WDEF 6 only, no slots line, caller says complete -> ATT and CRIT unknown (got ATT " + r.stats.ATT + ")");
r = cls(wg, { stats: { WDEF: 6 }, slots_left: null });
ok(r.stats.ATT === null && r.condition === "unknown", "reviewer case without the flag: ATT unknown, condition unknown");
r = cls(wg, { stats: { ATT: 9, CRIT: 1 }, slots_left: 0, tooltip_complete: true });
ok(r.stats.WDEF === null && r.flags.indexOf("base_line_missing:WDEF") > -1, "complete read missing WDEF (base 6 cannot roll to 0): unknown + flagged, not 0");
ok(r.flags.every(f => f.indexOf("outside_natural_roll:WDEF") < 0), "a missing WDEF line is not reported as a WDEF of 0 outside the roll");
r = cls(wg, { stats: { ATT: 9, WDEF: 6 }, slots_left: 0, tooltip_complete: true });
ok(r.stats.CRIT === 0 && r.flags.length === 0, "complete read missing CRIT (base 1 can roll to 0): 0, no flag");
Object.values(R.items).forEach(it => {
  const STATS = E.STATS || ["STR", "DEX", "INT", "LUK", "ATT", "MATT", "WDEF", "MDEF", "ACC", "AVOID", "SPEED", "JUMP", "HP", "MP", "CRIT", "CRITDMG"];
  const first = Object.keys(it.base)[0]; if (!first) return;
  const st = {}; st[first] = it.base[first];
  [{ stats: st, slots_left: null }, { stats: st, slots_left: null, tooltip_complete: true }].forEach(o => {
    const x = cls(it, o);
    Object.keys(x.stats).forEach(k => { if (k !== first) ok(x.stats[k] === null, it.name + " partial read: " + k + " unknown, not " + x.stats[k]); });
  });
});

// 5. no single universal stat: the stats that matter depend on class and slot
const ear = Object.values(R.items).find(i => i.category === "Earrings" && i.classes.length >= 5);
ok(ear && ear.valued_by_class.Warrior[0] === "STR" && ear.valued_by_class.Magician[0] === "INT" && ear.valued_by_class.Thief[0] === "LUK" && ear.valued_by_class.Bowman[0] === "DEX", "earrings: each class's own main stat first");
ok(ear.valued_by_class.Magician.indexOf("MATT") > -1 && ear.valued_by_class.Warrior.indexOf("MATT") < 0, "magic attack on earrings matters to magicians only");
ok(wg.valued_by_class.Magician[0] === "MATT" && wg.valued_by_class.Warrior[0] === "ATT", "gloves: magicians want MATT, others ATT");
ok(wg.valued_by_class.Warrior.indexOf("ACC") > -1, "gloves: accuracy joins because the market prices it (evidence beats the table)");
const wand = byName("Wooden Wand"), claw = byName("Garnier"), shoes = Object.values(R.items).find(i => i.category === "Shoes");
ok(wand.valued_by_class.Magician[0] === "MATT", "wand: magic attack first");
ok(claw.valued_by_class.Thief[0] === "ATT" && claw.classes.join() === "Thief", "claw: thief, attack first");
ok(shoes.valued_by_class.Warrior[0] === "SPEED", "shoes: speed first");
const robe = Object.values(R.items).find(i => i.category === "Overall" && i.classes.length === 1 && i.classes[0] === "Thief");
ok(robe && robe.valued_by_class.Thief[0] === "LUK", "thief overall: LUK first");

// 6. ceilings are for flagging only, computed, and exist for every scrollable stat
Object.values(R.items).forEach(it => {
  (it.scrollable_stats || []).forEach(k => ok(it.ceiling_for_flagging_only[k] !== undefined, it.name + " has a ceiling note for " + k));
});
const pet = byName("Red Ribbon");
ok(pet && pet.base_status === "UNKNOWN" && pet.ceiling_for_flagging_only.SPEED.value === null, "pet equipment with no known slots: ceiling unknown, not invented");
r = cls(pet, { stats: { SPEED: 12 }, slots_left: null });
ok(r.stats.SPEED === 12 && r.flags.length === 0, "unknown ceiling never flags or drops a value");

// 7. a conflict between sources is labelled, never hidden
const suit = byName("Wizet Secret Agent Suitcase");
ok(suit && suit.base_status === "CONFLICTING" && suit.conflicts && suit.conflicts.length, "Suitcase conflict labelled");

// 8. public slice carries no client-data-only fields
Object.values(R.items).forEach(it => { ok(it.req_stats === undefined, it.name + " public slice has no private stat requirements"); });

// 8b. names shared by several items (thread 02's real-scan finding: Blue Moon is an earring and a top)
if (R.ambiguous_names && R.ambiguous_names["Blue Moon"]) {
  ok(R.ambiguous_names["Blue Moon"].length === 2 && !R.ambiguous_names["Blue Moon"][0].identical_stats_to_another, "Blue Moon listed as a real name collision");
  let x = E.resolve(R, "Blue Moon", { stats: { AVOID: 3, MDEF: 31 }, slots_left: 5, tooltip_complete: true });
  ok(x.id === 1032011 && !x.ambiguous && x.result.flags.length === 0, "an earring-shaped Blue Moon resolves to the earrings, no flags (got " + JSON.stringify(x.candidates) + ")");
  x = E.resolve(R, "Blue Moon", { stats: { WDEF: 56, LUK: 3, MP: 20 }, slots_left: 7, tooltip_complete: true });
  ok(x.id === 1041078 && !x.ambiguous, "a top-shaped Blue Moon resolves to the top");
  x = E.resolve(R, "Blue Moon", { stats: {}, slots_left: null });
  ok(x.ambiguous && x.id === null && x.candidates.length === 2, "nothing read: ambiguous, no guess");
  x = E.resolve(R, "Red Cloth Vest", { stats: {}, slots_left: 7, tooltip_complete: false });
  ok(x.ambiguous && R.ambiguous_names["Red Cloth Vest"][0].identical_stats_to_another, "same-stat twins stay ambiguous but are marked identical");
  ok(x.same_stats && x.price_id === 1040010 && x.result && x.id === null, "same-stat twins share one price id (the lowest) so their copies are priced, not dropped");
  x = E.resolve(R, "Blue Moon", { stats: {}, slots_left: null });
  ok(!x.same_stats && x.price_id === null && x.result === null, "a real name collision never gets a shared price id");
  ok(E.resolve(R, "No Such Item", { stats: {} }).candidates.length === 0, "unknown name: no candidates");
}

// 9. JavaScript and Python give the same answers on the same cases
const cases = [];
for (let a = 0; a <= 25; a++) cases.push({ id: wg.id, obs: { stats: { ATT: a, CRIT: 1, WDEF: 6 }, slots_left: 0, tooltip_complete: true } });
[[null, 0], [9, null], [9, 2], [4, 9], [3, 5]].forEach(p => cases.push({ id: wg.id, obs: { stats: { ATT: p[0], CRIT: 1 }, slots_left: p[1] } }));
[[null, true], [0, true], [2, true], [null, false]].forEach(p => cases.push({ id: wg.id, obs: { stats: { WDEF: 6 }, slots_left: p[0], tooltip_complete: p[1] } }));
cases.push({ id: wg.id, obs: { stats: { ATT: 9, CRIT: 1 }, slots_left: 0, tooltip_complete: true } });
Object.values(R.items).forEach(it => {
  const st = {}; Object.keys(it.base).forEach(k => st[k] = it.base[k] + 1);
  cases.push({ id: it.id, obs: { stats: st, slots_left: it.slots, tooltip_complete: true } });
  cases.push({ id: it.id, obs: { stats: st, slots_left: it.slots == null ? null : Math.max(0, it.slots - 2), passed: 1 } });
});
if (R.ambiguous_names) Object.keys(R.ambiguous_names).forEach(n => {
  [{ stats: {}, slots_left: null }, { stats: { AVOID: 3, MDEF: 31 }, slots_left: 5, tooltip_complete: true }, { stats: { WDEF: 56, LUK: 3, MP: 20 }, slots_left: 7, tooltip_complete: true }].forEach(o => cases.push({ name: n, obs: o }));
});
const cf = path.join(require("os").tmpdir(), "er-cases-" + process.pid + ".json");
fs.writeFileSync(cf, JSON.stringify(cases));
let py = null;
try { py = JSON.parse(cp.execFileSync("python3", [path.join(__dirname, "equip_registry_cases.py"), REGF, cf], { env: Object.assign({}, process.env), encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })); }
catch (e) { console.log("Python classifier did not run: " + e.message); }
fs.unlinkSync(cf);
ok(py && py.length === cases.length, "Python answered every case");
if (py) cases.forEach((c, i) => {
  const js = c.name ? E.resolve(R, c.name, c.obs) : cls(R.items[String(c.id)], c.obs);
  ok(JSON.stringify(js) === JSON.stringify(py[i]), "case " + i + " same in JS and Python\n  js " + JSON.stringify(js) + "\n  py " + JSON.stringify(py[i]));
});

console.log((fail ? "FAILED " : "OK ") + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
