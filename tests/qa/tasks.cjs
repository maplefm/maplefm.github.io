// Task measurements for the quality scorecard (UX directive section 12, Dec 22 2026, thread 02).
// Each task is done the shortest way a player can, by script, on the recorded market with a synthetic member, and
// measured: presses and typed words, time from the first press to the answer on screen, and how far the player must
// scroll to see the answer. These are AUTOMATED measurements on emulated screens; they are not player usability tests
// and never stand in for one. A task the script cannot finish is reported as not finished, with the step that failed.
//
//   QA_ENGINE=chromium QA_VIEWS=desktop,phone node tests/qa/tasks.cjs [--json out.json]
"use strict";
const fs = require("fs"), E = require("./e2e.cjs");
const VIEWS = (process.env.QA_VIEWS || "desktop,phone").split(",");
const OUT = process.argv.includes("--json") ? process.argv[process.argv.indexOf("--json") + 1] : null;
const N = "Steely Throwing Knives", rows = [];
const T = E.T();
const LIVE = () => E.bundle([{ s: "Brightmoss", i: N, p: 8800, q: 1, t: T - 300, r: "FM3", c: 7 }, { s: "Kettleworth", i: N, p: 9500, q: 1, t: T - 240, r: "FM5", c: 2 }, { s: "Duskwillow", i: N, p: 9900, q: 1, t: T - 900, r: "FM7", c: 4 }]);
const ready = "window.fmD && window.fmD() && (window.fmD().byName[" + JSON.stringify(N) + "] || {}).buy";
// how far below (or above) the visible screen an element is: 0 when on screen, else the scroll in px to bring its top in
const reach = (p, sel) => p.evaluate((sel) => { const e = typeof sel === "string" ? document.querySelector(sel) : null; if (!e) return null; const r = e.getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0 ? 0 : Math.round(r.top > 0 ? r.bottom - innerHeight : -r.top); }, sel);
function rec(task, view, o) { rows.push(Object.assign({ task, view, engine: E.ENGINE }, o)); console.log((o.done ? "done " : "NOT DONE ") + task + "@" + view + " | presses " + o.presses + ", typed " + (o.typed || 0) + ", " + (o.ms != null ? (o.ms / 1000).toFixed(1) + " s" : "-") + ", scroll " + (o.scroll != null ? o.scroll + " px" : "-") + (o.note ? " | " + o.note : "")); }
async function task(name, view, fn) { try { await fn(); } catch (e) { rec(name, view, { done: false, presses: null, note: "the script could not finish: " + String(e.message).split("\n")[0].slice(0, 160) }); } }
(async () => {
  const S = await E.start();
  for (const view of VIEWS) {
    const p = await S.open("/", view, { member: true, live: LIVE() }, ready);
    // 1. find an item by typing part of its name, then pick it
    await task("find-item", view, async () => {
      const t0 = Date.now(); let presses = 0;
      await p.click("#q"); presses++; await p.keyboard.type("Steely", { delay: 30 });
      const opt = p.locator("#sugg [role=option], #sugg a, #sugg button, #sugg li", { hasText: N }).first();
      await opt.waitFor({ state: "visible", timeout: 15000 }); await opt.click(); presses++;
      await p.waitForFunction((n) => { const ip = document.querySelector("#ip"); return ip && ip.dataset.item === n && ip.querySelector(".ih"); }, N, { timeout: 20000 });
      rec("find-item", view, { done: true, presses, typed: 1, ms: Date.now() - t0, scroll: await reach(p, "#ip .ih"), note: "type 'Steely', pick from the list" });
    });
    // 2. its current price: the first price on the card, without any press
    await task("see-current-price", view, async () => {
      const sc = await p.evaluate(() => { const d = [...document.querySelectorAll("#ip .hsv")].find((x) => /Cheapest now|Typical|Usually/i.test(x.innerText)); if (!d) return null; d.id = d.id || "qa-price"; return "#" + d.id; });
      rec("see-current-price", view, { done: !!sc, presses: 0, ms: 0, scroll: sc ? await reach(p, sc) : null, note: sc ? "" : "no price block found on the card" });
    });
    // 3. is the price reasonable: a typical price shown next to the cheapest one
    await task("judge-price", view, async () => {
      const has = await p.evaluate(() => { const t = (document.querySelector("#ip .ih") || {}).innerText || ""; const all = (document.querySelector("#ip") || {}).innerText || ""; return { head: /typical|usually|middle|sells for/i.test(t), card: /typical|usually|middle|sells for/i.test(all) }; });
      const sc = await p.evaluate(() => { const d = [...document.querySelectorAll("#ip .hsv")].find((x) => /Typical|Usually|sells for/i.test(x.innerText)); if (!d) return null; d.id = d.id || "qa-typ"; return "#" + d.id; });
      rec("judge-price", view, { done: !!sc || has.card, presses: 0, ms: 0, scroll: sc ? await reach(p, sc) : null, note: sc ? "a typical price beside it" : has.card ? "typical is on the card but not in the price blocks" : "no typical price on the card" });
    });
    // 4. the cheapest listing: the Where to buy row the card marks as cheapest
    await task("find-cheapest-listing", view, async () => {
      const ok = await p.locator("#ip .lbuy .li.cheap").count();
      rec("find-cheapest-listing", view, { done: ok > 0, presses: 0, ms: 0, scroll: ok ? await reach(p, "#ip .lbuy .li.cheap") : null, note: ok ? "" : "no row marked cheapest" });
    });
    // 5. price history: the card links to the item page, whose History tab lists the typical price by day
    await task("see-price-history", view, async () => {
      const t0 = Date.now(); let presses = 0; const link = p.locator("#ip a", { hasText: /price history/i }).first();
      const sc0 = await p.evaluate(() => { const a = [...document.querySelectorAll("#ip a")].find((x) => /price history/i.test(x.innerText)); if (!a) return null; a.id = a.id || "qa-hist"; return "#" + a.id; });
      const before = sc0 ? await reach(p, sc0) : null;
      await link.click(); presses++; await p.waitForURL(/\/item\//, { timeout: 30000 });
      await p.waitForTimeout(800);
      if (!(await p.locator(".days").first().isVisible().catch(() => false))) { const tab = p.locator("button, a, [role=tab]", { hasText: /^\s*History\s*$/ }).first(); if (await tab.count()) { await tab.click(); presses++; } }
      await p.locator(".days").first().waitFor({ state: "attached", timeout: 20000 });
      rec("see-price-history", view, { done: true, presses, ms: Date.now() - t0, scroll: (before || 0) + (await reach(p, ".days") || 0), note: "card link to the item page, then its History tab (typical price by day)" });
    });
    await p.context().close();
    // 6. switch worlds and see the other world's board
    await task("switch-world", view, async () => {
      const p = await S.open("/", view, { member: true, live: LIVE() }, ready);
      const b = p.locator("#worldsw button[data-world=Zenith]").first(); await b.scrollIntoViewIfNeeded(); const sc = await reach(p, "#worldsw"); const t0 = Date.now();
      await b.click();
      await p.waitForFunction(() => (document.querySelector("#worldsw button[data-world=Zenith]") || {}).getAttribute && document.querySelector("#worldsw button[data-world=Zenith]").getAttribute("aria-pressed") === "true", null, { timeout: 30000 });
      await p.waitForFunction(() => window.fmD && window.fmD() && window.fmD().list && window.fmD().list.length > 0, null, { timeout: 30000 });
      rec("switch-world", view, { done: true, presses: 1, ms: Date.now() - t0, scroll: sc, note: "the Server switch at the top" });
      await p.context().close();
    });
    // 7. find a monster from the home page with the site search
    await task("find-monster", view, async () => {
      const q = await S.open("/", view, { member: false }, null); const t0 = Date.now(); let presses = 0;
      const box = q.locator("[data-ssin]").first(); await box.scrollIntoViewIfNeeded(); await box.click(); presses++; await box.type("Mushmom", { delay: 30 });
      const res = q.locator("a[href*='/monster/mushmom']:visible").first(); await res.waitFor({ state: "visible", timeout: 15000 }); await res.click(); presses++;
      await q.waitForURL(/\/monster\/mushmom/, { timeout: 30000 });
      rec("find-monster", view, { done: true, presses, typed: 1, ms: Date.now() - t0, scroll: 0, note: "" });
      await q.context().close();
    });
  }
  await S.browser.close();
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ engine: E.ENGINE, emulated: true, automated: true, rows }, null, 1));
})();
