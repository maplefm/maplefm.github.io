// Which monsters' measured money data would turn the most "money unknown" best picks into ones with a measured net?
// A best pick gets a net when measured meso drops AND measured drop rates each cover >= 50% of its kills (train-model
// ASSUME.min_income_coverage). Greedy: add both kinds of data for one monster at a time, the one that completes the most
// picks first. Run: node tools/training/cycle5-unlock.cjs <world.json> <summary-public.json> <itemguide.json> [out.json]
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const [wf, pf, gf, out] = process.argv.slice(2);
const TM = require(path.join(ROOT, "assets", "train-model.js")), EXP = require(path.join(ROOT, "assets", "train-exp.js"));
const MOBS = J(path.join(ROOT, "data", "mobs.json"));
const rows = Array.isArray(MOBS) ? MOBS : MOBS.mobs || MOBS.rows || Object.values(MOBS);
const st = {};
rows.forEach((x) => { if (!Array.isArray(x)) return; st[x[2]] = st[x[2]] || {}; const z = x[5]; st[x[2]].meso = !!(z && z[1] && z[3] === "wiki"); st[x[2]].rates = !!(x[6] && x[6].length); st[x[2]].lv = x[1]; });
const M = TM.create({ world: J(wf), skills: J(path.join(ROOT, "assets", "classic-skills.json")), mobs: MOBS, itemdb: J(path.join(ROOT, "data", "itemdb.json")), prices: { windia: J(pf) }, runs: J(path.join(ROOT, "data", "trainruns.json")), shops: J(gf), expTable: EXP });
const G = M.jobGraph(), picks = [];
for (const job of Object.keys(G)) for (let L = G[job].min_level; L <= 99; L++) {
  const r = M.evaluate({ job, level: L, world: "windia", island_status: "left", mesos: 1e6 }, { objective: "fastest" });
  const m = r.status === "ok" && r.maps[0]; if (!m || m.mesos_hr.net != null) continue;
  picks.push({ who: job + " " + L, map: m.map_key, mobs: m.mobs.filter((x) => x.counted).map((x) => ({ name: x.name, n: x.count })) });
}
const known = (name, k, extra) => extra.has(name) || !!(st[name] && st[name][k]) || (k === "meso" && st[slug(name)] && st[slug(name)].meso) || (k === "rates" && st[slug(name)] && st[slug(name)].rates);
function slug(n) { return n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
const done = (p, extra) => { const t = p.mobs.reduce((a, x) => a + x.n, 0) || 1; const ms = p.mobs.filter((x) => known(x.name, "meso", extra)).reduce((a, x) => a + x.n, 0) / t, ds = p.mobs.filter((x) => known(x.name, "rates", extra)).reduce((a, x) => a + x.n, 0) / t; return ms >= 0.5 && ds >= 0.5; };
const extra = new Set(), order = [];
const candidates = [...new Set(picks.flatMap((p) => p.mobs.map((x) => x.name)))];
const mobStatus = {}; candidates.forEach((c) => mobStatus[c] = { meso_measured: known(c, "meso", new Set()), rates_measured: known(c, "rates", new Set()), in_picks: picks.filter((p) => p.mobs.some((x) => x.name === c)).length });
for (let step = 0; step < 15; step++) {
  let best = null, bestN = 0;
  for (const c of candidates) { if (extra.has(c)) continue; const e = new Set(extra); e.add(c); const n = picks.filter((p) => !done(p, extra) && done(p, e)).length; if (n > bestN) { bestN = n; best = c; } }
  if (!best) break; extra.add(best); order.push({ monster: best, newly_complete_picks: bestN, cumulative: picks.filter((p) => done(p, extra)).length, had: mobStatus[best] });
}
const res = { money_unknown_best_picks: picks.length, monsters_in_those_picks: candidates.length, greedy_order: order,
  note: "Each step assumes BOTH measured meso drops and measured drop rates become available for that monster. Picks whose monsters are all missing need several monsters before any completes, so the first steps can unlock 0 until pairs form.",
  monster_status: mobStatus };
console.log(JSON.stringify({ money_unknown_best_picks: picks.length, monsters: candidates.length, greedy: order.map((o) => o.monster + " +" + o.newly_complete_picks + " = " + o.cumulative) }, null, 1));
if (out) fs.writeFileSync(out, JSON.stringify(res, null, 1));
