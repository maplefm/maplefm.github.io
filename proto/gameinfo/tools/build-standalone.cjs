#!/usr/bin/env node
// One self-contained HTML file of the game database prototype (styles, scripts and records inlined), so a reviewer can
// open it straight from disk with no server, no network and no deployment.   node build-standalone.cjs <out.html>
"use strict";
const fs = require("fs"), path = require("path");
const P = path.join(__dirname, ".."), out = process.argv[2];
if (!out) { console.error("usage: build-standalone.cjs <out.html>"); process.exit(2); }
const rd = f => fs.readFileSync(path.join(P, f), "utf8"), safe = s => s.replace(/<\/script/gi, "<\\/script");
let html = rd("index.html");
const swap = (a, b) => { if (!html.includes(a)) throw new Error("not in index.html: " + a); html = html.replace(a, () => b); };
swap('<link rel="stylesheet" href="app.css">', "<style>\n" + rd("app.css") + "\n</style>");
swap('<script src="adapter.js"></script>', "<script>\nwindow.__GI_DATA = " + safe(rd("data/records.json")) + ";\n</script>\n<script>\n" + safe(rd("adapter.js")) + "\n</script>");
swap('<script src="app.js"></script>', "<script>\n" + safe(rd("app.js")) + "\n</script>");
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(out, html);
console.log("wrote " + out + " (" + Math.round(html.length / 1024) + " KB)");
