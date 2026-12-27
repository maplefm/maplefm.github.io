// /windia/ and /zenith/ on a narrow phone (Dec 2026): a long item name in the "Biggest sale" tile pushed the page past the screen,
// and the menu's Earn link off its side. Every name must be whole and the page no wider than the phone.
// Run: NODE_PATH=$(npm root -g) node tests/world-tile.cjs BUILT [engine]   (BUILT: a folder tools/itempages.py wrote)
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.join(__dirname, ".."), BUILT = process.argv[2];
const T = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json" };
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
const NAMES = ["Steel Slain", "Soft Chocolate Fondue Scepter", "Scroll for Two-Handed Blunt Weapon for ATT 60%"];
(async () => {
  const b = await pw[process.argv[3] || "chromium"].launch(), c = await b.newContext({ viewport: { width: 320, height: 640 } });
  await c.route("**/*", (r) => {
    const u = new URL(r.request().url()); if (u.hostname !== "maplefm.gg") return r.abort();
    const p = decodeURIComponent(u.pathname).replace(/\/$/, "/index.html"), f = [BUILT, ROOT].map((d) => path.join(d, p)).find((x) => fs.existsSync(x) && fs.statSync(x).isFile());
    return f ? r.fulfill({ body: fs.readFileSync(f), contentType: T[path.extname(f)] || "application/octet-stream" }) : r.abort();
  });
  for (const w of ["windia", "zenith"]) {
    const p = await c.newPage(); await p.goto("https://maplefm.gg/" + w + "/", { waitUntil: "load" });
    ok(w + ": the three tiles are there", await p.locator(".grid > div").count() === 3);
    for (const name of NAMES) for (const wide of [320, 328, 360, 390, 1280]) {
      await p.setViewportSize({ width: wide, height: 640 });
      const o = await p.evaluate((n) => {
        const d = document.querySelectorAll(".grid > div")[2]; let s = d.querySelector("small"); if (!s) s = d.appendChild(document.createElement("small")); s.textContent = n;
        const e = document.querySelector("a.sn-earn"), r = e && e.offsetParent ? e.getBoundingClientRect() : null;
        return { page: document.documentElement.scrollWidth, name: [s.scrollWidth, s.clientWidth], earn: r && r.right };
      }, name);
      ok(w + " " + wide + ": " + name, o.page <= wide && o.name[0] <= o.name[1] && (!o.earn || o.earn <= wide), o);
    }
    await p.close();
  }
  await b.close(); console.log(bad ? "\n" + bad + " failed" : "\nall ok"); process.exit(bad ? 1 : 0);
})();
