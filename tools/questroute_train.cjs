// For each level, the maps every class can train on: each class's EXP an hour there as a share of its own best map,
// scored by the weakest class. Out: {level: [[map, worstShare, {build: eph}], ...]} best first.
const fs = require("fs"), path = require("path"), REPO = path.join(__dirname, "..");
const CD = require(path.join(REPO, "assets", "classic-dmg.js"));
const W = JSON.parse(fs.readFileSync(process.argv[2], "utf8")), D = JSON.parse(fs.readFileSync(path.join(REPO, "assets", "classic-skills.json"), "utf8")), E = CD.Engine(D);
try { E.calFromRuns(JSON.parse(fs.readFileSync(path.join(REPO, "data", "trainruns.json"), "utf8")).runs); } catch (e) {}
const FIRST = [["Warrior", null], ["Magician", null], ["Bowman", null], ["Thief", "assassin"], ["Thief", "bandit"]];
const SECOND = [["Fighter", null], ["Page", null], ["Spearman", null], ["Fire Poison Wizard", null], ["Ice Lightning Wizard", null], ["Cleric", null],
  ["Hunter", null], ["Crossbowman", null], ["Assassin", "assassin"], ["Bandit", "bandit"]];
const out = {};
for (const L of JSON.parse(process.argv[3])) {
  const builds = L < 10 ? [["Beginner", null]] : L < 30 ? FIRST : SECOND;
  const per = {}; const best = {};
  for (const [job, type] of builds) {
    const k = job + (type ? " " + type : ""); const r = E.rankMaps(E.typical(job, L, type), W);
    best[k] = r.fit.length ? r.fit[0].eph : 0;
    for (const h of r.fit) (per[h.pg] = per[h.pg] || {})[k] = Math.round(h.eph);
  }
  const keys = Object.keys(best);
  out[L] = Object.entries(per).filter(([m, v]) => keys.every((k) => v[k]))
    .map(([m, v]) => [m, Math.min(...keys.map((k) => v[k] / best[k])), v]).sort((a, b) => b[1] - a[1]).slice(0, 12);
}
fs.writeFileSync(process.argv[4], JSON.stringify(out));
for (const [L, v] of Object.entries(out)) console.log(L, v.length, v.slice(0, 3).map((x) => x[0] + " " + Math.round(x[1] * 100) + "%").join(" | "));
