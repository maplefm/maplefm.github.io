// A press counts even when new prices arrive between pressing and letting go: Report sold on both kinds of item cards, and
// a row of the price list; with the mouse, and with the Space key on a button. And the new prices are on the page right after. Recorded market, made-up seller; no real report
// is sent. Run: FIXTURE=market-a node tests/press-kept.cjs [phone,desk]
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webp": "image/webp" };
const cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, wait = (ms) => new Promise((r) => setTimeout(r, ms)); let n = 0, bad = 0;
const ok = (t, c, m) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + t + (c || m === undefined ? "" : " | " + JSON.stringify(m).slice(0, 400))); };
async function one(b, S, what, item) {
  const key = / with Space$/.test(what), say = S + " " + what, c = await b.newContext({ viewport: S === "phone" ? { width: 390, height: 664 } : { width: 1366, height: 900 }, serviceWorkers: "block" }), sent = []; let doc = null, asked = null;
  await c.addInitScript(() => { window.FM_HOLD = 0; }); await FX.use(c, {});   // a report is sent at once, not after its seconds for Undo
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/gone$/, (r) => { sent.push(r.request().postData()); return r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: '{"ok":true,"n":1}' }); });
  // the answer with the new price waits until the button is down
  await c.route(/\/data\/fast/, async (r) => { const d = doc; if (d) { doc = null; asked(); await d.go; } await r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ at: d ? d.at : Date.now(), docs: d ? [d.doc] : [] }) }).catch(() => {}); });
  const p = await c.newPage(), errs = []; p.on("pageerror", (e) => { if (!/access control checks/.test(e.message)) errs.push(e.message); });
  await p.goto("https://maplefm.gg/" + (what === "row" ? "" : "#item=" + encodeURIComponent(item)), { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && !fmD().preview && document.querySelector("#rows tr[data-item]"), null, { timeout: 90000 }); await wait(1500);
  const sel = what === "row" ? "#rows tr[data-item] .name, #rows tr[data-item] td:nth-child(2)" : "#ip .soldbtn", el = p.locator(sel).first(); await el.waitFor({ timeout: 30000 });
  if (what === "row") item = await p.evaluate(() => document.querySelector("#rows tr[data-item]").dataset.item);
  const at = await p.evaluate(() => Date.now()), low = await p.evaluate((i) => Math.round((fmD().byName[i].typ || 1e6) * 0.93) + 1, item);
  let go; const turn = new Promise((r) => { asked = r; }); doc = { at, go: new Promise((r) => { go = r; }), doc: { at, src: "watcher-shop", who: "Guest", rows: [{ s: "BriskWrenZz", i: item, p: low, q: 1, t: Math.floor(at / 1000) - 900, r: "FM12", c: 9 }] } }; await turn;
  await el.scrollIntoViewIfNeeded(); await wait(500); const x = await el.boundingBox(); await p.mouse.move(x.x + Math.min(20, x.width / 2), x.y + x.height / 2); if (key) { await el.focus(); await p.keyboard.down("Space"); } else await p.mouse.down(); go();
  const inn = await p.waitForFunction((i) => fmD().byName[i].buy.some((l) => l.s === "BriskWrenZz"), item, { timeout: 5000 }).then(() => true, () => false); await wait(600); if (key) await p.keyboard.up("Space"); else await p.mouse.up(); await wait(1600);
  ok(say + ": the new price came while the button was down", inn);
  if (what === "row") ok(say + ": the row pressed opens its item", await p.evaluate((i) => decodeURIComponent(location.hash) === "#item=" + i, item), await p.evaluate(() => location.hash)); else ok(say + ": the report is sent, once", sent.length === 1, sent.length);
  ok(say + ": the new price is on the page afterwards", await p.waitForFunction(() => /BriskWrenZz/.test(document.getElementById("ip").textContent) || /BriskWrenZz/.test(document.getElementById("side").textContent) || (window.FMEQB && FMEQB.current() && FMEQB.current().copies.some((c) => c.seller === "BriskWrenZz")), null, { timeout: 5000 }).then(() => true, () => false));
  ok(say + ": no script errors", !errs.length, errs); await c.close();
}
// the answer to one report comes while the next one is being pressed
async function next(b, S, item) {
  const say = S + " two reports in a row", c = await b.newContext({ viewport: S === "phone" ? { width: 390, height: 664 } : { width: 1366, height: 900 }, serviceWorkers: "block" }), sent = []; let go; const turn = new Promise((r) => { go = r; });
  await c.addInitScript(() => { window.FM_HOLD = 0; }); await FX.use(c, {});
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/gone$/, async (r) => { sent.push(r.request().postData()); if (sent.length === 1) await turn; return r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: '{"ok":true,"n":1}' }).catch(() => {}); });
  const p = await c.newPage(); await p.goto("https://maplefm.gg/#item=" + encodeURIComponent(item), { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && !fmD().preview, null, { timeout: 90000 }); await p.waitForSelector("#ip .soldbtn", { timeout: 30000 }); await wait(1500);
  const L = p.locator("#ip .soldbtn"), n0 = await L.count(); await L.first().click(); await wait(500); const el = L.nth(2); await el.scrollIntoViewIfNeeded(); await wait(400); const x = await el.boundingBox(); await p.mouse.move(x.x + 20, x.y + x.height / 2); await p.mouse.down(); await wait(80); go(); await wait(700); await p.mouse.up(); await wait(1500);
  ok(say + ": both are sent, each once", n0 > 3 && sent.length === 2 && sent[0] !== sent[1], [n0, sent]); await c.close();
}
(async () => {
  const b = await pw[ENG].launch({ proxy: { server: "http://127.0.0.1:9" } });
  for (const S of (process.argv[2] || "phone,desk").split(",")) for (const [w, i] of [["equipment card", "Work Gloves"], ["item card", "Gloves Attack Scroll: Intermediate"], ["row", ""], ["equipment card with Space", "Work Gloves"], ["item card with Space", "Gloves Attack Scroll: Intermediate"]]) await one(b, S, w, i).catch((e) => ok(S + " " + w + ": crashed", false, e.message.replace(/\x1b\[\d+m/g, "").slice(0, 400)));
  for (const S of (process.argv[2] || "phone,desk").split(",")) await next(b, S, "Gloves Attack Scroll: Intermediate").catch((e) => ok(S + " two reports in a row: crashed", false, e.message.slice(0, 300)));
  await b.close(); console.log(bad ? bad + " of " + n + " failed" : "all " + n + " passed"); process.exit(bad ? 1 : 0);
})();
