// The item card popup (assets/quickcard.js, Dec 4 2026), served from this checkout with the live Worker's item slice:
// a click on an item opens its live card over the page, the page under it doesn't move, Back and Escape close it,
// Ctrl+click still opens the item page in a new tab, and a shared ?open= link opens it on arrival.
//   node tests/quickcard-ux.cjs
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const TYPES = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", png: "image/png", svg: "image/svg+xml", webp: "image/webp", ico: "image/x-icon" };
const fails = []; let checks = 0;
const ok = (c, name) => { checks++; if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name); };
(async () => {
  const b = await chromium.launch();
  for (const [w, h, tag] of [[1280, 900, "desktop"], [390, 844, "phone"]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 700, isMobile: w < 700 });
    await ctx.route(/classicrank\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await ctx.route("https://maplefm.gg/**", (route) => {
      let f = decodeURIComponent(new URL(route.request().url()).pathname); if (f.endsWith("/")) f += "index.html";
      const p = path.join(ROOT, f);
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return route.fulfill({ status: 404, body: "nf" });
      return route.fulfill({ status: 200, contentType: TYPES[p.split(".").pop()] || "application/octet-stream", body: fs.readFileSync(p) });
    });
    const p = await ctx.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    const isOpen = () => p.evaluate(() => !!document.querySelector("dialog.qc[open]"));
    await p.goto("https://maplefm.gg/items/equipment/", { waitUntil: "load" });
    await p.waitForTimeout(1200);
    const L = p.locator('main a[href="/item/work-gloves/"]').filter({ visible: true }).first();
    await L.evaluate((e) => { const r = e.getBoundingClientRect(); window.scrollTo(0, Math.max(0, scrollY + r.top - 300)); });
    await p.waitForTimeout(300);
    const y0 = await p.evaluate(() => scrollY);
    const t0 = Date.now();
    await (w < 700 ? L.tap() : L.click());
    const on = await p.waitForFunction(() => document.querySelector("dialog.qc.on, dialog.qc.fail"), null, { timeout: 20000 }).then(() => true, () => false);
    const ms = Date.now() - t0;
    ok(on && (await p.evaluate(() => document.querySelector("dialog.qc").classList.contains("on"))), `${tag}: Work Gloves opens its live card over the page (${ms} ms)`);
    const fr = p.frames().find((f) => /[?&]card=1/.test(f.url()));
    // an equipment item draws the B1 card once its files arrive: wait for the item's name (up to 15 s)
    if (fr) await fr.waitForFunction(() => document.querySelector("#side .eqb1 .b2-hd h2, #side .ihead h3, #side .ih h3, #side .iname"), null, { timeout: 15000 }).catch(() => {});
    const title = fr ? await fr.evaluate(() => { const t = document.querySelector("#side .eqb1 .b2-hd h2, #side .ihead h3, #side .ih h3, #side h3, #side .iname"); return t ? t.textContent : document.querySelector("#side").innerText.slice(0, 200); }) : "";
    ok(/Work Gloves/.test(title), `${tag}: the card is for Work Gloves`);
    ok(/[?&]open=Work(\+|%20)Gloves/.test(p.url()), `${tag}: the address names the open item`);
    await p.goBack(); await p.waitForTimeout(500);
    ok(!(await isOpen()), `${tag}: Back closes it`);
    ok(!/open=/.test(p.url()) && /\/items\/equipment\/$/.test(p.url()), `${tag}: Back stays on the page`);
    ok(Math.abs((await p.evaluate(() => scrollY)) - y0) <= 1, `${tag}: the page under it didn't move`);
    await (w < 700 ? L.tap() : L.click());
    await p.waitForFunction(() => document.querySelector("dialog.qc.on"), null, { timeout: 20000 }).catch(() => {});
    if (w < 700) { const g = await p.locator(".qcgrab").boundingBox(); await p.mouse.move(g.x + g.width / 2, g.y + 8); await p.mouse.down(); await p.mouse.move(g.x + g.width / 2, g.y + 220, { steps: 6 }); await p.mouse.up(); }
    else await p.keyboard.press("Escape");
    await p.waitForTimeout(500);
    ok(!(await isOpen()) && Math.abs((await p.evaluate(() => scrollY)) - y0) <= 1, `${tag}: ${w < 700 ? "dragging the handle down" : "Escape"} closes it, page in place`);
    if (w >= 700) {
      const np = ctx.waitForEvent("page", { timeout: 6000 }).catch(() => null);
      await L.click({ modifiers: ["Control"] });
      const pg2 = await np; await p.waitForTimeout(300);
      ok(pg2 && /\/item\/work-gloves\/$/.test(pg2.url()) && !(await isOpen()), `${tag}: Ctrl+click opens the item page in a new tab, no popup`);
      if (pg2) await pg2.close();
      await p.goto("https://maplefm.gg/items/equipment/?open=Work%20Gloves", { waitUntil: "load" });
      ok(await p.waitForFunction(() => document.querySelector("dialog.qc.on"), null, { timeout: 20000 }).then(() => true, () => false), `${tag}: a shared ?open= link opens the card`);
    }
    ok(!errs.length, `${tag}: no script errors` + (errs.length ? ": " + errs[0] : ""));
    await ctx.close();
  }
  await b.close();
  console.log(fails.length ? `quickcard: ${fails.length} of ${checks} failed` : `quickcard: ${checks}/${checks} passed`);
  process.exit(fails.length ? 1 : 0);
})();
