// "Sell my items": every suggested price is the one the page's own words describe, for every item on the board.
// Sell fast = typical minus the percent chosen, Fair = what it usually sells for, Undercut = under the cheapest listing unless
// that is below the low end of sales, Patient = the top of usual sales. Each may be rounded by half a percent, never cut down.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/sell-suggest.cjs
const path = require("path"), fs = require("fs");
let bad = 0; const ok = (n, c, x) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x).slice(0, 500))); };
// the rounding alone, over every size of price
const src = fs.readFileSync(path.join(__dirname, "..", "assets/board.js"), "utf8"), at = src.indexOf("  function nice(x) {"), nice = new Function(src.slice(at, src.indexOf("\n", at)) + "; return nice;")();
{ const off = []; for (let v = 10; v < 5e9; v = v * 1.0137 + 1) { const x = Math.round(v), n = nice(x); if (Math.abs(n - x) > x * 0.005 + 1.01) off.push([x, n]); } ok("no price is moved by more than half a percent, up or down", !off.length, off.slice(0, 6)); }
ok("13,888,888 is suggested as 13.9M, not 13M", nice(13888888) === 13899999, nice(13888888)); ok("small prices stay whole numbers", [1, 7, 15, 150, 999].every((v) => nice(v) === v), [1, 7, 15, 150, 999].map(nice)); ok("nothing is still at least 1", nice(0) === 1);
(async () => {
  const S = require(path.join(__dirname, "qa", "site.cjs")), site = await S.start();
  for (const [view, pct, world] of [["phone", 5, "windia"], ["desktop", 12, "windia"], ["phone", 12, "zenith"], ["desktop", 5, "zenith"]]) {
    const ctx = await site.context(view), p = await ctx.newPage(), errs = [], wrote = []; p.on("pageerror", (e) => errs.push(e.message)); ctx.on("request", (r) => { if (r.method() !== "GET" && !/\/(hit|speed)\b/.test(r.url())) wrote.push(r.url()); });
    const ready = () => p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && D.list.length > 200; }, null, { timeout: 90000 });
    await p.goto("https://maplefm.gg/?w=" + world, { waitUntil: "load", timeout: 60000 }); await ready();
    const n = await p.evaluate((pct) => { const L = fmD().list.filter((i) => i.typ > 1000).map((i) => i.item); localStorage.setItem("fm-sell", JSON.stringify(L.map((i, k) => ({ i, q: 1, t: k + 1 })))); localStorage.setItem("fm-fast-pct", JSON.stringify(pct)); return L.length; }, pct);
    // ?items=old: where another page has taken its place, Sell my items is still there under that address; others take no notice of it
    await p.goto("https://maplefm.gg/?items=old&w=" + world + "#sell", { waitUntil: "load" }); await p.reload({ waitUntil: "load" }); await ready(); await p.waitForFunction((n) => document.querySelectorAll("#sell-rows tr[data-item]").length === n, n, { timeout: 60000 });
    const R = await p.evaluate(() => {
      const num = (t) => { const m = /([\d.,]+)\s*([KMB]?)/.exec(t || ""); return m ? parseFloat(m[1].replace(/,/g, "")) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1) : null; };
      return [...document.querySelectorAll("#sell-rows tr[data-item]")].map((tr) => { const c = [...tr.children].map((e) => e.textContent), w = tr.nextElementSibling.textContent, u = /sales usually ([\d.,]+[KMB]?) to ([\d.,]+[KMB]?)/.exec(w), i = fmD().byName[tr.dataset.item]; return { n: i.item, typ: i.typ, fast: num(c[3]), under: num(c[4]), fair: num(c[5]), low: num(c[6]), npc: num((/an NPC pays ([\d.,]+[KMB]?)/.exec(w) || [])[1]) || 0, lo: u && num(u[1]), hi: u && num(u[2]), below: /that is below what it normally sells for/.test(w), pat: num((/patient price ([\d.,]+[KMB]?)/.exec(w) || [])[1]) }; });
    });
    // shown prices are rounded once more to be read, so half a percent each time
    const near = (a, b) => Math.abs(a - b) <= b * 0.011 + 1.5, wrong = (f) => R.filter((r) => !f(r)).map((r) => r); const sales = R.filter((r) => r.lo);
    ok(`${world}, ${view}: ${n} items with a price are asked, ${sales.length} of them with sales`, R.length === n && n > 200 && sales.length > 50, [n, R.length, sales.length]);
    let w = wrong((r) => near(r.fast, Math.max(r.typ * (1 - pct / 100), r.npc))); ok(`  Sell fast is ${pct}% under typical, as the page says`, !w.length, [w.length, w.slice(0, 3)]);
    w = R.filter((r) => r.npc === 1); ok("  the 1 meso the game data holds where it has no price is never called an NPC price", !w.length, [w.length, w.slice(0, 3)]);
    w = R.filter((r) => !r.lo && [r.under, r.fair, r.pat].some((v) => v !== null && v <= 1)); ok("  no suggestion of 1 meso where no sales say so", !w.length, [w.length, w.slice(0, 3)]);
    w = R.filter((r) => r.fair === null && (r.under !== null || r.pat !== null || r.lo)); ok("  with nothing to go by there is no suggestion at all", !w.length, [w.length, w.slice(0, 3)]);
    w = sales.filter((r) => r.fair < r.lo * 0.985 || r.fair > r.hi * 1.015); ok("  Fair lies inside what it usually sells for", !w.length, [w.length, w.slice(0, 3)]);
    w = sales.filter((r) => r.pat < r.hi * 0.989); ok("  Patient is never under the top of usual sales", !w.length, [w.length, w.slice(0, 3)]);
    // where the cheapest listing is below the low end of sales the page says so and stays with the sales; everywhere else it goes no higher
    w = R.filter((r) => r.low && !r.below && r.under > r.low); ok("  Undercut is never over the cheapest listing", !w.length, [w.length, w.slice(0, 3)]);
    w = sales.filter((r) => r.low > r.lo * 1.03 && r.under < Math.max(r.lo, r.low * 0.99) * 0.989); ok("  and not far under it", !w.length, [w.length, w.slice(0, 3)]);
    // Snail Shell has no NPC price, only that 1 in the list: its card names none and doesn't send the player to an NPC
    await p.evaluate(() => { location.hash = "#item=" + encodeURIComponent("Snail Shell"); }); await p.waitForFunction(() => /Snail Shell/.test((document.querySelector("#cbody") || document.body).innerText), null, { timeout: 30000 });
    w = await p.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => !e.children.length || e.classList.contains("vend") || e.classList.contains("cred")).filter((e) => /^Vendor price 1\b(?!,)/.test(e.textContent.trim()) || /NPC shop pays 1 each/.test(e.title)).map((e) => e.textContent.trim().slice(0, 80))); ok("  nor on the card of an item", !w.length, w);
    ok("  no page error, and nothing is sent to a server", !errs.length && !wrote.length, [errs, wrote]); await ctx.close();
  }
  await site.browser.close(); console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("CRASH " + e.message); process.exit(2); });
