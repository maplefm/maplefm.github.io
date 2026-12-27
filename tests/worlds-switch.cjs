// Windia and Zenith switch in the page with no reload, in both directions, every time, each showing its own prices
// (speed plan, Nov 28 2026). Zenith's server board is made here the way the pump makes it: this checkout's page built
// from Zenith's live scans, then fmSnap(). Serves this checkout on maplefm.gg; nothing is posted.
// Run: NODE_PATH=$(npm root -g) node tests/worlds-switch.cjs [chromium|webkit] [desktop|phone]   (exit 1 on any failure)
const pw = require("playwright"), ENGINE = pw[process.argv[2] || "chromium"], PHONE = process.argv[3] === "phone";
const fs = require("fs"), R = require("path").join(__dirname, "..") + "/";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css|sitesearch\.js|advsearch\.js|hscroll\.js|kofigoal\.js)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(R + f) }); });
const quiet = async (ctx) => { await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' })); };
(async () => {
  const b = await ENGINE.launch();
  // 1. Zenith's board, as the pump builds it
  const c0 = await b.newContext(); await quiet(c0); await local(c0); await c0.route(/api\.maplefm\.gg\/data\/snap/, (r) => r.fulfill({ status: 404, body: "" }));
  const p0 = await c0.newPage(); await p0.goto("https://maplefm.gg/?w=zenith", { waitUntil: "load" });
  await p0.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 20, null, { timeout: 180000 }); await p0.waitForTimeout(2000);
  const zs = await p0.evaluate(() => window.fmSnap()); const zat = JSON.parse(zs).at; let zat2 = 0; await c0.close();
  ok("Zenith board built", zs.length > 1000, zs.length + " bytes");
  // 2. the site with both boards
  const ctx = await b.newContext(PHONE ? Object.assign({}, pw.devices["iPhone 13"]) : { viewport: { width: 1440, height: 900 } }); await quiet(ctx); await local(ctx);
  await ctx.route(/api\.maplefm\.gg\/data\/snap(-status)?\?w=zenith/, (r) => r.request().url().includes("status") ? r.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify({ at: zat, ok: true }) }) : r.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: zs }));
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "load" });
  await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: 180000 }); await p.waitForTimeout(8000);
  // when the page asks the server for news, against the last switch (Dec 24 2026: asking in the switch itself held up the next tap)
  await p.evaluate(() => { window.__same = 1; window.__sw = 0; window.__ask = []; const f = window.fetch; window.fetch = function (u) { const m = /\/data\/(snap-status|fast)/.exec(String(u && u.url || u)); if (m && window.__sw) window.__ask.push([m[1], /world=zenith|w=zenith/.test(String(u && u.url || u)) ? "Zenith" : "Windia", Math.round(performance.now() - window.__sw)]); return f.apply(this, arguments); }; document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("#worldsw")) { window.__sw = performance.now(); window.__ask = []; } }, true); });
  const typ = () => p.evaluate(() => { const D = window.fmD(); return { n: D.list.length, at: D.snapAt, alt: document.body.classList.contains("altworld") }; });
  const win0 = await typ(); const times = [];
  for (let k = 0; k < 3; k++) for (const w of ["Zenith", "Windia"]) {
    const btn = p.locator('#worldsw button[data-world="' + w + '"]'); const t = Date.now();
    if (PHONE) await btn.tap(); else await btn.click();
    await p.waitForFunction((w) => { const s = document.querySelector('#worldsw button[data-world="' + w + '"]'); return s && s.getAttribute("aria-pressed") === "true" && (w === "Zenith") === document.body.classList.contains("altworld") && document.querySelectorAll("#rows tr[data-item]").length > 5; }, w, { timeout: 60000, polling: 16 }).catch(() => null);
    times.push([w, Date.now() - t]); const now = await typ();
    if (w === "Zenith") ok("switch " + (k + 1) + " to Zenith shows Zenith's board", now.alt && now.at === zat && /w=zenith/.test(p.url()), JSON.stringify(now) + " " + p.url());
    else ok("switch " + (k + 1) + " back to Windia shows Windia's board", !now.alt && now.at === win0.at && !/w=zenith/.test(p.url()), JSON.stringify(now) + " " + p.url());
  }
  // the news still comes, a second after the switch: a newer Zenith board that is waiting on the server gets on the page
  zat2 = zat + 1000; const zs2 = zs.replace(/"at":\d+/, '"at":' + zat2); if (JSON.parse(zs2).at !== zat2) throw new Error("the newer board has no new stamp");
  await ctx.route(/api\.maplefm\.gg\/data\/snap(-status)?\?w=zenith/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: r.request().url().includes("status") ? JSON.stringify({ at: zat2 + 500, board: zat2, ok: true }) : zs2 }));
  const last = p.locator('#worldsw button[data-world="Zenith"]'); if (PHONE) await last.tap(); else await last.click();
  await p.waitForFunction((at) => window.fmD().snapAt === at, zat2, { timeout: 30000 }).catch(() => null); const now2 = await typ(), ask = await p.evaluate(() => window.__ask);
  ok("a newer board and new listings are asked for after the switch, not in it", ["snap-status", "fast"].every((k) => ask.some((x) => x[0] === k && x[1] === "Zenith")) && ask.every((x) => x[2] >= 900), JSON.stringify(ask));
  ok("the newer board gets on the page", now2.alt && now2.at === zat2, JSON.stringify(now2) + " newer " + zat2);
  ok("no page reload while switching", await p.evaluate(() => window.__same === 1));
  ok("every switch shows its board within a second here", times.every((x) => x[1] < 1000), JSON.stringify(times));
  ok("no script errors", !errs.length, errs.slice(0, 2).join("; "));
  console.log(log.join("\n")); await b.close(); process.exit(log.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message); process.exit(1); });
