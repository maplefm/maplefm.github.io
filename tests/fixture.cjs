// Controlled market data for the site checks (Dec 15 2026).
//
// Why: 14 of 17 failed runs of the site checks in Dec 10 to 14 were tests that read the live market and failed when
// the market did not hold what they look for at that moment (no Work Gloves with crit listed, no Zenith listing, no
// Pan Lid under base). That is the market, not the code. With a pack, the same production board code runs against a
// recorded copy of the site's data, at the recorded moment, so the same commit gives the same answer every time.
//
//   FIXTURE=<pack>          replay: every data request is answered from tests/fixtures/<pack>, the page's clock starts
//                           at the moment the pack was recorded and runs on from there, nothing reaches the live data
//   FIXTURE_RECORD=<pack>   record: requests go to the live site and each first answer is saved into the pack
//   neither                 live: the test runs against the live market, as before (the live integration check)
//
// Only data is replayed. The page, its scripts and styles still come from this checkout, through each test's own
// routes, so what is tested is the real rendering and calculation code. A data request the pack does not hold is
// answered 404 and counted: misses() lists them, and a test can refuse to pass with any.
const fs = require("fs"), path = require("path"), zlib = require("zlib"), crypto = require("crypto");
const ROOT = path.join(__dirname, "fixtures");
const DATA = /^https:\/\/(raw\.githubusercontent\.com\/maplefm\/maplefm\.github\.io\/live\/data\/|maplefm\.gg\/(data\/|i\/missing\.json|download\/version\.json)|api\.maplefm\.gg\/)/;
const BUSTERS = ["t", "x", "v", "_", "d", "h", "cb", "since", "after"];   // cache-busting and clock-derived parameters: not part of what was asked for
const REPLAY = process.env.FIXTURE || "", RECORD = process.env.FIXTURE_RECORD || "", PACK = REPLAY || RECORD;
const missed = [];
function norm(u) { const x = new URL(u); BUSTERS.forEach((k) => x.searchParams.delete(k)); x.searchParams.sort(); const q = x.searchParams.toString(); return x.origin + x.pathname + (q ? "?" + q : ""); }
function load(pack) {
  const dir = path.join(ROOT, pack), f = path.join(dir, "index.json");
  return fs.existsSync(f) ? Object.assign(JSON.parse(fs.readFileSync(f, "utf8")), { dir }) : { dir, at: 0, entries: {} };
}
function save(ix) { fs.mkdirSync(ix.dir, { recursive: true }); fs.writeFileSync(path.join(ix.dir, "index.json"), JSON.stringify({ at: ix.at, note: ix.note || "", entries: ix.entries }, null, 1)); }
function body(ix, e) { return zlib.gunzipSync(fs.readFileSync(path.join(ix.dir, e.file))); }
// Dec 15 2026: a pack lives in a public repository for good, while the site only shows a listing until its seller takes
// it down. So the two answers that name people outside the game are scrubbed before they are saved: the player market's
// sellers (Discord id, name, picture, their own note and thread) and the supporters list. Items, prices, counts and
// times stay, so the page still has the same amount to draw. Board data (shop names, in-game seller names) is what the
// data branch of this same repository already publishes, and is kept.
function scrub(url, buf) {
  try {
    const u = new URL(url);
    if (u.hostname === "api.maplefm.gg" && u.pathname === "/market") {
      const j = JSON.parse(buf.toString("utf8"));
      (j.listings || []).forEach((l, i) => { const n = i + 1; l.id = ("000000000" + n).slice(-10); l.url = "https://maplefm.gg/market.html#l=" + l.id; l.ign = "Seller" + n; l.note = ""; l.detail = ""; l.shot = ""; l.thread = ""; l.seller = { id: "seller-" + n, name: "Seller " + n, avatar: "", trades: (l.seller && l.seller.trades) || 0 }; });
      return Buffer.from(JSON.stringify(j));
    }
    if (u.hostname === "api.maplefm.gg" && u.pathname === "/public/supporters") {
      const j = JSON.parse(buf.toString("utf8"));
      return Buffer.from(JSON.stringify((Array.isArray(j) ? j : []).map((x, i) => ({ ign: "Supporter" + (i + 1), name: "Supporter " + (i + 1), tier: x.tier, lifetime: !!x.lifetime }))));
    }
  } catch (e) { return Buffer.from(u_empty(url)); }
  return buf;
}
// an answer that should have been scrubbed and could not be read is saved empty, never as it came
function u_empty(url) { return /\/market/.test(url) ? '{"at":0,"listings":[]}' : "[]"; }
function scrubPack(pack) {
  const ix = load(pack); let n = 0;
  for (const [k, e] of Object.entries(ix.entries)) {
    if (!e.file) continue;
    const was = body(ix, e), now = scrub(k, was);
    if (!now.equals(was)) { fs.writeFileSync(path.join(ix.dir, e.file), zlib.gzipSync(now, { level: 9 })); e.bytes = now.length; n++; }
  }
  save(ix); return n;
}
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
      const e = ix.entries[k];
      const cors = { "access-control-allow-origin": req.headers().origin || "https://maplefm.gg", "access-control-allow-credentials": "true", "cache-control": "no-store" };
      if (!e) { missed.push(k); return r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"not in the fixture pack"}', headers: cors }); }
      return r.fulfill({ status: e.status, contentType: e.type, body: e.bytes ? body(ix, e) : "", headers: cors });
    });
  } else {
    if (!ix.at) ix.at = Date.now();
    ctx.on("response", async (res) => {
      try {
        const req = res.request(); if (req.method() !== "GET" || !DATA.test(res.url()) || /\.(gif|png|jpe?g|webp)$/.test(new URL(res.url()).pathname)) return;
        const k = norm(res.url()); if (ix.entries[k] || res.status() >= 500 || (res.status() >= 300 && res.status() < 400)) return;
        let buf = Buffer.alloc(0); try { buf = await res.body(); } catch (e) {}
        // the browser drops the body of a very large answer (the Windia snapshot is 24 MB): fetch that one again directly
        if (!buf.length && Number(res.headers()["content-length"] || 1) > 0) { ix.entries[k] = { pending: true }; try { buf = require("child_process").execFileSync("curl", ["-s", "-m", "240", "-H", "Origin: https://maplefm.gg", res.url()], { maxBuffer: 1 << 28 }); } catch (e) { delete ix.entries[k]; return; } } const file = crypto.createHash("sha1").update(k).digest("hex").slice(0, 16) + ".gz";
        buf = scrub(k, buf);
        ix.entries[k] = { status: res.status(), type: (res.headers()["content-type"] || "application/json").split(";")[0], file, bytes: buf.length };
        fs.mkdirSync(ix.dir, { recursive: true }); fs.writeFileSync(path.join(ix.dir, file), zlib.gzipSync(buf, { level: 9 })); save(ix);
      } catch (e) {}
    });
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
module.exports = { use, attach, load, save, body, norm, clock, scrub, scrubPack, misses: () => missed.slice(), mode: REPLAY ? "replay" : RECORD ? "record" : "live", pack: PACK, DATA, ROOT };
if (require.main === module && process.argv[2] === "scrub") console.log("scrubbed " + scrubPack(process.argv[3]) + " answer(s) in " + process.argv[3]);
