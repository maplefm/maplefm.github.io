// our own players' training runs (data/trainruns.json) and the training model: a run tunes the time between kills only
// together with others of its kind, and a few odd runs can't bend it far. Run: node tests/trainruns.cjs
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), CD = require(path.join(ROOT, "assets", "classic-dmg.js"));
const E = CD.Engine(JSON.parse(fs.readFileSync(path.join(ROOT, "assets", "classic-skills.json"), "utf8")));
const runs = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "trainruns.json"), "utf8")).runs;
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
ok("every run has what the tuning needs", runs.length && runs.every((r) => r.per_hour.kills > 0 && r.model.walk_s > 0 && typeof r.ranged === "boolean"), runs.length);
const far = runs.filter((r) => r.ranged && r.hunting).length, near = runs.filter((r) => !r.ranged && r.hunting).length, cal = Object.assign({}, E.calFromRuns(runs));
ok("fewer than three hunting runs of a kind tune nothing", (far >= 3 || cal.far === 1) && (near >= 3 || cal.near === 1), [far, near, cal]);
const odd = (k) => ({ hunting: true, ranged: false, per_hour: { kills: k }, model: { walk_s: 1, kill_s: 1 } });
ok("three runs: the middle one counts", Math.abs(E.calFromRuns([odd(1800), odd(1600), odd(200)]).near - 1.25) < 1e-9, E.WALKCAL);
ok("tuning stays between half and one and a half", E.calFromRuns([odd(100), odd(100), odd(100)]).near === 1.5 && E.calFromRuns([odd(3500), odd(3500), odd(3500)]).near === 0.5, E.WALKCAL);
process.exit(fails ? 1 : 0);
