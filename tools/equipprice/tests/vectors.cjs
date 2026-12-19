// The shared evidence vectors (vectors.json) against assets/equip-evidence.js. Run: node tools/equipprice/tests/vectors.cjs
// Exit code 1 when any case disagrees; prints one line per case.
const fs = require("fs"), path = require("path");
const E = require(path.join(__dirname, "..", "..", "..", "assets", "equip-evidence.js"));
const V = JSON.parse(fs.readFileSync(path.join(__dirname, "vectors.json"), "utf8"));
const dec = (o) => Array.isArray(o) ? o.map(dec) : o && typeof o === "object" ? (Object.keys(o).length === 1 && "$" in o ? Number(o.$) : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, dec(v)]))) : o;
const same = (a, b) => typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 1e-9) : JSON.stringify(a) === JSON.stringify(b);
let bad = 0;
const rules = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "rules.json"), "utf8")); delete rules.about;
if (JSON.stringify(rules) !== JSON.stringify(E.RULES)) { bad++; console.log("FAIL rules: assets/equip-evidence.js RULES differ from rules.json"); }
for (const c of V.cases) {
  const errs = [];
  const prep = E.prepare(dec(c.rows), V.items, V.now);
  const L = prep.items["Work Gloves"] || [], info = V.items["Work Gloves"], ex = c.expect;
  if (ex.value) {
    const { stat, value, ...want } = ex.value;
    const got = E.statValues(L, info, stat, V.now).values.find((v) => v.value === value);
    if (!got) errs.push(`${stat} ${value} missing`);
    else for (const [k, w] of Object.entries(want)) if (!same(got[k] === undefined ? null : got[k], w)) errs.push(`${k}: got ${JSON.stringify(got[k])}, want ${JSON.stringify(w)}`);
  }
  if (ex.values) {
    const vals = E.statValues(L, info, ex.values.stat, V.now).values.map((v) => v.value);
    for (const v of ex.values.present || []) if (!vals.includes(v)) errs.push(`value ${v} missing`);
    for (const v of ex.values.absent || []) if (vals.includes(v)) errs.push(`value ${v} should be absent`);
  }
  const rej = Object.fromEntries(Object.entries(prep.rejected).sort());
  if (JSON.stringify(rej) !== JSON.stringify(Object.fromEntries(Object.entries(ex.rejected || {}).sort()))) errs.push(`rejected ${JSON.stringify(rej)}`);
  if (ex.lines) { const got = E.lines(L, info, V.now).map((l) => l.label).sort(); if (JSON.stringify(got) !== JSON.stringify([...ex.lines].sort())) errs.push(`lines ${JSON.stringify(got)}`); }
  if (errs.length) bad++;
  console.log(`${errs.length ? "FAIL" : "ok  "} ${c.name}${errs.length ? " -> " + errs.join("; ") : ""}`);
}
console.log(`${V.cases.length - bad} of ${V.cases.length} cases agree`);
process.exit(bad ? 1 : 0);
