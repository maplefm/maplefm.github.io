// Discord links land on their exact target (Nov 29 2026). A deal link (?q item &s seller &p price &w world &t posted)
// opens the item's card in that world for this visit only, with every matching copy first in Where to buy and
// highlighted for a few seconds, through the board's live redraws. A sale link (&k=sold) does the same in Recent
// sales. A listing the 10-minute Mega Deals hold keeps back says so; only one truly gone says it's gone. An old link
// with no world finds the listing in the other world. The saved world never changes. Uses the live boards.
// Run: NODE_PATH=$(npm root -g) node tests/link-landing-ux.cjs [chromium|webkit] [desktop|phone]   (exit 1 on any failure)
const pw = require("playwright"), ENGINE = pw[process.argv[2] || "chromium"], PHONE = process.argv[3] === "phone";
const fs = require("fs"), R = require("path").join(__dirname, "..") + "/";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css|sitesearch\.js|advsearch\.js|hscroll\.js|kofigoal\.js)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(R + f) }); });
const quiet = async (ctx) => { await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' })); };
const opts = () => PHONE ? Object.assign({}, pw.devices["iPhone 13"]) : { viewport: { width: 1440, height: 900 } };
const ready = (p) => p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 20, null, { timeout: 180000 });
// a listing to link to: an item with 4+ shops whose 3rd cheapest is a plain shop (so it isn't first by default).
// Only listings seen in the last 2 days: the server-built board the other world's lookup reads leaves out listings
// over 3 days old, so an older one the full board still shows made the old-link check fail (Black Amoria Skirt,
// 3 smoke runs on Dec 2 2026)
// never a listing whose seller the board shows as "name not read" (a stream read, or a shop read under two names):
// the test looks for the seller's name in the row (Dec 2 2026: Tobi Throwing Stars picked one and failed every branch)
// Dec 5 2026: when snapKeys() has run on the page, only a listing the server-built board already holds: an old link
// with no world looks in the other world's server-built board, and a listing the fast lane brought minutes ago isn't
// in it until its next build, so the old-link check read it as gone (Blue Arten, 3 smoke runs Dec 3 to 5)
const pickListing = (p, avoid) => p.evaluate((avoid) => {
  const D = window.fmD(), skip = new Set(avoid || []), now = Date.now(), inSnap = window.__snapKeys;
  for (const i of D.list) {
    const b = (i.buy || []).filter((x) => !x.chat && x.st !== "gone" && x.st !== "sold" && x.u > 0 && x.s && !((x.stream && x.ns) || x.nu) && x.t > 0 && now - x.t < 2 * 864e5 && !skip.has(i.item + "|" + x.s.toLowerCase() + "|" + Math.round(x.u)) && (!inSnap || inSnap.has(i.item + "|" + x.s.toLowerCase() + "|" + Math.round(x.u))));
    const by = {}; b.forEach((x) => { by[x.s] = (by[x.s] || 0) + 1; });
    const one = b.filter((x) => by[x.s] === 1).sort((a, c) => a.u - c.u);
    if (one.length >= 4 && one[2].u > one[0].u) return { n: i.item, s: one[2].s, p: one[2].u };
  }
  return null;
}, avoid);
// the other world's server-built board, as the old-link lookup reads it: its listings' keys go on the page for
// pickListing and stillUp (a board that can't be read leaves them unset, and the checks run without it)
const snapKeys = (p, w) => p.evaluate(async (w) => {
  const j = await fetch("https://api.maplefm.gg/data/snap" + (w === "Zenith" ? "?w=zenith" : ""), { cache: "no-cache" }).then((r) => r.ok ? r.json() : null).catch(() => null);
  let d = null; try { d = j && window.fmSnapDec(j); } catch (e) {}
  if (!d || !d.list) { window.__snapKeys = null; return 0; }
  const k = new Set(); d.list.forEach((i) => (i.buy || []).forEach((x) => { if (x.s && x.u > 0) k.add(i.item + "|" + String(x.s).toLowerCase() + "|" + Math.round(x.u)); }));
  window.__snapKeys = k; return k.size;
}, w);
// Dec 24 2026: never a sale whose seller the board shows as "name not read", as for listings above: the check looks for
// the seller's name in the row, so such a sale failed "it's first" although it was first and highlighted (Mini-Mini Slime)
const pickSale = (p) => p.evaluate(() => {
  const D = window.fmD();
  for (const i of D.list) { const s = (i.sales || []).filter((x) => x.s && x.p > 0 && !((x.stream && x.ns) || x.nu)); if (s.length >= 4) return { n: i.item, s: s[3].s, p: s[3].p }; }
  return null;
});
const link = (x, extra) => "https://maplefm.gg/?q=" + encodeURIComponent(x.n) + "&s=" + encodeURIComponent(x.s) + "&p=" + Math.round(x.p) + (extra || "");
const landed = (p, list) => p.waitForFunction((list) => { const l = document.querySelector("#side .list." + list); return l && l.querySelector(".li.linkhit"); }, list, { timeout: 90000 }).then(() => true, () => false);
const state = (p, list, seller) => p.evaluate(([list, seller]) => {
  const l = document.querySelector("#side .list." + list), rows = l ? [].slice.call(l.querySelectorAll(".li")) : [];
  const first = rows[0], hits = rows.filter((r) => r.classList.contains("linkhit"));
  let saved = "x"; try { saved = localStorage.getItem("fm-world"); } catch (e) {}
  return { first: first ? first.classList.contains("linkhit") && first.textContent.toLowerCase().includes(seller.toLowerCase()) : false, hits: hits.length,
    alt: document.body.classList.contains("altworld"), saved, url: location.pathname + location.search, note: (document.getElementById("worldnote") || {}).hidden === false ? document.getElementById("worldnote").textContent : "",
    q: (document.getElementById("q") || {}).value || "", gone: l && l.querySelector(".dealgone") ? l.querySelector(".dealgone").textContent : "",
    // Dec 6 2026: where the landing stopped (waiting for listings, looking in the other world, switching), so a failure
    // says which stage ran out instead of only "not landed"
    link: window.fmLink ? window.fmLink() : null };
}, [list, seller]);
(async () => {
  const NOW = require("./fixture.cjs").now;   // the pack's clock in replay, so links built here age with the page and not with the calendar
  const b = require("./fixture.cjs").attach(await ENGINE.launch());
  // Windia's live board: a listing and a sale to link to
  const c0 = await b.newContext(); await quiet(c0); await local(c0);
  const p0 = await c0.newPage(); await p0.goto("https://maplefm.gg/", { waitUntil: "load" }); await ready(p0); await p0.waitForTimeout(3000);
  const L = await pickListing(p0), S = await pickSale(p0);
  // every Windia listing, so the Zenith one picked below is truly Zenith's only (a scanner whose world label slipped
  // can put a Zenith shop on both boards, as on Nov 30 2026)
  const WIN = await p0.evaluate(() => { const o = []; window.fmD().list.forEach((i) => (i.buy || []).forEach((x) => { if (x.s) o.push(i.item + "|" + x.s.toLowerCase() + "|" + Math.round(x.u)); })); return o; });
  await c0.close();
  ok("found a Windia listing and sale to link to", L && S, JSON.stringify([L, S]));
  if (!L || !S) { console.log(log.join("\n")); process.exit(1); }

  // 1. a deal link: card open, the listing first and highlighted, the saved world untouched
  let ctx = await b.newContext(opts()); await quiet(ctx); await local(ctx);
  let p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(link(L, "&w=windia&t=" + Math.floor(NOW() / 1000 - 3600) + "&ref=dc-mega-windia"), { waitUntil: "load" });
  ok("deal link: the listing is highlighted", await landed(p, "lbuy"));
  let st = await state(p, "lbuy", L.s);
  ok("deal link: it's first in Where to buy", st.first, JSON.stringify(st));
  ok("deal link: Windia shown", !st.alt, st.url);
  ok("deal link: the saved world is unchanged", st.saved === null, st.saved);
  ok("deal link: the address keeps no seller or price", !/[?&](q|s|p|ref)=/.test(st.url), st.url);
  ok("deal link: the search box shows the board's name", st.q.length > 0, st.q);
  // a live redraw while it's highlighted keeps it first and highlighted, and the fade isn't restarted.
  // The row's delay is the highlight's age when it was drawn, so let it age a little first: on a fast landing
  // the redraw came 0.18 s in and read as "restarted" against the 0.2 s bar (smoke on main, Dec 4 15:55).
  await p.waitForTimeout(300);
  const d1 = await p.evaluate(() => { const r = document.querySelector("#side .lbuy .li.linkhit"); return r ? parseFloat(r.style.animationDelay || "0") : 0; });
  await p.evaluate((n) => window.fmQA.pick(n), L.n); await p.waitForTimeout(400);
  st = await state(p, "lbuy", L.s);
  const d2 = await p.evaluate(() => { const r = document.querySelector("#side .lbuy .li.linkhit"); return r ? parseFloat(r.style.animationDelay || "0") : 1; });
  ok("deal link: a redraw keeps it first and highlighted", st.first, JSON.stringify(st));
  ok("deal link: the pulse isn't restarted by the redraw", d2 <= d1 && d2 < -0.2, d1 + " -> " + d2);
  await p.waitForTimeout(7000); await p.evaluate((n) => window.fmQA.pick(n), L.n); await p.waitForTimeout(400);
  const after = await p.evaluate(() => { const l = document.querySelector("#side .lbuy"); const f = l && l.querySelector(".li"); return { hl: !!(l && l.querySelector(".li.linkhit")), firstTxt: f ? f.textContent : "" }; });
  // Dec 5 2026 (owner): the linked listing stays lit while its card is open, and clears once another item is opened
  ok("deal link: the highlight is still on after 7 seconds", after.hl, JSON.stringify(after));
  ok("deal link: and it stays at the top", after.firstTxt.toLowerCase().includes(L.s.toLowerCase()), after.firstTxt.slice(0, 80));
  // Dec 23 2026: another item really is another one: the linked listing itself can be Work Gloves on the live board
  await p.evaluate((n) => window.fmQA.pick(n === "Work Gloves" ? (window.fmD().list.find((i) => i.item !== n) || {}).item : "Work Gloves"), L.n); await p.waitForTimeout(600);
  await p.evaluate((n) => window.fmQA.pick(n), L.n); await p.waitForTimeout(600);
  ok("deal link: opening another item ends the highlight", await p.evaluate(() => !document.querySelector("#side .li.linkhit")));
  await ctx.close();

  // 2. a sale link: Recent sales open with the sale first and highlighted
  ctx = await b.newContext(opts()); await quiet(ctx); await local(ctx); p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(link(S, "&k=sold&w=windia&ref=dc-sale-windia"), { waitUntil: "load" });
  ok("sale link: the sale is highlighted in Recent sales", await landed(p, "lsales"));
  st = await state(p, "lsales", S.s); ok("sale link: it's first", st.first, JSON.stringify(st));
  await ctx.close();

  // 3. a held listing (posted a minute ago, not on the public board yet) and a gone one (posted hours ago)
  for (const [t, want, name] of [[Math.floor(NOW() / 1000) - 60, /Sign in with Mega Deals to see this one now/, "held"], [Math.floor(NOW() / 1000) - 3 * 3600, /isn't up any more/, "gone"]]) {
    ctx = await b.newContext(opts()); await quiet(ctx); await local(ctx); p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(link({ n: L.n, s: "NoSuchShopZz", p: 12345 }, "&w=windia&t=" + t), { waitUntil: "load" });
    const txt = await p.waitForFunction(() => { const g = document.querySelector("#side .lbuy .dealgone"); return g && g.textContent; }, null, { timeout: 90000 }).then((h) => h.jsonValue(), () => "");
    ok(name + " listing: says " + (name === "held" ? "sign in to see it" : "it's gone"), want.test(txt), txt);
    if (name === "held") ok("held listing: never says it's gone", !/isn't up any more|gone/i.test(txt), txt);
    await ctx.close();
  }

  // 4. a visitor whose saved world is Zenith follows a Windia link: Windia for this visit, a note offers one tap back
  ctx = await b.newContext(opts()); await quiet(ctx); await local(ctx);
  await ctx.addInitScript(() => { try { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("fm-world", "Zenith"); sessionStorage.setItem("seeded", "1"); } } catch (e) {} });
  p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(link(L, "&w=windia&ref=dc-mega-windia"), { waitUntil: "load" });
  ok("Zenith visitor, Windia link: lands on the listing", await landed(p, "lbuy"));
  st = await state(p, "lbuy", L.s);
  ok("Zenith visitor, Windia link: Windia shown", !st.alt, st.url);
  ok("Zenith visitor, Windia link: saved world still Zenith", st.saved === "Zenith", st.saved);
  ok("Zenith visitor, Windia link: the note says so with one tap back", /Showing Windia/.test(st.note) && /Back to Zenith/.test(st.note), st.note);
  ok("Zenith visitor, Windia link: a reload keeps Windia", /w=windia/.test(st.url), st.url);
  await ctx.close();

  // 5. Zenith: a Zenith link opens Zenith for this visit; an old link with no world finds a Zenith listing in Zenith
  const z0 = await b.newContext(); await quiet(z0); await local(z0);
  const zp = await z0.newPage(); await zp.goto("https://maplefm.gg/?w=zenith", { waitUntil: "load" }); await ready(zp); await zp.waitForTimeout(3000); await snapKeys(zp, "Zenith");
  const Z = await pickListing(zp, WIN);
  // Dec 12 2026: when no one has scanned Zenith for 2 days there is nothing live to link to, so the Zenith landing
  // checks are skipped with a note instead of failing every run (Zenith's last listing was Dec 9, 5 smoke runs
  // failed Dec 11). A Zenith board with fresh listings and still nothing to pick fails as before.
  const zFresh = await zp.evaluate(() => { const now = Date.now(); let n = 0; window.fmD().list.forEach((i) => (i.buy || []).forEach((x) => { if (x.t > 0 && now - x.t < 2 * 864e5 && x.st !== "gone" && x.st !== "sold") n++; })); return n; });
  await z0.close();
  if (!Z && !zFresh && require("./fixture.cjs").mode === "replay") ok("controlled data: a Zenith listing to link to", false, "the pack holds no Zenith listing, so the Zenith checks could not run");
  else if (!Z && !zFresh) ok("found a Zenith listing to link to", true, "skipped: no Zenith listing seen in the last 2 days");
  else ok("found a Zenith listing to link to", !!Z, JSON.stringify(Z) + " (" + zFresh + " Zenith listings in 2 days)");
  if (Z) for (const [extra, name] of [["&w=zenith&ref=dc-mega-zenith", "Zenith link"], ["", "old link, no world"]]) {
    // the listing is live data: one that closed since it was picked would read as a wrong landing (Dec 1 2026), so
    // it is checked again just before each link and swapped for a fresh one when it's gone. Dec 4 2026: Minevv's
    // listing passed the check and closed in the seconds before the old link opened, so a landing that reads as gone
    // is checked once more and, when the listing really closed, tried again with a fresh one
    const stillUp = async () => { const zc = await b.newContext(); await quiet(zc); await local(zc); const zq = await zc.newPage(); await zq.goto("https://maplefm.gg/?w=zenith", { waitUntil: "load" }); await ready(zq); await zq.waitForTimeout(3000); await snapKeys(zq, "Zenith");
      const up = await zq.evaluate((z) => { const i = window.fmD().list.find((x) => x.item === z.n), k = window.__snapKeys; return !!(i && (i.buy || []).some((x) => x.s === z.s && x.st !== "gone" && x.st !== "sold" && Math.round(x.u) === Math.round(z.p))) && (!k || k.has(z.n + "|" + z.s.toLowerCase() + "|" + Math.round(z.p))); }, Z);
      const fresh = up ? null : await pickListing(zq, WIN); await zc.close(); return { up, fresh }; };
    let hit = false; const net = [];
    for (let tries = 0; tries < 2; tries++) {
      const chk = await stillUp(); if (!chk.up && chk.fresh) Object.assign(Z, chk.fresh);
      ctx = await b.newContext(opts()); await quiet(ctx); await local(ctx); p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message));
      // Dec 7 2026: twice this ended "gave up: no card" on CI and never off it, so a miss now says which downloads failed
      net.length = 0; p.on("requestfailed", (r) => net.push((r.failure() || {}).errorText + " " + r.url().slice(0, 80))); p.on("response", (r) => { if (r.status() >= 400) net.push(r.status() + " " + r.url().slice(0, 80)); });
      await p.goto(link(Z, extra), { waitUntil: "load" });
      hit = await landed(p, "lbuy");
      st = await state(p, "lbuy", Z.s);
      if (tries || (hit && st.alt && st.first)) break;
      const after = await stillUp(); if (after.up || !after.fresh) break;    // still up: a real wrong landing, report it
      console.log(`note: ${name}: ${Z.s}'s listing closed while the link opened, trying a fresh one`);
      await ctx.close(); Object.assign(Z, after.fresh);
    }
    ok(name + ": lands on the Zenith listing", hit, hit ? "" : "failed downloads: " + JSON.stringify(net.slice(0, 8)) + ", board " + await p.evaluate(() => { const d = window.fmD && window.fmD(); return !d ? "never loaded" : d.preview ? "still the preview" : "loaded"; }));
    ok(name + ": Zenith shown, listing first", st.alt && st.first, JSON.stringify(st));
    ok(name + ": the saved world is unchanged", st.saved === null, st.saved);
    ok(name + ": the note says Showing Zenith with one tap back to Windia", /Showing Zenith/.test(st.note) && /Back to Windia/.test(st.note), st.note);
    if (!extra) {
      // one tap back: Windia again, still nothing saved but Windia
      await p.evaluate(() => document.getElementById("worldback").click()); await p.waitForFunction(() => !document.body.classList.contains("altworld"), null, { timeout: 60000 }).catch(() => null);
      const back = await state(p, "lbuy", Z.s); ok(name + ": Back to Windia shows Windia", !back.alt && back.saved !== "Zenith", JSON.stringify(back));
    }
    await ctx.close();
  }
  // a Windia link never opens Zenith, even for a listing that isn't there any more
  ctx = await b.newContext(opts()); await quiet(ctx); await local(ctx); p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message));
  if (Z) { await p.goto(link(Z, "&w=windia"), { waitUntil: "load" }); await p.waitForFunction(() => document.querySelector("#side .lbuy .dealgone"), null, { timeout: 90000 }).catch(() => null);
    st = await state(p, "lbuy", Z.s); ok("a Windia link to a listing only in Zenith stays on Windia", !st.alt && !!st.gone, JSON.stringify(st)); }
  await ctx.close();

  ok("no script errors", !errs.length, errs.slice(0, 3).join("; "));
  console.log(log.join("\n")); await b.close(); process.exit(log.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message); process.exit(1); });
