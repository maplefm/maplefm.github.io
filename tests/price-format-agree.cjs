// Every page prints a price the same way (CF-044, owner approved Dec 22 2026: "confirm prices remain consistent throughout
// the website"). The board's short() is the reference. This finds every K/M/B formatter in the site's own files (scripts,
// inline page scripts, the Worker and the Python page builders), runs each one, and checks that it prints exactly what the
// board prints for about 9,000 prices from 10,000 to 9.99B, the K, M and B boundaries included. A formatter that can't be
// run fails the check: an unchecked one proves nothing.
// Run: node tests/price-format-agree.cjs
const fs = require("fs"), path = require("path"), vm = require("vm"), cp = require("child_process");
const R = path.join(__dirname, "..");
const files = cp.execSync("git ls-files", { cwd: R, encoding: "utf8" }).split("\n").filter((f) => /\.(js|mjs|html|py)$/.test(f) && !/\.min\.js$|^tests\/|node_modules/.test(f));
const vals = new Set();
for (let e = 4; e < 10; e++) for (let m = 1; m < 10; m += 0.01) vals.add(Math.round(m * 10 ** e));
[9949999, 9950000, 9994999, 9995000, 99949, 99950, 99999, 999499, 999500, 999999, 1005000, 10950, 10949, 2070000, 999499999, 999500000, 1005000000, 9994999999].forEach((v) => vals.add(v));
const V = [...vals].filter((v) => v >= 1e4 && v < 9.99e9).sort((a, b) => a - b);
function grab(src, at) {   // the whole function around a formatter's "999.5e3"
  const head = /(?:export\s+)?(?:function\s+(\w+)\s*\([^)]*\)\s*\{|(?:const|var|let)\s+(\w+)\s*=\s*(?:function\s*\([^)]*\)\s*\{|\(?\w*\)?\s*=>\s*\{))/g;
  let m; const heads = []; while ((m = head.exec(src)) && m.index < at) heads.push(m);
  for (let h = heads.length - 1; h >= 0; h--) {   // the nearest function that encloses it (not a helper defined inside)
    const best = heads[h], open = src.indexOf("{", best.index); let d = 0, i = open;
    for (; i < src.length; i++) { if (src[i] === "{") d++; else if (src[i] === "}" && --d === 0) break; }
    if (i > at) return { name: best[1] || best[2], code: src.slice(best.index, i + 1).replace(/^export\s+/, "") };
  }
  return null;
}
const board = (() => { const src = fs.readFileSync(path.join(R, "assets/board.js"), "utf8"); const g = grab(src, src.indexOf("999.5e3")); const c = vm.createContext({}); vm.runInContext(g.code + ";this.f=" + g.name, c); return c.f; })();
const log = []; let bad = 0, n = 0;
// formatters with a deliberately different style, not shown on the website's pages
const OWN = { "worker/src/index.js meso": "Discord posts' compact style (whole millions from 10M)" };
const STUBS = "var trim0 = function (s) { return s.indexOf('.') < 0 ? s : s.replace(/0+$/, '').replace(/\\.$/, ''); };";
for (const f of files) {
  const src = fs.readFileSync(path.join(R, f), "utf8"); if (src.indexOf("999.5e3") < 0) continue;
  if (f.endsWith(".py")) continue;
  let at = -1; const seen = new Set();
  while ((at = src.indexOf("999.5e3", at + 1)) >= 0) {
    const g = grab(src, at); if (!g || seen.has(g.code)) continue; seen.add(g.code);
    if (OWN[f + " " + g.name]) { log.push("skip " + f + " " + g.name + ": " + OWN[f + " " + g.name]); continue; }
    n++;
    let fn; try { const c = vm.createContext({}); vm.runInContext(STUBS + g.code + ";this.f=" + g.name, c); fn = c.f; } catch (e) { bad++; log.push("FAIL " + f + " " + g.name + ": could not run (" + e.message + ")"); continue; }
    // the equipment card says B with one decimal from 9.995B, by its own design: compared below that
    const diff = V.filter((v) => !(f === "assets/equip-b1.js" && v >= 9.995e9)).filter((v) => String(fn(v)) !== board(v));
    if (diff.length) { bad++; log.push("FAIL " + f + " " + g.name + ": " + diff.length + " differ, e.g. " + diff.slice(0, 3).map((v) => v + " " + fn(v) + " vs " + board(v)).join(", ")); }
    else log.push("ok   " + f + " " + g.name);
  }
}
// the Python page builders: run their own meso functions on the same prices
const py = files.filter((f) => f.endsWith(".py") && fs.readFileSync(path.join(R, f), "utf8").indexOf("999.5e3") >= 0);
const pys = `
import ast, json, math, sys
vals = json.load(sys.stdin); out = {}
for f in ${JSON.stringify(py)}:
    tree = ast.parse(open(f).read()); ns = {"math": math}
    def walk(body):
        for node in body:
            if isinstance(node, ast.FunctionDef):
                src = ast.unparse(node)
                if "999500.0" in src or "999.5e3" in src or node.name in ("_trim", "_rnd"):
                    exec(src, ns)
    walk(tree.body)
    for name, fn in list(ns.items()):
        if callable(fn) and not name.startswith("_") and name != "math":
            try: out[f + " " + name] = [fn(v) for v in vals]
            except Exception as e: out[f + " " + name] = "error: " + str(e)
print(json.dumps(out))`;
const pyf = path.join(require("os").tmpdir(), "price-format-agree-" + process.pid + ".py"); fs.writeFileSync(pyf, pys);
const pr = JSON.parse(cp.execFileSync("python3", [pyf], { cwd: R, input: JSON.stringify(V), encoding: "utf8", maxBuffer: 1 << 26 })); fs.unlinkSync(pyf);
for (const [k, arr] of Object.entries(pr)) { n++;
  if (typeof arr === "string") { bad++; log.push("FAIL " + k + ": could not run (" + arr + ")"); continue; }
  const diff = V.map((v, i) => [v, arr[i]]).filter(([v, s]) => s !== board(v));
  if (diff.length) { bad++; log.push("FAIL " + k + ": " + diff.length + " differ, e.g. " + diff.slice(0, 3).map(([v, s]) => v + " " + s + " vs " + board(v)).join(", ")); } else log.push("ok   " + k); }
if (py.length && !Object.keys(pr).length) { bad++; log.push("FAIL the Python page builders' formatters were not found"); }
console.log(log.join("\n")); console.log(n + " formatters, " + V.length + " prices each, " + bad + " disagree with the board");
process.exit(bad || n < 10 ? 1 : 0);
