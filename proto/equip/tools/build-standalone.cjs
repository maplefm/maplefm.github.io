#!/usr/bin/env node
// One self-contained HTML file of the equipment prototype (styles, scripts, fonts and both data files inlined), so a
// reviewer can open it from disk with no server and nothing fetched.   node proto/equip/tools/build-standalone.cjs <out.html>
const fs = require("fs"), path = require("path");
const P = path.join(__dirname, ".."), out = process.argv[2]; if (!out) { console.error("usage: build-standalone.cjs <out.html>"); process.exit(2); }
const rd = (f) => fs.readFileSync(path.join(P, f), "utf8"), safe = (s) => s.replace(/<\/script/gi, "<\\/script");
const b64 = (f) => fs.readFileSync(path.join(P, "..", "training", "fonts", f)).toString("base64");
let html = rd("index.html");
const swap = (a, b) => { if (!html.includes(a)) throw new Error("not in index.html: " + a); html = html.replace(a, () => b); };
let css = rd("app.css").replace(/url\(\.\.\/training\/fonts\/(inter-latin|outfit-latin)\.woff2\)/g, (m, f) => "url(data:font/woff2;base64," + b64(f + ".woff2") + ")");
swap('<link rel="stylesheet" href="app.css">', "<style>\n" + css + "\n</style>");
swap('<script src="model/equip-registry.js"></script>', "<script>\nwindow.__EQUIP_DATA = " + safe(rd("data/equip-sample.json")) + ";\nwindow.__EQUIP_REG = " + safe(rd("data/equip-registry.slim.json")) + ";\n</script>\n<script>\n" + safe(rd("model/equip-registry.js")) + "\n</script>");
swap('<script src="model/equip-evidence.js"></script>', "<script>\n" + safe(rd("model/equip-evidence.js")) + "\n</script>");
swap('<script src="equip-model.js"></script>', "<script>\n" + safe(rd("equip-model.js")) + "\n</script>");
swap('<script src="app.js"></script>', "<script>\n" + safe(rd("app.js")) + "\n</script>");
fs.writeFileSync(out, html); console.log(out, (fs.statSync(out).size / 1024).toFixed(0) + " KB");
