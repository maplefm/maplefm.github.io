// The scan page's first minute (Dec 2 2026): a tick for each step, the world hold, hovers still wanted, what each
// item in the last shop sells for, the screenshot try-out, and an honest phone state. The scanner engine is replaced
// by a stand-in that lets the test play its events; the reader itself is covered by tests/scan-first.py.
// Run: NODE_PATH=$(npm root -g) node tests/scan-first-ux.cjs [chromium|webkit] [shots dir]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..") + "/";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const SHOTS = process.argv[3];
const STUB = `window.FMScan = (function () { var fns = [], S = { chan: null, gw: null, hold: null, counts: null }, world = "Windia", run = false, pick = window.__pick !== false;
  var F = { state: S, on: function (f) { fns.push(f); }, emit: function (k, d) { fns.forEach(function (f) { f(k, d); }); }, supported: function () { return true; }, chromium: function () { return true; },
    boot: function () { setTimeout(function () { F.emit("signed", null); F.emit("ready", {}); }, 0); }, start: function () { run = true; F.emit("started", { ready: true }); }, stop: function () { run = false; F.emit("stopped"); },
    running: function () { return run; }, isReady: function () { return true; }, name: function () { return ""; }, setName: function () {}, world: function () { return world; },
    picked: function () { return pick; },
    setWorld: function (x) { world = x; pick = true; if (S.hold === "pick") S.hold = null; F.calls.push("setWorld:" + x); }, useGameWorld: function () { world = S.gw; S.hold = null; F.calls.push("useGameWorld:" + S.gw); },
    sound: function () { return true; }, beeps: [], beep: function (k) { F.beeps.push(k); }, nextCounts: null, counts: function () { if (F.nextCounts) setTimeout(function () { F.emit("counts", F.nextCounts); }, 0); }, test: function (f) { F.calls.push("test:" + f.type); setTimeout(function () { F.emit("tested", F.nextTest); }, 0); }, calls: [], nextTest: { shop: false, fw: 800, fh: 600 } };
  return F; })();`;
const SUMMARY = JSON.stringify({ at: 1, rows: [
  { item: "Elixir", typ: 1000, kind: "sale", n: 50 }, { item: "Steel Ore", typ: 2000, kind: "sale", n: 50 }, { item: "Work Gloves", typ: 4200, kind: "sale", n: 50 },
  { item: "Power Elixir", typ: 5000, kind: "sale", n: 50 }, { item: "Mana Elixir", typ: 1000, kind: "sale", n: 50 }, { item: "Asked Only", typ: 9000, kind: "ask", n: 9 }] });
// Zenith's own board: other prices than Windia's, so the test can tell which one is shown
const ZSUMMARY = JSON.stringify({ at: 1, world: "Zenith", rows: [
  { item: "Elixir", typ: 800, kind: "sale", n: 20 }, { item: "Steel Ore", typ: 3000, kind: "sale", n: 20 }, { item: "Work Gloves", typ: 9000, kind: "sale", n: 20 },
  { item: "Power Elixir", typ: 5200, kind: "sale", n: 20 }, { item: "Mana Elixir", typ: 1200, kind: "sale", n: 20 }, { item: "Asked Only", typ: 9000, kind: "ask", n: 9 }] });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json" };
async function open(b, opts, unpicked) {
  if (SHOTS && opts && opts.viewport && !opts.isMobile) opts = Object.assign({}, opts, { deviceScaleFactor: 2 });   // pictures for people
  const ctx = await b.newContext(opts);
  if (unpicked) await ctx.addInitScript(() => { window.__pick = false; });
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (/summary-zenith-public\.json/.test(u.pathname)) return r.fulfill({ status: 200, contentType: "application/json", body: ZSUMMARY });
    if (/summary-public\.json/.test(u.pathname)) return r.fulfill({ status: 200, contentType: "application/json", body: SUMMARY });
    if (u.hostname !== "maplefm.test") return r.fulfill({ status: 204, body: "" });
    if (u.pathname === "/scan/engine.js") return r.fulfill({ status: 200, contentType: "text/javascript", body: STUB });
    let f = R + u.pathname.replace(/^\//, ""); if (f.endsWith("/")) f += "index.html";
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" });
    r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) });
  });
  const p = await ctx.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto("https://maplefm.test/scan/", { waitUntil: "load" });
  return p;
}
const cls = (p, id) => p.evaluate((i) => document.getElementById(i).className, id);
const txt = (p, id) => p.evaluate((i) => document.getElementById(i).innerText.replace(/\s+/g, " ").trim(), id);
const emit = (p, k, d) => p.evaluate(([k, d]) => window.FMScan.emit(k, d), [k, d]);
const result = (p, out) => emit(p, "result", { out, ms: 40, avg: 40 });
(async () => {
  const b = await pw[process.argv[2] || "chromium"].launch();
  const shot = async (p, n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, n + ".png"), fullPage: true }); } };

  // ---- a computer
  let p = await open(b, { viewport: { width: 1280, height: 900 } });
  await p.waitForFunction(() => /Ready/.test(document.getElementById("status").textContent));
  ok("before Start: no step is ticked", (await p.$$eval("#steps li.done", (x) => x.length)) === 0);
  ok("before Start: the checks show the browser can share and the reader loaded", (await cls(p, "ck-share")) === "done" && (await cls(p, "ck-reader")) === "done" && (await cls(p, "ck-bg")) === "done");
  ok("the hero leads with what the player gets", /what every item in it really sells for/.test(await p.$eval(".hero p", (e) => e.textContent)));
  ok("the name box says what it is for", /Shown next to the sales you catch/.test(await p.$eval("details.more", (e) => e.textContent)));
  await shot(p, "1-before-start");
  await p.click("#start");
  ok("Start: the window step ticks", (await cls(p, "st-win")) === "done");
  await result(p, { fw: 1920, fh: 1080, found: false });
  ok("no channel yet: the channel step is open and says how", (await cls(p, "st-ch")) === "" && /Open Change Channel once/.test(await txt(p, "st-ch")));
  await p.evaluate(() => { window.FMScan.state.chan = 7; }); await result(p, { fw: 1920, fh: 1080, found: true, ch: 7 });
  ok("channel read: ticked with its number", (await cls(p, "st-ch")) === "done" && /Channel 7/.test(await txt(p, "st-ch")));
  ok("world not read yet: not ticked, says it is from the pick", (await cls(p, "st-world")) === "" && /from your pick/.test(await txt(p, "st-world")));
  await p.evaluate(() => { window.FMScan.state.gw = "Windia"; }); await result(p, { gw: "Windia" });
  ok("world read and matching: ticked, no warning", (await cls(p, "st-world")) === "done" && /Windia, read from the game/.test(await txt(p, "st-world")) && await p.$eval("#hold", (e) => e.hidden));
  // a shop: prices beside each row
  const rows = { seller: "ShopGuy", rows: [
    { i: "Elixir", p: 700, q: 1, so: false, k: true, e: false }, { i: "Steel Ore", p: 30000, q: 10, so: false, k: true, e: false },
    { i: "Power Elixir", p: 5200, q: 1, so: false, k: true, e: false }, { i: "Work Gloves", p: 900000, q: 1, so: false, k: true, e: true, x: false }, { i: "Work Gloves", p: 4000, q: 1, so: false, k: true, e: true, x: true }, { i: "Mana Elixir", p: 100, q: 1, so: false, k: true, e: false }, { i: "Mana Elixir", p: 900, q: 1, so: false, k: true, e: false },
    { i: "Elixir", p: 5000, q: 1, so: true, k: true, e: false }, { i: "Asked Only", p: 100, q: 1, so: false, k: true, e: false }, { i: "Smudge", p: 5, q: 1, so: false, k: false, e: false }] };
  await result(p, { shop: true, rows });
  await p.waitForFunction(() => document.querySelectorAll("#shoprows tbody tr").length === 10);
  const t = await p.$$eval("#shoprows tbody tr", (trs) => trs.map((tr) => [...tr.cells].map((c) => c.textContent.trim())));
  ok("first shop: its step ticks and the table shows the seller", (await cls(p, "st-shop")) === "done" && (await txt(p, "shopname")) === "ShopGuy");
  ok("30% under shows as under", t[0][2] === "1,000" && t[0][3] === "30% under", JSON.stringify(t[0]));
  ok("a bundle is compared per piece: 3,000 each against 2,000 is 50% over", /3,000 each/.test(t[1][1]) && t[1][3] === "50% over", JSON.stringify(t[1]));
  ok("within 10% reads about right", t[2][3] === "about right", JSON.stringify(t[2]));
  ok("an equip shows the clean price, never a verdict, and says it needs a hover", t[3][2] === "4,200" && t[3][3] === "needs hover", JSON.stringify(t[3]));
  ok("an equip whose stats are read says so", t[4][3] === "stats read", JSON.stringify(t[4]));
  ok("under 15% of what it sells for is flagged to check, never called a deal", t[5][3] === "far under, check it", JSON.stringify(t[5]));
  ok("about right at 10% under: not a deal", t[6][3] === "10% under", JSON.stringify(t[6]));
  ok("a sold row gets no verdict", t[7][3] === "sold", JSON.stringify(t[7]));
  ok("an item priced only from asking prices shows no price", t[8][2] === "" && t[8][3] === "", JSON.stringify(t[8]));
  ok("a row the reader couldn't match says so and shows no price", t[9][2] === "" && t[9][3] === "not matched", JSON.stringify(t[9]));
  const dealRows = await p.$$eval("#shoprows tbody tr.deal", (x) => x.map((tr) => tr.cells[0].textContent));
  ok("25% or more under is called out as a deal, once, with one sound", dealRows.length === 1 && dealRows[0] === "Elixir" && (await p.evaluate(() => window.FMScan.beeps.length)) === 1, JSON.stringify(dealRows));
  await result(p, { shop: true, rows });
  await p.waitForTimeout(300);
  ok("the same deal read again makes no second sound", (await p.evaluate(() => window.FMScan.beeps.length)) === 1);
  ok("first shop ever from this browser: said once", !(await p.$eval("#firstcard", (e) => e.hidden)) && /ShopGuy's shop, 9 listings/.test(await txt(p, "firsttxt")), await txt(p, "firsttxt"));
  // hovers
  await emit(p, "counts", { hour: { listings: 9, shops: 1, sales: 0, stats: 2 }, today: { listings: 9, shops: 1, sales: 0, stats: 2 }, need: 5 });
  ok("hovers: 2 read and 5 waiting are both said", /5 equips still need a hover/.test(await txt(p, "need")) && /2 read today, 5 still need a hover/.test(await txt(p, "st-stats")) && (await cls(p, "st-stats")) === "done");
  await emit(p, "sent", Date.now());
  ok("sent: ticked with the time", (await cls(p, "st-sent")) === "done" && /Last sent at/.test(await txt(p, "st-sent")));
  await shot(p, "2-scanning");
  // the game names another world
  await p.evaluate(() => { window.FMScan.state.gw = "Zenith"; window.FMScan.state.hold = "world"; }); await result(p, { gw: "Zenith", hold: "world" });
  ok("mismatch: a red bar says nothing is being sent, and the world step turns red", !(await p.$eval("#hold", (e) => e.hidden)) && /The game says Zenith but this page is set to Windia\. Nothing is being sent\./.test(await txt(p, "hold")) && (await cls(p, "st-world")) === "bad");
  await shot(p, "3-world-mismatch");
  await p.click("#holdgo");
  ok("Switch: the game's world is taken for the session, the bar goes, the dropdown follows", (await p.evaluate(() => window.FMScan.calls.join())).includes("useGameWorld:Zenith") && await p.$eval("#hold", (e) => e.hidden) && (await p.$eval("#world", (e) => e.value)) === "Zenith" && (await cls(p, "st-world")) === "done");
  await result(p, { shop: true, rows });
  await p.waitForFunction(() => /real Zenith sales/.test(document.getElementById("shopnote").textContent));
  const tz = await p.$$eval("#shoprows tbody tr", (trs) => trs.map((tr) => [...tr.cells].map((c) => c.textContent.trim())));
  ok("in Zenith, Sells for is Zenith's own price, never Windia's", tz[0][2] === "800" && tz[0][3] === "13% under" && tz[1][2] === "3,000" && tz[3][2] === "9,000" && tz[8][2] === "", JSON.stringify(tz.slice(0, 4)));
  ok("in Zenith the note names Zenith's sales", /Sells for is Club FM's price from real Zenith sales\./.test(await txt(p, "shopnote")), await txt(p, "shopnote"));
  await shot(p, "6-zenith-prices");
  // Stop sums the session up
  await p.evaluate(() => { window.FMScan.nextCounts = { hour: { listings: 30, shops: 3, sales: 2, stats: 6 }, today: { listings: 30, shops: 3, sales: 2, stats: 6 }, need: 2 }; });
  await p.click("#stop");
  await p.waitForFunction(() => !document.getElementById("sumcard").hidden);
  ok("Stop: the session summary counts from where the session began", /1 shop opened, 21 new listings, 2 sales caught and 4 equip stats read/.test(await txt(p, "sumtxt")) && /2 equips you passed still need a hover/.test(await txt(p, "sumnote")), await txt(p, "sumtxt") + " | " + await txt(p, "sumnote"));
  // the try-out
  await p.setInputFiles("#shot", { name: "s.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64") });
  await p.waitForFunction(() => /No shop found/.test(document.getElementById("shotout").textContent));
  ok("try-out with no shop: says so, with the picture's size", /No shop found in that 800 × 600 picture/.test(await txt(p, "shotout")));
  await p.evaluate(() => { window.FMScan.nextTest = { shop: true, seller: "Maya", rows: 9, known: 8, fw: 1920, fh: 1080 }; });
  await p.setInputFiles("#shot", { name: "s.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64") });
  await p.waitForFunction(() => /You're set/.test(document.getElementById("shotout").textContent));
  ok("try-out with a shop: names it and counts its rows", /Read Maya's shop: 9 rows, 8 matched to items\. You're set\./.test(await txt(p, "shotout")));
  // the pop-out window beside the game (Chrome and Edge): the last shop moves there, keeps updating, and comes back
  if (await p.evaluate(() => !!window.documentPictureInPicture)) {
    await p.click("#start"); await result(p, { shop: true, rows });
    await p.waitForFunction(() => document.querySelectorAll("#shoprows tbody tr").length === 10);
    await p.click("#popout"); await p.waitForFunction(() => documentPictureInPicture.window && documentPictureInPicture.window.document.getElementById("shoprows"));
    await result(p, { shop: true, rows: { seller: "Other", rows: rows.rows.slice(0, 2) } });
    await p.waitForFunction(() => documentPictureInPicture.window.document.querySelectorAll("#shoprows tbody tr").length === 2);
    ok("pop-out: the last shop moves to the small window and keeps updating there", (await p.evaluate(() => documentPictureInPicture.window.document.getElementById("shopname").textContent)) === "Other" && await p.isVisible("#pipslot"));
    await p.evaluate(() => documentPictureInPicture.window.close()); await p.waitForFunction(() => !!document.getElementById("shopcard") && !document.getElementById("pipslot"));
    ok("pop-out: closing it brings the shop back to the page", (await p.$$eval("#shoprows tbody tr", (x) => x.length)) === 2);
  } else ok("pop-out: this browser has no small-window support, the button stays hidden", !(await p.isVisible("#popout")));
  ok("no page errors on a computer", p.errs.length === 0, p.errs.join("; "));
  await p.context().close();

  // ---- a browser that never picked a world: nothing is sent until it does, and the page says so
  for (const [wd, theme] of [[320, "light"], [360, "dark"], [768, "light"]]) {
    p = await open(b, { viewport: { width: wd, height: 800 }, colorScheme: theme }, true);
    await p.waitForFunction(() => /Ready/.test(document.getElementById("status").textContent));
    ok("never picked at " + wd + " px (" + theme + "): the bar and both buttons show, nothing slides sideways",
      await p.isVisible("#pick-Windia") && await p.isVisible("#pick-Zenith") && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) &&
      await p.evaluate(() => { const b = document.getElementById("hold").getBoundingClientRect(), z = document.getElementById("pick-Zenith").getBoundingClientRect(); return z.right <= b.right + 0.5 && z.left >= b.left - 0.5; }));
    await p.context().close();
  }
  p = await open(b, { viewport: { width: 1280, height: 900 } }, true);
  await p.waitForFunction(() => /Ready/.test(document.getElementById("status").textContent));
  ok("never picked: the World box says Pick your world, not Windia", (await p.$eval("#world", (e) => e.value)) === "" && /Pick your world/.test(await p.$eval("#world", (e) => e.selectedOptions[0].textContent)));
  // the bar is there from the start, before Start is pressed (02, Dec 26: a player could read for an hour unaware)
  ok("never picked, before Start: the bar asks which world, with a Windia and a Zenith button in it",
    !(await p.$eval("#hold", (e) => e.hidden)) && (await txt(p, "holdtxt")) === "Which world are you in?" && await p.isVisible("#pick-Windia") && await p.isVisible("#pick-Zenith") && !(await p.isVisible("#holdgo")), await txt(p, "hold"));
  ok("never picked, before Start: one plain line says nothing is sent until a pick and that closing the page loses it",
    (await txt(p, "holdsub")) === "Nothing is sent until your world is known. If you close this page first, your scans are lost." && !/kept/.test(await txt(p, "hold")), await txt(p, "holdsub"));
  ok("never picked, before Start: nothing is wrong yet, so the bar and the world step are calm, the world is asked once (no World box) and the green line says what comes first",
    (await p.$eval("#hold", (e) => e.classList.contains("calm"))) && !(await p.isVisible("#world")) && (await txt(p, "status")) === "Ready. Pick your world below, then press Start." && (await cls(p, "st-world")) === "" && /Not picked yet/.test(await txt(p, "st-world")), await txt(p, "st-world"));
  await shot(p, "4-no-world-before-start");
  await p.click("#start");
  ok("never picked, reading: the bar is red now", !(await p.$eval("#hold", (e) => e.classList.contains("calm"))));
  ok("never picked, reading: the line says reading but not sending, and isn't green (nothing is going up)", (await txt(p, "status")) === "Reading, but not sending yet." && (await cls(p, "status")) === "status", await txt(p, "status") + " | " + await cls(p, "status"));
  // the bar is an alert: its words are written once, not again at every look
  await p.evaluate(() => { window.__mut = 0; new MutationObserver((m) => { window.__mut += m.length; }).observe(document.getElementById("hold"), { subtree: true, childList: true, characterData: true, attributes: true }); new MutationObserver((m) => { window.__smut = (window.__smut || 0) + m.length; }).observe(document.getElementById("status"), { subtree: true, childList: true, characterData: true }); });
  await p.evaluate(() => { window.FMScan.state.chan = 3; window.FMScan.state.hold = "pick"; });
  for (let i = 0; i < 20; i++) await result(p, { fw: 1920, fh: 1080, found: true, ch: 3, hold: "pick" });
  ok("never picked: 20 looks write the bar and the green line 0 times (a screen reader says them once)", (await p.evaluate(() => window.__mut)) === 0 && !(await p.evaluate(() => window.__smut)), await p.evaluate(() => window.__mut + " / " + window.__smut));
  ok("never picked: the world step is red and says what to do", (await cls(p, "st-world")) === "bad" && /Not picked yet/.test(await txt(p, "st-world")), await txt(p, "st-world"));
  await p.evaluate((r) => { window.FMScan.state.last = r; }, rows); await result(p, { shop: true, rows, hold: "pick" });
  await p.waitForFunction(() => document.querySelectorAll("#shoprows tbody tr").length === 10 && document.getElementById("shopnote").textContent !== "");
  ok("never picked: no world's prices are compared (they could be the wrong world's), and the note says why",
    (await p.$$eval("#shoprows tbody tr", (trs) => trs.every((tr) => tr.cells[2].textContent === ""))) && /Pick your world to see what these sell for/.test(await txt(p, "shopnote")), await txt(p, "shopnote"));
  ok("never picked: no deal is called out and no sound", (await p.$$eval("#shoprows tbody tr.deal", (x) => x.length)) === 0 && (await p.evaluate(() => window.FMScan.beeps.length)) === 0);
  ok("never picked: no 'first shop sent' card (nothing went up)", await p.$eval("#firstcard", (e) => e.hidden));
  await shot(p, "5-no-world-picked");
  const canPick = await p.isVisible("#pick-Zenith");
  ok("never picked, reading: the bar's Zenith button is there to press", canPick);
  if (canPick) await p.click("#pick-Zenith"); else await p.evaluate(() => { const w = document.getElementById("world"); w.value = "Zenith"; w.dispatchEvent(new Event("change")); });
  await p.waitForFunction(() => document.querySelector("#shoprows tbody tr").cells[2].textContent !== "", null, { timeout: 5000 }).catch(() => {});
  ok("picking Zenith in the bar: the engine is told, the bar goes, the box shows Zenith and the Pick choice is gone",
    (await p.evaluate(() => window.FMScan.calls.join())).includes("setWorld:Zenith") && await p.$eval("#hold", (e) => e.hidden) && (await p.$eval("#world", (e) => e.value)) === "Zenith" && await p.$eval("#world-none", (e) => e.hidden));
  ok("picking Zenith: the world step shows the pick at once, not 'Not picked yet'", (await cls(p, "st-world")) === "" && /^World checked Zenith, from your pick above\. Open Change Channel again to check it against the game\.$/.test(await txt(p, "st-world")), await txt(p, "st-world"));
  ok("picking Zenith: the open shop shows Zenith's prices at once", (await p.$eval("#shoprows tbody tr", (tr) => tr.cells[2].textContent)) === "800" && /from real Zenith sales/.test(await txt(p, "shopnote")), await txt(p, "shopnote"));
  ok("picking Zenith: the shop drawn again calls no deal out loud (no sound, no Deal line; it was already open)",
    (await p.$$eval("#shoprows tbody tr.deal", (x) => x.length)) >= 1 && (await p.evaluate(() => window.FMScan.beeps.length)) === 0 && !/Deal in/.test(await p.$eval("#log", (e) => e.textContent)));
  ok("picking Zenith: the green line says reading as usual again", (await txt(p, "status")) === "Reading. Open shops in the Free Market as usual." && (await cls(p, "status")) === "status ok", await txt(p, "status") + " | " + await cls(p, "status"));
  await shot(p, "6-picked-zenith");
  ok("picking Zenith: the log says what was read so far goes to Zenith too", /What you read so far goes to Zenith's prices too\./.test(await p.$eval("#log", (e) => e.textContent)));
  await p.context().close();
  // the game names the world first: the box follows
  p = await open(b, { viewport: { width: 1280, height: 900 } }, true);
  await p.waitForFunction(() => /Ready/.test(document.getElementById("status").textContent));
  await p.click("#start");
  await p.evaluate(() => { window.FMScan.state.hold = "pick"; }); await result(p, { hold: "pick" });
  await p.evaluate(() => { window.FMScan.state.hold = null; window.FMScan.state.gw = "Zenith"; window.FMScan.picked = () => true; window.FMScan.world = () => "Zenith"; });
  await emit(p, "world", "Zenith"); await result(p, { gw: "Zenith", auto: "Zenith", log: ["The game says Zenith. What you read on this visit (4 listings) goes to Zenith's prices."] });
  ok("the game names Zenith first: the box shows Zenith, the bar goes, the step ticks", (await p.$eval("#world", (e) => e.value)) === "Zenith" && await p.$eval("#hold", (e) => e.hidden) && (await cls(p, "st-world")) === "done");
  ok("the game names Zenith first: the log says so", /The game says Zenith\. This page is set to Zenith from now on\./.test(await p.$eval("#log", (e) => e.textContent)));
  // Stop while no world is picked
  await p.context().close();
  p = await open(b, { viewport: { width: 1280, height: 900 } }, true);
  await p.waitForFunction(() => /Ready/.test(document.getElementById("status").textContent));
  await p.click("#start"); await p.evaluate(() => { window.FMScan.state.hold = "pick"; }); await result(p, { hold: "pick" });
  await p.evaluate(() => { window.FMScan.nextCounts = { hour: { listings: 4, shops: 1, sales: 0, stats: 0 }, today: { listings: 4, shops: 1, sales: 0, stats: 0 }, need: 0 }; });
  await emit(p, "counts", { hour: { listings: 0, shops: 0, sales: 0, stats: 0 }, today: { listings: 0, shops: 0, sales: 0, stats: 0 }, need: 0 });
  await p.click("#stop");
  await p.waitForFunction(() => !document.getElementById("sumcard").hidden);
  ok("Stop with no world picked: says nothing was sent yet and how to send it", /Nothing was sent yet: pick your world below\./.test(await txt(p, "status")) && /Nothing was sent yet: no world is picked\. Pick Windia or Zenith above and what you read goes up\. If you close this page first, it isn't sent\./.test(await txt(p, "sumnote")), await txt(p, "status") + " | " + await txt(p, "sumnote"));
  await shot(p, "7-stopped-no-world");
  await p.focus("#pick-Zenith"); await p.keyboard.press("Enter"); await p.waitForTimeout(250);
  ok("Stop, then a pick: no line on the page says any more that nothing was sent, the World box is back with the keyboard on it",
    (await txt(p, "status")) === "Stopped. Sending what you read…" && !/Nothing was sent/.test(await txt(p, "sumnote")) && await p.isVisible("#world") && (await p.evaluate(() => document.activeElement.id)) === "world", await txt(p, "status") + " | " + await txt(p, "sumnote"));
  ok("no page errors with no world picked", p.errs.length === 0, p.errs.join("; "));
  await p.context().close();

  // ---- a phone
  p = await open(b, { ...pw.devices["Pixel 7"] });
  await p.waitForSelector("#phonecard:not([hidden])");
  ok("phone: no Start button, a plain message and a copy-link button", !(await p.isVisible("#start")) && /can't share a game window/.test(await txt(p, "phonecard")) && await p.isVisible("#copylink") && !(await p.isVisible("#checkcard")));
  ok("phone: nothing scrolls sideways", await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await shot(p, "4-phone");
  ok("no page errors on a phone", p.errs.length === 0, p.errs.join("; "));
  await b.close();
  console.log(log.join("\n")); const f = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(f ? "\n" + f + " failed" : "\nall ok"); process.exit(f ? 1 : 0);
})();
