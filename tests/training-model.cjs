// Training model checks (assets/train-access.js + assets/train-model.js), Dec 2026.
// Every number in the made-up world below is invented: monsters, drops, prices and maps only have the shape of the real
// files, so a check tests the model's rules, not game facts.
// Run: node tests/training-model.cjs [world.json]   (with a live-branch world.json it also runs the whole-roster checks)
//      MODEL=<copy of train-model.js> ACCESS=<copy of train-access.js> runs the same checks on copies
//      (tests/training-model-faults.cjs uses that to plant faults). Exit 0 all passed, 1 a check failed, 2 the harness broke.
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
let fails = 0, passes = 0;
const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 400))); if (c) passes++; else fails++; };
process.on("uncaughtException", (e) => { console.log("HARNESS ERROR " + (e && e.stack || e)); process.exit(2); });

const CD = require(path.join(ROOT, "assets", "classic-dmg.js"));
const TA = require(process.env.ACCESS ? path.resolve(process.env.ACCESS) : path.join(ROOT, "assets", "train-access.js"));
const TM = require(process.env.MODEL ? path.resolve(process.env.MODEL) : path.join(ROOT, "assets", "train-model.js"));
const SKILLS = JSON.parse(fs.readFileSync(path.join(ROOT, "assets", "classic-skills.json"), "utf8"));
const onIsle = (m) => !!m && (m.region === "Maple Island" || (m.id > 0 && m.id < 10000000));   // the test's own reading

// ---------------------------------------------------------------- a made-up world
function mob(id, lv, hp, exp, extra) { return Object.assign({ id, lv, hp, exp, atk: 10 + lv * 3, matk: 0, acc: 10 + lv * 2, eva: Math.round(lv / 2), wdef: 0, mdef: 0, kb: 1, weak: "", resist: "", elem: "", undead: false, boss: false }, extra || {}); }
const P = (to, kind) => [to, kind || "walking", 0, 0, "", 0];
function fakeWorld() {
  return {
    built: "2026-12-18", wiki_built: "2026-11-29",
    mobs: {
      "Test Snail": mob(1, 1, 15, 3), "Test Shroom": mob(2, 4, 50, 8), "Test Pig": mob(3, 9, 120, 15),
      "Test Boar": mob(4, 22, 450, 42), "Test Imp": mob(5, 22, 420, 90, { atk: 400 }), "Test Ghost": mob(6, 24, 500, 45, { eva: 400 }),
      "Test Lupin": mob(7, 33, 1200, 75), "Test Wisp": mob(8, 34, 1200, 75, { immune: "Fire", elem: "F" }),
      "Test Ember": mob(9, 52, 4000, 160), "Test Frost": mob(10, 52, 4000, 160, { elem: "F1" })
    },
    maps: {
      "Isle Port": { id: 60, region: "Maple Island", type: "Town", mobs: [], portals: [P("Isle Field"), P("Main Harbor", "transport")] },
      "Isle Field": { id: 1003, region: "Maple Island", type: "Field", near: "Isle Port", mobs: [["Test Snail", 10], ["Test Shroom", 8]], portals: [P("Isle Port"), P("Isle Meadow")] },
      "Isle Meadow": { id: 1004, region: "Maple Island", type: "Field", near: "Isle Port", mobs: [["Test Shroom", 12]], portals: [P("Isle Field")] },
      "Main Harbor": { id: 10400000, region: "Victoria Island", type: "Town", mobs: [], portals: [P("Main Path"), P("Sunny Beach", "transport")] },
      "Main Path": { id: 10400100, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Snail", 6], ["Test Pig", 10]], portals: [P("Main Harbor"), P("Boar Hill"), P("Lupin Wood"), P("Secret Glade", "hidden"), P("Imp Den"), P("Ghost Hall"), P("Wisp Wood"), P("Ember Cave"), P("Frost Cave"), P("Sparse Field")] },
      "Boar Hill": { id: 10100200, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Boar", 14]], portals: [P("Main Path")] },
      "Imp Den": { id: 10100210, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Imp", 14]], portals: [P("Main Path")] },
      "Ghost Hall": { id: 10100220, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Ghost", 14]], portals: [P("Main Path")] },
      "Lupin Wood": { id: 10100300, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Lupin", 12]], portals: [P("Main Path")] },
      "Wisp Wood": { id: 10100310, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Wisp", 12]], portals: [P("Main Path")] },
      "Secret Glade": { id: 10100400, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Boar", 12]], portals: [P("Main Path")] },
      "Sunny Beach": { id: 11000000, region: "Florina", type: "Field", near: "Main Harbor", mobs: [["Test Boar", 12]], portals: [P("Main Harbor", "transport")] },
      "Ember Cave": { id: 10100600, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Ember", 12]], portals: [P("Main Path")] },
      "Frost Cave": { id: 10100610, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Frost", 12]], portals: [P("Main Path")] },
      "Quest Room": { id: 10100700, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Boar", 12]], portals: [P("Main Path"), P("Quest Annex")] },
      "Quest Annex": { id: 10100710, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Boar", 12]], portals: [P("Main Path")] },
      "Hollow A": { id: 10100720, region: "Test Hollow", type: "Field", near: "Main Harbor", mobs: [["Test Boar", 12]], portals: [P("Hollow B")] },
      "Hollow B": { id: 10100730, region: "Test Hollow", type: "Field", near: "Main Harbor", mobs: [["Test Boar", 12]], portals: [P("Hollow A")] },
      "Sparse Field": { id: 10100800, region: "Victoria Island", type: "Field", near: "Main Harbor", mobs: [["Test Boar", 6]], respawn: { "Test Boar": 60 }, portals: [P("Main Path")] },
      "Locked Vault": { id: 10100500, region: "Victoria Island", type: "Field", mobs: [["Test Boar", 12]], portals: [] }
    },
    boats: [["Isle Port", "Main Harbor", 300, "Test Captain", ""], ["Main Harbor", "Sunny Beach", 1500, "Test Sailor", ""]],
    cabs: [], vip: [],
    pots: { "Test Red": { hp: 50, npc: 25, pct: false }, "Test Blue": { mp: 100, npc: 100, pct: false } }
  };
}
// data/mobs.json shape: [id, lv, slug, best map, map slug, mesos [min, max, chance %, source], drops [[item, %]]]
const MOBS = {
  "Test Snail": [1, 1, "s", "", "", [4, 6, 100, "wiki"], [["Test Shell", 50]]],
  "Test Shroom": [2, 4, "s", "", "", [8, 12, 100, "wiki"], [["Test Cap", 40]]],
  "Test Pig": [3, 9, "s", "", "", [10, 20, 100, "wiki"], [["Test Ribbon", 30]]],
  "Test Boar": [4, 22, "s", "", "", [40, 60, 100, "wiki"], [["Test Tooth", 50], ["Test Jewel", 0.5], ["Test Helm", 20]]],
  "Test Imp": [5, 22, "s", "", "", [40, 60, 100, "wiki"], [["Test Tooth", 50], ["Test Horn", 30]]],
  "Test Ghost": [6, 24, "s", "", "", [40, 60, 100, "wiki"], []],
  "Test Lupin": [7, 33, "s", "", "", [50, 70, 100, "reported"], [["Test Banana", 40]]],
  "Test Wisp": [8, 34, "s", "", "", [50, 70, 100, "wiki"], []],
  "Test Ember": [9, 52, "s", "", "", [80, 120, 100, "wiki"], [["Test Ash", 60]]], "Test Frost": [10, 52, "s", "", "", [80, 120, 100, "wiki"], []]
};
// data/itemdb.json shape: [name, id, level, job, 0, kind, NPC sell price]
const ITEMDB = { items: [["Test Shell", 1, 0, 0, 0, "Etc", 2], ["Test Cap", 2, 0, 0, 0, "Etc", 4], ["Test Ribbon", 3, 0, 0, 0, "Etc", 6], ["Test Tooth", 4, 0, 0, 0, "Etc", 10], ["Test Jewel", 5, 0, 0, 0, "Etc", 100], ["Test Banana", 6, 0, 0, 0, "Etc", 8], ["Test Helm", 7, 20, 0, 0, "Equip", 5], ["Test Horn", 8, 0, 0, 0, "Etc", 12], ["Test Ash", 9, 0, 0, 0, "Etc", 3]] };
// summary-public.json row shape: kind sale|ask, typ (median), lo (quarter-low), salesN, n (listings), conf, basis, check, equip, lad, daily
const DAYS = (k, v) => Array.from({ length: 7 }, (_, i) => [i, v]);
const PRICES = {
  windia: { at: Date.parse("2026-12-18T12:00:00Z"), rows: [
    { item: "Test Tooth", kind: "sale", typ: 100, lo: 80, n: 5, salesN: 15, conf: "watched", basis: "24h" },
    { item: "Test Jewel", kind: "sale", typ: 50000, lo: 40000, n: 2, salesN: 8, conf: "verified", basis: "3d" },
    { item: "Test Ribbon", kind: "ask", typ: 500, n: 40, salesN: 0, basis: "old" },
    { item: "Test Horn", kind: "sale", typ: 1000, lo: 900, n: 4, salesN: 20, conf: "watched", basis: "24h", check: true },
    { item: "Test Helm", kind: "sale", typ: 9000, lo: 3000, n: 30, salesN: 40, conf: "watched", basis: "clean", equip: true, lad: [["ATT", [["Clean", "sold", 200, 400, 300, 12, 10, 1], ["+3", "sold", 8000, 9500, 9000, 10, 30, 1]]]] },
    { item: "Test Ash", kind: "sale", typ: 50, lo: 40, n: 3, salesN: 14, conf: "watched", basis: "24h", daily: DAYS(7, 40) }] },
  zenith: { at: Date.parse("2026-12-18T12:00:00Z"), rows: [{ item: "Test Tooth", kind: "sale", typ: 40, lo: 30, n: 10, salesN: 10, conf: "watched", basis: "3d" }] }
};
const NOW = "2026-12-18T20:00:00Z";
function model(W, extra) { return TM.create(Object.assign({ world: W, skills: SKILLS, mobs: MOBS, itemdb: ITEMDB, prices: PRICES, engine: CD, access: TA }, extra || {})); }
const isleKeys = (W, r) => r.maps.filter((m) => onIsle(W.maps[m.map_key])).map((m) => m.map_key);

// ---------------------------------------------------------------- 1. Maple Island and eligibility
function eligibility(W, M) {
  const ev = (ch, o) => M.evaluate(Object.assign({ world: "windia", mesos: 100000 }, ch), Object.assign({ now: NOW }, o));
  const on6 = ev({ job: "Beginner", level: 6, island_status: "on_island" });
  ok("island: a Beginner still on Maple Island gets island maps only", on6.maps.length > 0 && on6.maps.every((m) => onIsle(W.maps[m.map_key])), on6.maps.map((m) => m.map_key));
  for (const L of [8, 10, 15]) {
    const r = ev({ job: "Beginner", level: L, island_status: "left" });
    ok(`island: a level ${L} Beginner who has left gets no island map`, !isleKeys(W, r).length && r.character.island_status === "left", isleKeys(W, r));
  }
  const unk = ev({ job: "Beginner", level: 8 });
  ok("island: unknown departure status is ranked as left (no island maps)", unk.character.island_status === "unknown" && unk.character.ranked_as === "left" && !isleKeys(W, unk).length, unk.character);
  const forced = ev({ job: "Warrior", level: 12, island_status: "on_island" });
  ok("island: a character with a job is always ranked as left, even if they say they're on the island", forced.character.forced_left && !isleKeys(W, forced).length, forced.character);
  const hi = ev({ job: "Beginner", level: 25, island_status: "on_island" });
  ok("island: a higher-level Beginner still on the island gets an island list", hi.maps.length > 0 && hi.maps.every((m) => onIsle(W.maps[m.map_key])), hi.maps.map((m) => m.map_key));
  const lv30 = ev({ job: "Fighter", level: 30 });
  ok("island: a level 30 Fighter gets maps and none on the island", lv30.maps.length > 0 && !isleKeys(W, lv30).length, lv30.maps.map((m) => m.map_key));
  // states
  const st = Object.fromEntries(ev({ job: "Warrior", level: 22 }).eligibility.map((e) => [e.map_key, e]));
  ok("eligibility: island maps are inaccessible after leaving, with the reason left_maple_island", st["Isle Field"].status === "inaccessible" && st["Isle Field"].reasons.some((x) => x.code === "left_maple_island"), st["Isle Field"]);
  ok("eligibility: a map behind a hidden portal is accessible with requirements", st["Secret Glade"].status === "accessible_with_requirements" && st["Secret Glade"].requirements.some((x) => x.code === "hidden_portal"), st["Secret Glade"]);
  ok("eligibility: a map only reached by boat lists the fare", st["Sunny Beach"].status === "accessible_with_requirements" && st["Sunny Beach"].requirements.some((x) => x.code === "boat_fare" && x.cost === 1500), st["Sunny Beach"]);
  ok("eligibility: a map with no way in is unknown or inaccessible, never plain accessible", st["Locked Vault"].status !== "accessible", st["Locked Vault"]);
  ok("eligibility: an ordinary walking map is accessible", st["Boar Hill"].status === "accessible", st["Boar Hill"]);
  ok("eligibility: a room only an NPC sends you to is flagged and not ranked", st["Quest Room"].rankable === false && st["Quest Room"].requirements.some((x) => x.code === "npc_entry"), st["Quest Room"]);
  ok("eligibility: an area whose way in isn't in the data is unknown, still ranked, and says so", st["Hollow A"].status === "unknown" && st["Hollow A"].rankable === true && st["Hollow A"].reasons.some((x) => x.code === "entrance_unknown"), st["Hollow A"]);
  ok("eligibility: a map only reached through an NPC room is flagged and not ranked", st["Quest Annex"].rankable === false && st["Quest Annex"].reasons.some((x) => x.code === "behind_npc_entry"), st["Quest Annex"]);
  ok("eligibility: every state is one of the four", Object.values(st).every((e) => ["accessible", "accessible_with_requirements", "inaccessible", "unknown"].includes(e.status)), [...new Set(Object.values(st).map((e) => e.status))]);
  ok("eligibility: map ids are game-file ids, not names", Object.values(st).every((e) => typeof e.map_id === "number"), null);
  // eligibility comes first: no inaccessible or unrankable map in any mode
  for (const mode of TM.RANK_MODES.concat(["custom"])) {
    const r = ev({ job: "Warrior", level: 22 }, { objective: mode });
    const bad = r.maps.filter((m) => !m.access || m.access.status === "inaccessible" || st[m.map_key].rankable === false);
    ok(`eligibility before ranking: ${mode} ranks no inaccessible map`, !bad.length && r.maps.length > 0, bad.map((m) => m.map_key));
  }
  // unknown way in: never in normal rankings by default; listed apart, labelled; even when included, never ahead of a confirmed map
  const hol = ev({ job: "Warrior", level: 22 });
  ok("eligibility: by default an unknown-access map is not ranked, and is listed apart as access unconfirmed", !hol.maps.some((m) => m.access.status === "unknown") && hol.not_ranked.some((m) => m.map_key === "Hollow A" && m.reason === "access_unknown") && hol.access_unconfirmed.some((m) => m.map_key === "Hollow A" && /unconfirmed/.test(m.label)), hol.maps.filter((m) => m.access.status === "unknown").map((m) => m.map_key));
  let unkTop = [];
  for (const mode of TM.RANK_MODES.concat(["custom"])) {
    const inc = ev({ job: "Warrior", level: 22 }, { objective: mode, include_unknown_access: true });
    const firstU = inc.maps.findIndex((m) => m.access.status === "unknown"), lastK = inc.maps.map((m) => m.access.status !== "unknown").lastIndexOf(true);
    if (!inc.maps.some((m) => m.access.status === "unknown") || inc.maps[0].access.status === "unknown" || (firstU >= 0 && firstU < lastK)) unkTop.push(mode);
  }
  ok("eligibility: with unknown-access maps included, they rank after every confirmed map in every mode, never as the best pick", !unkTop.length, unkTop);
  const pl = model(W).plan({ job: "Warrior", level: 20, world: "windia" }, 26, "fastest");
  ok("planner: never routes through an unknown-access map", pl.steps.every((x) => !x.map_key || !/^Hollow/.test(x.map_key)), pl.steps.map((x) => x.map_key));
  // the same character, as thread 01's page and thread 06's v1 context send it
  const a1 = ev({ job: "Beginner", level: 8, island_status: "on_island" }), a2 = ev({ class: "Beginner", level: 8, island_status: "on_island" }), a3 = ev({ class_id: 0, level: 8, left_maple_island: false });
  const a4 = ev({ class_id: 0, level: 8, left_maple_island: null }), a5 = ev({ class_id: 110, level: 30, left_maple_island: true, preset: "well-equipped" });
  ok("contract: job, class and class_id name the same character", JSON.stringify(a1.maps.map((m) => m.map_key)) === JSON.stringify(a2.maps.map((m) => m.map_key)) && JSON.stringify(a1.maps.map((m) => m.map_key)) === JSON.stringify(a3.maps.map((m) => m.map_key)), null);
  ok("contract: left_maple_island null (v1 unknown) is ranked as left", a4.character.island_status === "unknown" && !isleKeys(W, a4).length, a4.character);
  ok("contract: class_id 110 is a Fighter and 'well-equipped' is the well preset", a5.character.job === "Fighter" && a5.character.preset === "well", a5.character);
  const ev2 = TA.evidence(W);
  ok("eligibility: the made-up world has no way back to the island (boats, portals)", !ev2.ways_back_to_island.length, ev2.ways_back_to_island);
}

// ---------------------------------------------------------------- 2. money
function money(W, M) {
  const ev = (ch, o) => M.evaluate(Object.assign({ world: "windia", mesos: 100000 }, ch), Object.assign({ now: NOW }, o));
  const r = ev({ job: "Warrior", level: 22 }), boar = r.maps.find((m) => m.map_key === "Boar Hill");
  ok("money: Boar Hill ranks for a level 22 Warrior (test setup)", !!boar, r.maps.map((m) => m.map_key));
  if (!boar) return;
  const k = boar.kill.kills_hr, z = boar.mesos_hr;
  // Boar: Tooth 50% (firm, fresh: liquid at the quarter-low 80, +20 if sold at typical), Helm 20% (equip: Clean grade lo 200
  // typ 300, not the 9,000 typical), Jewel 0.5% (jackpot: 40,000 + 10,000)
  const near = (a, b) => a != null && Math.abs(a - b) <= 0.003 * Math.max(1, Math.abs(b)) + 1;
  ok("money: a firm, fresh board price counts as liquid at the quarter-low sale price, once (never also at NPC)", near(z.market_firm, k * (0.5 * 80 + 0.2 * 200)) && z.npc_sales === 0, { firm: z.market_firm, expected: Math.round(k * 80), npc: z.npc_sales });
  ok("money: what selling at typical would add is market-dependent, outside net", near(z.market_dependent, k * (0.5 * 20 + 0.2 * 100)), { md: z.market_dependent, expected: Math.round(k * 20) });
  ok("money: a dropped equip is valued at its Clean grade, not the typical", z.market_firm < k * 0.2 * 1000, z.market_firm);
  ok("money: meso drops use the measured average x chance", near(z.meso_drops, k * 50), { got: z.meso_drops, expected: Math.round(k * 50) });
  ok("money: a rare drop (under 1%) is kept apart from reliable income", near(z.rare_expected, k * 0.005 * 50000) && boar.drops.some((d) => d.item === "Test Jewel"), { rare: z.rare_expected, expected: Math.round(k * 250) });
  ok("money: rare drops are not in net", near(z.net, z.liquid - z.total_cost), z);
  ok("money: liquid = meso drops + NPC sales + firm market", near(z.liquid, z.meso_drops + z.npc_sales + z.market_firm), z);
  ok("money: expected net adds market-dependent and jackpot income", near(z.net_expected, z.net + z.market_dependent + z.rare_expected), z);
  ok("money: gross = liquid + market + rare", near(z.gross, z.liquid + z.market_dependent + z.rare_expected), z);
  ok("money: rare_share is the jackpot part of gross", Math.abs(z.rare_share - z.rare_expected / z.gross) < 0.002, z.rare_share);
  const impR = r.maps.find((m) => m.map_key === "Imp Den");
  ok("money: a price the board flags is never income (Test Horn at NPC 12, not 900)", impR && near(impR.mesos_hr.npc_sales, impR.kill.kills_hr * 0.3 * 12), impR && impR.mesos_hr);
  const ash = ev({ job: "Fighter", level: 52 }).maps.find((m) => m.map_key === "Ember Cave");
  ok("money: more of an item than the board sells is valued at the NPC price past the market's share", ash && ash.mesos_hr.market_firm < ash.kill.kills_hr * 0.6 * 40 && ash.unavailable.some((u) => u.field === "mesos_hr.market_firm"), ash && [ash.mesos_hr.market_firm, ash.kill.kills_hr]);
  // an item with listings and no sales is not worth its asking price
  const pig = ev({ job: "Beginner", level: 9, island_status: "left" }).maps.find((m) => m.map_key === "Main Path");
  ok("money: an item with asking prices only is valued at NPC price, not its listing price", pig && pig.mesos_hr.market_dependent === 0 && pig.mesos_hr.market_firm === 0 && pig.mesos_hr.npc_sales > 0, pig && pig.mesos_hr);
  // reported (legacy) mesos never count
  const lup = ev({ job: "Fighter", level: 33 }).maps.find((m) => m.map_key === "Lupin Wood");
  ok("money: a legacy 'reported' meso number is not counted (meso drops unmeasured: null, not 0)", lup && lup.mesos_hr.meso_drops === null && lup.mesos_hr.legacy_meso_not_counted > 0, lup && lup.mesos_hr);
  ok("money: with most meso drops unmeasured, net is not stated (only a floor)", lup && lup.mesos_hr.net === null && typeof lup.mesos_hr.net_counted_part === "number" && lup.unavailable.some((u) => u.field === "mesos_hr.net"), lup && lup.mesos_hr);
  // worlds
  const zen = ev({ job: "Warrior", level: 22, world: "zenith" }).maps.find((m) => m.map_key === "Boar Hill");
  ok("money: Windia and Zenith use their own prices", zen && zen.mesos_hr.world === "zenith" && zen.mesos_hr.market_firm < z.market_firm, zen && zen.mesos_hr);
  ok("money: a world with no price for an item doesn't borrow the other world's (Test Jewel in Zenith)", zen && zen.mesos_hr.rare_expected < z.rare_expected, zen && zen.mesos_hr);
  const none = model(W, { prices: { windia: PRICES.windia } }).evaluate({ job: "Warrior", level: 22, world: "zenith" }, { now: NOW });
  const nb = none.maps.find((m) => m.map_key === "Boar Hill");
  ok("money: no prices for a world: market income is unavailable, not zero", nb && nb.mesos_hr.market_dependent === null && none.unavailable.some((u) => u.field === "prices"), nb && nb.mesos_hr);
  // stale prices
  const old = ev({ job: "Warrior", level: 22 }, { now: "2026-12-19T12:00:00Z" });
  const ob = old.maps.find((m) => m.map_key === "Boar Hill");
  ok("money: stale prices withhold market and rare income and fall back to NPC prices", ob && ob.mesos_hr.market_dependent === null && ob.mesos_hr.rare_expected === null && ob.mesos_hr.market_firm === null && near(ob.mesos_hr.npc_sales, k * (0.5 * 10 + 0.2 * 5)) && old.unavailable.some((u) => /hours old/.test(u.reason)), ob && ob.mesos_hr);
  // expenses
  const imp = r.maps.find((m) => m.map_key === "Imp Den");
  ok("money: a hard-hitting monster costs more HP potions than a gentle one", imp && imp.mesos_hr.hp_cost > z.hp_cost, imp && [imp.mesos_hr.hp_cost, z.hp_cost]);
  ok("money: total cost = HP + MP + other", Math.abs(z.total_cost - (z.hp_cost + (z.mp_cost || 0) + (z.other_cost || 0))) <= 2, z);
  ok("money: a map that costs more than it earns shows a negative net", imp && imp.mesos_hr.net < 0, imp && imp.mesos_hr);
  const ss = ev({ job: "Warrior", level: 22 }, { objective: "self_sustaining" });
  const firstNeg = ss.maps.findIndex((m) => m.mesos_hr.net != null && m.mesos_hr.net < 0), lastPos = ss.maps.map((m) => m.mesos_hr.net != null && m.mesos_hr.net >= 0).lastIndexOf(true);
  ok("ranking: self-sustaining puts every map that pays for itself before any that loses money", firstNeg === -1 || lastPos < firstNeg, ss.maps.map((m) => [m.map_key, m.mesos_hr.net]));
  // with the star recharge table emptied, a claw user's ammunition price is unknown (the path before Dev Cycle 4)
  const Mns = model(W, { starRecharge: {} }), asn = Mns.evaluate({ job: "Assassin", level: 33, world: "windia" }, { objective: "low_consumable" }), ammo = asn.maps[0];
  const asd = M.evaluate({ job: "Assassin", level: 33, world: "windia" }, { objective: "fastest" }).maps[0];
  ok("money: with the v3.0.0 recharge table a claw user's star cost is stars thrown x the price per star, and net is stated", !!asd && asd.supplies.ammo.basis === "recharge" && asd.supplies.ammo.unit_price > 0 && near(asd.mesos_hr.ammo_cost, asd.supplies.ammo.per_hr * asd.supplies.ammo.unit_price) && asd.mesos_hr.total_cost != null, asd && [asd.supplies.ammo, asd.mesos_hr.ammo_cost, asd.mesos_hr.net]);
  ok("money: an unknown supply price is listed in unavailable (total_cost)", !ammo || ammo.unavailable.some((u) => u.field === "mesos_hr.total_cost" && /ammunition/.test(u.reason)), ammo && ammo.unavailable);
  ok("ranking: low consumable with an unknown star price ranks on potions and travel, and says so", !ammo || (asn.objective_status.evaluable && /ammunition/.test(asn.objective_status.basis) && asn.maps.filter((m) => m.rank.low_consumable != null).every((m, i, a) => !i || a[i - 1].mesos_hr.known_costs <= m.mesos_hr.known_costs)), asn.objective_status);
  ok("money: each map shows its touch assumptions (rate, hit chance, damage per touch)", r.maps.every((m) => !m.supplies.hp.touch || (m.supplies.hp.touch.touch_rate > 0 && m.supplies.hp.touch.hit_chance >= 0 && m.supplies.hp.touch.damage_per_touch >= 0)), null);
  ok("money: a claw user's star cost is marked unavailable, not zero", !ammo || (ammo.mesos_hr.ammo_cost === null && ammo.mesos_hr.total_cost === null && ammo.mesos_hr.net === null && ammo.unavailable.some((u) => u.field === "mesos_hr.ammo_cost")), ammo && ammo.mesos_hr);
}

// ---------------------------------------------------------------- 3. combat and EXP
function combat(W, M) {
  const ev = (ch, o) => M.evaluate(Object.assign({ world: "windia", mesos: 100000 }, ch), Object.assign({ now: NOW }, o));
  const r = ev({ job: "Warrior", level: 22 });
  const order = r.maps.every((m) => m.exp_hr.theoretical >= m.exp_hr.sustainable - 1 && m.exp_hr.sustainable >= m.exp_hr.conservative - 1);
  ok("EXP: theoretical >= sustainable >= conservative on every map", order, r.maps.map((m) => [m.map_key, m.exp_hr]));
  const cap = r.maps.every((m) => { const mp = W.maps[m.map_key]; const supply = mp.mobs.reduce((s, x) => s + x[1] * 3600 / Math.max((mp.respawn || {})[x[0]] || 7.56, 7.56), 0); return m.kill.kills_hr <= supply + 1; });
  ok("EXP: kills an hour never exceed what the map can respawn", cap, r.maps.map((m) => [m.map_key, m.kill.kills_hr]));
  const sp = r.maps.find((m) => m.map_key === "Sparse Field");
  ok("EXP: on a map with one spawn the kill rate is held to the respawn supply (test setup)", sp && sp.kill.respawn_limited, sp && sp.kill);
  ok("EXP: every map states its respawn supply and how much of it the kill rate uses (never over 1)", r.maps.every((m) => m.kill.supply_hr > 0 && m.kill.supply_share > 0 && m.kill.supply_share <= 1), r.maps.map((m) => [m.map_key, m.kill.supply_share]));
  ok("EXP: the slow-respawn sensitivity is never above sustainable", r.maps.every((m) => m.exp_hr.if_respawn_half_speed <= m.exp_hr.sustainable + 1), null);
  ok("EXP: observed is null without a logged run (simulated is never shown as observed)", r.maps.every((m) => m.exp_hr.observed === null), null);
  const nr = Object.fromEntries(r.not_ranked.map((x) => [x.map_key, x]));
  ok("combat: a monster the character can't hit enough is not ranked, with hit_chance and accuracy needed", nr["Ghost Hall"] && nr["Ghost Hall"].reason === "hit_chance" && nr["Ghost Hall"].acc_needed > 0, r.not_ranked);
  // elements: the same monster, once neutral (Ember) and once fire-immune (Frost, elem "F1"), against a Fire/Poison wizard
  const fp = ev({ job: "Fire Poison Wizard", level: 55 }), at = (r, k) => r.maps.find((m) => m.map_key === k) || null;
  const em = at(fp, "Ember Cave"), fr = at(fp, "Frost Cave"), frNr = fp.not_ranked.find((m) => m.map_key === "Frost Cave");
  ok("combat: a fire-immune monster is never better for a Fire/Poison wizard than the same monster without immunity", em && (!fr || fr.exp_hr.sustainable <= em.exp_hr.sustainable), { ember: em && [em.kill.attack, em.exp_hr.sustainable], frost: fr && [fr.kill.attack, fr.exp_hr.sustainable], nr: frNr });
  ok("combat: a Fire/Poison wizard does not hit a fire-immune monster with a fire spell", !fr || !/Fire|Flame/.test(fr.kill.attack || ""), fr && fr.kill);
  const stR = ev({ job: "Warrior", level: 22, preset: "starter" }), weR = ev({ job: "Warrior", level: 22, preset: "well" });
  const st = stR.maps.find((m) => m.map_key === "Boar Hill"), ty = r.maps.find((m) => m.map_key === "Boar Hill"), we = weR.maps.find((m) => m.map_key === "Boar Hill");
  ok("presets: starter <= typical <= well-equipped EXP on the same map", st && ty && we && st.exp_hr.sustainable <= ty.exp_hr.sustainable + 1 && ty.exp_hr.sustainable <= we.exp_hr.sustainable + 1, [st && st.exp_hr.sustainable, ty && ty.exp_hr.sustainable, we && we.exp_hr.sustainable]);
  ok("presets: each preset states its assumptions", [stR, r, weR].every((x) => x.character.assumptions.length > 0), null);
  const bow = ev({ job: "Hunter", level: 33 }), war = ev({ job: "Fighter", level: 33 });
  ok("combat: ranged and melee both get rankings and name their attack", bow.maps.length && war.maps.length && bow.maps[0].kill.attack && war.maps[0].kill.attack, [bow.maps[0] && bow.maps[0].kill, war.maps[0] && war.maps[0].kill]);
  ok("combat: every ranked map carries a confidence and the provisional-formula note", r.maps.every((m) => m.confidence && m.confidence_notes.some((n) => /legacy formulas/.test(n))), null);
}

// ---------------------------------------------------------------- 4. ranking modes and Pareto
function ranking(W, M) {
  const ev = (ch, o) => M.evaluate(Object.assign({ world: "windia", mesos: 100000 }, ch), Object.assign({ now: NOW }, o));
  for (const mode of TM.RANK_MODES.concat(["custom"])) {
    const r = ev({ job: "Warrior", level: 22 }, { objective: mode });
    const ranks = r.maps.map((m) => m.rank[mode]), k = ranks.filter((x) => x != null).length;
    ok(`ranking: ${mode} lists maps in rank order 1..n, then the unranked (rank null) ones`, ranks.every((x, i) => i < k ? x === i + 1 : x === null), ranks);
  }
  const f = ev({ job: "Warrior", level: 22 }, { objective: "fastest" });
  ok("ranking: fastest is sorted by sustainable EXP", f.maps.every((m, i) => !i || f.maps[i - 1].exp_hr.sustainable >= m.exp_hr.sustainable), f.maps.map((m) => m.exp_hr.sustainable));
  const p = ev({ job: "Warrior", level: 22 }, { objective: "profit" }), known = p.maps.filter((m) => m.mesos_hr.net != null);
  ok("ranking: profit is sorted by net, and maps without a net come last", known.every((m, i) => !i || known[i - 1].mesos_hr.net >= m.mesos_hr.net) && p.maps.slice(0, known.length).every((m) => m.mesos_hr.net != null), p.maps.map((m) => m.mesos_hr.net));
  const dom = f.maps.filter((x) => x.rank.pareto).filter((x) => f.maps.some((y) => y !== x && y.exp_hr.sustainable > x.exp_hr.sustainable && (y.mesos_hr.net || -1e15) > (x.mesos_hr.net || -1e15)));
  ok("ranking: no map on the Pareto list is beaten on both EXP and net", !dom.length && f.pareto.length > 0, dom.map((x) => x.map_key));
  const zero = ev({ job: "Warrior", level: 22, mesos: 0 }, { objective: "low_capital" });
  const firstUnaff = zero.maps.findIndex((m) => m.start_capital > 0), lastAff = zero.maps.map((m) => m.start_capital <= 0).lastIndexOf(true);
  ok("ranking: with zero mesos, low capital lists maps you can start with no money first", firstUnaff === -1 || lastAff < firstUnaff, zero.maps.map((m) => [m.map_key, m.start_capital]));
  ok("ranking: every map explains itself (why)", f.maps.every((m) => typeof m.why === "string" && m.why.length > 0), null);
  ok("ranking: the runner-ups say what it takes to beat the leader", f.maps.slice(1).every((m) => typeof m.to_beat_fastest === "string"), null);
}

// ---------------------------------------------------------------- 5. planner
function planner(W) {
  const table = { source: "made-up table for tests", levels: {} }; for (let L = 1; L < 101; L++) table.levels[L] = 20 * L * L;
  const M = model(W, { expTable: table });
  const p = M.plan({ job: "Beginner", level: 8, island_status: "left", world: "windia", mesos: 0, path: ["Warrior", "Fighter"] }, 32, "fastest");
  ok("planner: steps cover every level from start to target", p.steps[0].from === 8 && p.steps[p.steps.length - 1].to === 32 && p.steps.every((s, i) => !i || s.from === p.steps[i - 1].to), p.steps.map((s) => [s.from, s.to]));
  ok("planner: the job advances at 10 and 30 along the given path", p.steps.some((s) => s.job === "Warrior" && s.from >= 10) && p.steps.some((s) => s.job === "Fighter" && s.from >= 30) && p.steps.filter((s) => s.from < 10).every((s) => s.job === "Beginner"), p.steps.map((s) => [s.from, s.job]));
  ok("planner: advancement levels are listed", p.advancement.some((a) => /10/.test(a)) && p.advancement.some((a) => /30/.test(a)), p.advancement);
  ok("planner: no island map once the character has left", p.steps.every((s) => !onIsle(W.maps[s.map_key])), p.steps.map((s) => s.map_key));
  const gap = p.steps.filter((s) => s.map_key === null);
  ok("planner: a level where nothing fits is a step that says so, and makes the total unknown", gap.every((s) => s.reason && s.from >= 8) && (gap.length ? p.total_hours === null : true), gap);
  const p2 = M.plan({ job: "Warrior", level: 10, world: "windia", mesos: 1e6, path: ["Warrior", "Fighter"] }, 32, "fastest");
  ok("planner: with an EXP table, hours and the total are numbers", typeof p2.total_hours === "number" && p2.steps.every((s) => typeof s.hours === "number"), p2.steps.map((s) => [s.from, s.map_key, s.hours]));
  ok("planner: total hours = sum of the steps", Math.abs(p2.total_hours - p2.steps.reduce((a, s) => a + s.hours, 0)) < 0.2, null);
  ok("planner: every step the character starts is one they could pay for; after a shortfall the route is marked illustrative", p.steps.every((s) => s.illustrative ? s.funded !== true && s.mesos_at_end === null : s.funded !== false), p.steps.map((s) => [s.from, s.map_key, s.funded, s.illustrative]));
  const noT = model(W).plan({ job: "Warrior", level: 20, world: "windia" }, 25, "fastest");
  {
    const stopT = M.plan({ job: "Warrior", level: 12, island_status: "left", world: "windia", mesos: 0 }, 13, "fastest");
    ok("contract: a stopped route still explains its null total_hours with unavailable field \"hours\" (plan/2 readers)", stopT.total_hours === null && stopT.stopped_at && stopT.unavailable.some((u) => u.field === "hours") && stopT.unavailable.some((u) => u.field === "total_hours"), stopT.unavailable);
  }
  ok("planner: without an EXP table, time is unavailable (null), not guessed, and the route is not executable (insufficient_game_data)", noT.total_hours === null && noT.route_status === "insufficient_game_data" && noT.executable === false && noT.unavailable.some((u) => /hours/.test(u.field)), noT);
  const isl = model(W, { expTable: table }).plan({ job: "Beginner", level: 2, island_status: "on_island", world: "windia" }, 8, "fastest");
  ok("planner: a Beginner on the island is planned on the island", isl.steps.every((s) => onIsle(W.maps[s.map_key])), isl.steps.map((s) => s.map_key));
}


// ---------------------------------------------------------------- 5b. money along a route (Dev Cycle 2, sections 3-5)
// The reviewer's two cases, rebuilt in the made-up world: (1) a character who can't pay for supplies must not earn,
// (2) a figure the model doesn't know must stay unknown in every ranking mode and every total.
function funding(W) {
  const table = { source: "made-up table for tests", levels: {} }; for (let L = 1; L < 101; L++) table.levels[L] = 20 * L * L;
  const M = model(W, { expTable: table }), ch = (x) => Object.assign({ job: "Warrior", level: 22, world: "windia", now: NOW }, x);
  const p0 = M.plan(ch({ mesos: 0 }), 23, "profit");
  ok("funding: with 0 mesos and supplies to buy, the route is not executable and says where", p0.route_type === "illustrative_after_infeasible" && p0.infeasible && p0.infeasible.level === 22, p0);
  ok("funding: an unfunded step earns nothing (no end balance, no step balance)", p0.end_mesos === null && p0.steps.every((s) => s.mesos_at_end === null && s.funded === false && s.illustrative), p0.steps);
  const min = p0.infeasible && p0.infeasible.minimum_funding;
  ok("funding: the minimum funding is reported (the cheapest map to start)", typeof min === "number" && min > 0 && p0.infeasible.minimum_to_start && p0.infeasible.minimum_to_start.mesos === min, p0.infeasible);
  if (typeof min !== "number") return;
  const below = M.plan(ch({ mesos: min - 1 }), 23, "profit"), exact = M.plan(ch({ mesos: min }), 23, "profit");
  ok("funding: one meso below the minimum is still not executable, short by 1", below.route_type === "illustrative_after_infeasible" && !!below.infeasible && !!below.infeasible.minimum_to_start && below.infeasible.minimum_to_start.shortfall === 1, below.infeasible);
  ok("funding: exactly the minimum is executable, on the cheapest map, and ends at 0 or more", exact.route_type === "executable" && !!p0.infeasible.minimum_to_start && exact.steps[0].map_key === p0.infeasible.minimum_to_start.map_key && exact.end_mesos >= 0, [exact.route_type, exact.steps[0], exact.infeasible]);
  // a long level on a money-losing map (EXP table x20): later cycles need more than the first purchase
  const big = { source: "made-up table x20", levels: {} }; for (const k in table.levels) big.levels[k] = table.levels[k] * 20;
  const ML = model(W, { expTable: big }), q0 = ML.plan(ch({ mesos: 0 }), 23, "fastest"), qmin = q0.infeasible && q0.infeasible.minimum_funding;
  const q = typeof qmin === "number" ? ML.plan(ch({ mesos: qmin }), 23, "fastest") : null;
  ok("funding: the minimum is enough to finish the level, not only to start it (a money-losing map counts all its cycles)", !!q && q.route_type === "executable" && [].concat(...q.steps.map((s) => s.levels)).every((l) => l.mesos_at_end >= 0), q ? [qmin, q.route_type, q.infeasible] : q0.infeasible);
  const rich = M.plan(ch({ mesos: 1e6 }), 23, "profit"), best = M.evaluate(ch({ mesos: 1e6 }), { objective: "profit", now: NOW });
  ok("funding: with enough money the objective's best map is taken", rich.route_type === "executable" && rich.steps[0].map_key === best.best, [rich.steps[0].map_key, best.best]);
  ok("funding: when the best map is unaffordable, an affordable one is offered and the reason names the shortfall", exact.steps[0].map_key === best.best || /can pay for/.test(exact.steps[0].chosen_for), exact.steps[0].chosen_for);
  // money carries over exactly: one level's end is the next level's start
  const r2 = M.plan(ch({ mesos: 1e6 }), 30, "profit"), lv = [].concat(...r2.steps.map((s) => s.levels));
  ok("funding: each level starts with the previous level's end balance", lv.every((l, i) => !i || l.mesos_at_start === lv[i - 1].mesos_at_end || l.mesos_at_start === lv[i - 1].mesos_at_end - l.boat_fare), lv.map((l) => [l.level, l.mesos_at_start, l.mesos_at_end]));
  const regionOf = (k) => (W.maps[k] || {}).region;
  ok("funding: fares are paid only when a level moves to another region, never again while staying", lv.every((l, i) => l.fares_paid === 0 || !i || regionOf(l.map_key) !== regionOf(lv[i - 1].map_key)), lv.map((l) => [l.level, l.map_key, l.fares_paid]));
  ok("funding: a grouped step keeps each level's own EXP and net", r2.steps.every((s) => s.levels.length === s.to - s.from && s.levels.every((l) => "net_mesos_hr" in l && "exp_hr" in l)), null);
  // mid-route exhaustion: potions 40 times dearer (a made-up world), enough money for the first steps only
  const W2 = fakeWorld(); for (const k in W2.pots) W2.pots[k].npc *= 40;
  const M2 = model(W2, { expTable: table }), start = M2.evaluate(ch({ mesos: 0 }), { objective: "fastest", now: NOW });
  const cheapest = Math.min(...start.maps.map((m) => m.start_capital).filter((x) => x != null));
  const mid = M2.plan(ch({ mesos: cheapest * 3 }), 32, "fastest");
  const midLv = [].concat(...mid.steps.map((s) => s.levels)), bad = midLv.filter((l) => l.mesos_at_end != null && l.mesos_at_end < 0);
  ok("funding: money running out mid-route stops the executable route at that level, with the shortfall", mid.infeasible && mid.infeasible.level > 22 && mid.route_type === "illustrative_after_infeasible", [mid.infeasible, midLv.map((l) => [l.level, l.mesos_at_start, l.mesos_at_end])]);
  ok("funding: no level ever ends below zero", !bad.length, bad);
  ok("funding: after the shortfall, nothing is earned (every later level illustrative, no balance)", midLv.filter((l) => mid.infeasible && l.level >= mid.infeasible.level).every((l) => l.illustrative && l.mesos_at_end === null), midLv.map((l) => [l.level, l.illustrative, l.mesos_at_end]));
  // restocking: supplies are bought cycle by cycle, so a step's money = start - fares - costs + income, never more
  const one = M.evaluate(ch({ mesos: 1e6 }), { objective: "profit", now: NOW }).maps.find((m) => m.map_key === rich.steps[0].map_key), l0 = rich.steps[0].levels[0];
  ok("funding: one level's money = start + (income - costs) x hours - fares", one && Math.abs(l0.mesos_at_end - (1e6 + (one.mesos_hr.liquid - one.mesos_hr.total_cost) * l0.hours - (one.supplies.fares || 0))) <= Math.max(5, Math.abs(one.mesos_hr.net) * 0.002), [l0, one && one.mesos_hr]);
  // no starting mesos given: funding is not checked, and nothing claims it was
  const nm = M.plan(ch({}), 25, "fastest");
  ok("funding: without starting mesos the route is marked unchecked, with no balances and no illustration marks", nm.route_type === "unfunded_unchecked" && nm.end_mesos === null && nm.steps.every((s) => s.funded === null && s.illustrative === false && s.mesos_at_end == null), [nm.route_type, nm.steps.map((s) => [s.funded, s.illustrative])]);
}

function unknownMoney(W) {
  // a world where nothing at level 33 has measured meso drops: Lupin's are "reported" (legacy), so net is unknown everywhere
  // every monster's meso drop is a legacy "reported" number, so no map has measured income and net is unknown everywhere
  const W2 = fakeWorld(), MOBS2 = JSON.parse(JSON.stringify(MOBS)); for (const k in MOBS2) if (MOBS2[k][5]) MOBS2[k][5][3] = "reported";
  const table = { source: "made-up table for tests", levels: {} }; for (let L = 1; L < 101; L++) table.levels[L] = 20 * L * L;
  const M = model(W2, { expTable: table, mobs: MOBS2 }), ch = { job: "Fighter", level: 33, world: "windia", mesos: 999999, now: NOW };
  for (const mode of ["profit", "balanced", "self_sustaining", "custom"]) {
    const r = M.evaluate(ch, { objective: mode, now: NOW });
    ok(`unknown money: ${mode} names no winner when no map has a known net`, r.maps.length > 0 && r.maps.every((m) => m.mesos_hr.net === null) && r.best === null && r.objective_status.evaluable === false && r.maps.every((m) => m.rank[mode] === null) && r.unavailable.some((u) => u.field === "objective"), { best: r.best, st: r.objective_status, ranks: r.maps.map((m) => m.rank[mode]) });
  }
  const r = M.evaluate(ch, { objective: "profit", now: NOW });
  ok("unknown money: the page is told why and which objective still works", /can't pick a winner/.test(r.objective_status.message) && r.objective_status.alternative === "fastest", r.objective_status);
  ok("unknown money: no Pareto claim is made on unknown net", r.pareto.length === 0 && r.maps.every((m) => m.rank.pareto === null), r.pareto);
  ok("unknown money: break-even is unknown, not 0", r.maps.every((m) => m.break_even_hours === null), r.maps.map((m) => m.break_even_hours));
  const p = M.plan(ch, 34, "profit");
  ok("unknown money: the plan follows EXP, says so, and leaves the end balance unknown (not 999,999)", p.end_mesos === null && p.route_type === "executable_with_unknown_money" && /fastest/.test(p.steps[0].chosen_for) && p.unavailable.some((u) => u.field === "end_mesos") && p.unavailable.some((u) => u.field === "objective"), p);
  ok("unknown money: the step shows only a floor (costs only), never a balance", p.steps[0].levels[0].mesos_at_end === null && typeof p.steps[0].levels[0].mesos_floor_at_end === "number" && p.steps[0].levels[0].mesos_floor_at_end < 999999, p.steps[0].levels[0]);
  // a route that crosses an unknown level: totals after it are unknown, even if later levels are known
  const W3 = fakeWorld(), M3 = model(W3, { expTable: table });
  const cross = M3.plan({ job: "Fighter", level: 32, world: "windia", mesos: 1e6, now: NOW }, 36, "fastest");
  const lv = [].concat(...cross.steps.map((s) => s.levels)), firstUnknown = lv.findIndex((l) => l.net_mesos_hr === null);
  ok("unknown money: once a level's money is unknown, every later balance is unknown", firstUnknown < 0 || lv.slice(firstUnknown).every((l) => l.mesos_at_end === null) && cross.end_mesos === null, lv.map((l) => [l.level, l.map_key, l.net_mesos_hr, l.mesos_at_end]));
  // partial data: maps with a known net are ranked and come first; unknown ones follow, unranked
  const W4 = fakeWorld(), mix = model(W4).evaluate({ job: "Fighter", level: 33, world: "windia", mesos: 1e6 }, { objective: "profit", now: NOW });
  const kn = mix.maps.filter((m) => m.mesos_hr.net != null).length;
  ok("unknown money: with some maps known, the known ones are ranked first and the rest are counted as insufficient evidence", mix.maps.every((m, i) => (i < kn) === (m.mesos_hr.net != null)) && mix.objective_status.insufficient_evidence === mix.maps.length - kn, [mix.objective_status, mix.maps.map((m) => [m.map_key, m.mesos_hr.net, m.rank.profit])]);
  ok("unknown money: balanced never treats an unknown net as zero", ["balanced", "custom"].every((mode) => { const x = model(W4).evaluate({ job: "Fighter", level: 33, world: "windia", mesos: 1e6 }, { objective: mode, now: NOW }); return x.maps.every((m) => m.mesos_hr.net != null || m.rank[mode] === null); }), null);
}

function inputs(W) {
  const table = { source: "made-up table for tests", levels: {} }; for (let L = 1; L < 101; L++) table.levels[L] = 20 * L * L;
  const M = model(W, { expTable: table }), base = { job: "Warrior", level: 22, world: "windia", mesos: 1000 };
  const cases = [["negative mesos", { mesos: -5 }, 25], ["mesos not a number", { mesos: "lots" }, 25], ["level 0", { level: 0 }, 25], ["level 12.5", { level: 12.5 }, 25], ["exp_pct 150", { exp_pct: 150 }, 25], ["exp_pct -5", { exp_pct: -5 }, 25],
    ["target below level", {}, 20], ["target equal to level", {}, 22], ["target 500", {}, 500], ["unknown job", { job: "Pirate King" }, 25], ["unknown world", { world: "bera" }, 25], ["infinite mesos", { mesos: Infinity }, 25]];
  for (const [label, x, target] of cases) {
    let p; try { p = M.plan(Object.assign({}, base, x), target, "fastest"); } catch (e) { p = { thrown: String(e).slice(0, 120) }; }
    ok(`inputs: ${label} is refused with a reason, not answered`, p.status === "invalid_input" && p.invalid.length > 0 && !p.steps, p.invalid || p.thrown || p.route_type);
  }
  ok("inputs: evaluate refuses an unknown objective", M.evaluate(base, { objective: "richest" }).status === "invalid_input", null);
  ok("inputs: a valid request is answered (status ok)", M.plan(base, 23, "fastest").status === "ok", null);
}

function bestRoute(W) {
  // the funded fastest route, checked against brute force over every map sequence on a short route
  const table = { source: "made-up table for tests", levels: {} }; for (let L = 1; L < 101; L++) table.levels[L] = 20 * L * L;
  const M = model(W, { expTable: table }), ch = { job: "Warrior", level: 22, world: "windia", now: NOW };
  for (const mesos of [1e6, null, 3000]) {
    const inf = M.plan(Object.assign({ mesos: 0 }, ch), 23, "fastest").infeasible, start = mesos != null ? mesos : ((inf && inf.minimum_funding) || 6000) * 2;
    const got = M.plan_best(Object.assign({ mesos: start }, ch), 25);
    // brute force: every sequence of maps with known money for levels 22, 23, 24; money cycle by cycle
    const per = [22, 23, 24].map((L) => M.evaluate(Object.assign({}, ch, { level: L, mesos: start }), { objective: "fastest", now: NOW }).maps.filter((m) => m.mesos_hr.net != null && m.supplies.cycle_cost != null));
    let bestH = Infinity;
    const walk = (i, prev, bal, h) => {
      if (i === 3) { if (h < bestH) bestH = h; return; }
      for (const m of per[i]) {
        const hrs = table.levels[22 + i] / m.exp_hr.sustainable, cyc = m.supplies.restock.cycle_hours || 1, fare = prev === m.map_key ? 0 : m.supplies.fares || 0;
        let b = bal - fare, t = 0, okk = b >= 0;
        while (okk && t < hrs - 1e-9) { const len = Math.min(cyc, hrs - t), buy = m.mesos_hr.total_cost * len; if (b < buy - 1e-6) { okk = false; break; } b += (m.mesos_hr.liquid - m.mesos_hr.total_cost) * len; t += len; }
        if (okk) walk(i + 1, m.map_key, b, h + hrs);
      }
    };
    walk(0, null, start, 0);
    ok(`best route: the funded fastest route equals brute force (start ${Math.round(start)} mesos)`, bestH === Infinity ? got.status === "infeasible" : got.status === "ok" && Math.abs(got.total_hours - bestH) < 0.002, { got: got.total_hours, brute: bestH, status: got.status, levels: got.levels });
    const g = M.plan(Object.assign({ mesos: start }, ch), 25, "fastest");
    ok(`best route: never slower than the greedy plan when greedy is fully funded (start ${Math.round(start)})`, g.route_type !== "executable" || got.total_hours <= g.total_hours + 0.002, [got.total_hours, g.total_hours, g.route_type]);
  }
  ok("best route: refuses without starting mesos or an EXP table", M.plan_best(ch, 25).status === "invalid_input" && model(W).plan_best(Object.assign({ mesos: 1000 }, ch), 25).status === "invalid_input", null);
}

// ---------------------------------------------------------------- 6. contract shape (docs/training/schema.md)
function contract(W, M) {
  const r = M.evaluate({ job: "Warrior", level: 22, world: "windia" }, { now: NOW });
  const need = { schema: "string", calc_version: "string", access_version: "string", data_as_of: "object", character: "object", objective: "string", eligibility: "object", maps: "object", not_ranked: "object", access_unconfirmed: "object", pareto: "object", assumptions: "object", advancement: "object", exp_to_next: "object", unavailable: "object" };
  const bad = Object.entries(need).filter(([k, t]) => typeof r[k] !== t);
  ok("contract: result has every documented top-level field", !bad.length, bad);
  ok("contract: schema id is clubfm.training.result/2", r.schema === "clubfm.training.result/2" && r.status === "ok", r.schema);
  const m = r.maps[0], mf = ["map_id", "map_key", "name", "region_id", "access", "exp_hr", "mesos_hr", "kill", "mobs", "drops", "start_capital", "why", "confidence", "confidence_notes", "provenance", "unavailable", "rank"];
  ok("contract: every map result has every documented field", r.maps.every((x) => mf.every((k) => k in x)), mf.filter((k) => !(k in m)));
  const mz = ["world", "meso_drops", "npc_sales", "market_firm", "gross", "liquid", "market_dependent", "rare_expected", "rare_share", "hp_cost", "mp_cost", "other_cost", "total_cost", "net", "net_expected", "net_counted_part", "income_coverage", "legacy_meso_not_counted", "potions"];
  ok("contract: mesos_hr has every documented field", r.maps.every((x) => mz.every((k) => k in x.mesos_hr)), mz.filter((k) => !(k in m.mesos_hr)));
  ok("contract: unavailable entries say which field and why", r.unavailable.concat(...r.maps.map((x) => x.unavailable)).every((u) => typeof u.field === "string" && typeof u.reason === "string"), null);
  ok("contract: missing monster data (a monster not in mobs.json) does not crash and is reported", (() => { const W2 = fakeWorld(); W2.mobs["Test Nobody"] = mob(99, 22, 450, 42); W2.maps["Boar Hill"].mobs.push(["Test Nobody", 4]); const r2 = model(W2).evaluate({ job: "Warrior", level: 22 }, { now: NOW }); const b = r2.maps.find((x) => x.map_key === "Boar Hill"); return b && b.unavailable.some((u) => u.field === "drops" || u.field === "mesos_hr.meso_drops"); })(), null);
}

// ---------------------------------------------------------------- 7. the real world (optional): whole roster, levels 1-100
function roster(W, label) {
  const M = TM.create({ world: W, skills: SKILLS, mobs: JSON.parse(fs.readFileSync(path.join(ROOT, "data", "mobs.json"), "utf8")), itemdb: JSON.parse(fs.readFileSync(path.join(ROOT, "data", "itemdb.json"), "utf8")), prices: {}, engine: CD, access: TA });
  let leaks = [], inacc = [], crashes = [], n = 0;
  const G = M.jobGraph(); let early = [];
  for (const job of Object.keys(CD.JOBS)) for (let L = 1; L < G[job].min_level; L++) { const r = M.evaluate({ job, level: L }); if (r.status !== "invalid_input" || r.code !== "invalid_advancement") early.push([job, L, r.status]); }
  ok(`${label}: a job below its first level (1st job under 10, 2nd job under 30) is refused as invalid_advancement`, !early.length, early.slice(0, 5));
  for (const job of Object.keys(CD.JOBS)) for (let L = G[job].min_level; L <= 100; L++) {
    for (const st of job === "Beginner" ? ["left", undefined, "on_island"] : [undefined, "on_island"]) {
      let r; try { r = M.evaluate({ job, level: L, island_status: st }); n++; } catch (e) { crashes.push([job, L, String(e).slice(0, 80)]); continue; }
      const isl = r.maps.filter((m) => onIsle(W.maps[m.map_key]));
      const wantIsland = job === "Beginner" && st === "on_island";
      if (wantIsland ? r.maps.some((m) => !onIsle(W.maps[m.map_key])) : isl.length) leaks.push([job, L, st, (wantIsland ? r.maps.map((m) => m.map_key) : isl.map((m) => m.map_key)).slice(0, 3)]);
      if (r.maps.some((m) => !m.access || m.access.status === "inaccessible" || m.access.status === "unknown")) inacc.push([job, L]);
    }
  }
  ok(`${label}: whole roster, levels 1-100: the model never crashes (${n} evaluations)`, !crashes.length, crashes.slice(0, 5));
  ok(`${label}: whole roster, levels 1-100: island maps only for a Beginner still on the island, never otherwise`, !leaks.length, leaks.slice(0, 5));
  ok(`${label}: whole roster, levels 1-100: no inaccessible or unknown-access map is ranked`, !inacc.length, inacc.slice(0, 5));
  const ev = TA.evidence(W);
  ok(`${label}: no portal, boat, cab or VIP route leads back to Maple Island`, !ev.ways_back_to_island.length, ev.ways_back_to_island);
  ok(`${label}: every 1st job instructor is off the island (so any job means the character has left)`, ev.first_job_instructors.length >= 4 && ev.first_job_instructors.every((x) => !onIsle(W.maps[x[1]])), ev.first_job_instructors);
}

// ---------------------------------------------------------------- 10. job advancement graph and route status (Dev Cycle 3)
// The test's own reading of Classic World's jobs, written out by hand (not read from the model): who can follow whom.
const CHILDREN = { Beginner: ["Warrior", "Magician", "Bowman", "Thief"], Warrior: ["Fighter", "Page", "Spearman"], Magician: ["Fire Poison Wizard", "Ice Lightning Wizard", "Cleric"],
  Bowman: ["Hunter", "Crossbowman"], Thief: ["Assassin", "Bandit"] };
const FIRST_LEVEL = (j) => j === "Beginner" ? 1 : CHILDREN.Beginner.includes(j) ? 10 : 30;
const parentOf = (j) => Object.keys(CHILDREN).find((p) => CHILDREN[p].includes(j)) || null;
function advancement(W) {
  const table = { source: "made-up table for tests", levels: {} }; for (let L = 1; L < 101; L++) table.levels[L] = 20 * L * L;
  const M = model(W, { expTable: table }), JOBS = Object.keys(CD.JOBS);
  // every from -> to pair: allowed exactly when the hand-written table says so, at the job's first level and later, never earlier
  let wrong = [], n = 0;
  for (const from of JOBS) for (const to of JOBS) {
    if (from === to) continue;
    const allowed = (CHILDREN[from] || []).includes(to), first = FIRST_LEVEL(to), start = Math.max(FIRST_LEVEL(from), first - 1);
    for (const at of [first - 1, first, first + 5]) {
      if (at < 1 || at < start) continue;
      const s = M.pathSchedule({ job: from, level: start, path: [{ job: to, level: at }] }, at + 2); n++;
      const want = allowed && at >= first, got = !s.bad.length && s.changes.length === 1 && s.changes[0].job === to && s.changes[0].level === at;
      if (want !== got) wrong.push([from, to, at, s.bad[0] || "accepted"]);
    }
  }
  ok(`advancement: every job change (${n} from-to-level cases) is allowed only from the right parent, at or after its first level`, !wrong.length, wrong.slice(0, 6));
  const G = M.jobGraph();
  ok("advancement: the graph's parents and first levels match the hand-written table for every job", JOBS.every((j) => G[j].parent === parentOf(j) && G[j].min_level === FIRST_LEVEL(j)), JOBS.map((j) => [j, G[j].parent, G[j].min_level]));
  ok("advancement: 2nd jobs carry their approved 2nd job quest (20000/20100/20200/20300)", ["Fighter", "Cleric", "Hunter", "Bandit"].map((j) => G[j].quest).join() === "20000,20100,20200,20300", ["Fighter", "Cleric", "Hunter", "Bandit"].map((j) => G[j].quest));
  // the reviewer's two cases (Dev Cycle 3, defect A)
  const big = { world: "windia", mesos: 999999, now: NOW };
  const a1 = M.plan(Object.assign({ job: "Warrior", level: 29, path: ["Warrior", "Cleric"] }, big), 31, "fastest");
  ok("advancement: a Warrior can't become a Cleric (plan refuses before calculating: invalid_advancement, no steps)", a1.status === "invalid_input" && a1.route_status === "invalid_advancement" && a1.executable === false && !a1.steps, a1);
  const a2 = M.plan(Object.assign({ job: "Beginner", level: 9, island_status: "left", path: ["Fighter"] }, big), 11, "fastest");
  ok("advancement: a Beginner can't become a Fighter at 10 (skips the 1st job): invalid_advancement", a2.status === "invalid_input" && a2.route_status === "invalid_advancement" && !a2.steps, a2);
  const a3 = M.plan_best(Object.assign({ job: "Warrior", level: 29, path: ["Warrior", "Cleric"] }, big), 31);
  ok("advancement: plan_best refuses the same impossible change", a3.status === "invalid_input" && a3.route_status === "invalid_advancement", a3);
  const a4 = M.plan(Object.assign({ job: "Fighter", level: 20 }, big), 22, "fastest");
  ok("advancement: a level 20 Fighter (2nd job before 30) is refused", a4.route_status === "invalid_advancement", a4);
  const a5 = M.plan(Object.assign({ job: "Beginner", level: 9, island_status: "left", path: [{ job: "Warrior", level: 9 }] }, big), 11, "fastest");
  ok("advancement: a 1st job at level 9 is refused (it opens at 10)", a5.route_status === "invalid_advancement", a5.invalid);
  const a6 = M.plan(Object.assign({ job: "Warrior", level: 25, path: [{ job: "Fighter", level: 35 }, { job: "Warrior", level: 36 }] }, big), 37, "fastest");
  const a7 = M.plan(Object.assign({ job: "Warrior", level: 25, path: ["Beginner"] }, big), 27, "fastest");
  const a8 = M.plan(Object.assign({ job: "Fighter", level: 35, path: ["Fighter", "Warrior"] }, big), 37, "fastest"), a9 = M.plan(Object.assign({ job: "Fighter", level: 35, path: ["Warrior", "Fighter"] }, big), 37, "fastest");
  ok("advancement: a shuffled path ([Fighter, Warrior] for a Fighter) is refused; the ordered one is accepted", a8.route_status === "invalid_advancement" && a9.status === "ok", [a8.invalid, a9.route_status]);
  ok("advancement: going back to an earlier job is refused (Fighter -> Warrior, Warrior -> Beginner)", a6.route_status === "invalid_advancement" && a7.route_status === "invalid_advancement", [a6.invalid, a7.invalid]);
  // the valid ways still work: the right advancement, a later one, and staying a Beginner
  const v1 = M.plan(Object.assign({ job: "Warrior", level: 29, path: ["Warrior", "Fighter"] }, big), 31, "fastest");
  ok("advancement: Warrior -> Fighter at 30 is accepted, and the route is conditional on the advancement", v1.status === "ok" && v1.steps.some((s) => s.job === "Fighter" && s.from === 30) && v1.route_status !== "executable" && v1.conditions.some((c) => c.kind === "advancement" && c.level === 30), [v1.route_status, v1.conditions]);
  const v2 = M.plan(Object.assign({ job: "Beginner", level: 9, island_status: "left", path: [{ job: "Warrior", level: 12 }] }, big), 14, "fastest");
  ok("advancement: a delayed advancement (Warrior at 12) is accepted and happens at 12", v2.status === "ok" && v2.steps.every((s) => s.job === (s.from >= 12 ? "Warrior" : "Beginner") || s.levels.every((l) => l.job === (l.level >= 12 ? "Warrior" : "Beginner"))) && v2.job_changes[0].level === 12, v2.steps.map((s) => [s.from, s.job]));
  const v3 = M.plan(Object.assign({ job: "Beginner", level: 9, island_status: "left" }, big), 16, "fastest");
  ok("advancement: a Beginner may stay a Beginner past 10 (no job change, and the plan says so)", v3.status === "ok" && v3.steps.every((s) => s.job === "Beginner") && v3.advancement.some((w) => /stays a Beginner/.test(w)), [v3.route_status, v3.advancement]);
  const v4 = M.plan(Object.assign({ job: "Beginner", level: 8, island_status: "left", path: ["Warrior", "Fighter"] }, big), 32, "fastest");
  ok("advancement: a full path Beginner -> Warrior (10) -> Fighter (30) changes jobs at 10 and 30", v4.status === "ok" && v4.job_changes.map((c) => c.job + "@" + c.level).join() === "Warrior@10,Fighter@30", v4.job_changes);
  ok("advancement: evaluate refuses a job below its first level (Cleric 25, Thief 9)", ["Cleric:25", "Thief:9"].every((k) => { const [j, l] = k.split(":"); const r = M.evaluate({ job: j, level: +l }); return r.status === "invalid_input" && r.code === "invalid_advancement"; }), null);
}
function routeStatus(W) {
  const table = { source: "made-up table for tests", levels: {} }; for (let L = 1; L < 101; L++) table.levels[L] = 20 * L * L;
  const M = model(W, { expTable: table }), big = { world: "windia", mesos: 999999, now: NOW };
  // defect B: no map for the level, and a level above the cap, must never be executable
  let hole = null; for (let L = 60; L < 100 && hole == null; L++) if (!M.evaluate(Object.assign({ job: "Fighter", level: L }, big), { now: NOW }).maps.length) hole = L;
  const b1 = M.plan(Object.assign({ job: "Fighter", level: hole }, big), hole + 2, "fastest");
  ok("route: a level with no eligible map stops the route (no_eligible_location), never executable", b1.route_status === "no_eligible_location" && b1.executable === false && b1.route_type !== "executable" && b1.stopped_at.level === hole && b1.total_hours === null && b1.end_mesos === null, [hole, b1.route_status, b1.route_type]);
  const b2 = M.plan(Object.assign({ job: "Fighter", level: 150 }, big), 152, "fastest");
  ok("route: a level above the cap of 100 is unsupported_level, never executable", b2.route_status === "unsupported_level" && b2.executable === false && b2.route_type === "not_executable", [b2.route_status, b2.route_type]);
  const b3 = M.plan_best(Object.assign({ job: "Fighter", level: hole }, big), hole + 2), b4 = M.plan_best(Object.assign({ job: "Fighter", level: 150 }, big), 152);
  ok("route: plan_best gives the same two statuses and no route", b3.route_status === "no_eligible_location" && b4.route_status === "unsupported_level" && !b3.levels && !b4.levels, [b3.route_status, b4.route_status]);
  ok("route: evaluate above the cap is unsupported_level with no maps", M.evaluate({ job: "Fighter", level: 101 }).status === "unsupported_level", null);
  // the supported part is kept: a route that runs into the cap keeps its dependable levels and their hours
  const b5 = M.plan(Object.assign({ job: "Beginner", level: 20, island_status: "left" }, big), 25, "fastest");
  const cut = { source: "made-up table, level 23 missing", levels: Object.assign({}, table.levels) }; delete cut.levels[23];
  const Mc = model(W, { expTable: cut }), b6 = Mc.plan(Object.assign({ job: "Beginner", level: 20, island_status: "left" }, big), 25, "fastest");
  const depL = b6.steps.flatMap((s) => s.levels).filter((l) => l.dependable).map((l) => l.level), sumH = b6.steps.flatMap((s) => s.levels).filter((l) => l.dependable).reduce((a, l) => a + l.hours, 0);
  ok("route: a missing EXP requirement mid-route stops there (insufficient_game_data); levels before it stay dependable with their hours", b6.route_status === "insufficient_game_data" && b6.stopped_at.level === 23 && b6.dependable_to === 23 && depL.join() === "20,21,22" && Math.abs(b6.dependable_hours - sumH) < 0.01 && b6.total_hours === null && b6.end_mesos === null, [b6.route_status, b6.stopped_at, depL, b6.dependable_hours]);
  ok("route: after the stop, levels are illustration only: no money, marked not dependable", b6.steps.flatMap((s) => s.levels).filter((l) => l.level >= 23).every((l) => !l.dependable && l.illustrative && l.mesos_at_end === null), b6.steps.map((s) => [s.from, s.dependable, s.mesos_at_end]));
  ok("route: the same route with the full table is complete (not stopped)", b5.stopped_at === null && b5.total_hours != null, [b5.route_status, b5.stopped_at]);
  const f0 = M.plan({ job: "Warrior", level: 22, world: "windia", mesos: 0, now: NOW }, 24, "profit");
  ok("route: 0 mesos with supplies to buy is insufficient_funds (legacy route_type illustrative_after_infeasible)", f0.route_status === "insufficient_funds" && f0.route_type === "illustrative_after_infeasible" && f0.executable === false && f0.stopped_at.level === 22, [f0.route_status, f0.route_type]);
  const u0 = M.plan({ job: "Warrior", level: 22, world: "windia", now: NOW }, 24, "fastest");
  ok("route: no starting mesos is illustrative (money not checked), not executable", u0.route_status === "illustrative" && u0.executable === false && u0.end_mesos === null, [u0.route_status, u0.route_type]);
  // the rule itself, over a sweep: executable means complete, dependable, money known and nothing conditional
  let bad = [], seen = {}, n = 0;
  for (const job of ["Beginner", "Warrior", "Fighter", "Magician", "Cleric", "Thief", "Assassin", "Bowman", "Hunter"]) for (const L of [1, 8, 9, 10, 15, 22, 29, 30, 34, 45, 52, 60, 75, 99, 100, 120]) for (const mesos of [null, 0, 5000, 999999]) for (const isl of ["left", "on_island"]) {
    if (job !== "Beginner" && isl === "on_island") continue;
    let p; try { p = M.plan({ job, level: L, world: "windia", mesos, island_status: isl, now: NOW }, Math.min(L + 3, 200), "fastest"); } catch (e) { bad.push([job, L, "threw", String(e).slice(0, 80)]); continue; }
    n++; seen[p.route_status] = (seen[p.route_status] || 0) + 1;
    if (p.status !== "ok" && p.status !== "invalid_input") bad.push([job, L, p.status]);
    if (p.route_status === "executable" && (p.stopped_at || p.total_hours == null || p.end_mesos == null || p.conditions.length || p.steps.some((s) => !s.dependable || !s.map_key))) bad.push([job, L, mesos, "executable but incomplete"]);
    if (p.route_type === "executable" && !["executable", "conditional"].includes(p.route_status)) bad.push([job, L, mesos, "legacy executable on a blocked route", p.route_status]);
    if (p.stopped_at && (p.total_hours != null || p.end_mesos != null)) bad.push([job, L, mesos, "totals after a stop"]);
    if (!M.ROUTE_STATUSES.includes(p.route_status)) bad.push([job, L, "unknown status", p.route_status]);
  }
  ok(`route: over ${n} plans, "executable" only ever means complete, dependable, money known, no conditions; no totals after a stop (${JSON.stringify(seen)})`, !bad.length, bad.slice(0, 6));
}

// ---------------------------------------------------------------- 11. Dev Cycle 4: the EXP table and the reported-meso basis
function cycle4(W, M) {
  const TX = require(process.env.EXPT ? path.resolve(process.env.EXPT) : path.join(ROOT, "assets", "train-exp.js"));
  // values published on three public tables (read Dec 18 2026), written out here by hand, not computed
  const PUB = { 1: 15, 5: 135, 6: 372, 9: 1242, 10: 1716, 29: 83720, 30: 95700, 50: 709716, 51: 748608, 52: 789631, 70: 2062925, 88: 5389449, 89: 5684790, 90: 11938059, 99: 9482161548 };
  const bad = Object.keys(PUB).filter((k) => TX.levels[k] !== PUB[k]).map((k) => [k, TX.levels[k], PUB[k]]);
  ok("exp table: the band rules give the published value at every checked level, across all four bands", !bad.length, bad);
  const lv = Object.keys(TX.levels).map(Number);
  ok("exp table: levels 1-99, each a whole number above the last", lv.length === 99 && lv.every((L) => Number.isInteger(TX.levels[L]) && (L === 1 || TX.levels[L] > TX.levels[L - 1])), null);
  ok("exp table: every band is labelled provisional (single lineage, not yet confirmed), and 90-99 unverified", JSON.stringify(TX.status) === JSON.stringify({ "1-5": "PROVISIONAL", "6-50": "PROVISIONAL", "51-89": "PROVISIONAL", "90-99": "PROVISIONAL_UNVERIFIED" }) && /not yet confirmed/.test(TX.source), TX.status);
  const MX = model(W, { expTable: TX });
  const p = MX.plan({ job: "Warrior", level: 20, island_status: "left", world: "windia", mesos: 1e6 }, 21, "fastest");
  const s0 = p.steps && p.steps[0], rate = s0 && s0.exp_hr_range && s0.exp_hr_range[0];
  ok("exp table: a funded one-level plan now has hours, equal to the table's EXP over the step's EXP an hour", p.status === "ok" && typeof p.total_hours === "number" && rate > 0 && Math.abs(p.total_hours - TX.levels[20] / rate) / p.total_hours < 0.01, [p.route_status, p.total_hours, rate]);
  const p0 = model(W).plan({ job: "Warrior", level: 20, island_status: "left", world: "windia", mesos: 1e6 }, 21, "fastest");
  ok("exp table: without it the same plan still has no hours (the table is opt-in, nothing guessed)", p0.total_hours === null, p0.total_hours);
  // reported meso drops: a separate basis; "net" keeps its measured-only meaning
  const W2 = JSON.parse(JSON.stringify(W)), names = Object.keys(W2.mobs);
  const M2 = model(W2), r = M2.evaluate({ job: "Warrior", level: 20, world: "windia" }, { objective: "fastest" });
  r.maps = r.maps.concat(M2.evaluate({ job: "Magician", level: 34, world: "windia" }, { objective: "fastest" }).maps);   // a mage reaches the drop-less Wisp map
  const wr = r.maps.map((m) => m.mesos_hr.with_reported);
  ok("reported meso: every map carries a with_reported basis, labelled REPORTED", r.maps.length > 0 && wr.every((x) => x && /REPORTED/.test(x.basis)), wr.slice(0, 2));
  ok("reported meso: with_reported.net is never stated where measured net is unknown unless the reported drops reach the coverage bar (income too)", r.maps.every((m) => { const x = m.mesos_hr.with_reported, bar = M2.ASSUME.min_income_coverage; return (x.net == null && x.liquid == null) || (x.meso_coverage >= bar && m.mesos_hr.drop_coverage >= bar); }), r.maps.map((m) => [m.map_key, m.mesos_hr.with_reported.liquid, m.mesos_hr.drop_coverage]));
  const lup = M2.evaluate({ job: "Warrior", level: 33, world: "windia" }, { objective: "fastest" }).maps.find((m) => m.map_key === "Lupin Wood");
  ok("reported meso: a map whose meso drops are only player-reported gets income on the REPORTED basis, measured income stays unknown", !!lup && lup.mesos_hr.liquid == null && lup.mesos_hr.with_reported.liquid > 0 && lup.mesos_hr.with_reported.reported_share_of_liquid > 0, lup && [lup.mesos_hr.liquid, lup.mesos_hr.with_reported]);
  // measured net must not move when the player-reported meso drops are removed altogether (thread 02's fault: net + reported)
  const MOBS_NOREP = JSON.parse(JSON.stringify(MOBS)); Object.keys(MOBS_NOREP).forEach((k) => { const z = MOBS_NOREP[k][5]; if (z && z[3] !== "wiki") MOBS_NOREP[k][5] = 0; });
  // a map mixing measured and reported meso drops, so the measured basis is complete and the reported part could leak in
  const W3 = JSON.parse(JSON.stringify(W2)); W3.maps["Lupin Wood"].mobs = [["Test Lupin", 6], ["Test Boar", 10]];
  const Mr = model(W3), Mnr = model(W3, { mobs: MOBS_NOREP }), cmp = [];
  [["Warrior", 20], ["Warrior", 33], ["Magician", 34], ["Assassin", 33]].forEach(([job, L]) => {
    const a = Mr.evaluate({ job, level: L, world: "windia" }, { objective: "fastest" }).maps, b = Mnr.evaluate({ job, level: L, world: "windia" }, { objective: "fastest" }).maps;
    a.forEach((m) => { const o = b.find((x) => x.map_key === m.map_key); if (o) cmp.push([job, L, m.map_key, m.mesos_hr.net, o.mesos_hr.net, m.mesos_hr.liquid, o.mesos_hr.liquid, m.mesos_hr.legacy_meso_not_counted]); });
  });
  ok("reported meso: measured net and income are identical with and without the reported meso drops (net stays measured-only)", cmp.some((x) => x[7] > 0 && x[5] != null) && cmp.every((x) => x[3] === x[4] && x[5] === x[6]), cmp.filter((x) => x[3] !== x[4] || x[5] !== x[6]).slice(0, 4));
  ok("reported meso: adds_net is true exactly when the reported basis states a net the measured basis can't", r.maps.concat(lup ? [lup] : []).every((m) => m.mesos_hr.with_reported.adds_net === (m.mesos_hr.net == null && m.mesos_hr.with_reported.net != null)) && !!lup && lup.mesos_hr.with_reported.adds_net === (lup.mesos_hr.with_reported.net != null), lup && lup.mesos_hr.with_reported);
}

const W = fakeWorld(), M = model(W);
eligibility(W, M); money(W, M); combat(W, M); ranking(W, M); planner(W); funding(W); unknownMoney(W); inputs(W); bestRoute(W); contract(W, M); advancement(W); routeStatus(W); cycle4(W, M);
const live = process.argv[2]; if (live) roster(JSON.parse(fs.readFileSync(live, "utf8")), "live world");
else console.log("\nSKIPPED 6 live-world checks: pass a world.json (node tests/training-model.cjs <world.json>) to run them");
console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
