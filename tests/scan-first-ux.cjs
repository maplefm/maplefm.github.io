// The scan page's first minute (Dec 2 2026): a tick for each step, the world hold, hovers still wanted, what each
// item in the last shop sells for, the screenshot try-out, and an honest phone state. The scanner engine is replaced
// by a stand-in that lets the test play its events; the reader itself is covered by tests/scan-first.py.
// Run: NODE_PATH=$(npm root -g) node tests/scan-first-ux.cjs [chromium|webkit] [shots dir]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..") + "/";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const SHOTS = process.argv[3];
const STUB = `window.FMScan = (function () { var fns = [], S = { chan: null, gw: null, hold: null, counts: null }, world = "Windia", run = false;
  var F = { state: S, on: function (f) { fns.push(f); }, emit: function (k, d) { fns.forEach(function (f) { f(k, d); }); }, supported: function () { return true; }, chromium: function () { return true; },
    boot: function () { setTimeout(function () { F.emit("signed", null); F.emit("ready", {}); }, 0); }, start: function () { run = true; F.emit("started", { ready: true }); }, stop: function () { run = false; F.emit("stopped"); },
    running: function () { return run; }, isReady: function () { return true; }, name: function () { return ""; }, setName: function () {}, world: function () { return world; },
    setWorld: function (x) { world = x; F.calls.push("setWorld:" + x); }, useGameWorld: function () { world = S.gw; S.hold = null; F.calls.push("useGameWorld:" + S.gw); },
    sound: function () { return true; }, beeps: [], beep: function (k) { F.beeps.push(k); }, nextCounts: null, counts: function () { if (F.nextCounts) setTimeout(function () { F.emit("counts", F.nextCounts); }, 0); }, test: function (f) { F.calls.push("test:" + f.type); setTimeout(function () { F.emit("tested", F.nextTest); }, 0); }, calls: [], nextTest: { shop: false, fw: 800, fh: 600 } };
  return F; })();`;
const SUMMARY = JSON.stringify({ at: 1, rows: [
  { item: "Elixir", typ: 1000, kind: "sale", n: 50 }, { item: "Steel Ore", typ: 2000, kind: "sale", n: 50 }, { item: "Work Gloves", typ: 4200, kind: "sale", n: 50 },
  { item: "Power Elixir", typ: 5000, kind: "sale", n: 50 }, { item: "Mana Elixir", typ: 1000, kind: "sale", n: 50 }, { item: "Asked Only", typ: 9000, kind: "ask", n: 9 }] });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json" };
async function open(b, opts) {
  const ctx = await b.newContext(opts);
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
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
  await p.waitForFunction(() => /Zenith's own prices/.test(document.getElementById("shopnote").textContent));
  ok("in Zenith no Windia price is shown beside a row", (await p.$$eval("#shoprows tbody tr", (trs) => trs.every((tr) => tr.cells[2].textContent === ""))));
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
