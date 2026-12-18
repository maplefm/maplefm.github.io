// Planted faults for the training model: each one breaks a single rule on a copy of assets/train-access.js or
// assets/train-model.js, runs tests/training-model.cjs against the copy, and expects the named check to FAIL with a
// clean "N passed, M failed" exit 1. A crash (exit 2) or a pass counts as NOT caught.
// Run: node tests/training-model-faults.cjs
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const ROOT = path.join(__dirname, "..");
const SRC = { access: fs.readFileSync(path.join(ROOT, "assets", "train-access.js"), "utf8"), model: fs.readFileSync(path.join(ROOT, "assets", "train-model.js"), "utf8") };
const FAULTS = [
  ["access", "left characters get Maple Island again", 'if (s.rankAs === "left" && isl) {', 'if (false && s.rankAs === "left" && isl) {', "eligibility: island maps are inaccessible after leaving"],
  ["access", "unknown departure ranked as on the island", 'rankAs: where === "on_island" ? "on_island" : "left"', 'rankAs: where !== "left" ? "on_island" : "left"', "island: unknown departure status is ranked as left"],
  ["access", "boat fares dropped to zero (the bug these tests found on Dec 18)", "var e = { to: b, kind: kind, cost: cost,", "var e = { to: b, kind: kind, cost: cost == null ? 0 : cost,", "eligibility: a map only reached by boat lists the fare"],
  ["model", "unrankable maps ranked anyway", "if (!a || !a.rankable) return; if (a.status", "if (a.status", "eligibility before ranking: fastest ranks no inaccessible map"],
  ["model", "a drop counted at NPC and market price", 'if (via === "market") out.market += pct * best; else out.npc += pct * npc;', 'if (via === "market") out.market += pct * best; out.npc += pct * npc;', "money: a drop with an NPC price and a market price is counted once"],
  ["model", "jackpot drops mixed into income", "if (d[1] < ASSUME.rare_pct) {", "if (false) {", "money: a rare drop (under 1%) is kept apart from reliable income"],
  ["model", "legacy reported mesos counted", "if (k.meso != null) { meso += k.meso * r.n; mesoKnown += r.n; }", "if (k.meso != null || k.meso_legacy != null) { meso += (k.meso != null ? k.meso : k.meso_legacy) * r.n; mesoKnown += r.n; }", "money: a legacy 'reported' meso number is not counted"],
  ["model", "net ignores potion costs", "var netKnown = hpCost == null ? null : reliable + (mkHr || 0) - exp,", "var netKnown = hpCost == null ? null : reliable + (mkHr || 0) - 0,", "money: a map that costs more than it earns shows a negative net"],
  ["model", "stale prices used as if fresh", "stalePrices = staleNow != null && staleNow > ASSUME.stale_price_days;", "stalePrices = false;", "money: stale prices withhold market and rare income"],
  ["model", "conservative EXP above the respawn supply", "h.cap / 0.8 * ASSUME.conservative_supply", "h.cap / 0.8 * 5", "EXP: theoretical >= sustainable >= conservative"],
  ["model", "self-sustaining ignores losses", "return (n == null ? 1e12 : n < 0 ? 2e12 : 0) - (x.exp_hr.sustainable || 0);", "return 0 - (x.exp_hr.sustainable || 0);", "ranking: self-sustaining puts every map that pays for itself"],
  ["model", "planner picks an unfunded map silently", 'else { funded = false; why = objective + " (short of starting money: no map here can be started with " + Math.round(mesos) + " mesos)"; }', "else { }", "planner: a map the character can't fund is never chosen silently"]
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "train-faults-"));
let caught = 0;
for (const [file, label, from, to, expect] of FAULTS) {
  if (SRC[file].split(from).length !== 2) { console.log(`SETUP ${label}: the text to change is not in ${file} exactly once`); continue; }
  const a = path.join(dir, "train-access.js"), m = path.join(dir, "train-model.js");
  fs.writeFileSync(a, file === "access" ? SRC.access.replace(from, to) : SRC.access);
  fs.writeFileSync(m, file === "model" ? SRC.model.replace(from, to) : SRC.model);
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, "training-model.cjs")], { env: Object.assign({}, process.env, { MODEL: m, ACCESS: a }), encoding: "utf8" });
  const out = r.stdout || "", named = out.split("\n").some((l) => l.startsWith("FAIL " + expect)), clean = r.status === 1 && /\d+ passed, \d+ failed/.test(out);
  const ok = named && clean; if (ok) caught++;
  console.log(`${ok ? "caught" : "MISSED"}  ${label}  (exit ${r.status}${named ? "" : ", expected FAIL not printed"}${/HARNESS ERROR/.test(out) ? ", harness crashed" : ""})`);
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${caught} of ${FAULTS.length} planted faults caught by their named check`);
process.exit(caught === FAULTS.length ? 0 : 1);
