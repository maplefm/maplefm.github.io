// Planted faults for the visual check: each one changes a copy of one page file (through SITE_OVERLAY, the checkout is
// never edited) and must make a named rule fail. A run that crashes does not count as catching anything.
//   SITE_ROOT=<checkout> NODE_PATH=$(npm root -g):<pixelmatch dir> node tests/qa/visual-faults.cjs
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const ROOT = path.resolve(process.env.SITE_ROOT || path.join(__dirname, "..", ".."));
const css = (rule) => ["assets/board.min.css", (t) => t + "\n" + rule];
const ONLYF = process.env.ONLY ? process.env.ONLY.split(",") : null;
const FAULTS = [
  ["V1", "item names cut off without …", css(".pn{display:block!important;max-width:40px!important;overflow:hidden!important;white-space:nowrap!important;text-overflow:clip!important}"), "board-top-phone", /text cut off/],
  ["V2", "a page wider than the phone", ["index.html", (t) => t.replace(/<body([^>]*)>/, (m) => m + '<div style="width:560px;height:24px">A notice wider than a phone</div>')], "board-top-phone", /sideways scroll|wider than the screen/],
  ["V3", "two lines of text on top of each other", css(".allitems{position:relative!important;left:-170px!important;background:none!important}"), "board-top-phone", /text on text/],
  ["V4", "a picture that no longer loads", ["index.html", (t) => t.split("/assets/world-windia.png").join("/assets/world-windia-gone.png")], "board-top-phone", /broken images/],
  ["V5", "the page jumps after loading", ["index.html", (t) => t.replace("</body>", "<script>setTimeout(()=>{const d=document.createElement('div');d.style.height='260px';document.body.prepend(d)},300)</script></body>")], "board-top-phone", /layout shift/],
  ["V6", "a quiet colour change in the prices", css(".mz,.num{color:#c0392b!important}"), "board-rows-desktop", /picture changed/],
];
let caught = 0; const lines = [];
for (const [id, what, [file, edit], only, want] of FAULTS.filter((f) => !ONLYF || ONLYF.includes(f[0]))) {
  const over = fs.mkdtempSync(path.join(os.tmpdir(), "qa-over-")), dst = path.join(over, file);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const before = fs.readFileSync(path.join(ROOT, file), "utf8"), after = edit(before);
  if (after === before) { lines.push(id + " NOT PLANTED: the text to change was not found (" + what + ")"); continue; }
  fs.writeFileSync(dst, after);
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, "visual.cjs"), "--only", only, "--out", path.join(over, "out")], { env: Object.assign({}, process.env, { SITE_OVERLAY: over }), encoding: "utf8", timeout: 240000 });
  const out = (r.stdout || "") + (r.stderr || ""), crashed = /FAIL crashed|state not reached/.test(out), hit = r.status === 1 && want.test(out) && !crashed;
  if (hit) caught++;
  lines.push(id + (hit ? " caught" : crashed ? " CRASHED (does not count)" : " MISSED") + " (" + what + ") on " + only + ": " + ((out.match(/^FAIL [^\n]*/m) || [""])[0].slice(0, 220)));
  fs.rmSync(over, { recursive: true, force: true });
}
console.log(lines.join("\n") + "\n\n" + caught + " of " + FAULTS.length + " planted faults caught by the named rule");
process.exit(caught === FAULTS.length ? 0 : 1);
