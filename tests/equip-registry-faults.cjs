// Planted faults for the equipment-stat registry. Each one breaks a rule on a copy of the JS reader or the Python
// builder/classifier, then requires the registry tests to FAIL for that rule (a crash does not count as a catch).
// Usage: node tests/equip-registry-faults.cjs
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const ROOT = path.join(__dirname, "..");
const JS = path.join(ROOT, "assets/equip-registry.js"), PY = path.join(ROOT, "tools/gamedata/equip_registry.py");
const FAULTS = [
  // [name, file, find, replace, expected failing test text]
  ["attack capped at 8 (the Work Gloves symptom)", "js", "stats[k] = v;", "if (k === \"ATT\" && v > 8) v = 8; stats[k] = v;", "kept exactly"],
  ["+4 and above folded into one '4+' group", "js", "return k + \"=\" + (stats[k] == null ? \"?\" : stats[k]);", "return k + \"=\" + (stats[k] == null ? \"?\" : stats[k] >= 4 ? \"4+\" : stats[k]);", "different variants"],
  ["two-digit stat read as its last digit", "js", "stats[k] = v;", "if (v >= 10) v = v % 10; stats[k] = v;", "differs from"],
  ["unknown stat becomes 0", "js", "var v = k in got ? got[k] : (complete ? 0 : null);", "var v = k in got ? (got[k] == null ? 0 : got[k]) : 0;", "unknown"],
  ["finding D: caller's 'complete' trusted without the slots line", "js", "var complete = !!(obs && obs.tooltip_complete) && sl !== null;", "var complete = !!(obs && obs.tooltip_complete);", "reviewer case: WDEF 6 only"],
  ["finding D: a missing base-stat line read as 0", "js", "if (!(k in got) && complete && (base[k] || 0) - natRange(base[k] || 0) > 0) {", "if (false) {", "not 0"],
  ["finding D: Python trusts 'complete' without the slots line", "pyc", "    complete = bool(obs.get(\"tooltip_complete\")) and sl is not None", "    complete = bool(obs.get(\"tooltip_complete\"))", "same in JS and Python"],
  ["unread slots treated as clean", "js", "if (used === null) cond = \"unknown\";", "if (used === null) cond = \"clean\";", "never clean"],
  ["copies above the ceiling dropped", "js", "if (cv !== null && cv !== undefined && v > cv) flags.push(\"above_computed_ceiling:\" + k);", "if (cv !== null && cv !== undefined && v > cv) { stats[k] = null; unknown.push(k); return; }", "kept exactly"],
  ["roll band capped at 4 instead of 5", "py", "return min(base // 10 + 1, 5) if base and base > 0 else 0", "return min(base // 10 + 1, 4) if base and base > 0 else 0", "roll band"],
  ["one stat for every class", "py", "        out[cl] = seen", "        out[cl] = seen\n    out = {cl: out[classes[0]] for cl in out}", "own main stat"],
  ["market evidence ignored", "py", "        for k in sorted(priced.get(it[\"name\"], {}), key=STATS.index):", "        for k in []:", "evidence beats the table"],
  ["conflict overwrites the item-list value", "py", "                    if gb.get(k) != it[\"base\"].get(k):", "                    if gb.get(k) != it[\"base\"].get(k) and k in gb:\n                        it[\"base\"][k] = gb[k]\n                    if False:", "silently overwrites"],
  ["private requirements leak into the public build", "py", "            if not a.public:\n                it[\"req_stats\"]", "            if True:\n                it[\"req_stats\"]", "no stat requirements"],
  ["item list alone called VERIFIED", "py", "        elif base or slots:\n            status = \"PROVISIONAL\"", "        elif base or slots:\n            status = \"VERIFIED\"", "never called VERIFIED"],
  ["a client scroll gain that differs is ignored", "py", "\"CONFLICTING\" if sc_chk and sc_chk[\"differ\"] else \"CORROBORATED\"", "\"CORROBORATED\"", "makes the slot CONFLICTING"],
  ["a shared name resolved to the first item with it", "js", "return { name: name, candidates: keep.map(", "keep = scored.slice(0, 1); return { name: name, candidates: keep.map(", "resolves to the top"],
  ["different items with one name merged into one price", "js", "var same = keep.length > 1 && keep.every(", "var same = keep.length > 1 || keep.every(", "never gets a shared price id"],
  ["zeros from a complete read flagged (thread 02's false alarm)", "js", "{ if (v !== 0) flags.push(\"stat_this_item_cannot_have:\" + k); return; }", "{ flags.push(\"stat_this_item_cannot_have:\" + k); return; }", "no flags"],
  ["JS and Python disagree (Python unknown becomes 0)", "pyc", "        v = got.get(k) if k in got else (0 if complete else None)", "        v = got.get(k) if k in got else 0", "same in JS and Python"],
  // consumer contract (tests/equip-registry-contract.cjs)
  ["classify answer changed without a version bump", "js", "if (cv !== null && cv !== undefined && v > cv) flags.push(\"above_computed_ceiling:\" + k);", "if (cv !== null && cv !== undefined && v > cv + 1) flags.push(\"above_computed_ceiling:\" + k);", "without a classifier version bump", "contract"],
  ["Python classifier version left behind", "pyc", "CLASSIFIER_VERSION = \"2026-12-19.c6d\"", "CLASSIFIER_VERSION = \"2026-12-19.c5\"", "versions match", "contract"],
  ["slim slice leaks build notes", "slim", "o[\"ceiling_for_flagging_only\"] = {s: {\"value\": c.get(\"value\")}", "o[\"sources\"] = it.get(\"sources\"); o[\"ceiling_for_flagging_only\"] = {s: {\"value\": c.get(\"value\")}", "slim carries no sources", "contract"],
  ["slim builder accepts the private registry", "slim", "    if reg.get(\"public_variant\") is not True:", "    if False:", "refuses a private", "contract"],
  ["slim slice drops the scroll table", "slim", "CAT_KEYS = (\"weapon\", \"scroll_lines\",", "CAT_KEYS = (\"weapon\",", "slim and full give the same answer", "contract"],
];
let caught = 0, missed = 0;
const SLIMPY = path.join(ROOT, "tools/gamedata/equip_registry_slim.py");
for (const [name, kind, find, repl, expect, script] of FAULTS) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "erf-"));
  const src = kind === "js" ? JS : kind === "slim" ? SLIMPY : PY, dst = path.join(dir, kind === "js" ? "equip-registry.js" : kind === "slim" ? "equip_registry_slim.py" : "equip_registry.py");
  if (kind === "slim") fs.copyFileSync(PY, path.join(dir, "equip_registry.py"));
  const txt = fs.readFileSync(src, "utf8");
  if (txt.indexOf(find) < 0) { console.log("MISSED (fault text not found, harness out of date): " + name); missed++; continue; }
  fs.writeFileSync(dst, txt.replace(find, repl));
  const env = Object.assign({}, process.env, kind === "js" ? { ER_JS: dst } : kind === "slim" ? { ER_SLIM: dst } : { PY_REG: dst });
  const cmd = kind === "py" ? ["python3", [path.join(__dirname, "equip_registry_test.py")]] : ["node", [path.join(__dirname, script === "contract" ? "equip-registry-contract.cjs" : "equip-registry.cjs")]];
  const r = cp.spawnSync(cmd[0], cmd[1], { env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || "") + (r.stderr || "");
  const crashed = /Traceback|SyntaxError|ReferenceError|TypeError/.test(r.stderr || "");
  const hit = r.status === 1 && !crashed && out.split("\n").some(l => l.startsWith("FAIL ") && l.indexOf(expect) > -1);
  console.log((hit ? "CAUGHT  " : "MISSED  ") + name + (hit ? "" : "  (exit " + r.status + (crashed ? ", crashed" : "") + ")"));
  hit ? caught++ : missed++;
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log((missed ? "FAILED " : "OK ") + caught + " of " + FAULTS.length + " planted faults caught for the right reason");
process.exit(missed ? 1 : 0);
