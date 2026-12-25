// "Report a wrong price" must open its box in every kind of item window, close on Cancel with nothing sent, send the
// player's note once, and keep the note when the server fails.
// Why: from Nov 28 to Dec 22 2026 the button did nothing on ordinary items. It sits inside the More stats fold, and the
// box was put next to a row that was no longer directly in the window.
//   node tests/wrong-price-report.cjs     FIXTURE=market-a by default, SITE_ROOT=<checkout> tests another branch
"use strict";
const S = require("./qa/site.cjs");
const ITEMS = ["Iron Ore", "Gloves Attack Scroll: Intermediate", "Work Gloves"], NOTE = "Sells for less than this";
const lines = []; let fails = 0;
const say = (good, text) => { lines.push((good ? "ok   " : "FAIL ") + text); if (!good) fails++; };
async function visit(site, view, item) {
  const ctx = await site.context(view), where = item + " (" + view + "): ", sent = []; let status = 500;
  try {
    await ctx.route("https://api.maplefm.gg/wrongprice*", (r) => { sent.push(JSON.parse(r.request().postData())); return r.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }); });
    const page = await ctx.newPage(); page.setDefaultTimeout(8000);
    await page.goto("https://maplefm.gg/#item=" + encodeURIComponent(item), { waitUntil: "load", timeout: 60000 });
    await page.waitForFunction(() => { const d = window.fmD && window.fmD(); return d && !d.preview; }, null, { timeout: 60000 });
    await page.waitForSelector("#ip > .eqb1 .b2, #ip > .ih", { timeout: 30000 }); await page.waitForTimeout(1500);
    const press = (sel, text) => page.locator(sel, text ? { hasText: text } : {}).locator("visible=true").first().click();
    if (await page.locator("#ip button", { hasText: /^More stats/ }).locator("visible=true").count()) { await press("#ip button", /^More stats/); await page.waitForTimeout(400); }
    const box = page.locator(".wrongf"), text = page.locator(".wrongf textarea");
    await press("button.wrongl"); await page.waitForTimeout(400);
    if (!await box.isVisible()) { say(false, where + "the button opens nothing"); return; }
    const ready = await page.waitForFunction(() => { const e = document.querySelector(".wrongf textarea"), r = e.getBoundingClientRect(); return e === document.activeElement && r.top >= 0 && r.bottom <= innerHeight; }, null, { timeout: 4000 }).then(() => true, () => false);
    say(ready, where + "the box opens on screen, ready to type in");
    await press("button.wrongl"); say(await box.count() === 1, where + "a second press doesn't open a second box");
    await press(".wrongf button", /^Cancel$/); say(await box.count() === 0 && !sent.length, where + "Cancel closes it and sends nothing");
    await press("button.wrongl"); await text.fill(NOTE);
    // new prices draw the card again while someone writes: a window made narrower or wider does the same, on demand
    const size = page.viewportSize(); await page.evaluate(() => { window.OLDFOOT = document.querySelector("#ip .ifoot"); });
    await page.setViewportSize({ width: size.width > 860 ? 800 : 1300, height: size.height }); await page.waitForTimeout(400); await page.setViewportSize(size); await page.waitForTimeout(400);
    say(await page.evaluate(() => !window.OLDFOOT.isConnected) && await box.isVisible() && await text.inputValue() === NOTE && await text.evaluate((e) => e === document.activeElement), where + "the card drawn again keeps the box, its words and the cursor");
    await press(".wrongf button", /^Send$/); await page.waitForTimeout(500);
    say(sent.length === 1 && /Couldn't send/.test(await box.innerText()) && await text.inputValue() === NOTE, where + "when the server fails it says so and keeps the note");
    status = 200; await press(".wrongf button", /^Send$/); await page.waitForTimeout(500);
    say(sent.length === 2 && sent[1].i === item && sent[1].note === NOTE && /Thanks, sent/.test(await box.innerText()), where + "the report names the item, carries the note and is confirmed");
  } catch (e) { say(false, where + e.message.split("\n")[0]); } finally { await ctx.close(); }
}
(async () => {
  const site = await S.start(), jobs = ["phone", "desktop"].flatMap((v) => ITEMS.map((i) => [v, i]));
  await Promise.all([0, 1, 2].map(async () => { while (jobs.length) await visit(site, ...jobs.shift()); }));
  await site.browser.close(); console.log(lines.sort().join("\n")); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})();
