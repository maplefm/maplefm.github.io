// The page names its world in every ask for the finished board, Windia too (Jan 1 2027): /data/snap, /data/snap-status and
// /data/card. The server here is strict: a world that is missing or misspelled gets a 400, as the new one will. Recorded
// market pack. OLD=1 looks the other way round: a tab opened before this change, against the strict server, must say what it
// has and never show the other world's prices.
// Run: NODE_PATH=$(npm root -g) node tests/board-names-world.cjs     ENGINE=webkit|firefox
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium", OLD = !!process.env.OLD;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
let bad = 0, n = 0; const ok = (t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + ": " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note).slice(0, 400))); };
const HDR = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
(async () => {
  const b = await pw[ENG].launch();
  async function open(at, saved) {
    const c = await b.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: "block" }), asked = [], refused = [];
    if (saved) await c.addInitScript((w) => { try { if (!sessionStorage.getItem("s")) { sessionStorage.setItem("s", "1"); localStorage.setItem("fm-world", w); } } catch (e) {} }, saved);
    await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
    const ix = await FX.use(c, {});
    await c.route(/^https:\/\/api\.maplefm\.gg\/data\/(snap|snap-status|card)(\?|$)/, (r) => {
      const u = new URL(r.request().url()), w = u.searchParams.get("w"), what = u.pathname.slice(6); asked.push(what + ":" + w);
      if (w !== "windia" && w !== "zenith") { refused.push(u.pathname + u.search); return r.fulfill({ status: 400, contentType: "application/json", headers: HDR, body: '{"error":"world"}' }); }
      const e = ix.entries["https://api.maplefm.gg/data/" + (what === "card" ? "snap" : what) + (w === "zenith" ? "?w=zenith" : "")];
      return r.fulfill({ status: 200, contentType: e.type, headers: HDR, body: FX.body(ix, e) });
    });
    await c.route(/^https:\/\/(api\.maplefm\.gg\/me\/quests|maplefm\.gg\/data\/play\.json)/, (r) => r.fulfill({ status: 404, contentType: "application/json", headers: HDR, body: "{}" }));   // newer than the pack
    await c.route(/^https:\/\/classicrank\.com\//, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
    const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => { if (!/^ResizeObserver loop|access control checks/.test(e.message)) p.errs.push(e.message); });
    await p.goto("https://maplefm.gg" + at, { waitUntil: "domcontentloaded" }); return { c, p, asked, refused };
  }
  const full = (p, t) => p.waitForFunction(() => window.fmD && fmD() && !fmD().preview && document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: t || 60000 }).then(() => 1, () => 0);
  const at = (p) => p.evaluate(() => { const D = window.fmD && fmD(); return { alt: document.body.classList.contains("altworld"), snap: !!(D && D.snap), n: D ? D.list.length : 0 }; });
  if (OLD) {
    const { c, p, refused } = await open("/"); const f = await full(p, 45000), a = await at(p), t = await p.evaluate(() => document.body.innerText.slice(0, 1500));
    console.log(JSON.stringify({ full: f, at: a, refused, rows: await p.locator("#rows tr[data-item]").count(), errs: p.errs })); console.log(t.replace(/\s+/g, " ").slice(0, 700)); await c.close();
  } else {
    for (const [name, addr, saved, want] of [["no world picked", "/", null, "windia"], ["Windia in the address, Zenith saved", "/?w=windia", "Zenith", "windia"], ["Zenith in the address", "/?w=zenith", null, "zenith"], ["Zenith saved", "/", "Zenith", "zenith"], ["a misspelled world in the address", "/?w=zenit", null, "windia"]]) {
      const { c, p, asked, refused } = await open(addr, saved), f = await full(p), a = await at(p); await p.waitForTimeout(1500);
      ok(name + ": the board comes, from the server, nothing refused", f && a.snap && a.alt === (want === "zenith") && !refused.length, [f, a, refused]);
      ok(name + ": the first board and its status are asked for by name", asked.find((x) => /^snap:/.test(x)) === "snap:" + want && asked.find((x) => /^snap-status:/.test(x)) === "snap-status:" + want, asked);
      if (name === "no world picked") {
        const k = asked.length; for (const w of ["Zenith", "Windia"]) { await p.locator('#worldsw button[data-world="' + w + '"]').click(); await p.waitForFunction((z) => document.body.classList.contains("altworld") === z && !fmD().preview, w === "Zenith", { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(1200); const z = await at(p); ok("switched to " + w + ": its own board", z.alt === (w === "Zenith") && z.snap, z); }
        ok("switching: every ask named a world", !refused.length, [refused, asked.slice(k)]);
      }
      ok(name + ": no script errors", !p.errs.length, p.errs); await c.close();
    }
    for (const w of ["windia", "zenith"]) {   // the item's window on another page
      const { c, p, asked, refused } = await open("/quests.html?open=" + encodeURIComponent("Work Gloves") + "&openw=" + w, w === "zenith" ? "Windia" : "Zenith"); await p.waitForTimeout(6000);
      const cards = asked.filter((x) => /^card:/.test(x)); ok("item window, " + w + ": its prices are asked for by world, nothing refused", cards.length > 0 && cards.every((x) => x === "card:" + w) && !refused.length, [asked, refused]); await c.close();
    }
    const { c, asked, refused, p } = await open("/how-it-works.html"); await p.waitForTimeout(2000); ok("How it works: names its world", asked.includes("snap-status:windia") && !refused.length, [asked, refused]); await c.close();
  }
  await b.close(); if (!OLD) { console.log(bad ? bad + " of " + n + " FAILED" : "all " + n + " passed"); process.exit(bad ? 1 : 0); }
})().catch((e) => { console.log("CRASH " + e.message); process.exit(1); });
