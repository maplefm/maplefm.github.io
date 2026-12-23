// Where each build guide's own character should train at every level: the one calculation behind both the build
// guides ("Where to train") and the training guide, from the site's damage engine (assets/classic-dmg.js).
//   node tools/buildrank.cjs chars.json world.json assets/classic-skills.json out.json
// chars.json: tools/buildchars.py (the guide's stats, skill points and weapon at each level)
// out.json: { built, rules, builds: { <slug>: { <level>: { job, weapon, stats, acc, skill, maps: [...3], close, flags } } } }
// Each map: { map, exp_h, kills_h, monster, hit, casts, touch, touch_hit, spawns, flags }. EXP an hour is an estimate
// from the model (walking from the map simulator or a formula, calibrated on recorded runs); flags say which
// inputs are not confirmed.
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const CD = require(path.join(ROOT, "assets", "classic-dmg.js"));
const [CF, WF, SF, OUT] = process.argv.slice(2);
const CH = JSON.parse(fs.readFileSync(CF, "utf8")), W = JSON.parse(fs.readFileSync(WF, "utf8")), E = CD.Engine(JSON.parse(fs.readFileSync(SF, "utf8")));
try { E.calFromRuns(JSON.parse(fs.readFileSync(path.join(ROOT, "data", "trainruns.json"), "utf8")).runs); } catch (e) {}

const MIN_SPAWNS = 15;      // a map under 15 spawn points ranks well on paper but gets crowded or empty fast (the guides' rule)
const CLOSE = 0.10;         // two maps within 10% EXP an hour: too close to call on an estimate
const LOW_LOOK = 40;        // how far below the character the maps listed apart are looked for
// damage a monster's touch does, in typical armor for the level (the same formula as the training pages, tools/worldpages.py)
const GEAR = { Warrior: [3.5, (L) => 8 + 0.2 * L], Magician: [1.2, (L) => 10 + 0.4 * L], Bowman: [2.2, (L) => 15 + 0.6 * L], Thief: [2.2, (L) => 25 + 1.3 * L], Beginner: [1.0, (L) => 6 + 0.2 * L] };
function touch(mb, L, fam) {
  const g = GEAR[fam] || GEAR.Bowman, DEF = g[0] * L, raw = mb.atk * 1.3;
  const dmg = Math.max(1, raw * (1 - DEF / (DEF + 300 + 2 * raw)) - (DEF / 25 + L / 10));
  const G = Math.max(0, L - mb.lv), A = (mb.acc || 1) * 100 / (5 * (G + 51)), eva = g[1](L), Ev = eva / (1 + eva / 80) / (1 + G / 40);
  const f = 0.15 + 0.2 / (1 + Math.exp((A - Ev) / 12));
  let c;
  if (Ev > A * (1 + f)) c = Math.min(0.03, Math.max(0.02, Math.exp((A - Ev) / 18) * 0.03));
  else { const q = Ev / A; c = q <= 1 - f ? 1 : q >= 1 + f ? 0 : (1 + f - q) / (2 * f); }
  return [Math.round(dmg), Math.round((c + (1 - c) * 0.08) * 100) / 100];
}
const FAM = { Warrior: "Warrior", Fighter: "Warrior", Page: "Warrior", Spearman: "Warrior", Magician: "Magician", "Fire Poison Wizard": "Magician", "Ice Lightning Wizard": "Magician", Cleric: "Magician", Bowman: "Bowman", Hunter: "Bowman", Crossbowman: "Bowman", Thief: "Thief", Assassin: "Thief", Bandit: "Thief" };
const dps = (o) => o.avgHit * o.lines / o.ms * 1000;
const SKD = JSON.parse(fs.readFileSync(SF, "utf8")).skills;
const sv = (id, f, lv) => { const v = ((SKD[id] || {}).lv || {})[f]; return !lv || v == null ? 0 : Array.isArray(v) ? v[Math.min(lv, v.length) - 1] || 0 : v; };
// party buffs a guide puts points in, counted as kept up like the boosters. Rage is "Attack Power" in the game's text
// (indiePad in its data); it goes in as attack power beside the stats, as the site's formula has it for Claw Mastery,
// not as weapon attack: where it enters the game's formula is not confirmed. Meditation adds to magic attack ("mad")
const RAGE = ["1101004"], MEDITATION = ["2101000", "2201000"];
const FINAL = ["1101000", "1101001", "1201000", "1201001", "1301000", "1301001", "3101000", "3201000"];
function buffed(b) {
  const r = RAGE.map((id) => sv(id, "pad", b.skills[id])).reduce((x, y) => x + y, 0), m = MEDITATION.map((id) => sv(id, "mad", b.skills[id])).reduce((x, y) => x + y, 0);
  const on = []; if (r) on.push({ skill: "Rage", level: b.skills[RAGE[0]], attack_power: r }); if (m) on.push({ skill: "Meditation", level: b.skills[MEDITATION.find((id) => b.skills[id])], magic_attack: m });
  if (!on.length) return [b, on];
  const nb = Object.assign({}, b, { gear: {}, apBuff: (b.apBuff || 0) + r });
  for (const [k, g] of Object.entries(b.gear)) nb.gear[k] = Object.assign({}, g, { matk: g.matk != null ? g.matk + m : g.matk });
  if (b.matk != null) nb.matk = b.matk + m;
  return [nb, on];
}
// two attacks that kill a monster in the same casts and time: name the one that hits harder
function mainAttack(b, row) {
  let r = row.r; if (!r) return r;
  E.attacks(b).forEach((o) => { const x = E.onMob(b, o, row.mob); if (x && x.kill === r.kill && x.casts === r.casts && x.perCast > r.perCast) r = x; });
  return r;
}

function mapEntry(b, h) {
  const main = h.rows.filter((r) => r.ok).sort((x, y) => y.n - x.n)[0], mr = main ? mainAttack(b, main) : null;
  const m = h.m, fam = FAM[b.job] || "Beginner", flags = [];
  // the monster whose touch hurts most on the map (what a player must survive), not the one they farm
  let worst = null; h.rows.forEach((r) => { if (!worst || r.mob.atk > worst.mob.atk) worst = r; });
  const [td, th] = touch(worst.mob, b.lv, fam);
  if (!h.walkSim) flags.push("walking time estimated: the map simulator has not read this map");
  if (h.capped) flags.push("respawn-limited: kills an hour set by how fast monsters return");
  if (m.spawnf || m.rate_was || m.rate_fixed || m.mobs_was) flags.push("monster numbers changed by a game update");
  if (Object.keys(m.respawn || {}).length) flags.push("some monsters on a slower respawn timer");
  h.rows.forEach((r) => { if (r.mob.defnew) flags.push(r.name + ": defense changed in an update without published numbers"); });
  if (mr && mr.atk && mr.atk.unconfirmed) flags.push(mr.atk.name + ": skill numbers not confirmed");
  (h.slow || []).forEach((s) => flags.push(s.n + " " + s.name + " in the way (" + (s.r ? Math.round(s.r.hc * 100) : 0) + "% hit)"));
  return { map: h.pg, exp_h: Math.round(h.eph), kills_h: Math.round(h.kph), monster: main ? main.name : null, attack: mr ? mr.atk.name : null,
           hit: mr ? Math.round(mr.hc * 100) / 100 : null, casts: mr ? mr.casts : null,
           touch: td, touch_from: worst.name, touch_hit: th, spawns: h.all, flags };
}

const out = { built: new Date().toISOString().slice(0, 10), rules: { min_spawns: MIN_SPAWNS, close: CLOSE, level_window: 15, low_look: LOW_LOOK, hit_bar: E.HIT_BAR, kill_bar: E.KILL_BAR, walkcal: E.WALKCAL }, builds: {} };
for (const [slug, list] of Object.entries(CH)) {
  const per = (out.builds[slug] = {});
  for (const b0 of list) {
    b0.gearAcc = b0.gearAcc || 0;
    const [b, buffs] = buffed(b0);
    const atks = E.attacks(b).sort((x, y) => dps(y) - dps(x)), top = atks[0];
    const skillId = top ? Object.keys(b.skills).find((id) => b.skills[id] && E.attacks({ ...b, skills: { [id]: b.skills[id] } }).some((o) => o.name === top.name)) : null;
    const rk = E.rankMaps(b, W), fit = rk.fit.filter((h) => (h.all || 0) >= MIN_SPAWNS);
    const maps = fit.slice(0, 3).map((h) => mapEntry(b, h));
    const flags = ["EXP an hour is an estimate from the model, not a measured rate"];
    if (!maps.length) flags.push("no map passes the bar (80% hit, a kill in 8 s or less) at this level");
    buffs.forEach((x) => flags.push(x.skill + " " + x.level + " counted as kept up: +" + (x.attack_power || x.magic_attack) + (x.attack_power ? " attack power (where it enters the damage formula is not confirmed)" : " magic attack")));
    const fa = FINAL.find((id) => b.skills[id]);
    if (fa) flags.push(SKD[fa].n + " " + b.skills[fa] + " not counted: how often it follows an attack in Classic is not confirmed, so EXP an hour may be higher");
    if (b.lv > 70) flags.push("past level 70 the guide's plan has no 3rd job: its 2nd job skills, spare points unspent");
    // the ranking looks at maps whose monsters are at most 15 levels below the character. A map further down can still give
    // more EXP an hour in the model; whether the game gives less EXP for much lower monsters is not confirmed, so such a
    // map is listed apart and the level says so, never left out silently
    const best = maps[0] ? maps[0].exp_h : 0, inRank = new Set(rk.fit.map((h) => h.pg));
    const low = E.rankMaps(b, W, { below: LOW_LOOK, island: false }).fit
      .filter((h) => (h.all || 0) >= MIN_SPAWNS && !inRank.has(h.pg) && h.eph > best).slice(0, 3)
      .map((h) => ({ map: h.pg, exp_h: Math.round(h.eph), monster_level: Math.round(h.lv) }));
    if (low.length) flags.push("a map with monsters more than 15 levels below gives more EXP an hour in the model (" + low[0].map + ", " + low[0].exp_h +
      "); the game's rule for EXP from much lower monsters is not confirmed, so it is listed apart");
    const g = Object.values(b0.gear)[0];   // the weapon's own attack; buffs are listed apart
    per[b.lv] = { job: b.job, weapon: g.name + (g.ammo ? " with " + g.ammo : ""), weapon_attack: b.job && FAM[b.job] === "Magician" ? g.matk : g.watk,
                  stats: { STR: b.str, DEX: b.dex, INT: b.int, LUK: b.luk }, acc: E.acc(b),
                  skill: top ? { name: top.name, id: skillId ? +skillId : null, level: skillId ? b.skills[skillId] : null } : null,
                  skills: b.skills, maps, close: maps.length > 1 && maps[1].exp_h >= maps[0].exp_h * (1 - CLOSE), flags,
                  buffs,
                  left_out_low: low,
                  left_out_small: rk.fit.filter((h) => (h.all || 0) < MIN_SPAWNS && h.eph > (maps[0] ? maps[0].exp_h : 0)).map((h) => h.pg) };
  }
}
fs.writeFileSync(OUT, JSON.stringify(out));
console.log("ranked", Object.keys(out.builds).length, "builds");
