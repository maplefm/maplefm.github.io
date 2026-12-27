// Another world pressed and, while it is still on its way, the first one again: the last press counts (Dec 27 2026). The
// second press used to do nothing, and the other world opened all the same.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/world-press.cjs [chromium|webkit|firefox]
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x).slice(0, 300))); if (!c) bad++; };
const TYPE = { js: "application/javascript", css: "text/css", png: "image/png" }, wait = (ms) => new Promise((f) => setTimeout(f, ms));
(async () => {
  const b = require("./fixture.cjs").attach(await pw[process.argv[2] || "chromium"].launch());
  // hold: which request waits, and until when (a promise)
  const visit = async (hold) => {
    const c = await b.newContext({ viewport: { width: 1366, height: 768 } }), p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) p.errs.push(e.message); });
    await c.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, async (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname); if (u.pathname === "/" && hold.page && /zenith/i.test(u.search)) await hold.page; return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "text/html", body: fs.readFileSync(f) }).catch(() => {}) : r.fallback(); });
    await p.route(/api\.maplefm\.gg\/data\/snap(\?|$)/, async (r) => { const z = /zenith/i.test(r.request().url()); if (z ? hold.zenith : hold.windia) await (z ? hold.zenith : hold.windia); return r.fallback().catch(() => {}); });
    await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); return p;
  };
  const press = (p, w) => p.evaluate((w) => { document.querySelector('#worldsw button[data-world="' + w + '"]').click(); }, w);
  const at = (p) => p.evaluate(() => ({ alt: document.body.classList.contains("altworld"), on: [...document.querySelectorAll("#worldsw button[data-world]")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.world).join(), url: location.search, kept: localStorage.getItem("fm-world"), same: !!window.__same }));
  const windia = (s) => !s.alt && s.on === "Windia" && !/zenith/i.test(s.url) && (s.kept || "Windia") === "Windia";
  // 1. before this world's board is in: the page itself is on its way to the other world
  let free, p = await visit({ windia: new Promise(() => {}), page: new Promise((f) => { free = f; }) }); await p.waitForFunction(() => window.FM_T0, null, { timeout: 60000 });
  // both presses are set in one go: the test tool itself waits once a page is on its way
  await p.evaluate(() => { [["Zenith", 50], ["Windia", 400]].forEach((x) => setTimeout(() => document.querySelector('#worldsw button[data-world="' + x[0] + '"]').click(), x[1])); });
  await wait(1500); free(); await wait(4000); let s = await at(p);
  ok("before the prices are in: Zenith, then Windia again, stays Windia", windia(s), s); ok("no script errors", !p.errs.length, p.errs); await p.context().close();
  // 2. the board is in, the other world's is still being fetched
  p = await visit({ zenith: new Promise((f) => { free = f; }) }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: 60000 }); await p.waitForTimeout(500);
  const pill = () => p.evaluate(() => [...document.querySelectorAll(".livepill, #live, #livepill")].map((e) => e.className + e.textContent.replace(/\d+/g, "n")).join("|")), was = await pill();
  await p.evaluate(() => { window.__same = 1; }); await press(p, "Zenith"); await wait(300); const mid = await pill(); await press(p, "Windia"); await wait(100); const back = await pill(); free(); await wait(3000); s = await at(p);
  ok("while Zenith's prices are fetched: Windia again stays Windia, in the same page", windia(s) && s.same, s); ok("and the sign for live prices is as before", was !== "" && was !== mid && back === was, [was, mid, back]);
  ok("no script errors", !p.errs.length, p.errs); await p.context().close();
  // 3. and the other way about, also with a button pressed twice: the last press counts
  for (const row of [["Zenith", "Windia", "Zenith"], ["Zenith", "Zenith"]]) {
    p = await visit({ zenith: new Promise((f) => { free = f; }) }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: 60000 }); await p.waitForTimeout(500);
    for (const w of row) { await press(p, w); await wait(100); } free(); await p.waitForFunction(() => document.body.classList.contains("altworld"), null, { timeout: 15000 }).catch(() => {}); s = await at(p);
    ok(row.join(", ") + " ends in Zenith", s.alt && s.on === "Zenith", s); ok("no script errors", !p.errs.length, p.errs); await p.context().close();
  }
  await b.close(); console.log(bad ? "\n" + bad + " FAILED" : "\nall passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL the test itself broke | " + e.message); process.exit(1); });
