// Writes the map eligibility rules (assets/train-access.js) in thread 06's proposed v1 shape,
// clubfm.training.eligibility/1 (docs: dev-cycle-1/06 data-architecture). Offline only; nothing is published.
// Run: node tools/training/export-eligibility.cjs <world.json> <out.json>
// A map left out of "maps" is unknown and, by the v1 contract, never enters normal rankings: that is every map
// whose way in isn't in our data (status "unknown" in train-access) and every NPC-entry room.
const fs = require("fs"), path = require("path");
const TA = require(path.join(__dirname, "..", "..", "assets", "train-access.js"));
const [wf, out] = process.argv.slice(2);
if (!wf || !out) { console.error("usage: node tools/training/export-eligibility.cjs <world.json> <out.json>"); process.exit(2); }
const W = JSON.parse(fs.readFileSync(wf, "utf8"));
// rules are character-free: read them as a character who has left the island (Victoria and beyond) and as a Beginner
// still on it (the island), then merge
const left = TA.evaluate(W, { job: "Warrior", level: 30, island_status: "left" }), isl = TA.evaluate(W, { job: "Beginner", level: 5, island_status: "on_island" });
const SRC = { wiki: { kind: "wiki", ref: "world.json portals, boats and cabs (MapleStory Classic Wiki copy of " + (W.wiki_built || "unknown date") + ")" }, gd: { kind: "game-files", ref: "map ids: Classic World game data via maplestory.io" }, owner: { kind: "owner", ref: "project game rule: no return after leaving Maple Island" } };
const zones = {}, maps = {};
let skipped = { unknown: 0, npc: 0, no_id: 0, town_or_empty: 0 };
for (const [key, e] of Object.entries(left.maps)) {
  const onI = TA.onIsland(W.maps[key]), src = onI ? isl.maps[key] : e;
  if (!e.map_id) { skipped.no_id++; continue; }
  if (!src.rankable && !onI && src.status !== "inaccessible") { if (src.requirements.some((r) => r.code === "npc_entry")) { skipped.npc++; continue; } }
  if (src.status === "unknown") { skipped.unknown++; continue; }
  if (!TA.huntable(W, W.maps[key])) { skipped.town_or_empty++; continue; }
  const zone = e.region_id || "unknown-region";
  if (!zones[zone]) zones[zone] = { name: W.maps[key].region || zone, one_way_exit: zone === "maple-island", source: zone === "maple-island" ? [SRC.owner, SRC.wiki] : [SRC.wiki] };
  const requires = [];
  for (const r of src.requirements) {
    if (r.code === "hidden_portal") requires.push({ kind: "hidden", note: r.text });
    else if (r.code === "boat_fare" || r.code === "cab_fare") requires.push(Object.assign({ kind: "travel", note: r.text }, r.cost != null ? { cost_mesos: r.cost } : {}));
    else if (r.code === "level_gate") requires.push({ kind: "other", note: r.text });
    else if (r.code === "npc_entry") requires.push({ kind: "other", note: r.text });
  }
  const noExit = src.reasons.some((r) => r.code === "no_exit");
  if (noExit) requires.push({ kind: "other", note: "No portal leads out" });
  maps[String(e.map_id)] = { zone, level: null, classes: null, requires, confidence: noExit || src.reasons.some((r) => r.code === "fare_unconfirmed" || r.code === "spawns_partial") ? "provisional" : "confirmed", source: [SRC.gd, SRC.wiki] };
}
const doc = { schema: "clubfm.training.eligibility/1", rules_version: "1.0.0", game_data: { built: String(W.built || "").slice(0, 10) }, generated_at: new Date().toISOString().replace(/\.\d+Z$/, "Z"), zones, maps };
fs.writeFileSync(out, JSON.stringify(doc, null, 1));
console.log(`${Object.keys(maps).length} maps in ${Object.keys(zones).length} zones; left out (unknown by contract): ${JSON.stringify(skipped)}`);
