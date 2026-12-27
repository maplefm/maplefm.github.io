// The yellow note above the price board (Dec 22 2026). It is only for a link that opens a world other than yours. A world
// you picked yourself never gets it (it used to stay over Zenith for good), × closes it for the visit, and Windia can
// always be reached with the Server switch, on a phone too, at the top and with the note gone.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/world-note-ux.cjs [chromium|webkit] [phone|desktop]
const pw = require("playwright"), fs = require("fs"), path = require("path"), ENGINE = pw[process.argv[2] || "chromium"], PHONE = (process.argv[3] || "desktop") === "phone";
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
(async () => {
  const b = require("./fixture.cjs").attach(await ENGINE.launch());
  // noStore: nothing can be kept (a full or refused store); "full": the same, with Zenith kept from before.
  // held: the finished board waits for p.letIn(), so a tap on the other world always comes before it and the page loads again
  const visit = async (world, noStore, held) => {
    const c = await b.newContext(PHONE ? pw.devices["iPhone 13"] : { viewport: { width: 1280, height: 900 } });
    await c.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: /js$/.test(f) ? "application/javascript" : /css$/.test(f) ? "text/css" : /png$/.test(f) ? "image/png" : "text/html", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
    if (noStore) await c.addInitScript((was) => { if (was) try { localStorage.setItem("fm-world", was); } catch (e) {} Storage.prototype.setItem = () => { throw new Error("full"); }; }, world);
    else if (world) await c.addInitScript((w) => { try { if (!localStorage.getItem("fm-world")) localStorage.setItem("fm-world", w); } catch (e) {} }, world);
    // left out: Chromium's own page fade, cut short when the test loads the page again at once
    const p = await c.newPage(); p.errs = []; p.loads = 0; p.on("domcontentloaded", () => p.loads++);
    const gate = new Promise((f) => { p.letIn = f; });
    if (held) await p.route(/\/data\/snap(\?|$)/, async (r) => { await gate; await r.fallback().catch(() => {}); });
    p.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) p.errs.push(e.message); }); return p;
  };
  const ready = (p, w, ms) => p.waitForFunction((w) => document.querySelectorAll("#rows tr[data-item]").length > 5 && document.querySelector('#worldsw [aria-pressed="true"]').dataset.world === w, w, { timeout: ms || 60000 });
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
    if (PHONE) {   // an open folding phone: the × stays at the right end, not alone on a line of its own (seen live, Dec 26 2026)
      const was = p.viewportSize(); await p.setViewportSize({ width: 669, height: 867 }); await p.waitForTimeout(200);
      const g = await p.evaluate(() => { const n = document.getElementById("worldnote").getBoundingClientRect(), r = document.getElementById("worldnotex").getBoundingClientRect(); return [Math.round(n.right - r.right), Math.round(r.top - n.top)]; }); ok(n + ": on an open folding phone the × is at the note's top right", g[0] < 24 && g[1] < 24, g); await p.setViewportSize(was); }
    await tap(p, "#worldnotex"); s = await see(p); ok(n + ": × closes it and stays on " + link, !s.note && s.world === link && (s.saved || "Windia") === home, s);
    await p.reload(); await ready(p, link); await p.waitForTimeout(600); s = await see(p); ok(n + ": closed stays closed when the page loads again", !s.note, s);
    await p.evaluate(() => sessionStorage.clear()); await p.reload(); await ready(p, link); await p.waitForTimeout(600);
    await tap(p, "#worldback"); await ready(p, home); await p.waitForTimeout(600); s = await see(p); ok(n + ": Back to " + home + " works", s.world === home && !s.note, s);
    ok(n + ": no script errors", !p.errs.length, p.errs); await p.context().close();
  }
  p = await visit("", true); await go(p, "/", "Windia"); await tap(p, '#worldsw [data-world="Zenith"]'); await ready(p, "Zenith"); await p.waitForTimeout(600);
  s = await see(p); ok("a browser that keeps nothing: Zenith picked, no note", !s.note, s); await p.context().close();
  // the same tap before the finished board is in: the page loads again, and must still know the world was picked
  const top = (p) => p.evaluate(() => [...document.querySelectorAll("#rows tr[data-item]")].slice(0, 15).map((r) => [...r.cells].filter((c) => !c.matches(".col-trend,.col-vol")).map((c) => c.innerText).join(" ").replace(/\s+/g, " ").trim()));   // name, prices, change and sales; whether the last two columns fit beside them depends on the letters, not on the world
  const full = (p, w) => p.waitForFunction((w) => window.fmQA && document.querySelector('#worldsw [aria-pressed="true"]').dataset.world === w && !/Loading/.test(document.getElementById("livetxt").textContent), w, { timeout: 60000 });
  const want = {}; for (const w of ["Windia", "Zenith"]) { p = await visit(w); await go(p, "/?w=" + w.toLowerCase(), w); await full(p, w); await p.waitForTimeout(3000); want[w] = await top(p); await p.context().close(); }
  for (const [was, pick, name] of [["", "Zenith", "keeps nothing"], ["Zenith", "Windia", "can't save any more, Zenith saved before"]]) {
    p = await visit(was, true, true); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
    if (was) await p.waitForSelector('#worldsw [data-world="' + was + '"][aria-pressed="true"]'); else await ready(p, "Windia");   // Zenith has no first rows of its own: its list comes with the board
    const n0 = p.loads; await tap(p, '#worldsw [data-world="' + pick + '"]'); p.letIn();
    const n = "a browser that " + name + ", " + pick + " picked before the board is in: ";
    const there = await ready(p, pick, 30000).then(() => 1, () => 0); await p.waitForTimeout(600); s = await see(p);
    ok(n + "the page loaded again, on " + pick, there && p.loads === n0 + 1 && s.world === pick, [p.loads - n0, s.world]); ok(n + "no note", !s.note, s);
    ok(n + "the address is a plain link", /^\/(\?w=[a-z]+)?$/.test(await p.evaluate(() => location.pathname + location.search)), p.url());
    if (there) { await full(p, pick); await p.waitForTimeout(3000); } const got = there ? await top(p) : []; ok(n + pick + "'s own prices", got.length === 15 && got.join() === want[pick].join() && want.Windia.join() !== want.Zenith.join(), [got[0], want[pick][0]]);
    ok(n + "no script errors", !p.errs.length, p.errs); await p.context().close();
  }
  p = await visit("", true); await go(p, "/?w=zenith", "Zenith"); s = await see(p); ok("a browser that keeps nothing: a Zenith link still says so", s.note.startsWith("Showing Zenith From the link you opened."), s); await p.context().close();
  await b.close(); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
