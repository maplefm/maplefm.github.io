// What a screen reader is told: every link, button and field has a name, a price move says "up" or "down" and not only
// an arrow, the numbered exits on a map are read with their map, and a fold-out question is not read with a "plus".
// It reads the browser's own accessibility tree, the same one screen readers use.
// Offline: everything comes from this checkout. Run: NODE_PATH=$(npm root -g) node tests/reader-names.cjs    ROOT=<checkout>
const { chromium } = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = process.env.ROOT || path.join(__dirname, "..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
let bad = 0; const ok = (n, c, note) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c || note === undefined ? "" : " | " + note)); };
const NAMED = ["link", "button", "tab", "textbox", "searchbox", "combobox", "checkbox", "radio", "spinbutton", "slider", "switch", "DisclosureTriangle"];
const PAGES = ["/items/", "/items/scrolls/", "/items/stars/", "/windia/", "/map/henesys/", "/monster/orange-mushroom/", "/quest/rogers-apple/", "/training/thief/", "/builds/assassin/", "/map.html", "/shop.html", "/contribute.html", "/streamers.html", "/how-it-works.html", "/terms.html", "/shortcuts.html", "/scan/", "/404.html", "/recap/"];
(async () => {
  const b = await chromium.launch();
  for (const [dev, o] of [["computer", { viewport: { width: 1366, height: 900 } }], ["phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]]) {
    const c = await b.newContext(Object.assign({ serviceWorkers: "block" }, o));
    await c.route("**/*", (r) => r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
    const all = await Promise.all(PAGES.map(async (u) => {
      const p = await c.newPage(); await p.goto("https://maplefm.gg" + u); await p.waitForTimeout(600);
      const s = await c.newCDPSession(p), { nodes } = await s.send("Accessibility.getFullAXTree"); await p.close();
      return [u, nodes.filter((n) => !n.ignored && n.role).map((n) => [n.role.value, ((n.name && n.name.value) || "").replace(/\s+/g, " ").trim()])];
    }));
    let moves = 0;
    for (const [u, N] of all) {
      const C = N.filter((n) => NAMED.includes(n[0])), none = C.filter((n) => !n[1]);
      ok(`${dev} ${u} all ${C.length} controls have a name`, C.length > 5 && !none.length, none.map((n) => n[0]).join(", "));
      const arrows = C.filter((n) => /[▲▼] ?\d/.test(n[1])), mute = arrows.filter((n) => !/up ▲|down ▼/.test(n[1])); moves += arrows.length;
      if (arrows.length) ok(`${dev} ${u} ${arrows.length} price moves say up or down`, !mute.length, mute.slice(0, 2).map((n) => n[1]).join("; "));
      const plus = C.filter((n) => n[0] === "DisclosureTriangle" && /[+–]$/.test(n[1])); if (plus.length) ok(`${dev} ${u} questions read without a sign`, false, plus[0][1]);
      if (u === "/map/henesys/") ok(`${dev} the exits on the map are read with number and map`, C.filter((n) => n[0] === "link" && /^\d+ \D/.test(n[1])).length > 3);
    }
    ok(`${dev} price moves were there to check`, moves > 100, String(moves)); await c.close();
  }
  await b.close(); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})();
