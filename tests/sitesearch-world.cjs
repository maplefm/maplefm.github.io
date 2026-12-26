// The site search shows the player's own world's price, or none: the two worlds trade apart (Dec 24 2026: it showed Windia's
// prices to players who picked Zenith, without a word). Made-up index and prices; this checkout's pages, nothing from outside.
// Run: NODE_PATH=$(npm root -g) node tests/sitesearch-world.cjs [chromium|webkit|firefox]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".json": "application/json", ".png": "image/png" };
// name, slug, id, kind, dropped by, needed for, Windia price, Windia sales, then Zenith's own two when it has a sure price
const I = [["Test Both", "both", 1, "Etc", ["Test Mob"], [], 850, 40, 3200, 7], ["Test Windia Only", "wo", 2, "Etc", ["Test Mob"], [], 5100, 12], ["Test Zenith Only", "zo", 3, "Etc", ["Test Mob"], [], 0, 0, 6400, 9], ["Test None", "no", 4, "Etc", ["Test Mob"], [], 0, 0]];
const INDEX = JSON.stringify({ v: 1, built: "2026-12-24", i: I, q: [], p: [], m: [["Test Mob", "mob", 10, 100, 10, "", "Somewhere", I.map((x) => x[0]), 0]] });
const NONE = "no sure price yet", WANT = { Windia: [["850", "40 sales"], ["5,100", "12 sales"], null, null], Zenith: [["3,200", "7 sales"], null, ["6,400", "9 sales"], null] };
const CASES = [["/quests.html", "", "Windia"], ["/quests.html", "Zenith", "Zenith"], ["/quests.html", "Windia", "Windia"], ["/quests.html?w=zenith", "", "Zenith"], ["/quests.html?w=windia", "Zenith", "Windia"], ["/zenith/", "Windia", "Zenith"], ["/windia/", "Zenith", "Windia"]];
let fails = 0; const ok = (good, text, seen) => { if (!good) fails++; console.log((good ? "ok   " : "FAIL ") + text + (good ? "" : " | " + JSON.stringify(seen))); };
(async () => {
  const b = await pw[process.argv[2] || "chromium"].launch();
  for (const [name, view] of [["phone", { width: 390, height: 844 }], ["computer", { width: 1280, height: 900 }]]) for (const [url, saved, world] of CASES) {
    const c = await b.newContext({ viewport: view }), where = name + ", " + url + (saved ? ", " + saved + " picked" : ", nothing picked") + ": ";
    await c.addInitScript((w) => { if (w) localStorage.setItem("fm-world", w); }, saved);
    await c.route(/^https?:\/\//, (r) => {
      const u = new URL(r.request().url()); if (u.pathname === "/data/sitesearch.json") return r.fulfill({ status: 200, contentType: "application/json", body: INDEX });
      let f = path.join(R, decodeURIComponent(u.pathname)); if (f.endsWith("/")) f += "index.html";
      if (u.hostname !== "maplefm.gg" || !f.startsWith(R) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: "" });
      r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "text/plain", body: fs.readFileSync(f) });
    });
    const p = await c.newPage(); p.setDefaultTimeout(10000);
    try {
      await p.goto("https://maplefm.gg" + url, { waitUntil: "load" }); await p.evaluate(() => window.fmSiteSearch("test")); await p.waitForSelector(".ss-row");
      const look = async (q) => { await p.fill("#ss-q", q); await p.waitForTimeout(150); return p.evaluate(() => ({ rows: [...document.querySelectorAll(".ss-row")].map((a) => a.innerText), pv: [...document.querySelectorAll(".ss-pv .ss-pl")].map((d) => d.innerText.replace(/\s+/g, " ")) })); };
      for (let k = 0; k < I.length; k++) {
        const w = WANT[world][k], s = await look(I[k][0]), row = s.rows.find((t) => t.includes(I[k][0])) || "", typ = s.pv.find((t) => /^Typical price/.test(t)) || "";
        ok(w ? row.includes("about " + w[0] + " mesos") : !/mesos/.test(row), where + I[k][0] + (w ? " shows " + world + "'s price" : " shows no price") + " in the list", row);
        ok(typ === "Typical price " + (w ? w.join(" ") : NONE), where + I[k][0] + " says the same in the preview", typ);
      }
      const drops = (await look("Test Mob")).pv; ok(I.every((x, k) => drops.includes(x[0] + " " + (WANT[world][k] ? WANT[world][k].join(" ") : NONE))), where + "a monster's drops carry " + world + "'s prices", drops);
    } catch (e) { ok(false, where + e.message.split("\n")[0]); }
    await c.close();
  }
  await b.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})();
