// The B1 equipment card (owner approved Dec 22 2026) on the real board, recorded market pack, no prototype injection.
// Checks the promises the owner signed off: "value (difference from base)" with colour from the shared model, no "?",
// no natural/scroll breakdown, slots in words, the seller's in-game name (never the shop title), Cheapest / Most recent
// (remembered), unconfirmed odd readings kept back but never shown, shops beside the table on wide screens, and the
// card before B1 on ?equip=cur and whenever B1 can't load.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/equip-b1.cjs
const S = require("./qa/site.cjs");   // the real board on the recorded market pack, signed out, as the stability checks use it
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && note !== "" ? " | " + note : ""));
const SL = "Steel Slain", WG = "Work Gloves";
let site;
async function page(view, item, q, prep) {
  const ctx = await site.context(view); if (prep) await prep(ctx);
  const p = await ctx.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto("https://maplefm.gg/" + (q || "") + "#item=" + encodeURIComponent(item), { waitUntil: "load", timeout: 60000 });
  await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip > .eqb1 .b2, #ip > .ih"); }, null, { timeout: 90000 });
  await p.waitForTimeout(800);
  return p;
}
const card = (p) => p.$eval("#ip > .eqb1", (e) => e.innerText).catch(() => "");
const cells = (p) => p.$$eval("#ip .eqb1 [data-row] .b2-stat > .b2-v:first-of-type", (e) => e.map((x) => ({ c: x.className, t: x.innerText.replace(/\s+/g, " ").trim() })));
(async () => {
  site = await S.start();
  // ---- phone, clean Steel Slain
  let p = await page("phone", SL);
  ok("phone: Steel Slain opens the B1 card, not the card before it", !!(await p.$("#ip > .eqb1 .b2")) && !(await p.$("#ip > .ih")));
  let t = await card(p);
  ok("header: 'Base 34 ATT · 7 slots'", /Base 34 ATT\s*·\s*7 slots/.test(t), t.split("\n").slice(0, 4).join(" / "));
  ok("no question mark anywhere on the card", !/\?/.test(t));
  let cs = await cells(p);
  const find = (re) => cs.find((c) => re.test(c.t));
  ok("above base is green with its sign: '36 (+2)'", /b2-hi/.test((find(/^36 \(\+2\)$/) || {}).c || ""), (find(/^36 /) || {}).t);
  ok("base is neutral: '34 (Base)'", /b2-base/.test((find(/^34 \(Base\)$/) || {}).c || ""), (find(/^34 /) || {}).t);
  ok("below base is red with its sign: '33 (−1)'", /b2-lo/.test((find(/^33 \(\u22121\)$/) || {}).c || ""), (find(/^33 /) || {}).t);
  // pick 35: its shops open under the row, each with the seller's name; shop titles never shown
  await p.click('#ip .eqb1 [data-row^="35"]'); await p.waitForTimeout(300);
  const shops = await p.$$eval("#ip .eqb1 .b2-shop", (e) => e.map((x) => x.innerText.replace(/\s+/g, " ")));
  const under = await p.$('#ip .eqb1 .b2-tr.on + .b2-inline .b2-shop');
  ok("phone: picking 35 opens its shops right under the row", shops.length > 0 && !!under, shops.length + " shops");
  const titles = await p.evaluate((n) => [...new Set((window.fmD().byName[n].buy || []).map((l) => l.sh).filter((s) => s && s.length > 3))], SL);
  const names = await p.$$eval("#ip .eqb1 .b2-shop .b2-wh small", (e) => e.map((x) => x.textContent));
  ok("each shop shows the seller's in-game name or 'name not read', never the shop's title", names.length === shops.length && names.every((n) => n && n.trim()) && !titles.some((s) => shops.some((x) => x.indexOf(s) >= 0)), names.slice(0, 4).join(", ") + " (" + titles.length + " shop titles in the data)");
  const kept = await p.evaluate((n) => window.FMEQB.render(n, { host: document.querySelector("#ip > .eqb1"), view: "phone" }).then(() => window.FMEQB.state().sel), SL);
  ok("a live redraw of the same item keeps the chosen value", kept === "35", kept);
  let ls = await p.evaluate(() => window.FMEQB.listings());
  ok("Cheapest first by default", ls.length > 1 && ls.every((c, k) => !k || ls[k - 1].u <= c.u), ls.slice(0, 4).map((c) => c.u).join(" ≤ "));
  await p.click('#ip .eqb1 button[data-sort="recent"]');
  await p.waitForFunction(() => window.FMEQB.state().sort === "recent", null, { timeout: 5000 }).catch(() => {}); await p.waitForTimeout(300);
  ls = await p.evaluate(() => window.FMEQB.listings());
  ok("Most recent: newest sighting first, one tap, the chosen value kept", ls.length > 1 && ls.every((c, k) => !k || ls[k - 1].t >= c.t) && ls.every((c) => c.v === 35), ls.slice(0, 4).map((c) => c.v + "@" + c.t).join(" "));
  ok("the order is remembered in this browser", (await p.evaluate(() => localStorage.getItem("fm-eq-sort"))) === "recent");
  // scrolled: never green, slots in words, no breakdown
  await p.click('#ip .eqb1 button[data-cond="scrolled"]'); await p.waitForTimeout(300);
  cs = await cells(p); t = await card(p);
  ok("scrolled copies are never green; each reads 'value (difference)'", cs.length > 0 && cs.every((c) => !/b2-hi/.test(c.c) && /^\d+ \((Base|[+\u2212]\d+)\)$/.test(c.t)), cs.slice(0, 3).map((c) => c.t).join(", "));
  ok("slots left said in words, never '5/7'; no natural/scroll breakdown", /\d+ slots? left/.test(t) && !/\d\/\d+ left/.test(t) && !/\bscr\b|natural/.test(t));
  // an unconfirmed clean 39 ATT (past what a Slain is expected to roll) is kept back, never drawn; a partner scan shows grey
  const held = await p.evaluate((n) => { const it = window.fmD().byName[n], now = Date.now(); it.buy.push({ i: n, s: "SynthOdd", u: 4e6, p: 4e6, q: 1, t: now - 6e5, c: 3, r: "FM3", st: "up", x: { ATT: 39, SLOTS: 7, UP: 0 } });
    const h = document.querySelector("#ip > .eqb1"); return window.FMEQB.render(n, { host: h, view: "phone", cond: "clean" }).then(() => ({ rows: window.FMEQB.rows().map((o) => o.c0.read.value), held: window.FMEQB.current().held.map((x) => x.stats.ATT) })); }, SL);
  ok("an unconfirmed 39 ATT clean Slain is not shown, but kept for review", held.rows.indexOf(39) < 0 && held.held.indexOf(39) >= 0, "held " + held.held.join(","));
  const conf = await p.evaluate((n) => { const it = window.fmD().byName[n]; it.buy[it.buy.length - 1].who = "Partner";
    const h = document.querySelector("#ip > .eqb1"); return window.FMEQB.render(n, { host: h, view: "phone", cond: "clean" }).then(() => { const r = document.querySelector('#ip .eqb1 [data-row^="39"] .b2-v'); return r ? r.className + " " + r.innerText.replace(/\s+/g, " ") : ""; }); }, SL);
  ok("the same reading from a partner scan (confirmed) shows grey: '39 (+5)'", /b2-unk/.test(conf) && /39 \(\+5\)/.test(conf), conf);
  ok("phone: no page errors", p.errs.length === 0, p.errs.join(" | ").slice(0, 200));
  await p.context().close();
  // ---- desktop: shops beside the table; Work Gloves; the side column stays out of it
  p = await page("desktop", SL);
  await p.click('#ip .eqb1 [data-row^="36"]'); await p.waitForTimeout(300);
  const geo = await p.evaluate(() => { const tb = document.querySelector("#ip .eqb1 [data-row]").getBoundingClientRect(), sh = document.querySelector("#ip .eqb1 .b2-shop"), r = document.getElementById("ipr");
    return { side: !!sh && sh.getBoundingClientRect().left >= tb.right - 2, ipr: !r || r.hidden || !r.children.length, desk: !!document.querySelector("#ip .eqb1 .b2-desktop") }; });
  ok("desktop: the shops sit beside the table; the old side column is not used", geo.side && geo.ipr && geo.desk, JSON.stringify(geo));
  await p.context().close();
  p = await page("desktop", WG);
  t = await card(p);
  ok("desktop: Work Gloves opens the B1 card with Crit beside ATT", !!(await p.$("#ip > .eqb1 .b2")) && /Crit/i.test(await p.$eval("#ip .eqb1 .b2-th", (e) => e.innerText).catch(() => "")), t.split("\n").slice(0, 2).join(" / "));
  // Dec 22 2026: gloves with M.ATT read and no ATT anywhere (Blue Arten) offered no choice of stat, yet still listed ATT
  // only, so every M.ATT copy was left out. Whatever the item and the condition: the choices on the card reach every copy.
  const all = await p.evaluate(async () => {
    const h = document.querySelector("#ip > .eqb1"), left = [], magic = []; let n = 0;
    const count = () => { const more = h.querySelector('[data-act="rows"]'); if (more) more.click(); let k = 0; h.querySelectorAll("[data-row] .b2-n").forEach((e) => { k += parseInt(e.textContent, 10) || 0; }); return k; };
    for (const i of window.fmD().list.filter((x) => x.equip)) {
      await window.FMEQB.render(i.item, { host: h, view: "phone", fresh: true }); const m = window.FMEQB.current(); if (!m || m.name !== i.item) continue;
      for (const c of [...h.querySelectorAll("[data-cond]")].map((b) => b.dataset.cond)) {
        h.querySelector('[data-cond="' + c + '"]').click(); n++;
        const want = m.copies.filter((x) => x.kind !== "sold" && (c === "any" || x.cond === c)).length, pks = [...h.querySelectorAll("[data-pk]")].map((b) => b.dataset.pk); let got = 0;
        for (const k of pks.includes("all") ? ["all"] : pks.length ? pks : [null]) { if (k) h.querySelector('[data-pk="' + k + '"]').click(); got += count(); }
        if (got !== want) left.push(i.item + " " + c + ": " + got + " of " + want);
      }
      const read = [...new Set(m.copies.filter((x) => x.read.value != null).map((x) => x.P))]; if (read.join() === "MATT") magic.push([i.item, h.querySelector(".b2-th").innerText.split(/\s/)[0]]);
    }
    return { n, left, magic };
  });
  ok("through the choices on the card every listed copy can be reached (" + all.n + " tables)", all.n > 100 && !all.left.length, all.left.slice(0, 6).join(" | "));
  ok("gloves with only M.ATT read say M.ATT over the numbers, not ATT", all.magic.length > 0 && all.magic.every((x) => x[1] === "M.ATT"), JSON.stringify(all.magic).slice(0, 300));
  // Dec 22 2026: 999,999 read "1000K" on the card (Steel Slain 39 ATT's lowest ask): a price that rounds up to 1000 of a
  // unit is said in the next unit, the way the board's short() does
  const F = await p.evaluate(() => [999999, 999500, 99999, 9995000, 999999999, 999499, 2700000].map((v) => window.FMEQB.fmt(v)));
  ok("prices never read 1000K or 1000M", F.join() === "1M,1M,100K,10M,1B,999K,2.7M", F.join());
  // Dec 22 2026: the header picture goes through the board's loader, so an item with no icon file never shows an empty
  // box (the board tries its other sources, then a shop-window crop, else drops the picture)
  await p.waitForTimeout(1500);
  const pic = await p.evaluate(() => { const im = document.querySelector("#ip .eqb1 .b2-hd img"); return !im ? "none" : im.complete && !im.naturalWidth ? "broken" : "ok"; });
  ok("desktop: the header picture is drawn or left out, never an empty box", pic !== "broken", pic);
  // Dec 22 2026 (thread 10): when no source has a picture the image is left out, and the name and stats must then use
  // the header's whole width, not the picture's 52 px column (it wrapped to about seven lines on a phone)
  const tw = await p.evaluate(() => { const hd = document.querySelector("#ip .eqb1 .b2-hd"), im = hd && hd.querySelector("img"); if (im) im.remove(); const t = hd && hd.lastElementChild; return t ? [Math.round(t.getBoundingClientRect().width), Math.round(hd.getBoundingClientRect().width)] : null; });
  ok("desktop: with no picture the header text uses the full width", !!tw && tw[0] > tw[1] * 0.8, JSON.stringify(tw));
  ok("desktop: no page errors", p.errs.length === 0, p.errs.join(" | ").slice(0, 200));
  await p.context().close();
  // Dec 23 2026: Clean offered ATT and M.ATT on gloves, whose clean copies have neither, so one choice listed "not read"
  // and the other nothing at all. Every stat offered must list something, whatever the item and the condition
  p = await page("phone", WG);
  const dead = await p.evaluate(async () => { const out = [], seen = { items: 0, choices: 0 }, h = document.querySelector("#ip > .eqb1");
    for (const i of window.fmD().list.filter((x) => x.equip)) { await window.FMEQB.render(i.item, { host: h, view: "phone", fresh: true }).catch(() => {}); const c0 = window.FMEQB.current(); if (!c0 || c0.name !== i.item || c0.fam.length < 2) continue; seen.items++;
      for (const c of ["clean", "scrolled", "any"]) { const b = h.querySelector('[data-cond="' + c + '"]'); if (b) b.click(); for (const k of [...h.querySelectorAll("[data-pk]")].map((x) => x.dataset.pk)) { h.querySelector('[data-pk="' + k + '"]').click(); seen.choices++; if (!h.querySelector("[data-row]") || (k !== "all" && window.FMEQB.rows().every((o) => o.c0.read.value == null))) out.push(i.item + " " + c + " " + k); } } }
    return { out, seen }; });
  ok("every stat a card offers, clean or scrolled, has copies to show (" + dead.seen.items + " items, " + dead.seen.choices + " choices)", dead.seen.items > 5 && dead.seen.choices > 20 && !dead.out.length, dead.out.slice(0, 8).join("; "));
  const wg = (cond, pk) => p.evaluate(([n, c, k]) => { const h = document.querySelector("#ip > .eqb1"), go = (s) => { const b = h.querySelector(s); if (b) b.click(); }; go('[data-cond="' + c + '"]'); if (k) go('[data-pk="' + k + '"]');
    return { stats: [...h.querySelectorAll("[data-pk]")].map((b) => b.dataset.pk), on: (h.querySelector("[data-pk].on") || { dataset: {} }).dataset.pk, head: h.querySelector(".b2-th span").textContent, rows: [...h.querySelectorAll("[data-row] .b2-stat")].map((e) => e.innerText.replace(/\s+/g, " ").trim()) }; }, [WG, cond, pk]);
  await p.evaluate((n) => window.FMEQB.render(n, { host: document.querySelector("#ip > .eqb1"), view: "phone", fresh: true }), WG);
  let g = await wg("scrolled", "MATT"); ok("scrolled gloves offer ATT and M.ATT", g.stats.join() === "ATT,MATT" && g.on === "MATT", JSON.stringify(g).slice(0, 200));
  g = await wg("clean"); ok("clean gloves offer neither: they are listed by the crit they have, best first", !g.stats.length && g.head === "Crit" && /^Crit 2 \(\+1\)$/.test(g.rows[0]) && /^Crit 1 \(Base\)$/.test(g.rows[1]), JSON.stringify(g).slice(0, 200));
  g = await wg("scrolled"); ok("back on Scrolled the stat picked before is still picked", g.on === "MATT", g.on);
  // nothing is ruled out: a clean copy that really shows the stat brings its choice back
  // with only one stat read there is nothing to choose, so the copies without it stay in the list
  const cleanAll = (await wg("clean")).rows.length;
  await p.evaluate((n) => { const it = window.fmD().byName[n], now = Date.now(); [["MATT", 2]].forEach(([k, v], j) => it.buy.push({ i: n, s: "SynthClean" + j, u: 5e6, p: 5e6, q: 1, t: now - 6e5, c: 3, r: "FM3", st: "up", who: "Partner", x: { [k]: v, CRIT: 1, SLOTS: 5, UP: 0 } })); return window.FMEQB.render(n, { host: document.querySelector("#ip > .eqb1"), view: "phone" }); }, WG);
  g = await wg("clean"); ok("one clean glove read with M.ATT hides none of the others (" + cleanAll + " before)", cleanAll > 1 && !g.stats.length && g.rows.length === cleanAll + 1, JSON.stringify(g).slice(0, 300));
  await p.evaluate((n) => { const it = window.fmD().byName[n], now = Date.now(); [["ATT", 1]].forEach(([k, v], j) => it.buy.push({ i: n, s: "SynthClean9" + j, u: 5e6, p: 5e6, q: 1, t: now - 6e5, c: 3, r: "FM3", st: "up", who: "Partner", x: { [k]: v, CRIT: 1, SLOTS: 5, UP: 0 } })); return window.FMEQB.render(n, { host: document.querySelector("#ip > .eqb1"), view: "phone" }); }, WG);
  g = await wg("clean", "MATT"); const kept2 = await p.evaluate(() => ({ held: window.FMEQB.current().held.length, seen: window.FMEQB.current().copies.filter((c) => /^SynthClean/.test(c.seller || c.ign || "")).map((c) => c.cond + c.P + c.read.value) }));
  ok("a clean glove read with M.ATT is listed, and its choice is offered", g.stats.join() === "ATT,MATT" && g.rows.length === 1 && /^2 /.test(g.rows[0]), JSON.stringify([g, kept2]).slice(0, 400));
  ok("phone: no page errors on the gloves", p.errs.length === 0, p.errs.join(" | ").slice(0, 200));
  await p.context().close();
  // ---- the card before B1: on ?equip=cur, and whenever B1 can't load
  p = await page("phone", SL, "?equip=cur");
  ok("?equip=cur shows the card before B1", !!(await p.$("#ip > .ih")) && !(await p.$("#ip > .eqb1")));
  await p.context().close();
  p = await page("phone", SL, "", (ctx) => ctx.route(/\/assets\/equip-b1\.js/, (r) => r.fulfill({ status: 503, body: "" })));
  ok("if the B1 card can't load, the card before it is shown", !!(await p.$("#ip > .ih")) && !(await p.$("#ip > .eqb1")));
  await p.context().close();
  await site.browser.close();
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " of " + log.length + " checks FAILED" : "all " + log.length + " checks passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message); process.exit(2); });
