// Small faults in shared pages, each repaired and kept repaired (Dec 22 2026).
// Offline on the recorded pack market-a, this checkout served as https://maplefm.gg.
//   maplefm.gg/earn#crew (the Discord bot's crew link) lost "#crew" on its way to the Earn page.
//   "the market" on the scan page's phone card went to /#market, which means nothing.
//   Market Close said "No report yet" when its file simply didn't load, and its tabs then threw errors.
//   The quest route was wider than a phone: long "Also bring" lines pushed the page sideways.
//   An item link cut inside a % code stopped the whole board (an unguarded decodeURIComponent).
//   The quest route's share picture named a file that doesn't exist.
//   A link to a known item nobody is selling opened the nearest listed name and its prices (Glowing Mushroom
//          gave Glowing Mushroom Spore). It opens the item itself; a misspelt name still finds the nearest match.
//   Q-LINK Opening a second item link within about 250 ms of the first could put the card and the address back on the
//          first item: the first link's wait wasn't dropped when the address changed. Two quick presses
//          of Back are checked the same way.
//   After switching worlds the totals stayed the other world's for up to 5 minutes, and a page opened in Zenith had no
//          "Full price history" on Windia's items.
//   On a computer the line over the list kept saying "Sorted by total asked" after another order was chosen, in browsers that
//          report nothing when the same text is written again (Chrome up to 133 does). Every browser is made to do that here.
//   "Back to Total Asked" and the filter tags over the list were made anew at every new price: the keyboard fell back to the
//          top of the page and a press at that moment was lost.
//   On a phone zoomed past 160% both world buttons were blank (one rule took their names, another their pictures), the search
//          box had no glass, and the popular items stood in cards 180 px tall.
//   A double tap on the × of a saved trade, a watched item, an item to sell or a price move, or on a stat alert's Delete,
//          removed the next one too, or another alert's after a save that failed. On a slow iPhone the second tap comes late, after the list is drawn again.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/small-fixes.cjs   (exit 1 on any failure)
const fs = require("fs"), path = require("path"); process.env.FIXTURE = process.env.FIXTURE || "market-a";
const S = require(path.join(__dirname, "qa", "site.cjs"));
const ROOT = process.env.SITE_ROOT ? path.resolve(process.env.SITE_ROOT) : path.join(__dirname, "..");
const OVER = process.env.SITE_OVERLAY ? path.resolve(process.env.SITE_OVERLAY) : null;
const read = (f) => fs.readFileSync(OVER && fs.existsSync(path.join(OVER, f)) ? path.join(OVER, f) : path.join(ROOT, f), "utf8");
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(x).slice(0, 300)));
(async () => {
  const { browser, context } = await S.start();
  try {
    // the crew link keeps its place; other addresses still land on #earn
    for (const [from, want] of [["/earn#crew", "#crew"], ["/earn.html#crew", "#crew"], ["/earn", "#earn"], ["/earn#anything", "#earn"]]) {
      const c = await context("phone"), p = await c.newPage();
      await p.goto("https://maplefm.gg" + from, { waitUntil: "domcontentloaded" });
      await p.waitForURL(/contribute\.html/, { timeout: 15000 }).catch(() => {});
      const u = new URL(p.url());
      ok("" + from + " lands on the Earn page at " + want, u.pathname === "/contribute.html" && u.hash === want, p.url());
      await c.close();
    }
    // the scan page's phone card sends "the market" to the Player Market
    {
      const html = read("scan/index.html");
      ok("the scan page has no /#market link", !/href="\/#market"/.test(html), "still there");
      const m = /<a[^>]*href="([^"]+)"[^>]*>the market<\/a>/.exec(html);
      ok("\"the market\" opens the Player Market", m && m[1] === "/market.html", m && m[1]);
    }
    // a phone zoomed to 200% (195 px wide): every shop in an item's list shows its seller, place and button apart, and the page is as
    // wide as the screen, on a phone and in a plain narrow window. Try it with wide letters too (FONTCONFIG_FILE): GitHub's are wider
    for (const how of ["phone", "desktop"]) {
      const c = await context(how), p = await c.newPage(); await p.setViewportSize({ width: 195, height: 422 });
      await p.goto("https://maplefm.gg/#item=Steely%20Throwing%20Knives", { waitUntil: "domcontentloaded" });
      await p.waitForSelector(".ip .lbuy .li .lshop", { state: "attached", timeout: 20000 }); await p.waitForTimeout(800);
      const r = await p.evaluate(() => [...document.querySelectorAll(".ip .lbuy .li")].filter((e) => e.offsetHeight).slice(0, 12).map((e) => {
        const L = e.getBoundingClientRect(), B = [".p", ".lshop", ".lwhere", ".lseen", ".lact"].map((k) => e.querySelector(k)).filter((x) => x && x.offsetHeight).map((x) => x.getBoundingClientRect()), s = e.querySelector(".lshop").getBoundingClientRect();
        return { name: Math.round(s.width), page: innerWidth, out: [L].concat(B).some((b) => b.right > innerWidth + 1 || b.right > L.right + 1), hit: B.some((a, i) => B.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)) }; }));
      ok("at 200% zoom an item's shop list shows every seller, nothing on top of anything (" + (how === "phone" ? "phone" : "a 195 px window") + ")", r.length > 3 && r.every((x) => x.name >= 100 && !x.out && !x.hit && x.page === 195), JSON.stringify(r.slice(0, 3)));
      await c.close();
    }
    // Market Close when its report can't be reached, and when there really is none
    for (const [name, how, want] of [["can't be reached", "abort", /didn't load/], ["doesn't exist yet (404)", 404, /No report yet/]]) {
      const c = await context("phone");
      await c.route(/\/data\/report\.json/, (r) => how === "abort" ? r.abort() : r.fulfill({ status: 404, contentType: "text/plain", body: "" }));
      const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/report.html", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => !/Loading/.test(document.getElementById("sub").textContent), null, { timeout: 15000 }).catch(() => {});
      const r = await p.evaluate(() => ({ sub: document.getElementById("sub").textContent, tabs: document.getElementById("tabs").hidden,
        again: !!document.querySelector("#sub button"), prev: document.getElementById("prev").hidden }));
      ok("report " + name + ": says " + want, want.test(r.sub), r.sub);
      ok("report " + name + ": the range tabs and day arrows are put away", r.tabs && r.prev, JSON.stringify(r));
      if (how === "abort") ok("report can't be reached: a Try again button is offered", r.again, JSON.stringify(r));
      // the tabs were the crash: press every one even though they are put away
      await p.evaluate(() => document.querySelectorAll("#tabs button, #prev, #next").forEach((b) => b.click()));
      await p.waitForTimeout(200);
      ok("report " + name + ": no script errors, even when its tabs are pressed", !errs.length, errs.join(" | "));
      await c.close();
    }
    {   // Try again asks again: first the file can't be reached, then it answers (here: none made yet)
      const c = await context("phone"); let fail = true, asked = 0;
      await c.route(/\/data\/report\.json/, (r) => { asked++; return fail ? r.abort() : r.fulfill({ status: 404, contentType: "text/plain", body: "" }); });
      const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/report.html", { waitUntil: "domcontentloaded" });
      await p.waitForSelector("#sub button", { timeout: 15000 }).catch(() => {});
      const before = asked; fail = false; await p.click("#sub button").catch(() => {});
      await p.waitForFunction(() => /No report yet/.test(document.getElementById("sub").textContent), null, { timeout: 15000 }).catch(() => {});
      const r = await p.evaluate(() => document.getElementById("sub").textContent);
      ok("Try again asks for the report again and shows the new answer", asked > before && before > 0 && /No report yet/.test(r), JSON.stringify([before, asked, r]));
      ok("Try again: no script errors", !errs.length, errs.join(" | "));
      await c.close();
    }
    // the quest route fits a phone, at 390 and 320 wide
    for (const view of ["phone", "narrow"]) {
      const c = await context(view), p = await c.newPage();
      await p.goto("https://maplefm.gg/quests/route/", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => document.querySelectorAll(".acts .bring").length > 5, null, { timeout: 30000 }).catch(() => {});
      const r = await p.evaluate(() => ({ n: document.querySelectorAll(".acts .bring").length, W: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth }));
      ok("quest route drew its \"Also bring\" lines (or this proves nothing), " + view, r.n > 5, JSON.stringify(r));
      ok("quest route is no wider than the screen, " + view, r.sw <= r.W, JSON.stringify(r));
      await c.close();
    }
    // a damaged item link still opens the board
    for (const view of ["desktop", "phone"]) {
      const c = await context(view), p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/#item=%E0%A4%A", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: 60000 }).catch(() => {});
      const n = await p.evaluate(() => document.querySelectorAll("#rows tr[data-item]").length);
      ok("a link cut inside a % code still draws the board, " + view, n > 10, n);
      ok("no \"URI malformed\" error, " + view, !errs.some((e) => /URI/.test(e)), errs.join(" | "));
      await c.close();
    }
    // Q-LINK: two item links (or two presses of Back) inside one 250 ms wait end on the last one
    for (const view of ["desktop", "phone"]) {
      const c = await context(view), p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 60000 }).catch(() => {});
      const names = await p.evaluate(() => window.fmD().list.slice(5, 8).map((i) => i.item));
      const on = () => p.evaluate(() => { const ip = document.getElementById("ip"); const m = /item=([^&]+)/.exec(location.hash);
        return { card: ip && ip.dataset.item, hash: m ? decodeURIComponent(m[1]) : null }; });
      const settle = (n) => p.waitForFunction((n) => { const ip = document.getElementById("ip"); return ip && ip.dataset.item === n; }, n, { timeout: 8000 }).catch(() => {});
      ok("Q-LINK: the board loaded three items to open (or this proves nothing), " + view, names.length === 3 && names.every(Boolean), JSON.stringify(names));
      // watch the card and the address every 15 ms: once on the item asked for last, they must never go back
      const watch = (want, ms) => p.evaluate(([want, ms]) => new Promise((res) => { const seen = []; let reached = false, left = null; const t0 = performance.now();
        const iv = setInterval(() => { const ip = document.getElementById("ip"); const m = /item=([^&]+)/.exec(location.hash); let h = null; try { h = m ? decodeURIComponent(m[1]) : null; } catch (e) {}
          const c = ip && ip.dataset.item; if (c === want && h === want) reached = true; else if (reached && !left) left = { card: c, hash: h, at: Math.round(performance.now() - t0) };
          if (performance.now() - t0 > ms) { clearInterval(iv); res({ reached, left }); } }, 15); }), [want, ms]);
      for (let round = 0; round < 4; round++) {   // the race is a matter of timing: tries at several gaps
        const gap = [0, 40, 120, 200][round], a = names[round % 2], b = names[2];
        await p.evaluate(() => { location.hash = ""; }); await p.waitForTimeout(400);
        // the first link, then the second as soon as the first item's card is up (how a quick second click happens)
        await p.evaluate(([a, b, g]) => { location.hash = "item=" + encodeURIComponent(a);
          const go = () => setTimeout(() => { location.hash = "item=" + encodeURIComponent(b); }, g);
          const iv = setInterval(() => { const ip = document.getElementById("ip"); if (ip && ip.dataset.item === a) { clearInterval(iv); go(); } }, 5); setTimeout(() => clearInterval(iv), 3000); }, [a, b, gap]);
        const r = await watch(b, 1500);
        ok("Q-LINK: a second link " + gap + " ms after the first card ends on the second item and stays there, " + view, r.reached && !r.left, JSON.stringify(r));
      }
      // three items opened one after another, then Back twice, quickly: the first item, card and address, and it stays
      await p.evaluate(() => { location.hash = ""; }); await p.waitForTimeout(400);
      for (const n of names) { await p.evaluate((n) => { location.hash = "item=" + encodeURIComponent(n); }, n); await settle(n); await p.waitForTimeout(400); }
      await p.evaluate(() => { history.back(); setTimeout(() => history.back(), 40); });
      const r = await watch(names[0], 1500);
      ok("Q-LINK: Back twice, quickly, ends on the first item, card and address, and stays there, " + view, r.reached && !r.left, JSON.stringify({ want: names[0], got: r }));
      ok("Q-LINK: no page errors, " + view, !errs.length, errs.join(" | "));
      await c.close();
    }
    // known items with no listings open themselves, not the nearest listed name
    {
      const db = JSON.parse(read("data/itemdb.json")).items.map((r) => r[0]);
      const c = await context("desktop"), p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 60000 }).catch(() => {});
      const listed = new Set((await p.evaluate(() => window.fmD().list.map((i) => i.item.toLowerCase()))));
      // names that share their start with a listed item are the ones the nearest match got wrong
      const unl = db.filter((n) => !listed.has(n.toLowerCase()) && !/^Scroll: /.test(n) && [...listed].some((l) => l !== n.toLowerCase() && l.startsWith(n.toLowerCase())));
      const pickN = ["Glowing Mushroom"].concat(unl.filter((n) => n !== "Glowing Mushroom").slice(0, 7)).filter((n) => db.includes(n));
      ok("found known unlisted items whose name starts a listed one (or this proves nothing)", pickN.length >= 4, pickN.join(", "));
      const wrong = [];
      for (const n of pickN.concat([pickN[0].toLowerCase()])) {
        await p.evaluate((n) => { location.hash = "item=" + encodeURIComponent(n); }, n);
        await p.waitForFunction((n) => { const ip = document.getElementById("ip"); return ip && ip.dataset.item && ip.dataset.item.toLowerCase() === n.toLowerCase(); }, n, { timeout: 6000 }).catch(() => {});
        const got = await p.evaluate(() => (document.getElementById("ip") || {}).dataset.item);
        if (!got || got.toLowerCase() !== n.toLowerCase()) wrong.push(n + " -> " + got);
        await p.evaluate(() => { location.hash = ""; }); await p.waitForTimeout(300);
      }
      ok("each opens its own card (any case), never another item's", !wrong.length, wrong.join(" | "));
      await p.evaluate(() => { location.hash = "item=" + encodeURIComponent("Wrok Gloves"); });
      await p.waitForFunction(() => (document.getElementById("ip") || {}).dataset.item === "Work Gloves", null, { timeout: 6000 }).catch(() => {});
      ok("a misspelt name still opens the nearest match", (await p.evaluate(() => (document.getElementById("ip") || {}).dataset.item)) === "Work Gloves");
      ok("no page errors", !errs.length, errs.join(" | "));
      await c.close();
    }
    // the same links opened FRESH (a shared link, a new tab): the item list may arrive before or after the
    // prices, so a page that stays open, as above, can't see this. Each name twice on a computer and once on a phone.
    for (const [dev, times] of [["desktop", 2], ["phone", 1]]) {
      const c = await context(dev), wrong = [], errs = [], says = [];
      const names = ["Glowing Mushroom"].concat(JSON.parse(read("data/itemdb.json")).items.map((r) => r[0]).filter((n) => /^Gold Brist$|^A Gift for JM$/.test(n)));
      for (let t = 0; t < times; t++) for (const n of names) {
        const p = await c.newPage(); p.on("pageerror", (e) => errs.push(e.message));
        await p.goto("https://maplefm.gg/#item=" + encodeURIComponent(n), { waitUntil: "domcontentloaded" });
        await p.waitForFunction((n) => { const ip = document.getElementById("ip"); return ip && ip.dataset.item && ip.dataset.item.toLowerCase() === n.toLowerCase(); }, n, { timeout: 15000 }).catch(() => {});
        await p.waitForTimeout(1500);   // and it stays that item once the prices are in
        const got = await p.evaluate(() => (document.getElementById("ip") || {}).dataset.item);
        if (!got || got.toLowerCase() !== n.toLowerCase()) wrong.push(n + " -> " + got);
        if (n === "Glowing Mushroom") await p.waitForSelector(".nosale", { timeout: 20000 }).catch(() => {});
        if (n === "Glowing Mushroom") says.push(await p.evaluate(() => (document.querySelector(".nosale") || { textContent: "" }).textContent));
        await p.close();
      }
      ok(dev + ": a fresh link to an unlisted item opens that item, every time (" + names.length * times + " loads)", names.length >= 2 && !wrong.length, wrong.join(" | ") || names.join(", "));
      // it used to send players to a "Last 30 days" choice that changed nothing
      ok(dev + ": an item without sales says how to scan one", says.length === times && says.every((x) => x === "No sales seen yet. To scan a listing, open the shop with FM Watcher running."), says.join(" | "));
      ok(dev + ": no page errors on fresh links", !errs.length, errs.slice(0, 3).join(" | "));
      await c.close();
    }
    // after a switch the totals are those of the world on the screen, as on a page opened in it, there and back; also
    // when their file comes late, with the switch (and a switch back) before it. An item keeps its "Full price history"
    {
      const total = (p) => p.evaluate(() => { const t = ["life"].map((i) => (document.getElementById(i) || {}).textContent || "").join(" "), n = (r) => { const m = r.exec(t); return m ? +m[1].replace(/,/g, "") : null; }; return { scanned: n(/([\d,]+)(?:\+[\d,]+)? listings scanned/), sale: n(/([\d,]+)(?:\+[\d,]+)? for sale now/), shops: n(/([\d,]+) shops/), since: (/since (\w{3} \d+)/i.exec(t) || [])[1] }; });
      const near = (a, b) => a === b || Math.abs(a - b) <= b * .02, same = (a, b) => !!(a.scanned && b.scanned) && near(a.scanned, b.scanned) && a.shops === b.shops && a.since === b.since && (a.sale === null) === (b.sale === null) && near(a.sale, b.sale);
      const start = async (w, late) => { const c = await context("desktop"); if (late) await c.route(/lifetime-public\.json/, async (r) => { await new Promise((f) => setTimeout(f, late)); await r.fallback(); }); const p = await c.newPage(); await p.goto("https://maplefm.gg/" + (w === "Zenith" ? "?w=zenith" : ""), { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && !fmD().preview, null, { timeout: 60000 }); return p; };
      const to = async (p, w, ms) => { await p.evaluate((w) => document.querySelector('#worldsw button[data-world="' + w + '"]').click(), w); await p.waitForFunction((w) => document.querySelector('#worldsw button[data-world="' + w + '"]').getAttribute("aria-pressed") === "true", w, { timeout: 30000 }); await p.waitForTimeout(ms); };
      const [W, Z] = await Promise.all([start("Windia"), start("Zenith")]); await W.waitForTimeout(3500); const real = { Windia: await total(W), Zenith: await total(Z) };
      ok("each world has its own totals", real.Windia.scanned > 2 * real.Zenith.scanned && real.Windia.since !== real.Zenith.since, JSON.stringify(real));
      for (const [p, there, back] of [[W, "Zenith", "Windia"], [Z, "Windia", "Zenith"]]) {
        await to(p, there, 0); let t = await total(p); ok("from " + back + " to " + there + ": its totals at once", same(t, real[there]), JSON.stringify([t, real[there]]));
        await p.waitForTimeout(3500); t = await total(p); ok("from " + back + " to " + there + ": still its totals when new scans have come", same(t, real[there]), JSON.stringify([t, real[there]]));
        if (there === "Windia") { await p.evaluate(() => { location.hash = "item=Work%20Gloves"; }); ok("opened in Zenith, then Windia: an item still links to its full price history", await p.waitForFunction(() => [...document.querySelectorAll('#ip a[href^="/item/"]')].some((e) => /Full price history/.test(e.textContent)), null, { timeout: 8000 }).then(() => true, () => false), "no link"); }
        await to(p, back, 3500); t = await total(p); ok("and back in " + back + " its own again", same(t, real[back]), JSON.stringify([t, real[back]])); await p.context().close();
      }
      for (const w of ["Windia", "Zenith"]) { const o = w === "Windia" ? "Zenith" : "Windia", p = await start(w, 9000); await to(p, o, 0); if (w === "Zenith") { await to(p, w, 0); } const last = w === "Zenith" ? w : o; ok("totals that come late (" + w + "): none shown before", (await total(p)).scanned === null, JSON.stringify(await total(p))); await p.waitForFunction(() => /listings scanned/.test(document.body.textContent), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(300); const t = await total(p); ok("totals that come late (" + w + ") are those of the world on the screen", same(t, real[last]), JSON.stringify([last, t, real[last]])); await p.context().close(); }
    }
    // Market Activity: until Dec 26 2026 "30D" showed the 7-day numbers, because the finished board holds 7 days of sales
    for (const dev of ["desktop", "phone"]) for (const w of ["Windia", "Zenith"]) {
      const c = await context(dev), p = await c.newPage(); await p.addInitScript((w) => { localStorage.setItem("fm-world", w); localStorage.setItem("fm-activity", "true"); }, w);
      await p.goto("https://maplefm.gg/" + (w === "Zenith" ? "?w=zenith" : ""), { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && !fmD().preview && fmD().snap && document.querySelector("#act .stat"), null, { timeout: 60000 }); await p.waitForTimeout(800);
      const look = () => p.evaluate(() => ({ says: document.getElementById("aseg").textContent, units: document.querySelectorAll("#act .stat b")[1].textContent, days: Math.round((Date.now() - Math.min(...fmD().sales.map((l) => l.t))) / 864e5) })), a = await look();
      ok(dev + " " + w + ": Market Activity names the 7 days it holds and offers no 30D", a.days <= 8 && a.says === "Last 7 days", JSON.stringify(a));
      // with 30 days in the page both are there, and they differ
      const both = await p.evaluate(() => { const S = fmD().sales, m = document.getElementById("m-activity"), n = () => document.querySelectorAll("#act .stat b")[1].textContent, go = (t) => { const b = [...document.querySelectorAll("#aseg button")].find((x) => x.textContent === t); if (b) b.click(); return b ? n() : "no " + t; };
        S.push(Object.assign({}, S[0], { t: Date.now() - 29 * 864e5, q: 5000 })); m.dispatchEvent(new Event("change")); const o = [go("7D"), go("30D")]; S.pop(); return o; });
      ok(dev + " " + w + ": with 30 days of sales in the page 7D and 30D are there and differ", both[0] === a.units && both[1] !== both[0] && !/no /.test(both.join()), both.join(" | "));
      await c.close();
    }
    // an item opens at its top, also when the one before it was closed halfway down
    for (const dev of ["desktop", "phone"]) {
      const c = await context(dev), p = await c.newPage(), off = []; let moved = 0;
      await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForSelector("#rows tr[data-item]", { timeout: 20000 });
      for (let k = 0; k < 4; k++) {
        await p.locator("#rows tr[data-item]").nth(k).click({ position: { x: 60, y: 12 } }); await p.waitForFunction(() => document.getElementById("side").offsetHeight > 200); await p.waitForTimeout(700);
        const at = await p.evaluate(() => { const s = document.getElementById("side"), t = s.scrollTop; s.scrollTop = 300; return [Math.round(t), s.scrollTop]; });
        if (at[0] > 2) off.push(k + 1 + ": " + at[0]); if (at[1] > 50) moved++;
        await p.waitForTimeout(100); await p.goBack(); await p.waitForFunction(() => !/item=/.test(location.hash)); await p.waitForTimeout(200);
      }
      ok(dev + ": each item opens at its top (4 opened, " + moved + " left halfway down)", !off.length && moved > 1, "opened partway down: " + off.join(", "));
      await c.close();
    }
    // and Back leaves the list where it was: the browser's Back and the item's own Back button, after reading halfway down the item
    for (const dev of ["desktop", "phone"]) for (const w of ["Windia", "Zenith"]) {
      const c = await context(dev), p = await c.newPage(), off = [];
      // how far down the list is: the page, and the box the list scrolls in on a computer
      const at = () => p.evaluate(() => { let y = scrollY; for (let e = document.querySelector("#rows").parentElement; e && e !== document.documentElement; e = e.parentElement) y += e.scrollTop; return Math.round(y); });
      await p.goto("https://maplefm.gg/" + (w === "Zenith" ? "?w=zenith" : ""), { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && !fmD().preview && document.querySelectorAll("#rows tr[data-item]").length > 25, null, { timeout: 60000 }); await p.waitForTimeout(800);
      for (const how of ["the browser's Back", "its own Back button"]) {
        const n = await p.evaluate(() => { const r = [...document.querySelectorAll("#rows tr[data-item]")][20]; r.scrollIntoView({ block: "center" }); return r.dataset.item; }); await p.waitForTimeout(500);
        const was = await at(); await p.locator("#rows tr[data-item]").nth(20).click({ position: { x: 60, y: 12 } }); await p.waitForFunction(() => /item=/.test(location.hash) && document.getElementById("side").offsetHeight > 200); await p.waitForTimeout(700);
        await p.evaluate(() => { document.getElementById("side").scrollTop = 300; }); await p.waitForTimeout(100);
        if (how[0] === "t") await p.goBack(); else await p.evaluate(() => { const b = [...document.querySelectorAll("#side button, #side a")].find((e) => e.offsetHeight && /back|close/i.test(e.textContent + (e.getAttribute("aria-label") || ""))); if (!b) throw new Error("no Back button"); b.click(); });
        await p.waitForFunction(() => !/item=/.test(location.hash)); await p.waitForTimeout(700); const now = await at(); if (was < 200 || Math.abs(now - was) > 3) off.push(how + " after " + n + ": " + was + " to " + now);
      }
      ok(dev + " " + w + ": Back from an item leaves the list where it was", !off.length, off.join(", ")); await c.close();
    }
    // the front page zoomed far in: never wider than the screen, or older Safari doesn't open it at all
    for (const w of [215, 211, 201, 195, 160, 130]) {
      const c = await context("phone"), p = await c.newPage(); await p.setViewportSize({ width: w, height: 640 });
      await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForSelector("tr[data-item]", { state: "attached", timeout: 20000 }).catch(() => {}); await p.waitForTimeout(400);
      const r = await p.evaluate((w) => ({ wide: document.documentElement.scrollWidth - w, out: [...document.querySelectorAll(".top .worldsw button, .top #menubtn, .top .ssf input, .top .ssf button")].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.left < 0 || b.right > w + 1); }).map((e) => e.textContent.trim() || e.id) }), w);
      ok("the front page fits a screen " + w + " px wide", r.wide <= 0 && !r.out.length, r.wide + " px too wide, outside: " + r.out.join(", "));
      await c.close();
    }
    // a zoomed phone: Live or Delayed stands whole beside the logo and the worlds, nothing on top of anything
    for (const w of [130, 195, 215, 260, 299, 320]) {
      const c = await context("phone"), p = await c.newPage(); await p.setViewportSize({ width: w, height: 640 }); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForSelector("#rows tr[data-item]", { state: "attached", timeout: 20000 }).catch(() => {}); await p.waitForTimeout(400);
      const r = await p.evaluate((w) => { const b = document.getElementById("livepill"), t = document.getElementById("livetxt"); b.classList.add("stale"); t.textContent = "Delayed";
        const box = (e) => e.getBoundingClientRect(), worlds = [...document.querySelectorAll("#worldsw button")], h1 = document.querySelector(".top .brand h1"), S = [["dot", b.querySelector(".live")], ["word", t], ["worlds", document.getElementById("worldsw")], ["search", document.querySelector(".hsearch .search")], ["logo", box(h1.parentElement).width > 2 ? h1.querySelector("img") || h1 : null]].filter((x) => x[1]).map(([n, e]) => [n, box(e)]), hit = [];
        S.forEach(([n, a], i) => { if (a.left < 0 || a.right > w || !a.width) hit.push(n + " outside"); S.slice(i + 1).forEach(([m, z]) => { if (a.left < z.right - 1 && z.left < a.right - 1 && a.top < z.bottom - 1 && z.top < a.bottom - 1) hit.push(n + " on " + m); }); });
        worlds.forEach((e) => { const i = e.querySelector("img"), B = box(e), I = box(i); if (I.left < B.left - 1 || I.right > B.right + 1 || e.scrollWidth > e.clientWidth + 1) hit.push(e.dataset.world + " cut"); }); return hit; }, w);
      ok("on a screen " + w + " px wide the sign, the worlds, the logo and the search stand apart", !r.length, JSON.stringify(r)); await c.close();
    }
    // the longest Discord name of a signed-in Club member doesn't make the page wider than a phone either
    for (const w of [390, 195, 130]) {
      const c = await context("phone"), J = (o) => (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: JSON.stringify(o) });
      await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, J({ signedIn: true, account: { id: "900000000000000002", name: "W".repeat(32), club: true, watchers: [] } })); await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, J({ settings: {}, updated: 0 })); await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, J({ world: "Windia", deals: [] }));
      const p = await c.newPage(); await p.setViewportSize({ width: w, height: 640 }); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForSelector(".signpill.in", { state: "attached", timeout: 20000 }).catch(() => {}); await p.waitForTimeout(400);
      const r = await p.evaluate((w) => { const e = document.querySelector(".signpill.in"), b = e && e.getBoundingClientRect(), t = e && e.querySelector(".clubtag").getBoundingClientRect(); return { wide: document.documentElement.scrollWidth - w, in: !!b && b.right <= w && t.right <= b.right, name: e ? e.querySelector("#signtxt").textContent.length : 0 }; }, w);
      ok("a member's 32-letter name fits a screen " + w + " px wide", r.wide <= 0 && r.in && r.name === 32, JSON.stringify(r));
      await p.evaluate(() => document.getElementById("menubtn").click()); await p.waitForTimeout(300);
      const m = await p.evaluate((w) => [...document.querySelectorAll(".menu, .menu :is(a, b, small, button, label)")].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.left < 0 || b.right > w); }).map((e) => e.id || e.textContent.trim().slice(0, 30)), w);
      ok("and the whole menu with that name stands inside a screen " + w + " px wide", !m.length, m.join(", "));
      await c.close();
    }
    // the order chosen and the line that names it always agree, also where writing the same text again reports no change
    for (const dev of ["desktop", "phone"]) {
      const c = await context(dev), p = await c.newPage();
      await p.addInitScript(() => { const d = Object.getOwnPropertyDescriptor(Node.prototype, "textContent"); Object.defineProperty(Node.prototype, "textContent", { ...d, set(v) { const t = this.firstChild; if (t && t === this.lastChild && t.nodeType === 3 && t.data === String(v)) return; d.set.call(this, v); } }); });
      await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr[data-item]"), null, { timeout: 30000 }); await p.waitForTimeout(800);
      const got = [];
      for (const o of ["Highest price", "Lowest price", "Most seen sold", "Total asked"]) {
        await p.click("#fbtn"); await p.locator("#fsort .fchip", { hasText: o.replace(" asked", "") }).click(); await p.waitForTimeout(500);
        got.push(await p.evaluate((o) => [o, document.getElementById("fnow").firstElementChild.textContent.toLowerCase().replace(/\s+/g, " ").startsWith("sorted by " + o.toLowerCase()), document.querySelector('#fsort [aria-pressed="true"]').innerText.toLowerCase().replace(/\s+/g, " ") === o.toLowerCase(), !!document.querySelector("#fby #fback, #fby button") === (o !== "Total asked")], o));
      }
      ok(dev + ": the line over the list names the order chosen, and the way back stands there only when it leads somewhere", got.every((g) => g[1] && g[2] && g[3]), JSON.stringify(got)); await c.close();
    }
    // new prices leave the buttons over the list alone, and a button that goes hands the keyboard on
    for (const dev of ["desktop", "phone"]) {
      const c = await context(dev), p = await c.newPage(); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr[data-item]"), null, { timeout: 30000 }); await p.waitForTimeout(800);
      const r = await p.evaluate(async () => {
        const w = () => new Promise((f) => setTimeout(f, 400)), $ = (s) => document.querySelector(s), again = async () => { const s = FMFRONT.sort(); FMFRONT.sort(s[0], s[1]); await w(); }, at = () => document.activeElement.textContent.trim(), o = {};
        FMFRONT.sort("typ", -1); await w();
        const c = document.getElementById("cls"); c.selectedIndex = 1; c.dispatchEvent(new Event("change", { bubbles: true })); const f = document.getElementById("f-sold"); f.checked = true; f.dispatchEvent(new Event("change", { bubbles: true })); await w();
        const back = $(".fback"), tag = $("#ftags .ftag"), n = document.querySelectorAll("#ftags .ftag").length; o.there = !!back && back.getClientRects().length > 0; o.tags = n;
        if (o.there) { back.focus(); await again(); o.back = document.activeElement === back && back.isConnected; }
        tag.focus(); await again(); o.tag = document.activeElement === tag && tag.isConnected;
        const next = document.querySelectorAll("#ftags .ftag")[1]; o.next = next ? next.textContent : ""; tag.click(); await w(); o.on = at() === o.next && document.querySelectorAll("#ftags .ftag").length === n - 1;
        document.activeElement.click(); await w(); o.last = document.activeElement.id; o.gone = !$("#ftags .ftag");
        if (o.there) { $(".fback").focus(); $(".fback").click(); await w(); o.home = document.activeElement.id; }
        return o;
      });
      ok(dev + ": new prices don't take the keyboard from the filter tags or the way back", r.tags === 2 && r.tag && (dev === "phone" || r.there && r.back), JSON.stringify(r));
      ok(dev + ": a tag or the way back that goes hands the keyboard to the next button", r.on && r.gone && r.last === "fbtn" && (!r.there || r.home === "fbtn"), JSON.stringify(r)); await c.close();
    }
    // zoomed far in, everything at the top of the front page still shows what it is
    {
      const c = await context("phone"), p = await c.newPage(); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr[data-item]"), null, { timeout: 30000 });
      for (const w of [130, 160, 195, 215, 240, 241, 259, 260, 280, 320, 390]) {
        await p.setViewportSize({ width: w, height: 640 }); let r, good = false;
        for (let k = 0; k < 8 && !good; k++) { await p.waitForTimeout(300); r = await p.evaluate(() => { const seen = (e) => { const b = e && e.getBoundingClientRect(); return !!b && b.width >= 12 && b.height >= 12 && b.left >= 0 && b.right <= innerWidth; };
          return { worlds: [...document.querySelectorAll(".top [data-world]")].map((b) => seen(b) && seen(b.querySelector("img"))), glass: seen(document.querySelector(".hsearch .search > svg")), kinds: [...document.querySelectorAll("#chips .cchip")].filter((e) => e.offsetWidth).map((e) => [Math.round(e.getBoundingClientRect().height), e.querySelector("img") ? e.scrollWidth - e.clientWidth : 99]), wide: document.documentElement.scrollWidth - innerWidth }; }); good = r.worlds.length === 2 && r.worlds.every(Boolean) && r.glass && r.kinds.length === 6 && r.kinds.every((k) => k[0] >= 44 && k[0] <= 60 && k[1] <= 1) && r.wide <= 0; }
        ok("a screen " + w + " px wide shows both worlds' pictures, the glass in the search box and six whole kinds", good, JSON.stringify(r));
      }
      await c.close();
    }
    // every share picture the quest route names exists in this checkout
    {
      const html = read("quests/route/index.html"), imgs = [...html.matchAll(/<meta[^>]+(?:property|name)="(?:og|twitter):image"[^>]+content="https:\/\/maplefm\.gg\/([^"]+)"/g)].map((m) => m[1]);
      ok("the quest route names a share picture", imgs.length > 0, "none");
      for (const f of imgs) ok("share picture " + f + " exists", fs.existsSync(path.join(ROOT, f)), f);
    }
    // a double tap on the × of a saved row takes one row, a later press takes the next
    { const names = ["Steely Throwing Knives", "Power Elixir", "Work Gloves", "Elixir"];
      for (const view of ["phone", "desktop"]) for (const [what, tab, rows, key] of [["trades", "tab-pos", "#trade-rows", "fm-trades"], ["watchlist", "tab-pos", "#watch-rows", "fm-watch"], ["sell list", "tab-sell", "#sell-rows", "fm-sell"]]) {
        const c = await context(view), p = await c.newPage();
        await p.addInitScript((n) => { if (sessionStorage.seeded) return; sessionStorage.seeded = 1; const t = Date.now(), w = {}; n.forEach((i, k) => { w[i] = { p: 100, t: t - k * 1000 }; });
          localStorage.setItem("fm-trades", JSON.stringify(n.map((i, k) => ({ id: "t" + k, i, side: "buy", q: 1, p: 1000, t: t - k * 1000 })))); localStorage.setItem("fm-watch", JSON.stringify(w)); localStorage.setItem("fm-sell", JSON.stringify(n.map((i, k) => ({ i, q: 1, t: t - k * 1000 })))); }, names);
        await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && !fmD().preview, null, { timeout: 60000 }); await p.evaluate((t) => document.getElementById(t).click(), tab); await p.waitForTimeout(600);
        // the presses land on whatever stands there, like a finger: the second finds the row that moved up
        const press = () => p.evaluate((r) => document.querySelectorAll(r + " .rm")[1].click(), rows), left = () => p.evaluate((k) => Object.keys(JSON.parse(localStorage.getItem(k))).length, key);
        const n0 = await left(); await press(); await p.waitForTimeout(80); await press(); await p.waitForTimeout(200); const n1 = await left(); await p.waitForTimeout(400); await press(); await p.waitForTimeout(200); const n2 = await left();
        ok(view + ": a double tap on the × in the " + what + " removes one", n0 === 4 && n1 === 3, [n0, n1]); ok(view + ": a later press removes the next (" + what + ")", n2 === 2, n2);
        // a slow phone: drawing the list takes 0.5 s and the second tap is handed on after it, with the time of the handing on
        await p.waitForTimeout(500); const n3 = await p.evaluate(([r, k]) => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (a, b) { set.call(this, a, b); if (a === k) for (const e = performance.now() + 500; performance.now() < e;); };
          const at = () => document.querySelectorAll(r + " .rm")[0]; at().click(); at() && at().click(); Storage.prototype.setItem = set; return Object.keys(JSON.parse(localStorage.getItem(k))).length; }, [rows, key]);
        ok(view + ": a slow phone's second tap removes nothing more (" + what + ")", n3 === 1, n3);
        await c.close(); }
      // only a second press on the same spot is held back: another row, and another list, count at once
      for (const view of ["phone", "desktop"]) {
        const c = await context(view), p = await c.newPage();
        await p.addInitScript((n) => { if (sessionStorage.seeded) return; sessionStorage.seeded = 1; const t = Date.now(), w = {}; n.forEach((i, k) => { w[i] = { p: 100, t: t - k * 1000 }; });
          localStorage.setItem("fm-trades", JSON.stringify(n.map((i, k) => ({ id: "t" + k, i, side: "buy", q: 1, p: 1000, t: t - k * 1000 })))); localStorage.setItem("fm-watch", JSON.stringify(w)); localStorage.setItem("fm-sell", JSON.stringify(n.map((i, k) => ({ i, q: 1, t: t - k * 1000 })))); }, names);
        await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && !fmD().preview, null, { timeout: 60000 }); await p.evaluate(() => document.getElementById("tab-pos").click()); await p.waitForTimeout(600);
        // a press with a place, as a finger or a mouse makes it, on whatever button lies there
        const got = await p.evaluate(() => {
          const left = () => ["fm-trades", "fm-watch", "fm-sell"].map((k) => Object.keys(JSON.parse(localStorage.getItem(k))).length).join(), out = [];
          const spot = (r, k) => { const q = document.querySelectorAll(r + " .rm")[k].getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; };
          const press = (r, [x, y]) => { const b = [...document.querySelectorAll(r + " .rm")].find((e) => { const q = e.getBoundingClientRect(); return x >= q.left && x <= q.right && y >= q.top && y <= q.bottom; }); if (b) b.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y })); out.push(left()); };
          const a = spot("#trade-rows", 0); press("#trade-rows", a); press("#trade-rows", a); press("#trade-rows", spot("#trade-rows", 2)); press("#watch-rows", spot("#watch-rows", 0));
          document.getElementById("tab-sell").click(); press("#sell-rows", spot("#sell-rows", 0)); return out.join(" "); });
        ok(view + ": right after a removal the same spot does nothing, another row and another list count at once", got === "3,4,4 3,4,4 2,4,4 2,3,4 2,3,3", got);
        await c.close(); }
      // the same on a watchlist price move, and on a stat alert's Delete (signed in, made-up account, the server's answer takes 0.15 s)
      for (const view of ["phone", "desktop"]) {
        const c = await context(view), p = await c.newPage(); let slow = 150, down = false; const sent = []; let alerts = names.concat(names, names, names, names, names).map((i, k) => ({ id: "aaaaaa" + (10 + k), item: "Work Gloves", stats: [{ k: "ATT", min: k + 1 }], on: true }));
        const say = (r, o) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" }, body: JSON.stringify(o) });
        await c.route(/api\.maplefm\.gg\/me(\?|$)/, (r) => say(r, { signedIn: true, account: { id: "1", name: "Made Up" }, data: {} }));
        await c.route(/api\.maplefm\.gg\/me\/alerts/, async (r) => { if (r.request().method() === "POST") { const j = JSON.parse(r.request().postData()), l = j.alerts; if (down) { sent.push(alerts.filter((a) => !l.some((b) => b.id === a.id && b.on)).map((a) => a.id).join()); return r.abort(); } const was = j.was || l; alerts = alerts.filter((a) => l.some((b) => b.id === a.id) || !was.some((b) => b.id === a.id)).map((a) => l.find((b) => b.id === a.id) || a); const mine = alerts.slice(); await new Promise((z) => setTimeout(z, slow)); return say(r, { allowed: true, max: 25, alerts: mine }); } else if (down === "all") return r.abort(); return say(r, { allowed: true, max: 25, alerts }); });
        const ready = () => p.waitForFunction(() => window.fmD && fmD() && !fmD().preview, null, { timeout: 60000 });
        await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await ready();
        await p.evaluate(() => { const w = {}; Object.values(fmD().byName).filter((i) => !i.equip && i.mv && i.mv[0] != null && Math.abs(i.mv[0]) >= 0.05).slice(0, 4).forEach((i, k) => { w[i.item] = { p: 100, t: Date.now() - k * 1000 }; }); localStorage.setItem("fm-watch", JSON.stringify(w)); localStorage.setItem("fm-watch-th", "3"); });
        await p.reload({ waitUntil: "domcontentloaded" }); await ready(); await p.waitForTimeout(800);
        const moves = () => p.evaluate(() => document.querySelectorAll("#walert-list .wx").length), wx = () => p.evaluate(() => document.querySelectorAll("#walert-list .wx")[1].click());
        const m0 = await moves(); await wx(); await p.waitForTimeout(80); await wx(); await p.waitForTimeout(100); const m1 = await moves(); await p.waitForTimeout(500); await wx(); const m2 = await moves();
        ok(view + ": a double tap on a price move's × clears one, a later press the next", m0 === 4 && m1 === 3 && m2 === 2, [m0, m1, m2]);
        await p.evaluate(() => document.getElementById("walerts").click()); await p.waitForSelector("#alertdlg .arow", { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(500);
        const del = () => p.evaluate(() => { const r = document.querySelectorAll("#alertdlg .arow")[1]; if (r) r.querySelectorAll("button")[1].click(); });
        await del(); await p.waitForTimeout(280); await del(); await p.waitForTimeout(700); const a1 = alerts.length; await del(); await p.waitForTimeout(400);
        ok(view + ": a double tap on a stat alert's Delete removes one, a later press the next", a1 === 23 && alerts.length === 22, [a1, alerts.length]);
        // the answer takes 0.3 s and the second tap comes 0.5 s after the first, just after the list is drawn again
        slow = 300; await p.waitForTimeout(500); await del(); await p.waitForTimeout(500); await del(); await p.waitForTimeout(800); ok(view + ": the same with a slower answer", alerts.length === 21, alerts.length);
        // a save that fails puts a line above the list and moves it: the same spot pressed again never reaches another alert
        if (view === "desktop") for (const [how, word] of [["all", "Delete"], ["save", "Pause"]]) {
          down = false; await p.evaluate(() => { document.querySelector("#alertdlg .nx").click(); document.getElementById("walerts").click(); }); await p.waitForTimeout(600); down = how; sent.length = 0;
          const row = p.locator("#alertdlg .arow").nth(19), b = row.locator("button", { hasText: word }); await b.scrollIntoViewIfNeeded(); await p.waitForTimeout(100); const x = await b.boundingBox(), hit = () => p.mouse.click(x.x + x.width / 2, x.y + x.height / 2);
          await hit(); await p.waitForSelector("#alertdlg .aerr"); await p.waitForTimeout(700);
          // letters differ from browser to browser: the list is moved the last few pixels, so that another alert's button does lie there
          const nudge = () => p.evaluate(([y, w]) => { const o = [...document.querySelectorAll("#alertdlg .arow")].filter((r, k) => k !== 19).map((r) => [...r.querySelectorAll("button")].find((b) => b.textContent === w)).map((b) => { const q = b.getBoundingClientRect(); return [q.top + q.height / 2 - y, b]; }).filter((v) => v[0] >= 0).sort((m, n) => m[0] - n[0])[0];
            let e = o[1]; while (e && !(e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; if (e) e.scrollTop += o[0]; }, [x.y + x.height / 2, word]); await nudge();
          const at = () => p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y), r = e && e.closest(".arow"); return e.tagName === "BUTTON" && r ? [...r.parentNode.querySelectorAll(".arow")].indexOf(r) : -1; }, [x.x + x.width / 2, x.y + x.height / 2]); const under = await at(); await hit(); await p.waitForTimeout(400);
          ok("a failed " + word + " (" + how + "): another alert's button lies there now, and pressing there again changes nothing", under >= 0 && under !== 19 && sent.length === 1 && sent[0] === alerts[19].id, [under, sent]);
          await b.evaluate((e) => e.scrollIntoView({ block: "end" })); const far = Math.abs((await b.boundingBox()).y - x.y); await b.click(); await p.waitForTimeout(400); ok("a failed " + word + " (" + how + "): its own button tries again", sent.length === 2 && sent[1] === alerts[19].id, sent);
          // that failed too, at the button's new place: the first spot stays safe as well
          await p.waitForTimeout(300); await nudge(); const now = await at(); await hit(); await p.waitForTimeout(400); ok("a failed " + word + " (" + how + "): failed twice, and the first spot still changes no other alert", far > 60 && now >= 0 && now !== 19 && sent.length === 2, [far, now, sent]);
          // its own button counts beside that spot too: only another alert's button is held there
          const near = await p.evaluate(([y, w]) => { const b = [...document.querySelectorAll("#alertdlg .arow")[19].querySelectorAll("button")].find((b) => b.textContent === w), q = () => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; }; let e = b; while (e && !(e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; if (e) e.scrollTop += q() - y - 12; return Math.abs(q() - y); }, [x.y + x.height / 2, word]);
          await b.click(); await p.waitForTimeout(400); ok("a failed " + word + " (" + how + "): its own button, close to that spot, still counts", near < 30 && sent.length === 3 && sent[2] === alerts[19].id, [near, sent]); }
        // one alert's slow answer lands between the two taps on another alert, and moves the list under the finger
        down = false; slow = 600; await p.evaluate(() => { document.querySelector("#alertdlg .nx").click(); document.getElementById("walerts").click(); }); await p.waitForTimeout(700);
        { const n = alerts.length, mid = (k) => p.evaluate((k) => { const q = document.querySelectorAll("#alertdlg .arow")[k].querySelectorAll("button")[1].getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; }, k);
          await p.evaluate(() => document.querySelectorAll("#alertdlg .arow")[3].scrollIntoView({ block: "center" })); await p.waitForTimeout(100); const a = await mid(1), b = await mid(4);
          // both presses with a place, on whatever lies there: 500 ms after the first alert's, and 100 ms after its answer has drawn the list again
          const under = await p.evaluate(([a, b]) => new Promise((done) => { const press = ([x, y]) => { const e = document.elementFromPoint(x, y); if (e) e.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y })); return e ? e.textContent.slice(0, 20) : ""; };
            const rows = () => document.querySelectorAll("#alertdlg .arow").length, n = rows(); press(a); setTimeout(() => { press(b); const t = setInterval(() => { if (rows() === n) return; clearInterval(t); setTimeout(() => done(press(b)), 100); }, 10); }, 480); }), [a, b]);
          await p.waitForTimeout(1500); ok(view + ": a double tap on one alert's Delete while another's slow answer comes in removes those two, no third", alerts.length === n - 2, [n, alerts.length, under]); }
        await c.close(); } }
  } finally { await browser.close(); }
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " FAILED" : "all ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("CRASH " + (e && e.stack || e)); process.exit(2); });
