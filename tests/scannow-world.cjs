// The price board's Scan now window and the world (Dec 26 2026): a browser that never picked a world is told
// to pick one with the board's World button before anything is sent; the game naming the world first is said; Stop
// with no world picked says nothing went up; the older mismatch message is unchanged. The engine is a stand-in.
// Run: NODE_PATH=$(npm root -g) node tests/scannow-world.cjs
const pw = require("playwright"), fs = require("fs"), path = require("path");
const SRC = fs.readFileSync(path.join(__dirname, "..", "assets", "scannow.js"), "utf8");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (c || !note ? "" : " | " + note));
const HTML = `<!doctype html><html><body>
<dialog id="scandlg"><p id="sc-status"></p><span id="sc-prog"></span><i id="sc-bar"></i><span id="sc-c1"></span><span id="sc-c2"></span><span id="sc-c3"></span>
<p id="sc-acct"></p><button id="sc-go"><span id="sc-gotxt"></span></button></dialog><button id="scanpill" hidden><span id="scanpill-t"></span></button>
<script>window.FMScan = (function () { var fns = [], S = { chan: null, gw: null, hold: null, counts: null }, run = false;
  var F = { state: S, on: function (f) { fns.push(f); }, emit: function (k, d) { fns.forEach(function (f) { f(k, d); }); }, supported: function () { return true; },
    boot: function () {}, start: function () { run = true; F.emit("started", { ready: true }); }, stop: function () { run = false; F.emit("stopped"); }, running: function () { return run; },
    me: Promise.resolve(null), world: function () { return "Windia"; }, useGameWorld: function () {} };
  return F; })();</script>
<script>${SRC}</script></body></html>`;
(async () => {
  const b = await pw.chromium.launch(), p = await b.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.route("**/*", (r) => r.fulfill({ status: 204, body: "" }));      // nothing leaves this test
  await p.setContent(HTML);
  const st = () => p.$eval("#sc-status", (e) => e.textContent), emit = (k, d) => p.evaluate(([k, d]) => window.FMScan.emit(k, d), [k, d]);
  await p.evaluate(() => window.openScanNow()); await p.waitForTimeout(100);
  await p.click("#sc-go"); await p.waitForTimeout(50);
  await p.evaluate(() => { window.FMScan.state.hold = "pick"; window.FMScan.state.chan = 4; });
  await emit("result", { out: { shop: true, hold: "pick" } });
  ok("never picked: told to pick with the board's World button, and that nothing is sent until then", /Pick your world with the World button at the top of the board first\. Nothing is sent until you do, or until you open Change Channel once so the game names it\./.test(await st()), await st());
  ok("never picked: the channel step isn't ticked as if all is well", !(await p.$eval("#sc-c2", (e) => e.classList.contains("done"))));
  await p.evaluate(() => { window.FMScan.state.hold = null; window.FMScan.state.gw = "Zenith"; });
  await emit("result", { out: { gw: "Zenith", auto: "Zenith" } });
  ok("the game names Zenith first: said, with where to see its prices", /The game says Zenith, so your scans go to Zenith's prices\. Pick Zenith at the top of the board to see them\./.test(await st()), await st());
  await p.evaluate(() => { window.FMScan.state.hold = "pick"; }); await emit("result", { out: { hold: "pick" } });
  await p.click("#sc-go"); await p.waitForTimeout(50);
  ok("Stop with no world picked: says nothing was sent yet", /Stopped\. Nothing was sent yet: pick your world at the top of the board\./.test(await st()), await st());
  await p.click("#sc-go"); await p.waitForTimeout(50);
  await p.evaluate(() => { window.FMScan.state.hold = "world"; window.FMScan.state.gw = "Zenith"; }); await emit("result", { out: { hold: "world", gw: "Zenith" } });
  ok("a picked world the game disagrees with: the older message and Switch button, unchanged", /The game says Zenith but the board is set to Windia\. Nothing is being sent\./.test(await st()) && /Switch to Zenith/.test(await st()), await st());
  await p.evaluate(() => { window.FMScan.state.hold = null; window.FMScan.state.gw = null; }); await emit("result", { out: {} });
  await p.click("#sc-go"); await p.waitForTimeout(50);
  ok("Stop with a world: the usual line", /Stopped\. What you read is on its way to the board\./.test(await st()), await st());
  ok("no page errors", errs.length === 0, errs.join("; "));
  await b.close();
  console.log(log.join("\n")); const f = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(f ? f + " failed" : "all ok"); process.exit(f ? 1 : 0);
})();
