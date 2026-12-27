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
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(R + f) }); });
const opts = () => PHONE ? Object.assign({}, pw.devices["iPhone 13"]) : { viewport: { width: 1440, height: 900 } };
const ITEMS = ["Emerald Earrings", "Work Gloves", "Cromi", "Steel Slain", "Pan Lid", "Dark Cleave"];
(async () => {
  const b = require("./fixture.cjs").attach(await ENGINE.launch()), ctx = await b.newContext(opts());
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await local(ctx);

  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/?equip=old&pbsdebug=1&pbsfresh=1#item=Work%20Gloves", { waitUntil: "domcontentloaded", timeout: 90000 });
  await p.waitForFunction(() => document.querySelector("#ip .wtb"), null, { timeout: 180000 });
  // hidden until its button is tapped (Nov 30 2026); every card opens on Where to buy
  ok("Price by stat hidden when the card opens", !(await p.evaluate(() => document.querySelector("#ip .pbstat"))));
  ok("the card opens on Where to buy", await p.evaluate(() => /Where to buy/.test((document.querySelector(".ltab.on") || {}).textContent || "")));
  await p.evaluate(() => document.querySelector(".pbjump").click());
  await p.waitForFunction(() => document.querySelector("#ip .pbstat .pbx"), null, { timeout: 30000 });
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
  // Dec 7 2026: clean copies go by their natural roll, under base as well as over. The Base stats box holds only copies
  // at base on STR, DEX, INT, LUK, accuracy and crit (and weapon defense on a shield): a 41 defense Pan Lid (base 44)
  // is clean but sells for half a base one, and sat in the base box pulling the clean price down.
  for (const it of res) {
    if (it.none || it.wep) continue;
    const cl = it.lines.find((l) => l.key === "c"); if (!cl) continue;
    const shield = /Shield|Pan Lid|Buckler|Stolen Fence/.test(it.n), ks = ["STR", "DEX", "INT", "LUK", "ACC", "CRIT", "CRITDMG"].concat(shield ? ["WDEF"] : []);
    const bx = cl.steps.find((s) => s.label === "Base stats"), offs = [];
    if (bx) bx.sold.concat(bx.asks).forEach((c) => ks.forEach((k) => { const b = c.x[k + "_b"] != null ? c.x[k + "_b"] : it.base[k]; if (b > 0 && typeof c.x[k] === "number" && c.x[k] !== b) offs.push(k + " " + c.x[k] + " (base " + b + ") at " + c.u); }));
    ok(it.n + ": the Base stats box holds only base rolls", !offs.length, offs.slice(0, 4).join("; "));
    const seen = new Map(); cl.steps.forEach((s) => s.sold.concat(s.asks).forEach((c) => seen.set(c, (seen.get(c) || 0) + 1)));
    ok(it.n + ": each clean copy sits in one clean box", [...seen.values()].every((v) => v === 1));
  }
  let plMarks = null;
  const pl = res.find((r) => r.n === "Pan Lid");
  if (pl && !pl.none) {
    const cl = pl.lines.find((l) => l.key === "c"), b = pl.base.WDEF, num = (s) => parseInt(s.label, 10);
    const under = cl ? cl.steps.filter((s) => /Weapon Defense$/.test(s.label) && num(s) < b) : [], over = cl ? cl.steps.filter((s) => /Weapon Defense$/.test(s.label) && num(s) > b) : [];
    ok("Pan Lid: clean boxes under its base " + b + " Weapon Defense", under.length >= 2, under.map((s) => s.label).join(", "));
    ok("Pan Lid: clean boxes over its base", over.length >= 2, over.map((s) => s.label).join(", "));
    ok("Pan Lid: no clean box is labelled with the base number (that is Base stats)", !cl.steps.some((s) => num(s) === b));
    const md = (s) => { const v = s.sold.map((c) => c.u).sort((x, y) => x - y); return v.length >= 4 ? v[Math.floor((v.length - 1) / 2)] : null; };
    const bm = md(cl.steps.find((s) => s.label === "Base stats") || { sold: [] }), um = under.map(md).filter(Boolean), om = over.map(md).filter(Boolean);
    if (bm && um.length) ok("Pan Lid: rolls under base sell under a base one", Math.max(...um) < bm, um.join(",") + " vs " + bm);
    // Dec 19 2026: live, a +1 Weapon Defense Pan Lid box sold at exactly the base middle (140,000). Buyers need not pay
    // more for one extra point, so a tie is the market, not a board fault. The fault this guards against (base rolls
    // mixed into the over-base boxes, or over-base copies pulling the base box up) shows as an over box selling UNDER base.
    if (bm && om.length) ok("Pan Lid: rolls over base never sell under a base one", Math.min(...om) >= bm, om.join(",") + " vs " + bm);
    // Dec 10 2026: with few scanners on after the Dec 9 update, hours pass with no under-base Pan Lid listed at all. The
    // rule is that one is never hidden by the price floor; when the whole item has under 5 listings there may be none.
    const listedAll = cl.steps.reduce((t, s) => t + s.asks.length, 0);
    ok("Pan Lid: a copy under base still shows its asking price" + (listedAll < 5 ? " (only " + listedAll + " Pan Lid listed right now)" : ""), under.some((s) => s.asks.length > 0) || listedAll < 5, listedAll + " listed");
    // on controlled data the pack holds under-base copies, so the rule is really exercised there (Dec 15 2026)
    if (require("./fixture.cjs").mode === "replay") ok("Pan Lid, controlled data: an under-base copy is listed and shows its price", under.some((s) => s.asks.length > 0), listedAll + " listed");
    plMarks = { b, n: under.length + over.length };
  }
  const wg = res.find((r) => r.n === "Work Gloves");
  if (wg && !wg.none) {
    const all = wg.lines.flatMap((l) => l.steps.flatMap((s) => s.sold.concat(s.asks)));
    // Dec 4 2026: LoGuzY listed a pair at 88,888 with 2 Crit Rate read; that one rightly prices the 2 Crit Rate box
    ok("Work Gloves: the 88,888 sale with no crit read prices no box", !all.some((c) => c.u === 88888 && typeof (c.x || {}).CRIT !== "number"));
    ok("Work Gloves: a 12 MATT pair at 1,999 prices no box", !all.some((c) => c.x.MATT === 12 && c.u < 5000));
    const scr = wg.lines.filter((l) => l.key !== "c" && l.key !== "f").flatMap((l) => l.steps).filter((s) => !s.sold.length);
    ok("Work Gloves: a scrolled box with no sales never asks under the floor", scr.every((s) => s.asks.every((a) => a.u >= wg.floor)), "floor " + wg.floor);
  }
  // the switch, the box filter and the fold
  const card = () => p.evaluate(() => ({ tab: (document.querySelector(".ltab.on") || {}).textContent, small: [...document.querySelectorAll(".pbx small")].slice(0, 3).map((e) => e.textContent), buy: document.querySelectorAll("#ip .lbuy .li:not(.lmore)").length, buyHidden: !!(document.querySelector("#ip .lbuy") || {}).hidden, salesOpen: !!(document.querySelector("#ip .salesw") && !document.querySelector("#ip .salesw").hidden), pb: !!document.querySelector("#ip .pbstat") }));
  let c0 = await card();
  ok("Where to buy tab: the boxes say listed", /Where to buy/.test(c0.tab || "") && c0.small.every((t) => /listed|check it/.test(t)), JSON.stringify(c0));
  await p.evaluate(() => [...document.querySelectorAll(".ltab")].find((x) => /Recent sales/.test(x.textContent)).click()); await p.waitForTimeout(400);
  let c1 = await card();
  ok("Recent sales tab: the boxes say sold, Recent sales shows, Where to buy hidden", /Recent sales/.test(c1.tab || "") && c1.small.every((t) => /sold|no sales yet/.test(t)) && c1.salesOpen && c1.buyHidden && c1.pb, JSON.stringify(c1));
  await p.evaluate(() => [...document.querySelectorAll(".ltab")].find((x) => /Where to buy/.test(x.textContent)).click()); await p.waitForTimeout(400);
  const back = await card();
  ok("back on Where to buy: the list shows and Recent sales hides", !back.buyHidden && !back.salesOpen, JSON.stringify(back));
  const before = back.buy;
  await p.evaluate(() => [...document.querySelectorAll(".pbx")].find((x) => /^2 Crit Rate/.test(x.textContent) && /listed/.test(x.textContent)).click()); await p.waitForTimeout(500);
  const picked = await p.evaluate(() => ({ n: document.querySelectorAll("#ip .lbuy .li:not(.lmore)").length, tags: [...document.querySelectorAll("#ip .lbuy .pbtag")].map((e) => e.textContent), note: (document.querySelector(".pbfor") || {}).textContent }));
  ok("a picked box filters Where to buy to its copies", picked.n > 0 && picked.n <= before && picked.tags.every((t) => /2 Crit Rate/.test(t)) && /Show every copy/.test(picked.note || ""), JSON.stringify(picked).slice(0, 200));
  await p.evaluate(() => document.querySelector(".pbfor .plink").click()); await p.waitForTimeout(400);
  ok("one tap back to every copy", (await card()).buy === before);
  await p.evaluate(() => document.querySelector(".pbstat .pbhide").click()); await p.waitForTimeout(300);
  ok("Hide takes Price by stat away again", await p.evaluate(() => !document.querySelector("#ip .pbstat")));
  // a box whose only copies ask under the floor ("3 listed, check it") still lists them, tagged, when picked (Nov 30 2026)
  for (const it of ["Pan Lid", "Black Napoleon", "Work Gloves"]) {
    await p.evaluate((n) => { location.hash = "item=" + encodeURIComponent(n); }, it);
    await p.waitForFunction((n) => ((document.querySelector("#ip .ih") || {}).textContent || "").includes(n), it, { timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(500); await p.evaluate(() => { const j = document.querySelector(".pbjump"); if (j && !document.querySelector("#ip .pbstat")) j.click(); }); await p.waitForTimeout(500);
    const ck = await p.evaluate(() => { const x = [...document.querySelectorAll(".pbx")].find((b) => /check it/.test(b.textContent)); if (!x) return null; const want = +x.querySelector("small").textContent.match(/\d+/)[0]; x.click(); return want; });
    if (ck == null) continue;
    await p.waitForTimeout(500);
    const got = await p.evaluate(() => ({ n: document.querySelectorAll("#ip .lbuy .pbtag").length, tags: [...document.querySelectorAll("#ip .lbuy .pbtag")].map((e) => e.textContent) }));
    ok(it + ": a 'check it' box lists its copies, tagged", got.n > 0 && got.tags.every((t) => /price looks wrong/.test(t)), JSON.stringify(got).slice(0, 200));
    break;
  }
  await p.evaluate(() => { location.hash = "item=Elixir"; }); await p.waitForFunction(() => /Elixir/.test((document.querySelector("#ip .ih") || {}).textContent || ""), null, { timeout: 30000 }).catch(() => {});
  ok("no Price by stat button on non-equipment", await p.evaluate(() => !document.querySelector(".pbjump") && !document.querySelector("#ip .pbstat")));
  ok("no page errors", !errs.length, errs.slice(0, 2).join(" | "));
  if (plMarks) {
    // Dec 8 2026: each clean box says its roll against base, so the roll you want is easy to spot
    const marks = await p.evaluate(() => { location.hash = "item=Pan%20Lid"; return new Promise((res) => setTimeout(() => { const j = document.querySelector("#ip .pbjump"); if (j) j.click(); setTimeout(() => res([...document.querySelectorAll("#ip .pbstat .pbx")].map((x) => [x.querySelector(".pbn").textContent, (x.querySelector(".pbr") || {}).textContent || "", ((x.closest(".pbline") || {}).querySelector ? (x.closest(".pbline").querySelector(".pbl b") || {}).textContent : "") || ""])), 900); }, 1500)); });
    const mk = Object.fromEntries(marks.filter((m) => /Weapon Defense$/.test(m[0])).slice(0, plMarks.n));
    ok("Pan Lid: clean boxes show their roll against base (-3, +1)", mk[(plMarks.b - 3) + " Weapon Defense"] === "-3" && mk[(plMarks.b + 1) + " Weapon Defense"] === "+1", JSON.stringify(marks.slice(0, 8)));
    // only the Clean line's boxes carry a roll mark. Counting all marks against the Weapon Defense boxes alone failed when
    // a clean copy also rolled off its base Accuracy (a real clean mark on the Clean line, Dec 20 2026 ~22:00Z live data)
    const scrolledMarks = marks.filter((m) => m[1] && m[2] !== "Clean"), cleanMarks = marks.filter((m) => m[1] && m[2] === "Clean");
    ok("Pan Lid: a scrolled box shows no roll mark", marks.every((m) => m[2]) && scrolledMarks.length === 0 && cleanMarks.length >= plMarks.n, JSON.stringify({ scrolled: scrolledMarks, clean: cleanMarks.length, want: plMarks.n }).slice(0, 300));

  }
  await b.close();
  console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})();
