// Measurement design and analysis for the two most valuable observations (Dev Cycle 3, section 12):
//   M4  accuracy: which accuracy formula is right, from Stats-window readings
//   M10 EXP table: what each level needs, from EXP-bar readings, without inventing exact values from rounded percents
// plus the shared record format (clubfm.observation/1): validation, duplicate detection, conflicts, source tiers.
// Nothing here collects anything: it designs the smallest useful set, and analyses records given to it (synthetic in tests).
// Run: node tools/training/measure.cjs design   -> the M4 observation set and the M10 reading plan (JSON)
//      node tools/training/measure.cjs analyse <observations.json>
"use strict";
const crypto = require("crypto");

// ---------------------------------------------------------------- M4: the competing accuracy formulas
// Each takes the character's own numbers and returns the accuracy the Stats window would show BEFORE equipment and
// skills (gear accuracy and passive bonuses are added the same way for every candidate). None is verified.
const FAM_LEGACY = { Warrior: [2.5, 10], Bowman: [4.8, 20], Thief: [4, 15], Beginner: [2.5, 5] };
const ACC = {
  legacy: { label: "legacy engine formula (per class, with level)", lineage: "legacy, unrecorded source (assets/classic-dmg.js acc())",
    f: (c) => c.fam === "Magician" ? Math.floor((1.2 * c.int + 2 * c.level + 0.6 * c.luk) / 5.1 + 20) : Math.floor((1.2 * c.dex + 2 * c.level + 0.6 * c.luk) / FAM_LEGACY[c.fam][0] + FAM_LEGACY[c.fam][1]) },
  wiki_floor: { label: "wiki: DEX/3 + LUK/6 + 5, rounded down", lineage: "MapleStory Classic Wiki (approved), rounding not stated", f: (c) => Math.floor(c.dex / 3 + c.luk / 6 + 5) },
  wiki_round: { label: "wiki: DEX/3 + LUK/6 + 5, rounded to nearest", lineage: "MapleStory Classic Wiki (approved), rounding not stated", f: (c) => Math.round(c.dex / 3 + c.luk / 6 + 5) },
  oldgms_floor: { label: "hypothesis: 0.8 DEX + 0.5 LUK, rounded down", lineage: "older game versions (thread 05: formula ideas only, never a Classic fact)", f: (c) => Math.floor(0.8 * c.dex + 0.5 * c.luk) },
  oldgms_round: { label: "hypothesis: 0.8 DEX + 0.5 LUK, rounded to nearest", lineage: "older game versions (formula ideas only)", f: (c) => Math.round(0.8 * c.dex + 0.5 * c.luk) }
};
const FAMS = ["Beginner", "Warrior", "Magician", "Bowman", "Thief"];
// realistic characters to read: the family's usual stat split at a level, and a second split (more DEX or LUK), as a
// player would have them (AP: 25 at level 1, +5 a level; base stats 4 minimum). No gear, no passives, no buffs.
function candidates() {
  const out = [];
  for (const fam of FAMS) for (const level of [8, 10, 15, 20, 25, 30, 35, 40, 50, 60]) {
    if (fam !== "Beginner" && level < 10) continue;
    const total = 25 + 5 * (level - 1);
    const splits = fam === "Warrior" ? [[Math.min(level, total - 12), 4], [Math.min(level + 15, total - 12), 4]] : fam === "Bowman" ? [[total - 12, 4], [Math.round((total - 12) * 0.8), Math.round((total - 12) * 0.2) + 4]]
      : fam === "Thief" ? [[Math.min(25, total - 8), total - 8 - Math.min(25, total - 8)], [Math.min(40, total - 8), total - 8 - Math.min(40, total - 8)]]
      : fam === "Magician" ? [[4, 4], [4, Math.min(level, total - 12)]] : [[4, 4], [Math.min(20, total - 12), 4]];
    splits.forEach(([dex, luk], k) => { const int = fam === "Magician" ? total - 8 - luk : 4; out.push({ id: fam + "-" + level + "-" + (k ? "b" : "a"), fam, level, dex, luk, int }); });
  }
  return out;
}
function predict(c) { const p = {}; for (const k of Object.keys(ACC)) p[k] = ACC[k].f(c); return p; }
function pairs() { const k = Object.keys(ACC), out = []; for (let i = 0; i < k.length; i++) for (let j = i + 1; j < k.length; j++) out.push([k[i], k[j]]); return out; }
// the smallest set that tells every pair of candidates apart (readings are exact integers, so a difference of 1 decides),
// then extended so each class family is read at 2 levels or more (the legacy formula differs by family and level)
function designM4() {
  const pool = candidates().map((c) => Object.assign(c, { predicted: predict(c) })), P = pairs(), sep = (c, [a, b]) => c.predicted[a] !== c.predicted[b];
  const chosen = [], open = new Set(P.map((p) => p.join("|")));
  while (open.size) {
    let best = null, gain = 0;
    pool.forEach((c) => { if (chosen.includes(c)) return; const g = P.filter((p) => open.has(p.join("|")) && Math.abs(c.predicted[p[0]] - c.predicted[p[1]]) >= 2).length; if (g > gain) { gain = g; best = c; } });
    if (!best) { pool.forEach((c) => { if (chosen.includes(c)) return; const g = P.filter((p) => open.has(p.join("|")) && sep(c, p)).length; if (g > gain) { gain = g; best = c; } }); }
    if (!best) break;
    chosen.push(best); P.forEach((p) => { if (sep(best, p)) open.delete(p.join("|")); });
  }
  const minimal = chosen.length;
  for (const fam of FAMS) {
    let have = chosen.filter((c) => c.fam === fam);
    const extra = pool.filter((c) => c.fam === fam && !chosen.includes(c)).sort((a, b) => spread(b) - spread(a));
    while (have.length < 2 && extra.length) { const c = extra.shift(); if (have.some((h) => h.level === c.level)) continue; chosen.push(c); have.push(c); }
  }
  // two more: the same family and level with a different split (checks the DEX and LUK weights separately)
  for (const fam of ["Thief", "Bowman"]) { const a = chosen.find((c) => c.fam === fam); const b = a && pool.find((c) => c.fam === fam && c.level === a.level && c.id !== a.id && !chosen.includes(c)); if (b) chosen.push(b); }
  const matrix = chosen.map((c) => ({ observation: c.id, character: { family: c.fam, level: c.level, dex: c.dex, luk: c.luk, int: c.int }, predicted_base_accuracy: c.predicted,
    tells_apart: P.filter((p) => sep(c, p)).map((p) => p.join(" vs ")) }));
  const unresolved = P.filter((p) => !chosen.some((c) => sep(c, p))).map((p) => p.join(" vs "));
  return { protocol: "M4", observations: matrix.length, minimal_to_separate_all_pairs: minimal, candidates: Object.fromEntries(Object.entries(ACC).map(([k, v]) => [k, { label: v.label, lineage: v.lineage }])),
    pairs: P.length, unresolved_pairs: unresolved, set: matrix,
    why_this_many: "The minimal set separates every pair of candidate formulas; the rest make sure each class family is read at two levels (the legacy formula changes by family and level) and that DEX and LUK weights are each checked by a second split. A reading is an exact integer, so one disagreement rules a candidate out, provided the inputs are exact (hence: no buffs, gear accuracy summed from tooltips, passive skill levels written down).",
    record_must_include: ["game version", "class and job", "level", "base STR/DEX/INT/LUK (the numbers before + bonuses)", "accuracy shown in the Stats window", "accuracy on each equipped item (tooltips)", "passive skill levels that add accuracy (Nimble Body, Keen Eyes and similar)", "no active buffs (Focus etc.) and no potions", "screenshot of the Stats window and the equipment window"] };
}
function spread(c) { const v = Object.values(c.predicted); return Math.max(...v) - Math.min(...v); }
// analyse M4 readings: each candidate is consistent only if it predicts every reading exactly
function analyseM4(records) {
  const rows = records.map((r) => { const c = Object.assign({ fam: r.character.family }, r.character); const base = r.displayed.accuracy - (r.inputs.gear_accuracy || 0) - (r.inputs.passive_accuracy || 0); return { id: r.observation_id, base, predicted: predict(c) }; });
  const verdict = {}; for (const k of Object.keys(ACC)) { const res = rows.map((x) => x.base - x.predicted[k]); verdict[k] = { exact: res.filter((d) => d === 0).length, of: rows.length, max_abs_residual: rows.length ? Math.max(...res.map(Math.abs)) : null, consistent: rows.length > 0 && res.every((d) => d === 0) }; }
  const ok = Object.keys(verdict).filter((k) => verdict[k].consistent);
  return { protocol: "M4", readings: rows.length, verdict, result: !rows.length ? "no readings" : ok.length === 1 ? "one candidate fits every reading: " + ok[0] + " (status OBSERVED; needs independent corroboration before VERIFIED)" : ok.length > 1 ? "several candidates still fit: " + ok.join(", ") + " (add readings that tell them apart)" : "no candidate fits every reading: the formula is unknown; keep the legacy formula labelled provisional and look at the residuals" };
}

// ---------------------------------------------------------------- M10: EXP needed per level from EXP-bar readings
// A reading: the EXP number and the percent the bar shows, with the number of decimals shown. The requirement R must make
// the shown percent come out of 100 x exp / R under the game's display rule. That rule (rounded or cut off) is not known,
// so by default both are allowed: the shown value p with d decimals means the true percent is in [p - h, p + 2h) with
// h = 0.5 x 10^-d. Each reading gives an interval of whole numbers for R; readings at one level are intersected. R is
// "exact" only when exactly one whole number is left. Nothing is rounded into a value.
function intervalFor(rd, rule) {
  const e = Math.pow(10, -(rd.decimals == null ? 2 : rd.decimals)), h = e / 2, p = rd.percent;
  if (rd.needed != null) return [rd.needed, rd.needed];                 // the game showed the requirement itself
  const lo = rule === "round" ? p - h : rule === "floor" ? p : p - h, hi = rule === "round" ? p + h : rule === "floor" ? p + e : p + e;
  if (lo <= 0) return [rd.exp + 1, Infinity];
  // 100*exp/R in [lo, hi)  <=>  R in (100*exp/hi, 100*exp/lo]
  return [Math.max(rd.exp + 1, Math.floor(100 * rd.exp / hi) + 1), Math.floor(100 * rd.exp / lo + 1e-9)];
}
function analyseM10(records, rule) {
  const by = {};
  records.forEach((r) => { (by[r.character.level] = by[r.character.level] || []).push(r); });
  return Object.keys(by).map(Number).sort((a, b) => a - b).map((L) => {
    let lo = 1, hi = Infinity; const used = [];
    by[L].forEach((r) => { const [a, b] = intervalFor({ exp: r.displayed.exp, percent: r.displayed.percent, decimals: r.displayed.percent_decimals, needed: r.displayed.needed }, rule); lo = Math.max(lo, a); hi = Math.min(hi, b); used.push(r.observation_id); });
    const status = hi < lo ? "CONFLICTING" : lo === hi ? "OBSERVED (exact)" : "ESTIMATED (interval)";
    return { level: L, readings: used.length, exp_needed: lo === hi ? lo : null, interval: hi < lo ? null : [lo, hi === Infinity ? null : hi], status, note: hi < lo ? "readings disagree: check the level and the numbers in the screenshots" : lo === hi ? "" : "not exact: more readings, ideally near a full bar, or the requirement shown directly" };
  });
}
// how many readings an exact value takes, on synthetic requirements (never presented as game data)
function simulateM10(seed) {
  let s = seed || 7; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const sizes = [1242, 5000, 25000, 100000, 300000, 2000000], out = [];
  for (const R of sizes) for (const rule of ["unknown", "floor"]) {
    const tries = [], widths = [];
    for (let t = 0; t < 100; t++) {
      let lo = 1, hi = Infinity, k = 0;
      while (k < 30) { k++; const exp = Math.floor((0.5 + 0.5 * rnd()) * R); const pct = Math.floor(10000 * exp / R) / 100; const [a, b] = intervalFor({ exp, percent: pct, decimals: 2 }, rule === "unknown" ? undefined : rule); lo = Math.max(lo, a); hi = Math.min(hi, b); if (lo === hi) break; }
      tries.push(lo === hi ? k : null); widths.push(hi - lo);
    }
    const okT = tries.filter((x) => x != null).sort((a, b) => a - b); widths.sort((a, b) => a - b);
    out.push({ synthetic_requirement: R, display_rule_assumed: rule === "unknown" ? "unknown (rounded or cut off)" : "cut off (once confirmed)", exact_within_30_readings_pct: okT.length, median_readings_when_exact: okT.length ? okT[okT.length >> 1] : null, median_interval_width_after_30: widths[50] });
  }
  return { note: "Synthetic requirements; the simulated game cuts the percent off at 2 decimals; readings taken in the upper half of the bar. This decides how M10 is run, not any EXP value.", rows: out,
    conclusion: "Up to a few thousand EXP a level, one or two readings give the exact requirement. Above that the readings leave a small interval unless the display rule is known; once low levels have shown whether the game rounds or cuts off, 25,000-EXP levels become exact in a few readings, but 100,000 and up stay an interval of a few EXP (ESTIMATED with bounds, never an invented exact value). The wiki Experience page remains the better source for high levels." };
}
// ---------------------------------------------------------------- the record format, validation, duplicates, conflicts
const KINDS = { M4: ["character.family", "character.level", "character.dex", "character.luk", "displayed.accuracy", "inputs.gear_accuracy", "inputs.passive_accuracy", "conditions.buffs_active"],
  M10: ["character.level", "displayed.exp", "displayed.percent", "displayed.percent_decimals"] };
const TIERS = { owner: 3, trusted: 2, community: 1 };
const get = (o, p) => p.split(".").reduce((a, k) => a == null ? a : a[k], o);
function validate(r) {
  const bad = [];
  if (r.schema !== "clubfm.observation/1") bad.push("schema: clubfm.observation/1");
  if (!KINDS[r.kind]) bad.push("kind: M4 or M10");
  if (!r.game_version) bad.push("game_version: the version shown at login or in the patch notes");
  if (!/^\d{4}-\d\d-\d\dT/.test(r.observed_at || "")) bad.push("observed_at: an ISO time");
  if (!TIERS[r.contributor && r.contributor.tier]) bad.push("contributor.tier: owner, trusted or community");
  if (r.contributor && (r.contributor.name || r.contributor.discord || r.contributor.character_name)) bad.push("contributor: a pseudonymous id only (no names, Discord ids or character names)");
  if (!r.evidence || !/^[0-9a-f]{64}$/.test(r.evidence.screenshot_sha256 || "")) bad.push("evidence.screenshot_sha256: the hash of the screenshot (the image itself stays private)");
  (KINDS[r.kind] || []).forEach((p) => { if (get(r, p) == null) bad.push(p + ": required"); });
  if (r.kind === "M4" && get(r, "conditions.buffs_active") !== false) bad.push("conditions.buffs_active: must be false (a buff changes accuracy)");
  if (r.kind === "M10" && !(get(r, "displayed.exp") >= 0 && get(r, "displayed.percent") >= 0 && get(r, "displayed.percent") < 100)) bad.push("displayed: exp 0 or more and percent from 0 to under 100");
  // measured vs inferred: only what was read off the screen may sit under "displayed"
  if (r.displayed && r.displayed.inferred) bad.push("displayed: only values read off the screen; put derived values under 'inferred'");
  return bad;
}
function fingerprint(r) { const keys = (KINDS[r.kind] || []).map((p) => p + "=" + JSON.stringify(get(r, p))).join(";"); return crypto.createHash("sha256").update(r.kind + "|" + r.game_version + "|" + keys).digest("hex"); }
function inputsKey(r) { const ins = (KINDS[r.kind] || []).filter((p) => !/^displayed\./.test(p)); return r.kind + "|" + r.game_version + "|" + ins.map((p) => JSON.stringify(get(r, p))).join(";"); }
function ingest(records) {
  const accepted = [], rejected = [], duplicates = [], seenShot = new Map(), seenPrint = new Map();
  records.forEach((r) => {
    const bad = validate(r); if (bad.length) { rejected.push({ observation_id: r.observation_id, problems: bad }); return; }
    const sh = r.evidence.screenshot_sha256, fp = fingerprint(r);
    if (seenShot.has(sh)) { duplicates.push({ observation_id: r.observation_id, same_as: seenShot.get(sh), by: "same screenshot" }); return; }
    if (seenPrint.has(fp) && seenPrint.get(fp).contributor === r.contributor.id) { duplicates.push({ observation_id: r.observation_id, same_as: seenPrint.get(fp).id, by: "same contributor, same readings" }); return; }
    seenShot.set(sh, r.observation_id); seenPrint.set(fp, { id: r.observation_id, contributor: r.contributor.id }); accepted.push(r);
  });
  // conflicts: same inputs, different screen values (M4 only; M10 readings differ by nature and are intersected instead)
  const groups = {}; accepted.filter((r) => r.kind === "M4").forEach((r) => (groups[inputsKey(r)] = groups[inputsKey(r)] || []).push(r));
  const conflicts = Object.values(groups).filter((g) => new Set(g.map((r) => r.displayed.accuracy)).size > 1).map((g) => ({ observations: g.map((r) => r.observation_id), values: g.map((r) => r.displayed.accuracy), tiers: g.map((r) => r.contributor.tier), action: "quarantine all; ask for the screenshots; a higher tier does not win by itself" }));
  const quarantined = new Set(conflicts.flatMap((c) => c.observations));
  const usable = accepted.filter((r) => !quarantined.has(r.observation_id));
  const independent = (rs) => new Set(rs.map((r) => r.contributor.id)).size;
  return { accepted: accepted.length, usable: usable.length, rejected, duplicates, conflicts, independent_contributors: independent(usable), usable_records: usable };
}
function analyse(records, opts) {
  const ing = ingest(records), u = ing.usable_records;
  const m4 = analyseM4(u.filter((r) => r.kind === "M4")), m10 = analyseM10(u.filter((r) => r.kind === "M10"), (opts && opts.rule) || "unknown");
  // a fit is OBSERVED; VERIFIED needs two independent contributors agreeing (or an approved source), never one
  m4.corroboration = ing.independent_contributors >= 2 ? "2 or more independent contributors" : "a single contributor: not enough for VERIFIED";
  return { ingest: Object.assign({}, ing, { usable_records: undefined }), M4: m4, M10: m10 };
}
module.exports = { ACC, designM4, analyseM4, intervalFor, analyseM10, simulateM10, validate, ingest, analyse, fingerprint };
if (require.main === module) {
  const [cmd, f] = process.argv.slice(2);
  if (cmd === "design") console.log(JSON.stringify({ M4: designM4(), M10: { simulation: simulateM10() } }, null, 1));
  else if (cmd === "analyse" && f) console.log(JSON.stringify(analyse(JSON.parse(require("fs").readFileSync(f, "utf8"))), null, 1));
  else { console.error("usage: node tools/training/measure.cjs design | analyse <observations.json>"); process.exit(2); }
}
