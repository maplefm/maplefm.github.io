// The item card popup (assets/quickcard.js, Dec 4 2026), served from this checkout with the live Worker's item slice:
// a click on an item opens its live card over the page, the page under it doesn't move, Back and Escape close it,
// Ctrl+click still opens the item page in a new tab, and a shared ?open= link opens it on arrival.
//   node tests/quickcard-ux.cjs
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const TYPES = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", png: "image/png", svg: "image/svg+xml", webp: "image/webp", ico: "image/x-icon" };
const fails = []; let checks = 0;
const ok = (c, name) => { checks++; if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name); };
(async () => {
  const b = await chromium.launch();
  for (const [w, h, tag] of [[1280, 900, "desktop"], [390, 844, "phone"]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 700, isMobile: w < 700 });
    await ctx.route(/classicrank\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await ctx.route("https://maplefm.gg/**", (route) => {
      let f = decodeURIComponent(new URL(route.request().url()).pathname); if (f.endsWith("/")) f += "index.html";
      const p = path.join(ROOT, f);
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return route.fulfill({ status: 404, body: "nf" });
      return route.fulfill({ status: 200, contentType: TYPES[p.split(".").pop()] || "application/octet-stream", body: fs.readFileSync(p) });
    });
    const p = await ctx.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    const isOpen = () => p.evaluate(() => !!document.querySelector("dialog.qc[open]"));
    await p.goto("https://maplefm.gg/items/equipment/", { waitUntil: "load" });
    await p.waitForTimeout(1200);
    const L = p.locator('main a[href="/item/work-gloves/"]').filter({ visible: true }).first();
    await L.evaluate((e) => { const r = e.getBoundingClientRect(); window.scrollTo(0, Math.max(0, scrollY + r.top - 300)); });
    await p.waitForTimeout(300);
    const y0 = await p.evaluate(() => scrollY);
    const t0 = Date.now();
    await (w < 700 ? L.tap() : L.click());
    const on = await p.waitForFunction(() => document.querySelector("dialog.qc.on, dialog.qc.fail"), null, { timeout: 20000 }).then(() => true, () => false);
    const ms = Date.now() - t0;
    ok(on && (await p.evaluate(() => document.querySelector("dialog.qc").classList.contains("on"))), `${tag}: Work Gloves opens its live card over the page (${ms} ms)`);
    const fr = p.frames().find((f) => /[?&]card=1/.test(f.url()));
    // an equipment item draws the B1 card once its files arrive: wait for the item's name (up to 15 s)
    if (fr) await fr.waitForFunction(() => document.querySelector("#side .eqb1 .b2-hd h2, #side .ihead h3, #side .ih h3, #side .iname"), null, { timeout: 15000 }).catch(() => {});
    const title = fr ? await fr.evaluate(() => { const t = document.querySelector("#side .eqb1 .b2-hd h2, #side .ihead h3, #side .ih h3, #side h3, #side .iname"); return t ? t.textContent : document.querySelector("#side").innerText.slice(0, 200); }) : "";
    ok(/Work Gloves/.test(title), `${tag}: the card is for Work Gloves`);
    ok(/[?&]open=Work(\+|%20)Gloves/.test(p.url()), `${tag}: the address names the open item`);
    await p.goBack(); await p.waitForTimeout(500);
    ok(!(await isOpen()), `${tag}: Back closes it`);
    ok(!/open=/.test(p.url()) && /\/items\/equipment\/$/.test(p.url()), `${tag}: Back stays on the page`);
    ok(Math.abs((await p.evaluate(() => scrollY)) - y0) <= 1, `${tag}: the page under it didn't move`);
    await (w < 700 ? L.tap() : L.click());
    await p.waitForFunction(() => document.querySelector("dialog.qc.on"), null, { timeout: 20000 }).catch(() => {});
    if (w < 700) { const g = await p.locator(".qcgrab").boundingBox(); await p.mouse.move(g.x + g.width / 2, g.y + 8); await p.mouse.down(); await p.mouse.move(g.x + g.width / 2, g.y + 220, { steps: 6 }); await p.mouse.up(); }
    else await p.keyboard.press("Escape");
    await p.waitForTimeout(500);
    ok(!(await isOpen()) && Math.abs((await p.evaluate(() => scrollY)) - y0) <= 1, `${tag}: ${w < 700 ? "dragging the handle down" : "Escape"} closes it, page in place`);
    if (w >= 700) {
      const np = ctx.waitForEvent("page", { timeout: 6000 }).catch(() => null);
      await L.click({ modifiers: ["Control"] });
      const pg2 = await np; await p.waitForTimeout(300);
      ok(pg2 && /\/item\/work-gloves\/$/.test(pg2.url()) && !(await isOpen()), `${tag}: Ctrl+click opens the item page in a new tab, no popup`);
      if (pg2) await pg2.close();
      await p.goto("https://maplefm.gg/items/equipment/?open=Work%20Gloves", { waitUntil: "load" });
      ok(await p.waitForFunction(() => document.querySelector("dialog.qc.on"), null, { timeout: 20000 }).then(() => true, () => false), `${tag}: a shared ?open= link opens the card`);
    }
    ok(!errs.length, `${tag}: no script errors` + (errs.length ? ": " + errs[0] : ""));
    await ctx.close();
  }
  // One item after another (Dec 22 2026): on a page whose links are the board's own (/#item=Name, as on Market
  // Close), the second item's card never loaded. Its address differed only after the #, so the browser kept the old card.
  // Same when a card's own link opens a third item, on every page and on phones too.
  const A = "Red Potion", B = "Blue Potion", C = "Orange Potion", D = "White Potion";
  const PAGE = `<!doctype html><title>Made-up page</title><body style="margin:40px">${[A, B, C, D].map((n) => `<p style="margin:30px"><a href="/#item=${encodeURIComponent(n)}">${n}</a></p>`).join("")}<script src="/assets/quickcard.js"></script>`;
  await Promise.all([[1280, 900, "desktop"], [390, 844, "phone"]].map(async ([w, h, tag]) => {
    const phone = w < 700, ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone }), cards = []; let slow = 0;
    await ctx.route(/classicrank\.com|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await ctx.route("https://maplefm.gg/**", async (route) => {
      const u = new URL(route.request().url()); let f = decodeURIComponent(u.pathname);
      if (f === "/made-up/") return route.fulfill({ status: 200, contentType: "text/html", body: PAGE });
      if (f === "/" && u.searchParams.get("card")) { cards.push(u.search); if (slow) await new Promise((z) => setTimeout(z, slow)); }
      if (f.endsWith("/")) f += "index.html";
      const p = path.join(ROOT, f);
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return route.fulfill({ status: 404, body: "nf" });
      return route.fulfill({ status: 200, contentType: TYPES[p.split(".").pop()] || "application/octet-stream", body: fs.readFileSync(p) });
    });
    const p = await ctx.newPage(), errs = [];
    // the browser's fade between pages (nav.css) gives up when one card replaces another, and says so. Links that carry the
    // page name always did this; nothing on screen depends on it
    p.on("pageerror", (e) => { if (!/^Transition was (aborted|skipped)/.test(e.message)) errs.push(e.message); });
    await p.goto("https://maplefm.gg/made-up/", { waitUntil: "load" });
    // what a visitor sees, looked at every frame: a card shown under another item's name is a wrong price
    await p.evaluate(() => { window.WRONG = 0; const look = () => { const d = document.querySelector("dialog.qc.on[open]"), f = d && d.querySelector("iframe"); if (f) { let n = ""; try { n = f.contentDocument.querySelector("#ip").dataset.item || ""; } catch (e) {} if (n && n !== d.querySelector(".qcwait b").textContent) window.WRONG++; } requestAnimationFrame(look); }; look(); });
    const press = (n) => { const l = p.getByRole("link", { name: n, exact: true }); return (phone ? l.tap({ timeout: 5000 }) : l.click({ timeout: 5000 })).catch(() => {}); };   // what opened is judged by shows()
    const shows = (n) => p.waitForFunction((n) => { const d = document.querySelector("dialog.qc.on[open]"); try { return d && d.querySelector("iframe").contentDocument.querySelector("#ip").dataset.item === n; } catch (e) { return false; } }, n, { timeout: 11000 }).then(() => true, () => false);
    const inCard = (n) => p.evaluate((n) => { const w = document.querySelector("dialog.qc iframe").contentWindow, a = w.document.createElement("a"); a.href = "/#item=" + encodeURIComponent(n); w.document.body.appendChild(a); a.click(); }, n);
    const steps = await p.evaluate(() => history.length);
    if (!phone) {
      await p.getByRole("link", { name: A }).hover(); await p.waitForTimeout(1500);
      await press(B); ok(await shows(B), `${tag}: an item pressed after the mouse rested on another opens`);
      await p.goBack(); await p.waitForTimeout(400); ok(!(await p.evaluate(() => !!document.querySelector("dialog.qc[open]"))) && !/open=/.test(p.url()), `${tag}: Back closes it`);
      const n0 = cards.length; await p.getByRole("link", { name: C }).hover(); await p.waitForTimeout(1500); await press(C);
      ok((await shows(C)) && cards.length - n0 === 1, `${tag}: resting on an item and pressing it loads its card once (${cards.length - n0})`);
    } else { await press(A); ok(await shows(A), `${tag}: the first item opens`); }
    await inCard(D); ok(await shows(D), `${tag}: a link inside the card opens the next item`);
    await inCard(B); ok(await shows(B), `${tag}: and the one after that`);
    await inCard(A); await inCard(C); ok(await shows(C), `${tag}: two quick ones end on the last`);
    slow = 900; await inCard(A); await p.evaluate(() => document.querySelector("dialog.qc iframe").contentWindow.eval("parent.postMessage({ fmcard: 1, ready: 1 }, location.origin)")); await p.waitForTimeout(250);
    ok(!(await p.evaluate(() => document.querySelector("dialog.qc").classList.contains("on"))), `${tag}: the last card saying "ready" late doesn't show it as the next item`); slow = 0; await shows(A);
    ok((await p.evaluate(() => history.length)) === steps + 1, `${tag}: one step in the browser's history, however many items`);
    await p.goBack(); await p.waitForTimeout(400); ok(!(await p.evaluate(() => !!document.querySelector("dialog.qc[open]"))), `${tag}: one Back closes the card`);
    await press(D); ok(await shows(D), `${tag}: another item opens after closing`);
    if (!phone) {
      await p.keyboard.press("Escape"); await p.mouse.move(5, 5); await p.waitForTimeout(400); const n1 = cards.length;
      for (const n of [A, B, C, D]) { await p.getByRole("link", { name: n }).hover(); await p.waitForTimeout(30); } await p.mouse.move(5, 5); await p.waitForTimeout(500);
      ok(cards.length === n1, `${tag}: passing over links loads nothing (${cards.length - n1})`);
      // "One-Handed Sword Attack Scroll" is one of several rates, and its card can ask for the fuller name while the mouse only rests on the link.
      // That opened the card without a click, and the page under it stood still (Dec 27 2026)
      await p.getByRole("link", { name: C }).hover(); await p.waitForTimeout(1500); await p.evaluate((n) => document.querySelector("dialog.qc iframe").contentWindow.eval("parent.postMessage({ fmcard: 1, open: " + JSON.stringify(n) + " }, location.origin)"), A); await p.waitForTimeout(500);
      const by = await p.evaluate(() => [!!document.querySelector("dialog.qc[open]"), document.documentElement.classList.contains("qclock"), /open=/.test(location.search)]);
      ok(!by.some(Boolean), `${tag}: a card that asks for a fuller name while the mouse only rests on the link opens nothing (${by})`);
      await press(C); ok(await shows(C), `${tag}: and a click on that link opens its card`);
    }
    ok((await p.evaluate(() => window.WRONG)) === 0, `${tag}: never one item's card under another item's name`);
    ok(new Set(cards).size <= 2, `${tag}: at most two addresses for the card page (${[...new Set(cards)].join(" ")})`);
    ok(!errs.length, `${tag}: no script errors` + (errs.length ? ": " + errs[0] : ""));
    await ctx.close();
  }));
  await b.close();
  console.log(fails.length ? `quickcard: ${fails.length} of ${checks} failed` : `quickcard: ${checks}/${checks} passed`);
  process.exit(fails.length ? 1 : 0);
})();
