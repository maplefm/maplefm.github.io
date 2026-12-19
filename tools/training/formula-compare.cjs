// How much do the training rankings depend on the combat formulas of legacy lineage? (Dev Cycle 2, section 6)
// Each variant swaps one legacy formula in a COPY of assets/classic-dmg.js for the form the MapleStory Classic Wiki
// states (the "W" column of reference/game-mechanics.md, "Where sources disagree"), then ranks the whole roster again
// and counts how often the fastest pick and EXP an hour change. Nothing here is a verified replacement: the wiki
// form is an approved source's statement, not a measurement, and two of them are only partly specified.
// The prohibited source was not opened to make this. Production assets/classic-dmg.js is not changed.
// Run: node tools/training/formula-compare.cjs <world.json> [out.json]
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.join(__dirname, "..", "..");
const SRC = fs.readFileSync(path.join(ROOT, "assets", "classic-dmg.js"), "utf8");
const TA = require(path.join(ROOT, "assets", "train-access.js")), TM = require(path.join(ROOT, "assets", "train-model.js"));
const J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const W = J(process.argv[2]), SK = J(path.join(ROOT, "assets", "classic-skills.json")), MOBS = J(path.join(ROOT, "data", "mobs.json")), ITEMDB = J(path.join(ROOT, "data", "itemdb.json"));
// [id, what the wiki says, completeness, [[legacy text, wiki text, expected count]]]
const VARIANTS = [
  ["mastery", "mastery constant x 0.8 (legacy x 0.7)", "complete", [["(masteryLv(b, w) / 10 + 0.1) * 0.7", "(masteryLv(b, w) / 10 + 0.1) * 0.8", 1], ["(msl / 10 + 0.1) * 0.7", "(msl / 10 + 0.1) * 0.8", 1]]],
  ["flat-attack", "claw flat attack (AP) /100 (legacy /50)", "complete", [["ap / 50", "ap / 100", 4]]],
  ["thief-secondary", "thief secondary stat DEX (legacy STR + DEX)", "complete for claws; the wiki's dagger page says STR", [["Sec = b.str + b.dex;", "Sec = b.dex;", 1]]],
  ["spells-never-miss", "spells never miss (legacy: the same hit roll as attacks)", "complete", [["function hitChance(a, L, mob, kind) {", "function hitChance(a, L, mob, kind) { if (kind && kind !== \"p\") return 1;", 1]]],
  ["player-accuracy", "accuracy = DEX/3 + LUK/6 + 5 for every class (legacy: per class, with level)", "complete (no level term)", [["      if (fam === \"Magician\") a = Math.floor((1.2 * b.int + 2 * L + 0.6 * b.luk) / 5.1 + 20);\n      else if (fam === \"Warrior\") a = Math.floor(c / 2.5 + 10);\n      else if (fam === \"Bowman\") a = Math.floor(c / 4.8 + 20);\n      else if (fam === \"Thief\") a = Math.floor(c / 4 + 15);\n      else a = Math.floor(c / 2.5 + 5);", "      a = Math.floor(b.dex / 3 + b.luk / 6 + 5);", 1]]],
  ["hit-curve", "hit curve divisor 5 x gap + 255 (legacy 10 x gap + 255); the wiki's wider band is not specified, so the legacy band is kept", "partial", [["A = a * 100 / (10 * G + 255)", "A = a * 100 / (5 * G + 255)", 1]]],
];
const CHANGES_NOT_TESTABLE = [
  ["magic-range", "wiki: (Basic + Magic/7) x ((2Magic + INT)/100 + 1). Our record does not define Basic and Magic, so it cannot be implemented without the wiki page (unreachable from this environment)"],
  ["defense", "the only stated form is the legacy one (damage x 100/(DEF + 100)); no approved alternative is recorded"],
  ["attack-speed", "the frame rule comes from game-data frames (GD) with a legacy rounding rule; the wiki's staff cast time 870 ms vs legacy 810 ms is recorded, the frame rule is not disputed"],
];
function engineWith(patches) {
  let s = SRC;
  for (const [a, b, n] of patches) { const k = s.split(a).length - 1; if (k !== n) throw new Error("patch text found " + k + " times, expected " + n + ": " + a.slice(0, 60)); s = s.split(a).join(b); }
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fc-")), "classic-dmg.js"); fs.writeFileSync(f, s); delete require.cache[f]; return require(f);
}
function roster(CD) {
  const M = TM.create({ world: W, skills: SK, mobs: MOBS, itemdb: ITEMDB, prices: {}, engine: CD, access: TA }), out = {};
  const G = M.jobGraph();   // only characters that can exist: 1st jobs from 10, 2nd jobs from 30
  for (const job of Object.keys(CD.JOBS)) for (let L = G[job].min_level; L <= 100; L++) {
    const r = M.evaluate({ job, level: L, island_status: job === "Beginner" && L < 10 ? "on_island" : "left" }, { objective: "fastest" });
    out[job + "|" + L] = { best: r.best, exp: r.maps[0] ? r.maps[0].exp_hr.sustainable : null, n: r.maps.length, top3: r.maps.slice(0, 3).map((m) => m.map_key) };
  }
  return out;
}
const base = roster(engineWith([])), report = { generated_from: "training-model, live world.json " + (W.built || ""), cases: Object.keys(base).length, variants: [], not_testable: CHANGES_NOT_TESTABLE.map(([id, why]) => ({ id, why })) };
const runs = VARIANTS.concat([["all-wiki", "all six wiki forms together", "partial", [].concat(...VARIANTS.map((v) => v[3]))]]);
for (const [id, what, completeness, patches] of runs) {
  const v = roster(engineWith(patches)); let top = 0, top3 = 0, lost = 0, gained = 0; const d = [], byFam = {}, ex = [];
  for (const k of Object.keys(base)) {
    const a = base[k], b = v[k];
    if (a.best !== b.best) { top++; if (ex.length < 6) ex.push([k, a.best, b.best]); const fam = k.split("|")[0]; byFam[fam] = (byFam[fam] || 0) + 1; }
    if (a.best && b.best && !a.top3.includes(b.best)) top3++;
    if (a.best && !b.best) lost++; if (!a.best && b.best) gained++;
    if (a.exp && b.exp) d.push(b.exp / a.exp - 1);
  }
  d.sort((x, y) => x - y); const q = (p) => d.length ? Math.round(d[Math.floor(p * (d.length - 1))] * 1000) / 10 : null;
  report.variants.push({ id, what, completeness, best_pick_changes: top, best_pick_change_share: Math.round(top / Object.keys(base).length * 1000) / 10, new_best_outside_old_top3: top3, no_ranking_any_more: lost, newly_ranked: gained,
    exp_hr_change_pct: { p10: q(0.1), median: q(0.5), p90: q(0.9), min: q(0), max: q(1) }, changes_by_job: byFam, examples: ex });
  console.log(`${id.padEnd(18)} best pick changes ${String(top).padStart(4)} of ${Object.keys(base).length} (${(top / Object.keys(base).length * 100).toFixed(1)}%), outside old top 3 ${top3}, EXP/h median ${q(0.5)}% (p10 ${q(0.1)}%, p90 ${q(0.9)}%)`);
}
if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(report, null, 1));
