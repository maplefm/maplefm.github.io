#!/usr/bin/env node
// Plants one deliberate fault at a time in a throwaway copy of the prototype and shows that a named check in
// tests/ui.cjs catches it. A fault only counts as caught when ui.cjs ran to the end (exit 1) and the named
// check is in its failures. A crash (exit 2) or a missing check is reported as NOT caught.
//   node proto/training/tests/planted_faults.cjs
const fs = require("fs"), path = require("path"), os = require("os"), { spawnSync, spawn } = require("child_process");
const ROOT = path.join(__dirname, "..", "..", "..");
const FAULTS = [
  // the stand-in (#model=standin): caught by the contract sweep, which runs the stand-in by default
  // F1 needs two faults: the engine copy also leaves island maps out, so the stand-in's own rule is only reachable
  // when the engine's is off too (as it is in production's engine, which has no island rule)
  { id: "F1", what: "stand-in eligibility lets Maple Island through, on an engine with no island rule", file: "proto/training/adapter.js", from: 'else { st = "inaccessible"; reasons.push({ code: ch.island_status', to: 'else { st = "accessible"; reasons.push({ code: ch.island_status', also: { file: "proto/training/model/classic-dmg.js", from: 'if (isl !== (where === "island")) { if (isl) off++; return; }', to: '' }, expect: "contract: left or unknown, no Maple Island map anywhere in the result" },
  { id: "F2", what: "stand-in treats unknown island status as still on the island", file: "proto/training/adapter.js", from: 'var status = ch.island_status === "on_island" ? "on_island" : "left";', to: 'var status = ch.island_status === "left" ? "left" : "on_island";', expect: "contract: left or unknown, no Maple Island map anywhere in the result" },
  { id: "F3", what: "stand-in: a job no longer forces 'left'", file: "proto/training/adapter.js", from: 'if (ch.class !== "Beginner") status = "left";', to: '', expect: "contract: a job always counts as having left Maple Island" },
  // the page itself
  { id: "F4", what: "the hero ignores the chosen objective", file: "proto/training/app.js", from: 'var list = sorted(R.maps, S.obj);', to: 'var list = sorted(R.maps, "fastest");', expect: "objective profit (cls=Warrior&lv=12): hero is the top map by that objective" },
  { id: "F5", what: "a missing number is drawn as 0", file: "proto/training/app.js", from: 'if (s === null) { var x = el("span", "na", "not available"); return x; }', to: 'if (s === null) { return el("span", null, "0"); }', expect: "unavailable: a map with no net mesos says 'not available' in its row, not 0" },
  { id: "F6", what: "the level plan ignores the island rule", file: "proto/training/app.js", from: 'ch = Object.assign(character(), { path: jobPath(S.cls) });', to: 'ch = Object.assign(character(), { path: jobPath(S.cls), island_status: "on_island" });', expect: "plan: Beginner 8 to 20 with unknown island status has no Maple Island stop" },
  { id: "F7", what: "the hidden attribute stops hiding", file: "proto/training/app.css", from: "[hidden]{display:none!important}", to: "", expect: "layout: the island question is not shown to an Assassin" },
  { id: "F8", what: "Zenith is priced with Windia data", file: "proto/training/real.js", from: "zenith: d.summaries && d.summaries.zenith", to: "zenith: d.summaries && d.summaries.windia", expect: "worlds: switching to Zenith reprices with Zenith data" },
  // thread 04's model as copied into the prototype (temporary copies only; its own branch is untouched)
  // Cycle 2 (Concept A refinement): each planted fault undoes one reviewer point
  { id: "F12", what: "an objective no map has numbers for still names a winner", file: "proto/training/app.js", from: "list.forEach(function (m) { (m.rank[obj] != null ? ok : no).push(m); });", to: "list.forEach(function (m) { ok.push(m); });", expect: "objective profit (cls=Fighter&lv=55): no map has the number" },
  { id: "F13", what: "an unknown hero figure is drawn as 0", file: "proto/training/app.js", from: 'function unk(why) { var s = el("span", "na", "not available");', to: 'function unk(why) { var s = el("span", null, "0");', expect: "figures: every hero number is an estimate" },
  { id: "F14", what: "affordability ignores the player's mesos", file: "proto/training/app.js", from: ': have >= top.start_capital ? " You have enough." :', to: ': true ? " You have enough." :', expect: "zero mesos: Warrior 12 with 0 mesos is told it can't start the top map" },
  { id: "F15", what: "numbered monster variants are listed separately again", file: "proto/training/app.js", from: 'return b !== n && MODEL.world.mobs && MODEL.world.mobs[b + " 1"] ? b : n;', to: "return n;", expect: "monsters: Jr. Boogie 1 and 2 show once" },
  { id: "F16", what: "ranking choices scroll sideways off a phone screen again", file: "proto/training/app.css", from: ".objs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px}", to: ".objs{flex-wrap:nowrap;overflow-x:auto}", expect: "phone, concept a: every ranking choice is visible" },
  { id: "F17", what: "the plan hides that steps after a shortfall are only an illustration", file: "proto/training/app.js", from: 'if (st.illustrative && rt !== "unfunded_unchecked") nm.appendChild(el("span", "adv-mark", "illustration only"));', to: 'if (false) nm.appendChild(el("span", "adv-mark", "illustration only"));', expect: "plan: zero mesos, every step after the shortfall is marked illustration only" },
  { id: "F18", what: "a partial ranking hides that it leaves out the ammunition price", file: "proto/training/app.js", from: 'if (bas && bas !== "all supplies") why.appendChild(', to: 'if (false) why.appendChild(', expect: "partial ranking: Fewest potions for an Assassin says it leaves out the ammunition price" },
  { id: "F9", what: "the model treats unknown island status as still on the island", file: "proto/training/model/train-access.js", from: 'rankAs: where === "on_island" ? "on_island" : "left"', to: 'rankAs: where === "left" ? "left" : "on_island"', expect: "island: Beginner 8, status unknown: no Maple Island map in the ranking" },
  { id: "F10", what: "the model no longer forces 'left' for a job", file: "proto/training/model/train-access.js", from: 'var where = !beginner ? "left" : st === "on_island"', to: 'var where = st === "on_island"', expect: "contract: a job always counts as having left Maple Island" },
  { id: "F11", what: "the page ranks maps whose way in is unconfirmed", file: "proto/training/real.js", from: "var r = M.evaluate(ch, Object.assign({ objective: (o && o.objective) || \"fastest\" }, o || {}));", to: "var r = M.evaluate(ch, Object.assign({ objective: (o && o.objective) || \"fastest\", include_unknown_access: true }, o || {}));", expect: "access: a map with an unconfirmed way in is never ranked" }
];
const port = 8790;
const copyFiles = ["assets/classic-skills.json"];
let caught = 0;
const LIST = process.env.ONLY ? FAULTS.filter(f => process.env.ONLY.split(",").includes(f.id)) : FAULTS;  // ONLY=F12,F13 to re-run some
for (const f of LIST) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proto-fault-"));
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  copyFiles.forEach(c => fs.copyFileSync(path.join(ROOT, c), path.join(dir, c)));
  fs.cpSync(path.join(ROOT, "proto"), path.join(dir, "proto"), { recursive: true });
  const target = path.join(dir, f.file), src = fs.readFileSync(target, "utf8");
  if (!src.includes(f.from)) { console.log(`${f.id} NOT PLANTED: the text to change was not found (${f.what})`); continue; }
  fs.writeFileSync(target, src.replace(f.from, f.to));
  if (f.also) { const t2 = path.join(dir, f.also.file), s2 = fs.readFileSync(t2, "utf8"); if (!s2.includes(f.also.from)) { console.log(`${f.id} NOT PLANTED: second change not found`); continue; } fs.writeFileSync(t2, s2.replace(f.also.from, f.also.to)); }
  const srv = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], { cwd: dir, stdio: "ignore" });
  spawnSync("sleep", ["1"]);
  const runs = [
    spawnSync(process.execPath, [path.join(dir, "proto/training/tests/ui.cjs"), "http://127.0.0.1:" + port], { encoding: "utf8", env: Object.assign({}, process.env, { AXE: "" }), timeout: 600000 }),
    spawnSync(process.execPath, [path.join(dir, "proto/training/tests/contract.cjs")], { encoding: "utf8", timeout: 600000 }),
    spawnSync(process.execPath, [path.join(dir, "proto/training/tests/contract.cjs")], { encoding: "utf8", timeout: 600000, env: Object.assign({}, process.env, { TRAIN_MODEL: path.join(dir, "proto/training/model/train-model.js") }) })
  ];
  srv.kill();
  const hits = runs.filter(r => r.status === 1 && ((r.stdout || "") + (r.stderr || "")).split("\n").some(l => l.startsWith("FAIL " + f.expect)));
  const r = { status: runs.map(x => x.status).join("/") };
  const hit = hits.length > 0;
  if (hit) caught++;
  console.log(`${f.id} ${hit ? "caught" : "NOT caught"} by "${f.expect}" (${f.what}); ui.cjs/contract.cjs (stand-in)/contract.cjs (thread 04) exit ${r.status}`);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${caught} of ${LIST.length} planted faults caught by their named check`);
process.exit(caught === LIST.length ? 0 : 1);
