// Separate equipment copies stay separate, and one copy seen again stays one (finding O, Dec 21 2026).
// A shop can hold several copies of the same item at the same price. Each look at the shop counts them, and before this
// fix every copy took the FIRST copy's stats: two Work Gloves at 1.5M (3 ATT crit 1, and 2 ATT crit 2) both showed
// 3 ATT crit 1, and pages that drop exact repeats then merged them into one. The recorded pack (market-a) has 16 such
// groups in one look, among them Vaulter 2000 63/62/62 ATT shown as 63/63/63.
// The board here is built by the page itself from synthetic rows only (no server board), with the code the pump runs.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/equip-copies.cjs [print]
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..") + "/", fx = require("./fixture.cjs");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && note !== "" ? " | " + note : ""));
if (fx.mode !== "replay") { console.log("FAIL equip-copies needs FIXTURE=<pack>: it only makes sense on controlled data"); process.exit(1); }
const ix = fx.load(fx.pack), T = Math.floor(ix.at / 1000);
const GL = "Work Gloves", SL = "Steel Slain", DS = "Dark Shadow";
const row = (i, s, p, o) => Object.assign({ s, i, p, q: 1, t: T - 600, _o: 0, r: "FM3", c: 7 }, o || {});
const st = (o) => Object.assign({ SLOTS: 7, UP: 0 }, o);
// look 1 (10 min ago) and look 2 (5 min ago) are separate uploads, as two passes of a scanner are
const look1 = [
  // 1. two copies in one shop, same seller and price, different ATT, crit and slots
  row(GL, "SynthGlover", 1500000, { _o: 0, x: { ATT: 3, CRIT: 1, WDEF: 6, SLOTS: 2, UP: 3 } }),
  row(GL, "SynthGlover", 1500000, { _o: 1, x: { ATT: 2, CRIT: 2, WDEF: 6, SLOTS: 3, UP: 2 } }),
  // 2. three tops, same LUK, two W.DEF rolls: the two identical ones are still two copies
  row(DS, "SynthTriple", 65000, { _o: 0, x: st({ LUK: 4, WDEF: 49 }) }),
  row(DS, "SynthTriple", 65000, { _o: 1, x: st({ LUK: 4, WDEF: 50 }) }),
  row(DS, "SynthTriple", 65000, { _o: 2, x: st({ LUK: 4, WDEF: 49 }) }),
  // 3. one copy, seen again in look 2: one listing
  row(SL, "SynthRepeat", 3000000, { x: st({ ATT: 36 }) }),
  // 5. two copies open now; look 2 shows the 36 sold, look 3 both sold: the second sale is the 34
  row(SL, "SynthSeller", 1900000, { _o: 0, t: T - 1800, x: st({ ATT: 36 }) }),
  row(SL, "SynthSeller", 1900000, { _o: 1, t: T - 1800, x: st({ ATT: 34 }) }),
  // 6. two copies, the second one's stats not read: it stays unread, never borrows the first one's
  row(GL, "SynthHalfRead", 1400000, { _o: 0, x: { ATT: 2, CRIT: 1, WDEF: 6, SLOTS: 4, UP: 1 } }),
  row(GL, "SynthHalfRead", 1400000, { _o: 1 }),
  // 8. two identical copies sold in one look: the card shows them as one copy of two, and the price evidence counts two sales
  row(SL, "SynthTwins", 2500000, { _o: 0, so: 1, x: st({ ATT: 37 }) }),
  row(SL, "SynthTwins", 2500000, { _o: 1, so: 1, x: st({ ATT: 37 }) }),
  // 7. one copy whose stats one pass did not read: the other pass's read belongs to it
  row(SL, "SynthOneCopy", 2100000, { x: st({ ATT: 35 }) }),
];
const look2 = [
  row(SL, "SynthRepeat", 3000000, { t: T - 300, x: st({ ATT: 36 }) }),
  row(SL, "SynthSeller", 1900000, { _o: 0, t: T - 1200, so: 1, x: st({ ATT: 36 }) }),
  row(SL, "SynthSeller", 1900000, { _o: 1, t: T - 1200, x: st({ ATT: 34 }) }),
  row(SL, "SynthOneCopy", 2100000, { t: T - 300 }),
];
const look3 = [
  // the 36 already counted as sold in look 2 is listed first again: the new sale is the 34
  row(SL, "SynthSeller", 1900000, { _o: 0, t: T - 900, so: 1, x: st({ ATT: 36 }) }),
  row(SL, "SynthSeller", 1900000, { _o: 1, t: T - 900, so: 1, x: st({ ATT: 34 }) }),
];
// 4. the same copy reported by two scanners in the same minute
const otherScanner = [row(SL, "SynthRepeat", 3000000, { t: T - 290, x: st({ ATT: 36 }) })];
const doc = (rows, who, at) => ({ at: new Date(at || ix.at).toISOString(), src: "watcher-shop", who: who || "Partner", inbox: "fast-fixture", day: new Date(ix.at).toISOString().slice(0, 10), fast: 1, rows });
const nul = () => "null";
fx.attach.override = { "https://api.maplefm.gg/data/snap": nul, "https://api.maplefm.gg/data/snap?w=zenith": nul, "https://api.maplefm.gg/data/sig": () => ({ v: 1 }),
  "https://api.maplefm.gg/data/fast": () => ({ at: ix.at, docs: [] }), "https://api.maplefm.gg/data/fast?world=zenith": () => ({ at: ix.at, docs: [] }),
  "https://api.maplefm.gg/data/live": () => ({ "data/inbox.json": [doc(look1, "Partner", ix.at - 600e3), doc(look2, "Partner", ix.at - 300e3), doc(look3, "Partner", ix.at - 200e3), doc(otherScanner, "SynthScanner", ix.at - 290e3)] }),
  "https://api.maplefm.gg/data/live?world=zenith": () => ({ "data/inbox-zenith.json": [] }) };
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css|equip-[a-z-]+\.js)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(R + f) }); });
(async () => {
  const b = fx.attach(await pw.chromium.launch()), ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' })); await local(ctx);
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  // ?equip=cur: cases 7-8 check the card before B1 (assets/equip-view.js), still the fallback; B1 has its own check
  await p.goto("https://maplefm.gg/?equip=cur", { waitUntil: "load" });
  await p.waitForFunction((n) => window.fmD && window.fmD() && !window.fmD().snap && !window.fmD().preview && window.fmD().byName[n] && window.fmD().L, SL, { timeout: 90000 });
  const got = await p.evaluate(() => {
    const L = window.fmD().L || [], pick = (s, so) => L.filter((l) => l.s === s && !l.chat && (so == null || !!l.so === so));
    const sx = (l) => { const x = l.x || {}; return ["ATT", "CRIT", "LUK", "WDEF", "SLOTS"].filter((k) => typeof x[k] === "number").map((k) => k + x[k]).join(" ") || "unread"; };
    const out = {}; ["SynthGlover", "SynthTriple", "SynthRepeat", "SynthSeller", "SynthHalfRead", "SynthOneCopy", "SynthTwins"].forEach((s) => { out[s] = { open: pick(s, false).map(sx).sort(), sold: pick(s, true).map(sx).sort() }; });
    return out;
  });
  if (process.argv[2] === "print") console.log(JSON.stringify(got, null, 1));
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const g = got.SynthGlover; ok("1. two gloves, one seller, one price, different stats: two copies, each with its own stats", eq(g.open, ["ATT2 CRIT2 WDEF6 SLOTS3", "ATT3 CRIT1 WDEF6 SLOTS2"]), JSON.stringify(g.open));
  const t = got.SynthTriple; ok("2. three Dark Shadows, same LUK, W.DEF 49/50/49: three copies, the two identical ones both kept", eq(t.open, ["LUK4 WDEF49 SLOTS7", "LUK4 WDEF49 SLOTS7", "LUK4 WDEF50 SLOTS7"]), JSON.stringify(t.open));
  const r = got.SynthRepeat; ok("3+4. one copy seen in two looks and by a second scanner: one listing, not three", r.open.length === 1 && r.sold.length === 0, JSON.stringify(r));
  const s = got.SynthSeller; ok("5. two copies sold one after the other: one sale of each, the second is the 34 (not the 36 twice)", eq(s.sold, ["ATT34 SLOTS7", "ATT36 SLOTS7"]) && s.open.length === 0, JSON.stringify(s));
  const h = got.SynthHalfRead; ok("6. two copies, one unread: the unread one stays unread", eq(h.open, ["ATT2 CRIT1 WDEF6 SLOTS4", "unread"]), JSON.stringify(h.open));
  const o = got.SynthOneCopy; ok("7. one copy, one pass without stats: the copy keeps its read stats", eq(o.open, ["ATT35 SLOTS7"]), JSON.stringify(o.open));
  // the equipment card counts copies the same way (assets/equip-view.js keeps a count of identical copies)
  await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, SL); await p.waitForTimeout(1500);
  const cardTxt = await p.evaluate(() => (document.querySelector("#ip") || {}).innerText || "");
  ok("card opens without errors", cardTxt.length > 50 && !errs.length, errs.join("; ").slice(0, 200));
  // 8. the card's price evidence: identical sold copies are each their own row for the engine (copy numbers 0 and 1)
  const tw = await p.evaluate((n) => { const T = window.FMEQ && window.FMEQ._t; const i = window.fmD().byName[n]; if (!T || !T.evRows) return "card code not loaded";
    const cs = T.copies(i).filter((c) => c.l.s === "SynthTwins"); const rows = T.evRows(n, cs);
    return { cardCopies: cs.map((c) => c.kind + "x" + c.n), rows: rows.map((r) => (r.so ? "sold" : "open") + ":" + r._o).sort() }; }, SL);
  ok("8. two identical copies sold: one card copy of two, two engine rows with copy numbers 0 and 1", tw && eq(tw.cardCopies, ["soldx2"]) && eq(tw.rows, ["sold:0", "sold:1"]), JSON.stringify(tw));
  await b.close(); console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.error("FAIL equip-copies crashed: " + e.message); process.exit(2); });
