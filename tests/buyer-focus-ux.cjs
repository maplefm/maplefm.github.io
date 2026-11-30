// The buyer focus admin page (Nov 30 2026): signed-out or non-admin visitors see only the sign-in note; the admin
// searches items by name, sees each one's icon, adds and removes with one tap, and every change is saved at once
// through /admin/buyer-focus. Serves this checkout; the Worker is mocked.
// Run: NODE_PATH=$(npm root -g) node tests/buyer-focus-ux.cjs [chromium|webkit] [shots dir]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const which = process.argv[2] || "chromium", SHOTS = process.argv[3] || "";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + x)); if (!c) fails++; };
const local = (c) => c.route(/^https:\/\/maplefm\.gg\//, (r) => {
  let f = new URL(r.request().url()).pathname; if (f.endsWith("/")) f += "index.html";
  const p = path.join(R, f); if (!p.startsWith(R) || !fs.existsSync(p)) return r.fulfill({ status: 404, body: "" });
  r.fulfill({ status: 200, contentType: f.endsWith(".json") ? "application/json" : f.endsWith(".png") ? "image/png" : "text/html", body: fs.readFileSync(p) });
});
(async () => {
  const b = await pw[which].launch();
  // 1. not an admin: nothing but the sign-in note, and the list is never shown
  let c = await b.newContext(); await local(c);
  await c.route(/api\.maplefm\.gg\/admin\/buyer-focus/, (r) => r.fulfill({ status: 403, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: '{"error":"admin only"}' }));
  let p = await c.newPage(); await p.goto("https://maplefm.gg/admin/focus/"); await p.waitForTimeout(800);
  ok("not an admin: sign-in note shown", await p.isVisible("#gate"));
  ok("not an admin: no list, no search", !(await p.isVisible("#main")));
  await c.close();
  // 2. the admin
  for (const [dev, theme] of [["desk", "light"], ["phone", "dark"]]) {
    const saved = []; let list = ["Work Gloves"];
    c = await b.newContext(dev === "phone" ? Object.assign({}, pw.devices["iPhone 13"], { colorScheme: theme }) : { viewport: { width: 1280, height: 800 }, colorScheme: theme }); await local(c);
    await c.route(/api\.maplefm\.gg\/admin\/buyer-focus/, async (r) => {
      const h = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "Content-Type, Authorization" };
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: h });
      if (r.request().method() === "POST") { const b0 = JSON.parse(r.request().postData()); saved.push(b0.names); list = b0.names; }
      r.fulfill({ status: 200, contentType: "application/json", headers: h, body: JSON.stringify({ set: list, unknown: [] }) });
    });
    p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("https://maplefm.gg/admin/focus/#signed-in&fmt=tok123"); await p.waitForSelector("#main:not([hidden])");
    ok(dev + ": the sign-in token is kept and taken out of the address", (await p.evaluate(() => localStorage.getItem("fm-tok"))) === "tok123" && !/fmt=/.test(p.url()), p.url());
    ok(dev + ": the saved list shows", /Work Gloves/.test(await p.textContent("#focus")));
    await p.fill("#q", "ilbi"); await p.waitForTimeout(400);
    const res = await p.textContent("#results");
    ok(dev + ": search finds items by name", /Ilbi Throwing Stars/.test(res), res.slice(0, 120));
    await p.waitForFunction(() => [...document.querySelectorAll("#results img")].some((i) => i.complete && i.naturalWidth > 0), null, { timeout: 8000 }).catch(() => {});
    ok(dev + ": the item's icon shows", await p.evaluate(() => [...document.querySelectorAll("#results img")].some((i) => i.naturalWidth > 0)));
    await p.click('#results button[aria-label="Add Ilbi Throwing Stars"]'); await p.waitForTimeout(400);
    ok(dev + ": Add saves at once", JSON.stringify(saved[saved.length - 1]) === JSON.stringify(["Work Gloves", "Ilbi Throwing Stars"]), JSON.stringify(saved));
    ok(dev + ": and the list shows it", /Ilbi Throwing Stars/.test(await p.textContent("#focus")));
    await p.fill("#q", "gloves attack 60"); await p.waitForTimeout(300);
    ok(dev + ": scrolls by the site's name", /Gloves Attack Scroll 60%/.test(await p.textContent("#results")), (await p.textContent("#results")).slice(0, 100));
    ok(dev + ": each item shows its kind", /Gloves Attack Scroll 60%Gloves/.test(await p.textContent("#results")) && /Work GlovesGlove/.test(await p.textContent("#focus")), (await p.textContent("#focus")).slice(0, 100));
    if (SHOTS) await p.screenshot({ path: SHOTS + "/focus-" + dev + "-" + theme + ".png", fullPage: true });
    await p.click('#focus button[aria-label="Remove Work Gloves"]'); await p.waitForTimeout(400);
    ok(dev + ": Remove saves at once", JSON.stringify(saved[saved.length - 1]) === JSON.stringify(["Ilbi Throwing Stars"]), JSON.stringify(saved));
    ok(dev + ": no script errors", !errs.length, errs.join("; "));
    await c.close();
  }
  await b.close(); process.exit(fails ? 1 : 0);
})();
