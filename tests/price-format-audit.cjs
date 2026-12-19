// Every price formatter on the site, the Worker, the scanner and the page generators, run over the whole meso range.
// Cycle 6 finding A: the equipment prototype's fmt() printed 100,000,000 as "1M" (a whole-number "100" lost its zeros).
// This audit takes each formatter's own source text from its file (nothing copied by hand), runs it on every unit
// boundary, every round number from 1 to 999 in K, M and B, 1/100 fractions and 20,000 seeded random prices from
// 0.01 to 2,147,483,647 (the game's meso cap), reads the printed text back as a number and checks:
//   magnitude  the printed value is within 50% of the real one: 100M must never read as 1M or 10M (FAIL)
//   coarse     more than 5% off but the right size, such as 1,499 shown as "1K" (reported)
//   unit       never "1000K" / "1000M" (the next unit up should take over)
//   parse      the text reads as a number at all
//   fractions  (noted, not failed) prices under 10 mesos, such as 0.5 each for a stack, rounded to a whole meso
// Exit 1 when any formatter fails magnitude or parse. Coarse, unit overflow and fractions are reported, not failed.
//   node tests/price-format-audit.cjs [--json out.json] [--root dir]
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), cp = require("child_process");
const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const ROOT = opt("--root") || path.join(__dirname, "..");
const MAX = 2147483647;

// where each formatter lives, and what a player or operator sees it on
const JS = [
  { id: "board.short", file: "assets/board.js", find: /function short\(n\) \{/, deps: [], seen: "market board, item card, charts, deals (every board price)" },
  { id: "fmprice.meso", file: "assets/fmprice.js", find: /function meso\(n\) \{/, seen: "quest and crafting lists (live FM prices)" },
  { id: "item-live.meso", file: "item/live.js", find: /function meso\(n\) \{/, seen: "static item pages, live price swap" },
  { id: "item-live.record", file: "item/live.js", find: /var f = function \(n\) \{/, seen: "static item pages, record price line" },
  { id: "items-hub.meso", file: "items/index.js", find: /function meso\(n\) \{/, deps: [[/function trim0\(x\) \{/]], seen: "items hub" },
  { id: "quests.meso", file: "quests.html", find: /function meso\(n\) \{/, deps: [[/function trim0\(x\) \{/]], seen: "quests page" },
  { id: "market.meso", file: "market.html", find: /function meso\(n\) \{/, seen: "member market page" },
  { id: "shop.meso", file: "shop.html", find: /function meso\(n\) \{/, seen: "shop page" },
  { id: "report.short", file: "report.html", find: /function short\(n\) \{/, seen: "market report page" },
  { id: "map.short", file: "map.html", find: /function short\(n\) \{/, deps: [[/function fmt\(n\) \{/]], seen: "map / training page (meso per hour)" },
  { id: "sitesearch.short", file: "assets/sitesearch.js", find: /function short\(n\) \{/, deps: [[/function fmt\(n\) \{/]], seen: "site search box (every page)" },
  { id: "builds.fmt", file: "builds/warrior/index.html", find: /const fmt=n=>/, seen: "class build guides (gear costs), all builds/*" },
  { id: "builds.meso", file: "builds/warrior/index.html", find: /function meso\(n\)\{/, seen: "class build guides" },
  { id: "scan.short", file: "scan/scan.js", find: /function short\([nv]\) \{/, deps: [[/function num\(n\) \{/]], seen: "browser scanner tab" },
  { id: "admin.M", file: "admin/index.html", find: /function M\(n\) \{/, seen: "admin (owner only)" },
  { id: "admin-live.money", file: "admin/live/index.html", find: /function money\(n\) \{/, seen: "admin live feed (owner only)" },
  { id: "admin-payouts.M", file: "admin/payouts/index.html", find: /function M\(n\) \{/, seen: "admin payouts (owner only)" },
  { id: "contribute.M", file: "contribute.html", find: /function M\(n\) \{/, seen: "contribute / earn page" },
  { id: "worker.meso", file: "worker/src/index.js", find: /const meso = \(n\) =>/, seen: "Discord /price replies and deal posts" },
  { id: "worker.partner-k", file: "worker/src/index.js", find: /const k = \([vn]\) => [({]/, seen: "Reddit/partner reply roll prices" },
  { id: "worker.report-k", file: "worker/src/index.js", find: /const k = \([vn]\) => [({]/, nth: 1, seen: "weekly market report post" },
  { id: "worker.market-meso", file: "worker/src/market.js", find: /const meso = \(n\) =>/, seen: "member market messages" },
  { id: "worker.earn-fmtM", file: "worker/src/earn.js", find: /export function fmtM\(n\) \{/, strip: /^export /, seen: "Earn pay messages" },
  { id: "proto.equip.fmt", optional: true, file: "proto/equip/equip-model.js", find: /function fmt\(n\) \{/, seen: "equipment prototype (Cycle 5)" },
];
const PY = [
  { id: "itempages.meso", file: "tools/itempages.py", name: "meso", deps: ["_trim"], seen: "static item pages (built daily)" },
  { id: "worldpages.meso", file: "tools/worldpages.py", name: "meso", deps: ["_trim"], seen: "world pages /windia/ /zenith/" },
  { id: "builds-batch2.mesos", file: "builds/tools/batch2.py", name: "mesos", seen: "build guide generator" },
  { id: "builds-stars.mesos", file: "builds/tools/starspage.py", name: "mesos", seen: "throwing star guide generator" },
  { id: "watcher.short_meso", file: "scan/py/watcher.py", name: "short_meso", int: true, seen: "desktop FM Watcher overlay" },
  { id: "discord.meso", file: "tools/discord.py", name: "meso", seen: "Discord posts (exact, with commas)" },
];

// extract a definition's source: a braced body, or a one-line arrow
function grab(src, re, nth) {
  let m = null; if (nth) { const g = new RegExp(re.source, "g"); for (let k = 0; k <= nth; k++) { m = g.exec(src); if (!m) return null; } } else m = re.exec(src); if (!m) return null;
  let i = m.index, line = src.indexOf("\n", i); if (line < 0) line = src.length;
  const head = src.slice(i, line), arrow = head.indexOf("=>"), brace = head.indexOf("{");
  if (arrow >= 0 && (brace < 0 || brace > arrow) && !/=>\s*\{/.test(head)) return head.replace(/;\s*$/, "");
  let d = 0, q = null;
  for (let j = i + brace; j < src.length; j++) {
    const c = src[j];
    if (q) { if (c === "\\") { j++; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === "`") { q = c; continue; }
    if (c === "{") d++; else if (c === "}" && --d === 0) return src.slice(i, j + 1);
  }
  return null;
}
function jsFn(e, root) {
  const src = fs.readFileSync(path.join(root, e.file), "utf8");
  let body = grab(src, e.find, e.nth); if (!body) throw new Error("definition not found");
  if (e.strip) body = body.replace(e.strip, "");
  const deps = (e.deps || []).map((d) => grab(src, d[0]));
  const name = /^(?:function\s+|(?:const|var|let)\s+)([A-Za-z_$][\w$]*)/.exec(body)[1];
  const ctx = vm.createContext({});
  vm.runInContext(deps.join("\n") + "\n" + body.replace(/^(const|let) /, "var ") + "\n;this.__f = " + name + ";", ctx);
  return ctx.__f;
}

// the values: every boundary, every round number, fractions, and seeded random prices
function values() {
  const v = new Set([0.01, 0.1, 0.5, 0.99, 1, 1.5, 2.25, 9.99, 10, 99, 100, 999, MAX]);
  for (let e = 1; e <= 10; e++) { const p = Math.pow(10, e); [p - 1, p - 0.5, p, p + 1, p * 0.9995, p * 0.99949, p * 0.9999, p * 0.995, p * 0.95].forEach((x) => v.add(Math.round(x * 100) / 100)); }
  for (let k = 1; k <= 999; k++) [1e3, 1e6].forEach((u) => v.add(k * u));
  [1e9, 1.1e9, 1.5e9, 2e9, 2.1e9, 999.9e6, 999.99e6, 99.99e6, 9.999e6, 999.9e3, 99.99e3].forEach((x) => v.add(x));
  let s = 12345; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 20000; i++) v.add(Math.round(Math.exp(Math.log(0.01) + rnd() * (Math.log(MAX) - Math.log(0.01))) * (rnd() < 0.5 ? 1 : 100)) / 100);
  return [...v].filter((x) => x > 0 && x <= MAX).sort((a, b) => a - b);
}
const UNIT = { K: 1e3, M: 1e6, B: 1e9, "": 1 };
function readBack(t) {
  const s = String(t).replace(/<[^>]*>/g, "").replace(/[\uE000\uE001]/g, "").replace(/\s*mesos?$/i, "").trim();
  const m = /^([\d,]*\.?\d+)\s*([KMB]?)$/.exec(s); if (!m) return null;
  return { v: parseFloat(m[1].replace(/,/g, "")) * UNIT[m[2]], mant: parseFloat(m[1].replace(/,/g, "")), unit: m[2] };
}
function judge(id, outs, V) {
  const r = { id, n: V.length, magnitude: [], coarse: [], unit: [], parse: [], frac: [], maxErr: 0 };
  V.forEach((v, i) => {
    const o = outs[i]; if (o === "__ERR__") { r.parse.push([v, "threw"]); return; }
    const b = readBack(o); if (!b) { r.parse.push([v, o]); return; }
    const err = Math.abs(b.v - v) / v; if (Math.abs(b.v - v) >= 1 && err > r.maxErr) r.maxErr = err;
    if (Math.abs(b.v - v) < 1) { if (Math.abs(b.v - v) >= 0.5) r.frac.push([v, o]); return; }   // a fraction of a meso: noted apart
    if (err > 0.5) r.magnitude.push([v, o]);          // off by a factor: 100M read as 1M or 10M
    else if (err > 0.05) r.coarse.push([v, o]);       // right size, but more than 5% off: 1,499 shown as 1K
    if (b.unit !== "B" && b.mant >= 1000 && b.unit) r.unit.push([v, o]);
  });
  r.fail = r.magnitude.length > 0 || r.parse.length > 0;
  return r;
}
const V = values(), results = [];
for (const e of JS) {
  let outs; try { const f = jsFn(e, ROOT); outs = V.map((v) => { try { return String(f(v)); } catch (x) { return "__ERR__"; } }); }
  catch (x) { results.push({ id: e.id, file: e.file, seen: e.seen, optional: !!e.optional, missing: String(x.message || x) }); continue; }
  results.push(Object.assign(judge(e.id, outs, V), { file: e.file, seen: e.seen }));
}
{ // Python: the definitions are taken with ast from each file and run once over the same values
  const prog = `
import ast, json, sys
spec = json.loads(sys.argv[1]); vals = json.load(sys.stdin); out = {}
for e in spec:
    try:
        src = open(e["root"] + "/" + e["file"], encoding="utf-8").read(); tree = ast.parse(src); want = set([e["name"]] + e.get("deps", []))
        code = "\\n".join(ast.get_source_segment(src, n) for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in want)
        g = {}; exec(code, g); f = g[e["name"]]; res = []
        for v in vals:
            try: res.append(str(f(int(round(v)) if e.get("int") else v)))
            except Exception: res.append("__ERR__")
        out[e["id"]] = res
    except Exception as x: out[e["id"]] = {"missing": str(x)}
json.dump(out, sys.stdout)`;
  const got = JSON.parse(cp.execFileSync("python3", ["-I", "-c", prog, JSON.stringify(PY.map((e) => Object.assign({ root: ROOT }, e)))], { input: JSON.stringify(V), maxBuffer: 1 << 28 }).toString());
  for (const e of PY) { const o = got[e.id]; if (!Array.isArray(o)) { results.push({ id: e.id, file: e.file, seen: e.seen, missing: o && o.missing }); continue; } results.push(Object.assign(judge(e.id, o, V), { file: e.file, seen: e.seen })); }
}
let bad = 0;
console.log("Price formatter audit: " + V.length + " prices from 0.01 to " + MAX.toLocaleString("en-US") + " mesos, " + results.length + " formatters\n");
for (const r of results) {
  if (r.missing) { if (r.optional) { console.log("skip " + r.id.padEnd(22) + " " + r.file + " (not in this checkout)"); continue; } console.log("MISSING " + r.id.padEnd(22) + " " + r.file + ": " + r.missing); bad++; continue; }
  const tag = r.fail ? "FAIL" : r.unit.length || r.coarse.length ? "note" : "ok  ";
  if (r.fail) bad++;
  console.log(tag + " " + r.id.padEnd(22) + " max error " + (r.maxErr * 100).toFixed(2).padStart(6) + "%  wrong magnitude " + String(r.magnitude.length).padStart(5) + "  >5% off " + String(r.coarse.length).padStart(4) + "  1000K/1000M " + String(r.unit.length).padStart(4) + "  unreadable " + String(r.parse.length).padStart(4) + "  fractions rounded " + String(r.frac.length).padStart(3) + "   " + r.seen);
  r.magnitude.slice(0, 4).forEach((x) => console.log("       " + x[0].toLocaleString("en-US") + " -> " + x[1]));
  r.coarse.slice(0, 2).forEach((x) => console.log("       " + x[0].toLocaleString("en-US") + " -> " + x[1] + " (more than 5% off)"));
  r.unit.slice(0, 2).forEach((x) => console.log("       " + x[0].toLocaleString("en-US") + " -> " + x[1] + " (unit)"));
  r.parse.slice(0, 2).forEach((x) => console.log("       " + x[0].toLocaleString("en-US") + " -> " + x[1] + " (unreadable)"));
}
console.log("\n" + (bad ? bad + " formatter(s) failed" : "all formatters keep every price's magnitude"));
if (opt("--json")) fs.writeFileSync(opt("--json"), JSON.stringify(results.map((r) => Object.assign({}, r, { magnitude: (r.magnitude || []).slice(0, 50), coarse: (r.coarse || []).slice(0, 50), frac: (r.frac || []).slice(0, 50), unit: (r.unit || []).slice(0, 50), parse: (r.parse || []).slice(0, 50) })), null, 1));
process.exit(bad ? 1 : 0);
