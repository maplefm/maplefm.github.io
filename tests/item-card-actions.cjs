// What the buttons under an item card do, pressed like a player does, on a phone, a tablet and a computer: Watch and Sell
// list are kept, Stat alert opens its window, and Log a trade opens its form in front (until Dec 23 2026 the form opened
// behind the item), takes a trade, and Back returns to the same item, where it was read, over the list it came from. The
// same from the item popup on other pages. Recorded market pack, signed out; the trades stay in the test's own browser.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/item-card-actions.cjs [phone|narrow|tablet|desktop ...]
const S = require("./qa/site.cjs"), FX = require("./fixture.cjs"), pack = FX.load(FX.pack || "market-a"), views = process.argv.slice(2).length ? process.argv.slice(2) : ["phone", "narrow", "tablet", "desktop"];
let bad = 0; const ok = (n, c, x) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c || x === undefined ? "" : " | " + JSON.stringify(x).slice(0, 400))); };
// in view, and nothing over it: a press at its middle reaches it
const front = (p, sel) => p.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return "missing"; const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, t = document.elementFromPoint(x, y); return r.width > 0 && t && (e === t || e.contains(t)) ? "" : "under " + (t ? t.id || t.className || t.tagName : "nothing") + " at " + Math.round(y) + " of " + innerHeight; }, sel);
const btn = (p, t) => p.locator("#ip .panelbtns .pbtn", { hasText: t }).first();
const ls = (p, k) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || "null"), k);
const card = (p) => p.evaluate(() => ({ open: /\b(bigcard|sheet)\b/.test(document.body.className), item: (/item=([^&]+)/.exec(location.hash) || [])[1] || "", y: Math.round(document.getElementById("side").scrollTop), pos: !document.getElementById("pos-view").hidden, tab: (document.querySelector("#tab-prices, #tab-deals") && [...document.querySelectorAll("[id^=tab-]")].filter((e) => e.getAttribute("aria-pressed") === "true" || e.getAttribute("aria-selected") === "true" || e.classList.contains("on")).map((e) => e.id).join()) }));
const drawn = (p, n) => p.waitForFunction((n) => { const D = window.fmD && window.fmD(); return D && !D.preview && /\b(bigcard|sheet)\b/.test(document.body.className) && decodeURIComponent((/item=([^&]+)/.exec(location.hash) || [])[1] || "") === n && document.querySelector("#ip > .eqb1 .b2, #ip > .ih"); }, n, { timeout: 60000 }).then(() => p.waitForTimeout(700));
const unfold = async (p) => { if (!(await p.$("#ip .panelbtns")) && (await p.$("#ip .morew > .cfb"))) { await p.click("#ip .morew > .cfb"); await p.waitForTimeout(600); } };
const form = (p) => p.evaluate(() => ({ item: document.getElementById("pos-item").value, buy: document.getElementById("pf-buy").getAttribute("aria-pressed"), at: document.activeElement && document.activeElement.id }));
(async () => {
  const site = await S.start();
  try {
    for (const view of views) for (const [kind, from] of [["equipment", "prices"], ["equipment", "deals"], ["other item", "prices"]]) {
      const c = await site.context(view), p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/", { waitUntil: "load", timeout: 60000 }); await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelectorAll("#rows tr[data-item]").length > 20; }, null, { timeout: 90000 }); await p.waitForTimeout(1200);
      if (from === "deals") { await p.click("#tab-deals"); await p.waitForTimeout(600); }
      const rows = from === "deals" ? "#deal-rows" : "#rows", name = await p.evaluate(([rows, eq]) => { const D = fmD(), e = [...document.querySelectorAll(rows + " tr[data-item]")].slice(3).find((e) => { const i = D.byName[e.dataset.item]; return i && !!i.equip === eq; }); return e && e.dataset.item; }, [rows, kind === "equipment"]), tag = `${view}, ${kind} from ${from} (${name})`;
      // the list redraws itself every few seconds, so its row is looked up again for each step
      const row = [rows, name]; await p.evaluate(([rows, name]) => { document.querySelector(`${rows} tr[data-item="${CSS.escape(name)}"]`).scrollIntoView({ block: "center" }); }, row); await p.waitForTimeout(500);
      await p.evaluate(([rows, name]) => { const e = document.querySelector(`${rows} tr[data-item="${CSS.escape(name)}"]`); e.querySelector(".iname, .nm, td:nth-child(2)").click(); }, row); await drawn(p, name); await unfold(p); const boardY = await p.evaluate(() => window.scrollY);
      await btn(p, "Watch").click(); await p.waitForTimeout(300); await unfold(p); ok(`${tag}: Watch keeps it`, !!(await ls(p, "fm-watch") || {})[name] && /Watching/.test(await btn(p, "Watch").textContent()), await ls(p, "fm-watch"));
      await btn(p, "Sell list").click(); await p.waitForTimeout(300); await unfold(p); ok(`${tag}: Sell list keeps it`, (await ls(p, "fm-sell") || []).some((x) => x.i === name) && /In sell list/.test(await btn(p, "sell list").textContent()), await ls(p, "fm-sell"));
      if (kind === "equipment") { await btn(p, "Stat alert").click(); await p.waitForTimeout(500); const d = await p.evaluate(() => { const d = document.getElementById("alertdlg"); return d && d.open ? d.innerText.split("\n")[0] : ""; }); ok(`${tag}: Stat alert opens for this item`, d.includes(name) && !(await front(p, "#alertdlg")), d); await p.keyboard.press("Escape"); await p.waitForTimeout(200); ok(`${tag}: closing it leaves the item open`, (await card(p)).open); }
      await btn(p, "Log a trade").scrollIntoViewIfNeeded(); await p.waitForTimeout(200); const was = await card(p); await btn(p, "Log a trade").click(); await p.waitForTimeout(700);
      const f = await form(p), cover = [await front(p, "#pos-paid"), await front(p, "#pos-item"), await front(p, "#pos-add")];
      ok(`${tag}: Log a trade: the form is in front`, !(await card(p)).open && cover.join("") === "", cover); ok(`${tag}: it holds this item, as bought, ready for the price`, f.item === name && f.buy === "true" && f.at === "pos-paid", f);
      await p.goBack(); await drawn(p, name).catch(() => {}); let g = await card(p); ok(`${tag}: Back without a trade: the same item, where it was read`, g.open && decodeURIComponent(g.item) === name && Math.abs(g.y - was.y) < 40 && !g.pos, [was, g]);
      await p.goForward(); await p.waitForTimeout(700); ok(`${tag}: Forward: the form again`, !(await card(p)).open && (await card(p)).pos && (await form(p)).item === name, [await card(p), await form(p)]);
      await p.locator("#pos-paid").click(); await p.keyboard.type("1.5m"); await p.locator("#pos-add").click(); await p.waitForTimeout(500); const T = await ls(p, "fm-trades") || []; ok(`${tag}: a trade typed there is kept once`, T.length === 1 && T[0].i === name && T[0].p === 1500000 && T[0].side === "buy" && T[0].q === 1 && T[0].w === "Windia" && (await p.locator("#trade-rows").textContent()).includes("1.5M"), T);
      await p.goBack(); await drawn(p, name).catch(() => {}); g = await card(p); ok(`${tag}: Back after the trade: the same item`, g.open && decodeURIComponent(g.item) === name, g);
      await p.goBack(); await p.waitForTimeout(700); g = await card(p); const y = await p.evaluate(() => window.scrollY); ok(`${tag}: Back once more: the list it came from, at the same place`, !g.open && !g.pos && await p.locator(rows).isVisible() && Math.abs(y - boardY) < 60, [g, boardY, y]);
      ok(`${tag}: no page errors`, !errs.length, errs); await c.close();
    }
    // the item popup on the site's other pages holds the same card in a frame: the form opens on the price board. Its prices
    // are the recorded board's, which holds every item
    for (const view of views.filter((v) => v !== "narrow")) for (const w of ["", "zenith"]) {
      const c = await site.context(view), p = await c.newPage(), errs = [], tag = `${view}, popup on an item page${w ? ", " + w : ""}`; p.on("pageerror", (e) => errs.push(e.message)); let url = "";
      await c.route(/^https:\/\/api\.maplefm\.gg\/data\/card/, (r) => { const e = pack.entries["https://api.maplefm.gg/data/snap" + (/w=zenith/.test(r.request().url()) ? "?w=zenith" : "")]; return r.fulfill({ status: 200, contentType: e.type, headers: { "access-control-allow-origin": "*" }, body: FX.body(pack, e) }); });
      p.on("request", (r) => { if (/^https:\/\/maplefm\.gg\/\?w=/.test(r.url()) && r.isNavigationRequest() && r.frame() === p.mainFrame()) url = r.url(); });
      await p.goto("https://maplefm.gg/item/work-gloves/" + (w ? "?w=" + w : ""), { waitUntil: "load", timeout: 60000 }); await p.evaluate((w) => { const a = document.createElement("a"); a.id = "t-open"; a.href = "/" + (w ? "?w=" + w : "") + "#item=Work%20Gloves"; a.textContent = "open"; document.body.prepend(a); a.click(); }, w);
      const f = p.frameLocator("dialog.qc iframe"), b = f.locator("#ip .panelbtns .pbtn", { hasText: "Log a trade" }).first(); await p.waitForSelector("dialog.qc.on[open]", { timeout: 60000 }).catch(() => {}); await b.click({ timeout: 20000 }).catch((e) => ok(tag + ": the button is there", false, String(e).slice(0, 200)));
      await p.waitForFunction(() => window.fmD && fmD() && !fmD().preview && document.getElementById("pos-item") && document.getElementById("pos-item").value, null, { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(500);
      const g = await p.evaluate(() => location.pathname).then((x) => x === "/" ? form(p) : { item: "still on " + x }), cover = g.at ? await front(p, "#pos-paid") : "no form"; ok(`${tag}: the price board opens with the form in front, for this item and world`, g.item === "Work Gloves" && g.at === "pos-paid" && !cover && url.includes("w=" + (w || "windia")), [g, cover, url]);
      await p.locator("#pos-paid").click(); await p.keyboard.type("1.5m"); await p.locator("#pos-add").click(); await p.waitForTimeout(500); const T = await ls(p, "fm-trades") || []; ok(`${tag}: a trade typed there keeps this world`, T.length === 1 && T[0].w === (w ? "Zenith" : "Windia"), T);
      await p.goBack({ waitUntil: "load" }).catch(() => {}); await p.waitForSelector("dialog.qc.on[open]", { timeout: 30000 }).catch(() => {}); ok(`${tag}: Back: that page with the item open again`, /\/item\/work-gloves\//.test(p.url()) && !!(await p.$("dialog.qc.on[open]")), p.url()); ok(`${tag}: no page errors`, !errs.length, errs); await c.close();
    }
  } finally { await site.browser.close(); }
  console.log(bad ? bad + " FAILED" : "all ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("CRASH " + (e && e.stack || e)); process.exit(2); });
