// Monster coverage register and the most valuable missing datasets (Dev Cycle 3, section 11).
// For every monster MapleFM knows (game data and the training list): what is confirmed (EXP, combat stats), what money
// data exists (measured meso, measured drop rates, legacy reports, prohibited-lineage drop lines), and how much of the
// training recommendations depends on it: the class-levels (every job at every level it can exist, 1-100, fastest)
// whose top 3 maps include the monster, and the best picks it is on. Then: which datasets would raise coverage most,
// simulated by marking monsters as measured and recounting maps whose net could be stated.
// Run: node tools/training/monster-register.cjs <world.json> <summary-public.json> <itemguide.json> [out.json]
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const [wf, pf, gf, out] = process.argv.slice(2);
const W = J(wf), MOBS = J(path.join(ROOT, "data", "mobs.json")), G = J(gf);
const TM = require(path.join(ROOT, "assets", "train-model.js"));
const M = TM.create({ world: W, skills: J(path.join(ROOT, "assets", "classic-skills.json")), mobs: MOBS, itemdb: J(path.join(ROOT, "data", "itemdb.json")), prices: { windia: J(pf) }, runs: J(path.join(ROOT, "data", "trainruns.json")), shops: G });
const GR = M.jobGraph(), MIN = M.ASSUME.min_income_coverage;
// ---- the roster: every character that can exist, fastest objective, top 3 maps
const use = {}, mapUse = {}, cl = [], slots = [];
for (const job of Object.keys(GR)) for (let L = GR[job].min_level; L <= 100; L++) for (const st of job === "Beginner" ? ["on_island", "left"] : ["left"]) {
  if (job === "Beginner" && st === "on_island" && L > 30) continue;
  const r = M.evaluate({ job, level: L, world: "windia", island_status: st }, { objective: "fastest" });
  if (r.status !== "ok") continue;
  cl.push([job, L, st]);
  r.maps.slice(0, 3).forEach((m, i) => {
    const mu = mapUse[m.map_key] || (mapUse[m.map_key] = { map_key: m.map_key, class_levels: 0, best: 0, mobs: m.mobs.map((x) => [x.name, x.count]), net_known: m.mesos_hr.net != null, income_coverage: m.mesos_hr.income_coverage, drop_coverage: m.mesos_hr.drop_coverage, costs_known: m.mesos_hr.total_cost != null });
    mu.class_levels++; if (i === 0) mu.best++;
    slots.push({ map_key: m.map_key, costs_known: m.mesos_hr.total_cost != null, job: job });
    m.mobs.forEach((x) => { const u = use[x.name] || (use[x.name] = { cls: new Set(), jobs: new Set(), best: 0, top3: 0 }); u.cls.add(job + "|" + L + "|" + st); u.jobs.add(job); u.top3++; if (i === 0) u.best++; });
  });
}
// ---- per monster
const names = Array.from(new Set(Object.keys(W.mobs).concat(Object.keys(MOBS)))).sort();
const lines = {}; Object.values(G.items).forEach((v) => (v.d || []).forEach((d) => { const k = d[0]; const e = lines[k] || (lines[k] = { rated: 0, quest: 0, unrated: 0 }); if (d[2] != null) e.rated++; else if (d[5] === 1) e.quest++; else e.unrated++; }));
const spawnMaps = {}; Object.entries(W.maps).forEach(([k, m]) => (m.mobs || []).forEach((x) => { const n = Array.isArray(x) ? x[0] : x; (spawnMaps[n] = spawnMaps[n] || []).push(k); }));
const reg = names.map((n) => {
  const w = W.mobs[n], d = MOBS[n], mz = d && d[5], u = use[n];
  const meso = mz && mz[1] ? (mz[3] === "wiki" ? "measured (wiki)" : "legacy report (not counted)") : "none";
  const rates = d && (d[6] || []).length ? "measured (wiki, " + d[6].length + " items)" : "none";
  const ln = lines[n] || { rated: 0, quest: 0, unrated: 0 };
  const need = []; if (meso !== "measured (wiki)") need.push("meso"); if (!/^measured/.test(rates)) need.push("drop_rates");
  return { name: n, mob_id: w ? w.id : null, level: w ? w.lv : d ? d[0] : null, in_game_data: !!w, in_training_list: !!d,
    exp: w && w.exp != null ? { value: w.exp, status: "VERIFIED", source: "maplestory.io Classic World 1.2" } : { value: null, status: "UNKNOWN" },
    combat_stats: w ? "VERIFIED (game data 1.2)" : "UNKNOWN", direct_mesos: meso, drop_rates: rates,
    drop_lines: { rated: ln.rated, quest_only: ln.quest, unrated_prohibited_or_research: ln.unrated }, spawn_maps: (spawnMaps[n] || []).length,
    money_status: need.length === 0 ? "complete for the model (meso and rates measured)" : need.length === 2 ? "unknown" : "partial (" + need.join(", ") + " missing)",
    missing: need, used_in: u ? { class_levels_top3: u.cls.size, best_picks: u.best, jobs: Array.from(u.jobs).length } : { class_levels_top3: 0, best_picks: 0, jobs: 0 },
    priority: u && need.length ? u.cls.size * need.length + 3 * u.best : 0 };
});
reg.sort((a, b) => b.priority - a.priority || b.used_in.class_levels_top3 - a.used_in.class_levels_top3);
// ---- simulation: a map's net can be stated when measured meso AND measured rates cover >= MIN of its spawns (by count),
// and its costs are known. The model weights by kills; this uses spawn counts, checked against the model below.
const measured = new Set(names.filter((n) => { const d = MOBS[n]; return d && d[5] && d[5][1] && d[5][3] === "wiki" && (d[6] || []).length; }));
function share(mu, set) { const tot = mu.mobs.reduce((a, x) => a + x[1], 0); return tot ? mu.mobs.reduce((a, x) => a + (set.has(x[0]) ? x[1] : 0), 0) / tot : 0; }
const maps = Object.values(mapUse);
const agree = maps.filter((mu) => (share(mu, measured) >= MIN) === (Math.min(mu.income_coverage || 0, mu.drop_coverage || 0) >= MIN)).length;
function coveredClassLevels(set) { return slots.filter((sl) => sl.costs_known && share(mapUse[sl.map_key], set) >= MIN).length; }
const totalSlots = slots.length, base = coveredClassLevels(measured);
const unknownCostSlots = slots.filter((sl) => !sl.costs_known), unknownCostJobs = Array.from(new Set(unknownCostSlots.map((sl) => sl.job)));
function withTop(k) { const s = new Set(measured); reg.filter((x) => x.missing.length && x.in_training_list).slice(0, k).forEach((x) => s.add(x.name)); return s; }
const steps = [5, 10, 20, 30, 50, 68].map((k) => ({ monsters_measured_next: k, top3_slots_with_net: coveredClassLevels(withTop(k)), share_pct: Math.round(1000 * coveredClassLevels(withTop(k)) / totalSlots) / 10 }));
const all = new Set(names);
const doc = { schema: "clubfm.training.monster-register/1", generated_at: new Date().toISOString(), class_levels_evaluated: cl.length,
  method: "every job at every level it can exist (1st jobs from 10, 2nd jobs from 30), up to 100, Windia, fastest; Beginners also on the island to 30. A monster is 'used' when it spawns on one of the top 3 maps. Priority = class-levels x missing parts + 3 x best picks.",
  counts: { monsters: names.length, in_game_data: names.filter((n) => W.mobs[n]).length, in_training_list: names.filter((n) => MOBS[n]).length,
    exp_verified: reg.filter((x) => x.exp.status === "VERIFIED").length, meso_measured: reg.filter((x) => x.direct_mesos === "measured (wiki)").length, meso_legacy: reg.filter((x) => /legacy/.test(x.direct_mesos)).length,
    rates_measured: reg.filter((x) => /^measured/.test(x.drop_rates)).length, money_complete: reg.filter((x) => !x.missing.length).length, used_in_recommendations: reg.filter((x) => x.used_in.class_levels_top3 > 0).length,
    used_and_money_unknown: reg.filter((x) => x.used_in.class_levels_top3 > 0 && x.missing.length).length },
  simulation: { rule: "net stated when measured meso and rates cover >= " + MIN + " of a map's spawns and costs are known", check_against_model: agree + " of " + maps.length + " top-3 maps agree with the model's own coverage verdict",
    top3_slots: totalSlots, now: { slots_with_net: base, share_pct: Math.round(1000 * base / totalSlots) / 10 }, if_next_measured: steps,
    if_every_monster_measured: { slots_with_net: coveredClassLevels(all), share_pct: Math.round(1000 * coveredClassLevels(all) / totalSlots) / 10, note: unknownCostSlots.length + " slots stay unknown: their costs are unknown (" + unknownCostJobs.join(", ") + ": throwing-star set size and recharge price)" } },
  monsters: reg };
if (out) fs.writeFileSync(out, JSON.stringify(doc, null, 1) + "\n");
console.log(JSON.stringify({ counts: doc.counts, simulation: doc.simulation }, null, 1));
console.log("top 15:"); reg.slice(0, 15).forEach((x) => console.log(" ", x.name, x.level, x.money_status, "class-levels", x.used_in.class_levels_top3, "best", x.used_in.best_picks, "prio", x.priority));
