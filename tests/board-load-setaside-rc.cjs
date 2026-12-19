// The board's data-load rule that sets a glove/armour read aside (l.x = null) when its attack is too high for the
// slots used. Extracts the rule's own expressions from board.js and compares it with the verified scroll table via the
// registry's classify(). Synthetic copies. usage: node board-load-setaside.cjs <board.js> <equip-registry.js> <registry.json>
const fs = require("fs"), path = require("path");
const [bf, ef, rf] = process.argv.slice(2);
const src = fs.readFileSync(bf, "utf8");
// Cycle 6 RC form of the rule, pulled from board.js itself (01's adaptation of 04's check)
const m = /var used = b\.SLOTS - x\.SLOTS, arm = [^;]+;\n\s*if \((x\.SLOTS > b\.SLOTS \|\| \(arm && [^{]+)\) \{ l\.xbad = Object\.assign\(\{ _why: "slots" \}/.exec(src);
if (!m) { console.log("load rule not found"); process.exit(2); }
console.log("rule: set aside if " + m[1]);
const setAside = new Function("x", "b", "var used = b.SLOTS - x.SLOTS, arm = true; return " + m[1] + ";");
const E = require(path.resolve(ef)), R = JSON.parse(fs.readFileSync(rf, "utf8"));
const wg = Object.values(R.items).find(i => i.name === "Work Gloves");
let wrong = 0, n = 0, loose = 0;
for (const k of ["ATT", "MATT"]) for (let used = 1; used <= 5; used++) for (let v = 1; v <= 45; v++) {
  const x = { CRIT: 1, WDEF: 6, SLOTS: 5 - used }; x[k] = v;
  const board = setAside(x, { SLOTS: 5 });
  const r = E.classify(wg, R.categories[wg.category], { stats: { [k]: v, CRIT: 1, WDEF: 6 }, slots_left: 5 - used, tooltip_complete: true });
  const reg = r.flags.some(f => /unexplained_by_scroll_table|slots_impossible|above_computed_ceiling/.test(f));
  n++;
  if (board && !reg) { wrong++; console.log(`  SET ASIDE but possible: ${v} ${k} with ${used} slot(s) used`); }
  else if (!board && reg) loose++;   // kept: the item card's registry flags mark it; keeping is never a data loss
}
console.log(`(${loose} reads the scroll table calls impossible are kept for the card's flags: not a loss)`);
console.log(wrong ? `DEFECT: ${wrong} of ${n} legitimate Work Gloves reads are set aside (stats wiped)` : `OK: no legitimate read of ${n} is set aside`);
process.exit(wrong ? 1 : 0);
