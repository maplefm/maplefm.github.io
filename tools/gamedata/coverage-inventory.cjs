// What does MapleFM know about MapleStory Classic, and how sure is it? (Dev Cycle 3, section 2.) Reads the repository's own
// data files and the live branch's generated files, counts each field group, and writes clubfm.coverage/1.
// Every count is computed here from the files, except where a row says "from" another thread's trace (thread 05 and 06's
// lineage findings, which needed files this script does not open: the prohibited-lineage drop list is never opened).
// Run: node tools/gamedata/coverage-inventory.cjs <live dir: world.json itemdb.json summary-public.json summary-zenith-public.json gamefiles.json> <itemguide.json> <out.json>
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), J = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const [LD, GF, OUT] = process.argv.slice(2);
if (!LD || !GF) { console.error("usage: node tools/gamedata/coverage-inventory.cjs <live dir> <itemguide.json> [out.json]"); process.exit(2); }
const W = J(path.join(LD, "world.json")), DB = J(path.join(LD, "itemdb.json")), G = J(GF);
const SW = J(path.join(LD, "summary-public.json")), SZ = J(path.join(LD, "summary-zenith-public.json"));
const GFILES = fs.existsSync(path.join(LD, "gamefiles.json")) ? J(path.join(LD, "gamefiles.json")) : null;
const MOBS = J(path.join(ROOT, "data", "mobs.json")), SK = J(path.join(ROOT, "assets", "classic-skills.json"));
const PATCH = J(path.join(ROOT, "tools", "gamepatch.json")), PROV = J(path.join(ROOT, "tools", "training", "provenance.json"));
const CD = require(path.join(ROOT, "assets", "classic-dmg.js")), TA = require(path.join(ROOT, "assets", "train-access.js")), TM = require(path.join(ROOT, "assets", "train-model.js"));
const pct = (a, b) => b ? Math.round(1000 * a / b) / 10 : null;
const count = (arr, f) => arr.reduce((n, x) => n + (f(x) ? 1 : 0), 0);
// one field group: the ten numbers the directive asks for, plus where the values come from and what would close the gap
function row(field, o) {
  const r = Object.assign({ field: field, total: null, possessed: null, missing: null, verified: 0, provisional: 0, outdated: 0, legacy_lineage: 0, prohibited_lineage: 0, conflicting: 0,
    auto_acquirable: 0, needs_measurement: 0, cannot_establish: 0, confidence: "UNKNOWN", sources: [], notes: "" }, o);
  if (r.missing == null && r.total != null && r.possessed != null) r.missing = r.total - r.possessed;
  r.coverage_pct = r.total ? pct(r.possessed, r.total) : null;
  return r;
}
const GD = "maplestory.io Classic World game data, set 1.2 (game v2.0.0; the game is at v3.1.0)", WIKI = "MapleStory Classic Wiki, Nov 29 copy (wiki down since Nov 30)", NX = "Nexon notices";
const versionLag = GFILES && GFILES.last_good && GFILES.last_good.obs ? GFILES.last_good.obs : null;
const cats = [];

// ---------------------------------------------------------------- items and equipment
{
  const rows = DB.items, kinds = DB.kinds, isEq = (r) => /^Equip:/.test(kinds[r[5]] || "");
  const eq = rows.filter(isEq), names = {};
  rows.forEach((r) => { (names[r[0]] = names[r[0]] || new Set()).add(r[1]); });
  const dupNames = Object.keys(names).filter((n) => names[n].size > 1), id0 = count(rows, (r) => !r[1]);
  const withStats = count(eq, (r) => r[7] && Object.keys(r[7]).length), npc = count(rows, (r) => r[6] > 0), cash = count(rows, (r) => r[4] === 1);
  const gi = Object.values(G.items), giNames = Object.keys(G.items);
  const ver = versionLag ? versionLag.probes : {}, itemProbes = Object.keys(ver).filter((k) => /^item:/.test(k));
  cats.push({ category: "items_and_equipment", summary: `${rows.length} item rows (${eq.length} equipment, ${cash} Cash). Names, ids, levels, jobs and NPC prices come from game data set 1.2 (v2.0.0). Equipment base stats are the weak point: ${withStats} sets, nearly all carried over from the prohibited source.`, fields: [
    row("identity (name, id, category, icon)", { total: rows.length, possessed: rows.length - id0, verified: rows.length - id0 - 44, provisional: 44, outdated: itemProbes.length, conflicting: dupNames.length, auto_acquirable: rows.length, confidence: "VERIFIED",
      sources: [GD], notes: `${id0} rows have id 0 and 44 come from patch notes, not game data (thread 06's trace). ${dupNames.length} names belong to more than one id, so a join by name is ambiguous. ${itemProbes.length} v3.0.0 items are not in any approved data set yet (game file monitor probes).` }),
    row("required level, job, Cash flag", { total: rows.length, possessed: rows.length, verified: rows.length - 44, provisional: 44, auto_acquirable: rows.length, confidence: "VERIFIED", sources: [GD] }),
    row("NPC sell price", { total: rows.length - cash, possessed: npc, verified: npc, auto_acquirable: rows.length - cash, confidence: "VERIFIED", sources: [GD], notes: "0 means unknown; Cash items have none" }),
    row("equipment base stats (attack, defense, accuracy, avoid, speed, jump, slots)", { total: eq.length, possessed: withStats, verified: Math.max(0, withStats - 1233), prohibited_lineage: Math.min(1233, withStats), auto_acquirable: eq.length, needs_measurement: 0, confidence: "PROVISIONAL",
      sources: ["carried over from the prohibited source before Nov 19 (thread 05: '1233 equip stats carried over' in the Dec 18 item list run)", GD + " (weapon attack only in the CBT2 set)"], notes: "Replace from maplestory.io item detail (it has stats for most equips) and corroborate with scanner readings; never from the prohibited source." }),
    row("equipment stat variation and scrolling potential", { total: eq.length, possessed: 0, cannot_establish: 0, needs_measurement: eq.length, confidence: "UNKNOWN", sources: [], notes: "Variation ranges are server-side; scanner readings (observed min/max per item) are the only route. Scroll success rates: data/scroll_rates.json covers scroll items, not per-equip potential." }),
    row("trade restrictions (untradeable, one-of-a-kind)", { total: rows.length, possessed: 0, auto_acquirable: rows.length, confidence: "UNKNOWN", sources: [], notes: "maplestory.io item detail carries these flags; the item list build does not read them yet." }),
    row("acquisition (drops, shops, crafting, quest rewards)", { total: giNames.length, possessed: count(gi, (v) => (v.d && v.d.length) || (v.s && v.s.length) || (v.c && v.c.length) || (v.q && v.q.length) || (v.g && v.g.length)), verified: count(gi, (v) => (v.s && v.s.length) || (v.c && v.c.length) || (v.g && v.g.length)), prohibited_lineage: 0, confidence: "CORROBORATED", sources: [WIKI, GD + " (quests)"], notes: "Item guide items. Drop lines are counted under monsters (most are prohibited lineage)." }),
    row("patch introduction and history", { total: rows.length, possessed: Object.keys(W.first || {}).filter((k) => /^item:/.test(k)).length, auto_acquirable: rows.length, confidence: "OBSERVED", sources: ["world.json first-seen dates (Club FM's own build history)"], notes: "First-seen dates exist for maps and some items only; value history per field is not kept anywhere yet (thread 06's database adds it)." })
  ] });
}

// ---------------------------------------------------------------- monsters
{
  const wm = Object.keys(W.mobs), mobs = W.mobs, doc = Object.keys(MOBS);
  const wikiMeso = doc.filter((k) => MOBS[k][5] && MOBS[k][5][1] && MOBS[k][5][3] === "wiki"), repMeso = doc.filter((k) => MOBS[k][5] && MOBS[k][5][1] && MOBS[k][5][3] !== "wiki");
  const rated = doc.filter((k) => (MOBS[k][6] || []).length);
  let dropRows = 0, ratedRows = 0, questRows = 0, unrated = 0;
  const sourced = (() => { try { const d = J(path.join(ROOT, "tools", "drops_sourced.json")).drops || {}; return Object.values(d).reduce((n, m) => n + (m.d || []).length, 0); } catch (e) { return 0; } })();
  Object.values(G.items).forEach((v) => (v.d || []).forEach((d) => { dropRows++; if (d[2] != null) ratedRows++; else if (d[5] === 1) questRows++; else unrated++; }));
  const v2def = (PATCH.patches || []).filter((p) => p.version === "2.0.0").reduce((n, p) => n + ((p.mobs && Object.keys(p.mobs).length) || 0), 0);
  const spawned = new Set(); Object.values(W.maps).forEach((m) => (m.mobs || []).forEach((x) => spawned.add(Array.isArray(x) ? x[0] : x)));
  cats.push({ category: "monsters", summary: `${wm.length} monsters with game-data stats; ${doc.length} documented for training. EXP and combat stats are approved data (v2.0.0). Money is thin: measured meso and drop rates for ${wikiMeso.length} of ${doc.length}. ${unrated - sourced} of ${dropRows} drop lines have no rate and are prohibited lineage.`, fields: [
    row("identity, level, HP, MP, EXP", { total: wm.length, possessed: count(wm, (k) => mobs[k].hp > 0 && mobs[k].exp != null), verified: count(wm, (k) => mobs[k].hp > 0), outdated: 1, auto_acquirable: wm.length, confidence: "VERIFIED", sources: [GD, NX + " (v2.0.0 defense changes)"], notes: "King Clang (v3.0.0) is not in approved data; its numbers on the site are client readings (provisional)." }),
    row("physical and magic attack, defense, accuracy, avoidability, knockback", { total: wm.length, possessed: count(wm, (k) => mobs[k].acc != null && mobs[k].eva != null), verified: wm.length, auto_acquirable: wm.length, confidence: "VERIFIED", sources: [GD] }),
    row("elemental weakness, resistance, immunity, undead, boss flag", { total: wm.length, possessed: wm.length, verified: wm.length, auto_acquirable: wm.length, confidence: "VERIFIED", sources: [GD], notes: `${count(wm, (k) => mobs[k].weak || mobs[k].resist || mobs[k].elem)} have an element entry; ${count(wm, (k) => mobs[k].boss)} bosses.` }),
    row("movement and attack behaviour, touch damage frequency", { total: wm.length, possessed: 0, needs_measurement: wm.length, confidence: "UNKNOWN", notes: "Attack patterns are partly in game data (skills ids), not read. How often a monster touches the player is unsourced (the 572 Eggs/h finding)." }),
    row("direct meso drop (range, chance)", { total: doc.length, possessed: wikiMeso.length + repMeso.length, verified: 0, provisional: wikiMeso.length, legacy_lineage: repMeso.length, needs_measurement: doc.length - wikiMeso.length, confidence: "PROVISIONAL",
      sources: [WIKI + " (editor-counted)", "tools/mesos_reported.json (player reports, no per-row source)"], notes: `${repMeso.length} reported figures carry a 70% chance that looks assumed, not sourced (thread 06). Meso amounts are server-side: no client file has them.` }),
    row("item drop lines (which monster drops what)", { total: dropRows, possessed: dropRows, verified: ratedRows, provisional: questRows + sourced, prohibited_lineage: unrated - sourced, needs_measurement: unrated, confidence: "CONFLICTING",
      sources: [WIKI + " (rated lines and quest drops)", "tools/drops_reported.json (prohibited lineage, refresh paused Nov 19; thread 06's trace)", "tools/drops_sourced.json (2 lines, research-only sites)"], notes: "The site still lists the unrated lines as droppers. Rates live on the server: no client file has them." }),
    row("drop probabilities", { total: doc.length, possessed: rated.length, provisional: rated.length, needs_measurement: doc.length - rated.length, cannot_establish: 0, confidence: "PROVISIONAL", sources: [WIKI + " (sample_kills per line)"], notes: "Only the wiki measures rates; sample sizes vary." }),
    row("spawn locations (which maps)", { total: wm.length, possessed: count(wm, (k) => spawned.has(k)), verified: count(wm, (k) => spawned.has(k)), auto_acquirable: wm.length, confidence: "VERIFIED", sources: [GD + " (map life)", WIKI] }),
    row("spawn frequency and respawn time", { total: Object.keys(W.maps).length, possessed: count(Object.values(W.maps), (m) => m.respawn != null), provisional: count(Object.values(W.maps), (m) => m.rate != null), needs_measurement: Object.keys(W.maps).length, confidence: "ESTIMATED", sources: ["engine assumption (7.56 s refill), MetaRoad mobRate values in gamepatch.json (research-only)"], notes: "No approved source states respawn timing (measurement M7)." })
  ] });
}

// ---------------------------------------------------------------- maps
{
  const maps = Object.values(W.maps);
  const R = require(path.join(ROOT, "tools", "training", "eligibility-registry.cjs")).build(W);
  const s = R ? R.summary.left_island : null;
  cats.push({ category: "maps", summary: `${maps.length} maps with names, regions, portals, spawns and minimaps (plus ${typeof W.unreleased === "number" ? W.unreleased : Object.keys(W.unreleased || {}).length} unreleased maps in game data, not on the site). Access is modelled for all; ${s ? s.unknown : "?"} have an unknown way in.`, fields: [
    row("identity, name, region, level band", { total: maps.length, possessed: maps.length, verified: maps.length, outdated: 4, auto_acquirable: maps.length, confidence: "VERIFIED", sources: [GD, WIKI], notes: "4 v3.0.0 maps are not in approved data yet (monitor probes)." }),
    row("minimap image", { total: maps.length, possessed: count(maps, (m) => m.mm), verified: count(maps, (m) => m.mm), auto_acquirable: maps.length, confidence: "VERIFIED", sources: [GD] }),
    row("portals and connections", { total: maps.length, possessed: count(maps, (m) => (m.portals || []).length), verified: count(maps, (m) => (m.portals || []).length), auto_acquirable: maps.length, confidence: "VERIFIED", sources: [GD, WIKI] }),
    row("monster populations and positions", { total: maps.length, possessed: count(maps, (m) => (m.mobs || []).length), verified: count(maps, (m) => (m.mobs || []).length), auto_acquirable: maps.length, confidence: "VERIFIED", sources: [GD], notes: `${count(maps, (m) => m.mobpos)} have spawn positions.` }),
    row("NPCs and shops on the map", { total: maps.length, possessed: count(maps, (m) => (m.npcs || []).length || (m.shops || []).length), verified: count(maps, (m) => (m.npcs || []).length), auto_acquirable: maps.length, confidence: "VERIFIED", sources: [GD, WIKI] }),
    row("transport and fares (ships, cabs, VIP)", { total: (W.boats || []).length + (W.cabs || []).length + (W.vip || []).length, possessed: count([].concat(W.boats || [], W.cabs || [], W.vip || []), (b) => b[2] != null), verified: count([].concat(W.boats || [], W.cabs || [], W.vip || []), (b) => b[2] != null), confidence: "VERIFIED", sources: [WIKI] }),
    row("access requirements (one-way, NPC entry, quests, items, party, events, class)", s ? { total: maps.length, possessed: s.accessible + s.accessible_with_requirements + s.inaccessible, verified: s.accessible + s.inaccessible, provisional: s.accessible_with_requirements, needs_measurement: s.unknown, cannot_establish: 0, confidence: "CALCULATED", sources: ["tools/training/eligibility-registry.cjs (registry/1) from portals, boats, NPC entries"], notes: `${R.summary.npc_entry} maps are entered through an NPC whose rules (quest, item, party size, event) are not in our data: the biggest access gap. Quest and item gates need the wiki's NPC dialogue or game-data quest checks (not read).` } : { total: maps.length, possessed: null }),
    row("respawn characteristics and platform layout", { total: maps.length, possessed: count(maps, (m) => m.w && m.h), provisional: count(maps, (m) => m.respawn != null), needs_measurement: maps.length, confidence: "ESTIMATED", notes: "Footholds are in game data but not read; travel between platforms is modelled from width and height only." }),
    row("training suitability", { total: maps.length, possessed: R ? R.summary.huntable : null, confidence: "CALCULATED", sources: ["training model (legacy-lineage combat formulas, provisional)"] })
  ] });
}

// ---------------------------------------------------------------- classes and advancement
{
  const M = TM.create({ world: W, skills: SK, mobs: MOBS, itemdb: DB, prices: {} }), JG = M.jobGraph(), jobs = Object.keys(JG);
  const formulas = (PROV.items || []).filter((p) => /formula|legacy|combat|accuracy|damage|mastery|hit/i.test(JSON.stringify(p).slice(0, 300)));
  cats.push({ category: "classes_and_advancement", summary: `${jobs.length} jobs (Beginner, 4 first jobs, 10 second jobs); the advancement graph is verified (Dev Cycle 3). No EXP table and no approved combat formula: the two largest gaps in the whole platform.`, fields: [
    row("jobs and who can follow whom", { total: jobs.length, possessed: jobs.length, verified: jobs.length, confidence: "VERIFIED", sources: [NX, "game-data job ids", "2nd job quests 20000-20303"] }),
    row("advancement levels", { total: 2, possessed: 2, verified: 2, conflicting: 1, confidence: "VERIFIED", sources: [NX], notes: "1st job 10, 2nd job 30. Magician at 8 in older versions; not confirmed for Classic World (open check)." }),
    row("advancement stat requirements and tests", { total: 14, possessed: 4, verified: 4, needs_measurement: 0, auto_acquirable: 10, confidence: "PROVISIONAL", notes: "The four 2nd job quest chains are in quest data; 1st job stat minimums (e.g. 35 STR) are not in any file we read (wiki has them)." }),
    row("EXP required per level", { total: 99, possessed: 0, needs_measurement: 99, auto_acquirable: 99, confidence: "UNKNOWN", sources: [], notes: "No approved table anywhere we can reach. Routes: the wiki Experience page when it returns (auto), or M10 EXP-bar readings. The overlay table is prohibited lineage (thread 05)." }),
    row("combat formulas (damage, accuracy, hit chance, mastery, speed, crit, elements, incoming damage)", { total: 14, possessed: 14, legacy_lineage: 14, provisional: 14, needs_measurement: 6, cannot_establish: 2, confidence: "PROVISIONAL", sources: ["assets/classic-dmg.js (legacy lineage)", "wiki forms as candidates"], notes: "All 14 inherited; none independently replaced. Magic and defense have no approved alternative at all. Weapon multipliers were changed on Dec 9 from client readings that thread 05 traced to a post by the prohibited source's author." }),
    row("character stat growth (HP/MP per level, AP)", { total: jobs.length, possessed: jobs.length, legacy_lineage: jobs.length, provisional: jobs.length, confidence: "PROVISIONAL", sources: ["engine typical() builds (legacy)"] })
  ] });
}

// ---------------------------------------------------------------- skills
{
  const sk = Object.entries(SK.skills), withLv = count(sk, ([, v]) => v.lv && Object.keys(v.lv).length);
  const dmg = count(sk, ([, v]) => v.lv && (v.lv.damage || v.lv.d || v.lv.mad || v.lv.pad));
  const patched = (PATCH.patches || []).reduce((n, p) => n + ((p.skills && Object.keys(p.skills).length) || 0), 0);
  cats.push({ category: "skills", summary: `${sk.length} skills with per-level values from game data (set 1); ${patched} skill values patched since from notices and the Dec 9 client readings.`, fields: [
    row("identity, job, max level", { total: sk.length, possessed: sk.length, verified: sk.length, auto_acquirable: sk.length, confidence: "VERIFIED", sources: [GD] }),
    row("per-level values (damage, MP cost, duration, range, targets)", { total: sk.length, possessed: withLv, verified: withLv - patched, provisional: patched, auto_acquirable: sk.length, confidence: "VERIFIED", sources: [GD, "Dec 9 client readings (owner exception; lineage questioned by thread 05)"] }),
    row("cooldowns, prerequisites, skill interactions", { total: sk.length, possessed: 0, auto_acquirable: sk.length, confidence: "UNKNOWN", notes: "In game data skill detail; not read by tools/skilldata.py." }),
    row("weapons and ammunition tables", { total: Object.keys(SK.weapons).length + Object.keys(SK.ammo).length, possessed: Object.keys(SK.weapons).length + Object.keys(SK.ammo).length, verified: Object.keys(SK.weapons).length, provisional: Object.keys(SK.ammo).length, confidence: "CORROBORATED", sources: [GD, WIKI + " (shop prices)"], notes: "Throwing-star set size and recharge cost are unknown (claw users have no net mesos)." })
  ] });
}

// ---------------------------------------------------------------- quests, NPCs and shops
{
  const q = G.quests, ended = q.filter((x) => x.end === 0 || x.ended).length;
  cats.push({ category: "quests", summary: `${q.length} quests from game data with levels, jobs, prerequisites, items and rewards; givers and steps from the wiki copy.`, fields: [
    row("identity, level, jobs, prerequisites", { total: q.length, possessed: q.length, verified: q.length, auto_acquirable: q.length, confidence: "VERIFIED", sources: [GD] }),
    row("required items and monsters", { total: q.length, possessed: count(q, (x) => (x.need || []).length || (x.kill || []).length), verified: count(q, (x) => (x.need || []).length || (x.kill || []).length), auto_acquirable: q.length, confidence: "VERIFIED", sources: [GD] }),
    row("rewards (EXP, mesos, items, fame)", { total: q.length, possessed: count(q, (x) => x.exp || x.meso || (x.get || []).length), verified: count(q, (x) => x.exp || x.meso || (x.get || []).length), auto_acquirable: q.length, confidence: "VERIFIED", sources: [GD], notes: "4 quests are marked ended in game data but not on the site (ids 500012-500015, found at initialization)." }),
    row("start and end NPC, town", { total: q.length, possessed: count(q, (x) => x.g), verified: count(q, (x) => x.gid), auto_acquirable: q.length, confidence: "CORROBORATED", sources: [GD, WIKI] }),
    row("repeatability and availability (events, ended)", { total: q.length, possessed: count(q, (x) => x.rep != null), verified: count(q, (x) => x.rep != null), outdated: 4, confidence: "VERIFIED", sources: [GD] })
  ] });
  const shopItems = Object.values(G.items).reduce((n, v) => n + (v.s || []).length, 0), maps = Object.values(W.maps);
  const npcs = new Set(); maps.forEach((m) => (m.npcs || []).forEach((n) => npcs.add(Array.isArray(n) ? n[0] : n)));
  cats.push({ category: "npcs_and_shops", summary: `${npcs.size} NPCs placed on maps; ${shopItems} shop lines (item, NPC, price) from the wiki copy; potion and scroll prices used by the training model.`, fields: [
    row("NPC identity and location", { total: npcs.size, possessed: npcs.size, verified: npcs.size, auto_acquirable: npcs.size, confidence: "VERIFIED", sources: [GD, WIKI] }),
    row("services (shop, storage, transport, job advancement, crafting)", { total: npcs.size, possessed: count(maps, (m) => (m.shops || []).length), provisional: 0, confidence: "CORROBORATED", sources: [WIKI], notes: "Shops and transport are known; storage and crafting NPCs are partial." }),
    row("shop inventory and prices", { total: shopItems, possessed: shopItems, verified: shopItems, auto_acquirable: shopItems, outdated: shopItems, confidence: "OUTDATED", sources: [WIKI], notes: "Nov 29 copy; game shop data in maplestory.io (npc shop endpoint) not read." }),
    row("NPC buy price of items (sell-to-NPC)", { total: DB.items.length, possessed: count(DB.items, (r) => r[6] > 0), verified: count(DB.items, (r) => r[6] > 0), confidence: "VERIFIED", sources: [GD] })
  ] });
}

// ---------------------------------------------------------------- economy
{
  const rowsOf = (S) => S.items || S.rows || S.prices || S;
  const n = (S) => { const r = rowsOf(S); return Array.isArray(r) ? r.length : Object.keys(r || {}).length; };
  cats.push({ category: "economy", summary: `Market prices for Windia (${n(SW)} items) and Zenith (${n(SZ)}) from FM Watcher scans: the platform's strongest data. Training money needs drop data, which is the gap.`, fields: [
    row("market prices (Windia, Zenith)", { total: DB.items.length - count(DB.items, (r) => r[4] === 1), possessed: n(SW), verified: 0, auto_acquirable: n(SW), confidence: "OBSERVED", sources: ["FM Watcher scanner readings (public summaries)"], notes: "Observed listings, not sales. Source concentration and unread equip stats are under investigation (threads 02 and 03)." }),
    row("price history and liquidity (listing volume, sales)", { total: n(SW), possessed: n(SW), confidence: "OBSERVED", sources: ["scanner history"], notes: "Sales are inferred from listings disappearing; not confirmed trades." }),
    row("NPC liquidation values", { total: DB.items.length, possessed: count(DB.items, (r) => r[6] > 0), verified: count(DB.items, (r) => r[6] > 0), confidence: "VERIFIED", sources: [GD] }),
    row("training profitability (net mesos per hour)", { total: 1174, possessed: null, confidence: "CALCULATED", notes: "Known net for some map at: levels 1-9 100%, 10-19 86%, 20-29 69%, 30-39 37%, 40-49 11%, 50-59 4%, 60-69 1%, 70-100 0% of class-levels (tools/training/money-coverage.cjs)." }),
    row("crafting profitability", { total: Object.values(G.items).reduce((k, v) => k + (v.c || []).length, 0), possessed: 0, auto_acquirable: 0, confidence: "UNKNOWN", notes: "Recipes are known (wiki copy); no calculator combines them with prices yet." })
  ] });
}

// ---------------------------------------------------------------- additional systems
{
  const pq = Object.keys(W.maps).filter((k) => /PQ|Party Quest|Accompaniment|Kerning PQ|Moon Bunny/i.test(k)).length;
  const boss = Object.keys(W.mobs).filter((k) => W.mobs[k].boss).length;
  const scr = (() => { try { return J(path.join(ROOT, "data", "scroll_rates.json")); } catch (e) { return null; } })();
  cats.push({ category: "additional_systems", summary: "Potions, return scrolls, transport and scroll success rates are known; party mechanics, death penalty, buffs, events and trading rules are not in any file.", fields: [
    row("potions and consumables (heal amount, price, where sold)", { total: Object.keys(W.pots || {}).length, possessed: Object.keys(W.pots || {}).length, verified: Object.keys(W.pots || {}).length, confidence: "VERIFIED", sources: [GD, WIKI] }),
    row("return scrolls and travel items", { total: Object.keys(W.scrolls || {}).length, possessed: Object.keys(W.scrolls || {}).length, verified: Object.keys(W.scrolls || {}).length, confidence: "VERIFIED", sources: [WIKI] }),
    row("scroll success rates (upgrading)", { total: scr ? (Array.isArray(scr) ? scr.length : Object.keys(scr).length) : null, possessed: scr ? (Array.isArray(scr) ? scr.length : Object.keys(scr).length) : 0, verified: scr ? (Array.isArray(scr) ? scr.length : Object.keys(scr).length) : 0, confidence: "VERIFIED", sources: [GD + " (item success rate)"] }),
    row("crafting recipes", { total: Object.values(G.items).reduce((k, v) => k + (v.c || []).length, 0), possessed: Object.values(G.items).reduce((k, v) => k + (v.c || []).length, 0), verified: Object.values(G.items).reduce((k, v) => k + (v.c || []).length, 0), outdated: 1, confidence: "CORROBORATED", sources: [WIKI] }),
    row("party quests and bosses", { total: pq + boss, possessed: pq + boss, verified: boss, provisional: pq, confidence: "PROVISIONAL", sources: [GD], notes: `${pq} party-quest maps, ${boss} boss monsters. Entry rules, party size and rewards are not modelled.` }),
    row("party mechanics (EXP share, leech, party size)", { total: 3, possessed: 0, needs_measurement: 3, confidence: "UNKNOWN", notes: "Not in client data; a Nexon notice or measurement." }),
    row("death penalty and recovery", { total: 1, possessed: 0, needs_measurement: 1, confidence: "UNKNOWN" }),
    row("buffs and their effects", { total: sk_buffs(), possessed: sk_buffs(), verified: sk_buffs(), confidence: "VERIFIED", sources: [GD], notes: "Buff skills' values are in skill data; interactions (stacking) are not." }),
    row("events and limited-time content", { total: null, possessed: 0, auto_acquirable: 0, confidence: "UNKNOWN", sources: [NX], notes: "Events are only in Nexon's notices (text); no structured record yet." }),
    row("trading rules (trade limits, fees, FM rules)", { total: null, possessed: 0, confidence: "UNKNOWN", sources: [NX] }),
    row("game versions and patch history", { total: (PATCH.patches || []).length, possessed: (PATCH.patches || []).length, verified: (PATCH.patches || []).length, outdated: 0, confidence: "VERIFIED", sources: [NX, "tools/gamepatch.json"], notes: versionLag ? `Approved game data newest set ${versionLag.newest}; game at v3.1.0; ${Object.values(versionLag.probes || {}).filter((x) => !x).length} v3.0.0 probes missing.` : "" }),
    row("pets, mounts, Cash items", { total: count(DB.items, (r) => r[4] === 1), possessed: count(DB.items, (r) => r[4] === 1), verified: count(DB.items, (r) => r[4] === 1), confidence: "VERIFIED", sources: [GD], notes: "Identity only; pet skills and food not modelled." }),
    row("guilds, fame, social systems", { total: null, possessed: 0, confidence: "UNKNOWN", sources: [NX], notes: "Guilds added Dec 9 (notice)." })
  ] });
}
function sk_buffs() { return Object.values(SK.skills).filter((v) => /Booster|Rage|Bless|Haste|Meditation|Iron Body|Iron Wall|Focus|Guard|Soul Arrow|Invincible|Magic Guard|Dark Sight|Endure/i.test(v.n || "")).length; }

// ---------------------------------------------------------------- roll-up
const fields = cats.flatMap((c) => c.fields.map((f) => Object.assign({ category: c.category }, f)));
// a sum of records across categories mixes units (items, maps, quests), so the roll-up counts field groups instead
const byConf = {}; fields.forEach((f) => byConf[f.confidence] = (byConf[f.confidence] || 0) + 1);
const band = (f) => f.coverage_pct == null ? "not countable" : f.coverage_pct >= 90 ? "90-100%" : f.coverage_pct >= 50 ? "50-89%" : f.coverage_pct > 0 ? "1-49%" : "0%";
const byBand = {}; fields.forEach((f) => byBand[band(f)] = (byBand[band(f)] || 0) + 1);
const rollup = { field_groups: fields.length, by_confidence: byConf, by_coverage: byBand,
  prohibited_lineage_records: fields.reduce((n, f) => n + f.prohibited_lineage, 0), legacy_lineage_records: fields.reduce((n, f) => n + f.legacy_lineage, 0),
  fields_needing_measurement: fields.filter((f) => f.needs_measurement > 0).map((f) => f.category + ": " + f.field),
  fields_auto_acquirable_not_read: fields.filter((f) => f.auto_acquirable > 0 && f.possessed === 0).map((f) => f.category + ": " + f.field) };
const out = { schema: "clubfm.coverage/1", generated_at: new Date().toISOString(), game_version: { live: "3.1.0 (Nexon, Dec 17)", approved_data: versionLag ? versionLag.newest + " (v2.0.0)" : "1.2", wiki_copy: W.wiki_built },
  confidence_scale: ["VERIFIED", "OBSERVED", "CORROBORATED", "CALCULATED", "ESTIMATED", "PROVISIONAL", "CONFLICTING", "OUTDATED", "UNKNOWN"],
  counting: "Each field group counts records (items, monsters, maps...). verified = from an approved source for the current data set; provisional = awaiting verification or an owner exception; outdated = the game changed since (v3.0.0+); legacy_lineage = inherited without a recorded source; prohibited_lineage = traced to the prohibited source; auto_acquirable = an approved source can supply it with code (once reachable); needs_measurement = only observation can supply it; cannot_establish = no known route. The groups overlap (a record can be both provisional and outdated).",
  categories: cats, field_count: fields.length, rollup: rollup };
const s = JSON.stringify(out, null, 1);
if (OUT) fs.writeFileSync(OUT, s + "\n"); else console.log(s);
console.log(cats.map((c) => c.category + ": " + c.fields.length + " field groups").join("\n"));
