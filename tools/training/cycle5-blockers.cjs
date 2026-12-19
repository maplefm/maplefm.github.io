// Dev Cycle 5, section 11: what stands between each training recommendation and a reliable one (thread 04).
// Same roster as cycle4-gains.cjs (every character that can exist, 1-99, Windia, fastest, 1,000,000 mesos, EXP table on).
// For each class-level it records the route status and, for the best pick, which inputs are measured and which are
// modeled, and whether the pick changes when the one disputed formula with the biggest effect (player accuracy) is
// swapped for the wiki form. Counts measured coverage separately from estimated coverage.
// Run: node tools/training/cycle5-blockers.cjs <world.json> <summary-public.json> <itemguide.json> [out.json]
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.join(__dirname, "..", ".."), J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const [wf, pf, gf, out] = process.argv.slice(2);
const TM = require(path.join(ROOT, "assets", "train-model.js")), EXP = require(path.join(ROOT, "assets", "train-exp.js"));
const SRC = fs.readFileSync(path.join(ROOT, "assets", "classic-dmg.js"), "utf8");
const ACC_LEGACY = "      if (fam === \"Magician\") a = Math.floor((1.2 * b.int + 2 * L + 0.6 * b.luk) / 5.1 + 20);\n      else if (fam === \"Warrior\") a = Math.floor(c / 2.5 + 10);\n      else if (fam === \"Bowman\") a = Math.floor(c / 4.8 + 20);\n      else if (fam === \"Thief\") a = Math.floor(c / 4 + 15);\n      else a = Math.floor(c / 2.5 + 5);";
if (SRC.split(ACC_LEGACY).length !== 2) throw new Error("accuracy formula text not found once in classic-dmg.js");
const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "c5b-")), "classic-dmg.js");
fs.writeFileSync(f, SRC.replace(ACC_LEGACY, "      a = Math.floor(b.dex / 3 + b.luk / 6 + 5);"));
const ALT = require(f);
const base = { world: J(wf), skills: J(path.join(ROOT, "assets", "classic-skills.json")), mobs: J(path.join(ROOT, "data", "mobs.json")), itemdb: J(path.join(ROOT, "data", "itemdb.json")), prices: { windia: J(pf) }, runs: J(path.join(ROOT, "data", "trainruns.json")), shops: J(gf), expTable: EXP };
const M = TM.create(base), MA = TM.create(Object.assign({}, base, { engine: ALT }));
const G = M.jobGraph();
const inc = (o, k, n) => { o[k] = (o[k] || 0) + (n || 1); };
const R = { class_levels: 0, route_status: {}, route_type: {}, no_eligible_location: [], best: 0,
  measured: { hours_from_real_runs: 0, net_measured: 0, exp_table_measured_levels: 0 },
  estimated: { hours_modeled: 0, hours_by_exp_table_status: {} },
  best_pick_inputs: {}, accuracy: { best_pick_changes: 0, hit_chance_below_1: 0, by_family: {} },
  money_blockers: {}, conditional_reasons: {}, reliable: { definition: "executable route, best pick's net measured, best pick unchanged by the accuracy dispute, hours from a real run", count: 0 },
  reliable_if_exp_and_accuracy_settle: 0, by_band: {} };
const fam = (job) => ({ Fighter: "Warrior", Page: "Warrior", Spearman: "Warrior", "Fire Poison Wizard": "Magician", "Ice Lightning Wizard": "Magician", Cleric: "Magician", Hunter: "Bowman", Crossbowman: "Bowman", Assassin: "Thief", Bandit: "Thief" }[job] || job);
for (const job of Object.keys(G)) for (let L = G[job].min_level; L <= 99; L++) for (const st of job === "Beginner" ? ["on_island", "left"] : ["left"]) {
  if (job === "Beginner" && st === "on_island" && L > 30) continue;
  const ch = { job, level: L, world: "windia", island_status: st, mesos: 1e6 };
  const r = M.evaluate(ch, { objective: "fastest" }); if (r.status !== "ok") continue;
  R.class_levels++;
  const band = L < 10 ? "1-9" : L < 30 ? "10-29" : L < 50 ? "30-49" : L < 70 ? "50-69" : "70-99";
  const B = R.by_band[band] || (R.by_band[band] = { class_levels: 0, executable: 0, conditional: 0, no_location: 0, net_measured_best: 0, accuracy_sensitive: 0, real_run_hours: 0 }); B.class_levels++;
  const p = M.plan(ch, L + 1, "fastest"), rs = (p && (p.route_status || p.status)) || "none";
  inc(R.route_status, rs); if (p && p.route_type) inc(R.route_type, p.route_type);
  if (rs === "executable") B.executable++; else if (rs === "conditional") B.conditional++;
  if (rs === "no_eligible_location") { B.no_location++; R.no_eligible_location.push(job + " " + L + (job === "Beginner" ? " (" + st + ")" : "")); }
  if (rs === "conditional") {
    const why = [p.route_type || "?"]; (p.conditions || []).forEach((c) => why.push(typeof c === "string" ? c : c.code || c.text || JSON.stringify(c)));
    why.forEach((w) => inc(R.conditional_reasons, w));
  }
  const m = r.maps[0]; if (!m) continue;
  R.best++;
  const real = m.exp_hr && m.exp_hr.observed != null;
  if (real) { R.measured.hours_from_real_runs++; B.real_run_hours++; } else R.estimated.hours_modeled++;
  const es = EXP.status[L <= 5 ? "1-5" : L <= 50 ? "6-50" : L <= 89 ? "51-89" : "90-99"];
  inc(R.estimated.hours_by_exp_table_status, es);
  (m.provenance || []).forEach((k) => inc(R.best_pick_inputs, k));
  const netOk = m.mesos_hr && m.mesos_hr.net != null;
  if (netOk) { R.measured.net_measured++; B.net_measured_best++; }
  else (m.unavailable || []).forEach((u) => { if (/^mesos_hr\.(meso_drops|drops|liquid|npc_sales|market_firm)$/.test(u.field)) inc(R.money_blockers, u.field + ": " + u.reason.replace(/\d+%/g, "N%")); });
  if (m.kill && m.kill.hit_chance < 1) R.accuracy.hit_chance_below_1++;
  const ra = MA.evaluate(ch, { objective: "fastest" }), alt = ra.maps[0] ? ra.maps[0].map_key : null;
  const accSens = alt !== m.map_key;
  if (accSens) { R.accuracy.best_pick_changes++; B.accuracy_sensitive++; inc(R.accuracy.by_family, fam(job)); }
  if (rs === "executable" && netOk && !accSens && real) R.reliable.count++;
  if (rs === "executable" && netOk && !accSens) R.reliable_if_exp_and_accuracy_settle++;
}
const pc = (x, y) => y ? Math.round(x / y * 1000) / 10 + "%" : "n/a";
R.summary = {
  class_levels: R.class_levels, with_a_best_pick: R.best,
  executable: R.route_status.executable || 0, conditional: R.route_status.conditional || 0, no_eligible_location: R.route_status.no_eligible_location || 0,
  hours_from_real_runs: R.measured.hours_from_real_runs, hours_modeled: R.estimated.hours_modeled,
  best_pick_net_measured: R.measured.net_measured + " (" + pc(R.measured.net_measured, R.best) + ")",
  best_pick_changes_under_wiki_accuracy: R.accuracy.best_pick_changes + " (" + pc(R.accuracy.best_pick_changes, R.best) + ")",
  reliable_by_strict_definition: R.reliable.count,
  reliable_if_exp_table_and_accuracy_are_confirmed: R.reliable_if_exp_and_accuracy_settle,
};
console.log(JSON.stringify(R.summary, null, 1));
if (out) fs.writeFileSync(out, JSON.stringify(Object.assign({ generated: new Date().toISOString(), model_head: process.env.MODEL_HEAD || null }, R), null, 1));
