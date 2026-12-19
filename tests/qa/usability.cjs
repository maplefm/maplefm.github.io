// Usability measured on the key player tasks (Cycle 4, owner section 7), on a desktop and a phone, offline on the
// recorded market pack. Each task is done the way a person would (taps, typing, scrolling) and measured:
//   actions  taps or clicks, plus one per thing typed and per key like Enter or Back
//   scroll   pixels the person has to scroll before the answer is on screen
//   ms       from the first action until the answer is painted (fixed data on this machine: compare runs, not sites)
//   found    whether the answer was reached at all, and what the person sees
// It writes usability-report.json and prints one line per task. It judges nothing by itself: the findings and the
// limits for the future check are in dev-cycle-4/01/usability-review.md.
//   SITE_ROOT=<checkout> NODE_PATH=$(npm root -g) node tests/qa/usability.cjs [out dir]
"use strict";
const fs = require("fs"), path = require("path"), S = require("./site.cjs");
const OUT = process.argv[2] || "/tmp/qa-usability"; fs.mkdirSync(OUT, { recursive: true });
const BOARD = "() => document.querySelectorAll('#rows tr[data-item]').length > 10";

// where an element is: how far the person must scroll to see it (0 when it is on screen now)
const where = (p, sel, text) => p.evaluate(([sel, text]) => {
  const all = [...document.querySelectorAll(sel)].filter((e) => (!text || e.textContent.indexOf(text) >= 0) && e.getClientRects().length);
  const e = all[0]; if (!e) return null; const r = e.getBoundingClientRect();
  return { top: Math.round(r.top + scrollY), need: Math.max(0, Math.round(r.bottom - innerHeight)), text: e.textContent.trim().replace(/\s+/g, " ").slice(0, 70) };
}, [sel, text]);
const tap = (p, view, sel) => view === "phone" ? p.tap(sel) : p.click(sel);

const TASKS = {
  // 1. find an item and read its typical price
  "find-price": async (p, view) => {
    let a = 0; const t0 = Date.now();
    await tap(p, view, "#q"); a++; await p.keyboard.type("work gloves", { delay: 25 }); a++; await p.waitForTimeout(700); await p.keyboard.press("Enter"); a++;   // a person sees the suggestion before pressing Enter
    await p.waitForFunction(() => { const h = document.querySelector("#ip .ih"); return h && h.getBoundingClientRect().height > 0; }, null, { timeout: 15000 });
    const ms = Date.now() - t0, w = await where(p, "#ip *", "Typical");
    return { actions: a, scroll: w ? w.need : null, ms, found: !!w, sees: w && w.text };
  },
  // 2. is the price fair: cheapest, typical, last sold, the change and how many sales it rests on, all on the first screen?
  "is-it-fair": async (p, view) => {
    await TASKS["find-price"](p, view);
    const facts = await p.evaluate(() => { const vh = innerHeight, on = (re) => [...document.querySelectorAll("#ip *")].some((e) => e.children.length === 0 && re.test(e.textContent.trim()) && e.getBoundingClientRect().bottom <= vh && e.getBoundingClientRect().top >= 0);
      return { cheapest: on(/^Cheapest now/), typical: on(/^Typical/), last_sold: on(/^Last sold/), change: on(/^[▲▼]\s?\d+%|^\d+%$/), sample: on(/\d+ sales/) }; });
    const n = Object.values(facts).filter(Boolean).length;
    return { actions: 3, scroll: 0, found: n === 5, sees: n + " of 5 on the first screen: " + Object.entries(facts).filter((x) => !x[1]).map((x) => "missing " + x[0]).join(", "), facts };
  },
  // 3. the cheapest listing and where to go for it (channel and FM room)
  "cheapest-listing": async (p, view) => {
    await TASKS["find-price"](p, view); let a = 3;
    const sort = await p.$eval('#ip select[aria-label="Sort Where to buy"]', (s) => s.value).catch(() => null);
    const first = async () => p.evaluate(() => { const li = document.querySelector("#ip .list.lbuy .li"); if (!li) return null; const r = li.getBoundingClientRect(); return { price: (li.querySelector(".num,.mz") || li).textContent.trim().slice(0, 12), where: (li.querySelector(".pin") || {}).textContent || "", need: Math.max(0, Math.round(r.bottom - innerHeight)) }; });
    const cheapest = await p.evaluate(() => { const e = [...document.querySelectorAll("#ip *")].find((x) => x.children.length === 0 && /^Cheapest now/.test(x.textContent.trim())); if (!e) return null;
      for (let box = e.parentElement; box && box.id !== "ip"; box = box.parentElement) { const n = [...box.querySelectorAll("*")].find((x) => x.children.length <= 1 && /^[\d,.]+[KMB]?$/.test(x.textContent.trim())); if (n) return n.textContent.trim(); } return null; });
    let f = await first(); const firstIsCheapest = !!(f && cheapest && f.price.indexOf(cheapest) === 0);
    if (!firstIsCheapest && sort !== "price") { await p.selectOption('#ip select[aria-label="Sort Where to buy"]', "price"); a++; await p.waitForTimeout(600); f = await first(); }
    return { actions: a, scroll: f ? f.need : null, found: !!(f && f.where), sees: "default sort " + sort + "; cheapest " + cheapest + "; first row " + (f ? f.price + " at " + f.where : "none"), extra_step: !firstIsCheapest };
  },
  // 4. switch worlds with the card open: does the card follow, and show the other world's price?
  "switch-world": async (p, view) => {
    await TASKS["find-price"](p, view);
    const before = await p.evaluate(() => (document.querySelector("#ip .ih") || {}).textContent || "");
    const t0 = Date.now(); let a = 3, vis = true;
    // the person presses Zenith; if the card covers the switch they close the card first (Back on a phone)
    try { await (view === "phone" ? p.tap('#worldsw button[data-world="Zenith"]', { timeout: 3000 }) : p.click('#worldsw button[data-world="Zenith"]', { timeout: 3000 })); a++; }
    catch (e) { vis = false; await p.goBack(); a++; await p.waitForTimeout(800); await tap(p, view, '#worldsw button[data-world="Zenith"]'); a++; }
    await p.waitForTimeout(2500);
    const after = await p.evaluate(() => ({ card: (document.body.classList.contains("bigcard") || document.body.classList.contains("sheet")), world: (document.querySelector('#worldsw [aria-pressed="true"]') || {}).textContent || "" }));
    return { actions: a, scroll: 0, ms: Date.now() - t0, found: /Zenith/.test(after.world), sees: (after.card ? "card stayed open" : "card closed, the item has to be found again") + ", world " + after.world.trim(), card_closed_to_switch: !vis };
  },
  // 5. price history: how far below the card's top the Price history fold is, and whether a chart is there
  "price-history": async (p, view) => {
    await TASKS["find-price"](p, view); let a = 3;
    const w = await where(p, "#ip summary, #ip h3, #ip button", "Price history");
    if (w) { await p.evaluate(() => { const s = [...document.querySelectorAll("#ip summary, #ip h3, #ip button")].find((e) => /Price history/.test(e.textContent)); s.scrollIntoView({ block: "center" }); s.click(); }); a++; await p.waitForTimeout(800); }
    const chart = await p.evaluate(() => [...document.querySelectorAll("#ip svg, #ip canvas")].filter((c) => c.getBoundingClientRect().width > 150).length);
    return { actions: a, scroll: w ? w.need : null, found: !!w && chart > 0, sees: w ? "Price history fold " + (w.need ? w.need + " px down" : "on screen") + ", " + chart + " chart(s) after opening" : "no Price history on the card" };
  },
  // 6. a monster and its drops, starting from the board
  "find-monster": async (p, view) => {
    let a = 0; const t0 = Date.now();
    const box = await p.$(".sn-s input, input[aria-label*='Search the site'], #sitesearch input, .sitesearch input");
    if (box && await box.isVisible()) { await box.click(); a++; } else { const b = await p.$("button:has-text('Search the site'), [aria-label*='Search the site']"); if (b) { await b.click(); a++; } }
    await p.keyboard.type("snail", { delay: 25 }); a++; await p.keyboard.press("Enter"); a++;
    await p.waitForURL(/monster\/snail|snail/, { timeout: 8000 }).catch(() => {});
    const url = p.url(); const w = /monster\/snail/.test(url) ? await where(p, "h2, h3, summary", "Drops") : null;
    return { actions: a, scroll: w ? w.need : null, ms: Date.now() - t0, found: !!w, sees: url.replace("https://maplefm.gg", "") + (w ? ", Drops " + (w.need ? w.need + " px down" : "on screen") : ", drops not reached") };
  },
  // 7. a training map for a level 25 character, from the board's menu
  "training-map": async (p, view) => {
    let a = 0; const t0 = Date.now();
    const link = await p.$('a[href="/training/"]:visible, a[href^="/training"]:visible');
    if (!link) return { actions: 0, found: false, sees: "no visible Training link" };
    await link.click(); a++; await p.waitForLoadState("load");
    const lv = await p.$('a[href="/training/level-21-30/"]'); if (!lv) return { actions: a, found: false, sees: "no level 21-30 link" };
    const lw = await where(p, 'a[href="/training/level-21-30/"]'); await lv.scrollIntoViewIfNeeded(); await lv.click(); a++; await p.waitForLoadState("load");
    const m = await where(p, 'a[href^="/map/"]');
    return { actions: a, scroll: (lw ? lw.need : 0) + (m ? m.need : 0), ms: Date.now() - t0, found: !!m, sees: "first map: " + (m ? m.text : "none") };
  },
  // 8. back from an item card to the board, with the search kept
  "go-back": async (p, view) => {
    await TASKS["find-price"](p, view);
    const state = () => p.evaluate(() => ({ card: (document.body.classList.contains("bigcard") || document.body.classList.contains("sheet")), q: (document.querySelector("#q") || {}).value || "", url: location.pathname + location.hash, len: history.length }));
    let backs = 0, st = await state(); const len = st.len;
    while (st.card && backs < 3) { await p.goBack(); backs++; await p.waitForTimeout(1000); st = await state(); }
    return { actions: 3 + backs, scroll: 0, found: !st.card, backs, sees: backs + " Back press" + (backs === 1 ? "" : "es") + " to close the card (history " + len + " entries), then " + (st.card ? "card still open" : "board at " + st.url) + ", search box “" + st.q + "”" };
  },
};

(async () => {
  const s = await S.start({ settle: 1000 }); const rows = [];
  for (const view of ["desktop", "phone"]) for (const [id, fn] of Object.entries(TASKS)) {
    const ctx = await s.context(view), p = await ctx.newPage(); let r;
    try { await p.goto("https://maplefm.gg/", { waitUntil: "load" }); await p.waitForFunction(BOARD, null, { timeout: 60000 }); await p.waitForTimeout(800); r = await fn(p, view); }
    catch (e) { r = { found: false, error: e.message.split("\n")[0] }; }
    await p.screenshot({ path: path.join(OUT, id + "-" + view + ".png") }).catch(() => {});
    rows.push(Object.assign({ task: id, view }, r));
    console.log((r.found ? "done " : "NOT  ") + (id + " " + view).padEnd(26) + " actions " + String(r.actions == null ? "-" : r.actions).padStart(2) + "  scroll " + String(r.scroll == null ? "-" : r.scroll).padStart(5) + " px" + (r.ms != null ? "  " + r.ms + " ms" : "") + "  | " + (r.sees || r.error || ""));
    await ctx.close();
  }
  fs.writeFileSync(path.join(OUT, "usability-report.json"), JSON.stringify({ at: new Date().toISOString(), site: S.R, pack: process.env.FIXTURE, rows }, null, 1));
  await s.browser.close();
})().catch((e) => { console.log("crashed: " + e.message); process.exit(1); });
