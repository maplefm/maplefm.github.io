// Earn, the pay figures at the top: they are one world's and say which, and a missing or odd answer never shows another world's numbers. Made-up player and rates, nothing leaves this machine.
//   node tests/earn-pay-world.cjs        (exit 1 on a failure, 3 if it crashed)   SITE_ROOT=<tree> checks another copy
"use strict";
const fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const R = path.resolve(process.env.SITE_ROOT || path.join(__dirname, "..")), API = "https://api.maplefm.gg";
const T = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", png: "image/png" };
const H = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" };
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x === undefined ? null : x).slice(0, 300))); if (!c) fails++; };
const W = { per1kNX: 44444, per100: 11111, cap: 1111100, note: "" }, Z = { per1kNX: 52000, per100: 13000, cap: 1300000, note: "" }, own = (o) => ({ Windia: W, Zenith: Object.assign({}, Z, o) });
const OFF = { signedIn: false, steps: {} }, PAID = { signedIn: true, name: "Lab", steps: { discord: true, scanner: true, character: true }, ready: true, scanned: true, pending: [], chars: [{ ign: "SynZen", world: "Zenith" }], payTo: { ign: "SynZen", world: "Zenith" }, rate: { per100: 13000, cap: 1300000 }, week: { mesos: 0, credits: 0, hovers: 0 }, board: [], claims: [], crew: {} };
const NEW = { signedIn: true, name: "Lab", steps: { discord: true }, ready: false, scanned: false, pending: [], chars: [], payTo: null, rate: { per100: 11111, cap: 1111100 } };
const WIN = /11\.1K|1\.11M/, ZEN = /13K|1\.3M/;
(async () => {
  const b = await chromium.launch();
  async function open(rates, o) {   // rates: an object, a body as text, or a number for an error status
    o = o || {}; const c = await b.newContext({ viewport: { width: o.w || 390, height: 844 } }), p = await c.newPage(); await p.clock.setFixedTime("2026-12-30T17:00:00Z");   // a day on which scans still earned pay (tests/pay-end.cjs has the days after)
    p.wrote = 0; p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
    await c.addInitScript((w) => { try { if (w) localStorage.setItem("fm-world", w); } catch (e) {} }, o.world);
    await c.route("**/*", async (r) => { const q = r.request(), u = new URL(q.url()), send = (s, x) => r.fulfill({ status: s, headers: H, contentType: "application/json", body: typeof x === "string" ? x : JSON.stringify(x) });
      if (u.host === "maplefm.gg") { const f = path.join(R, decodeURIComponent(u.pathname)); return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: T[path.extname(f).slice(1)] || "text/plain", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); }
      if (u.origin !== API) return r.abort();
      if (q.method() === "OPTIONS") return r.fulfill({ status: 204, headers: H });
      if (q.method() !== "GET") p.wrote++;
      if (u.pathname === "/earn/rate") { if (o.slow) await o.slow; return rates === "cut" ? r.abort() : typeof rates === "number" ? send(rates, '{"error":"x"}') : send(200, rates); }
      if (u.pathname === "/earn/status") { if (o.late) await new Promise((z) => setTimeout(z, 500)); return send(200, o.st || OFF); }
      return send(200, {}); });
    await p.goto("https://maplefm.gg/contribute.html" + (o.q || ""), { waitUntil: "load" }); await p.waitForTimeout(o.late ? 1000 : 400); return p;
  }
  const top = (p) => p.evaluate(() => ["strip", "rworld"].map((i) => { const e = document.getElementById(i); return e && !e.hidden ? e.innerText : ""; }).join(" | ").replace(/\s+/g, " "));
  const all = (p) => p.evaluate(() => ["strip", "rworld", "ratebox", "payrules"].map((i) => { const e = document.getElementById(i); return e && !e.hidden ? e.textContent : ""; }).join(" | ").replace(/\s+/g, " "));
  async function see(name, rates, o, want) { const p = await open(rates, o), t = await top(p), a = await all(p); ok(name, want(t, a, p) && !p.errs.length, [t, p.errs]); await p.context().close(); }
  const isW = (t) => WIN.test(t) && !ZEN.test(t) && /on Windia/.test(t), isZ = (t) => ZEN.test(t) && !WIN.test(t) && /on Zenith/.test(t), none = (t) => /Not available/.test(t) && !WIN.test(t) && !ZEN.test(t) && !/…|NaN|Infinity|true/.test(t);
  // which world: the site's, a link's, and first of all the one the player is paid in
  await see("a visitor on Windia sees Windia's figures, named", own(), {}, isW);
  await see("a visitor on Zenith sees Zenith's figures, named", own(), { world: "zenith" }, isZ);
  await see("a ?w=zenith link shows Zenith's", own(), { q: "?w=zenith" }, isZ);
  await see("a player paid on Zenith sees Zenith's, whatever the site shows", own(), { st: PAID }, isZ);
  await see("... also when their account answers late", own(), { st: PAID, late: 1 }, isZ);
  await see("signed in with no pay world yet, on Zenith: Zenith's", own(), { st: NEW, world: "Zenith" }, isZ);
  // the figures come a moment late: what is under them stands where it stood, and nothing made up can be read before. With no answer
  // the box with the rate is taken away (phone-layout.cjs)
  for (const [n, w, rates, world] of [["phone, Windia", 390, { Windia: W, Zenith: Object.assign({}, W, { src: "windia" }) }, "Windia"], ["phone, Zenith", 390, { Windia: W, Zenith: Object.assign({}, W, { src: "windia" }) }, "Zenith"], ["computer, Zenith", 1366, { Windia: W, Zenith: Object.assign({}, W, { src: "windia" }) }, "Zenith"]]) {
    let go; const p = await open(rates, { w, world, slow: new Promise((z) => { go = z; }) }), at = () => p.evaluate(() => [document.getElementById("setup").getBoundingClientRect().top + scrollY, document.body.innerText.includes("0,000,000")]), was = await at(); go(); await p.waitForFunction(() => document.getElementById("r100").textContent !== "\u2026", null, { timeout: 5000 }); await p.waitForTimeout(300); const is = await at();
    ok("late figures move nothing under them: " + n, Math.abs(is[0] - was[0]) <= 4 && !was[1] && !is[1], [was, is]); await p.context().close(); }
  // a phone's bars slide away on the first scroll and change the window's height: still nothing moves. Another width lays the page out anew
  { let go; const p = await open({ Windia: W }, { w: 390, slow: new Promise((z) => { go = z; }) }), at = () => p.evaluate(() => [Math.round(document.getElementById("setup").getBoundingClientRect().top + scrollY), document.getElementById("ratebox").style.marginBottom]), h = p.viewportSize().height, was = await at(); go(); await p.waitForFunction(() => document.getElementById("r100").textContent !== "\u2026", null, { timeout: 5000 }); await p.waitForTimeout(300);
    const come = await at(); await p.setViewportSize({ width: 390, height: h - 90 }); await p.waitForTimeout(300); const low = await at(); await p.setViewportSize({ width: 600, height: h - 90 }); await p.waitForTimeout(300); const wide = await at();
    ok("a window that only gets lower moves nothing either, and another width gives the kept space back", !!come[1] && Math.abs(come[0] - was[0]) <= 4 && low[0] === come[0] && !wide[1], [was, come, low, wide]); await p.context().close(); }
  // the server's word on where a rate comes from
  await see("Zenith paid at Windia's rate says so", { Windia: W, Zenith: Object.assign({}, W, { src: "windia" }) }, { world: "Zenith" }, (t, a) => /Zenith currently uses Windia's rate\./.test(t) && WIN.test(t) && /for Zenith \(Windia's rate\)/.test(a));
  await see("no word on the source: the server's note as it is, nothing guessed", { Windia: W, Zenith: Object.assign({}, W, { note: "Same as Windia for now" }) }, { world: "Zenith" }, (t) => /Zenith: Same as Windia for now\./.test(t) && !/currently uses/.test(t));
  await see("... a note that starts with a world's name doesn't get a second one in front", { Windia: W, Zenith: Object.assign({}, W, { note: "Windia's rate: not enough Zenith Cash Shop sales yet" }) }, { world: "Zenith" }, (t) => /pay See Windia's Windia's rate: not enough Zenith Cash Shop sales yet\.$/.test(t) && !/Zenith: Windia/.test(t));
  // a missing, failed or odd answer: "Not available", never the other world's numbers
  for (const [n, r] of [["no Zenith in the answer", { Windia: W }], ["Zenith without its amounts", { Windia: W, Zenith: { per1kNX: 52000 } }], ["an error", 500], ["no connection", "cut"], ["a page instead of data", "<html>"], ["an empty answer", "null"],
    ["an amount that says true", own({ per100: true })], ["a cap that says true", own({ cap: true })], ["an amount as text", own({ per100: "13000" })], ["an endless amount", JSON.stringify(own()).replace('"per100":13000', '"per100":1e999')], ["a negative amount", own({ per100: -13000 })], ["a zero", own({ per100: 0 })], ["a list", own({ per100: [13000] })]])
    await see("Zenith, " + n + ": Not available", r, { world: "Zenith" }, none);
  await see("signed in and the rates fail: not the account's rate either", 500, { st: NEW, world: "Zenith" }, none);
  { // the button: one tap to the other world and back, quick taps end where they should, and nothing is saved
    const p = await open(own(), { st: PAID }), b1 = p.locator("#rtog"); await b1.click({ timeout: 3000 }).catch(() => {}); ok("one tap shows Windia's", isW(await top(p)), await top(p));
    await b1.click({ timeout: 3000 }).catch(() => {}); ok("... a second tap goes back", isZ(await top(p)), await top(p));
    for (let i = 0; i < 7; i++) await b1.click({ timeout: 3000 }).catch(() => {}); ok("... seven quick taps end on Windia's, figures and name together", isW(await top(p)), await top(p));
    ok("... looking at a world saves nothing, and pay still goes to Zenith", p.wrote === 0 && /Paid to SynZen on Zenith/.test(await p.textContent("#setupnote")) && !(await p.evaluate(() => localStorage.getItem("fm-world"))), p.wrote);
    ok("... no page errors", !p.errs.length, p.errs); await p.context().close(); }
  { // the button carries the mark of the world it leads to, and tells a screen reader which world is shown now
    const p = await open(own(), { world: "Zenith" }), b1 = p.locator("#rtog"), look = () => p.evaluate(() => { const b = document.getElementById("rtog"), i = b.querySelector("img"), d = document.getElementById(b.getAttribute("aria-describedby")); return [b.textContent.trim(), i && new URL(i.src).pathname, i && i.alt, !!i && i.complete && i.naturalWidth > 0, d && d.textContent]; });
    await p.waitForTimeout(200); let v = await look(); ok("the button shows the other world's mark and says what is shown now", v.join("|") === "See Windia's|/assets/world-windia.png||true|Showing Zenith's pay", v);
    await b1.click(); await p.waitForTimeout(200); v = await look(); ok("... and both follow a tap", v.join("|") === "See Zenith's|/assets/world-zenith.png||true|Showing Windia's pay", v); await p.context().close(); }
  for (const w of [320, 382, 669, 1440]) { const p = await open(own(), { w, st: PAID }), m = await p.evaluate(() => { const b = document.getElementById("rtog"), r = b ? b.getBoundingClientRect() : { height: 0 }; return [document.documentElement.scrollWidth - innerWidth, Math.round(r.height)]; }); ok("at " + w + " wide nothing sticks out and the button is a finger high", m[0] <= 0 && m[1] >= 44, m); await p.context().close(); }
  // a phone zoomed far in: the words and the figures stay inside the page
  for (const w of [240, 195]) for (const [n, r] of [["Not available", "cut"], ["the figures", own()]]) {
    const p = await open(r, { world: "Zenith", w }), over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(w + " px, " + n + ": the page isn't wider than the screen", over <= 0, over); await p.context().close(); }
  await b.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); console.log("CRASHED"); process.exit(3); });
