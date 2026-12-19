// Planted faults for the equipment view: each copies assets/equip-view.js into an overlay folder with one deliberate
// defect, runs tests/equip-view-rc.cjs against it (SITE_OVERLAY) and requires the named check to fail. A crash counts
// as a miss, never as a catch.   NODE_PATH=$(npm root -g) node tests/equip-view-faults.cjs   (ONLY=G1,G3 for some)
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process");
const R = path.join(__dirname, ".."), SRC = path.join(R, "assets", "equip-view.js");
const FAULTS = [
  ["G1 a missing stat on a partial read becomes 0 (finding D)", 'if (typeof x.SLOTS !== "number") return null;', 'if (typeof x.SLOTS !== "number") return 0;', ["windia mixed-slots-priced-per-group"]],   // a 0 that should be unknown moves copies into the 0 row: its count no longer matches this test's own reading
  ["G2 an estimate from too few sales or one seller (findings B, C)", "EV = r[0]; REGC = r[1];", "EV = r[0]; if (EV) { EV.RULES.sold_min = 1; EV.RULES.sold_sellers = 1; } REGC = r[1];", ["windia no-estimate-without-evidence"]],
  ["G3 values from 8 up merged into one '8 or more' row (Cycle 5 root cause)", "var t = total(name, c.l, k); if (t == null) return; (vals[t]", "var t = total(name, c.l, k); if (t == null) return; if (t > 8) t = 8; (vals[t]", ["windia highest-listed-value-has-a-row"]],
  ["G4 only the short price, no full number (finding A)", 'function exact(n) { return typeof n === "number" && isFinite(n) ? Math.round(n).toLocaleString("en-US") + " mesos" : ""; }', 'function exact(n) { return ""; }', ["windia full-meso-number-shown"]],
  ["G5 a typed filter rewritten as a number", "s[keyT] = x.value; s[key] = x.value;", "s[keyT] = String(num(x.value) == null ? \"\" : num(x.value)); s[key] = s[keyT];", ["windia typed-filter-kept"]],
  ["G6 a value's cheapest taken from the whole item", "cheapest: nowL.length ? Math.min.apply(null, nowL.map(function (c) { return c.l.u; })) : null,", "cheapest: nowL.length ? Math.min.apply(null, cs.filter(function (c) { return c.kind === \"now\"; }).map(function (c) { return c.l.u; })) : null,", ["windia cheapest-by-own-value"]],
  ["G7 the search's numbers not carried into the card", 'if (w.ge) { s.min = String(w.v); s.minT = String(w.v); } else s.exact = w.v;', "", ["desktop search-10plus-narrows"]],
  ["G8 phone rows that never wrap", '" .eqv table.eq-ct tr{display:block;', '" .eqv table.eq-ct tr{display:block;white-space:nowrap;min-width:720px;', ["phone card-fits-and-taps", "phone no-sideways-scroll"]],
  ["G9 a row mixing slots left shows one blended price (thread 04)", 'if (r.mixed) { cp.appendChild(el("span", "eq-conf", r.now ? "By slots left, below" : "none")); }', 'if (false) {}', ["windia mixed-slots-no-single-price"]],
  ["G10 a slot group priced from the whole row (thread 04)", "cheapest: ln.length ? Math.min.apply(null, ln.map(function (c) { return c.l.u; })) : null, ev: lev", "cheapest: ln.length ? Math.min.apply(null, nowL.map(function (c) { return c.l.u; })) : null, ev: lev", ["windia mixed-slots-priced-per-group"]],
];
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null, RUN = FAULTS.filter((f) => !ONLY || ONLY.includes(f[0].split(" ")[0]));
let caught = 0; const rows = [];
for (const [name, from, to, want] of RUN) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eqv-fault-")), f = path.join(dir, "assets", "equip-view.js");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const before = fs.readFileSync(SRC, "utf8"), after = before.replace(from, to);
  if (after === before) { rows.push("NOT PLANTED " + name); continue; }
  fs.writeFileSync(f, after);
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, "equip-view-rc.cjs")], { env: Object.assign({}, process.env, { SITE_OVERLAY: dir }), encoding: "utf8", timeout: 900000 });
  const failed = [...(r.stdout || "").matchAll(/^FAIL (.+?)  /gm)].map((m) => m[1]);
  const hit = r.status === 1 && want.every((w) => failed.includes(w));
  if (hit) caught++;
  rows.push((hit ? "CAUGHT " : r.status === 2 ? "CRASHED " : "MISSED ") + name + "  -> failed: " + (failed.join(", ") || "(none)"));
  fs.rmSync(dir, { recursive: true, force: true });
}
rows.forEach((l) => console.log(l));
console.log(caught + " of " + RUN.length + " planted faults caught by the named checks");
process.exit(caught === RUN.length ? 0 : 1);
