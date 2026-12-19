// What the Dev Cycle 4 inputs change (thread 04): the EXP table (assets/train-exp.js) and player-reported meso drops
// kept under owner decision G1. Same roster as monster-register.cjs: every character that can exist, 1-100, Windia,
// fastest objective. Counts, before and after:
//   hours:  class-levels whose one-level plan (L -> L+1, 1,000,000 mesos) has hours; plans by route_status
//   money:  top-3 map slots with a stated net, measured-only ("net") and with reported meso ("with_reported.net")
// Run: node tools/training/cycle4-gains.cjs <world.json> <summary-public.json> <itemguide.json> [out.json]
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const [wf, pf, gf, out] = process.argv.slice(2);
const TM = require(path.join(ROOT, "assets", "train-model.js")), EXP = require(path.join(ROOT, "assets", "train-exp.js"));
const base = { world: J(wf), skills: J(path.join(ROOT, "assets", "classic-skills.json")), mobs: J(path.join(ROOT, "data", "mobs.json")), itemdb: J(path.join(ROOT, "data", "itemdb.json")), prices: { windia: J(pf) }, runs: J(path.join(ROOT, "data", "trainruns.json")), shops: J(gf) };
const M0 = TM.create(base), M1 = TM.create(Object.assign({}, base, { expTable: EXP }));
const G = M0.jobGraph();
const res = { hours: { before: { with_hours: 0, statuses: {} }, after: { with_hours: 0, statuses: {} }, class_levels: 0 },
  money: { slots: 0, net_measured: 0, net_with_reported: 0, added_by_reported: 0, best_picks: 0, best_net_measured: 0, best_net_with_reported: 0 },
  by_band: {} };
for (const job of Object.keys(G)) for (let L = G[job].min_level; L <= 99; L++) for (const st of job === "Beginner" ? ["on_island", "left"] : ["left"]) {
  if (job === "Beginner" && st === "on_island" && L > 30) continue;
  const ch = { job, level: L, world: "windia", island_status: st, mesos: 1e6 };
  const r = M1.evaluate(ch, { objective: "fastest" }); if (r.status !== "ok") continue;
  res.hours.class_levels++;
  const band = L < 10 ? "1-9" : L < 30 ? "10-29" : L < 50 ? "30-49" : L < 70 ? "50-69" : "70-99";
  const b = res.by_band[band] || (res.by_band[band] = { class_levels: 0, hours_after: 0, slots: 0, net_measured: 0, net_with_reported: 0 }); b.class_levels++;
  for (const [k, M] of [["before", M0], ["after", M1]]) {
    const p = M.plan(ch, L + 1, "fastest"), h = p && typeof p.total_hours === "number";
    if (h) { res.hours[k].with_hours++; if (k === "after") b.hours_after++; }
    const s = (p && (p.route_status || p.status)) || "none"; res.hours[k].statuses[s] = (res.hours[k].statuses[s] || 0) + 1;
  }
  r.maps.slice(0, 3).forEach((m, i) => {
    const a = m.mesos_hr.net != null, c = m.mesos_hr.with_reported && m.mesos_hr.with_reported.net != null;
    res.money.slots++; b.slots++; if (a) { res.money.net_measured++; b.net_measured++; } if (c) { res.money.net_with_reported++; b.net_with_reported++; } if (c && !a) res.money.added_by_reported++;
    if (i === 0) { res.money.best_picks++; if (a) res.money.best_net_measured++; if (c) res.money.best_net_with_reported++; }
  });
}
const pc = (x, y) => y ? Math.round(x / y * 1000) / 10 + "%" : "n/a";
res.summary = { hours_before: pc(res.hours.before.with_hours, res.hours.class_levels), hours_after: pc(res.hours.after.with_hours, res.hours.class_levels),
  net_measured: pc(res.money.net_measured, res.money.slots), net_with_reported: pc(res.money.net_with_reported, res.money.slots) };
console.log(JSON.stringify(res, null, 1));
if (out) fs.writeFileSync(out, JSON.stringify(Object.assign({ generated: new Date().toISOString() }, res), null, 1));
