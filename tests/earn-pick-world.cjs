// Earn, step 3: the player says which world a character is in. Nothing is chosen for them, and "Yes, that's me" waits for the answer. Made-up names only, nothing leaves this machine.
//   node tests/earn-pick-world.cjs        (exit 1 on a failure, 3 if it crashed)   SITE_ROOT=<tree> checks another copy
"use strict";
const fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const R = path.resolve(process.env.SITE_ROOT || path.join(__dirname, "..")), API = "https://api.maplefm.gg";
const T = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", png: "image/png" };
const H = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" };
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x === undefined ? null : x).slice(0, 300))); if (!c) fails++; };
const status = (pending, chars) => ({ signedIn: true, name: "Lab", avatar: "", steps: { discord: true, scanner: true, character: !!chars.length }, ready: !!chars.length, scanned: true, pending, chars, payTo: chars[0] || null, week: {}, board: [], claims: [], crew: { code: "LAB234" } });
(async () => {
  const b = await chromium.launch();
  async function open(names, o) {
    o = o || {}; let asked = 0; const c = await b.newContext({ viewport: o.size || { width: 390, height: 844 }, colorScheme: o.dark ? "dark" : "light" }), p = await c.newPage(); let pend = names.slice(), chars = []; p.sent = []; p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
    await c.addInitScript((w) => { try { if (w) localStorage.setItem("fm-world", w); } catch (e) {} }, o.world);
    await c.route("**/*", async (r) => { const q = r.request(), u = new URL(q.url()), js = (s, x) => r.fulfill({ status: s, headers: H, contentType: "application/json", body: JSON.stringify(x) });
      if (u.host === "maplefm.gg") { const f = path.join(R, decodeURIComponent(u.pathname)); return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: T[path.extname(f).slice(1)] || "text/plain", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); }
      if (u.origin !== API) return r.abort();
      if (q.method() === "OPTIONS") return r.fulfill({ status: 204, headers: H });
      if (u.pathname === "/earn/status") { p.asked = ++asked; return js(200, status(pend, chars)); }
      if (u.pathname === "/earn/character") { const d = JSON.parse(q.postData()); p.sent.push(d); if (o.refuse) { o.refuse--; return js(400, { error: "Try again tomorrow." }); }
        pend = pend.filter((x) => x.ign !== d.ign); if (d.mine !== false) chars = chars.concat([{ ign: d.ign, world: d.world }]); return js(200, { ok: true }); }
      return js(200, {}); });
    if (o.clock) await p.clock.install();
    await p.goto("https://maplefm.gg/contribute.html", { waitUntil: "load" }); await p.waitForSelector("#a3 .ask"); return p;
  }
  const chosen = (p) => p.evaluate(() => [].map.call(document.querySelectorAll('#a3 select, #a3 [role=radio][aria-checked="true"]'), (e) => e.value || e.textContent));
  const yes = (p, n) => p.locator("#a3 .ask").nth(n || 0).getByRole("button", { name: "Yes, that's me" }), world = (p, w, n) => p.locator("#a3 .ask").nth(n || 0).getByRole("radio", { name: w });
  // whatever the server last knew, and whatever world the site shows, nothing is chosen
  for (const [said, site] of [["Windia", "zenith"], ["Windia", ""], ["Zenith", ""], ["", "Zenith"], [undefined, ""]]) {
    const p = await open([{ ign: "SynOne", world: said }], { world: site }), c = await chosen(p);
    ok("the scanner said " + (said || "nothing") + ", the site shows " + (site || "no world") + ": no world is chosen", !c.length, c);
    ok("... and Yes can't be used yet", await yes(p).isDisabled()); await yes(p).click({ force: true, timeout: 2000 }).catch(() => {});
    ok("... pressing it anyway sends nothing", !p.sent.length, p.sent); await p.context().close();
  }
  for (const w of ["Zenith", "Windia"]) {
    const p = await open([{ ign: "SynOne", world: w === "Zenith" ? "Windia" : "Zenith" }]);
    await world(p, w).click({ timeout: 3000 }).catch(() => {}); ok(w + " picked: only it is marked, and Yes opens", JSON.stringify(await chosen(p)) === JSON.stringify([w]) && await yes(p).isEnabled(), await chosen(p));
    await yes(p).click(); await p.waitForTimeout(300);
    ok("... Yes sends that world once", JSON.stringify(p.sent) === JSON.stringify([{ ign: "SynOne", world: w }]), p.sent);
    ok("... and the page says where pay goes", /Paid to SynOne on /.test(await p.textContent("#setupnote")) && (await p.textContent("#setupnote")).includes(w), await p.textContent("#setupnote"));
    ok("... no page errors", !p.errs.length, p.errs); await p.context().close();
  }
  { // two names: each its own answer
    const p = await open([{ ign: "SynOne", world: "Windia" }, { ign: "SynTwo", world: "Windia" }]);
    await world(p, "Zenith", 1).click({ timeout: 3000 }).catch(() => {});
    ok("two names: a pick for one leaves the other unanswered", await yes(p, 0).isDisabled() && await yes(p, 1).isEnabled());
    await p.reload({ waitUntil: "load" }); await p.waitForSelector("#a3 .ask");
    ok("... a reload keeps the player's own pick, and only that", JSON.stringify(await chosen(p)) === '["Zenith"]' && await yes(p, 0).isDisabled(), await chosen(p)); await p.context().close(); }
  { // refused: the pick stays, and it can be tried again
    const p = await open([{ ign: "SynOne", world: "Windia" }], { refuse: 1 }); await world(p, "Zenith").click({ timeout: 3000 }).catch(() => {}); await yes(p).click(); await p.waitForSelector("#a3 .err", { timeout: 3000 }).catch(() => {});
    ok("a refused Yes says so, keeps the pick and can be pressed again", /Try again tomorrow/.test(await p.textContent("#a3")) && JSON.stringify(await chosen(p)) === '["Zenith"]' && await yes(p).isEnabled(), await p.textContent("#a3")); await p.context().close(); }
  { // No needs no world; the keyboard can do all of it
    let p = await open([{ ign: "SynOne", world: "Windia" }]); await p.locator("#a3").getByRole("button", { name: "No", exact: true }).click(); await p.waitForTimeout(300);
    ok("No works without a world", JSON.stringify(p.sent) === JSON.stringify([{ ign: "SynOne", mine: false }]), p.sent); await p.context().close();
    p = await open([{ ign: "SynOne", world: "Windia" }]); await world(p, "Windia").focus({ timeout: 3000 }).catch(() => {}); await p.keyboard.press("ArrowRight");
    ok("arrow keys choose", JSON.stringify(await chosen(p)) === '["Zenith"]', await chosen(p)); await p.keyboard.press("Tab"); await p.keyboard.press("Enter"); await p.waitForTimeout(300);
    ok("... then Tab and Enter confirm", JSON.stringify(p.sent) === JSON.stringify([{ ign: "SynOne", world: "Zenith" }]), p.sent); await p.context().close(); }
  { // the page looks for news every 30 seconds: it waits while the question is in use, and carries on afterwards
    const p = await open([{ ign: "SynOne", world: "Windia" }], { clock: 1 }), at = () => p.evaluate(() => document.activeElement.textContent), n = p.asked;
    await world(p, "Windia").focus({ timeout: 3000 }).catch(() => {}); await p.clock.runFor(65000); await p.waitForTimeout(200);
    ok("a minute on a world button: the keyboard's place is kept", await at() === "Windia" && p.asked === n, [await at(), p.asked - n]);
    await p.keyboard.press("ArrowRight"); await p.keyboard.press("Tab"); await p.clock.runFor(65000); await p.waitForTimeout(200);
    ok("... and on Yes, that's me", await at() === "Yes, that's me" && p.asked === n, [await at(), p.asked - n]);
    await p.keyboard.press("Tab"); await p.clock.runFor(65000); await p.waitForTimeout(200);
    ok("... and on No", await at() === "No" && p.asked === n, [await at(), p.asked - n]);
    await p.evaluate(() => document.activeElement.blur()); await p.clock.runFor(31000); await p.waitForTimeout(200);
    ok("... away from the question the page looks again", p.asked > n, p.asked - n);
    ok("... and the player's pick is still there", JSON.stringify(await chosen(p)) === '["Zenith"]' && await yes(p).isEnabled(), await chosen(p)); await p.context().close(); }
  { // each world button shows its world's mark
    const p = await open([{ ign: "SynOne", world: "Windia" }]), m = await p.evaluate(() => [].map.call(document.querySelectorAll("#a3 [role=radio]"), (b) => { const i = b.querySelector("img"); return [b.textContent, i && i.getAttribute("src"), i && i.alt, i ? i.naturalWidth > 0 : false]; }));
    ok("each world button shows its own mark", JSON.stringify(m) === JSON.stringify([["Windia", "/assets/world-windia.png", "", true], ["Zenith", "/assets/world-zenith.png", "", true]]), m); await p.context().close(); }
  // when it doesn't save, the words are in view: under the button when that is at the window's edge, and where they are already seen nothing moves
  // "older": a browser whose scrollIntoView leaves words alone that are in the window but behind the bottom menu
  for (const [n, size, older] of [["phone", { width: 390, height: 844 }], ["phone, older browser", { width: 390, height: 844 }, true], ["computer", { width: 1280, height: 760 }]]) for (const edge of [true, false]) {
    const p = await open([{ ign: "SynOne", world: "Zenith" }], { refuse: 1, size });
    if (older) await p.evaluate(() => { const go = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (o) { const r = this.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) go.call(this, o); }; });
    await world(p, "Zenith").click();
    const at = await p.evaluate((low) => { const y = [...document.querySelectorAll("#a3 .btnx")][0].getBoundingClientRect(), bar = [...document.querySelectorAll(".nb, .sn-links")].find((e) => getComputedStyle(e).position === "fixed" && e.getBoundingClientRect().height), end = bar ? bar.getBoundingClientRect().top : innerHeight; scrollBy({ top: low ? y.bottom - end + 2 : y.bottom - innerHeight / 2, behavior: "instant" }); return new Promise((r) => setTimeout(() => r(scrollY), 400)); }, edge);
    await p.evaluate(() => [...document.querySelectorAll("#a3 .btnx")][0].click()); await p.waitForFunction(() => { const e = document.querySelector("#a3 .err"); return e && !e.hidden && e.textContent.trim(); }); await p.waitForTimeout(500);
    const s = await p.evaluate(() => { const r = document.querySelector("#a3 .err").getBoundingClientRect(), x = document.elementFromPoint(r.left + 20, r.top + r.height / 2); return { y: scrollY, top: r.top, bottom: r.bottom, on: r.top >= 0 && r.bottom <= innerHeight && !!x && !!x.closest(".err") }; });
    ok(n + (edge ? ", the button at the window's edge: what went wrong comes into view" : ", already in view: the page doesn't move"), s.on && (edge ? s.y > at : Math.abs(s.y - at) < 2), [at, s]); await p.context().close();
  }
  await b.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); console.log("CRASHED"); process.exit(3); });
