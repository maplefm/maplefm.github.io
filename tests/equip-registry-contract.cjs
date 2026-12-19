// Consumer contract for the equipment-stat registry (thread 06's pricing engine, thread 01's site, connected tools).
// Usage: node tests/equip-registry-contract.cjs [--update]
//  1. golden answers: classify()/resolve() on a fixed case list must equal tests/fixtures/equip-registry-golden.json,
//     in JS and in Python. A change needs a CLASSIFIER_VERSION bump and a deliberate --update (never silent).
//  2. the slim site/engine slice gives the same answers as the full public file, and carries no private or build fields
//  3. the variant key grammar and the flag vocabulary are the documented ones (docs/equip-registry-contract.md)
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const ROOT = path.join(__dirname, "..");
const E = require(process.env.ER_JS ? path.resolve(process.env.ER_JS) : path.join(ROOT, "assets/equip-registry.js"));
const PYMOD = process.env.PY_REG || path.join(ROOT, "tools/gamedata/equip_registry.py");
const SLIM = process.env.ER_SLIM || path.join(ROOT, "tools/gamedata/equip_registry_slim.py");
const FIX = path.join(__dirname, "fixtures/equip-registry-mini.json"), GOLD = path.join(__dirname, "fixtures/equip-registry-golden.json");
const R = JSON.parse(fs.readFileSync(FIX, "utf8"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL " + m); } };
const byName = n => Object.values(R.items).find(i => i.name === n);
const run = (reg, c) => c.name ? E.resolve(reg, c.name, c.obs) : E.classify(reg.items[String(c.id)], reg.categories[reg.items[String(c.id)].category], c.obs);

// the fixed case list (synthetic copies; ids from the public item list)
const wg = byName("Work Gloves"), hat = byName("Brown Skullcap"), ear = Object.values(R.items).find(i => i.category === "Earrings" && i.classes.length >= 5);
const cases = [];
for (const a of [0, 1, 4, 5, 8, 9, 10, 12, 15, 16, 20, 21, 25]) cases.push({ id: wg.id, obs: { stats: { ATT: a, CRIT: 1, WDEF: 6 }, slots_left: 0, passed: null, tooltip_complete: true } });
for (const [sl, up] of [[0, 5], [2, 3], [5, 0], [3, 0], [null, null], [9, null]]) cases.push({ id: wg.id, obs: { stats: { ATT: 9, CRIT: 1, WDEF: 6 }, slots_left: sl, passed: up, tooltip_complete: true } });
cases.push({ id: wg.id, obs: { stats: { WDEF: 6 }, slots_left: null, tooltip_complete: true } });            // finding D
cases.push({ id: wg.id, obs: { stats: { WDEF: 6 }, slots_left: null } });
cases.push({ id: wg.id, obs: { stats: { ATT: 9, CRIT: 1 }, slots_left: 0, tooltip_complete: true } });     // WDEF line missing
cases.push({ id: wg.id, obs: { stats: { ATT: 9, WDEF: 6 }, slots_left: 0, tooltip_complete: true } });     // CRIT can be 0
cases.push({ id: wg.id, obs: { stats: { ATT: null, CRIT: 1, WDEF: 6 }, slots_left: 0, tooltip_complete: true } });
cases.push({ id: wg.id, obs: { stats: { ATT: "9" }, slots_left: 0 } });
cases.push({ id: wg.id, obs: { stats: { STR: 7 }, slots_left: 0, tooltip_complete: true } });
cases.push({ id: hat.id, obs: { stats: Object.assign({}, hat.base), slots_left: hat.slots, tooltip_complete: true } });
cases.push({ id: ear.id, obs: { stats: Object.assign({}, ear.base, { INT: (ear.base.INT || 0) + 3 }), slots_left: 0, tooltip_complete: true } });
for (const n of Object.keys(R.ambiguous_names || {}).slice(0, 3)) cases.push({ name: n, obs: { stats: {}, slots_left: null } });
cases.push({ name: "Blue Moon", obs: { stats: { AVOID: 3, MDEF: 31 }, slots_left: 5, tooltip_complete: true } });

// 1. golden answers
const js = cases.map(c => run(R, c));
if (process.argv.includes("--update")) {
  fs.writeFileSync(GOLD, JSON.stringify({ classifier_version: E.classifierVersion, note: "regenerate only with a CLASSIFIER_VERSION bump: node tests/equip-registry-contract.cjs --update", cases: cases.map((c, i) => Object.assign({}, c, { expect: js[i] })) }, null, 1) + "\n");
  console.log("golden updated for " + E.classifierVersion);
}
const G = JSON.parse(fs.readFileSync(GOLD, "utf8"));
ok(G.cases.length === cases.length, "golden has every case");
const sameVersion = G.classifier_version === E.classifierVersion;
let changed = 0;
G.cases.forEach((g, i) => { if (JSON.stringify(js[i]) !== JSON.stringify(g.expect)) { changed++; ok(!sameVersion, "case " + i + " answer changed without a classifier version bump\n  now  " + JSON.stringify(js[i]) + "\n  gold " + JSON.stringify(g.expect)); } });
ok(sameVersion, "golden recorded for classifier " + G.classifier_version + ", code is " + E.classifierVersion);
// Python gives the golden answers too
const cf = path.join(os.tmpdir(), "erc-" + process.pid + ".json"); fs.writeFileSync(cf, JSON.stringify(cases));
let py = null;
try { py = JSON.parse(cp.execFileSync("python3", [path.join(__dirname, "equip_registry_cases.py"), FIX, cf], { env: Object.assign({}, process.env, { PY_REG: PYMOD }), encoding: "utf8" })); } catch (e) { console.log("Python did not run: " + e.message); }
fs.unlinkSync(cf);
ok(py && py.length === cases.length, "Python answered every case");
if (py) py.forEach((p, i) => ok(JSON.stringify(p) === JSON.stringify(G.cases[i].expect), "case " + i + " Python answer equals the golden answer\n  py   " + JSON.stringify(p) + "\n  gold " + JSON.stringify(G.cases[i].expect)));
const pyv = cp.execFileSync("python3", ["-c", "import importlib.util,sys;s=importlib.util.spec_from_file_location('m',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);print(m.CLASSIFIER_VERSION)", PYMOD], { encoding: "utf8" }).trim();
ok(pyv === E.classifierVersion, "JS and Python classifier versions match (" + E.classifierVersion + " / " + pyv + ")");

// 2. slim slice: same answers, nothing private, nothing it does not need
const slimF = path.join(os.tmpdir(), "ers-" + process.pid + ".json");
cp.execFileSync("python3", [SLIM, FIX, slimF], { encoding: "utf8" });
const S = JSON.parse(fs.readFileSync(slimF, "utf8")); fs.unlinkSync(slimF);
ok(S.slim === true && S.schema === R.schema && S.classifier_version === E.classifierVersion, "slim header: schema, slim flag, classifier version");
const all = cases.slice();
Object.values(R.items).forEach(it => { const st = {}; Object.keys(it.base).forEach(k => st[k] = it.base[k] + 1); all.push({ id: it.id, obs: { stats: st, slots_left: it.slots, tooltip_complete: true } }, { id: it.id, obs: { stats: {}, slots_left: null } }); });
all.forEach((c, i) => ok(JSON.stringify(run(S, c)) === JSON.stringify(run(R, c)), "slim and full give the same answer, case " + i));
Object.values(S.items).forEach(it => ["req_stats", "sources", "conflicts", "natural_roll", "requirement_differences"].forEach(f => ok(!(f in it), it.name + ": slim carries no " + f)));
Object.values(S.items).forEach(it => Object.values(it.ceiling_for_flagging_only).forEach(c => ok(Object.keys(c).join() === "value", it.name + ": slim ceiling is a bare value (no build notes)")));
let refused = false;
try { const pf = path.join(os.tmpdir(), "erp-" + process.pid + ".json"); fs.writeFileSync(pf, JSON.stringify(Object.assign({}, R, { public_variant: false }))); cp.execFileSync("python3", [SLIM, pf, pf + ".out"], { stdio: "pipe" }); fs.unlinkSync(pf); } catch (e) { refused = true; }
ok(refused, "the slim builder refuses a private (non-public) registry");

// 3. variant key grammar and flag vocabulary
const KEY = /^\d+\|(clean|enhanced|slots used, no gain|slots used, gain uncertain|unknown)\|slots_left=(\d+|\?)\|([A-Z]+=(-?\d+|\?))(,[A-Z]+=(-?\d+|\?))*$/;
const FLAGS = ["above_computed_ceiling", "unexplained_by_scroll_table", "outside_natural_roll", "stat_this_item_cannot_have", "slots_impossible", "passed_impossible", "not_a_number", "base_line_missing"];
all.forEach((c, i) => { const r = run(R, c), res = c.name ? r.result : r; if (!res) return;
  ok(KEY.test(res.variant_key), "variant key grammar, case " + i + ": " + res.variant_key);
  res.flags.forEach(f => ok(FLAGS.indexOf(f.split(":")[0]) > -1, "flag in the documented vocabulary: " + f));
  Object.values(res.stats).forEach(v => ok(v === null || Number.isInteger(v), "a stat is an integer or null (never undefined, text or NaN): " + v)); });

console.log((fail ? "FAILED " : "OK ") + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
