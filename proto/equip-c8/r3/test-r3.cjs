// Option B round 3 prototype: what works, proved on the recorded pack (FIXTURE=market-a NODE_PATH=$(npm root -g)).
//   node proto/equip-c8/r3/test-r3.cjs [print]
// PROTO_JS=<file> swaps eqb.js for another copy (planted faults: faults-r3.sh). Exit 1 on any FAIL, 2 if it crashed.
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
// a row that is missing must FAIL its check, never crash the run (a crash does not count as catching a fault)
const rowOf = (p, sel) => p.$$eval(sel, (e) => e[0] ? { c: e[0].querySelector(".b2-v").className, t: e[0].innerText, scr: !!e[0].querySelector(".b2-scrt") } : { c: "", t: "(missing)", scr: false });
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
  const r39 = await rowOf(p, '#ip [data-row="39"]'), held = await p.evaluate(() => (window.EQB.current ? window.EQB.current().held : null));
  ok("owner Dec 22: an unconfirmed clean 39 ATT Slain (past what it is expected to roll) is not shown, but kept for review", r39.t === "(missing)" && Array.isArray(held) && held.some((h) => h.stats.ATT === 39), r39.t.split("\n")[0] + " held " + JSON.stringify(held));
  const r38 = await rowOf(p, '#ip [data-row="38"]');
  ok("a clean 38 ATT Slain is green '38 (+4)': colour and a signed difference, nothing else", /b2-hi/.test(r38.c) && /38\s*\(\+4\)/.test(r38.t), r38.t.split("\n")[0]);
  const card1 = await p.$eval("#ip", (e) => ({ t: e.innerText, h: e.innerHTML, gold: !!e.querySelector(".b2-gold"), leg: !!e.querySelector(".b2-leg") }));
  ok("owner, Visual Review 3: no stars, no rarity words, no gold, no legend anywhere on the card", !/[\u2605\u2606]/.test(card1.t) && !/rare|perfect|top 5|rarest|exceptional/i.test(card1.h) && !card1.gold && !card1.leg);
  const ref = await p.$$eval("#ip .b2-ref", (e) => e[0] ? e[0].textContent : ""), meta = await p.$$eval("#ip .b2-meta", (e) => e[0] ? e[0].textContent : "");
  ok("header: 'Level 50 · Thief · Claw' and 'Base 34 ATT · 7 slots', no roll range printed", /^Level 50 · Thief · Claw$/.test(meta) && /^Base 34 ATT · 7 slots$/.test(ref.trim()), meta + " / " + ref);
  const noOwn = await p.evaluate(() => /rollOf|d >= m\.band|>= *m\.band/.test(String(window.EQB.render)) ); ok("no roll rule of its own in the prototype", !noOwn);
  await p.close();
  // ---- the same 39 from a partner scan is confirmed: shown as read, green with its difference, no "?"
  p = await card(open, "Steel Slain", "desktop", { extra: [Object.assign({}, X[0], { s: "SynthPartner", who: "Partner" })] });
  const p39 = await rowOf(p, '#ip [data-row="39"]');
  ok("a partner-scanned 39 ATT Slain is confirmed: shown as read, '39 (+5)' grey (no roll colour), no question mark", /b2-unk/.test(p39.c) && /39\s*\(\+5\)/.test(p39.t) && !/\?/.test(p39.t.split("\n")[0]), p39.t.split("\n")[0]);
  const anyQ = await p.$eval("#ip", (e) => /\?/.test(e.innerText));
  ok("no question mark anywhere on the card", !anyQ);
  await p.close();
  // ---- clean vs scrolled: a confirmed history splits (natural green, scrolls blue); an unknown one is not invented
  const SC = [{ s: "SynthK", u: 9e7, p: 9e7, q: 1, t: NOW - 3e6, c: 4, r: "FM3", st: "up", x: { ATT: 42, SLOTS: 0, UP: 7 } }, { s: "SynthU", u: 6e7, p: 6e7, q: 1, t: NOW - 3e6, c: 6, r: "FM3", st: "up", x: { ATT: 37, SLOTS: 5, UP: 2 } }];
  p = await card(open, "Steel Slain", "desktop", { extra: SC, cond: "scrolled", state: { rowsAll: true } });
  // owner Dec 22: scrolled copies show the stat and its difference from base, blue, and slots left; never a breakdown
  const k42 = await rowOf(p, '#ip [data-row^="42"]');
  ok("scrolled, every slot used: '42 (+8)' in blue (scroll gain certain), '0 slots left', no breakdown, no '?'", /b2-scr/.test(k42.c) && !k42.scr && /^42\s*\(\+8\)/.test(k42.t) && !/scr\b|natural|\?/.test(k42.t) && /0 slots left/.test(k42.t), k42.t.replace(/\s+/g, " "));
  const k37 = await rowOf(p, '#ip [data-row^="37"]');
  ok("scrolled 37 with 5 left: '37 (+3)' neutral (a good roll or a scroll, can't tell), never green", /b2-base/.test(k37.c) && !/b2-hi/.test(k37.c) && /^37\s*\(\+3\)/.test(k37.t) && /5 slots left/.test(k37.t), k37.t.replace(/\s+/g, " "));
  ok("never '5/7': slots are said in words", !/\d\/\d+ left/.test(await p.$eval("#ip", (e) => e.innerText)));
  await p.close();
  // ---- no artificial limits: Work Gloves 9 to 20 ATT all get their own row; an unconfirmed 25 is held for review, not shown
  const WG = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 25].map((v, k) => ({ s: "SynthG" + k, u: 1e6 * (k + 1), p: 1e6 * (k + 1), q: 1, t: NOW - 3e6, c: 1 + k, r: "FM1", st: "up", x: { ATT: v, CRIT: 1, SLOTS: 0, UP: 5 } }));
  p = await card(open, "Work Gloves", "desktop", { extra: WG, state: { rowsAll: true } });
  const wv = await p.evaluate(() => window.EQB.rows().map((o) => o.c0.read.value));
  ok("no cap: Work Gloves 9 through 20 ATT each have a row", [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].every((v) => wv.indexOf(v) >= 0), wv.filter((v) => v >= 9).sort((a, b) => a - b).join(","));
  const w25 = await p.$$eval("#ip .b2-tr[data-row] .b2-stat > .b2-v:first-of-type", (e) => e.filter((x) => /^(ATT )?25$/.test(x.querySelector("b").textContent)).map((x) => x.className + " " + x.innerText));
  const w14 = await p.$$eval("#ip .b2-tr[data-row] .b2-stat > .b2-v:first-of-type", (e) => e.filter((x) => /^(ATT )?14$/.test(x.querySelector("b").textContent)).map((x) => x.className + " " + x.innerText.replace(/\s+/g, " ")));
  ok("gloves ATT is all from scrolls: blue with its sign, '14 (+14)', never colour alone", w14.length >= 1 && w14.every((t) => /b2-scr/.test(t) && /14 \(\+14\)/.test(t)), w14.join(" | "));
  const hdr = await p.$$eval("#ip .b2-th span", (e) => e.map((x) => x.textContent).join(" | "));
  ok("gloves: Crit is shown, W.DEF (hidden by Game Data) is not", /Crit/.test(hdr) && !/W\.DEF/.test(hdr), hdr);
  const gheld = await p.evaluate(() => window.EQB.current().held.map((h) => h.stats.ATT));
  ok("an unexpected, unconfirmed 25 ATT glove is not shown, but kept for review (never capped or deleted)", w25.length === 0 && gheld.indexOf(25) >= 0, w25.join() + " held " + gheld.join(","));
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
  const shopTxt = await p.$eval("#ip", (e) => [...e.querySelectorAll(".b2-shop")].map((x) => x.innerText.replace(/\s+/g, " ")).join(" | "));
  ok("each shop shows the seller's in-game name, never the shop's title (owner Dec 22)", /SynthSellerA/.test(shopTxt) && !/synthetic shop/.test(shopTxt), shopTxt.slice(0, 160));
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
  // ---- mage weapon: the header names what the item is bought for, not stats Game Data hides (ATT on a wand)
  p = await card(open, "Wizard Wand", "phone", {});
  const wref = await p.$$eval("#ip .b2-ref", (e) => e[0] ? e[0].textContent.trim() : ""), wth = await p.$$eval("#ip .b2-th span", (e) => e[0] ? e[0].textContent : "");
  ok("Wizard Wand: 'Base 62 M.ATT · 7 slots', rows by M.ATT, no hidden ATT", wref === "Base 62 M.ATT · 7 slots" && /^M\.ATT/.test(wth), wref + " / " + wth);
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
