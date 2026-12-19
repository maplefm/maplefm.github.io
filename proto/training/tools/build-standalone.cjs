#!/usr/bin/env node
// Builds one self-contained HTML file of the prototype: styles, scripts and the frozen data snapshot inlined,
// so a reviewer can open it straight from disk with no server and no deployment.
//   node proto/training/tools/build-standalone.cjs <out.html>
const fs = require("fs"), path = require("path");
const P = path.join(__dirname, ".."), ROOT = path.join(P, "..", "..");
const out = process.argv[2]; if (!out) { console.error("usage: build-standalone.cjs <out.html>"); process.exit(2); }
const rd = f => fs.readFileSync(f, "utf8"), j = f => JSON.parse(rd(f));
const data = { world: j(path.join(P, "data/world.json")), skills: j(path.join(ROOT, "assets/classic-skills.json")), mobs: j(path.join(P, "data/mobs.json")), prices: { windia: j(path.join(P, "data/prices-windia.json")), zenith: j(path.join(P, "data/prices-zenith.json")) }, runs: j(path.join(P, "data/trainruns.json")), snapshot: j(path.join(P, "data/SNAPSHOT.json")), summaries: { windia: j(path.join(P, "data/summary-windia.json")), zenith: j(path.join(P, "data/summary-zenith.json")) }, itemdb: j(path.join(P, "data/itemdb.json")) };
const safe = s => s.replace(/<\/script/gi, "<\\/script");
let html = rd(path.join(P, "index.html"));
const swap = (needle, rep) => { if (!html.includes(needle)) throw new Error("not found in index.html: " + needle); html = html.replace(needle, () => rep); };
// fully offline (Cycle 3 review G19): the two fonts and the monster pictures are inlined; nothing is fetched
const b64 = f => fs.readFileSync(f).toString("base64");
const face = (fam, file) => "@font-face{font-family:'" + fam + "';font-style:normal;font-weight:400 800;font-display:swap;src:url(data:font/woff2;base64," + b64(path.join(P, "fonts", file)) + ") format('woff2')}";
swap('<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>', "");
swap('<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@500;700;800&family=Inter:wght@400;600;700&display=swap" rel="stylesheet">', "<style>" + face("Inter", "inter-latin.woff2") + face("Outfit", "outfit-latin.woff2") + "</style>");
// monster pictures: the live branch's data/sprite/<id>.gif, read with git (pass a folder as argv[3] to use a copy)
const SPR = {}; (function () {
  const cp = require("child_process"), dir = process.argv[3];
  const names = dir ? fs.readdirSync(dir) : cp.execSync("git -C " + JSON.stringify(ROOT) + " ls-tree --name-only origin/live data/sprite/", { encoding: "utf8" }).split("\n").filter(Boolean).map(n => path.basename(n));
  for (const n of names) { const m = /^(\d+)\.gif$/.exec(n); if (!m) continue;
    const buf = dir ? fs.readFileSync(path.join(dir, n)) : cp.execSync("git -C " + JSON.stringify(ROOT) + " show origin/live:data/sprite/" + n, { maxBuffer: 1 << 24 });
    SPR[m[1]] = "data:image/gif;base64," + buf.toString("base64"); }
})();
swap('<link rel="stylesheet" href="app.css">', "<style>\n" + rd(path.join(P, "app.css")) + "\n</style>");
swap('<script src="model/classic-dmg.js"></script>', "<script>\nwindow.__PROTO_DATA = " + safe(JSON.stringify(data)) + ";\nwindow.__PROTO_SPRITES = " + JSON.stringify(SPR) + ";\n</script>\n<script>\n" + safe(rd(path.join(P, "model/classic-dmg.js"))) + "\n</script>");
for (const f of ["model/train-access.js", "model/train-model.js", "model/train-exp.js", "real.js"]) swap('<script src="' + f + '"></script>', "<script>\n" + safe(rd(path.join(P, f))) + "\n</script>");
swap('<script src="adapter.js"></script>', "<script>\n" + safe(rd(path.join(P, "adapter.js"))) + "\n</script>");
swap('<script src="app.js"></script>', "<script>\n" + safe(rd(path.join(P, "app.js"))) + "\n</script>");
fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, html);
console.log("wrote " + out + " (" + Math.round(html.length / 1024) + " KB)");
