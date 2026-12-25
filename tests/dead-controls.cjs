// A control that changes nothing is not offered: the time window and spot holders while the server makes the list, Stock
// where every listing holds one, and the watcher list without hovered items. Stock stays where a listing holds more.
//   node tests/dead-controls.cjs     SITE_ROOT=<checkout> tests another branch
"use strict";
const S = require("./qa/site.cjs");
let fails = 0;
const say = (good, text) => { console.log((good ? "ok   " : "FAIL ") + text); if (!good) fails++; };
(async () => {
  const site = await S.start();
  for (const view of ["phone", "desktop"]) {
    const ctx = await site.context(view), page = await ctx.newPage(); page.setDefaultTimeout(8000);
    const go = async (path) => { await page.goto("about:blank"); await page.goto("https://maplefm.gg" + path, { waitUntil: "load", timeout: 60000 }); await page.waitForFunction(() => { const d = window.fmD && window.fmD(); return d && !d.preview; }, null, { timeout: 60000 }); await page.waitForTimeout(1200); };
    const stock = () => page.evaluate(() => [...document.querySelectorAll("#ip .lsort, #ip .lsortm option")].filter((e) => /stock/i.test(e.textContent)).length);
    try {
      await go("/"); const server = await page.evaluate(() => !!window.fmD().snap);
      await page.locator("#fbtn").click(); await page.waitForTimeout(300);
      say(await page.locator("#win").isVisible() === !server && await page.locator("#f-spot").isVisible() === !server, "time window and spot holders are offered only when they work (" + view + ", list from " + (server ? "the server" : "this page") + ")");
      say(await page.locator("#fwin7").isVisible() === server, "the filters say the 7 days the list is made of (" + view + ")");
      const names = await page.evaluate(() => { const l = window.fmD().list.filter((i) => (i.buy || []).filter(Boolean).length > 4), more = (i) => i.buy.some((x) => x && !(x.n > 1) && x.q > 1), sets = (i) => i.buy.filter((x) => x && x.n > 1).length / i.buy.length; return [(l.find((i) => !more(i)) || {}).item, (l.find(more) || {}).item, (l.filter((i) => !more(i) && sets(i)).sort((a, b) => sets(b) - sets(a))[0] || {}).item]; });
      if (names[0]) { await go("/#item=" + encodeURIComponent(names[0])); say(await stock() === 0, "no Stock where every listing holds one: " + names[0] + " (" + view + ")"); }
      if (names[1]) { await go("/#item=" + encodeURIComponent(names[1])); say(await stock() > 0, "Stock where a listing holds more: " + names[1] + " (" + view + ")"); }
      if (names[2]) { await go("/#item=" + encodeURIComponent(names[2])); say(await stock() === 0 && await page.locator("#ip .lbuy small", { hasText: /^set of/ }).count() > 0, "no Stock where only sets hold more, their size stays under the price: " + names[2] + " (" + view + ")"); }
      await go("/#sell"); say(!await page.locator("#sell-src").isVisible() && !await page.locator("#sell-refresh").isVisible(), "no watcher list without hovered items (" + view + ")");
      say(await page.locator("#sell-item").isVisible() && await page.locator("#sell-clear").isVisible(), "adding by name and clearing the list are still there (" + view + ")");
    } catch (e) { say(false, view + ": " + e.message.split("\n")[0]); }
    await ctx.close();
  }
  await site.browser.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})();
