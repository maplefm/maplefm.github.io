// The training estimate (assets/classic-dmg.js): kill chances against rolled dice, weapons and points a player can really
// have, nobody weaker by a level, mesos that add up to the meso, and monsters never killed faster than they come back.
//   node tests/training-sum.cjs world.json            every check
//   node tests/training-sum.cjs world.json --faults   plants one fault at a time and expects the checks to find it
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, ".."), SRC = fs.readFileSync(path.join(ROOT, "assets", "classic-dmg.js"), "utf8");
const D = JSON.parse(fs.readFileSync(path.join(ROOT, "assets", "classic-skills.json"), "utf8")), W0 = fs.readFileSync(process.argv[2] || "/tmp/world.json", "utf8");
function load(src) { const m = { exports: {} }; vm.runInNewContext(src, { module: m, console, window: undefined }); return m.exports; }
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const NEEDS = ["str", "dex", "int", "luk"];

function run(src, quick) {
  const CD = load(src), E = CD.Engine(D), W = JSON.parse(W0), fails = [], ok = (n, c, x) => { if (!c) fails.push(n + (x === undefined ? "" : " | " + JSON.stringify(x).slice(0, 300))); if (!quick) console.log((c ? "ok   " : "FAIL ") + n + (c || x === undefined ? "" : " | " + JSON.stringify(x).slice(0, 300))); };
  const builds = []; Object.keys(CD.JOBS).forEach((j) => { if (j !== "Beginner") CD.buildTypes(j).forEach((t) => builds.push([j, t, CD.JOBS[j].job ? 30 : 10, CD.JOBS[j].job ? 100 : 29])); });

  // 1. chances against dice
  let gap1 = 0, gapN = 0, seen = 0;
  for (const [j, t, L] of [["Fighter", "pure", 42], ["Spearman", "pure", 51], ["Hunter", "pure", 35], ["Assassin", "assassin", 45], ["Bandit", "bandit", 50], ["Cleric", "pure", 33], ["Bowman", "pure", 20]]) {
    const b = E.typical(j, L, t), o = E.attacks(b).filter((a) => !a.undeadOnly).sort((x, y) => y.avgHit * y.lines - x.avgHit * x.lines)[0];
    for (const k of [0.8, 1, 1.15, 1.9, 2.6]) {
      const mob = { lv: L + 3, hp: Math.round(o.avgHit * o.lines * k), wdef: 0, mdef: 0, eva: 40 }, r = E.onMob(b, o, mob), N = 6000; let one = 0, casts = 0;
      for (let i = 0; i < N; i++) { let hp = mob.hp, n = 0; while (hp > 0 && n < 99) { n++; for (let l = 0; l < o.lines; l++) hp -= (o.min + rnd() * (o.max - o.min)) * (rnd() < o.crit.rate ? 1 + o.crit.dmg : 1) * r.gap * r.el; } casts += n; if (n === 1 && rnd() < r.hc) one++; }
      gap1 = Math.max(gap1, Math.abs(one / N - r.one)); gapN = Math.max(gapN, Math.abs(casts / N / r.expCasts - 1)); seen++;
    }
  }
  ok("the chance of one hit is what " + seen + " sets of dice give, misses counted", gap1 < 0.025, gap1); ok("so is the average number of casts", gapN < 0.025, gapN);

  // below level 10 the page shows a Beginner's maps, and no job stops with an error when something asks for one
  const low = []; for (const j of Object.keys(CD.JOBS)) for (const t of CD.buildTypes(j)) for (let L = 1; L < 10; L++) { let r; try { r = E.rankMaps(E.typical(j, L, t), W); } catch (e) { r = e; } if (!r.fit || (j === "Beginner" && !r.fit.length)) low.push([j, t, L, String(r.message || "no map")]); }
  ok("no job stops with an error from level 1 to 9, and a Beginner has maps at each", !low.length, low.slice(0, 5).concat(low.length));

  // 2. weapons and points
  const bad = [], shrink = [], sum = [];
  for (const [j, t, a, z] of builds) { let was = null; for (let L = a; L <= z; L++) {
    const b = E.typical(j, L, t); if (NEEDS.reduce((s, k) => s + b[k], 0) !== 25 + 5 * (L - 1)) sum.push([j, t, L]);
    if (was && NEEDS.some((k) => b[k] < was[k])) shrink.push([j, t, L]);
    const hold = [[E.weaponAt(b, L), b.gear[E.weaponAt(b, L)]]].concat(b.bag || []);
    for (const [c, g] of hold) { const w = (D.weapons[c] || []).find((x) => x[0] === g.name); if (!w || w[1] > L || w[6] !== 1 || w[5].some((n, i) => b[NEEDS[i]] < n)) bad.push([j, t, L, g.name]); }
    was = b;
  } }
  ok("every build holds only weapons players can get and it can wear", !bad.length, bad.slice(0, 5)); ok("points spent stay spent", !shrink.length, shrink.slice(0, 5)); ok("no build has more points than its level gives", !sum.length, sum.slice(0, 5));

  // 3. a level never costs EXP on any map. The two builds that give their claw up at a level of their own are the exception
  const falls = []; let steps = 0;
  for (const [j, t, a, z] of quick ? builds.filter((x) => x[0] === "Crossbowman" || x[1] === "sindit") : builds) { if (/^sindit./.test(t)) continue; let was = null; for (let L = a; L <= z; L++) {
    const now = {}; E.rankMaps(E.typical(j, L, t), W).fit.forEach((h) => { now[h.pg] = h.eph; });
    if (was) for (const k in was) if (now[k] != null) { steps++; if (now[k] < was[k] * 0.9999) falls.push([j, t, L, k, Math.round(was[k]), Math.round(now[k])]); }
    was = now;
  } }
  ok("a level never costs EXP (" + steps + " steps)", !falls.length, falls.slice(0, 5));

  // 4. mesos, and 5. what comes back in an hour
  let off = [], fast = [], n = 0, lines = { hp: 0, mp: 0, ammo: 0 };
  const P = { mesos: (x, m) => ({ v: m.lv * 1.5 }), drops: () => 3.3, touch: (m) => ({ dmg: m.lv * 2, hit: 0.7 }), touches: 0.2, hp: 0.5, mp: 1.1 };
  for (const [j, t, a] of builds.slice(0, 24)) { const b = E.typical(j, a + 14, t); E.rankMaps(b, W).fit.slice(0, 12).forEach((h) => {
    const o = E.mapMoney(h, P); n++; if (o.picked - o.hp - o.mp - o.ammo !== o.kept || o.mesos + o.drops !== o.picked || !NUM(o)) off.push([j, t, h.pg, o]);
    for (const k in lines) lines[k] = Math.max(lines[k], o[k]);
    if (/Bow|Crossbow|Claw/.test(E.weaponAt(b, b.lv)) !== (o.ammo > 0) && h.rows.every((x) => !x.kph || x.r.atk.w === E.weaponAt(b, b.lv))) off.push([j, t, "ammo", o.ammo]);
    h.rows.forEach((x) => { const rt = (h.m.respawn || {})[x.name]; const most = rt ? x.n * 3600 / rt : x.n * 3600 / 7.56; if (x.kph > most * (h.m.spawnf > 1 ? 1.5 : 1) + 1e-6) fast.push([h.pg, x.name, x.kph, most]); });
  }); }
  ok("mesos you keep are what you pick up less the lines shown, " + n + " maps", n > 200 && !off.length, off.slice(0, 2)); ok("HP potions, MP potions and arrows or stars all cost something", lines.hp > 0 && lines.mp > 0 && lines.ammo > 0, lines);
  ok("nothing dies faster than it comes back", !fast.length, fast.slice(0, 3));
  const M1 = { type: "Field", mobs: [["A", 20], ["Rare", 20]], respawn: { Rare: 600 }, portals: [["x", 0, 0]] }, MB = { A: { lv: 30, hp: 900, exp: 50, eva: 0 }, Rare: { lv: 30, hp: 900, exp: 500, eva: 0 } }, hr = E.mapHour(E.typical("Hunter", 40), M1, MB);
  ok("a monster back every 10 minutes counts for what comes back", hr.rows[1].kph <= 120 && hr.rows[0].kph > 300, hr.rows.map((x) => x.kph));

  // 6. one run tunes nothing, three of a kind do
  const rr = { hunting: true, ranged: true, per_hour: { kills: 1000 }, model: { walk_s: 2, kill_s: 1 } };
  E.calFromRuns([rr, rr]); const two = E.WALKCAL.far; E.calFromRuns([rr, rr, rr]); ok("one or two runs tune nothing, three of a kind do", two === 1 && E.WALKCAL.far !== 1, [two, E.WALKCAL.far]);
  // 7. lists
  ok("no Dexless Bandit: no dagger players can get fits it", !CD.BUILDS.dexbandit);
  const fit = E.rankMaps(E.typical("Assassin", 45), W).fit, none = fit.filter((h) => h.noExit);
  const shut = Object.keys(W.maps).filter((p) => W.maps[p].portals && W.maps[p].portals.every((x) => x[0] === p) && (W.maps[p].mobs || []).length);
  ok("maps with no way out on our data are ranked and say so", none.every((h) => shut.includes(h.pg)) && (!shut.length || none.length > 0), [shut.slice(0, 4), none.length]);
  return fails;
}
const NUM = (o) => ["mesos", "drops", "hp", "mp", "ammo", "picked", "kept"].every((k) => Number.isInteger(o[k]));

if (!process.argv.includes("--faults")) { const f = run(SRC); console.log(f.length ? f.length + " failed" : "all passed"); process.exit(f.length ? 1 : 0); }
const FAULTS = [
  ["misses not counted in one hit", "* sumReaches(o, o.lines, mob.hp / (r.gap * r.el)) : ck.one) * r.hc;", "* sumReaches(o, o.lines, mob.hp / (r.gap * r.el)) : ck.one);", "chance of one hit"],
  ["the average hit instead of real rolls", "r.expCasts = ck.avg;", "r.expCasts = r.casts;", "average number of casts"],
  ["weapons nobody can get", /w\[6\] ([!=])== 0/g, (x, c) => (c === "!" ? "true" : "false"), "holds only weapons"],
  ["weapons it can't wear", "function wears(w, o) { return", "function wears(w, o) { return true ||", "holds only weapons"],
  ["only the newest weapon in the bag", "(all ? b.bag || [] : [])", "[]", "never costs EXP"],
  ["slow monsters back at once", "rt ? row.n * 3600 / Math.max(rt, TICK) : ", "", "comes back"],
  ["MP potions left out of the sum", "o.cost = o.hp + o.mp + o.ammo;", "o.cost = o.hp + o.ammo;", "mesos you keep"],
  ["stars for free", "ammo += casts * a.shots * a.shotCost;", "", "cost something"],
  ["one run tunes everybody", "MIN_RUNS = 3", "MIN_RUNS = 1", "tune nothing"],
];
let miss = 0;
for (const [name, a, b, want] of FAULTS) { const src = SRC.replace(a, b); if (src === SRC) { console.log("FAIL " + name + ": the line to change is gone"); miss++; continue; }
  let f; try { f = run(src, true); } catch (e) { console.log("FAIL " + name + ": crashed, which finds nothing: " + e.message); miss++; continue; }
  const hit = f.some((x) => x.includes(want)); console.log((hit ? "ok   found: " : "FAIL not found: ") + name); if (!hit) miss++; }
process.exit(miss ? 1 : 0);
