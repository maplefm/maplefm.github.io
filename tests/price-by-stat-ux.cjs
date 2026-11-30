// Price by stat (Nov 30 2026): one line per group, a box per total the copies show. Checks on the live boards with this
// branch's board: every sale counted once per line; Magic Defense never a line and Weapon Defense only on shields; stat
// names as the game writes them; no box priced by a copy missing the stat that prices it (the 88,888 Work Gloves sale
// with no crit read); a scrolled copy asking under twice a clean copy's price never prices its box (the 12 MATT Work
// Gloves at 1,999); a box with no sales never shows an asking price under the floor; the Listed now / Sold switch; a
// picked box filters the list; the fold remembers open or closed. Prints how many sales each item loses to the
// missing-stat rule. Run: NODE_PATH=$(npm root -g) node tests/price-by-stat-ux.cjs [chromium|webkit] [desktop|phone]
const pw = require("playwright"), ENGINE = pw[process.argv[2] || "chromium"], PHONE = process.argv[3] === "phone";
const fs = require("fs"), R = require("path").join(__dirname, "..") + "/";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(R + f) }); });
const opts = () => PHONE ? Object.assign({}, pw.devices["iPhone 13"]) : { viewport: { width: 1440, height: 900 } };
const ITEMS = ["Emerald Earrings", "Work Gloves", "Cromi", "Steel Slain", "Pan Lid", "Dark Cleave"];
(async () => {
  const b = await ENGINE.launch(), ctx = await b.newContext(opts());
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await local(ctx);
  await ctx.addInitScript(() => { try { const o = JSON.parse(localStorage.getItem("fm-open") || "{}"); o.pbs = 1; localStorage.setItem("fm-open", JSON.stringify(o)); localStorage.setItem("fm-pbs-mode", '"list"'); } catch (e) {} });
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/?pbsdebug=1#item=Work%20Gloves", { waitUntil: "domcontentloaded", timeout: 90000 });
  await p.waitForFunction(() => document.querySelector("#ip .pbstat .pbx"), null, { timeout: 180000 });
  const res = await p.evaluate((items) => items.map((n) => {
    let r; try { r = window.__pbs(n); } catch (e) { return { n, none: true }; }
    const base = r.base.s, sk = (window.fmD().byName[n] || {}).item && n;
    const lines = r.m.groups.map((g) => {
      const twice = []; const per = new Map();
      g.steps.forEach((st) => st.sold.forEach((l) => per.set(l, (per.get(l) || 0) + 1)));
      per.forEach((c, l) => { if (c > 1) twice.push(l.u); });
      return { title: g.title, key: g.key, labels: g.steps.map((s) => s.label), twice, steps: g.steps.map((s) => ({ label: s.label, sold: s.sold.map((l) => ({ u: l.u, x: l.x })), asks: s.asks.map((l) => ({ u: l.u, x: l.x })) })) };
    });
    return { n, base, floor: r.m.floor, dropped: r.m.dropped, lines, wep: r.m.groups.some((g) => g.key === "wc" || g.key === "ws") };
  }), ITEMS);
  for (const it of res) {
    if (it.none) { ok(it.n + ": has Price by stat", false, "no ladder"); continue; }
    ok(it.n + ": every sale counted once per line", it.lines.every((l) => !l.twice.length), JSON.stringify(it.lines.filter((l) => l.twice.length).map((l) => l.title)));
    ok(it.n + ": no Magic Defense line", it.lines.every((l) => !/Magic Defense|M\.DEF/.test(l.title)));
    if (!/Shield|Pan Lid|Buckler/.test(it.n)) ok(it.n + ": no Weapon Defense line off a shield", it.lines.every((l) => !/Weapon Defense|W\.DEF/.test(l.title)));
    ok(it.n + ": names as the game writes them", it.lines.every((l) => !/crit rate|crit damage|crit dmg|W\.DEF/.test(l.title + l.labels.join(" "))), it.lines.map((l) => l.title).join(","));
    ok(it.n + ": never 'or more'", it.lines.every((l) => !/or more/.test(l.labels.join(" "))));
    const pk = it.wep ? null : it.base.CRITDMG > 0 ? "CRITDMG" : it.base.CRIT > 0 ? "CRIT" : null;
    if (pk) ok(it.n + ": every copy pricing a box has " + pk + " read", it.lines.every((l) => l.steps.every((s) => s.sold.concat(s.asks).every((c) => typeof c.x[pk] === "number"))));
    console.log(it.n + ": " + it.dropped + " sales left out for a missing pricing stat");
  }
  const wg = res.find((r) => r.n === "Work Gloves");
  if (wg && !wg.none) {
    const all = wg.lines.flatMap((l) => l.steps.flatMap((s) => s.sold.concat(s.asks)));
    ok("Work Gloves: the 88,888 sale with no crit read prices no box", !all.some((c) => c.u === 88888));
    ok("Work Gloves: a 12 MATT pair at 1,999 prices no box", !all.some((c) => c.x.MATT === 12 && c.u < 5000));
    const scr = wg.lines.filter((l) => l.key !== "c" && l.key !== "f").flatMap((l) => l.steps).filter((s) => !s.sold.length);
    ok("Work Gloves: a scrolled box with no sales never asks under the floor", scr.every((s) => s.asks.every((a) => a.u >= wg.floor)), "floor " + wg.floor);
  }
  // the switch, the box filter and the fold
  const card = () => p.evaluate(() => ({ mode: document.querySelector(".pbsw .on") && document.querySelector(".pbsw .on").textContent, small: [...document.querySelectorAll(".pbx small")].slice(0, 3).map((e) => e.textContent), buy: document.querySelectorAll("#ip .lbuy .li:not(.lmore)").length, buyHidden: !!(document.querySelector("#ip .lbuy") || {}).hidden, salesOpen: !!document.querySelector("#ip .salesw.open") }));
  let c0 = await card();
  ok("Listed now is picked, and the boxes say listed", /Listed now/.test(c0.mode || "") && c0.small.every((t) => /listed|check it/.test(t)), JSON.stringify(c0));
  await p.evaluate(() => [...document.querySelectorAll(".pbsw button")].find((x) => /Sold/.test(x.textContent)).click()); await p.waitForTimeout(400);
  let c1 = await card();
  ok("Sold is picked: the boxes say sold, Recent sales open, Where to buy one tap away", /Sold/.test(c1.mode || "") && c1.small.every((t) => /sold|no sales yet/.test(t)) && c1.salesOpen && c1.buyHidden, JSON.stringify(c1));
  await p.evaluate(() => [...document.querySelectorAll(".pbsw button")].find((x) => /Listed now/.test(x.textContent)).click()); await p.waitForTimeout(400);
  const back = await card();
  ok("back on Listed now: Where to buy shows and Recent sales folds", !back.buyHidden && !back.salesOpen, JSON.stringify(back));
  const before = back.buy;
  await p.evaluate(() => [...document.querySelectorAll(".pbx")].find((x) => /^2 Crit Rate/.test(x.textContent) && /listed/.test(x.textContent)).click()); await p.waitForTimeout(500);
  const picked = await p.evaluate(() => ({ n: document.querySelectorAll("#ip .lbuy .li:not(.lmore)").length, tags: [...document.querySelectorAll("#ip .lbuy .pbtag")].map((e) => e.textContent), note: (document.querySelector(".pbfor") || {}).textContent }));
  ok("a picked box filters Where to buy to its copies", picked.n > 0 && picked.n <= before && picked.tags.every((t) => /2 Crit Rate/.test(t)) && /Show every copy/.test(picked.note || ""), JSON.stringify(picked).slice(0, 200));
  await p.evaluate(() => document.querySelector(".pbfor .plink").click()); await p.waitForTimeout(400);
  ok("one tap back to every copy", (await card()).buy === before);
  await p.evaluate(() => document.querySelector(".pbstat .pbt").click()); await p.waitForTimeout(300);
  ok("the fold closes and remembers it", await p.evaluate(() => !document.querySelector(".pbstat.open") && JSON.parse(localStorage.getItem("fm-open")).pbs === 0));
  ok("no page errors", !errs.length, errs.slice(0, 2).join(" | "));
  await b.close();
  console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})();
