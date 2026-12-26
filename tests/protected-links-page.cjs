// Protected links on the board (owner directive Dec 22 2026, section 14): ?q=item&w=world&L=<code>&t=…, with no seller
// and no price. The board asks the Worker's /link/<code> (a stand-in here) and lands like an old link once it knows the
// listing; inside the hold it says so without naming the seller or price; an unknown code or an unreachable server is
// said plainly and nothing is guessed; the address never gains the seller or price. Offline, recorded pack market-a.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/protected-links-page.cjs [desktop|phone]   (exit 1 on any failure)
const path = require("path"); const S = require(path.join(__dirname, "qa", "site.cjs")); const F = require(path.join(__dirname, "fixture.cjs"));
const VIEW = process.argv[2] || "desktop", ITEM = "Work Gloves", CODE = "AbCdEfGhIjKlMnOp";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(x).slice(0, 300)));
(async () => {
  const { browser, context } = await S.start();
  const page = async (answer, t) => {
    const ctx = await context(VIEW); const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await ctx.addInitScript(() => { window.__fmLinkWait = 300; });
    let asked = 0;
    await ctx.route(/api\.maplefm\.gg\/link\//, (r) => { asked++; const a = typeof answer === "function" ? answer(asked) : answer; return a === "abort" ? r.abort() : r.fulfill({ status: a.status || 200, contentType: "application/json", body: JSON.stringify(a.body || {}) }); });
    await p.goto("https://maplefm.gg/?q=" + encodeURIComponent(ITEM) + "&L=" + CODE + "&w=windia&t=" + t + "&ref=dc-mega-windia", { waitUntil: "load", timeout: 90000 });
    await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && document.querySelector("#side .lbuy .li"), null, { timeout: 90000 });
    return { p, ctx, errs, asked: () => asked };
  };
  const note = (p) => p.waitForFunction(() => { const g = document.querySelector("#side .lbuy .dealgone"); return g && g.textContent; }, null, { timeout: 30000 }).then((h) => h.jsonValue(), () => "");
  const now = Math.floor(F.now() / 1000);   // the pack's clock, which the page runs on
  // a real listing to land on
  let P = await page({ status: 404 }, now - 3600);
  const L = await P.p.evaluate((n) => { const i = window.fmD().byName[n]; const b = (i.buy || []).filter((x) => x.s && x.u > 0 && !x.ns); const x = b[Math.min(2, b.length - 1)]; return { s: x.s, p: x.u }; }, ITEM);
  ok("an unknown code: says it couldn't find the listing, guesses none", /couldn't find the listing this link was for/.test(await note(P.p)) && !(await P.p.$("#side .li.linkhit")), await note(P.p));
  ok("an unknown code: the address keeps no code, seller or price", await P.p.evaluate(() => !/[?&](L|s|p)=/.test(location.search)), await P.p.evaluate(() => location.href));
  await P.ctx.close();
  // inside the hold: no seller, no price
  P = await page({ body: { item: ITEM, w: "Windia", t: now - 60, held: true } }, now - 60);
  let txt = await note(P.p);
  ok("inside the hold: the note says it's new for members", /This listing is new\. New deals usually reach everyone 10 to 25 minutes after/.test(txt), txt);
  ok("inside the hold: nothing on the page names the seller or price", !(await P.p.evaluate((L) => document.body.innerText.includes(L.s + "'s") || /12,345|12\.3K/.test(document.body.innerText), L)), txt);
  ok("inside the hold: no listing is lit up as the linked one", !(await P.p.$("#side .li.linkhit")));
  await P.ctx.close();
  // after the hold (or a member): lands on that listing
  P = await page({ body: { item: ITEM, w: "Windia", t: now - 3600, s: L.s, p: L.p } }, now - 3600);
  const hit = await P.p.waitForFunction(() => document.querySelector("#side .li.linkhit"), null, { timeout: 30000 }).then(() => true, () => false);
  ok("after the hold: the linked listing is lit up", hit);
  ok("after the hold: it's the right seller", hit && (await P.p.evaluate((s) => (document.querySelector("#side .li.linkhit") || {}).textContent.includes(s), L.s)), L.s);
  ok("after the hold: the address never gains the seller or price", await P.p.evaluate(() => !/[?&](L|s|p)=/.test(location.search)), await P.p.evaluate(() => location.href));
  ok("no page errors", !P.errs.length, P.errs.join(" | "));
  await P.ctx.close();
  // held, then the hold ends while the visitor waits: asked again, then lands
  const tEnd = now - 600 + 3;
  P = await page((n) => n === 1 ? { body: { item: ITEM, w: "Windia", t: tEnd, held: true } } : { body: { item: ITEM, w: "Windia", t: tEnd, s: L.s, p: L.p } }, tEnd);
  const late = await P.p.waitForFunction(() => document.querySelector("#side .li.linkhit"), null, { timeout: 40000 }).then(() => true, () => false);
  ok("held, then the hold ends: the board asks again and lands on the listing", late && P.asked() >= 2, P.asked());
  await P.ctx.close();
  // posted late: the server holds it past 11 minutes from the link's own time and says until when. The page goes by that
  const tLate = now - 14 * 60;
  P = await page((n) => n === 1 ? { body: { item: ITEM, w: "Windia", t: tLate, held: true, until: now + 14 } } : { body: { item: ITEM, w: "Windia", t: tLate, s: L.s, p: L.p } }, tLate);
  txt = await note(P.p);
  ok("held past 11 minutes: the note still says it's new for members, never that it sold", /This listing is new\. New deals usually reach everyone 10 to 25 minutes after/.test(txt), txt);
  ok("the note's sign-in link carries no code, seller or price", await P.p.evaluate((c) => { const a = document.querySelector("#side .lbuy .dealgone a"); return !!a && !a.href.includes(c) && !/[?&](L|s|p)=/.test(a.href); }, CODE));
  const late2 = await P.p.waitForFunction(() => document.querySelector("#side .li.linkhit"), null, { timeout: 60000 }).then(() => true, () => false);
  ok("and it lands on the listing once the server's time is up", late2 && P.asked() === 2, P.asked());
  await P.ctx.close();
  // the members' post came late, so the time moves on after the page has asked again: it keeps asking, and still names nothing
  P = await page((n) => n < 3 ? { body: { item: ITEM, w: "Windia", t: tLate, held: true, until: now + (n === 1 ? 8 : 20) } } : { body: { item: ITEM, w: "Windia", t: tLate, s: L.s, p: L.p } }, tLate);
  txt = await note(P.p);
  const late3 = await P.p.waitForFunction(() => document.querySelector("#side .li.linkhit"), null, { timeout: 90000 }).then(() => true, () => false);
  ok("the time moves on after a late post: asked again until it's public, then lands", late3 && P.asked() === 3 && /This listing is new/.test(txt), P.asked() + " " + txt);
  await P.ctx.close();
  // the server can't be reached: asked again, then said plainly
  P = await page("abort", now - 60);
  txt = await note(P.p);
  ok("server unreachable: asked again, then says it couldn't look it up, guesses none", /couldn't look up the listing/.test(txt) && P.asked() >= 3 && !(await P.p.$("#side .li.linkhit")), txt + " / asked " + P.asked());
  await P.ctx.close();
  // a malformed code is never sent
  P = await (async () => { const ctx = await context(VIEW); const p = await ctx.newPage(); let n = 0; await ctx.route(/api\.maplefm\.gg\/link\//, (r) => { n++; r.abort(); });
    await p.goto("https://maplefm.gg/?q=" + encodeURIComponent(ITEM) + "&L=../../x&w=windia", { waitUntil: "load" }); await p.waitForTimeout(4000); return { ctx, n }; })();
  ok("a malformed code is never sent to the server", P.n === 0, P.n); await P.ctx.close();
  await browser.close();
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " of " + log.length + " checks FAILED" : "all " + log.length + " checks passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });
