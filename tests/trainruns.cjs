// the owner's real training runs tune the training model (Nov 30 2026): walking time and EXP a kill, ranged and melee apart,
// from data/trainruns.json. Each run's own map, worked out with the tuning, gives back that run's kills and EXP an hour.
// Run: node tests/trainruns.cjs
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), CD = require(path.join(ROOT, "assets", "classic-dmg.js"));
const E = CD.Engine(JSON.parse(fs.readFileSync(path.join(ROOT, "assets", "classic-skills.json"), "utf8")));
const runs = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "trainruns.json"), "utf8")).runs;
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
ok("every run has what the tuning needs", runs.length && runs.every((r) => r.per_hour.kills > 0 && r.per_kill.exp > 0 && r.model.walk_s > 0 && r.model.exp_kill > 0 && typeof r.ranged === "boolean"), runs.length);
const cal = E.calFromRuns(runs);
ok("ranged tuned from ranged runs, melee left alone until a melee run", runs.some((r) => r.ranged) ? cal.far !== 1 : cal.far === 1, cal);
ok("melee unchanged with no melee run", runs.some((r) => !r.ranged) || (cal.near === 1 && cal.expNear === 1), cal);
// each run, on a stand-in map with the run's model numbers: kills and EXP an hour come back to the real ones
for (const r of runs) {
  const walk = r.model.walk_s * cal[r.ranged ? "far" : "near"], kph = 3600 / (r.model.kill_s + walk), eph = kph * r.model.exp_kill * cal[r.ranged ? "expFar" : "expNear"];
  ok(`${r.map}, Lv ${r.level} ${r.job}: kills an hour within 5% (${Math.round(kph)} vs ${r.per_hour.kills})`, Math.abs(kph / r.per_hour.kills - 1) < 0.05);
  ok(`${r.map}, Lv ${r.level} ${r.job}: EXP an hour within 5% (${Math.round(eph)} vs ${r.per_hour.exp})`, Math.abs(eph / r.per_hour.exp - 1) < 0.05);
}
ok("tuning stays between half and one and a half", Object.values(cal).every((v) => v >= 0.5 && v <= 1.5), cal);
process.exit(fails ? 1 : 0);
