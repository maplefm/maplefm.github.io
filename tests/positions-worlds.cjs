// My positions and price alerts keep to the world they were made in (Dec 26 2026). A trade remembers its world, a sale
// only uses up purchases of the same world, and only the world on screen is added up. A trade saved before that has no
// world: it is never changed by itself, and the page says so instead of adding it up. A price alert counts only in its
// own world, its notice names the world, and a switch of worlds is no reason for a notice.
// Run: NODE_PATH=$(npm root -g) node tests/positions-worlds.cjs [phone|desktop]
"use strict";
const S = require("./qa/site.cjs"), fs = require("fs"), J = JSON.stringify, DAY = 864e5;
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + J(x))); if (!c) fails++; };
const A = "Steely Throwing Knives", B = "Work Gloves";
(async () => {
  const site = await S.start(), views = process.argv[2] ? [process.argv[2]] : ["phone", "desktop"];
  for (const v of views) {
    const open = async (ls) => {
      const c = await site.context(v), p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.setDefaultTimeout(15000);
      await p.addInitScript((ls) => {
        window.__n = []; window.Notification = function (t, o) { window.__n.push(t + " | " + o.body); this.close = () => {}; }; Notification.permission = "granted";
        if (location.protocol === "about:" || localStorage.getItem("t-set")) return; localStorage.setItem("t-set", "1"); for (const k in ls) localStorage.setItem(k, ls[k]);
      }, ls || {});
      await p.goto("https://maplefm.gg/#positions"); await ready(p, "Windia"); return p;
    };
    const ready = async (p, w) => { await p.waitForFunction((w) => window.fmD && fmD() && !fmD().preview && fmD().list.length > 100 && document.querySelector('#worldsw [aria-pressed="true"]').dataset.world === w, w, { timeout: 40000 }); await p.waitForTimeout(900); };
    const to = async (p, w) => { await p.evaluate((w) => document.querySelector('#worldsw [data-world="' + w + '"]').click(), w); await ready(p, w); };
    const log = async (p, side, n, q, m) => { await p.evaluate((s) => document.getElementById(s).click(), side === "buy" ? "pf-buy" : "pf-sell"); await p.fill("#pos-item", n); await p.fill("#pos-qty", String(q)); await p.fill("#pos-paid", m); await p.evaluate(() => document.getElementById("pos-add").click()); await p.waitForTimeout(150); };
    const saved = (p, k) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), k), txt = (p, s) => p.evaluate((s) => { const e = document.querySelector(s); return e.hidden ? "" : e.innerText.replace(/\s+/g, " ").trim(); }, s);
    const typ = (p, n) => p.evaluate((n) => { const i = fmD().byName[n]; return i ? i.typ : 0; }, n), press = (p, s, t) => p.evaluate(([s, t]) => [...document.querySelectorAll(s)].find((b) => b.textContent.trim() === t).click(), [s, t]);
    const say = (n, c, x) => ok(v + ": " + n, c, x);

    // ---- trades made from now on
    let p = await open();
    const wt = await typ(p, A); await log(p, "buy", A, 2, "10m"); let t = await saved(p, "fm-trades"), win = await txt(p, "#psum"), rows = await txt(p, "#pos-rows");
    say("a trade remembers its world", t.length === 1 && t[0].w === "Windia", t);
    say("a trade in Windia is added up there, with nothing to ask", /1 item/.test(win) && (await txt(p, "#pos-world")) === "", [win, await txt(p, "#pos-world")]);
    await to(p, "Zenith"); const zt = await typ(p, A), z0 = await txt(p, "#psum");
    say("Zenith adds nothing up from Windia", /nothing right now/i.test(z0) && !/worth/i.test(z0) && (await txt(p, "#pos-rows")) === "", z0);
    say("and says where the other trade is", (await txt(p, "#pos-world")) === "1 trade is in Windia.", await txt(p, "#pos-world"));
    say("the price in Zenith is another one, or this test shows nothing", zt > 0 && wt > 0 && zt !== wt, [wt, zt]);
    await p.evaluate(() => document.getElementById("pf-sell").click()); await p.fill("#pos-item", A);
    say("the form doesn't count Windia's purchase as held in Zenith", /Not logged as bought in Zenith/.test(await txt(p, "#pf-hint")), await txt(p, "#pf-hint"));
    await log(p, "sell", A, 1, "8m"); t = await saved(p, "fm-trades");
    say("a sale in Zenith is Zenith's", t.length === 2 && t[1].w === "Zenith", t);
    say("it uses up no purchase from Windia", /no buy logged/.test(await txt(p, "#trade-rows")) && /no sales yet/i.test(await txt(p, "#psum")), await txt(p, "#trade-rows"));
    const pos = await saved(p, "fm-pos"); say("both copies are still held, and the list older pages read keeps its shape", pos.length === 1 && J(Object.keys(pos[0])) === '["i","q","paid","t"]' && pos[0].q === 2 && pos[0].paid === 10000000, pos);
    await to(p, "Windia"); say("back in Windia everything reads as before", (await txt(p, "#psum")) === win && (await txt(p, "#pos-rows")) === rows, [win, await txt(p, "#psum")]);
    await log(p, "sell", A, 1, "12m"); say("a sale in Windia uses Windia's purchase: 2M made", /\+2M/.test(await txt(p, "#psum")) && /1 of 1 sales made money/.test(await txt(p, "#psum")), await txt(p, "#psum"));
    await log(p, "buy", B, 1, "5m"); await to(p, "Zenith"); await log(p, "buy", A, 1, "7m"); await to(p, "Windia"); await p.reload(); await ready(p, "Windia");
    say("the same after a reload, with a purchase in each world", /\+2M/.test(await txt(p, "#psum")) && /2 items/.test(await txt(p, "#psum")) && (await saved(p, "fm-trades")).length === 5, await txt(p, "#psum"));
    const kinds = async () => p.evaluate(() => [...document.querySelectorAll("#trade-rows tr")].map((r) => (/Sold/.test(r.textContent) ? "sold" : "bought") + " " + (r.textContent.match(/Steely Throwing Knives|Work Gloves/) || ["?"])[0]).sort().join()), kw = await kinds(); await to(p, "Zenith"); const kz = await kinds(); await to(p, "Windia");
    say("Trades lists only the world on screen", kw === `bought ${A},bought ${B},sold ${A}` && kz === `bought ${A},sold ${A}`, [kw, kz]);
    const [dl] = await Promise.all([p.waitForEvent("download"), p.evaluate(() => document.getElementById("pf-csv").click())]), csv = fs.readFileSync(await dl.path(), "utf8").split("\n");
    say("the file names each trade's world", csv[0] === "date,item,side,qty,price each,profit,world" && csv.length === 6 && csv.slice(1).every((l) => /,(Windia|Zenith)$/.test(l)) && csv.filter((l) => /,2000000,Windia$/.test(l)).length === 1, csv);
    say("no script errors", !p.errs.length, p.errs); await p.context().close();

    // ---- trades saved before worlds were kept
    const now = Date.now(), old = [{ id: "o1", i: A, side: "buy", q: 3, p: 10000000, t: 1.79e12 }, { id: "o2", i: A, side: "sell", q: 1, p: 15000000, t: 1.7901e12 }];
    p = await open({ "fm-trades": J(old) }); const raw = () => p.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("fm-trades")).slice(0, 2)));
    const ask = "2 trades have no world saved, so they aren't in these totals. Which world are they from? Windia Zenith";
    say("older trades: the page says it doesn't know, and asks", (await txt(p, "#pos-world")) === ask, await txt(p, "#pos-world"));
    say("they stay in sight, two still held", /Steely/.test(await txt(p, "#pos-rows")) && /World not saved/.test(await txt(p, "#pos-rows")) && /Sold/.test(await txt(p, "#trade-rows")), [await txt(p, "#pos-rows"), await txt(p, "#trade-rows")]);
    const sum0 = await txt(p, "#psum"); say("they are in no total", !/\d+M|worth|made money|Best|Average/i.test(sum0) && /none counted yet/i.test(sum0), sum0);
    await to(p, "Zenith"); say("in Zenith just the same", (await txt(p, "#pos-world")) === ask && (await txt(p, "#psum")) === sum0, await txt(p, "#psum"));
    await p.evaluate(() => document.getElementById("pf-sell").click()); await p.fill("#pos-item", A); say("the form says why a sale won't count yet", /The buy has no world saved/.test(await txt(p, "#pf-hint")), await txt(p, "#pf-hint"));
    await log(p, "sell", A, 1, "9m"); say("a new sale takes nothing from them", /The buy has no world saved/.test(await txt(p, "#trade-rows")) && (await saved(p, "fm-pos"))[0].q === 2 && /^Steely Throwing Knives .*2 10M World not saved/.test(await txt(p, "#pos-rows")), await txt(p, "#trade-rows"));
    say("switching, logging and reloading leave them exactly as they were", (await raw()) === J(old), await raw());
    await p.reload(); await ready(p, "Zenith"); say("also after a reload", (await raw()) === J(old), await raw());
    await press(p, "#pos-world button", "Zenith"); t = await saved(p, "fm-trades");
    say("the player says Zenith: now they are Zenith's, nothing else changed", t.length === 3 && t.every((x) => x.w === "Zenith") && J(t.slice(0, 2).map((x) => { const o = Object.assign({}, x); delete o.w; return o; })) === J(old), t);
    say("and are added up: +5M and -1M", /\+4M/.test(await txt(p, "#psum")) && /1 of 2 sales/.test(await txt(p, "#psum")), await txt(p, "#psum"));
    say("it can be taken back", (await txt(p, "#pos-world")) === "2 trades marked as Zenith. Undo" && await p.evaluate(() => document.activeElement.textContent === "Undo"), await txt(p, "#pos-world"));
    await press(p, "#pos-world button", "Undo"); say("Undo leaves them as they were saved, and asks again", (await raw()) === J(old) && (await txt(p, "#pos-world")) === ask, await raw());
    say("no script errors with older trades", !p.errs.length, p.errs); await p.context().close();
    p = await open({ "fm-pos": J([{ i: A, q: 2, paid: 9000000, t: 1.79e12 }]) }); t = await saved(p, "fm-trades");
    say("a positions list from before trades were kept has no world either", t.length === 1 && !("w" in t[0]) && /^1 trade has no world saved, so it isn't/.test(await txt(p, "#pos-world")), t); await p.context().close();

    // ---- price alerts
    p = await open(); await p.evaluate((n) => { localStorage.setItem("fm-watch", JSON.stringify({ [n]: { t: 1.79e12, under: 900000000, underT: "900m" } })); }, A); await p.reload(); await ready(p, "Windia");
    const list = (p, s, u) => p.evaluate(([n, s, u]) => { fmD().byName[n].buy.push({ u, s, t: Date.now(), n: 1, q: 1 }); document.getElementById("tab-sell").click(); document.getElementById("tab-pos").click(); }, [A, s, u]), notes = () => p.evaluate(() => window.__n.slice()), clear = () => p.evaluate(() => { window.__n = []; });
    const entry = async () => (await saved(p, "fm-watch"))[A], box = () => txt(p, "#watch-rows");
    say("an alert from before says it counts in both worlds", /Both worlds/.test(await box()), await box());
    await p.waitForFunction(() => window.__n.length, null, { timeout: 6000 }).catch(() => 0); await clear();   // the notice for the world it opened in can come a little later
    await to(p, "Zenith"); await p.waitForTimeout(2500); const moved = await p.evaluate(() => document.title);
    say("switching worlds gives no notice for what is already up", (await notes()).length === 0 && !/Under your price/.test(moved), [await notes(), moved]);
    await list(p, "Madeupshop", 1000000); let n = await notes();
    say("a new one in Zenith does, and names Zenith", n.length === 1 && /under your price in Zenith \| Madeupshop has it for 1,000,000/.test(n[0]), n);
    say("the older alert is left as it was", J(await entry()) === J({ t: 1.79e12, under: 900000000, underT: "900m" }), await entry());
    await p.fill("#watch-rows .under-in", "800m"); await p.evaluate(() => document.querySelector("#watch-rows .under-in").dispatchEvent(new Event("change", { bubbles: true }))); await p.waitForTimeout(300);
    say("an alert set now keeps its world", (await entry()).uw === "Zenith:800000000" && /Zenith only/.test(await box()), [await entry(), await box()]);
    await to(p, "Windia"); await clear(); await list(p, "Othershop", 1000000);
    say("it doesn't count in Windia", (await notes()).length === 0 && /Zenith only/.test(await box()), [await notes(), await box()]);
    await to(p, "Zenith"); await clear(); await list(p, "Thirdshop", 1000000); n = await notes(); say("and still does in Zenith", n.length === 1 && /in Zenith/.test(n[0]), n);
    // a tab still open with the page from before changes the price and knows nothing of worlds
    await p.evaluate((n) => { const w = JSON.parse(localStorage.getItem("fm-watch")); w[n].under = 700000000; w[n].underT = "700m"; localStorage.setItem("fm-watch", JSON.stringify(w)); }, A); await p.reload(); await ready(p, "Zenith");
    say("a price changed by an older open tab has no world", /Both worlds/.test(await box()), await box());
    await p.fill("#watch-rows .under-in", ""); await p.evaluate(() => document.querySelector("#watch-rows .under-in").dispatchEvent(new Event("change", { bubbles: true }))); await p.waitForTimeout(300);
    say("clearing it leaves nothing behind", J(Object.keys(await entry())) === '["t"]' && !/only|Both worlds/.test(await box()), await entry());
    say("no script errors with alerts", !p.errs.length, p.errs); await p.context().close();

    // ---- "moved more than 15% in a day"
    p = await open({ "fm-watch": J({ [A]: { t: 1.79e12 } }) }); const move = (p) => p.evaluate((n) => { fmD().byName[n].mv = [0.5, 0.5, 0.5]; document.getElementById("tab-sell").click(); document.getElementById("tab-pos").click(); }, A), up = (p) => p.evaluate(() => !document.getElementById("walert").hidden && document.getElementById("walert-list").innerText.includes("Steely"));
    await move(p); const m0 = await up(p); await p.evaluate(() => document.getElementById("walert-x").click()); await move(p); const m1 = await up(p); await to(p, "Zenith"); await move(p); const m2 = await up(p);
    say("a move cleared in Windia is cleared there, and still told in Zenith", m0 && !m1 && m2, [m0, m1, m2]); await p.context().close();
    // a trade logged in Zenith in another tab: this one, in Windia, takes it in and doesn't count it as held here
    p = await open(); const p2 = await p.context().newPage(); p2.setDefaultTimeout(15000); await p2.goto("https://maplefm.gg/#positions"); await ready(p2, "Windia"); await to(p2, "Zenith"); await log(p2, "buy", A, 1, "7m"); await p.bringToFront(); await p.waitForTimeout(800);
    await move(p); const m3 = await up(p), other = await txt(p, "#pos-world"); await to(p, "Zenith"); await move(p);
    say("a trade from another tab counts as held in its own world only", other === "1 trade is in Zenith." && !m3 && await up(p), [other, m3, await up(p)]); await p.context().close();
  }
  await site.browser.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.stack); process.exit(1); });
