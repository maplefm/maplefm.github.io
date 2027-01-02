// Controlled market data for the site checks (Dec 15 2026).
//
// Why: 14 of 17 failed runs of the site checks in Dec 10 to 14 were tests that read the live market and failed when
// the market did not hold what they look for at that moment (no Work Gloves with crit listed, no Zenith listing, no
// Pan Lid under base). That is the market, not the code. With a pack, the same production board code runs against a
// recorded copy of the site's data, at the recorded moment, so the same commit gives the same answer every time.
//
//   FIXTURE=<pack>          replay: every data request is answered from tests/fixtures/<pack>, the page's clock starts
//                           at the moment the pack was recorded and runs on from there, nothing reaches the live data
//   recording               node tests/record-pack.cjs <pack>: every answer is rebuilt under tests/privacy.cjs in memory,
//                           and only then written. A test never records.
//   neither                 live: the test runs against the live market, as before (the live integration check)
//
// Only data is replayed. The page, its scripts and styles still come from this checkout, through each test's own
// routes, so what is tested is the real rendering and calculation code. A data request the pack does not hold is
// answered 404 and counted: misses() lists them, and a test can refuse to pass with any.
const fs = require("fs"), path = require("path"), zlib = require("zlib"), crypto = require("crypto");
const ROOT = path.join(__dirname, "fixtures"), SITE = process.env.ROOT || path.join(__dirname, "..");   // SITE: the copy of the site under test
const DATA = /^https:\/\/(raw\.githubusercontent\.com\/maplefm\/maplefm\.github\.io\/live\/data\/|maplefm\.gg\/(data\/|assets\/(equip-(b1|roll)|deals|navback|front)\.|i\/missing\.json|download\/version\.json)|api\.maplefm\.gg\/)/;
const BUSTERS = ["t", "x", "v", "_", "d", "h", "cb", "since", "after", "m"];   // cache-busting and clock-derived parameters: not part of what was asked for
const REPLAY = process.env.FIXTURE || "", RECORD = process.env.FIXTURE_RECORD || "", PACK = REPLAY || RECORD;
const missed = [];
// data/ files that are part of the site itself (shipped in this repository, not recorded market data). The equipment card
// (assets/equip-view.js, PR 969) loads the registry from here; without this a pack made before it could not answer.
// files the site serves from this checkout (newer than any recorded pack): the B1 equipment card and what it reads
// data/sitesearch.json: the site search index (names, levels, maps and drops, no prices), built with the pages; a pointer
// that rests over a search box loads it, so any page test may ask for it
const SITE_FILES = ["data/equip-registry.json", "data/fmrooms.json", "data/sitesearch.json", "data/equip-rolls.public.json", "assets/equip-b1.js", "assets/equip-b1.css", "assets/equip-roll.js", "assets/deals.js", "assets/deals.css", "assets/navback.js", "assets/front.js", "assets/front.css"];
const SITE_TYPE = { json: "application/json", js: "text/javascript", css: "text/css" };
// data files the page started reading after a pack was recorded. Replaying a pack made before that day, the faithful answer
// is the one the live site gave then: the file did not exist (404), which the page must handle. Not counted as a miss.
// A pack recorded on or after that day must hold the file (tests/record-pack.cjs records it), or the miss fails loudly.
//   stream-worlds-public.json: Twitch channels playing Zenith, hashes only (tools/streamworld.py, S1, Dec 20 2026)
//   prices-<world>.json: the small price files (tools/vault.py public_prices, Dec 22 2026)
//   scan-<world>.json: when a shop was last scanned, for the header's Live sign (assets/head.js, Dec 27 2026)
//   hourly-<world>.json: hourly sales behind the price charts of equipment (tools/hourly.py, Dec 27 2026)
//   summary-zenith-public.json: Zenith's first prices (assets/board.js remotePreview, Dec 25 2026)
//   hourly-<world>.json: the hourly sales behind the equipment charts (tools/hourly.py, Dec 27 2026)
//   daychange-<world>.json: price changes over full days (tools/daychange.py, Jan 1 2027)
const LATER = { "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/daychange-windia.json": Date.parse("2027-01-31T00:00:00Z"),
  "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/daychange-zenith.json": Date.parse("2027-01-31T00:00:00Z"),
  "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/summary-zenith-public.json": Date.parse("2026-12-28T00:00:00Z"),
  "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/stream-worlds-public.json": Date.parse("2026-12-20T00:00:00Z"),
  "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/prices-windia.json": Date.parse("2026-12-27T00:00:00Z"),
  "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/prices-zenith.json": Date.parse("2026-12-27T00:00:00Z"),
  "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/hourly-windia.json": Date.parse("2026-12-31T00:00:00Z"),
  "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/hourly-zenith.json": Date.parse("2026-12-31T00:00:00Z"),
  "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/scan-windia.json": Date.parse("2026-12-31T00:00:00Z"),
  "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/scan-zenith.json": Date.parse("2026-12-31T00:00:00Z") };
// the page names its world in every ask for the finished board (Jan 1 2027); packs made before hold Windia's without one
function norm(u) { const x = new URL(u); if (/^\/data\/(snap|snap-status|card)$/.test(x.pathname) && x.searchParams.get("w") === "windia") x.searchParams.delete("w"); BUSTERS.forEach((k) => x.searchParams.delete(k)); x.searchParams.sort(); const q = x.searchParams.toString(); return x.origin + x.pathname + (q ? "?" + q : ""); }
function load(pack) {
  const dir = path.join(ROOT, pack), f = path.join(dir, "index.json");
  return fs.existsSync(f) ? Object.assign(JSON.parse(fs.readFileSync(f, "utf8")), { dir }) : { dir, at: 0, entries: {} };
}
function body(ix, e) { return zlib.gunzipSync(fs.readFileSync(path.join(ix.dir, e.file))); }
// What a pack may hold is decided in one place, tests/privacy.cjs. A pack is written only by writePack() below, and only
// from answers that module has rebuilt or checked. Nothing a site answered is ever written to disk as it came.
const privacy = require("./privacy.cjs");
function writePack(pack, at, rawEntries, note) {
  const res = privacy.sanitize(rawEntries, { root: path.join(__dirname, "..") });      // throws, and then nothing is written
  const dir = path.join(ROOT, pack), tmp = dir + ".new-" + process.pid;
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
  const entries = {};
  for (const e of res.entries) {
    const file = crypto.createHash("sha1").update(e.url).digest("hex") + ".gz";
    fs.writeFileSync(path.join(tmp, file), zlib.gzipSync(e.buf, { level: 9 }));
    entries[e.url] = { status: 200, type: e.type, file, bytes: e.buf.length };
  }
  fs.writeFileSync(path.join(tmp, "vocab.txt.gz"), zlib.gzipSync(Buffer.from(res.vocab.join("\n")), { level: 9 }));
  fs.writeFileSync(path.join(tmp, "index.json"), JSON.stringify({ at, standard: 2, note: note || "", entries }, null, 1));
  const bad = privacy.verify(tmp);                                                      // the written pack is checked as a reader would see it
  if (bad.length) { fs.rmSync(tmp, { recursive: true, force: true }); throw new privacy.PrivacyError("written_pack_failed_its_own_check: " + bad[0]); }
  fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
  return res.report;
}
// rebuild an existing pack under the current standard, from its own contents (used once, Dec 15 2026, and by tests)
function rebuildPack(pack) {
  const ix = load(pack), raw = [];
  for (const [url, e] of Object.entries(ix.entries)) raw.push({ url, status: e.status, type: e.type, buf: e.bytes ? body(ix, e) : Buffer.alloc(0) });
  return writePack(pack, ix.at, raw, ix.note);
}
// node-side time for a test: the pack's clock in replay, the real one otherwise. A test that builds a link or a time on
// the node side must use this, or the page (on the pack's clock) and the test drift apart as the pack ages.
const T0 = Date.now();
function now() { if (!REPLAY) return Date.now(); const ix = load(PACK); return ix.at + (Date.now() - T0); }
// the page's clock: starts at the pack's moment and runs on at normal speed, the same in every page of the test
function clock(at) {
  const off = at - Date.now();
  return "(() => { const D = Date, off = " + off + "; function F(...a) { if (!new.target) return new D(D.now() + off).toString(); return a.length ? new D(...a) : new D(D.now() + off); }"
    + " F.now = () => D.now() + off; F.parse = D.parse; F.UTC = D.UTC; F.prototype = D.prototype; self.Date = F; })();";
}

async function use(ctx, opts) {
  opts = opts || {};
  if (!PACK) return null;
  const ix = opts.index || load(PACK);
  if (REPLAY) {
    if (!ix.at) throw new Error("fixture pack " + PACK + " is missing or empty");
    await ctx.addInitScript(clock(ix.at));
    await ctx.route(DATA, async (r) => {
      const req = r.request(), k = norm(req.url());
      if (req.method() !== "GET") return r.fulfill({ status: 204, body: "" });
      // pictures are not market data: a blank one stands in, so a sprite that happens to be asked for never matters
      if (/\.(gif|png|jpe?g|webp)$/.test(new URL(req.url()).pathname) && !ix.entries[k]) return r.fulfill({ status: 200, contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==", "base64") });
      // a test may stand in its own answer for one address (for example the fast lane, to add controlled listings)
      if (opts.override && opts.override[k]) { const had = ix.entries[k], o = opts.override[k](had && had.bytes ? body(ix, had).toString() : null, ix); return r.fulfill({ status: 200, contentType: "application/json", body: typeof o === "string" ? o : JSON.stringify(o), headers: { "access-control-allow-origin": req.headers().origin || "https://maplefm.gg", "access-control-allow-credentials": "true", "cache-control": "no-store" } }); }
      // site files that live under data/ in this checkout (not market data): served from the checkout, like the page itself
      const own = SITE_FILES.find((f) => new URL(req.url()).host === "maplefm.gg" && new URL(req.url()).pathname === "/" + f);
      if (own && fs.existsSync(path.join(SITE, own))) return r.fulfill({ status: 200, contentType: SITE_TYPE[own.split(".").pop()] || "application/octet-stream", body: fs.readFileSync(path.join(SITE, own)) });
      // the same for the site's own cut-out pictures: none is known, so the page shows an item without one
      if (/\/live\/data\/icons\/[a-z0-9]+\.json$/.test(new URL(req.url()).pathname) && !ix.entries[k]) return r.fulfill({ status: 200, contentType: "application/json", body: /index\.json$/.test(new URL(req.url()).pathname) ? "[]" : "{}", headers: { "access-control-allow-origin": "*" } });
      // the second place the page looks for the item list, only when the first answer was cut off (a page closed or loaded
      // again in that moment): the site's own copy, which is the same list, so it is no gap in the pack
      const e = ix.entries[k] || (new URL(req.url()).host === "maplefm.gg" && new URL(req.url()).pathname === "/data/itemdb.json" && ix.entries["https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/itemdb.json"]);
      const cors = { "access-control-allow-origin": req.headers().origin || "https://maplefm.gg", "access-control-allow-credentials": "true", "cache-control": "no-store" };
      // the server's own time, asked for since Dec 23 2026 when a page opens (assets/board.js, clockAsk). It is never market
      // data, so no pack holds it: the server would have given the time it was, which here is the pack's clock
      if (!e && k === "https://api.maplefm.gg/data/sig") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ at: ix.at + (Date.now() - T0) }), headers: cors });
      // the second place the page looks for the newest upload's stamp, only when the server's answer above came without one:
      // no pack holds it, so it stays unanswered as before, and how fast the machine under the test is no longer decides if that counts
      if (!e && k === "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/live.sig") return r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"no stamp in a recorded pack"}', headers: cors });
      if (!e && LATER[k] && ix.at < LATER[k]) return r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"not yet on the site when the pack was recorded"}', headers: cors });
      if (!e) { missed.push(k); return r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"not in the fixture pack"}', headers: cors }); }
      return r.fulfill({ status: e.status, contentType: e.type, body: e.bytes ? body(ix, e) : "", headers: cors });
    });
  } else {
    // Recording is not done from inside a test any more. A test writes one answer at a time, and a pack has to be
    // rebuilt as a whole so that one person gets one made-up name everywhere. Use: node tests/record-pack.cjs <pack>
    throw new Error("FIXTURE_RECORD is retired: record with  node tests/record-pack.cjs " + PACK);
  }
  return ix;
}
// every context a test opens on this browser gets the pack
function attach(browser) {
  if (!PACK) return browser;
  const ix = load(PACK), make = browser.newContext.bind(browser);
  browser.newContext = async (o) => { const c = await make(o); await use(c, { index: ix, override: attach.override }); return c; };
  return browser;
}
// on controlled data a request the pack cannot answer is a fault in the pack or a new read in the page: fail loudly
process.on("exit", () => { if (REPLAY && missed.length) { console.log("FAIL the fixture pack " + PACK + " could not answer: " + [...new Set(missed)].join(", ")); process.exitCode = 1; } });
module.exports = { use, attach, load, body, norm, clock, now, writePack, rebuildPack, misses: () => missed.slice(), mode: REPLAY ? "replay" : RECORD ? "record" : "live", pack: PACK, DATA, ROOT };
if (require.main === module && process.argv[2] === "rebuild") { try { console.log("rebuilt " + process.argv[3] + ": " + JSON.stringify(rebuildPack(process.argv[3]))); } catch (e) { console.log("FAIL " + e.message + ". Nothing was written."); process.exit(1); } }
