// Amounts carry the in-game meso coin, and an equipment item says which stat it is bought for, by name.
//   1. the rule for the stats (EquipRoll.shown) on every item of the public list: magic defense never, weapon defense only on
//      shields and on what has no other stat, always one named first stat
//   2. the equipment card, on a phone, both sizes of the folding phone and a computer: every price has its coin and reads
//      "mesos" to a screen reader, every first stat its name, no defense on a hat, nothing overlaps or runs out of its row
//   3. copies that differ only in magic defense stand in one row, with the lowest ask, the last sale and the count of both
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/meso-coin.cjs
const path = require("path"), S = require("./qa/site.cjs"), R = path.join(__dirname, "..");
const ER = require(path.join(R, "assets/equip-roll.js")), LIST = require(path.join(R, "data/equip-rolls.public.json")).items;
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && note !== "" ? " | " + note : ""));
const INTER = "data:font/woff2;base64," + require("fs").readFileSync(require("path").join(__dirname, "..", "assets", "fonts", "inter-1.woff2")).toString("base64");
const HAT = "Dark Guiltian", SIZES = [["narrow", 320, 640], ["phone", 382, 618], ["sideways", 594, 406], ["open", 669, 867], ["open sideways", 951, 585], ["computer", 1440, 900]];
(async () => {
  const bad = { mdef: [], wdef: [], none: [], lost: [] };
  LIST.forEach((it) => { const s = ER.shown(it), all = s.headline.concat(s.show), b = it.base || {}, other = Object.keys(b).some((k) => b[k] && !/^(WDEF|MDEF|SLOTS)$/.test(k));
    if (all.includes("MDEF") || !s.hide.includes("MDEF")) bad.mdef.push(it.name);
    if (all.includes("WDEF") && it.category !== "Shield" && other) bad.wdef.push(it.name);
    if (it.category === "Shield" && !s.headline.includes("WDEF")) bad.lost.push(it.name);
    if (!s.headline.length) bad.none.push(it.name); });
  ok("no item of " + LIST.length + " shows magic defense", LIST.length > 1000 && !bad.mdef.length, bad.mdef.slice(0, 5).join(", "));
  ok("weapon defense only on shields and on what has nothing else", !bad.wdef.length, bad.wdef.slice(0, 5).join(", "));
  ok("shields keep it", !bad.lost.length, bad.lost.slice(0, 5).join(", "));
  ok("every item has a first stat", !bad.none.length, bad.none.slice(0, 5).join(", "));
  const site = await S.start();
  await Promise.all(SIZES.map(async ([tag, w, h]) => {
    const ctx = await site.context(w > 1000 ? "desktop" : "phone"), p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); await p.setViewportSize({ width: w, height: h });
    // the card in the site's own Inter: a test machine without it takes wider letters than any phone or computer has, and nothing measured is true
    await p.addInitScript((src) => { document.addEventListener("DOMContentLoaded", () => { const e = document.createElement("style"); e.textContent = ["Inter", "Outfit"].map((f) => "@font-face{font-family:" + f + ";font-weight:400 800;font-display:block;src:url(" + src + ") format('woff2')}").join(""); document.head.appendChild(e); }); }, INTER);
    await p.goto("https://maplefm.gg/#item=" + encodeURIComponent(HAT), { waitUntil: "load", timeout: 60000 });
    await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip > .eqb1 .b2-tr[data-row]") && (document.getElementById("eqb1css") || {}).sheet; }, null, { timeout: 90000 });
    await p.waitForTimeout(800);
    const own = await p.evaluate(async () => { await Promise.all(["400", "700", "800"].flatMap((g) => ["Inter", "Outfit"].map((f) => document.fonts.load(g + " 16px " + f)))); return [...document.fonts].filter((f) => /Inter|Outfit/.test(f.family) && f.status === "loaded").length; });
    ok(tag + ": measured in the site's own letters", own >= 2, own);
    const r = await p.evaluate(() => {
      const c = document.querySelector("#ip > .eqb1"), t = (e) => e.innerText.replace(/\s+/g, " ").trim(), over = [];
      const coin = (e) => { const s = getComputedStyle(e, "::after"); return /meso/.test(s.backgroundImage) && parseFloat(s.width) > 5 && /mesos/.test(s.content); };
      const box = (e) => { const g = document.createRange(); g.selectNodeContents(e); const a = g.getBoundingClientRect(); return [...e.querySelectorAll(".mz")].map((x) => x.getBoundingClientRect()).reduce((q, x) => ({ l: Math.min(q.l, x.left), r: Math.max(q.r, x.right), t: q.t, b: q.b }), { l: a.left, r: a.right, t: a.top, b: a.bottom }); };
      c.querySelectorAll(".b2-tr, .b2-shop").forEach((row) => { const k = [...row.children].filter((e) => e.getBoundingClientRect().width).map(box), rr = row.getBoundingClientRect();
        k.forEach((a, i) => { if (a.r > rr.right + 1) over.push("out: " + t(row)); k.slice(i + 1).forEach((b) => { if (a.r > b.l + .5 && a.l < b.r - .5 && a.b > b.t + .5 && a.t < b.b - .5) over.push(t(row)); }); }); });
      const prices = [...c.querySelectorAll("[data-row] .b2-ask, [data-row] .b2-sold, .b2-shop .b2-pr, .b2-npc")].filter((e) => /\d/.test(e.textContent));
      return { prices: prices.length, bare: prices.filter((e) => { const z = e.matches(".mz") ? e : e.querySelector(".mz"); return !z || !coin(z); }).map(t), stats: [...c.querySelectorAll("[data-row] .b2-stat > .b2-v:first-of-type, .b2-shop .b2-diff .b2-v:first-child")].map(t), def: /DEF\b/.test(c.innerText), wide: document.documentElement.scrollWidth > innerWidth + 1, over: [...new Set(over)] };
    });
    ok(tag + ": every price has its coin, and says mesos to a screen reader", r.prices > 8 && !r.bare.length, r.prices + " prices " + r.bare.slice(0, 3).join(" / "));
    ok(tag + ": every first stat says HP", r.stats.length > 8 && r.stats.every((x) => /^HP \d+/.test(x)), r.stats.slice(0, 3).join(", "));
    ok(tag + ": no defense on the hat's card", !r.def);
    ok(tag + ": nothing overlaps or is cut off", !r.wide && !r.over.length, r.over.slice(0, 2).join(" / "));
    if (tag === "phone") {
      const j = await p.evaluate((n) => { const it = window.fmD().byName[n], now = Date.now(), mk = (u, md, o) => Object.assign({ i: n, s: "Synth" + md + (o ? "S" : ""), u: u, p: u, q: 1, t: now - 6e5, c: 3, r: "FM3", st: "up", who: "Partner", x: { HP: 25, MP: 20, MDEF: md, SLOTS: 7, UP: 0 } }, o);
        it.buy.push(mk(9000, 21), mk(7000, 24)); it.sales.push(mk(6500, 22, { st: "sold", so: 1, t: now - 72e5 }), mk(8000, 23, { st: "sold", so: 1, t: now - 36e5 }));
        const h = document.querySelector("#ip > .eqb1"); return window.FMEQB.render(n, { host: h, view: "phone", cond: "clean" }).then(() => [...h.querySelectorAll('[data-row^="25"]')].map((e) => ({ t: e.querySelector(".b2-stat").innerText.replace(/\s+/g, " ").trim(), ask: e.querySelector(".b2-ask").innerText.trim(), sold: e.querySelector(".b2-sold .mz").innerText.trim(), n: parseInt(e.querySelector(".b2-n").innerText, 10) }))); }, HAT);
      ok("copies that differ only in magic defense are one row: lowest ask, last sale and count of both", j.length === 1 && j[0].ask === "7K" && j[0].sold === "8K" && j[0].n === 2, JSON.stringify(j));
    }
    ok(tag + ": no script errors", !errs.length, errs.slice(0, 2).join(" / "));
    await ctx.close();
  }));
  // the box that opens when the mouse rests on a row, for an item the list has no stats of: what a copy's popup showed
  const ctx = await site.context("desktop"), p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "load", timeout: 60000 });
  await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#rows tr[data-item]"); }, null, { timeout: 90000 }); await p.waitForTimeout(800);
  const row = await p.evaluate(() => { const D = window.fmD(), tr = [...document.querySelectorAll("#rows tr[data-item]")].find((r) => { const c = D.byName[r.dataset.item]; return c && c.all.length && !/Weapons|Equips|Cash/.test(c.cat); }); return tr && tr.dataset.item; });
  // the list may be drawn again just as the mouse arrives, which shuts the box: a person moves the mouse again, so does this
  const hover = async (x) => { let t = ""; for (let k = 0; k < 4 && !t; k++) { await p.mouse.move(5, 5); await p.waitForTimeout(100);
    await p.evaluate(([n, x]) => { const a = window.fmD().byName[n].all; a.forEach((l, k) => { l.x = k ? null : x; }); }, [row, x]);
    await p.locator('#rows tr[data-item="' + row + '"]').first().hover(); await p.waitForFunction(() => !document.getElementById("hov").hidden, null, { timeout: 4000 }).catch(() => {});
    t = await p.$eval("#hov", (h) => h.hidden ? "" : [...h.querySelectorAll(".tl")].map((e) => e.textContent).join(", ")); } return t; };
  const h1 = await hover({ REQLV: 10, HP: 12, WDEF: 31, MDEF: 17 }), h2 = await hover({ REQLV: 10, WDEF: 31, MDEF: 17 });
  ok("the box over a row: HP stands there, defense does not", /\+12/.test(h1) && !/31|17/.test(h1), row + ": " + h1);
  ok("the box over a row: weapon defense when nothing else was read, never magic defense", /\+31/.test(h2) && !/17/.test(h2), h2);
  ok("the box over a row opens without a script error", !errs.length, errs.slice(0, 2).join(" / "));
  console.log(log.join("\n")); const n = log.filter((l) => /^FAIL/.test(l)).length;
  console.log(n ? n + " of " + log.length + " checks FAILED" : "all " + log.length + " checks passed"); process.exit(n ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message); process.exit(2); });
