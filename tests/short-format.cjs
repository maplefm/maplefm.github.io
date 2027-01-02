// The board's short price format (K/M/B) never puts a bigger price under a smaller one, and stays within 0.5% of the
// whole number. Before this, 9,949,999 printed "9.95M" but 9,950,000 printed "9.9M" (toFixed on 9.95).
// Run: node tests/short-format.cjs [path/to/board.js]
const fs = require("fs"), path = require("path");
const src = fs.readFileSync(process.argv[2] || path.join(__dirname, "..", "assets", "board.js"), "utf8");
const a = src.indexOf("function short(n)"); let d = 0, i = src.indexOf("{", a);
for (; i < src.length; i++) { if (src[i] === "{") d++; if (src[i] === "}" && --d === 0) break; }
const short = new Function(src.slice(a, i + 1) + "; return short;")();
const val = (s) => { const m = /^([\d.,]+)([KMB]?)$/.exec(s); return parseFloat(m[1].replace(/,/g, "")) * ({ "": 1, K: 1e3, M: 1e6, B: 1e9 })[m[2]]; };
const xs = new Set([9949999, 9950000, 9994999, 9995000, 999499, 999500, 99949, 99950, 999499999, 999500000, 1005000000]);
for (let e = 4; e <= 10; e++) for (let k = 1000; k < 10000; k += 7) xs.add(Math.round(k * Math.pow(10, e - 4)));
for (let n = 9900000; n <= 10100000; n += 2500) xs.add(n);
const ns = [...xs].sort((p, q) => p - q); let bad = [], worst = 0, prev = null;
for (const n of ns) { const s = short(n), v = val(s); worst = Math.max(worst, Math.abs(v - n) / n); if (prev && v < prev[1]) bad.push([prev[0], prev[2], n, s]); prev = [n, v, s]; }
const fixed = [[9949999, "9.95M"], [9950000, "9.95M"], [9995000, "10M"], [2070000, "2.07M"], [999500, "1M"], [99950, "100K"], [1005000000, "1.01B"]];
const miss = fixed.filter(([n, s]) => short(n) !== s).map(([n, s]) => [n, short(n), "want " + s]);
console.log("values", ns.length, "worst", (worst * 100).toFixed(3) + "%", "out of order", bad.length, bad.slice(0, 3), "wrong", miss);
// the Deals page keeps one decimal up to 1M by its own design, but rolls up and keeps its order too: 999,960 is 1M, not 1000K
const dl = fs.readFileSync(path.join(__dirname, "..", "assets", "deals.js"), "utf8"), line = (n) => dl.split("\n").filter((x) => x.trim().indexOf("function " + n + "(") === 0)[0];
const M = new Function(line("trim") + line("M") + "; return M;")(); let dbad = [], dp = null;
for (const n of ns.filter((n) => n < 9.99e9)) { const s = M(n), v = val(s); if (/^1000/.test(s) || (dp && v < dp[0])) dbad.push([n, s]); dp = [v, s]; }
console.log("Deals page: 1000K or out of order", dbad.length, dbad.slice(0, 3));
process.exit(bad.length || miss.length || worst > 0.005 || dbad.length ? 1 : 0);
