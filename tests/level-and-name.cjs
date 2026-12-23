// Level and character name on Quests and Training, the way a player uses them: the level box asks a phone for its number
// keys, the name box is beside it on every size, a lookup that fails keeps the name and says so, and one that works
// fills level and class. Nothing else on the row is cut off.
//   NODE_PATH=$(npm root -g) node tests/level-and-name.cjs     ROOT=<site folder>
const { chromium } = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, "..");
const TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".json": "application/json", ".png": "image/png" }, CORS = { "access-control-allow-origin": "*" };
let n = 0, bad = 0; const ok = (t, c, x) => { n++; if (!c) { bad++; console.log("FAIL " + t + (x == null ? "" : " | " + JSON.stringify(x))); } };
(async () => {
  const b = await chromium.launch();
  await Promise.all([[320, true], [390, true], [820, true], [1366, false]].map(async ([w, touch]) => {
    const c = await b.newContext({ viewport: { width: w, height: 844 }, hasTouch: touch, isMobile: touch }); let mode = "down";
    await c.route(/^https?:\/\//, (r) => {
      const u = new URL(r.request().url());
      if (u.host === "classicrank.com") return mode === "down" ? r.abort() : r.fulfill({ status: mode === "none" ? 404 : 200, contentType: "application/json", headers: CORS, body: mode === "none" ? "{}" : JSON.stringify({ data: { name: "Tester", level: 47, job: "Cleric", family: "Magician" } }) });
      if (u.host !== "maplefm.gg") return r.fulfill({ status: 204, headers: CORS, body: "" });
      const f = path.join(ROOT, decodeURIComponent(u.pathname));
      return fs.existsSync(f) && !fs.statSync(f).isDirectory() ? r.fulfill({ contentType: TYPE[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" });
    });
    for (const u of ["/quests.html", "/map.html"]) {
      const t = u + " at " + w + ": ", p = await c.newPage(); await p.addInitScript(() => localStorage.clear()); mode = "down"; await p.goto("https://maplefm.gg" + u); await p.waitForTimeout(800);
      const lv = p.locator("#lv"), ign = p.locator("#ign"), say = p.locator("#lvsrc");
      ok(t + "the level box asks for number keys", await lv.getAttribute("type") === "number" && await lv.getAttribute("inputmode") === "numeric");
      ok(t + "the name box is there", await ign.isVisible());
      await ign.fill("Tester"); await ign.press("Tab"); await p.waitForTimeout(300);
      ok(t + "a lookup that fails keeps the name", await ign.inputValue() === "Tester"); ok(t + "and says so", await say.isVisible() && /Couldn't reach/.test(await say.textContent()), await say.textContent());
      await lv.fill("24"); await lv.press("ArrowUp"); await lv.press("Tab"); await p.waitForTimeout(200); ok(t + "the arrow keys change the level", await lv.inputValue() === "25", await lv.inputValue());
      const row = await p.evaluate(() => ["lv", "cls", "ign"].map((i) => { const r = document.getElementById(i).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.width)]; }));
      ok(t + "level, class and name fit the screen", row.every((r) => r[0] >= 0 && r[1] <= w && r[2] >= 56), row);
      await ign.fill(""); const cut = await p.evaluate(() => { const q = document.getElementById("ign"), cs = getComputedStyle(q), x = document.createElement("canvas").getContext("2d"); x.font = cs.font; return [q.placeholder, Math.round(x.measureText(q.placeholder).width), Math.round(q.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))]; });
      ok(t + "with the level set, the hint in the name box isn't cut off", cut[1] <= cut[2], cut);
      mode = "none"; await ign.fill("Nobody1"); await ign.press("Tab"); await p.waitForTimeout(300); ok(t + "a name nobody has says so", /No character named Nobody1/.test(await say.textContent()), await say.textContent());
      mode = "up"; await ign.fill("tester"); await ign.press("Tab"); await p.waitForTimeout(400); const said = await say.textContent();
      ok(t + "a name that is found shows its level", /Tester.*level 47/.test(said), said); if (u === "/map.html") ok(t + "and fills it in", await lv.inputValue() === "47", await lv.inputValue());
      await p.close();
    }
    await c.close();
  }));
  await b.close(); console.log(n - bad + " of " + n + " passed"); process.exit(bad ? 1 : 0);
})();
