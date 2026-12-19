// Planted faults for finding J on the card: each copies assets/equip-view.js into an overlay folder with one deliberate
// defect, runs tests/finding-j/card-scenarios.cjs against it (SITE_OVERLAY) and requires the named checks to fail. A
// crash counts as a miss, never as a catch.   NODE_PATH=$(npm root -g) node tests/finding-j/card-faults.cjs  (ONLY=K1,K3)
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process");
const SRC = path.join(__dirname, "..", "..", "assets", "equip-view.js");
const FAULTS = [
  ["K1 a version 1 public copy (pooled middles) is used", 'ex = i.ex && i.ex.sv === 2 && REG && REG.version && i.ex.rv === REG.version ? i.ex : null;', "ex = i.ex || null;", ["J9 a version 1 public copy is ignored"]],
  ["K2 versions the engine names are not shown when nothing is listed (the reviewer's case)", "if (xr) (xr.line_keys || []).forEach(", "if (false) (xr.line_keys || []).forEach(", ["J1 no listings now: 9 ATT is two versions, never one price"]],
  ["K3 a version with an unread part counts as exact", 'function keyExact(key) { if (!key || String(key).indexOf("?") > -1) return false;', "function keyExact(key) { if (!key) return false;", ["J11 own sales with slots not read: no estimate"]],
  ["K4 versions grouped by slots left only (Cycle 6 rule)", 'var key = c.cond.key || "?"; if (!groups[key])', 'var key = (c.cond.key || "?").replace(/^([^|]*)\\|[^|]*\\|([^|]*)\\|.*$/, "$1|$2"); if (!groups[key])', ["J2 one listing now: still two versions, no pooled price"]],
  ["K5 sales with no exact line folded into the version left", "if (xr && xr.pooled && lines.length < 2) lines.push(", "if (false) lines.push(", ["J16 sales with no exact line: their own group, the row is never one price"]],
  ["K6 compare shows the row's answer, not the copy's own version", "var gl = r.mixed ? r.lines.filter(", "var gl = false ? r.lines.filter(", ["J12 compare: each copy gets its own version's estimate"]],
  ["K7 a not-exact version still shows its sales' middle", "    if (!ln.exact) {\n", "    if (false) {\n", ["J11 own sales with slots not read: no estimate"]],
  ["K8 a public copy from another registry version is used", "i.ex.sv === 2 && REG && REG.version && i.ex.rv === REG.version ? i.ex : null", "i.ex.sv === 2 ? i.ex : null", ["J17 another registry version: the public copy is not used", "J17 no registry: the public copy is not used"]],
];
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null, RUN = FAULTS.filter((f) => !ONLY || ONLY.includes(f[0].split(" ")[0]));
let caught = 0; const rows = [];
for (const [name, from, to, want] of RUN) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fj-fault-")), f = path.join(dir, "assets", "equip-view.js");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const before = fs.readFileSync(SRC, "utf8"), after = before.replace(from, to);
  if (after === before) { rows.push("NOT PLANTED " + name); continue; }
  fs.writeFileSync(f, after);
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, "card-scenarios.cjs")], { env: Object.assign({}, process.env, { SITE_OVERLAY: dir }), encoding: "utf8", timeout: 900000 });
  const failed = [...(r.stdout || "").matchAll(/^FAIL (.+?)  /gm)].map((m) => m[1]);
  const hit = r.status === 1 && want.every((w) => failed.includes(w));
  if (hit) caught++;
  rows.push((hit ? "CAUGHT " : r.status === 2 ? "CRASHED " : "MISSED ") + name + "  -> failed: " + (failed.join(", ") || "(none)"));
  fs.rmSync(dir, { recursive: true, force: true });
}
rows.forEach((l) => console.log(l));
console.log(caught + " of " + RUN.length + " planted faults caught by the named checks");
process.exit(caught === RUN.length ? 0 : 1);
