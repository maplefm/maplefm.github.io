// Nothing a player can do may disappear by accident (Dec 22 2026).
// Why: the equipment card released on Dec 21 left out Watch, Sell list, Stat alert (a member benefit) and Log a trade.
// Every check passed, because no test knew the card before had them. This one opens each main part of the site, as a
// visitor and as a made-up Club member, on a phone and a computer, and looks for every action in feature-list.json.
//   node tests/feature-list.cjs [part of a name]     FIXTURE=market-a by default, SITE_ROOT=<checkout> tests another branch
// Fails when an action is gone that nobody agreed to lose. "missing" in the list is a known loss being repaired: it is
// printed every time, and once the action is back the test asks for the note to be taken out.
"use strict";
const S = require("./qa/site.cjs"), LIST = require("./feature-list.json").places;
const ONE = process.argv[2], places = LIST.filter((p) => !ONE || p.name.includes(ONE));
const ACCOUNT = { signedIn: true, account: { id: "900000000000000002", name: "Synthetic Club", club: true, mega: true, chars: [], watchers: [] } };
const lines = []; let fails = 0, checked = 0;
const say = (good, text) => { lines.push((good ? "ok   " : "FAIL ") + text); if (!good) fails++; };
// every control that can be seen, by the name a player or a screen reader gets
const names = (page, root) => page.evaluate((root) => {
  const box = document.querySelector(root) || document.body; box.querySelectorAll("details:not([open])").forEach((d) => { d.open = true; });
  return [...box.querySelectorAll("a[href],button,input,select,textarea,summary,[role=button],[role=tab],[tabindex='0']")]
    .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden")
    .map((e) => [e.getAttribute("aria-label"), e.labels && e.labels[0] && e.labels[0].innerText, e.placeholder, e.innerText, e.title].map((t) => (t || "").replace(/\s+/g, " ").trim()).filter(Boolean));
}, root || "body");
async function visit(site, place, view) {
  const ctx = await site.context(view), where = place.name + " (" + (place.who || "visitor") + ", " + view + ")";
  try {
    if (place.who) await ctx.route(/^https:\/\/api\.maplefm\.gg\/me(\?|$)/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: JSON.stringify(ACCOUNT) }));
    const page = await ctx.newPage(); await page.goto("https://maplefm.gg" + place.open, { waitUntil: "load", timeout: 60000 });
    if (/^\/(#|$)/.test(place.open)) await page.waitForFunction(() => { const d = window.fmD && window.fmD(); return d && !d.preview; }, null, { timeout: 60000 });
    if (/#item=/.test(place.open)) await page.waitForSelector("#ip > .eqb1 .b2, #ip > .ih", { timeout: 30000 });
    await page.waitForTimeout(1500);
    for (const press of place.press || []) { await page.locator(press).first().click({ timeout: 10000 }); await page.waitForTimeout(700); }
    const seen = await names(page, place.root);
    for (const entry of place.actions) {
      const action = entry.action || entry, there = seen.some((n) => n.some((t) => new RegExp(action).test(t))); checked++;
      if (entry.gone) continue;
      if (entry.missing) lines.push((there ? "back " : "known") + " " + where + ": " + action + (there ? " is back. Take its note out of feature-list.json" : " is missing " + entry.missing));
      else if (!there) say(false, where + ": nothing matches " + action);
    }
  } catch (e) { say(false, where + ": could not be opened: " + e.message.split("\n")[0]); }
  await ctx.close();
}
(async () => {
  const site = await S.start(), jobs = places.flatMap((p) => (p.view ? [p.view] : ["phone", "desktop"]).map((v) => [p, v]));
  await Promise.all([0, 1, 2].map(async () => { while (jobs.length) { const [p, v] = jobs.shift(); await visit(site, p, v); } }));
  await site.browser.close();
  say(ONE ? checked > 0 : checked > 200, checked + " actions looked for in " + places.length + " parts");
  console.log(lines.sort().join("\n")); console.log(fails ? fails + " failed" : "nothing is missing that wasn't known"); process.exit(fails ? 1 : 0);
})();
