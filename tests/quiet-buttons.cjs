// Buttons that used to do nothing, or half of what they say:
//   - the menu's "All item prices" opens the list of all items
//   - Look up (Shops) and Add it (Quests) with an empty box put the cursor in that box
//   - "Remove picture and stats" on the selling form also empties the stats the reader filled in, never the player's own
//   - "Log this buy" hands over the exact price, not a rounded one
//   node tests/quiet-buttons.cjs     SITE_ROOT=<checkout> tests another branch
"use strict";
const S = require("./qa/site.cjs");
let fails = 0;
const say = (good, text) => { console.log((good ? "ok   " : "FAIL ") + text); if (!good) fails++; };
(async () => {
  const site = await S.start();
  for (const view of ["phone", "desktop"]) {
    const ctx = await site.context(view), page = await ctx.newPage(); page.setDefaultTimeout(8000);
    // the pointer can rest on an item after a menu click, and the site then asks for that item's card early: not what is tested here
    await ctx.route(/api\.maplefm\.gg\/data\/card\?/, (r) => r.fulfill({ status: 404, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }));
    const go = async (path) => { await page.goto("about:blank"); await page.goto("https://maplefm.gg" + path, { waitUntil: "load", timeout: 60000 }); await page.waitForTimeout(1200); };
    const part = async (name, f) => { try { await f(); } catch (e) { say(false, name + " (" + view + "): " + e.message.split("\n")[0]); } };
    await part("All item prices", async () => {
      await go("/"); if (await page.locator("#menubtn").isVisible()) { await page.click("#menubtn"); await page.click("#m-items"); } else { await page.click('.nb [data-nb="more"]'); await page.locator('a[href="/items/"]:visible, #m-items:visible').first().click(); } await page.waitForTimeout(1500);
      say(new URL(page.url()).pathname === "/items/", "All item prices opens the list (" + view + ")");
    });
    for (const [name, path, button, box] of [["Look up", "/shop.html", "#go", "q"], ["Add it", "/quests.html", "#addb", "addn"]]) await part(name, async () => {
      await go(path); await page.evaluate((b) => { for (let e = document.querySelector(b); e; e = e.parentElement) { e.hidden = false; if (e.tagName === "DETAILS") e.open = true; } }, button);
      await page.click(button); await page.waitForTimeout(200);
      say(await page.evaluate(() => document.activeElement.id) === box, name + " with an empty box puts the cursor in it (" + view + ")");
    });
    await part("Log this buy", async () => {
      await go("/#positions&plog=b,7018323,3,Red%20Whip"); await page.waitForFunction(() => document.getElementById("pos-paid").value, null, { timeout: 30000 });
      const paid = await page.inputValue("#pos-paid"); say(paid === "7,018,323", "a logged buy keeps its exact price, " + paid + " (" + view + ")");
    });
    await part("Remove picture and stats", async () => {
      await ctx.route(/api\.maplefm\.gg\/market(\?|$)/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: JSON.stringify(/mine=1/.test(r.request().url()) ? { signedIn: true, worlds: ["Zenith"], me: { id: "9", name: "Tester", ign: "Tester", ok: true }, listings: [], offers: [] } : { listings: [] }) }));
      const stats = page.locator("[name=stats]"), remove = page.locator("button", { hasText: "Remove picture and stats" });
      const read = async () => { await page.locator("input[type=file]").first().setInputFiles({ name: "tip.png", mimeType: "image/png", buffer: Buffer.from("x") }); await remove.waitFor(); await page.waitForTimeout(300); };
      await go("/market.html#new"); await page.waitForSelector(".shot");
      await page.evaluate(() => { window.fmReadTip = () => Promise.resolve({ name: "Work Gloves", statsText: "+5 ATT, 4 slots", statsFull: "Weapon Attack +5", pic: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" }); });
      await read(); const filled = await stats.inputValue(); await remove.click();
      say(filled === "+5 ATT, 4 slots" && await stats.inputValue() === "", "Remove picture and stats empties the stats that were read (" + view + ")");
      await read(); await stats.fill("+7 ATT"); await remove.click();
      say(await stats.inputValue() === "+7 ATT", "and leaves stats the player typed (" + view + ")");
    });
    await ctx.close();
  }
  await site.browser.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})();
