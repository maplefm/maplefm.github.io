// The Earn page says so when it can't load your Earn status (Dec 22 2026). Before, a failed /earn/status drew the
// signed-out page: a signed-in scanner saw "Start earning" and no credits, with no word that loading failed. Now it
// shows a plain message with Try again, never the signed-out page for that, and keeps what loaded before if a later
// refresh fails. Served from this checkout; every server answer is made up here. Nothing is posted.
// Run: NODE_PATH=$(npm root -g) node tests/earn-load-error.cjs [out dir for pictures]   (exit 1 on any failure)
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), OUT = process.argv[2] || "";
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const log = [], ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (c || note === undefined ? "" : " | " + String(note).slice(0, 200)));
const MINE = /^Your (earnings|scanning)$/;   // the button's words until the last paid day and after it (tests/pay-end.cjs)
const READY = { signedIn: true, steps: { discord: true, scanner: true, character: true }, ready: true, scanned: false, payTo: { ign: "Brightpaw", world: "Windia" }, rate: {} };
const SCANNED = { signedIn: true, steps: { discord: true, scanner: true }, ready: false, scanned: true, pending: [], rate: {}, week: { mesos: 123456, credits: 4321, hovers: 17 } };
const SETUP = { signedIn: true, steps: { discord: true, scanner: true }, ready: false, scanned: false, pending: [], rate: {} };
const type = (f) => f.endsWith(".html") ? "text/html" : f.endsWith(".js") ? "application/javascript" : f.endsWith(".css") ? "text/css" : f.endsWith(".json") ? "application/json" : f.endsWith(".svg") ? "image/svg+xml" : f.endsWith(".png") ? "image/png" : "application/octet-stream";
async function open(b, opt, answers, scheme) {
  const c = await b.newContext({ ...opt, colorScheme: scheme || "light" });
  let n = 0;
  await c.route(/^https?:\/\/(?!maplefm\.gg|api\.maplefm\.gg)/, (r) => r.abort());
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => {
    let f = decodeURIComponent(new URL(r.request().url()).pathname); if (f.endsWith("/")) f += "index.html";
    const p = path.join(ROOT, f);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) r.fulfill({ status: 200, contentType: type(p), body: fs.readFileSync(p) }); else r.fulfill({ status: 404, body: "" });
  });
  const hdr = { "Access-Control-Allow-Origin": "https://maplefm.gg", "Access-Control-Allow-Credentials": "true" };
  await c.route(/^https:\/\/api\.maplefm\.gg\//, async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === "/earn/status") {
      let a = answers[Math.min(n++, answers.length - 1)];
      if (a && a.wait) { await new Promise((ok) => setTimeout(ok, a.wait)); a = a.then; }
      if (a === "never") return;
      if (a === "down") return r.abort("connectionrefused");
      if (typeof a === "number") return r.fulfill({ status: a, headers: hdr, contentType: "application/json", body: '{"error":"server error"}' });
      return r.fulfill({ status: 200, headers: hdr, contentType: "application/json", body: JSON.stringify(a) });
    }
    if (u.pathname === "/public/supporters") return r.fulfill({ status: 200, headers: hdr, contentType: "application/json", body: "[]" });
    r.fulfill({ status: 204, headers: hdr, body: "" });
  });
  const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  return { c, p, errs, calls: () => n };
}
// read with care, so the same test runs on the page before this fix and reports instead of crashing
const state = (p) => p.evaluate(() => ({ err: !!document.getElementById("loaderr") && !document.getElementById("loaderr").hidden, text: (document.getElementById("loaderrt") || {}).textContent || "",
  hstart: (document.getElementById("herobtn").hidden || getComputedStyle(document.getElementById("herobtn")).visibility === "hidden") ? "" : document.getElementById("hstart").textContent, href: document.getElementById("hstart").getAttribute("href"), setupnote: document.getElementById("setupnote").textContent }));
(async () => {
  const b = await pw.chromium.launch();
  const DESK = { viewport: { width: 1280, height: 860 } }, PHONE = { ...pw.devices["iPhone 13"] };
  // 1-3: the first load fails three ways
  for (const [name, a] of [["server error", 500], ["network down", "down"], ["error answer", { error: "try later" }]]) {
    const { c, p, errs } = await open(b, DESK, [a]);
    await p.goto("https://maplefm.gg/contribute.html"); await p.waitForTimeout(800);
    const s = await state(p);
    ok(name + ": the failure is said plainly", s.err && /Couldn't load your Earn status/.test(s.text), JSON.stringify(s));
    ok(name + ": not shown as signed out", s.hstart !== "Start scanning", s.hstart);
    ok(name + ": one way on: the message's Try again (the Start scanning button is hidden)", s.hstart === "" && await p.locator("#loadretry").isVisible());
    const col = await p.evaluate(() => { const t = document.getElementById("loaderrt"), e = document.getElementById("loaderr"); return t && e ? [getComputedStyle(t).color, getComputedStyle(e).backgroundColor] : ["none", "none"]; });
    ok(name + ": the message is dark on light (readable)", col[0] !== col[1] && /rgb\((\d+), (\d+), (\d+)\)/.test(col[0]) && col[0].match(/\d+/g).slice(0, 3).reduce((a, x) => a + +x, 0) < 300, col.join(" on "));
    ok(name + ": no script error", !errs.length, errs.join("; "));
    await c.close();
  }
  // 4: try again works, and the page then shows the signed-in state
  for (const [dn, opt] of [["computer", DESK], ["phone", PHONE]]) {
    for (const scheme of ["light", "dark"]) {
      const { c, p, errs, calls } = await open(b, opt, [500, READY], scheme);
      await p.goto("https://maplefm.gg/contribute.html"); await p.waitForTimeout(800);
      if (OUT) await p.screenshot({ path: path.join(OUT, `earn-load-failed-${dn}-${scheme}.png`), clip: { x: 0, y: 0, width: opt.viewport ? opt.viewport.width : 390, height: dn === "phone" ? 640 : 520 } });
      const btn = p.locator("#loadretry"), vis = await btn.isVisible(); ok(dn + " " + scheme + ": Try again is visible and reachable", vis);
      if (vis) { if (dn === "phone") await btn.tap(); else await btn.click(); }
      await p.waitForTimeout(800);
      const s = await state(p);
      ok(dn + " " + scheme + ": after Try again the message goes and the account shows", !s.err && MINE.test(s.hstart) && s.href === "#mine" && /All set/.test(s.setupnote), JSON.stringify(s));
      ok(dn + " " + scheme + ": asked the server twice, no more", calls() === 2, calls());
      ok(dn + " " + scheme + ": no script error", !errs.length, errs.join("; "));
      await c.close();
    }
  }
  // 5: signed out for real: unchanged
  { const { c, p } = await open(b, DESK, [{ signedIn: false, steps: {} }]);
    await p.goto("https://maplefm.gg/contribute.html"); await p.waitForTimeout(800);
    const s = await state(p); ok("signed out (a real answer): the page is as before", !s.err && s.hstart === "Start scanning" && s.href === "#setup", JSON.stringify(s)); await c.close(); }
  // 6: a later refresh fails: what loaded stays, with a short note
  { const { c, p } = await open(b, DESK, [SETUP, 503]);
    await p.clock.install(); await p.goto("https://maplefm.gg/contribute.html"); await p.waitForTimeout(800);
    await p.clock.runFor(31000); await p.waitForTimeout(500);
    const s = await state(p);
    ok("a failed refresh keeps the account on screen", s.hstart === "Finish setup", JSON.stringify(s));
    ok("...and says the refresh failed and when the shown status is from", s.err && /Couldn't refresh your Earn status\. Showing what loaded at /.test(s.text), s.text);
    if (OUT) await p.screenshot({ path: path.join(OUT, "earn-refresh-failed-computer-light.png"), clip: { x: 0, y: 0, width: 1280, height: 520 } });
    await c.close(); }
  // 7: while the status loads: no step offers a button (no "Sign in with Discord" that reads as signed out), no hero button
  { const { c, p, errs } = await open(b, PHONE, [{ wait: 2500, then: READY }]);
    await p.goto("https://maplefm.gg/contribute.html"); await p.waitForTimeout(700);
    const s = await state(p), sv = await p.locator("#signin").isVisible(), dv = await p.locator("#dlbtn").isVisible();
    ok("loading: says it is checking", /Checking whether you're signed in/.test(s.setupnote), s.setupnote);
    ok("loading: no Sign in with Discord or download button in the steps", !sv && !dv, [sv, dv]);
    ok("loading: no hero button and no error yet", s.hstart === "" && !s.err, JSON.stringify(s));
    if (OUT) await p.screenshot({ path: path.join(OUT, "earn-loading-phone-light.png"), fullPage: false });
    await p.waitForTimeout(2500); const t = await state(p);
    ok("loading then loaded: the account shows", MINE.test(t.hstart) && /All set/.test(t.setupnote), JSON.stringify(t));
    ok("loading: no script error", !errs.length, errs.join("; ")); await c.close(); }
  // 8: the first load fails: the steps offer no button either, and say why
  { const { c, p } = await open(b, PHONE, [503]);
    await p.goto("https://maplefm.gg/contribute.html"); await p.waitForTimeout(800);
    const s = await state(p), sv = await p.locator("#signin").isVisible();
    ok("failed first load: no Sign in with Discord in the steps", !sv, sv);
    ok("failed first load: the steps say they show once the status loads", /shows here once your Earn status loads/.test(s.setupnote), s.setupnote);
    if (OUT) { await p.locator("#setup").scrollIntoViewIfNeeded(); await p.screenshot({ path: path.join(OUT, "earn-failed-steps-phone-light.png") }); }
    await c.close(); }
  // 8b: the server never answers: after 12 seconds that counts as unreadable, and Try again loads the page
  { const { c, p, errs, calls } = await open(b, PHONE, ["never", READY]);
    await p.clock.install(); await p.goto("https://maplefm.gg/contribute.html"); for (let k = 0; k < 400 && !calls(); k++) await p.waitForTimeout(50);   // the 12 seconds count from the question, which a slow machine asks late
    await p.clock.runFor(9000); await p.waitForTimeout(300);
    // a slow machine can draw the message seconds later: wait for it, and read on the page's own clock when it came
    await p.evaluate(() => { const e = document.getElementById("loaderr"), t = Date.now(); window.__said = null; new MutationObserver(() => { if (!e.hidden && window.__said === null) window.__said = Date.now() - t; }).observe(e, { attributes: true }); });
    const early = await state(p); await p.clock.runFor(4000); await p.waitForFunction(() => window.__said !== null, null, { timeout: 15000 }).catch(() => {}); const s = await state(p), said = await p.evaluate(() => window.__said);
    ok("a silent server: still checking at 9 seconds", !early.err && /Checking whether/.test(early.setupnote), JSON.stringify(early));
    ok("a silent server: the message and Try again after 12 seconds", s.err && said !== null && said < 14000 && /Couldn't load your Earn status/.test(s.text) && await p.locator("#loadretry").isVisible(), said + " " + JSON.stringify(s));
    if (s.err) await p.locator("#loadretry").click(); await p.waitForFunction(() => /^Your (earnings|scanning)$/.test(document.getElementById("hstart").textContent), null, { timeout: 5000 }).catch(() => {}); const t = await state(p); await p.clock.runFor(13000); await p.waitForTimeout(300); const u = await state(p);
    ok("a silent server: Try again loads the account, and it stays", !t.err && MINE.test(t.hstart) && !u.err && MINE.test(u.hstart) && calls() >= 2, JSON.stringify([t, u, calls()]));
    ok("a silent server: no script error", !errs.length, errs.join("; ")); await c.close(); }
  // 9: earnings were on screen, then a refresh fails: the earnings stay
  { const { c, p } = await open(b, DESK, [SCANNED, 503]);
    await p.clock.install(); await p.goto("https://maplefm.gg/contribute.html"); await p.waitForTimeout(800);
    const before = await p.locator("#minebox").innerText().catch(() => "");
    await p.clock.runFor(31000); await p.waitForTimeout(500);
    const s = await state(p), mv = await p.locator("#mine").isVisible(), after = await p.locator("#minebox").innerText().catch(() => "");
    ok("earnings shown before the refresh", /4,321/.test(before), before);
    ok("a failed refresh keeps the earnings on screen, unchanged", mv && after === before, [mv, after]);
    ok("...with the note that the refresh failed", s.err && /Couldn't refresh your Earn status/.test(s.text), s.text);
    await c.close(); }
  await b.close();
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL ran to the end | " + e.message.split("\n")[0]); process.exit(1); });
