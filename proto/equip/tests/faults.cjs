#!/usr/bin/env node
// Planted faults for the equipment prototype: each one is a copy of the prototype with one deliberate mistake, and the
// named checks in tests/ui.cjs or tests/findings.cjs must fail on it (a crash does not count as catching it). The prototype itself is never
// edited.   NODE_PATH=$(npm root -g) node proto/equip/tests/faults.cjs
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const SRC = path.join(__dirname, "..");
const FAULTS = [
  ["F1 stats capped at 8", "equip-model.js", 'if (typeof v === "number") return isFinite(v) ? v : null;', 'if (typeof v === "number") return isFinite(v) ? Math.min(v, 8) : null;', ["every-value-findable-table"]],
  ['F2 values of 4 and up merged into one "or more" step', "equip-model.js", "var v = total(item, c, k); if (v == null) { unknown++; return; }", "var v = total(item, c, k); if (v == null) { unknown++; return; } if (v > 4) v = 4;", ["every-value-own-ladder-step"]],
  ["F3 an unread stat becomes 0 (finding D)", "equip-model.js", "    if (c.left == null) return null;\n    var b = item.base[k] || 0;\n    return b - natRange(b) <= 0 ? 0 : null;", "    return 0;", ["unread-stat-not-zero", "finding-D"]],
  ["F4 unread slots called clean", "equip-model.js", 'if (!c.x || c.used == null) return "unknown";', 'if (!c.x) return "unknown"; if (c.used == null) return "clean";', ["unread-slots-not-clean"]],
  ["F5 a neighbour's price shown for a value with no listing", "app.js", "h += '<p class=\"msg none\">No ' + esc(what) + \" listed now.\";", "h += '<p class=\"msg none\">No ' + esc(what) + \" listed now.\" + (A && A.listedElsewhere.length ? \" Typical: \" + M.fmt(M.ladder(it, A.stat.k).steps.filter(function (s) { return s.now.length; }).slice(-1)[0].cheapest) + \".\" : \"\");", ["no-listing-no-neighbour-price"]],
  ["F6 search reads one digit only", "equip-model.js", /\\\\d\{1,3\}/g, "\\\\d", ["every-value-findable-table"]],
  ["F7 copies 4x above the item's middle price dropped", "equip-model.js", "rows.push({ item: it, c: c });", "if (!it._mid) it._mid = median(it.copies.filter(function (x) { return x.x; }).map(function (x) { return x.u; })); if (c.u > it._mid * 4) return; rows.push({ item: it, c: c });", ["ten-plus-no-ceiling"]],
  ["F8 a kind word (gloves) is ignored", "equip-model.js", "var kd = kindOf(ws2[i]);", "var kd = null;", ["pack-15-att-gloves-not-a-scroll"]],
  ["F9 a bonus shown instead of the total", "equip-model.js", 'if (typeof v === "number") return isFinite(v) ? v : null;', 'if (typeof v === "number") return isFinite(v) ? v - (item.base[k] || 0) : null;', ["stat-shown-is-total-not-bonus"]],
  ["F10 phone rows wider than the screen", "app.css", "  .tA tr.grp { display: block;", "  .tA tr { min-width: 560px; }\n  .tA tr.grp { display: block;", ["phone-nothing-cut-off-phone-a"]],
  ["F11 a sale labelled as an asking price", "app.js", 'function priceLabel(c) { return c.k === "sold" ? "Sold for" : "Asking"; }', 'function priceLabel(c) { return "Asking"; }', ["sale-labelled-sold"]],
  ["F12 an unread copy shown as 0 ATT", "equip-model.js", "    if (!c || !c.x) return null;\n    var v", "    if (!c || !c.x) return 0;\n    var v", ["unread-copy-shows-not-read"]],
  ["F13 whole numbers lose their zeros: 100M shows as 1M (finding A)", "equip-model.js", 'function trimDec(s) { return s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\\.$/, ""); }', 'function trimDec(s) { return s.replace(/\\.?0+$/, ""); }', ["finding-A"]],
  ["F14 one seller's three sales become an estimate (finding B)", "model/equip-evidence.js", "if (sold.length >= RULES.sold_min && nSaleSellers >= RULES.sold_sellers) {", "if (sold.length >= RULES.sold_min) {", ["finding-B"]],
  ["F15 a sale with no seller counts as another seller (finding C)", "model/equip-evidence.js", "soldRows.forEach(function (r) { if (r.seller) saleSellers[r.seller] = 1; });", "soldRows.forEach(function (r) { saleSellers[r.seller || String(Math.random())] = 1; });", ["finding-C"]],
  ["F16 future-dated and negative rows accepted (finding E)", "equip-model.js", "    if (!c || typeof c.u !== \"number\" || !isFinite(c.u) || c.u <= 0) return false;", "    return true;", ["finding-E"]],
  ["F17 slots left ignored: a mixed step called exact (finding F)", "equip-model.js", 's.exact = lefts.length <= 1 && lefts[0] !== "?";', "s.exact = true;", ["finding-F"]],
];
function copyDir(a, b) { fs.mkdirSync(b, { recursive: true }); for (const n of fs.readdirSync(a)) { if (n === "tests") continue; const s = path.join(a, n), d = path.join(b, n); fs.statSync(s).isDirectory() ? copyDir(s, d) : fs.copyFileSync(s, d); } }
let caught = 0; const rows = [];
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null, RUN = FAULTS.filter((f) => !ONLY || ONLY.includes(f[0].split(" ")[0]));
for (const [name, file, from, to, want] of RUN) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "equip-fault-")); copyDir(SRC, dir);
  const f = path.join(dir, file), before = fs.readFileSync(f, "utf8"), after = before.replace(from, to);
  if (after === before) { rows.push(name + ": NOT PLANTED (text not found)"); continue; }
  fs.writeFileSync(f, after);
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, "ui.cjs")], { env: Object.assign({}, process.env, { EQUIP_DIR: dir, ONLY: "" }), encoding: "utf8", timeout: 900000 });
  const failedChecks = ((/failed: (.*)$/m.exec(r.stdout) || [])[1] || "").split(", ").filter(Boolean);
  if (process.env.FAULTS_DEBUG) console.error("[" + name + "] ui status " + r.status + " " + (r.error ? r.error.code : "") + "\n" + (r.stdout || "").split("\n").slice(-4).join("\n") + (r.stderr || "").slice(0, 400));
  // the review findings A-F, run on the same faulty copy of the model (tests/findings.cjs)
  const fr = cp.spawnSync(process.execPath, [path.join(__dirname, "findings.cjs"), path.join(dir, "equip-model.js")], { encoding: "utf8", timeout: 120000 });
  const fx = [...new Set([...(fr.stdout || "").matchAll(/^FAIL ([A-F]) /gm)].map((m) => "finding-" + m[1]))];
  if (fr.status !== 0 && fr.status !== 1) r.status = 2, r.stdout += "\nCRASH findings.cjs " + (fr.stderr || "").split("\n")[0];
  failedChecks.push(...fx);
  const hit = r.status !== 2 && want.every((w) => failedChecks.indexOf(w) >= 0);
  if (hit) caught++;
  rows.push((hit ? "CAUGHT " : r.status === 2 ? "CRASHED " : "MISSED ") + name + "  -> failed: " + (failedChecks.join(", ") || "(none)") + (r.status === 2 ? "  " + (r.stdout + r.stderr).split("\n").filter((l) => /CRASH/.test(l)).join(" ").slice(0, 200) : ""));
  fs.rmSync(dir, { recursive: true, force: true });
}
rows.forEach((l) => console.log(l));
console.log(caught + " of " + RUN.length + " planted faults caught by the named checks");
process.exit(caught === RUN.length ? 0 : 1);
