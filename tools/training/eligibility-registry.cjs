// Map eligibility registry (Dev Cycle 2, section 8): every map in world.json, every restriction the approved data
// records, and an explicit "not recorded" for each restriction type the data can't speak to. Built from
// assets/train-access.js, so the registry and the rankings can never disagree. Offline; nothing is published.
// Run: node tools/training/eligibility-registry.cjs <world.json> [out.json]
//   out: clubfm.training.eligibility-registry/1
// Each restriction: { type, requirement, game_version, source, verified, confidence, fallback }
// States: accessible, accessible_with_requirements, inaccessible, unknown (train-access statuses). Unknown never ranks.
const fs = require("fs"), path = require("path");
const TA = require(path.join(__dirname, "..", "..", "assets", "train-access.js"));
function build(W) {
  const GV = "Classic World game data " + "1.2" + " (map ids, portals) with the MapleStory Classic Wiki copy of " + (W.wiki_built || "unknown date") + " (portals, boats, cabs, spawns)";
  const VER = String(W.built || "").slice(0, 10) || null;
  const left = TA.evaluate(W, { job: "Warrior", level: 100, island_status: "left" }), isl = TA.evaluate(W, { job: "Beginner", level: 9, island_status: "on_island" });
  const low = TA.evaluate(W, { job: "Warrior", level: 10, island_status: "left" });
  const FALLBACK = { unknown: "not ranked in normal recommendations; listed only as 'access unconfirmed'", inaccessible: "never ranked", requirement: "ranked, with the requirement shown beside the map" };
  const TYPES = { left_maple_island: "region_one_way", still_on_island: "region_one_way", level_gate: "level", boat_fare: "travel_fare", cab_fare: "travel_fare", fare_unconfirmed: "travel_fare", hidden_portal: "hidden_access",
    npc_entry: "npc_entry", behind_npc_entry: "npc_entry", no_exit: "no_exit", entrance_unknown: "entrance_unknown", spawns_partial: "data_gap" };
  const maps = [];
  for (const key of Object.keys(W.maps)) {
    const m = W.maps[key], onI = TA.onIsland(m), a = left.maps[key], b = isl.maps[key], c = low.maps[key];
    if (!a) continue;
    const r = [], seen = {};
    const add = (x) => { const k = x.type + "|" + x.requirement; if (seen[k]) return; seen[k] = 1; r.push(Object.assign({ game_version: GV, verified: VER }, x)); };
    const fromTA = (e, who) => {
      (e.reasons || []).concat(e.requirements || []).forEach((q) => {
        const t = TYPES[q.code] || "other";
        add({ type: t, code: q.code, requirement: q.text + (q.cost != null && q.cost > 0 ? " (" + q.cost + " mesos)" : ""), cost: q.cost == null ? (t === "travel_fare" ? null : undefined) : q.cost,
          applies_to: who, source: q.source || null, confidence: t === "npc_entry" || t === "entrance_unknown" || q.code === "fare_unconfirmed" ? "low" : "high",
          fallback: e.status === "unknown" ? FALLBACK.unknown : e.status === "inaccessible" ? FALLBACK.inaccessible : FALLBACK.requirement });
      });
    };
    fromTA(a, "left_island"); if (b) fromTA(b, "on_island");
    // a level gate that a level 10 character meets later: the map opens with levels (progression gains access)
    const opensWithLevel = c && a && c.status !== a.status ? { from: c.status, to: a.status } : null;
    // what the approved data doesn't record for any map (Dev Cycle 2 audit list): stated, not guessed
    const npc = r.some((x) => x.type === "npc_entry");
    const audit = {
      quest_prerequisite: npc ? "unknown: an NPC sends players here; its rule is not in our data" : "none recorded (no approved map-level record of quest gates)",
      required_item: npc ? "unknown: as above" : "none recorded",
      party_limit: npc ? "unknown: as above" : "none recorded",
      event: (W.first && W.first["map:" + key]) ? "first seen " + W.first["map:" + key] + " in game data; no event window recorded" : "none recorded",
      class_restriction: npc ? "unknown: as above" : "none recorded",
      regional: onI ? "Maple Island: one-way (the Southperry ship leaves and nothing returns)" : "region " + (m.region || "unknown")
    };
    maps.push({ map_id: m.id || null, map_key: key, region: m.region || null, region_id: a.region_id, huntable: TA.huntable(W, m),
      status: { left_island: a.status, on_island: b ? b.status : null, level_10_left: c ? c.status : null }, // rankable: enters normal recommendations (the model's default drops unknown access); the second form is
      // what a page that asks for access-unconfirmed maps (include_unknown_access) would also list
      rankable: { left_island: a.rankable && a.status !== "unknown", on_island: b ? b.rankable && b.status !== "unknown" : null }, listed_if_unknown_included: a.rankable,
      opens_with_level: opensWithLevel, restrictions: r, audit });
  }
  const count = (f) => maps.filter(f).length;
  return { schema: "clubfm.training.eligibility-registry/1", access_version: TA.VERSION, game_data: { built: VER, wiki_copy: W.wiki_built || null }, generated_at: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    summary: { maps: maps.length, huntable: count((x) => x.huntable), left_island: ["accessible", "accessible_with_requirements", "inaccessible", "unknown"].reduce((o, s) => (o[s] = count((x) => x.status.left_island === s), o), {}),
      npc_entry: count((x) => x.restrictions.some((y) => y.type === "npc_entry")), with_fare: count((x) => x.restrictions.some((y) => y.type === "travel_fare")), opens_with_level: count((x) => x.opens_with_level) },
    gaps: ["quest prerequisites, required items, party limits, event windows and class limits are not in any approved map record we hold: every NPC-entry room is 'unknown' and never ranks; other maps say 'none recorded'",
      "the wiki has been down since Nov 30; its map pages are the likely approved source for these rules"],
    maps };
}
if (require.main === module) {
  const [wf, out] = process.argv.slice(2); const doc = build(JSON.parse(fs.readFileSync(wf, "utf8")));
  if (out) fs.writeFileSync(out, JSON.stringify(doc, null, 1)); console.log(JSON.stringify(doc.summary));
}
module.exports = { build };
