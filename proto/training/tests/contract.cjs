#!/usr/bin/env node
// Training prototype: the model interface, checked for every job at every level 1 to 200.
//   node proto/training/tests/contract.cjs [--matrix out.csv]
// Runs against thread 04's model when TRAIN_MODEL=<path to a module exporting create()> is set, else the stand-in.
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..", "..");
const rd = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8"));
// thread 04's copy of the engine (it adds the island option); the stand-in runs on it too
global.ClassicDmg = require(path.join(ROOT, "proto/training/model/classic-dmg.js"));
const impl = process.env.TRAIN_MODEL ? require(path.resolve(process.env.TRAIN_MODEL)) : require(path.join(__dirname, "..", "adapter.js"));
let pass = 0, fail = 0; const failed = [];
function ok(name, cond, info) { if (cond) pass++; else { fail++; failed.push(name); console.log("FAIL " + name + (info !== undefined ? "  -> " + JSON.stringify(info).slice(0, 300) : "")); } }
let M;
try {
  // the stand-in reads the cut-down price files; thread 04's model reads the public summary rows and NPC prices
  const real = !!process.env.TRAIN_MODEL;
  M = impl.create({ world: rd("proto/training/data/world.json"), skills: rd("assets/classic-skills.json"), mobs: rd("proto/training/data/mobs.json"), runs: rd("proto/training/data/trainruns.json"),
    prices: real ? { windia: rd("proto/training/data/summary-windia.json"), zenith: rd("proto/training/data/summary-zenith.json") } : { windia: rd("proto/training/data/prices-windia.json"), zenith: rd("proto/training/data/prices-zenith.json") },
    itemdb: real ? rd("proto/training/data/itemdb.json") : undefined });
} catch (e) { console.error("harness: model did not build: " + e.message); process.exit(2); }
const W = rd("proto/training/data/world.json"), ISL = new Set(Object.keys(W.maps).filter(k => W.maps[k].region === "Maple Island"));
const JOBS = Object.keys(global.ClassicDmg.JOBS);
const finiteOrNull = v => v === null || (typeof v === "number" && isFinite(v));
const rows = [["job", "level", "island_status", "ranked", "not_ranked", "top_fastest", "top_exp_hr", "top_profit", "top_net_mesos_hr", "island_maps_ranked"]];
const seen = {};
// the stand-in names a map by its world key and puts eligibility on the map; thread 04's model uses map_key and access
const key = m => m.map_key || m.name, acc = m => m.access || m.eligibility, islandOf = r => r.island || (r.character && r.character.ranked_as);
const checks = (name, ch, r) => {
  const tag = (k) => { if (seen[name + k]) return; seen[name + k] = 1; };
  ok(`contract: schema is clubfm.training.result/1 or /2 (${name})`, /^clubfm\.training\.result\/[12]$/.test(r.schema), r.schema);
  const isl = r.maps.filter(m => ISL.has(key(m))).length + r.not_ranked.filter(m => ISL.has(key(m))).length;
  if (ch.class !== "Beginner") ok(`contract: a job always counts as having left Maple Island (${name})`, isl === 0 && islandOf(r) === "left", [isl, islandOf(r)]);
  else if (ch.island_status === "on_island") ok(`contract: on the island, only island maps are ranked (${name})`, r.maps.every(m => ISL.has(key(m))), r.maps.filter(m => !ISL.has(key(m))).map(key));
  else ok(`contract: left or unknown, no Maple Island map anywhere in the result (${name})`, isl === 0, isl);
  ok(`contract: every ranked map is eligible (${name})`, r.maps.every(m => acc(m) && /^accessible/.test(acc(m).status)), r.maps.filter(m => !(acc(m) && /^accessible/.test(acc(m).status))).map(m => key(m) + ": " + (acc(m) && acc(m).status)));
  ok(`contract: eligibility covers every map (${name})`, r.eligibility.length === Object.keys(W.maps).length, r.eligibility.length);
  const bad = []; r.maps.forEach(m => { ["theoretical", "sustainable", "conservative", "observed"].forEach(k => { if (!finiteOrNull(m.exp_hr[k])) bad.push(m.name + " exp_hr." + k); }); ["gross", "liquid", "market_dependent", "hp_cost", "mp_cost", "other_cost", "net"].forEach(k => { if (!finiteOrNull(m.mesos_hr[k])) bad.push(m.name + " mesos_hr." + k); }); });
  ok(`contract: every number is finite or null, never NaN (${name})`, bad.length === 0, bad.slice(0, 5));
  for (const k of ["fastest", "profit", "balanced", "self_sustaining", "low_capital", "low_consumable", "valuable_drops"]) {
    // result/2: a map the model can't compare for this objective has rank null; the ranked ones are still 1..k with no gaps
    const ranks = r.maps.map(m => m.rank && m.rank[k]).filter(v => v != null).sort((a, b) => a - b);
    ok(`contract: ranking ${k} is 1..k with no gaps among compared maps (${name})`, ranks.every((v, i) => v === i + 1) && (r.schema === "clubfm.training.result/1" ? ranks.length === r.maps.length : true), ranks.slice(0, 5));
  }
  // unknown money stays unknown: a map with no net is never ranked by an objective that needs net (no false winner)
  const needNet = ["profit", "balanced", "self_sustaining"], falseWin = r.maps.filter(m => m.mesos_hr.net == null && m.rank && needNet.some(k => m.rank[k] != null)).map(m => key(m));
  ok(`contract: a map with unknown net is never ranked by profit, balanced or pays-for-itself (${name})`, falseWin.length === 0, falseWin.slice(0, 4));
  if (r.objective_status) ok(`contract: no winner when the objective can't be evaluated (${name})`, r.objective_status.evaluable || r.best == null, [r.objective, r.best]);
  // a missing number is explained: listed in the result's or the map's "unavailable", or (net) by too little measured income
  const top = new Set(r.unavailable.map(u => u.field)), unexplained = [];
  r.maps.forEach(m => {
    const own = new Set((m.unavailable || []).map(u => u.field));
    for (const f of ["mesos_hr.mp_cost", "mesos_hr.other_cost", "mesos_hr.net", "exp_hr.conservative"]) {
      const [g, k] = f.split("."); if (m[g][k] !== null) continue;
      if (top.has(f) || own.has(f) || top.has(g) || (k === "net" && m.mesos_hr.income_coverage != null && m.mesos_hr.income_coverage < 0.5)) continue;
      if (k === "net" && m.mesos_hr.net_status && m.mesos_hr.net_status !== "estimated") continue;     // result/2 says why net is missing
      if (k === "other_cost" && m.supplies && m.supplies.ammo && m.supplies.ammo.item && m.supplies.ammo.mesos_hr == null) continue;   // ammunition with no price
      unexplained.push((m.map_key || m.name) + " " + f);
    }
  });
  ok(`contract: every missing number says why (${name})`, unexplained.length === 0, unexplained.slice(0, 4));
};
const t0 = Date.now(); let n = 0, refusedN = 0;
for (const job of JOBS) for (let lv = 1; lv <= 200; lv++) {
  const statuses = job === "Beginner" ? ["unknown", "left", "on_island"] : ["on_island"];   // a job with on_island must still come back "left"
  for (const st of statuses) {
    const ch = { class: job, level: lv, island_status: st, world: lv % 2 ? "Windia" : "Zenith" };
    let r; try { r = M.evaluate(ch); } catch (e) { ok(`contract: evaluate never throws (${job} ${lv} ${st})`, false, e.message); continue; }
    n++;
    // train-model/0.3.0 refuses characters that can't exist (a 2nd job below 30, a 1st job below 10) and levels above
    // the cap. Those must come back refused with no maps, and nothing else may be refused.
    const G = M.jobGraph ? M.jobGraph() : null;
    if (G) { const impossible = lv < G[job].min_level || lv > (M.MAX_LEVEL || 100), refused = r.status === "invalid_input" || r.status === "unsupported_level";
      ok(`contract: impossible characters are refused and possible ones are not (${job} ${lv} ${st})`, impossible === refused && (!refused || ((r.maps || []).length === 0 && (r.status === "unsupported_level" ? lv > (M.MAX_LEVEL || 100) : (r.code || (r.raw && r.raw.code)) === "invalid_advancement"))), { status: r.status, code: r.code || (r.raw && r.raw.code) });
      if (refused) { refusedN++; continue; } }
    checks(`${job} ${lv} ${st}`, ch, r);
    const f = r.maps.slice().sort((a, b) => a.rank.fastest - b.rank.fastest)[0], p = r.maps.slice().sort((a, b) => a.rank.profit - b.rank.profit)[0];
    rows.push([job, lv, st, r.maps.length, r.not_ranked.length, f ? key(f) : "", f ? Math.round(f.exp_hr.sustainable) : "", p ? key(p) : "", p && p.mesos_hr.net !== null ? Math.round(p.mesos_hr.net) : "", r.maps.filter(m => ISL.has(key(m))).length]);
  }
}
const i = process.argv.indexOf("--matrix"); if (i > 0) fs.writeFileSync(process.argv[i + 1], rows.map(r => r.map(c => /[",]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : c).join(",")).join("\n") + "\n");
console.log(`${n} evaluations (${refusedN} refused as impossible) in ${Date.now() - t0} ms (${impl === require(path.join(__dirname, "..", "adapter.js")) ? "stand-in" : "TRAIN_MODEL"})`);
// collapse per-case failures to one line per named check
const names = {}; failed.forEach(f => { const k = f.replace(/ \(.*\)$/, ""); names[k] = (names[k] || 0) + 1; });
Object.keys(names).forEach(k => console.log("FAIL " + k + " (" + names[k] + " cases)"));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
