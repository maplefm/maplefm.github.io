// Every price formatter the market board uses, over the whole meso range (Cycle 6, section 9 / finding A class).
// The functions are read out of assets/board.js as shipped (not copied), run in Node, and checked against an independent
// reading of what they print: the printed amount, read back, must stay within the printed precision of the exact value,
// and must never change the price's size (no 100,000,000 shown as 1M). Boundaries where the unit or the number of
// decimals changes are tried on both sides, plus 20,000 log-spread values from 1 to 99 billion.
//   node tests/xsurface/formatters.cjs [path/to/board.js]
const fs = require("fs"), path = require("path");
const SRC = process.argv[2] || path.join(__dirname, "..", "..", "assets", "board.js");
const src = fs.readFileSync(SRC, "utf8");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x).slice(0, 600))); if (!c) fails++; };
function grab(name) {      // the function's own text, by brace matching from "function name("
  const i = src.indexOf("function " + name + "("); if (i < 0) return null;
  let d = 0, j = src.indexOf("{", i);
  for (let k = j; k < src.length; k++) { if (src[k] === "{") d++; else if (src[k] === "}") { d--; if (!d) return src.slice(i, k + 1); } }
  return null;
}
const F = {};
for (const n of ["fmt", "short"]) { const t = grab(n); ok("board.js has " + n + "()", !!t); if (t) F[n] = new Function(t + "; return " + n + ";")(); }
// independent reader: "1.25B", "110M", "99.9K", "1,234", "0.5"
function readBack(s) {
  const m = /^(-?[\d,]*\.?\d+)\s*([KMB]?)$/.exec(String(s).trim()); if (!m) return null;
  const v = Number(m[1].replace(/,/g, "")), u = { "": 1, K: 1e3, M: 1e6, B: 1e9 }[m[2]];
  const dec = (m[1].split(".")[1] || "").length;
  return { v: v * u, half: 0.5 * Math.pow(10, -dec) * u, unit: m[2] };
}
const vals = new Set([0.5, 1, 2, 9, 10, 99, 100, 999, 1000, 9999, 10000, 10001, 99949, 99950, 99999, 100000, 999499, 999500, 999999, 1e6, 1000001, 1050000, 9949999, 9950000, 9999999, 1e7, 1e8, 1.1e8, 1.2e8, 1.5e8, 2e8, 5e8, 9.999e8, 999499999, 999500000, 999900000, 1e9, 1.01e9, 2.5e9, 9.99e9, 1e10, 2.147483647e9, 9.9e10]);
let x = 1; for (let k = 0; k < 20000; k++) { x = Math.exp(Math.random() * Math.log(9.9e10)); vals.add(Math.round(x)); }
const bad = { short: [], fmt: [] };
for (const n of vals) {
  if (F.short) {
    const s = F.short(n), r = readBack(s), exact = n > 0 && n < 10 && Math.round(n) !== n ? n : Math.round(n);
    // the printed precision: what the last digit shown is worth, plus the 999,500 -> "1M" roll-up rule (half a unit)
    if (!r || Math.abs(r.v - exact) > r.half + 1e-9 || (exact >= 1 && (r.v / exact > 1.0051 || r.v / exact < 0.9949))) bad.short.push([n, s]);
  }
  if (F.fmt) { const s = F.fmt(n), r = readBack(s); const exact = n > 0 && n < 10 && Math.round(n) !== n ? Math.round(n * 100) / 100 : Math.round(n); if (!r || r.v !== exact) bad.fmt.push([n, s]); }
}
ok("short(): every value prints within its shown precision and keeps its size (" + vals.size + " values, 1 to 99B)", bad.short.length === 0, bad.short.slice(0, 12));
ok("fmt(): every value prints exactly, with thousands commas (" + vals.size + " values)", bad.fmt.length === 0, bad.fmt.slice(0, 12));
const reviewer = [[1e8, "100M"], [1.1e8, "110M"], [1.2e8, "120M"], [1.5e8, "150M"], [2e8, "200M"], [5e8, "500M"], [9.999e8, "999.9M"]];
ok("short(): the reviewer's seven values print as their own size", F.short && reviewer.every(([n, want]) => { const r = readBack(F.short(n)); return r && Math.abs(r.v - n) / n < 0.006; }), F.short && reviewer.map(([n]) => [n, F.short(n)]));
console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
