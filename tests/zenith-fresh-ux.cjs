// Each world's board takes only its own fast-lane rows (Nov 29 2026): Windia's board never shows a Zenith row from
// /data/fast, and Zenith's board asks for ?world=zenith and shows only Zenith-labeled rows. Uses the live boards.
// Run: NODE_PATH=$(npm root -g) node tests/zenith-fresh-ux.cjs [chromium|webkit]
const pw = require("playwright"), ENGINE = pw[process.argv[2] || "chromium"];
const fs = require("fs"), R = require("path").join(__dirname, "..") + "/";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css|sitesearch\.js|advsearch\.js|hscroll\.js|kofigoal\.js)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(R + f) }); });
(async () => {
  const b = await ENGINE.launch(), ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await local(ctx);
  // the test rows are priced at twice the item's typical: the board drops anything over 1,000x typical as a placeholder
  let item = "Elixir", price = 99999999; const asked = [];
  await ctx.route(/api\.maplefm\.gg\/data\/fast/, (r) => {
    asked.push(r.request().url()); const t = Math.floor(Date.now() / 1000) - 20;
    const doc = { at: new Date().toISOString(), src: "watcher-shop", who: "Tester", inbox: "fast-test", rows: [{ s: "FreshWinShop", i: item, p: price, q: 1, t }, { s: "FreshZenShop", i: item, p: price, q: 1, t, w: "Zenith" }] };
    r.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify({ at: Date.now(), docs: [doc] }) });
  });
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "load" });
  await p.waitForFunction(() => window.fmD && window.fmD() && window.fmD().snap && window.fmD().list.length > 20, null, { timeout: 180000 });
  ({ item, price } = await p.evaluate(() => { const i = window.fmD().list.find((i) => i.typ > 1000 && Array.isArray(i.asks) && i.asks.length > 3) || {}; return { item: i.item, price: Math.round(i.typ * 2) }; }));
  await p.waitForFunction(() => window.FM_FRESH, null, { timeout: 60000 }).catch(() => null); await p.evaluate(() => { window.FM_FRESH = null; });
  await p.waitForFunction(() => window.FM_FRESH, null, { timeout: 60000 }).catch(() => null);
  const w = await p.evaluate((n) => JSON.stringify((window.fmD().byName[n].buy || []).map((x) => x.s)), item);
  ok("Windia's board takes its own fast row", /FreshWinShop/.test(w), item + " " + w.slice(0, 200));
  ok("Windia's board never takes the Zenith row", !/FreshZenShop/.test(w), w.slice(0, 200));
  ok("Windia asks for Windia's lane", asked.length > 0 && asked.every((u) => !/world=/.test(u)), asked.join(" "));
  await p.click('#worldsw button[data-world="Zenith"]');
  await p.waitForFunction(() => document.body.classList.contains("altworld") && window.fmD().snap, null, { timeout: 90000 });
  ({ item, price } = await p.evaluate(() => { const i = window.fmD().list.find((i) => i.typ > 1000 && Array.isArray(i.asks) && i.asks.length > 0) || {}; return { item: i.item, price: Math.round(i.typ * 2) }; }));
  asked.length = 0; await p.evaluate(() => { window.FM_FRESH = null; });
  await p.waitForFunction(() => window.FM_FRESH, null, { timeout: 60000 }).catch(() => null);
  const z = await p.evaluate((n) => JSON.stringify((window.fmD().byName[n].buy || []).map((x) => x.s)), item);
  ok("Zenith asks for Zenith's lane", asked.length > 0 && asked.every((u) => /world=zenith/.test(u)), asked.join(" "));
  ok("Zenith's board takes the Zenith row", /FreshZenShop/.test(z), item + " " + z.slice(0, 200));
  ok("Zenith's board never takes the Windia row", !/FreshWinShop/.test(z), z.slice(0, 200));
  ok("no script errors", !errs.length, errs.slice(0, 2).join("; "));
  console.log(log.join("\n")); await b.close(); process.exit(log.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message); process.exit(1); });
