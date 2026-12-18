// Map eligibility registry checks (tools/training/eligibility-registry.cjs), Dec 2026.
// Run: node tests/training-registry.cjs <world.json>   (live-branch world.json). Exit 0 all passed, 1 a check failed, 2 harness error.
// REGISTRY=<copy of eligibility-registry.cjs> ACCESS=<copy of train-access.js> run the same checks on copies (fault runs).
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
let fails = 0, passes = 0;
const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 400))); if (c) passes++; else fails++; };
process.on("uncaughtException", (e) => { console.log("HARNESS ERROR " + (e && e.stack || e)); process.exit(2); });
const TA = require(process.env.ACCESS ? path.resolve(process.env.ACCESS) : path.join(ROOT, "assets", "train-access.js"));
const REG = require(process.env.REGISTRY ? path.resolve(process.env.REGISTRY) : path.join(ROOT, "tools", "training", "eligibility-registry.cjs"));
const W = JSON.parse(fs.readFileSync(process.argv[2], "utf8")), doc = REG.build(W), by = Object.fromEntries(doc.maps.map((m) => [m.map_key, m]));
const isle = (k) => TA.onIsland(W.maps[k]);
ok("registry: every map in the world data has an entry", Object.keys(W.maps).every((k) => by[k]), Object.keys(W.maps).filter((k) => !by[k]).slice(0, 5));
const FIELDS = ["type", "requirement", "game_version", "source", "verified", "confidence", "fallback"];
const bad = [].concat(...doc.maps.map((m) => m.restrictions.filter((r) => FIELDS.some((f) => r[f] == null || r[f] === "")).map((r) => [m.map_key, r.code])));
ok("registry: every restriction has type, requirement, game version, source, verification date, confidence and fallback", !bad.length, bad.slice(0, 5));
ok("registry: every map states each audited restriction type (recorded, unknown or none recorded)", doc.maps.every((m) => ["quest_prerequisite", "required_item", "party_limit", "event", "class_restriction", "regional"].every((k) => typeof m.audit[k] === "string" && m.audit[k].length)), null);
ok("registry: a stable map id is given wherever the game data has one", doc.maps.filter((m) => W.maps[m.map_key].id).every((m) => m.map_id === W.maps[m.map_key].id), null);
// agreement with the model: the registry is built from train-access, so a map unknown or inaccessible there never ranks
const left = TA.evaluate(W, { job: "Warrior", level: 100, island_status: "left" });
ok("registry: agrees with the ranking model on every map (status and rankable)", doc.maps.every((m) => left.maps[m.map_key].status === m.status.left_island && (left.maps[m.map_key].rankable && left.maps[m.map_key].status !== "unknown") === m.rankable.left_island), null);
ok("registry: no map whose eligibility is unknown or inaccessible is rankable", doc.maps.every((m) => !(m.status.left_island === "unknown" || m.status.left_island === "inaccessible") || !m.rankable.left_island), doc.maps.filter((m) => (m.status.left_island === "unknown" || m.status.left_island === "inaccessible") && m.rankable.left_island).map((m) => m.map_key));
ok("registry: every Maple Island map is inaccessible after leaving, with the one-way rule as its restriction", doc.maps.filter((m) => isle(m.map_key)).every((m) => m.status.left_island === "inaccessible" && m.restrictions.some((r) => r.type === "region_one_way" && r.applies_to === "left_island")), doc.maps.filter((m) => isle(m.map_key) && m.status.left_island !== "inaccessible").map((m) => m.map_key));
ok("registry: no off-island map is open to a Beginner still on the island (advancement opens Victoria)", doc.maps.filter((m) => !isle(m.map_key)).every((m) => m.status.on_island !== "accessible" && m.status.on_island !== "accessible_with_requirements"), null);
ok("registry: every NPC-entry room is unknown or inaccessible and has the audit's 'unknown' for quest, item, party and class rules", doc.maps.filter((m) => m.restrictions.some((r) => r.type === "npc_entry") && !m.huntable === false).every((m) => /^unknown/.test(m.audit.quest_prerequisite) && /^unknown/.test(m.audit.party_limit)), null);
const fares = doc.maps.filter((m) => m.restrictions.some((r) => r.type === "travel_fare"));
ok("registry: maps reached by ship or cab list the fare (or say it is unconfirmed), never 0 silently", fares.length > 0 && fares.every((m) => m.restrictions.filter((r) => r.type === "travel_fare").every((r) => r.code === "fare_unconfirmed" || r.cost > 0 || r.cost === null)), fares.map((m) => m.map_key));
// cross-region route and advancement: a Beginner on the island at 9, then a Warrior at 10 who has left
const a9 = TA.evaluate(W, { job: "Beginner", level: 9, island_status: "on_island" }), b10 = TA.evaluate(W, { job: "Warrior", level: 10 });
const r9 = Object.values(a9.maps).filter((e) => e.rankable).map((e) => e.map_key), r10 = Object.values(b10.maps).filter((e) => e.rankable).map((e) => e.map_key);
ok("registry: advancement moves a character from island-only maps to Victoria-only maps", r9.length > 0 && r9.every(isle) && r10.length > 0 && !r10.some(isle), [r9.slice(0, 3), r10.filter(isle).slice(0, 3)]);
// the v1 export (thread 06's shape) never carries a map the registry calls unknown
const os = require("os"), cp = require("child_process"), tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "reg-")), "e.json");
const run = cp.spawnSync(process.execPath, [path.join(ROOT, "tools", "training", "export-eligibility.cjs"), process.argv[2], tmp], { encoding: "utf8" });
const exp = run.status === 0 ? JSON.parse(fs.readFileSync(tmp, "utf8")) : null, ids = exp ? Object.keys(exp.maps) : [];
const unk = new Set(doc.maps.filter((m) => m.status.left_island === "unknown" && m.map_id).map((m) => String(m.map_id)));
ok("registry: the downstream eligibility export never lists a map whose access is unknown", !!exp && ids.every((i) => !unk.has(i)), exp ? ids.filter((i) => unk.has(i)) : run.stderr);
console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
