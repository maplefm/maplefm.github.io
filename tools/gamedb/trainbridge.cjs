// Runs the real training model (thread 04's assets/train-model.js) for the dependency tests.
// node trainbridge.cjs <model checkout> <world.json> <level step>
// Prints {"chars": {"<job>:<level>": [map ids in rank order]}, "rankd": {"<job>:<level>": digest of the ranking and
// every rank-relative field}, "maps": {"<map id>": digest of the map's own results for all characters}, "evaluated": n}.
// Every job at every <step>-th level from its first level (1st jobs 10, 2nd jobs 30) to 100, plus each job's first
// level; Beginners below 10 are on Maple Island, everyone else has left. Objective 'fastest', Windia, no prices
// (market income stays unknown, as on the site when prices are missing).
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const [ROOT, WF, STEP] = process.argv.slice(2);
const J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const TM = require(path.join(ROOT, "assets", "train-model.js")), CD = require(path.join(ROOT, "assets", "classic-dmg.js"));
const opt = (f) => (fs.existsSync(path.join(ROOT, f)) ? J(path.join(ROOT, f)) : undefined);
const M = TM.create({ world: J(WF), skills: J(path.join(ROOT, "assets", "classic-skills.json")), mobs: opt("data/mobs.json"),
  itemdb: opt("data/itemdb.json"), runs: opt("data/trainruns.json"), engine: CD });
const G = M.jobGraph(), step = Math.max(1, +STEP || 3);
const chars = {}, per = {};
let n = 0;
// a map's own result, without the parts that depend on the other maps (rank, why, to_beat_*): those go in the ranking digest
const RANKISH = (k) => k === "rank" || k === "why" || k.startsWith("to_beat");
const strip = (m) => { const o = {}; for (const k of Object.keys(m)) if (!RANKISH(k)) o[k] = m[k]; return o; };
const rel = (m) => { const o = { id: m.map_id }; for (const k of Object.keys(m)) if (RANKISH(k)) o[k] = m[k]; return o; };
const H = (x) => crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
const rankd = {};
for (const job of Object.keys(CD.JOBS)) {
  const lo = G[job].min_level;
  for (let L = lo; L <= 100; L += (L === lo && lo % step ? lo % step : step)) {
    const r = M.evaluate({ job, level: L, world: "windia", island_status: job === "Beginner" && L < 10 ? "on_island" : "left" }, { objective: "fastest" });
    n++;
    chars[job + ":" + L] = r.maps.map((m) => m.map_id);
    rankd[job + ":" + L] = H([r.objective_status || null, r.maps.map(rel)]);
    for (const m of r.maps) (per[m.map_id] || (per[m.map_id] = [])).push([job, L, strip(m)]);
  }
}
const maps = {};
for (const [k, v] of Object.entries(per)) maps[k] = H(v);
process.stdout.write(JSON.stringify({ chars, rankd, maps, evaluated: n }));
