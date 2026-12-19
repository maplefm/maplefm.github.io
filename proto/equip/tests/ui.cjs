#!/usr/bin/env node
// Checks for the equipment prototype (Cycle 5, thread 01). Runs offline: the prototype's files are served from a
// folder (EQUIP_DIR, default proto/equip) through the browser's request routing; nothing reaches the network.
//   NODE_PATH=$(npm root -g) node proto/equip/tests/ui.cjs            (prints one line per check, exits 1 on a failure)
// Part 1 uses made-up data (tests/synthetic.cjs): every attack total 0-25 and 99 must be findable, shown as its own
// total, and priced only from its own copies. Part 2 uses the recorded market pack the prototype ships with.
"use strict";
const fs = require("fs"), path = require("path"), pw = require("playwright");
const DIR = path.resolve(process.env.EQUIP_DIR || path.join(__dirname, ".."));
const FONTS = path.join(__dirname, "..", "..", "training", "fonts");
const SYN = require("./synthetic.cjs");
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
let pass = 0, fail = 0; const failed = [];
function ok(name, cond, info) { if (ONLY && !ONLY.test(name)) return; if (cond) { pass++; console.log("PASS " + name); } else { fail++; failed.push(name); console.log("FAIL " + name + (info ? "  " + String(info).slice(0, 300) : "")); } }
const TYPES = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", woff2: "font/woff2" };

async function page(browser, view, data) {
  const ctx = await browser.newContext(view === "phone" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : view === "narrow" ? { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  const outside = [];
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (u.host !== "equip.test") { outside.push(u.href); return r.abort(); }
    let f = decodeURIComponent(u.pathname);
    if (f.startsWith("/training/fonts/")) f = path.join(FONTS, path.basename(f)); else f = path.join(DIR, f.replace(/^\/equip\//, "/"));
    if (data && /equip-sample\.json$/.test(f)) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" });
    return r.fulfill({ status: 200, contentType: TYPES[path.extname(f).slice(1)] || "application/octet-stream", body: fs.readFileSync(f) });
  });
  const p = await ctx.newPage(); p.errors = []; p.on("pageerror", (e) => p.errors.push(String(e))); p.outside = outside;
  p.go = async (hash) => { await p.goto("http://equip.test/equip/index.html#" + hash); await p.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 20000 }); await p.waitForTimeout(80); };
  p.hash = async (hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(120); };
  return p;
}
const q = (s) => "q=" + encodeURIComponent(s);
// a part that throws is a failure of its own (named), and the other parts still run: a crash never passes
async function part(name, fn) { try { await fn(); ok(name, true); } catch (e) { ok(name, false, "threw: " + String(e && e.message || e).split("\n")[0]); } }
const text = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.textContent.replace(/\s+/g, " ").trim()), sel);

(async () => {
  const browser = await pw.chromium.launch();
  try {
    await part("part-1-synthetic-ran", async () => {
    const syn = SYN.build(), D = await page(browser, "desktop", syn);
    await D.go("w=Windia&d=a&" + q("work gloves"));
    // every value from 1 to 25 and 99: exact search finds exactly its own copy, in all three layouts
    const miss = { a: [], b: [], c: [], strip: [], own: [] };
    const strip = await text(D, ".rungs button b");
    SYN.VALUES.forEach((v) => { if (strip.indexOf(String(v)) < 0) miss.strip.push(v); });
    for (const v of SYN.VALUES.filter((v) => v > 0)) {
      await D.hash("w=Windia&d=a&" + q("work gloves " + v + " att"));
      const a = await text(D, ".tA tbody tr.now td.st");
      const want = v === 7 || v === 8 ? 2 : 1;   // the made-up data has one more 7 ATT (crit not read) and 8 ATT (slots not read)
      if (a.length !== want || a.some((t) => parseInt(t, 10) !== v)) miss.a.push(v + ":" + JSON.stringify(a));
      await D.hash("w=Windia&d=c&" + q("work gloves " + v + " att"));
      const c = await text(D, ".card.now .bdg.big b");
      if (c.length !== want || c.some((t) => parseInt(t, 10) !== v)) miss.c.push(v + ":" + JSON.stringify(c));
      await D.hash("w=Windia&d=b&" + q("work gloves " + v + " att"));
      const b = await D.evaluate(() => [...document.querySelectorAll(".tB tr.rung")].map((r) => ({ v: parseInt(r.querySelector("th b").textContent, 10), now: r.children[1].textContent })));
      if (b.length !== 1 || b[0].v !== v) miss.b.push(v + ":" + JSON.stringify(b));
      // the step's price is its own copy's price (the made-up prices are all different)
      else if (b[0].now.indexOf(fmt(SYN.price(v))) < 0) miss.own.push(v + ": " + b[0].now + " vs " + fmt(SYN.price(v)));
    }
    ok("every-value-findable-table", !miss.a.length, miss.a.join(" "));
    ok("every-value-findable-badges", !miss.c.length, miss.c.join(" "));
    ok("every-value-own-ladder-step", !miss.b.length, miss.b.join(" "));
    ok("every-step-priced-by-own-copies", !miss.own.length, miss.own.join(" "));
    ok("every-listed-value-in-strip", !miss.strip.length, "missing " + miss.strip.join(","));
    // "10+" has no ceiling: 10..25 and 99 listed now
    await D.hash("w=Windia&d=a&" + q("work gloves 10+"));
    const ten = (await text(D, ".tA tbody tr.now td.st")).map((t) => parseInt(t, 10)).sort((x, y) => x - y);
    ok("ten-plus-no-ceiling", JSON.stringify(ten) === JSON.stringify(SYN.VALUES.filter((v) => v >= 10)), JSON.stringify(ten));
    // a value with nothing listed now: says so, gives its own last sighting, never another value's price
    await D.hash("w=Windia&d=a&" + q("work gloves 30 att"));
    const none = (await text(D, "#answer")).join(" ");
    const neighbours = SYN.VALUES.map((v) => fmt(SYN.price(v)));
    ok("no-listing-says-none", /No Work Gloves with 30 ATT listed now/.test(none), none);
    ok("no-listing-own-last-seen", /30 ATT listed .* at 123.5M \(asking\)/.test(none), none);
    ok("no-listing-no-neighbour-price", !neighbours.some((n) => none.indexOf(" " + n) >= 0 && n !== "123M"), none);
    // a value never seen: none, and says it is no record rather than impossible
    await D.hash("w=Windia&d=a&" + q("work gloves 40 att"));
    const never = (await text(D, "#answer")).join(" ");
    ok("never-seen-not-impossible", /None seen in this data/.test(never) && /not that it can't exist/.test(never), never);
    // sales are labelled as sales, listings as asking
    await D.hash("w=Windia&d=a&" + q("work gloves 31 att") + "&show=nos");
    const s31 = await D.evaluate(() => [...document.querySelectorAll(".tA tbody tr.sold td.price small")].map((e) => e.textContent));
    ok("sale-labelled-sold", s31.length === 1 && /^Sold for/.test(s31[0]), JSON.stringify(s31));
    await D.hash("w=Windia&d=a&" + q("work gloves 10 att"));
    const a10 = await D.evaluate(() => [...document.querySelectorAll(".tA tbody tr.now td.price small")].map((e) => e.textContent));
    const crit10 = await D.evaluate(() => [...document.querySelectorAll(".tA tbody tr.now td.st2")].filter((t) => /Crit/.test(t.textContent)).map((t) => t.textContent.replace(/\s+/g, " ").trim()));
    ok("stat-shown-is-total-not-bonus", crit10.length === 1 && /^1% Crit/.test(crit10[0]), JSON.stringify(crit10));
    ok("ask-never-called-sale", a10.length === 1 && /^Asking/.test(a10[0]), JSON.stringify(a10));
    // unknown never becomes 0 or clean
    await D.hash("w=Windia&d=a&" + q("work gloves") + "&show=n");
    const rows = await D.evaluate(() => [...document.querySelectorAll(".tA tbody tr.now")].map((r) => ({ st: r.querySelector("td.st").textContent.replace(/\s+/g, " ").trim(), crit: ([...r.querySelectorAll("td.st2")].filter((t) => /Crit/.test(t.textContent))[0] || {}).textContent, cond: r.querySelector("td.cond b").textContent, price: r.querySelector("td.price b").textContent })));
    const unread = rows.filter((r) => r.price === "5,000")[0], noCrit = rows.filter((r) => r.price === "7M")[0], noSlots = rows.filter((r) => r.price === "8M")[0];
    ok("unread-copy-shows-not-read", unread && /^\?/.test(unread.st) && !/^0/.test(unread.st) && unread.cond !== "Clean", JSON.stringify(unread));
    ok("unread-stat-not-zero", noCrit && /\?/.test(noCrit.crit || "") && !/^0/.test(noCrit.crit || ""), JSON.stringify(noCrit));
    ok("unread-slots-not-clean", noSlots && noSlots.cond !== "Clean" && /not read/i.test(noSlots.cond), JSON.stringify(noSlots));
    // a stat filter leaves unread copies out and says how many
    await D.hash("w=Windia&d=a&" + q("work gloves 2 crit"));
    const unsure = (await text(D, "#answer")).join(" ");
    ok("filter-counts-unsure", /might match, but the stat or slot line you filter on wasn't read/.test(unsure) && /had no stats read/.test(unsure), unsure);
    // above what known scrolls reach: kept, shown, flagged
    await D.hash("w=Windia&d=a&" + q("work gloves 25 att"));
    const c25 = (await text(D, ".tA tbody tr.now td.cond")).join(" ");
    ok("above-ceiling-kept-and-flagged", /Check in game/.test(c25) && (await text(D, ".tA tbody tr.now td.st")).length === 1, c25);
    // a link to an item and a stat range lands on that view
    await D.hash("item=Work%20Gloves&ATT=12-14&d=c");
    const chips = (await text(D, "#read .chip")).join(" | ");
    const c12 = (await text(D, ".card.now .bdg.big b")).map((t) => parseInt(t, 10));
    ok("item-link-range", /ATT 12 to 14/.test(chips) && JSON.stringify(c12.sort((x, y) => x - y)) === "[12,13,14]", chips + " " + JSON.stringify(c12));
    // the world switch keeps the search
    await D.go("w=Windia&d=a&" + q("work gloves 11 att")); await D.click('[data-world="Zenith"]'); await D.waitForTimeout(150);
    ok("world-switch-keeps-search", (await D.inputValue("#q")) === "work gloves 11 att" && /w=Zenith/.test(D.url()) && (await text(D, ".tA tbody tr.now td.st")).length === 1);
    // a filter control writes the search box back in words
    await D.go("w=Windia&d=a&" + q("work gloves")); await D.fill('input[data-stat="ATT"][data-end="lo"]', "12"); await D.press('input[data-stat="ATT"][data-end="lo"]', "Tab"); await D.waitForTimeout(120);
    ok("filter-writes-search", /12\+ att work gloves/i.test(await D.inputValue("#q")), await D.inputValue("#q"));
    ok("no-page-errors-synthetic", !D.errors.length, D.errors.join(" | "));
    ok("nothing-fetched-outside", !D.outside.length, D.outside.join(" "));
    await D.context().close();
    });
    await part("part-2-recorded-pack-ran", async () => {
    const R = await page(browser, "desktop", null);
    const cnt = async (h) => { await R.go(h); return (await text(R, ".tA tbody tr.now td.st")).length; };
    ok("pack-windia-9-att", (await cnt("w=Windia&d=a&" + q("9 ATT Work Gloves"))) === 2);
    ok("pack-windia-10-plus", (await cnt("w=Windia&d=a&" + q("Work Gloves 10+"))) === 4);
    ok("pack-windia-11-findable", (await cnt("w=Windia&d=a&" + q("work gloves 11 att"))) === 1);
    await R.go("w=Windia&d=a&" + q("cheapest 10 att gloves"));
    const first = await R.evaluate(() => { const r = document.querySelector(".tA tbody tr.now"); return r && { item: r.querySelector(".iname").textContent, st: parseInt(r.querySelector("td.st").textContent, 10) }; });
    ok("pack-kind-search-every-glove", first && first.st === 10 && (await text(R, ".tA tbody tr.now td.iname")).some((n) => n === "Work Gloves"), JSON.stringify(first));
    await R.go("w=Windia&d=a&" + q("15 att gloves"));
    ok("pack-15-att-gloves-not-a-scroll", /No gloves with 15 ATT listed now/.test((await text(R, "#answer")).join(" ")) && (await text(R, "#read .chip")).some((c) => /Every glove/.test(c)));
    ok("pack-zenith-search", (await cnt("w=Zenith&d=a&" + q("work gloves 5+"))) >= 1);
    ok("no-page-errors-pack", !R.errors.length, R.errors.join(" | "));
    await R.context().close();
    });
    await part("part-3-phones-ran", async () => {
    for (const view of ["phone", "narrow"]) for (const d of ["a", "b", "c"]) {
      const P = await page(browser, view, null); await P.go("w=Windia&d=" + d + "&" + q("work gloves 6+ att"));
      if (d === "b") { await P.click(".tB tr.rung th button"); await P.waitForTimeout(100); }
      const m = await P.evaluate(() => {
        const over = document.documentElement.scrollWidth - innerWidth;
        const small = [...document.querySelectorAll("#out button, #filters button, #read button, #filters select, #filters input")].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect()).filter((r) => r.height < 36 || r.width < 36).length;
        // a row wider than the screen can also be cut off by a box that hides overflow: every result row must fit
        const cut = [...document.querySelectorAll("#out tr, #out li, #answer p, #filters fieldset")].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect()).filter((r) => r.right > innerWidth + 1 || r.left < -1).length;
        return { over, small, cut };
      });
      ok("phone-no-sideways-scroll-" + view + "-" + d, m.over <= 0, JSON.stringify(m));
      ok("phone-nothing-cut-off-" + view + "-" + d, m.cut === 0, JSON.stringify(m));
      ok("phone-tap-targets-" + view + "-" + d, m.small === 0, JSON.stringify(m));
      await P.context().close();
    }
    });
  } finally { await browser.close(); }
  console.log(pass + " passed, " + fail + " failed" + (failed.length ? ": " + failed.join(", ") : ""));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("CRASH " + (e.stack || e)); process.exit(2); });

// written separately from the model's fmt() on purpose (Cycle 6 finding A: the old test copied the model's bug)
function fmt(n) {
  n = Math.round(n);
  const u = n >= 999.5e6 ? [1e9, "B", 2] : n >= 999.5e3 ? [1e6, "M", n >= 9.95e6 ? 1 : 2] : n >= 1e4 ? [1e3, "K", n >= 99.95e3 ? 0 : 1] : null;
  return u ? String(+(n / u[0]).toFixed(u[2])) + u[1] : n.toLocaleString("en-US");
}
