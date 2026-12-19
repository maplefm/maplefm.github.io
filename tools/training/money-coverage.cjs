// Why net mesos is missing, and what can still be shown (Dev Cycle 2, section 7). Every job at every level 1-100,
// Windia prices, the profit objective: per class-level, how many ranked maps have a known net, and for each map that
// lacks one, which part is missing. Per map: measured meso and drop-rate coverage, and the monsters missing data.
// Run: node tools/training/money-coverage.cjs <world.json> <summary-public.json> <itemguide.json> [out.json]
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const [wf, pf, gf, outF] = process.argv.slice(2);
const TM = require(path.join(ROOT, "assets", "train-model.js")), CD = require(path.join(ROOT, "assets", "classic-dmg.js"));
const MOBS = J(path.join(ROOT, "data", "mobs.json"));
const M = TM.create({ world: J(wf), skills: J(path.join(ROOT, "assets", "classic-skills.json")), mobs: MOBS, itemdb: J(path.join(ROOT, "data", "itemdb.json")), prices: { windia: J(pf) }, shops: J(gf), runs: J(path.join(ROOT, "data", "trainruns.json")) });
const rows = [], maps = {}, causes = { meso_drops: 0, drop_rates: 0, ammo: 0, other_cost: 0 };
const G = M.jobGraph();   // only characters that can exist: 1st jobs from 10, 2nd jobs from 30
for (const job of Object.keys(CD.JOBS)) for (let L = G[job].min_level; L <= 100; L++) {
  const r = M.evaluate({ job, level: L, world: "windia", island_status: job === "Beginner" && L < 10 ? "on_island" : "left" }, { objective: "profit" });
  const known = r.maps.filter((m) => m.mesos_hr.net != null), why = { meso_drops: 0, drop_rates: 0, ammo: 0, other_cost: 0 };
  r.maps.forEach((m) => {
    const z = m.mesos_hr, e = maps[m.map_key] || (maps[m.map_key] = { map_key: m.map_key, region: m.region_id, meso_coverage: z.income_coverage, drop_coverage: z.drop_coverage, ranked_in: 0, net_known_in: 0, missing_mobs: m.mobs.filter((x) => x.counted && !(MOBS[x.name] && MOBS[x.name][5] && MOBS[x.name][5][3] === "wiki")).map((x) => x.name) });
    e.ranked_in++; if (z.net != null) { e.net_known_in++; return; }
    if (z.income_coverage < 0.5) { why.meso_drops++; causes.meso_drops++; }
    if (z.drop_coverage < 0.5) { why.drop_rates++; causes.drop_rates++; }
    if (z.ammo_cost === null) { why.ammo++; causes.ammo++; }
    if (z.total_cost === null && z.ammo_cost !== null) { why.other_cost++; causes.other_cost++; }
  });
  const top = r.maps[0];
  rows.push({ job, level: L, ranked: r.maps.length, net_known: known.length, evaluable: r.objective_status.evaluable, missing_because: why,
    partial_top: top ? { map: top.map_key, counted_income: top.mesos_hr.counted_income, known_costs: top.mesos_hr.known_costs, hp_cost: top.mesos_hr.hp_cost, mp_cost: top.mesos_hr.mp_cost, ammo_cost: top.mesos_hr.ammo_cost } : null });
}
const band = (lo, hi) => { const s = rows.filter((x) => x.level >= lo && x.level <= hi); return { band: lo + "-" + hi, class_levels: s.length, with_any_known_net: s.filter((x) => x.net_known > 0).length, ranked_maps: s.reduce((a, x) => a + x.ranked, 0), net_known_maps: s.reduce((a, x) => a + x.net_known, 0) }; };
const bands = [[1, 9], [10, 19], [20, 29], [30, 39], [40, 49], [50, 59], [60, 69], [70, 100]].map(([a, b]) => band(a, b));
const byJob = {}; rows.forEach((x) => { const o = byJob[x.job] || (byJob[x.job] = { class_levels: 0, with_any_known_net: 0 }); o.class_levels++; if (x.net_known > 0) o.with_any_known_net++; });
const mobsAll = Object.keys(MOBS), mesoWiki = mobsAll.filter((k) => MOBS[k][5] && MOBS[k][5][3] === "wiki").length, mesoRep = mobsAll.filter((k) => MOBS[k][5] && MOBS[k][5][3] === "reported").length, drops = mobsAll.filter((k) => (MOBS[k][6] || []).length).length;
const out = { generated: new Date().toISOString().slice(0, 10), monsters: { total: mobsAll.length, wiki_meso: mesoWiki, legacy_reported_meso_not_counted: mesoRep, no_meso_data: mobsAll.length - mesoWiki - mesoRep, with_drop_rates: drops },
  causes_over_all_unknown_net_maps: causes, bands, by_job: byJob, maps: Object.values(maps).sort((a, b) => b.ranked_in - a.ranked_in), rows };
console.log(JSON.stringify({ monsters: out.monsters, causes, bands }, null, 1));
if (outF) fs.writeFileSync(outF, JSON.stringify(out, null, 1));
