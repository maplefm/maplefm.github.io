// Planted faults: each one breaks the Maple Island rule in a copy of assets/classic-dmg.js, and the named check in
// tests/maple-island.cjs must fail on it. A run that crashes, or fails a different check, does not count.
// Run: node tests/maple-island-faults.cjs [world.json]
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const ROOT = path.join(__dirname, ".."), SRC = fs.readFileSync(path.join(ROOT, "assets", "classic-dmg.js"), "utf8");
const FAULTS = [
  ["the island filter is gone", "var isl = onMapleIsland(m); if (isl !== (where === \"island\")) { if (isl) off++; return; }", "var isl = false;",
    "no island map in ranked or \"not ranked\" lists"],
  ["unknown departure counts as still on the island", "o && o.island === true ? \"island\" : \"left\"", "o && o.island !== false ? \"island\" : \"left\"",
    "unknown departure status leaves the island out"],
  ["a job no longer forces \"left\"", "return fam === \"Beginner\" && o && o.island === true", "return o && o.island === true",
    "a character with a job never gets island maps"],
  ["the left-out count is never kept", "if (isl) off++; return;", "return;", "reports how many island maps it left out"]
];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mi-faults-"));
let bad = 0;
for (const [name, from, to, expect] of FAULTS) {
  if (!SRC.includes(from)) { console.log("FAIL planted fault could not be placed (engine changed?): " + name); bad++; continue; }
  const f = path.join(tmp, "classic-dmg.js"); fs.writeFileSync(f, SRC.replace(from, to));
  const r = cp.spawnSync("node", [path.join(__dirname, "maple-island.cjs")].concat(process.argv[2] ? [process.argv[2]] : []), { env: { ...process.env, ENGINE: f }, encoding: "utf8" });
  const out = r.stdout || "", caught = out.split("\n").filter((l) => l.startsWith("FAIL ") && l.includes(expect));
  const clean = r.status === 1 && /\d+ failed\s*$/.test(out.trim());   // finished and reported, not crashed
  const pass = caught.length > 0 && clean;
  console.log((pass ? "ok   " : "FAIL ") + `planted fault "${name}" caught by "${expect}"` + (pass ? ` (${caught.length} line${caught.length > 1 ? "s" : ""})` : ` | exit ${r.status} ${(r.stderr || "").slice(0, 200)}`));
  if (!pass) bad++;
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(bad ? `${bad} failed` : "all passed"); process.exit(bad ? 1 : 0);
