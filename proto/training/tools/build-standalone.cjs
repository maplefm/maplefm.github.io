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
swap('<link rel="stylesheet" href="app.css">', "<style>\n" + rd(path.join(P, "app.css")) + "\n</style>");
swap('<script src="model/classic-dmg.js"></script>', "<script>\nwindow.__PROTO_DATA = " + safe(JSON.stringify(data)) + ";\n</script>\n<script>\n" + safe(rd(path.join(P, "model/classic-dmg.js"))) + "\n</script>");
for (const f of ["model/train-access.js", "model/train-model.js", "real.js"]) swap('<script src="' + f + '"></script>', "<script>\n" + safe(rd(path.join(P, f))) + "\n</script>");
swap('<script src="adapter.js"></script>', "<script>\n" + safe(rd(path.join(P, "adapter.js"))) + "\n</script>");
swap('<script src="app.js"></script>', "<script>\n" + safe(rd(path.join(P, "app.js"))) + "\n</script>");
fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, html);
console.log("wrote " + out + " (" + Math.round(html.length / 1024) + " KB)");
