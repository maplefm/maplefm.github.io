// The yellow note above the price board (Dec 22 2026). It is only for a link that opens a world other than yours. A world
// you picked yourself never gets it (it used to stay over Zenith for good), × closes it for the visit, and Windia can
// always be reached with the Server switch, on a phone too, at the top and with the note gone.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/world-note-ux.cjs [chromium|webkit] [phone|desktop]
const pw = require("playwright"), fs = require("fs"), path = require("path"), ENGINE = pw[process.argv[2] || "chromium"], PHONE = (process.argv[3] || "desktop") === "phone";
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
(async () => {
  const b = require("./fixture.cjs").attach(await ENGINE.launch());
  const visit = async (world, noStore) => {
    const c = await b.newContext(PHONE ? pw.devices["iPhone 13"] : { viewport: { width: 1280, height: 900 } });
    await c.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: /js$/.test(f) ? "application/javascript" : /css$/.test(f) ? "text/css" : /png$/.test(f) ? "image/png" : "text/html", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
    if (noStore) await c.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error("full"); }; });
    else if (world) await c.addInitScript((w) => { try { if (!localStorage.getItem("fm-world")) localStorage.setItem("fm-world", w); } catch (e) {} }, world);
    // left out: Chromium's own page fade, cut short when the test loads the page again at once
    const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) p.errs.push(e.message); }); return p;
  };
  const ready = (p, w) => p.waitForFunction((w) => document.querySelectorAll("#rows tr[data-item]").length > 5 && document.querySelector('#worldsw [aria-pressed="true"]').dataset.world === w, w, { timeout: 60000 });
  const go = async (p, url, w) => { await p.goto("https://maplefm.gg" + url); await ready(p, w); await p.waitForTimeout(600); };
  const see = (p) => p.evaluate(() => { const n = document.getElementById("worldnote"), s = document.getElementById("worldsw").getBoundingClientRect(); return { note: n.getClientRects().length ? n.innerText.replace(/\s+/g, " ").trim() : "", world: document.querySelector('#worldsw [aria-pressed="true"]').dataset.world, sw: s.width > 0 && s.top >= 0 && s.bottom <= innerHeight, tall: Math.min(...[...document.querySelectorAll("#worldsw button")].map((x) => x.getBoundingClientRect().height)), saved: localStorage.getItem("fm-world"), wide: document.documentElement.scrollWidth - innerWidth }; });
  const tap = (p, q) => PHONE ? p.tap(q) : p.click(q);
  let p = await visit("Windia"), s;
  await go(p, "/", "Windia"); s = await see(p); ok("Windia: no note", !s.note, s);
  await tap(p, '#worldsw [data-world="Zenith"]'); await ready(p, "Zenith"); await p.waitForTimeout(600);
  s = await see(p); ok("Zenith picked with the switch: no note", !s.note && s.saved === "Zenith", s);
  ok("the switch is on screen, so Windia is one tap away", s.sw && s.tall >= (PHONE ? 36 : 28), s);
  await p.reload(); await ready(p, "Zenith"); await p.waitForTimeout(600); s = await see(p); ok("loading the page again: still no note", !s.note, s);
  await go(p, "/", "Zenith"); s = await see(p); ok("next visit: still no note", !s.note, s);
  await tap(p, '#worldsw [data-world="Windia"]'); await ready(p, "Windia"); await p.waitForTimeout(600); s = await see(p); ok("the switch brings Windia back, no note", s.world === "Windia" && !s.note && s.saved === "Windia", s);
  await p.context().close();
  for (const [mine, link] of [["Windia", "Zenith"], ["Zenith", "Windia"], ["", "Zenith"]]) {
    p = await visit(mine); const home = mine || "Windia", n = (mine || "nothing") + " picked, a " + link + " link";
    await go(p, "/?w=" + link.toLowerCase(), link); s = await see(p);
    ok(n + ": the note says so", s.note.startsWith("Showing " + link + " From the link you opened. Your board stays on " + home + ".") && s.note.includes("Back to " + home) && (s.saved || "Windia") === home, s);
    ok(n + ": fits the screen", s.wide <= 0, s);
    const x = await p.evaluate(() => { const r = document.getElementById("worldnotex").getBoundingClientRect(); return [r.width, r.height]; }); ok(n + ": × is easy to hit", Math.min(...x) >= 36, x);
    await tap(p, "#worldnotex"); s = await see(p); ok(n + ": × closes it and stays on " + link, !s.note && s.world === link && (s.saved || "Windia") === home, s);
    await p.reload(); await ready(p, link); await p.waitForTimeout(600); s = await see(p); ok(n + ": closed stays closed when the page loads again", !s.note, s);
    await p.evaluate(() => sessionStorage.clear()); await p.reload(); await ready(p, link); await p.waitForTimeout(600);
    await tap(p, "#worldback"); await ready(p, home); await p.waitForTimeout(600); s = await see(p); ok(n + ": Back to " + home + " works", s.world === home && !s.note, s);
    ok(n + ": no script errors", !p.errs.length, p.errs); await p.context().close();
  }
  p = await visit("", true); await go(p, "/", "Windia"); await tap(p, '#worldsw [data-world="Zenith"]'); await ready(p, "Zenith"); await p.waitForTimeout(600);
  s = await see(p); ok("a browser that keeps nothing: Zenith picked, no note", !s.note, s); await p.context().close();
  await b.close(); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
