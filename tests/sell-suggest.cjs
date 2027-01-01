// "Sell my items": every suggested price is the one the page's own words describe, for every item on the board.
// Sell fast = typical minus the percent chosen, Fair = what it usually sells for, Undercut = under the cheapest listing unless
// that is below the low end of sales, Patient = the top of usual sales. Each may be rounded by half a percent, never cut down.
// Undercut, Fair and Patient need three sales that compare with each other. Without them the line says what was seen, asking
// prices under their own name, Sell fast stays as the player's own sum, and the total says how much of it isn't sure.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/sell-suggest.cjs   (one part of it: add windia-phone, zenith-desktop, …)
const path = require("path"), fs = require("fs");
let bad = 0; const ok = (n, c, x) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 500))); };
// the rounding alone, over every size of price
const src = fs.readFileSync(path.join(__dirname, "..", "assets/board.js"), "utf8"), at = src.indexOf("  function nice(x) {"), nice = new Function(src.slice(at, src.indexOf("\n", at)) + "; return nice;")();
{ const off = []; for (let v = 10; v < 5e9; v = v * 1.0137 + 1) { const x = Math.round(v), n = nice(x); if (Math.abs(n - x) > x * 0.005 + 1.01) off.push([x, n]); } ok("no price is moved by more than half a percent, up or down", !off.length, off.slice(0, 6)); }
ok("13,888,888 is suggested as 13.9M, not 13M", nice(13888888) === 13899999, nice(13888888)); ok("small prices stay whole numbers", [1, 7, 15, 150, 999].every((v) => nice(v) === v), [1, 7, 15, 150, 999].map(nice)); ok("nothing is still at least 1", nice(0) === 1);
// the rule alone, at its exact edge
{ const a = src.indexOf("  function threeSales(i) {"), three = new Function(src.slice(a, src.indexOf("\n", a)) + "; return threeSales;")(), I = (o) => Object.assign({ kind: "sale", typN: 3 }, o);
  ok("three sales are enough, two are not", three(I()) === true && three(I({ typN: 2 })) === false && three(I({ typN: undefined })) === false);
  ok("asking prices, unread copies and sales the market has left behind don't count", ![{ kind: "ask", typN: 9 }, { unreadTyp: true, typN: 48 }, { moved: true, typN: 5 }].some((o) => three(I(o)))); }
(async () => {
  const S = require(path.join(__dirname, "qa", "site.cjs")), site = await S.start();
  for (const [view, pct, world] of [["phone", 5, "windia"], ["desktop", 12, "windia"], ["phone", 12, "zenith"], ["desktop", 5, "zenith"]].filter((x) => !process.argv[2] || process.argv[2] === x[2] + "-" + x[0])) {
    const ctx = await site.context(view), p = await ctx.newPage(), errs = [], wrote = []; p.on("pageerror", (e) => errs.push(e.message)); ctx.on("request", (r) => { if (r.method() !== "GET" && !/\/(hit|speed)\b/.test(r.url())) wrote.push(r.url()); });
    const ready = () => p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && D.list.length > 200; }, null, { timeout: 90000 });
    await p.goto("https://maplefm.gg/?w=" + world, { waitUntil: "load", timeout: 60000 }); await ready();
    const n = await p.evaluate((pct) => { const L = fmD().list.filter((i) => i.typ > 1000).map((i) => i.item).concat("Zz Not An Item"); localStorage.setItem("fm-sell", JSON.stringify(L.map((i, k) => ({ i, q: 1, t: k + 1 })))); localStorage.setItem("fm-fast-pct", JSON.stringify(pct)); return L.length; }, pct);
    // ?items=old: where another page has taken its place, Sell my items is still there under that address; others take no notice of it
    await p.goto("https://maplefm.gg/?items=old&w=" + world + "#sell", { waitUntil: "load" }); await p.reload({ waitUntil: "load" }); await ready(); await p.waitForFunction((n) => document.querySelectorAll("#sell-rows tr[data-item]").length === n && /at your Sell fast/.test(document.querySelector("#count").textContent), n, { timeout: 60000 });
    const R = await p.evaluate(() => {
      const num = (t) => { const m = /([\d.,]+)\s*([KMB]?)/.exec(t || ""); return m ? parseFloat(m[1].replace(/,/g, "")) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1) : null; };
      return [...document.querySelectorAll("#sell-rows tr[data-item]")].filter((tr) => (fmD().byName[tr.dataset.item] || { equip: true }).equip !== true).map((tr) => { const c = [...tr.children].map((e) => e.textContent), w = tr.nextElementSibling.textContent, u = /Sales usually ([\d.,]+[KMB]?)(?: to ([\d.,]+[KMB]?))?/.exec(w), i = fmD().byName[tr.dataset.item]; return { n: i.item, three: i.kind === "sale" && !i.moved && !i.unreadTyp && i.typN >= 3 && fmFirm(i.item), sold3: i.kind === "sale" && !i.moved && !i.unreadTyp && i.typN >= 3, npcOnly: /nothing here goes lower/.test(w), pick: !!c[3] && !!tr.children[3].querySelector(".pick"), line: w, asked: i.asks.map((x) => x.u), capped: !!i.capped, tot: num(c[7]), u: c[4], f: c[5], typ: i.typ, fast: num(c[3]), under: num(c[4]), fair: num(c[5]), low: num(c[6]), npc: num((/An NPC pays ([\d.,]+[KMB]?)/.exec(w) || [])[1]) || 0, lo: u && num(u[1]), hi: u && num(u[2] || u[1]), below: /Undercut (stays|doesn't follow)/.test(w), pat: num((/Patient price ([\d.,]+[KMB]?)/.exec(w) || [])[1]) }; });
    });
    // shown prices are rounded once more to be read, so half a percent each time
    const near = (a, b) => Math.abs(a - b) <= b * 0.011 + 1.5, wrong = (f) => R.filter((r) => !f(r)).map((r) => r); const sales = R.filter((r) => r.lo);
    // gear sells by its stats, which this list doesn't know: no price, no total, and no number but what an NPC pays for any copy
    const gear = await p.evaluate(() => [...document.querySelectorAll("#sell-rows tr[data-item]")].filter((tr) => (fmD().byName[tr.dataset.item] || {}).equip).map((tr) => { const i = fmD().byName[tr.dataset.item], nx = tr.nextElementSibling; return { n: i.item, t: [...tr.children].slice(3).map((e) => e.textContent).join("|"), tags: tr.querySelectorAll(".tg").length, more: !!nx && nx.className === "whyrow", npc: !!tr.querySelector("td.why .mz, td.why .num") || /NPC/.test(tr.textContent) }; }));
    ok(`${world}, ${view}: ${n} items are asked, ${sales.length} of them with sales, and ${gear.length} of gear`, R.length === n - 1 - gear.length && n > 200 && sales.length > 50 && gear.length > 100, [n, R.length, sales.length, gear.length]);
    { const odd = gear.filter((g) => !/^Price depends on its stats\.( An NPC pays [\d.,]+[KMB]?\.)?$/.test(g.t) || g.tags || g.more); ok("  gear has no price, only that it depends on the stats", !odd.length, [odd.length, odd.slice(0, 3)]); }
    let w = wrong((r) => near(r.fast, Math.max(r.typ * (1 - pct / 100), r.npc))); ok(`  Sell fast is ${pct}% under typical, as the page says`, !w.length, [w.length, w.slice(0, 3)]);
    w = R.filter((r) => r.npc === 1); ok("  the 1 meso the game data holds where it has no price is never called an NPC price", !w.length, [w.length, w.slice(0, 3)]);
    w = R.filter((r) => !r.lo && [r.under, r.fair, r.pat].some((v) => v !== null && v <= 1)); ok("  no suggestion of 1 meso where no sales say so", !w.length, [w.length, w.slice(0, 3)]);
    w = R.filter((r) => r.fair === null && (r.under !== null || r.pat !== null || r.lo)); ok("  with nothing to go by there is no suggestion at all", !w.length, [w.length, w.slice(0, 3)]);
    w = sales.filter((r) => (r.fair < r.lo * 0.985 || r.fair > r.hi * 1.015) && !(r.npc > r.hi && near(r.fair, r.npc))); ok("  Fair lies inside what it usually sells for, or is what an NPC pays where that is more", !w.length, [w.length, w.slice(0, 3)]);
    w = sales.filter((r) => r.pat < r.hi * 0.989); ok("  Patient is never under the top of usual sales", !w.length, [w.length, w.slice(0, 3)]);
    // where the cheapest listing is below the low end of sales the page says so and stays with the sales; everywhere else it goes no higher
    w = R.filter((r) => r.low && !r.below && r.under > Math.max(r.low, r.npc * 1.01)); ok("  Undercut is never over the cheapest listing", !w.length, [w.length, w.slice(0, 3)]);
    w = sales.filter((r) => r.low > r.lo * 1.03 && r.under < Math.max(r.lo, r.low * 0.99) * 0.989); ok("  and not far under it", !w.length, [w.length, w.slice(0, 3)]);
    const yes = R.filter((r) => r.three), no = R.filter((r) => !r.three), some = (n, L) => ok("  " + n, !L.length, [L.length, L.slice(0, 2)]);
    ok(`  ${no.length} of them have no three sales that compare`, no.length > 100 && yes.length > 100, [yes.length, no.length]);
    some("without three sales: no Undercut, Fair or patient price, and Sell fast isn't marked as our pick", no.filter((r) => r.under !== null || r.fair !== null || r.pat !== null || r.pick || !/^No sure price yet: /.test(r.line)));
    some("with three sales: all three prices, and Sell fast is marked", yes.filter((r) => r.under === null || r.fair === null || r.pat === null || !r.pick || /No sure price/.test(r.line)));
    some("Fair is the typical price named in the same row, or what an NPC pays where that is more", yes.filter((r) => !near(r.fair, Math.max(r.typ, r.npc))));
    some("three sales that aren't sure are told from too few", no.filter((r) => r.sold3 !== /: it sold for /.test(r.line)));
    some("what shops ask is never called sales, and never called typical", no.filter((r) => /sales usually|under typical/i.test(r.line)).concat(yes.filter((r) => r.capped && /sales usually|usual sales/i.test(r.line))));
    some("the range shops asked holds only asking prices", no.filter((r) => { const m = /shops? asked ([\d.,]+[KMB]?)[^\d;]*(?: to ([\d.,]+[KMB]?))?/.exec(r.line); return m && [m[1], m[2]].filter(Boolean).some((t) => { const v = parseFloat(t.replace(/,/g, "")) * ({ K: 1e3, M: 1e6, B: 1e9 }[t.slice(-1)] || 1); return !r.asked.some((u) => near(u, v)); }); }));
    some("Sell fast is called the player's own, with what it is under", R.filter((r) => !new RegExp((r.npc > 0 && near(r.fast, r.npc) && r.typ * (1 - pct / 100) < r.npc ? "An NPC pays ([\\d.,]+[KMB]?), so your Sell fast is \\1 instead of " : "Your Sell fast is ") + pct + "% under (typical )?[\\d.,]+").test(r.line)));
    some("where the NPC pays more, the line doesn't call that price a percentage under anything", R.filter((r) => r.npc && !near(r.fast, r.typ * (1 - pct / 100)) && /Your Sell fast is/.test(r.line)));
    some("Undercut and Fair read Not sure there, and only there", R.filter((r) => (r.u === "Not sure") !== !r.three || (r.f === "Not sure") !== !r.three));
    some("the cheapest price is said once, and each sentence ends", R.filter((r) => (r.line.match(/cheapest now/gi) || []).length > 1 || /;|\.\.|undefined|NaN/.test(r.line.replace("…", "")) || !/\.$/.test(r.line)));
    some("a shop that asks less than Sell fast is named as cheaper, and no other", R.filter((r) => /Cheapest now: [^.]*[\d.]*[^.]*, less than your Sell fast\./.test(r.line) !== !!(r.low && r.low < r.fast)));
    const wide = await p.evaluate(() => { const b = document.querySelector("#sell-rows").closest(".tbox").getBoundingClientRect(); return [...document.querySelectorAll("#sell-rows .wl")].filter((e) => e.getBoundingClientRect().right > b.right - 4 || e.getBoundingClientRect().left < b.left + 4).length; }); ok("  no line runs past the edge of the list", wide === 0, wide);
    some("where Undercut stands above the patient price, the line says why, and only there", yes.filter((r) => !/shops ask less now/.test(r.line) && (r.under > r.pat) !== /The cheapest asks more than it usually sells for/.test(r.line)));
    some("nothing is suggested under what an NPC pays", yes.filter((r) => Math.min(r.under, r.fair, r.pat) < r.npc * 0.989)); some("and the line says so where that holds a price up", yes.filter((r) => r.npcOnly && !(r.npc > 0)));
    const count = await p.evaluate(() => document.querySelector("#count").textContent), num = (t) => parseFloat(t.replace(/,/g, "")) * ({ K: 1e3, M: 1e6, B: 1e9 }[t.slice(-1)] || 1), C = /^([\d,]+) items, about ([\d.,]+[KMB]?)\D* at your Sell fast prices\. ([\d.,]+[KMB]?)\D* of it is for ([\d,]+) items with no sure price yet\. ([\d,]+) items have no price and are left out$/.exec(count), sum = (L) => L.reduce((t, r) => t + r.fast, 0);
    ok("  the total says how much of it isn't sure, and what is left out", C && num(C[1]) === n && near(num(C[2]), sum(R)) && near(num(C[3]), sum(no)) && num(C[4]) === no.length && num(C[5]) === gear.length + 1, [count, sum(R), sum(no), no.length]);
    // between a phone and a computer, an open folding phone above all: the last column stays inside the list, long names and all
    if (view === "phone") for (const w of [669, 720, 768, 820, 871]) { await p.setViewportSize({ width: w, height: 867 }); await p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 300)))); const over = await p.evaluate(() => { const T = document.querySelector("#sell-rows").closest("table"), L = T.querySelector("thead th:last-child"); return [L.textContent, Math.round(L.getBoundingClientRect().right - T.closest(".tbox").getBoundingClientRect().right)]; }); ok(`  ${w} wide: Total is in sight`, over[0] === "Total" && over[1] <= 1, over); }
    // Snail Shell has no NPC price, only that 1 in the list: its card names none and doesn't send the player to an NPC
    await p.evaluate(() => { location.hash = "#item=" + encodeURIComponent("Snail Shell"); }); await p.waitForFunction(() => /Snail Shell/.test((document.querySelector("#cbody") || document.body).innerText), null, { timeout: 30000 });
    w = await p.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => !e.children.length || e.classList.contains("vend") || e.classList.contains("cred")).filter((e) => /^Vendor price 1\b(?!,)/.test(e.textContent.trim()) || /NPC shop pays 1 each/.test(e.title)).map((e) => e.textContent.trim().slice(0, 80))); ok("  nor on the card of an item", !w.length, w);
    ok("  no page error, and nothing is sent to a server", !errs.length && !wrote.length, [errs, wrote]); await ctx.close();
  }
  await site.browser.close(); console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("CRASH " + e.message); process.exit(2); });
