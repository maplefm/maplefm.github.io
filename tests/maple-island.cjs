// Maple Island never shows up for a character who has left it (Dec 18 2026).
// Once a character sails from Southperry to Lith Harbor they can't come back, and every 1st job instructor is on
// Victoria Island. The training ranking (assets/classic-dmg.js rankMaps) used to pick maps by monster level only, so a
// level 12 Warrior's "Most mesos" and "Fewest potions" picks were Tomato Field and East Entrance to Mushroom Town.
// Run: node tests/maple-island.cjs [world.json]     (world.json from the live branch; without it, a made-up world only)
//      ENGINE=<path to a classic-dmg.js copy> runs the same checks on that copy (tests/maple-island-faults.cjs uses it)
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const ROOT = path.join(__dirname, "..");
const CD = require(process.env.ENGINE ? path.resolve(process.env.ENGINE) : path.join(ROOT, "assets", "classic-dmg.js"));
const D = JSON.parse(fs.readFileSync(path.join(ROOT, "assets", "classic-skills.json"), "utf8")), E = CD.Engine(D);
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 400))); if (!c) fails++; };

// ---------------------------------------------------------------- a made-up world: two island maps, three on Victoria
// numbers are invented; only the shape matches world.json
function mob(lv, hp, exp) { return { lv, hp, exp, wdef: 0, mdef: 0, eva: 0, acc: 10, atk: 5 }; }
const FAKE = {
  mobs: { "Test Snail": mob(1, 15, 3), "Test Shroom": mob(3, 40, 6), "Test Pig": mob(7, 90, 12), "Test Boar": mob(25, 500, 45), "Test Lupin": mob(37, 1300, 75) },
  maps: {
    "Isle Port": { id: 60, region: "Maple Island", type: "Town", mobs: [], portals: [["Isle Field", "walking", 0, 0, "", 0], ["Main Harbor", "transport", 0, 0, "", 0]] },
    "Isle Field": { id: 1003, region: "Maple Island", type: "Field", mobs: [["Test Snail", 10], ["Test Shroom", 8]], portals: [["Isle Port", "walking", 0, 0, "", 0], ["Isle Meadow", "walking", 0, 0, "", 0]] },
    "Isle Meadow": { id: 1004, region: "Maple Island", type: "Field", mobs: [["Test Shroom", 12]], portals: [["Isle Field", "walking", 0, 0, "", 0]] },
    "Main Harbor": { id: 10400000, region: "Victoria Island", type: "Town", mobs: [], portals: [["Main Path", "walking", 0, 0, "", 0]] },
    "Main Path": { id: 10400100, region: "Victoria Island", type: "Field", mobs: [["Test Snail", 6], ["Test Pig", 10]], portals: [["Main Harbor", "walking", 0, 0, "", 0], ["Boar Hill", "walking", 0, 0, "", 0], ["Lupin Wood", "walking", 0, 0, "", 0]] },
    "Boar Hill": { id: 10100200, region: "Victoria Island", type: "Field", mobs: [["Test Boar", 14]], portals: [["Main Path", "walking", 0, 0, "", 0]] },
    "Lupin Wood": { id: 10100300, region: "Victoria Island", type: "Field", mobs: [["Test Lupin", 12]], portals: [["Main Path", "walking", 0, 0, "", 0]] }
  }
};
const JOBS = Object.keys(CD.JOBS);
function builds(job) { return CD.buildTypes(job).length ? CD.buildTypes(job) : ["pure"]; }
// the test's own reading of "on the island" (not the engine's), so a broken engine can't mark its own homework
function onIsle(W, pg) { const m = W.maps[pg]; return !!m && (m.region === "Maple Island" || (m.id > 0 && m.id < 10000000)); }

function suite(W, label, full) {
  const isle = Object.keys(W.maps).filter((p) => onIsle(W, p));
  const isleHunt = isle.filter((p) => (W.maps[p].mobs || []).length && W.maps[p].type !== "Town");
  ok(`${label}: the world has island maps to test with`, isleHunt.length > 0, isle);
  // 1. region names and map ids agree (the engine reads both; a drift between them must not slip through)
  const disagree = Object.keys(W.maps).filter((p) => { const m = W.maps[p]; return m.id > 0 && ((m.region === "Maple Island") !== (m.id < 10000000)); });
  ok(`${label}: region names and map ids agree on which maps are Maple Island`, !disagree.length, disagree);
  // 2. every job, every build type, every level: no island map unless a Beginner says they're still there
  let leaks = [], checked = 0;
  const levels = full ? Array.from({ length: 100 }, (_, i) => i + 1) : [1, 5, 8, 9, 10, 12, 15, 20, 25, 30, 45, 70, 100];
  for (const job of JOBS) for (const type of builds(job)) for (const L of levels) {
    if (job !== "Beginner" && L < 10) continue;
    for (const o of [undefined, {}, { island: false }, { island: null }, { island: "yes" }]) {
      const r = E.rankMaps(E.typical(job, L, type), W, o); checked++;
      const bad = r.fit.concat(r.skip).filter((h) => onIsle(W, h.pg)).map((h) => h.pg);
      if (bad.length) leaks.push([job, type, L, JSON.stringify(o), bad.slice(0, 3)]);
    }
  }
  ok(`${label}: no island map in ranked or "not ranked" lists for any job, build or level when not on the island (${checked} rankings)`, !leaks.length, leaks.slice(0, 5));
  // 3. a job forces "left", even if the island switch is on (a stale saved switch, a wrong account level)
  const jobIsland = [];
  for (const job of JOBS.filter((j) => j !== "Beginner")) for (const L of [10, 15, 30]) {
    const r = E.rankMaps(E.typical(job, L), W, { island: true });
    if (r.fit.concat(r.skip).some((h) => onIsle(W, h.pg)) || r.island !== "left") jobIsland.push([job, L, r.island]);
  }
  ok(`${label}: a character with a job never gets island maps, island switch or not`, !jobIsland.length, jobIsland);
  // 4. a Beginner still on the island: only island maps, at every level (the island has few maps, so no level window)
  const islOnly = [], islEmpty = [];
  for (const L of [1, 3, 5, 8, 10, 15, 25, 40]) {
    const r = E.rankMaps(E.typical("Beginner", L), W, { island: true });
    if (r.island !== "island") islOnly.push([L, "island=" + r.island]);
    const off = r.fit.concat(r.skip).filter((h) => !onIsle(W, h.pg)).map((h) => h.pg);
    if (off.length) islOnly.push([L, off.slice(0, 3)]);
    if (!r.fit.length && L <= 15) islEmpty.push(L);
  }
  ok(`${label}: a Beginner on the island gets island maps only`, !islOnly.length, islOnly);
  ok(`${label}: a Beginner on the island up to level 15 gets at least one ranked island map`, !islEmpty.length, islEmpty);
  // 5. unknown departure (no answer) is treated as left, including the far-below fallback for high levels
  const unk = [];
  for (const L of [1, 8, 9, 30, 60, 100]) { const r = E.rankMaps(E.typical("Beginner", L), W); if (r.island !== "left" || r.fit.some((h) => onIsle(W, h.pg))) unk.push(L); }
  ok(`${label}: unknown departure status leaves the island out, fallback included`, !unk.length, unk);
  // 6. the result says how many island maps it left out, so a page can say so
  const r8 = E.rankMaps(E.typical("Beginner", 8), W);
  ok(`${label}: the ranking reports how many island maps it left out`, r8.offIsland > 0, r8.offIsland);
  // 7. the island list does not hide Victoria maps for someone who has left: Victoria maps still rank
  ok(`${label}: a level 8 Beginner who has left still gets Victoria Island maps`, r8.fit.length > 0 && r8.fit.every((h) => !onIsle(W, h.pg)), r8.fit.map((h) => h.pg).slice(0, 5));
  return isle;
}

suite(FAKE, "made-up world", true);

// the required scenarios, by name, on the made-up world
const F = FAKE, isleOf = (r) => r.fit.map((h) => h.pg).filter((p) => onIsle(F, p));
const sc = [
  ["Beginner level 5 still on Maple Island", "Beginner", 5, { island: true }, (r) => r.fit.length && r.fit.every((h) => onIsle(F, h.pg))],
  ["Level 8 Beginner who has left", "Beginner", 8, { island: false }, (r) => !isleOf(r).length && r.fit.length],
  ["Level 10 Warrior (left: has a job)", "Warrior", 10, {}, (r) => !isleOf(r).length],
  ["Level 15 Magician (left)", "Magician", 15, {}, (r) => !isleOf(r).length],
  ["Level 30 Hunter", "Hunter", 30, {}, (r) => !isleOf(r).length],
  ["Level 25 Beginner still on Maple Island", "Beginner", 25, { island: true }, (r) => r.island === "island" && r.fit.concat(r.skip).every((h) => onIsle(F, h.pg))],
  ["Unknown departure status, level 8 Beginner", "Beginner", 8, undefined, (r) => !isleOf(r).length]
];
for (const [n, job, L, o, test] of sc) { const r = E.rankMaps(E.typical(job, L), F, o); ok("scenario: " + n, !!test(r), r.fit.map((h) => h.pg)); }

// ---------------------------------------------------------------- the real world, and every consumer of the ranking
const WF = process.argv[2];
if (WF) {
  const W = JSON.parse(fs.readFileSync(WF, "utf8"));
  const isle = new Set(suite(W, "live world", true));
  // the island must be one way in the data the site uses: no portal from off the island onto it
  const back = [];
  for (const [p, m] of Object.entries(W.maps)) if (!onIsle(W, p)) for (const x of m.portals || []) if (W.maps[x[0]] && onIsle(W, x[0])) back.push([p, x[0]]);
  ok("live world: no portal leads from off the island back onto it", !back.length, back);
  const boatsBack = (W.boats || []).filter((b) => W.maps[b[1]] && onIsle(W, b[1]));
  ok("live world: no boat sails to the island", !boatsBack.length, boatsBack);
  if (!process.env.ENGINE) {
    // static training pages and the weekly check: tools/trainrank.cjs
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mi-")), rf = path.join(tmp, "rank.json");
    cp.execFileSync("node", [path.join(ROOT, "tools", "trainrank.cjs"), WF, path.join(ROOT, "assets", "classic-skills.json"), rf]);
    const R = JSON.parse(fs.readFileSync(rf, "utf8")).builds, leak = [], islandKey = R["Beginner (Maple Island)"];
    for (const [k, v] of Object.entries(R)) for (const [L, x] of Object.entries(v.levels)) for (const t of x.top) if (isle.has(t[0]) && !v.island) leak.push([k, L, t[0]]);
    ok("trainrank.cjs: no island map in any list but the island's own", !leak.length, leak.slice(0, 5));
    ok("trainrank.cjs: the island's own list exists and holds island maps only", !!islandKey && Object.values(islandKey.levels).every((x) => x.top.length && x.top.every((t) => isle.has(t[0]))), islandKey && islandKey.levels["1"]);
    ok("trainrank.cjs: the Beginner list still has maps at every level from 1 to 9", Object.values(R.Beginner.levels).every((x) => x.top.length > 0));
    // the quest route's training stops: tools/questroute_train.cjs
    const qf = path.join(tmp, "q.json");
    cp.execFileSync("node", [path.join(ROOT, "tools", "questroute_train.cjs"), WF, "[9,14,20,29,39,49,59]", qf]);
    const Q = JSON.parse(fs.readFileSync(qf, "utf8")), ql = [];
    for (const [L, v] of Object.entries(Q)) for (const x of v) if (isle.has(x[0])) ql.push([L, x[0]]);
    ok("questroute_train.cjs: no island map among the quest route's training stops", !ql.length, ql);
    // build guides: builds/tools/engrun.cjs, on made-up characters
    const chars = { test: [{ lv: 9, job: "Beginner", type: "pure", str: 40, dex: 10, int: 4, luk: 4, w: "1H Sword", maps: true, gear: { "1H Sword": { name: "x", watk: 17, spd: 5 } }, skills: {} },
      { lv: 12, job: "Warrior", type: "pure", str: 50, dex: 12, int: 4, luk: 4, w: "1H Sword", maps: true, gear: { "1H Sword": { name: "x", watk: 25, spd: 5 } }, skills: { 1001001: 5 } }] };
    const cf = path.join(tmp, "c.json"), of = path.join(tmp, "o.json"); fs.writeFileSync(cf, JSON.stringify(chars));
    cp.execFileSync("node", [path.join(ROOT, "builds", "tools", "engrun.cjs"), cf, WF, of]);
    const O = JSON.parse(fs.readFileSync(of, "utf8")).test, el = [];
    for (const [L, x] of Object.entries(O)) for (const m of x.maps || []) if (isle.has(m.map)) el.push([L, m.map]);
    ok("engrun.cjs (build guides): no island map", !el.length, el);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
console.log(fails ? `${fails} failed` : "all passed");
process.exit(fails ? 1 : 0);
