// Measurement records and analysis (tools/training/measure.cjs), Dev Cycle 3 section 12. Every record here is synthetic:
// made-up contributors, made-up screenshots (hashes of strings), and accuracy/EXP values produced by a stated synthetic
// rule, so the checks test the analysis, never a game fact.
// Run: node tests/training-observations.cjs          (MEASURE=<copy of measure.cjs> runs it on a copy; --faults plants faults)
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process"), crypto = require("crypto");
const SRC = path.join(__dirname, "..", "tools", "training", "measure.cjs");
if (process.argv[2] === "--faults") {
  const s = fs.readFileSync(SRC, "utf8"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "meas-")), f = path.join(dir, "measure.cjs");
  const FAULTS = [
    ["a buffed reading is accepted", 'if (r.kind === "M4" && get(r, "conditions.buffs_active") !== false) bad.push(', 'if (false) bad.push(', "records: a reading taken with a buff on is rejected"],
    ["a near match counts as a fit", "consistent: rows.length > 0 && res.every((d) => d === 0)", "consistent: rows.length > 0 && res.every((d) => Math.abs(d) <= 1)", "M4: the rounding variant is told apart"],
    ["an EXP interval is rounded into an exact value", 'const status = hi < lo ? "CONFLICTING" : lo === hi ?', 'if (hi !== Infinity) { lo = hi = Math.round((lo + hi) / 2); } const status = hi < lo ? "CONFLICTING" : lo === hi ?', "M10: a large requirement stays an interval"],
    ["the same screenshot counted twice", "if (seenShot.has(sh)) {", "if (false) {", "records: the same screenshot sent twice is a duplicate"],
    ["conflicting readings are averaged in", "const usable = accepted.filter((r) => !quarantined.has(r.observation_id));", "const usable = accepted;", "records: readings that disagree on the same inputs are quarantined"],
    ["a single contributor counts as corroborated", "ing.independent_contributors >= 2 ?", "ing.independent_contributors >= 1 ?", "M4: one contributor is not enough for VERIFIED"]
  ];
  let caught = 0;
  for (const [label, a, b, expect] of FAULTS) {
    if (s.split(a).length !== 2) { console.log("SETUP " + label); continue; }
    fs.writeFileSync(f, s.replace(a, b));
    const r = cp.spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { MEASURE: f }), encoding: "utf8" });
    const named = (r.stdout || "").split("\n").some((l) => l.startsWith("FAIL " + expect)), ok = named && r.status === 1;
    if (ok) caught++; console.log((ok ? "caught" : "MISSED") + "  " + label + " (exit " + r.status + ")");
  }
  console.log(`\n${caught} of ${FAULTS.length} planted faults caught by their named check`); process.exit(caught === FAULTS.length ? 0 : 1);
}
const MS = require(process.env.MEASURE ? path.resolve(process.env.MEASURE) : SRC);
let passes = 0, fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 300))); c ? passes++ : fails++; };
process.on("uncaughtException", (e) => { console.log("HARNESS ERROR " + (e && e.stack || e)); process.exit(2); });
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
let n = 0;
function m4(ch, acc, x) { n++; return Object.assign({ schema: "clubfm.observation/1", kind: "M4", observation_id: "syn-m4-" + n, game_version: "synthetic", observed_at: "2026-12-19T01:00:00Z", contributor: { id: "c1", tier: "trusted" },
  character: ch, inputs: { gear_accuracy: 3, passive_accuracy: 0 }, conditions: { buffs_active: false }, displayed: { accuracy: acc + 3 }, evidence: { screenshot_sha256: sha("m4-" + n) } }, x || {}); }
function m10(level, exp, percent, x) { n++; return Object.assign({ schema: "clubfm.observation/1", kind: "M10", observation_id: "syn-m10-" + n, game_version: "synthetic", observed_at: "2026-12-19T01:00:00Z", contributor: { id: "c" + (n % 3), tier: "community" },
  character: { level }, displayed: { exp, percent, percent_decimals: 2 }, evidence: { screenshot_sha256: sha("m10-" + n) } }, x || {}); }

// ---- M4 design
const D = MS.designM4();
ok("M4: the designed set tells every pair of candidate formulas apart", D.unresolved_pairs.length === 0 && D.pairs === 10, D.unresolved_pairs);
ok("M4: about 12 readings, every class family at two levels or more", D.observations >= 10 && D.observations <= 14 && ["Beginner", "Warrior", "Magician", "Bowman", "Thief"].every((f) => new Set(D.set.filter((s) => s.character.family === f).map((s) => s.character.level)).size >= 2), D.set.map((s) => s.observation));
ok("M4: each reading lists which candidates it tells apart", D.set.every((s) => Array.isArray(s.tells_apart) && s.tells_apart.length > 0), null);
// ---- M4 analysis: synthetic truth = wiki rounded down. Readings made from it must pick it out, and only it
const truth = (c) => MS.ACC.wiki_floor.f(Object.assign({ fam: c.family }, c));
const recs = D.set.map((s) => m4(s.character, truth(s.character), { contributor: { id: n % 2 ? "c1" : "c2", tier: "trusted" } }));
const A = MS.analyse(recs);
ok("M4: readings made by one candidate are fitted by that candidate only", A.M4.verdict.wiki_floor.consistent && Object.keys(A.M4.verdict).filter((k) => A.M4.verdict[k].consistent).length === 1, A.M4.verdict);
ok("M4: the rounding variant is told apart (wiki rounded to nearest does not fit)", A.M4.verdict.wiki_round.consistent === false, A.M4.verdict.wiki_round);
const odd = D.set.map((s) => m4(s.character, Math.floor(s.character.dex / 4 + s.character.luk / 8 + 3)));
ok("M4: readings no candidate explains give 'no candidate fits' (the formula stays unknown)", /no candidate fits/.test(MS.analyse(odd).M4.result), MS.analyse(odd).M4.result);
const one = D.set.map((s) => m4(s.character, truth(s.character), { contributor: { id: "solo", tier: "owner" } }));
ok("M4: one contributor is not enough for VERIFIED", /single contributor/.test(MS.analyse(one).M4.corroboration), MS.analyse(one).M4.corroboration);
// ---- records: validation, duplicates, conflicts
const base = m4({ family: "Thief", level: 30, dex: 25, luk: 112 }, 47);
ok("records: a valid synthetic reading passes validation", MS.validate(base).length === 0, MS.validate(base));
ok("records: a reading taken with a buff on is rejected", MS.validate(Object.assign({}, base, { conditions: { buffs_active: true } })).length > 0, null);
ok("records: a contributor name is rejected (pseudonymous ids only)", MS.validate(Object.assign({}, base, { contributor: { id: "x", tier: "community", name: "Somebody" } })).length > 0, null);
ok("records: a reading without its screenshot hash is rejected", MS.validate(Object.assign({}, base, { evidence: {} })).length > 0, null);
const dup = Object.assign({}, base, { observation_id: "syn-dup", contributor: { id: "c7", tier: "community" } });   // another contributor, same screenshot
ok("records: the same screenshot sent twice is a duplicate", MS.ingest([base, dup]).duplicates.length === 1, MS.ingest([base, dup]).duplicates);
const again = Object.assign({}, base, { observation_id: "syn-again", evidence: { screenshot_sha256: sha("other") } });
ok("records: the same contributor sending the same readings again is a duplicate", MS.ingest([base, again]).duplicates.length === 1, null);
const other = Object.assign({}, base, { observation_id: "syn-conflict", contributor: { id: "c9", tier: "owner" }, displayed: { accuracy: 99 }, evidence: { screenshot_sha256: sha("conflict") } });
const I = MS.ingest([base, other]);
ok("records: readings that disagree on the same inputs are quarantined (an owner reading doesn't win by itself)", I.conflicts.length === 1 && I.usable === 0, I.conflicts);
// ---- M10: synthetic requirements only
const R1 = 1242, rd = [0.31, 0.77].map((f) => { const e = Math.floor(f * R1); return m10(12, e, Math.floor(10000 * e / R1) / 100); });
const z = MS.analyseM10(rd);
ok("M10: a small synthetic requirement (1,242) is exact from two readings", z[0].exp_needed === R1 && /exact/.test(z[0].status), z);
const R2 = 2000000, big = [0.6, 0.8, 0.95].map((f) => { const e = Math.floor(f * R2); return m10(70, e, Math.floor(10000 * e / R2) / 100); });
const zb = MS.analyseM10(big)[0];
ok("M10: a large requirement stays an interval, never an exact number from rounded percents", zb.exp_needed === null && zb.interval[0] <= R2 && zb.interval[1] >= R2 && /interval/.test(zb.status), zb);
const bad = [m10(20, 1000, 50.0), m10(20, 1000, 25.0)];
ok("M10: readings that can't both be true are CONFLICTING, not averaged", MS.analyseM10(bad)[0].status === "CONFLICTING", MS.analyseM10(bad));
const shown = MS.analyseM10([m10(40, 100, 0.12, { displayed: { exp: 100, percent: 0.12, percent_decimals: 2, needed: 83333 } })])[0];
ok("M10: when the game shows the requirement itself, one reading is exact", shown.exp_needed === 83333, shown);
console.log(`\n${passes} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
