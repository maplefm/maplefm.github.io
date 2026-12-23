// The item card popup opens in the right world (Dec 22 2026): the pressed link's (?w=), else the page's, else the saved
// one. Closing it forgets the link's world, and the address it leaves (?open=) shows a friend the same world. The card
// itself is a stand-in here, so nothing is asked of the live site: what counts is the world it is opened with.
//   NODE_PATH=$(npm root -g) node tests/quickcard-world.cjs
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
const LINKS = { plain: "/#item=Work%20Gloves", zenith: "/?w=zenith#item=Work%20Gloves", windia: "/?w=windia#item=Work%20Gloves", pageZenith: "/item/work-gloves/?w=zenith", pagePlain: "/item/work-gloves/" };
const PAGE = `<!doctype html><html><head></head><body>${Object.entries(LINKS).map(([k, h]) => `<p><a id="${k}" href="${h}">${k}</a></p>`).join("")}<script src="/assets/quickcard.js"></script></body></html>`;
const CARD = `<!doctype html><script>parent.postMessage({fmcard:1,ready:1},location.origin)</script>`;
(async () => {
  const b = await pw.chromium.launch(), errs = [];
  const visit = async (saved, url) => {
    const c = await b.newContext(), asked = [];
    await c.route("**/*", (r) => { const u = new URL(r.request().url());
      if (u.hostname === "api.maplefm.gg") { asked.push(u.searchParams.get("w") || "windia"); return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }); }
      if (u.searchParams.get("card")) return r.fulfill({ status: 200, contentType: "text/html", body: CARD });
      if (u.pathname === "/t/") return r.fulfill({ status: 200, contentType: "text/html", body: PAGE });
      const f = path.join(ROOT, u.pathname, path.extname(u.pathname) ? "" : "index.html");
      return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: /\.js$/.test(f) ? "text/javascript" : "text/html", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
    await c.addInitScript((w) => { try { if (w) localStorage.setItem("fm-world", w); } catch (e) {} }, saved);
    const p = await c.newPage(); p.on("pageerror", (e) => errs.push(e.message)); await p.goto("https://maplefm.gg" + url); p.asked = asked; return p;
  };
  // the world the card on screen was opened with, and the one its prices were asked for; "" = no card open
  const card = async (p) => { await p.waitForFunction(() => document.querySelector("dialog.qc.on[open]"), null, { timeout: 8000 }).catch(() => {});
    const u = await p.evaluate(() => { const d = document.querySelector("dialog.qc[open]"), f = d && d.querySelector("iframe"); return f ? f.getAttribute("data-u") : ""; });
    return u ? { card: new URLSearchParams(u.split("#")[0].slice(1)).get("w") || "saved", prices: p.asked[p.asked.length - 1] } : { card: "" }; };
  const is = (g, w, saved) => (g.card === w || (g.card === "saved" && w === (saved || "Windia").toLowerCase())) && g.prices === w;
  for (const saved of ["", "Windia", "Zenith"]) {
    const home = (saved || "Windia").toLowerCase(), n = (saved || "no world") + " picked";
    const p = await visit(saved, "/t/"); let g;
    for (const [id, want] of [["zenith", "zenith"], ["plain", home], ["windia", "windia"], ["pagePlain", home], ["pageZenith", "zenith"], ["plain", home]]) {
      p.asked.length = 0; await p.mouse.move(600, 600); await p.evaluate((i) => document.getElementById(i).click(), id); g = await card(p);
      // prices already asked for (kept 25 seconds) are not asked for again
      ok(`${n}: the ${id} link opens the ${want} card`, is({ card: g.card, prices: g.prices || want }, want, saved), g);
      const url = p.url(); ok(`${n}: ${id}: the address names the item and the world`, /[?&]open=Work/.test(url) && url.includes("openw=" + want), url);
      if (id === "zenith" || id === "windia") for (const theirs of ["", "Windia", "Zenith"]) {
        const q = await visit(theirs, url.slice("https://maplefm.gg".length)); const f = await card(q); ok(`${n}: ${id}: that address shows a friend with ${theirs || "no world"} the ${want} card`, is(f, want, theirs), f); await q.context().close(); }
      if (id === "zenith") { await p.goBack(); await p.waitForTimeout(150); ok(`${n}: Back closes it`, (await p.evaluate(() => !document.querySelector("dialog.qc[open]"))) && !/open/.test(p.url()), p.url());
        await p.goForward(); g = await card(p); ok(`${n}: Forward opens the ${want} card again`, g.card === want, g); }
      await p.keyboard.press("Escape"); await p.waitForFunction(() => !document.querySelector("dialog.qc[open]"), null, { timeout: 5000 }).catch(() => {}); await p.waitForTimeout(100);
      ok(`${n}: ${id}: closed, the address is the page's own`, !/open/.test(p.url()), p.url());
    }
    // resting the mouse on a link starts its card: moving on to another link must not keep the first one's world
    await p.hover("#zenith"); await p.waitForTimeout(250); await p.click("#plain"); g = await card(p); ok(`${n}: mouse over the zenith link, then a click on the plain one: the ${home} card`, g.card === home || g.card === "saved", g);
    await p.context().close();
  }
  ok("no script errors", !errs.length, errs);
  await b.close(); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
