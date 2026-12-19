// Planted faults for the training model: each one breaks a single rule on a copy of assets/train-access.js or
// assets/train-model.js, runs tests/training-model.cjs against the copy, and expects the named check to FAIL with a
// clean "N passed, M failed" exit 1. A crash (exit 2) or a pass counts as NOT caught.
// Run: node tests/training-model-faults.cjs
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const ROOT = path.join(__dirname, "..");
const SRC = { access: fs.readFileSync(path.join(ROOT, "assets", "train-access.js"), "utf8"), model: fs.readFileSync(path.join(ROOT, "assets", "train-model.js"), "utf8"), exp: fs.readFileSync(path.join(ROOT, "assets", "train-exp.js"), "utf8") };
const FAULTS = [
  ["access", "left characters get Maple Island again", 'if (s.rankAs === "left" && isl) {', 'if (false && s.rankAs === "left" && isl) {', "eligibility: island maps are inaccessible after leaving"],
  ["access", "unknown departure ranked as on the island", 'rankAs: where === "on_island" ? "on_island" : "left"', 'rankAs: where !== "left" ? "on_island" : "left"', "island: unknown departure status is ranked as left"],
  ["access", "boat fares dropped to zero (the bug these tests found on Dec 18)", "var e = { to: b, kind: kind, cost: cost,", "var e = { to: b, kind: kind, cost: cost == null ? 0 : cost,", "eligibility: a map only reached by boat lists the fare"],
  ["model", "unrankable maps ranked anyway", "if (!a || !a.rankable) return; if (a.status", "if (a.status", "eligibility before ranking: fastest ranks no inaccessible map"],
  ["model", "unknown-access maps ranked by default", 'o.include_unknown_access !== true', 'o.include_unknown_access === false', "eligibility: by default an unknown-access map is not ranked"],
  ["model", "unknown-access maps can lead the ranking", 'return unk(a) - unk(c) || key[k](a) - key[k](c);', 'return key[k](a) - key[k](c);', "eligibility: with unknown-access maps included, they rank after every confirmed map"],
  ["model", "a drop counted at NPC and market price", 'if (u.via === "market") { out.market += pct * u.liquid; out.mnpc += pct * u.npc; } else out.npc += pct * u.liquid;', 'if (u.via === "market") { out.market += pct * u.liquid; out.mnpc += pct * u.npc; } out.npc += pct * u.npc;', "money: a firm, fresh board price counts as liquid at the quarter-low sale price, once"],
  ["model", "flagged prices used as income", 'if (r.check) { out.note = "the board flags this price"; return out; }', "", "money: a price the board flags is never income"],
  ["model", "equipment valued at the mixed typical", 'if (r.equip) { if (!r.clean)', 'if (false) { if (!r.clean)', "money: a dropped equip is valued at its Clean grade"],
  ["model", "no market cap", "if (perHr > cap) capCut +=", "if (false) capCut +=", "money: more of an item than the board sells"],
  ["model", "jackpot drops mixed into income", "if (d[1] < ASSUME.rare_pct) {", "if (false) {", "money: a rare drop (under 1%) is kept apart from reliable income"],
  ["model", "legacy reported mesos counted", "if (k.meso != null) { meso += k.meso * r.n; mesoKnown += r.n; }", "if (k.meso != null || k.meso_legacy != null) { meso += (k.meso != null ? k.meso : k.meso_legacy) * r.n; mesoKnown += r.n; }", "money: a legacy 'reported' meso number is not counted"],
  ["model", "stale prices used as if fresh", "stalePrices = staleNow != null && staleNow > ASSUME.stale_price_hours;", "stalePrices = false;", "money: stale prices withhold market and rare income"],
  ["model", "conservative EXP above the respawn supply", "h.cap / 0.8 * ASSUME.conservative_supply", "h.cap / 0.8 * 5", "EXP: theoretical >= sustainable >= conservative"],
  ["model", "net ignores supply costs", "var net = liquid == null || costHr == null ? null : liquid - costHr;", "var net = liquid == null || costHr == null ? null : liquid - 0;", "money: a map that costs more than it earns shows a negative net"],
  ["model", "self-sustaining ignores losses", "return (x.mesos_hr.net < 0 ? 1e12 : 0) - x.exp_hr.sustainable;", "return 0 - x.exp_hr.sustainable;", "ranking: self-sustaining puts every map that pays for itself"],
  // Dev Cycle 2: money along a route and unknown money
  ["model", "an unfunded step earns anyway (the reviewer's first defect)", "if (b2 < buy - 1e-6) failAt =", "if (false) failAt =", "funding: an unfunded step earns nothing"],
  ["model", "no affordable alternative is tried", "if (res.ok !== false) { pick = x;", "if (true) { pick = x;", "funding: the minimum funding is reported"],
  ["model", "minimum funding counts only the first purchase", "need = Math.max(need, fares + buy - run);", "if (t === 0) need = Math.max(need, fares + buy - run);", "funding: the minimum is enough to finish the level"],
  ["model", "unknown net ranked as zero for profit (the reviewer's second defect)", "profit: function (x) { return x.mesos_hr.net != null; },", "profit: function (x) { return true; },", "unknown money: profit names no winner"],
  ["model", "balanced counts an unknown net as zero", "balanced: function (x) { return x.exp_hr.sustainable != null && x.mesos_hr.net != null; },", "balanced: function (x) { return x.exp_hr.sustainable != null; },", "unknown money: balanced never treats an unknown net as zero"],
  ["model", "incomplete income stated as complete", "var liquid = incomeOk ? countedIncome : null;", "var liquid = countedIncome;", "money: with most meso drops unmeasured, net is not stated"],
  ["model", "unknown income carried as zero along a route", "      if (inc == null) {\n        // income unknown", "      if (inc == null) inc = 0; if (false) {\n        // income unknown", "unknown money: the plan follows EXP, says so, and leaves the end balance unknown"],
  ["model", "invalid input answered", 'if (bad.length) { var adv = bad.some(isAdvancementProblem); return { schema: PLAN_SCHEMA, calc_version: CALC, status: "invalid_input", route_status: adv ? "invalid_advancement" : "incomplete_route", route_type: "not_executable", executable: false, invalid: bad, stopped_at:', "if (false) { var adv; return { stopped_at:", "inputs: negative mesos is refused"],
  ["model", "the funded fastest route ignores funding", "if (res.ok !== true || res.bal == null) return;", "if (res.bal == null) return;", "best route: the funded fastest route equals brute force (start 3000 mesos)"],
  // Dev Cycle 3: job advancement graph and route status
  ["model", "any job may follow any job (a Warrior becomes a Cleric: the reviewer's defect A)", "if (g.parent !== cur) {", "if (false) {", "advancement: every job change"],
  ["model", "a job change before its first level is allowed (a Beginner -> Warrior at 9)", "if (when < g.min_level) {", "if (false) {", "advancement: a 1st job at level 9 is refused"],
  ["model", "a job the character can't be yet is evaluated anyway (a level 25 Cleric)", "if (level < g.min_level) return", "if (false) return", "advancement: evaluate refuses a job below its first level"],
  ["model", "a level with no map still counts as executable (the reviewer's defect B)", 'stopAt(L, "no_eligible_location",', '(function () {})(L, "no_eligible_location",', "route: a level with no eligible map stops the route"],
  ["model", "the level cap is ignored (a level 150 route)", 'if (L >= MAX_LEVEL) { stopAt(L, "unsupported_level"', 'if (false) { stopAt(L, "unsupported_level"', "route: a level above the cap of 100 is unsupported_level"],
  ["model", "totals kept after the route stops", "total_hours: !stop && timeKnown ?", "total_hours: timeKnown ?", "route: a level with no eligible map stops the route"],
  ["model", "an unfunded step books the level's earnings on top of the shortfall (replaces the inert Cycle 2 mutation)", "          if (!mres) {\n            // nothing affordable", "          if (!mres) { var fake = stepMoney(ordered[0], hoursOn(ordered[0]), 1e9); mres = { ok: true, bal: fake.bal == null ? null : balIn + (fake.bal - 1e9) }; pick = ordered[0]; }\n          if (false) {\n            // nothing affordable", "funding: with 0 mesos and supplies to buy, the route is not executable"],
  ["model", "star cost counted as zero", "else { ammoCost = null; unavailable.push(", "else { ammoCost = 0; unavailable.push(", "money: a claw user's star cost is marked unavailable"],
  // Dev Cycle 4: the EXP table and the reported-meso basis
  ["exp", "levels 51-89 grow at the wrong rate", "prev * 1.0548", "prev * 1.055", "exp table: the band rules give the published value at every checked level"],
  ["exp", "the unverified 90-99 band labelled verified", '"90-99": "PROVISIONAL_UNVERIFIED"', '"90-99": "VERIFIED"', "exp table: every band is labelled provisional"],
  ["model", "recharged stars cost nothing", "ammoCost = ammoHr * ammoPrice; ammoBasis", "ammoCost = 0 * ammoPrice; ammoBasis", "money: with the v3.0.0 recharge table a claw user's star cost"],
  ["model", "measured net includes the reported meso drops (thread 02, Cycle 4)", "var liquid = incomeOk ? countedIncome : null;", "var liquid = incomeOk ? countedIncome + kph * legacyMeso : null;", "reported meso: measured net and income are identical with and without"],
  ["exp", "the 90-99 band loses its unverified label (thread 02, Cycle 4)", '"90-99": "PROVISIONAL_UNVERIFIED"', '"90-99": "PROVISIONAL"', "exp table: every band is labelled provisional"],
  ["model", "adds_net never set (thread 02, Cycle 4)", "adds_net: net == null && netRep != null", "adds_net: false", "reported meso: adds_net is true exactly when"],
  ["model", "reported-meso net stated without enough reported coverage", "repOk = n > 0 && repShare >= ASSUME.min_income_coverage && dropShare >= ASSUME.min_income_coverage", "repOk = n > 0", "reported meso: with_reported.net is never stated where measured net is unknown"],
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "train-faults-"));
let caught = 0;
for (const [file, label, from, to, expect] of FAULTS) {
  if (SRC[file].split(from).length !== 2) { console.log(`SETUP ${label}: the text to change is not in ${file} exactly once`); continue; }
  const a = path.join(dir, "train-access.js"), m = path.join(dir, "train-model.js"), e = path.join(dir, "train-exp.js");
  fs.writeFileSync(e, file === "exp" ? SRC.exp.replace(from, to) : SRC.exp);
  fs.writeFileSync(a, file === "access" ? SRC.access.replace(from, to) : SRC.access);
  fs.writeFileSync(m, file === "model" ? SRC.model.replace(from, to) : SRC.model);
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, "training-model.cjs")], { env: Object.assign({}, process.env, { MODEL: m, ACCESS: a, EXPT: e }), encoding: "utf8" });
  const out = r.stdout || "", named = out.split("\n").some((l) => l.startsWith("FAIL " + expect)), clean = r.status === 1 && /\d+ passed, \d+ failed/.test(out);
  const ok = named && clean; if (ok) caught++;
  console.log(`${ok ? "caught" : "MISSED"}  ${label}  (exit ${r.status}${named ? "" : ", expected FAIL not printed"}${/HARNESS ERROR/.test(out) ? ", harness crashed" : ""})`);
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${caught} of ${FAULTS.length} planted faults caught by their named check`);
process.exit(caught === FAULTS.length ? 0 : 1);
