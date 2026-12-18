#!/usr/bin/env node
// Plants one deliberate fault at a time in a throwaway copy of the prototype and shows that a named check in
// tests/ui.cjs catches it. A fault only counts as caught when ui.cjs ran to the end (exit 1) and the named
// check is in its failures. A crash (exit 2) or a missing check is reported as NOT caught.
//   node proto/training/tests/planted_faults.cjs
const fs = require("fs"), path = require("path"), os = require("os"), { spawnSync, spawn } = require("child_process");
const ROOT = path.join(__dirname, "..", "..", "..");
const FAULTS = [
  { id: "F1", what: "eligibility lets Maple Island through for everyone", file: "proto/training/adapter.js", from: 'else { st = "inaccessible"; reasons.push({ code: ch.island_status', to: 'else { st = "accessible"; reasons.push({ code: ch.island_status', expect: "island: Beginner 8, status unknown: no Maple Island map in the ranking" },
  { id: "F2", what: "unknown island status is treated as still on the island", file: "proto/training/adapter.js", from: 'var status = ch.island_status === "on_island" ? "on_island" : "left";', to: 'var status = ch.island_status === "left" ? "left" : "on_island";', expect: "island: Beginner 8, status unknown: no Maple Island map in the ranking" },
  { id: "F3", what: "a job no longer forces 'left'", file: "proto/training/adapter.js", from: 'if (ch.class !== "Beginner") status = "left";', to: '', expect: "contract: a job always counts as having left Maple Island" },
  { id: "F4", what: "the hero ignores the chosen objective", file: "proto/training/app.js", from: 'var list = sorted(R.maps, S.obj);', to: 'var list = sorted(R.maps, "fastest");', expect: "objective profit: hero is the top map by that objective" },
  { id: "F5", what: "a missing number is drawn as 0", file: "proto/training/app.js", from: 'if (s === null) { var x = el("span", "na", "not available"); return x; }', to: 'if (s === null) { return el("span", null, "0"); }', expect: "unavailable: MP cost shows 'not available', not a number" },
  { id: "F6", what: "the level plan ignores the island rule", file: "proto/training/app.js", from: 'island_status: S.cls === "Beginner" ? S.island : "left" })); return cache[L]', to: 'island_status: "on_island" })); return cache[L]', expect: "plan: Beginner 8 to 20 with unknown island status has no Maple Island stop" },
  { id: "F7", what: "the hidden attribute stops hiding", file: "proto/training/app.css", from: "[hidden]{display:none!important}", to: "", expect: "layout: the island question is not shown to an Assassin" },
  { id: "F8", what: "Zenith is priced with Windia data", file: "proto/training/adapter.js", from: 'function priceMap(world) { var p = PR[String(world || "").toLowerCase()];', to: 'function priceMap(world) { var p = PR.windia; world = "Windia";', expect: "worlds: switching to Zenith reprices with Zenith data" }
];
const port = 8790;
const copyFiles = ["assets/classic-dmg.js", "assets/classic-skills.json"];
let caught = 0;
for (const f of FAULTS) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proto-fault-"));
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  copyFiles.forEach(c => fs.copyFileSync(path.join(ROOT, c), path.join(dir, c)));
  fs.cpSync(path.join(ROOT, "proto"), path.join(dir, "proto"), { recursive: true });
  const target = path.join(dir, f.file), src = fs.readFileSync(target, "utf8");
  if (!src.includes(f.from)) { console.log(`${f.id} NOT PLANTED: the text to change was not found (${f.what})`); continue; }
  fs.writeFileSync(target, src.replace(f.from, f.to));
  const srv = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], { cwd: dir, stdio: "ignore" });
  spawnSync("sleep", ["1"]);
  const runs = [
    spawnSync(process.execPath, [path.join(dir, "proto/training/tests/ui.cjs"), "http://127.0.0.1:" + port], { encoding: "utf8", env: Object.assign({}, process.env, { AXE: "" }), timeout: 600000 }),
    spawnSync(process.execPath, [path.join(dir, "proto/training/tests/contract.cjs")], { encoding: "utf8", timeout: 600000 })
  ];
  srv.kill();
  const hits = runs.filter(r => r.status === 1 && ((r.stdout || "") + (r.stderr || "")).split("\n").some(l => l.startsWith("FAIL " + f.expect)));
  const r = { status: runs.map(x => x.status).join("/") };
  const hit = hits.length > 0;
  if (hit) caught++;
  console.log(`${f.id} ${hit ? "caught" : "NOT caught"} by "${f.expect}" (${f.what}); ui.cjs/contract.cjs exit ${r.status}`);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${caught} of ${FAULTS.length} planted faults caught by their named check`);
process.exit(caught === FAULTS.length ? 0 : 1);
