// Class-by-level coverage of the training model (Dec 2026): every job and build type at every level it can be,
// what the model ranks, what it can't, and (with OLD=<old classic-dmg.js>) how the old ranking compares.
// Run: node tools/training/coverage.cjs <world.json> <summary-public.json> [out dir]
//      (world.json and the summary from the live branch; out dir default ./coverage-out)
// Writes coverage.json (every row) and coverage.csv; prints a summary. Read-only: touches nothing else.
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const j = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const [worldF, pricesF, outD = "coverage-out"] = process.argv.slice(2);
if (!worldF) { console.error("usage: node tools/training/coverage.cjs <world.json> <summary-public.json> [out dir]"); process.exit(2); }
const CD = require(path.join(ROOT, "assets", "classic-dmg.js")), TM = require(path.join(ROOT, "assets", "train-model.js"));
const SK = j(path.join(ROOT, "assets", "classic-skills.json")), W = j(worldF);
const M = TM.create({ world: W, skills: SK, mobs: j(path.join(ROOT, "data", "mobs.json")), itemdb: j(path.join(ROOT, "data", "itemdb.json")), prices: { windia: pricesF ? j(pricesF) : null }, runs: j(path.join(ROOT, "data", "trainruns.json")) });
const OLD = process.env.OLD ? require(path.resolve(process.env.OLD)) : null, OE = OLD ? OLD.Engine(SK) : null, W2 = OLD ? j(worldF) : null;
const isle = (k) => { const m = W.maps[k]; return !!m && (m.region === "Maple Island" || (m.id > 0 && m.id < 10000000)); };
const rows = [];
function span(job) { const f = CD.JOBS[job].fam; return job === "Beginner" ? [1, 30] : f === job ? [10, 29] : [30, 100]; }
for (const job of Object.keys(CD.JOBS)) {
  const types = CD.buildTypes(job).length ? CD.buildTypes(job) : [null];
  const [lo, hi] = span(job);
  for (const type of types) for (const st of job === "Beginner" ? ["left", "on_island"] : ["left"]) for (let L = lo; L <= hi; L++) {
    const r = M.evaluate({ job, type, level: L, world: "windia", island_status: st }, { objective: "fastest" });
    const top = r.maps[0] || null, prof = r.maps.slice().sort((a, b) => a.rank.profit - b.rank.profit)[0] || null;
    const row = { job, type: type || "", level: L, island_status: st, ranked: r.maps.length, not_ranked: r.not_ranked.length,
      nothing_fits: !r.maps.length, top_fastest: top && top.map_key, top_exp_hr: top && top.exp_hr.sustainable, top_conservative: top && top.exp_hr.conservative,
      top_access: top && top.access.status, top_profit: prof && prof.mesos_hr.net != null ? prof.map_key : null, top_net: prof && prof.mesos_hr.net,
      maps_with_net: r.maps.filter((m) => m.mesos_hr.net != null).length, top_income_coverage: top && top.mesos_hr.income_coverage,
      unknown_access_ranked: r.maps.filter((m) => m.access.status === "unknown").length, confidence: top ? top.confidence : null };
    if (OE && st === "left") {
      const o = OE.rankMaps(OE.typical(job, L, type), W2), keys = o.fit.map((h) => h.pg);
      row.old_ranked = keys.length; row.old_island_in_list = keys.filter(isle).length; row.old_top_is_island = !!keys[0] && isle(keys[0]);
      row.old_top5_island = keys.slice(0, 5).filter(isle).length;
    }
    rows.push(row);
  }
}
fs.mkdirSync(outD, { recursive: true });
fs.writeFileSync(path.join(outD, "coverage.json"), JSON.stringify({ schema: "clubfm.training.coverage/1", calc_version: M.version, world_built: W.built || null, prices_at: pricesF ? j(pricesF).at || null : null, rows }, null, 0));
const cols = Object.keys(rows.reduce((a, r) => Object.assign(a, r), {}));
fs.writeFileSync(path.join(outD, "coverage.csv"), [cols.join(",")].concat(rows.map((r) => cols.map((c) => { const v = r[c]; return v == null ? "" : /[,"]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v; }).join(","))).join("\n"));
// summary
const left = rows.filter((r) => r.island_status === "left"), by = (f) => rows.filter(f).length;
const S = { rows: rows.length, builds: new Set(rows.map((r) => r.job + "/" + r.type + "/" + r.island_status)).size,
  nothing_fits: by((r) => r.nothing_fits), top_has_net: by((r) => r.top_profit), any_net: by((r) => r.maps_with_net > 0),
  top_unknown_access: by((r) => r.top_access === "unknown"), island_leak_new: left.filter((r) => r.top_fastest && isle(r.top_fastest)).length };
if (OE) Object.assign(S, { old_lists_with_island: left.filter((r) => r.old_island_in_list > 0).length, old_top_island: left.filter((r) => r.old_top_is_island).length, old_top5_island: left.filter((r) => r.old_top5_island > 0).length, left_rows: left.length });
const gaps = {}; rows.filter((r) => r.nothing_fits).forEach((r) => { const k = r.job + (r.type ? "/" + r.type : "") + (r.island_status === "on_island" ? " (island)" : ""); (gaps[k] = gaps[k] || []).push(r.level); });
S.gaps = Object.fromEntries(Object.entries(gaps).map(([k, v]) => [k, v.length > 6 ? v[0] + "-" + v[v.length - 1] + " (" + v.length + " levels)" : v.join(",")]));
fs.writeFileSync(path.join(outD, "coverage-summary.json"), JSON.stringify(S, null, 1));
console.log(JSON.stringify(S, null, 1));
