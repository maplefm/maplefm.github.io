// The Earn page says so when it can't load your Earn status (Dec 22 2026). Before, a failed /earn/status drew the
// signed-out page: a signed-in scanner saw "Start earning" and no credits, with no word that loading failed. Now it
// shows a plain message with Try again, never the signed-out page for that, and keeps what loaded before if a later
// refresh fails. Served from this checkout; every server answer is made up here. Nothing is posted.
// Run: NODE_PATH=$(npm root -g) node tests/earn-load-error.cjs [out dir for pictures]   (exit 1 on any failure)
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), OUT = process.argv[2] || "";
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const log = [], ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (c || note === undefined ? "" : " | " + String(note).slice(0, 200)));
const READY = { signedIn: true, steps: { discord: true, scanner: true, character: true }, ready: true, scanned: false, payTo: { ign: "Brightpaw", world: "Windia" }, rate: {} };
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
  await c.route(/^https:\/\/api\.maplefm\.gg\//, (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === "/earn/status") {
      const a = answers[Math.min(n++, answers.length - 1)];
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
  hstart: document.getElementById("herobtn").hidden ? "" : document.getElementById("hstart").textContent, href: document.getElementById("hstart").getAttribute("href"), setupnote: document.getElementById("setupnote").textContent }));
(async () => {
  const b = await pw.chromium.launch();
  const DESK = { viewport: { width: 1280, height: 860 } }, PHONE = { ...pw.devices["iPhone 13"] };
  // 1-3: the first load fails three ways
  for (const [name, a] of [["server error", 500], ["network down", "down"], ["error answer", { error: "try later" }]]) {
    const { c, p, errs } = await open(b, DESK, [a]);
    await p.goto("https://maplefm.gg/contribute.html"); await p.waitForTimeout(800);
    const s = await state(p);
    ok(name + ": the failure is said plainly", s.err && /Couldn't load your Earn status/.test(s.text), JSON.stringify(s));
    ok(name + ": not shown as signed out", s.hstart !== "Start earning", s.hstart);
    ok(name + ": one way on: the message's Try again (the Start earning button is hidden)", s.hstart === "" && await p.locator("#loadretry").isVisible());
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
      ok(dn + " " + scheme + ": after Try again the message goes and the account shows", !s.err && s.hstart === "Your earnings" && s.href === "#mine" && /All set/.test(s.setupnote), JSON.stringify(s));
      ok(dn + " " + scheme + ": asked the server twice, no more", calls() === 2, calls());
      ok(dn + " " + scheme + ": no script error", !errs.length, errs.join("; "));
      await c.close();
    }
  }
  // 5: signed out for real: unchanged
  { const { c, p } = await open(b, DESK, [{ signedIn: false, steps: {} }]);
    await p.goto("https://maplefm.gg/contribute.html"); await p.waitForTimeout(800);
    const s = await state(p); ok("signed out (a real answer): the page is as before", !s.err && s.hstart === "Start earning" && s.href === "#setup", JSON.stringify(s)); await c.close(); }
  // 6: a later refresh fails: what loaded stays, with a short note
  { const { c, p } = await open(b, DESK, [SETUP, 503]);
    await p.clock.install(); await p.goto("https://maplefm.gg/contribute.html"); await p.waitForTimeout(800);
    await p.clock.runFor(31000); await p.waitForTimeout(500);
    const s = await state(p);
    ok("a failed refresh keeps the account on screen", s.hstart === "Finish setup", JSON.stringify(s));
    ok("...and says the refresh failed and when the shown status is from", s.err && /Couldn't refresh your Earn status\. Showing what loaded at /.test(s.text), s.text);
    if (OUT) await p.screenshot({ path: path.join(OUT, "earn-refresh-failed-computer-light.png"), clip: { x: 0, y: 0, width: 1280, height: 520 } });
    await c.close(); }
  await b.close();
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL ran to the end | " + e.message.split("\n")[0]); process.exit(1); });
