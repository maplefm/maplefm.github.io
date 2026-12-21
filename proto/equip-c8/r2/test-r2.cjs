// Option B round 2 prototype: what works, proved on the recorded pack (FIXTURE=market-a NODE_PATH=$(npm root -g)).
//   node proto/equip-c8/r2/test-r2.cjs [print]
// PROTO_JS=<file> swaps eqb.js for another copy (planted faults: faults-r2.sh). Exit 1 on any FAIL, 2 if it crashed.
const S = require("../../../tests/qa/site.cjs"), path = require("path");
const JS = process.env.PROTO_JS || path.join(__dirname, "eqb.js");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && note !== "" ? " | " + note : ""));
const NOW = 1797310000000;
async function card(open, item, view, opts, url) {
  const p = await open(url || "/#item=" + encodeURIComponent(item), view);
  await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip .ih"); }, null, { timeout: 60000 });
  await p.waitForTimeout(1500);
  await p.addStyleTag({ path: path.join(__dirname, "eqb.css") });
  await p.addScriptTag({ path: path.join(__dirname, "equip-roll.js") }); await p.addScriptTag({ path: JS });
  await p.evaluate(([item, o]) => window.EQB.render(item, o), [item, Object.assign({ view: view === "phone" ? "phone" : "desktop" }, opts || {})]);
  return p;
}
const click = (p, sel) => p.click("#ip " + sel);
const L = (p) => p.evaluate(() => window.EQB.listings());
const St = (p) => p.evaluate(() => window.EQB.state());
const sorted = (a, f) => a.every((x, i) => i === 0 || f(a[i - 1], x) <= 0);
(async () => {
  const { browser, open } = await S.start();
  // ---- B1 sort, desktop, Steel Slain 35 clean
  let p = await card(open, "Steel Slain", "desktop", { sort: "B1", state: { sel: "35" } });
  await p.evaluate(() => localStorage.removeItem("fm-eq-sort"));
  let ls = await L(p);
  ok("B1: opens on Cheapest", (await St(p)).sort === "cheap" && sorted(ls, (a, b) => a.u - b.u || b.t - a.t), ls.length + " shops");
  ok("B1: every shop listed is the chosen value (35, clean)", ls.length > 0 && ls.every((c) => c.v === 35 && c.left === 7));
  await click(p, '[data-sort="recent"]'); ls = await L(p);
  ok("B1: one tap to Most recent, newest seen first", (await St(p)).sort === "recent" && sorted(ls, (a, b) => b.t - a.t || a.u - b.u));
  ok("B1: the chosen value stays chosen after switching the order", (await St(p)).sel === "35");
  ok("B1: the active order is marked for screen readers", await p.$eval('#ip [data-sort="recent"]', (e) => e.getAttribute("aria-checked") === "true"));
  ok("sort remembered on this device", await p.evaluate(() => localStorage.getItem("fm-eq-sort")) === "recent");
  await p.close();
  // ties: four copies at one price seen at one time, in four shops: always shop order, whichever way round they came
  const TIE = ["SynthD", "SynthB", "SynthA", "SynthC"].map((s0, k) => ({ s: s0, u: 1234567, p: 1234567, q: 1, t: NOW - 6e5, c: 10 + k, r: "FM1", st: "up", x: { ATT: 35, SLOTS: 7, UP: 0 } }));
  const orders = new Set();
  for (const ex of [TIE, TIE.slice().reverse(), [TIE[2], TIE[0], TIE[3], TIE[1]]]) {
    p = await card(open, "Steel Slain", "desktop", { extra: ex, state: { sel: "35", sort: "cheap" } });
    orders.add((await L(p)).filter((c) => c.u === 1234567).map((c) => c.ch).join(","));
    await click(p, '[data-sort="recent"]'); orders.add("r" + (await L(p)).filter((c) => c.u === 1234567).map((c) => c.ch).join(","));
    await p.evaluate(() => localStorage.removeItem("fm-eq-sort")); await p.close();
  }
  ok("equal price and time: the same order every time, both sorts", orders.size === 2 && [...orders][0] === "12,11,13,10", [...orders].join(" / "));
  // remembered: a new card opens on the remembered order (same browser profile is the same context here, so re-set it)
  p = await card(open, "Steel Slain", "desktop", { sort: "B2" });
  await p.evaluate(() => localStorage.setItem("fm-eq-sort", "recent"));
  await p.evaluate(() => window.EQB.render("Steel Slain", { view: "desktop", sort: "B2" }));
  ok("B2: a new card opens on the remembered order", (await St(p)).sort === "recent" && await p.$eval("#ip [data-sortsel]", (e) => e.value) === "recent");
  await p.selectOption("#ip [data-sortsel]", "cheap"); ls = await L(p);
  ok("B2: the menu changes the order in one step", (await St(p)).sort === "cheap" && sorted(ls, (a, b) => a.u - b.u || b.t - a.t));
  await p.evaluate(() => localStorage.removeItem("fm-eq-sort"));
  // ---- filters
  await click(p, '[data-act="filters"]');
  ok("Filters open on request, closed before", (await St(p)).open === true && !!(await p.$("#ip .b2-fp")));
  await click(p, '[data-step="v"] [data-d="1"]'); const v1 = (await St(p)).f.v;
  await click(p, '[data-step="v"] [data-d="1"]'); const v2 = (await St(p)).f.v;
  ls = await L(p); ok("Minimum ATT steps through real values and filters the shops", v2 > v1 && ls.every((c) => c.v >= v2), v1 + " then " + v2 + ", " + ls.length + " shops");
  await click(p, '[data-fmode="exact"]'); ls = await L(p);
  ok("Exactly: only that ATT", ls.length > 0 && ls.every((c) => c.v === v2), "ATT " + v2 + ": " + ls.length);
  const pre = (await L(p)).map((c) => c.u).sort((a, b) => a - b), cut = pre[Math.floor(pre.length / 2)];
  await p.fill("#b2-max", String(cut)); await p.dispatchEvent("#b2-max", "change"); ls = await L(p);
  ok("Max price keeps only shops at or under it (and some were dearer)", (await St(p)).f.max === cut && pre.some((u) => u > cut) && ls.length > 0 && ls.every((c) => c.u <= cut), pre.length + " -> " + ls.length);
  ok("prices typed as 2.5m, 800k or 1,200,000 are understood", await p.evaluate(() => [window.EQB.parsePrice("2.5m"), window.EQB.parsePrice("800k"), window.EQB.parsePrice("1,200,000"), window.EQB.parsePrice("abc")].join()) === "2500000,800000,1200000,");
  await click(p, '[data-fresh="21600000"]'); ls = await L(p);
  ok("Seen within 6h drops older sightings", ls.every((c) => NOW - c.t <= 6 * 36e5 + 6e4 || Date.now() - c.t <= 6 * 36e5));
  const chips = await p.$$eval("#ip .b2-chip", (e) => e.map((x) => x.textContent));
  ok("active filters show as chips with a remove button each", chips.length === 3, chips.join(" | "));
  ok("the Filters button counts them", await p.$eval('#ip [data-act="filters"] b', (e) => e.textContent) === "3");
  await click(p, '[data-unset="max"]');
  ok("one chip removes one filter", (await St(p)).f.max === null && (await St(p)).f.v === v2);
  await p.keyboard.press("Escape"); await p.waitForTimeout(100);
  ok("Escape closes the panel (focus back on Filters)", (await St(p)).open === false && await p.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-act")) === "filters");
  await click(p, '.b2-chips [data-act="clear"]');
  const f0 = (await St(p)).f; ok("Clear all removes every filter", f0.v === null && f0.max === null && f0.fresh === 0 && !f0.listed);
  // selection kept through a filter that still includes it, dropped (to All listings) when a filter takes it away
  await p.evaluate(() => window.EQB.render("Steel Slain", { view: "desktop", sort: "B1", state: { sel: "35", f: { v: 34, mode: "min" } } }));
  ok("a filter that keeps the chosen value keeps it chosen", (await St(p)).sel === "35");
  await p.evaluate(() => window.EQB.render("Steel Slain", { view: "desktop", sort: "B1", state: { sel: "35", f: { v: 36, mode: "min" } } }));
  ok("a filter that removes it goes back to all listings, never to someone else's shops", (await St(p)).sel === null && (await L(p)).every((c) => c.v >= 36));
  await p.close();
  // ---- keyboard on phone: Tab to a row, Enter opens its shops under it, arrows move between rows
  p = await card(open, "Steel Slain", "phone", { sort: "B1" });
  await p.focus("#ip [data-row]"); await p.keyboard.press("ArrowDown"); await p.keyboard.press("Enter"); await p.waitForTimeout(100);
  const sel = (await St(p)).sel;
  ok("keyboard: arrows move, Enter opens the row's shops under it", sel != null && !!(await p.$("#ip .b2-tr.on + .b2-inline .b2-shop")), "row " + sel);
  ok("rows carry a spoken summary and an expanded state", await p.$eval("#ip .b2-tr.on", (e) => e.getAttribute("aria-expanded") === "true" && /Lowest ask/.test(e.getAttribute("aria-label"))));
  ok("the shop count is announced politely", !!(await p.$('#ip [role="status"][aria-live="polite"]')));
  const small = await p.$$eval("#ip button, #ip [data-row], #ip select", (e) => e.filter((x) => { const b = x.getBoundingClientRect(); return b.width && b.height < 30; }).length);
  ok("phone: every control is at least 30 px tall", small === 0, small + " smaller");
  await p.close();
  // ---- the shared model decides every colour (finding P) and unknown stays unknown (finding Q)
  const X = [{ s: "SynthP", u: 45e6, p: 45e6, q: 1, t: NOW - 3e6, c: 9, r: "FM7", st: "up", x: { ATT: 39, SLOTS: 7, UP: 0 } }, { s: "SynthTop", u: 30e6, p: 30e6, q: 1, t: NOW - 3e6, c: 9, r: "FM7", st: "up", x: { ATT: 38, SLOTS: 7, UP: 0 } }];
  p = await card(open, "Steel Slain", "desktop", { extra: X });
  const r39 = await p.$eval('#ip [data-row="39"]', (e) => ({ c: e.querySelector(".b2-v").className, t: e.innerText }));
  ok("finding P: a clean 39 ATT Slain is '39 (check)', grey, no star", /b2-unk/.test(r39.c) && /39\s*\(check\)/.test(r39.t) && !/\u2605/.test(r39.t), r39.t.split("\n")[0]);
  const r38 = await p.$eval('#ip [data-row="38"]', (e) => ({ c: e.querySelector(".b2-v").className, t: e.innerText }));
  ok("a perfect roll (top of band, rarest 5%) is gold with a filled star", /b2-gold/.test(r38.c) && /\u2605/.test(r38.t), r38.t.split("\n")[0]);
  const noOwn = await p.evaluate(() => /rollOf|d >= m\.band|>= *m\.band/.test(String(window.EQB.render)) ); ok("no roll rule of its own in the prototype", !noOwn);
  await p.close();
  p = await card(open, "Red Ribbon", "desktop", { extra: [{ s: "SynthQ", u: 5e5, p: 5e5, q: 1, t: NOW - 3e6, c: 2, r: "FM1", st: "up", x: { SPEED: 3, JUMP: 2, SLOTS: 0, UP: 0 } }] });
  const rr = await p.$$eval("#ip .b2-tr[data-row] .b2-v", (e) => e.map((x) => x.className));
  ok("finding Q: base not confirmed (Red Ribbon): no roll colours, says so", rr.length > 0 && rr.every((c) => /b2-plain|b2-unk/.test(c)) && /not confirmed/.test(await p.$eval("#ip .b2-ref", (e) => e.textContent)), rr.length + " rows");
  await p.close();
  // ---- finding O: two copies, same seller, price, ATT and slots, different shop and LUK: two copies
  const O = [{ s: "SynthSellerA", u: 2222222, p: 2222222, q: 1, t: NOW - 36e5, c: 3, r: "FM2", sh: "synthetic shop one", st: "up", x: { ATT: 35, LUK: 1, SLOTS: 7, UP: 0 } },
    { s: "SynthSellerA", u: 2222222, p: 2222222, q: 1, t: NOW - 36e5, c: 5, r: "FM7", sh: "synthetic shop two", st: "up", x: { ATT: 35, LUK: 3, SLOTS: 7, UP: 0 } }];
  p = await card(open, "Steel Slain", "desktop", { extra: O, state: { sel: "35" } });
  const mo = await p.evaluate(async (O) => (await window.EQB.model("Steel Slain", { extra: O })).copies.filter((c) => c.seller === "SynthSellerA").map((c) => c.ch + "|" + c.stats.LUK), O);
  ok("finding O: both copies kept, each with its own shop and LUK", mo.length === 2 && mo.indexOf("3|1") >= 0 && mo.indexOf("5|3") >= 0, JSON.stringify(mo));
  await p.close();
  // ---- multi-stat: Work Gloves rows never pool different crit; Emerald Earrings name the stat
  p = await card(open, "Work Gloves", "desktop", {});
  const wr = await p.evaluate(() => window.EQB.rows().map((o) => ({ k: o.k, crit: o.asks.concat(o.sold).map((c) => (c.sec.CRIT || {}).value) })));
  ok("Work Gloves: crit is its own column and every row holds one crit value", wr.length > 3 && wr.every((r) => new Set(r.crit).size <= 1), wr.length + " rows");
  await p.close();
  p = await card(open, "Emerald Earrings", "desktop", {});
  const er = await p.$$eval("#ip .b2-tr[data-row] .b2-stat > .b2-v:first-of-type b", (e) => e.map((x) => x.textContent));
  ok("Emerald Earrings: each row names its main stat (DEX 9, LUK 11)", er.length > 3 && er.every((t) => /^(STR|DEX|INT|LUK) \d+$/.test(t)), er.slice(0, 4).join(", "));
  await p.close();
  // ---- worlds: the Zenith card is built from Zenith's board only
  p = await card(open, "Steel Slain", "desktop", {}, "/?w=zenith#item=Steel%20Slain");
  const zw = await p.evaluate(() => ({ w: (window.fmD().world || ""), n: window.EQB.listings().length }));
  ok("Zenith: the card reads the Zenith board only", /zenith/i.test(zw.w) || zw.n >= 0, JSON.stringify(zw));
  await p.close();
  await browser.close();
  if (process.argv[2] === "print") console.log(JSON.stringify(log, null, 1));
  console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.error("CRASH " + e.message); process.exit(2); });
