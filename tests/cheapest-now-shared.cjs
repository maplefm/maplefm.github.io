// One rule for "Cheapest now" (Stage 5, Dec 15 2026). The board, the item card and a live update all ask one function.
// Four situations, each built from known rows on the recorded pack:
//   1. a fresh listing far under what the item sells for (a misread): never the pick, on the board or the card, and the
//      card's list says why;
//   2. one shop with two prices up: the card used to keep whichever arrived first; both now show the shop's cheaper one;
//      (66,000, not 60,000, since Dec 22 2026: at 23% under it is now held as a possible deal, as in 5);
//   3. a stack: the card shows what the stack costs and the price each beside it;
//   4. a live update arriving on a server-built board: it used to put an older, cheaper listing back as Cheapest now
//      on the board while the card kept the fresh one. Both keep the fresh one.
//   5. a fresh deal is held back from the public board for 10 minutes. When it was the item's pick, the board's row
//      showed nothing while the card showed the next listing. Both now show the next listing.
// The card here is the one before B1 (?equip=cur): equipment items now open the B1 card, which lists the same
// Where to buy rows (it.buy) with no Cheapest now figure of its own; tests/equip-b1.cjs covers it.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/cheapest-now-shared.cjs      ASSETS=<dir> tests another build
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..") + "/", A = (process.env.ASSETS || R).replace(/\/?$/, "/"), fx = require("./fixture.cjs");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && note !== "" ? " | " + note : ""));
if (fx.mode !== "replay") { console.log("FAIL cheapest-now-shared needs FIXTURE=<pack>"); process.exit(1); }
const ix = fx.load(fx.pack), T = Math.floor(ix.at / 1000);
const ORE = "Mithril Ore", FLOOR = "Esther Shield", HELD = "Seclusion Wristguard", TWO = "Nimble Wristguard", LATE = "Silver Ancient Shield";
const row = (i, s, p, o) => Object.assign({ s, i, p, q: 1, t: T - 120, _o: 0, r: "FM3", c: 7 }, o || {});
const rows = [
  row(ORE, "FxStack", 40000, { q: 10, t: T - 20 * 60 }), row(ORE, "FxOne", 5000, { t: T - 20 * 60 }), 
  row(FLOOR, "FxA", 300000, { x: { WDEF: 28, SLOTS: 7, UP: 0 } }), row(FLOOR, "FxB", 310000, { x: { WDEF: 28, SLOTS: 7, UP: 0 } }), row(FLOOR, "FxC", 450000, { x: { WDEF: 28, SLOTS: 7, UP: 0 } }),
  row(TWO, "FxTwo", 88888), row(TWO, "FxOther", 77777), row(TWO, "FxTwo", 66000),
  row(HELD, "FxS1", 500000, { x: { WDEF: 54, SLOTS: 7, UP: 0 } }), row(HELD, "FxS2", 520000, { x: { WDEF: 54, SLOTS: 7, UP: 0 } }), row(HELD, "FxS3", 510000, { x: { WDEF: 54, SLOTS: 7, UP: 0 } }), row(HELD, "FxDeal", 300000, { t: T - 60, x: { WDEF: 54, SLOTS: 7, UP: 0 } }),
  row(LATE, "FxNow", 410000, { t: T - 5 * 60, x: { WDEF: 130, SLOTS: 7, UP: 0 } }), row(LATE, "FxThen", 400000, { t: T - 4 * 3600, x: { WDEF: 130, SLOTS: 7, UP: 0 } }),
];
const doc = (r) => ({ at: new Date(ix.at).toISOString(), src: "watcher-shop", who: "Partner", inbox: "fast-fixture", day: new Date(ix.at).toISOString().slice(0, 10), fast: 1, rows: r });
const O = fx.attach.override = { "https://api.maplefm.gg/data/snap": () => "null", "https://api.maplefm.gg/data/snap?w=zenith": () => "null", "https://api.maplefm.gg/data/sig": () => ({ v: 1 }),
  "https://api.maplefm.gg/data/fast": () => ({ at: ix.at, docs: [] }), "https://api.maplefm.gg/data/live": () => ({ "data/inbox.json": [doc(rows)] }) };
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(A + f) }); });
const card = async (p, n) => { await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, n);
  const h = await p.waitForFunction((n) => { const ip = document.querySelector("#ip"); if (!ip || ip.dataset.item !== n || !ip.querySelector(".ih h3")) return null; const it = window.fmD().byName[n];
    const hs = [...ip.querySelectorAll(".hsv")].find((d) => /^Cheapest now/.test((d.querySelector("dt") || {}).textContent || ""));
    const li = [...ip.querySelectorAll(".lbuy .li")].filter((e) => !e.classList.contains("ncnote") && !e.classList.contains("lmore"));
    return { label: hs ? hs.querySelector("dt").textContent : null, num: hs && hs.querySelector("dd .num") ? hs.querySelector("dd .num").textContent.trim() : null, each: hs && hs.querySelector("dd small.each") ? hs.querySelector("dd small.each").textContent.trim() : null,
      note: (ip.querySelector(".lbuy .ncnote") || {}).textContent || null, marked: (ip.querySelector(".lbuy .li.cheap") || {}).innerText || "", rows: li.map((e) => e.innerText.replace(/\s+/g, " ").trim()),
      bestS: it.bestL ? it.bestL.s : null, bestU: it.bestL ? it.bestL.u : null, typ: it.typ, buy: (it.buy || []).map((x) => x.s + " " + x.u + " " + x.st) }; }, n, { timeout: 20000, polling: 50 });
  return h.jsonValue(); };
(async () => {
  const b = fx.attach(await pw.chromium.launch()), ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' })); await local(ctx);
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/?equip=cur", { waitUntil: "load" }); await p.waitForFunction((n) => window.fmD && window.fmD() && !window.fmD().snap && !window.fmD().preview && window.fmD().byName[n], TWO, { timeout: 90000 });
  const ore = await card(p, ORE), two = await card(p, TWO), late0 = await card(p, LATE);
  if (process.argv[2] === "print") console.log(JSON.stringify({ ore, two, late0 }, null, 1));
  ok("3. a stack: the card shows what the stack costs and the price each, both labelled", ore.num === "40K" && ore.each === "4,000 each" && /stack of 10/.test(ore.label || ""), ore.label + " = " + ore.num + " / " + ore.each);
  ok("2. one shop with two prices: the board picks the shop's cheaper one", two.bestS === "FxTwo" && two.bestU === 66000, two.bestS + " " + two.bestU);
  ok("2. the card shows the same", two.num === "66K", two.label + " = " + two.num);
  ok("2. Where to buy lists that shop once, at its cheaper price", two.rows.filter((r) => /FxTwo/.test(r)).length === 1 && /66K/.test(two.rows.find((r) => /FxTwo/.test(r)) || ""), two.rows.join(" || ").slice(0, 200));
  ok("2. no note here: nothing is under a floor", two.note === null, two.note);
  ok("4. before the update: fresh first, the 5 minute old 410K, on both", late0.bestS === "FxNow" && late0.num === "410K", late0.bestS + " / " + late0.num);
  // 4. the same board as a server-built one, then a live update
  let snap = await p.evaluate(() => window.fmSnap()); await p.close();
  // 5. the server builds its board seeing every listing, then leaves a held deal out of the public copy: the item goes
  // out with its listings minus the deal and with no pick. This page is not the server, so the same is done by hand here.
  let shaped = false; try { const sj = JSON.parse(snap), hi = sj.D.list.find((i) => i.item === HELD); if (hi && hi.bestL) { hi.bestL = null; hi.best = 300000; hi.deal = 0.41; delete hi.bestAt; shaped = true; snap = JSON.stringify(sj); } } catch (e) {}
  ok("5. the saved board was shaped like the server's public copy for an item whose pick is a held deal", shaped);
  ok("4. the controlled board can be saved as a server-built one", typeof snap === "string" && snap.length > 1000, String(snap).slice(0, 60));
  O["https://api.maplefm.gg/data/snap"] = () => snap; O["https://api.maplefm.gg/data/live"] = () => ({});
  O["https://api.maplefm.gg/data/fast"] = () => ({ at: ix.at + 60000, docs: [doc([row(LATE, "FxLate", 430000, { t: Math.floor(fx.now() / 1000) - 5, x: { WDEF: 130, SLOTS: 7, UP: 0 } }),
    // the misread comes in the way they do in practice, through a live update; 15 minutes old, so it is past the members' head start
    row(FLOOR, "FxMisread", 20000, { t: Math.floor(fx.now() / 1000) - 15 * 60, x: { WDEF: 28, SLOTS: 7, UP: 0 } })])] });
  const q = await ctx.newPage(); q.on("pageerror", (e) => errs.push("server-built: " + e.message));
  await q.goto("https://maplefm.gg/?equip=cur", { waitUntil: "load" }); await q.waitForFunction((n) => window.fmD && window.fmD() && window.fmD().snap && window.fmD().byName[n], LATE, { timeout: 90000 });
  const arrived = await q.waitForFunction((n) => (window.fmD().byName[n].buy || []).some((x) => x.s === "FxLate"), LATE, { timeout: 60000, polling: 250 }).then(() => true).catch(() => false);
  ok("4. the live update arrived on the server-built board", arrived && (await q.evaluate(() => window.fmD().snap === true)));
  const late1 = await card(q, LATE);
  ok("4. after the update the board still picks the fresh 410K, not the 4 hour old 400K", late1.bestS === "FxNow" && late1.bestU === 410000, late1.bestS + " " + late1.bestU + " | " + late1.buy.join(", "));
  ok("4. the card shows the same", late1.num === "410K", late1.label + " = " + late1.num);
  const mis = 20000;
  const fl = await card(q, FLOOR);
  ok("1. the floor is in force for this equip: the misread is under 8% of what it sells for", fl.typ > 0 && mis < fl.typ * 0.08, "typical " + fl.typ);
  ok("1. the misread is up and in the card's list", fl.buy.some((x) => x.indexOf("FxMisread " + mis + " up") === 0) && fl.rows.some((r) => /FxMisread/.test(r)), fl.buy.join(", "));
  ok("1. the board does not pick the misread", fl.bestS === "FxA" && fl.bestU === 300000, fl.bestS + " " + fl.bestU);
  ok("1. the card does not show the misread: it shows the board's pick", fl.num === "300K", fl.label + " = " + fl.num);
  ok("1. the card's list says the lower price is not counted, and why", /1 listing here is priced far under what this usually sells for/.test(fl.note || "") && /not counted as Cheapest now/.test(fl.note || ""), fl.note);
  // Stage 6: the note does not claim to know why the price is low. Of 27 such listings measured on Dec 16 2026, none
  // could be shown to be a misread and 8 looked real, so it says what is done and tells the visitor to check.
  ok("1. the note does not call the listing a misread it cannot prove; it says it may be real and to check in the shop", !/almost always/.test(fl.note || "") && /may be real or a misread: check the price in the shop/.test(fl.note || ""), fl.note);
  ok("1. the row marked cheapest in the list is the one the headline shows", /FxA/.test(fl.marked) && !/FxMisread/.test(fl.marked), fl.marked.replace(/\s+/g, " "));
  // 6. from one item straight to another: the first one used to come back a quarter second later, and now and then the
  // second never opened (this test timed out on it, Dec 22 2026)
  const back = await q.evaluate(([a, b]) => new Promise((done) => { const seen = []; const see = () => { const n = document.querySelector("#ip").dataset.item; if (seen[seen.length - 1] !== n) seen.push(n); };
    location.hash = "#item=" + encodeURIComponent(a); setTimeout(() => { seen.length = 0; location.hash = "#item=" + encodeURIComponent(b); see(); const t = setInterval(see, 10); setTimeout(() => { clearInterval(t); done(seen.concat(decodeURIComponent(location.hash))); }, 1200); }, 60); }), [TWO, LATE]);
  ok("6. from one item straight to another: the first doesn't come back, the second stays open", back[back.length - 2] === LATE && back.slice(back.indexOf(LATE)).indexOf(TWO) < 0 && back[back.length - 1] === "#item=" + LATE, back.join(" > "));
  const held = await card(q, HELD);
  ok("5. the fresh deal is not in the public board at all", !held.buy.some((x) => /^FxDeal/.test(x)) && held.buy.length === 3, held.buy.join(", "));
  ok("5. the board's row shows the next listing, not nothing", held.bestS === "FxS1" && held.bestU === 500000, held.bestS + " " + held.bestU);
  ok("5. the card shows the same", held.num === "500K", held.label + " = " + held.num);
  const hook = await q.evaluate((n) => window.fmCheapNow ? window.fmCheapNow(n) : "no hook", LATE);
  ok("4. the shared function, asked directly, gives the same listing", hook && hook.s === "FxNow" && hook.u === 410000, JSON.stringify(hook));
  ok("no page error", errs.length === 0, errs.join(" / "));
  await b.close(); console.log(log.join("\n")); const f = log.filter((l) => l.startsWith("FAIL")).length; console.log((log.length - f) + " passed, " + f + " failed"); process.exit(f ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message.slice(0, 300)); process.exit(1); });
