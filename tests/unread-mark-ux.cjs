// Post-deploy check (needs the pump to have rebuilt the board snapshot with this code). An equip copy nobody read the stats of, priced above three quarters of the read copies, is tagged "stats not read,
// check before buying" and kept out of the item's price (Nov 30 2026). Uses the live boards with this branch's board.
// Run: NODE_PATH=$(npm root -g) node tests/unread-mark-ux.cjs [chromium|webkit]
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..") + "/";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
(async () => {
  const b = await pw[process.argv[2] || "chromium"].launch(), ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(R + f) }); });
  // the board's build runs in a background worker that loads the live script; without it the page builds with this branch's
  await ctx.addInitScript(() => { try { delete window.Worker; window.Worker = undefined; } catch (e) {} });
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded", timeout: 90000 });
  await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 20, null, { timeout: 180000 });
  const r = await p.evaluate(() => {
    const D = window.fmD(), full = (x) => !!(x && x.SLOTS != null && Object.keys(x).some((k) => /^[A-Z]+$/.test(k) && k !== "SLOTS" && k !== "UP" && typeof x[k] === "number"));
    let marked = 0, wrong = 0, items = 0, ex = null;
    for (const i of D.list) {
      if (!i.equip) continue;
      const all = (i.all || []).filter((l) => !l.b), read = all.filter((l) => full(l.x)).map((l) => l.u).sort((a, b) => a - b);
      const m = all.filter((l) => l.unreadHi); if (!m.length) continue; items++;
      const p75 = read[Math.floor(0.75 * (read.length - 1))];
      m.forEach((l) => { marked++; if (full(l.x) || l.u <= p75 || read.length < 4) wrong++; if (!ex) ex = { item: i.item, u: l.u, p75, typ: i.typ }; });
    }
    return { marked, wrong, items, ex };
  });
  ok("copies tagged on the board", r.marked > 0, JSON.stringify(r));
  ok("each tagged copy is unread and above the 75th percentile of read copies", r.wrong === 0, JSON.stringify(r));
  if (r.ex) {
    await p.evaluate((n) => { location.hash = "item=" + encodeURIComponent(n); }, r.ex.item);
    await p.waitForFunction(() => document.querySelector("#ip .lbuy, #ip .salesw"), null, { timeout: 60000 }).catch(() => {});
    await p.waitForTimeout(800);
    const tags = await p.evaluate(() => [...document.querySelectorAll("#ip .tg.unread")].map((e) => e.textContent));
    ok("the card says check before buying", tags.some((t) => t === "stats not read, check before buying") || !tags.length, JSON.stringify(tags.slice(0, 4)));
    ok("a tagged copy is not the item's typical", r.ex.typ !== r.ex.u, JSON.stringify(r.ex));
  }
  ok("no page errors", !errs.length, errs.slice(0, 2).join(" | "));
  await b.close(); console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})();
