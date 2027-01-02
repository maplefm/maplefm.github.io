// The front page the way a player uses it: what a strip, button or badge shows must be what it opens, and a price the
// board isn't sure of (flagged, rough, a lead, under 3 sales) never headlines. Serves this checkout's board on maplefm.gg
// with live data. Run: NODE_PATH=$(npm root -g) node tests/frontdoor-ux.cjs [chromium|webkit] [phone|desktop]  (exit 1 on any failure)
const pw = require("playwright"), ENGINE = pw[process.argv[2] || "chromium"], PHONE = (process.argv[3] || "phone") === "phone";
const fs = require("fs"), R = require("path").join(__dirname, "..") + "/", OUT = (process.env.OUT || require("os").tmpdir()) + "/";
const DBID = {}; JSON.parse(fs.readFileSync(R + "data/itemdb.json", "utf8")).items.forEach((r) => { (DBID[r[0].toLowerCase()] || (DBID[r[0].toLowerCase()] = [])).push(r[1]); });
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
(async () => {
  const b = require("./fixture.cjs").attach(await ENGINE.launch());
  const ctx = await b.newContext(PHONE ? Object.assign({}, pw.devices["iPhone 13"]) : { viewport: { width: 1440, height: 900 } });
  await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));   // automated checks stay off classicrank.com's keyless API (Nov 19 2026)
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  // the recorded pack holds no shop-window crops: say so, or a board that draws more rows asks for files it can't answer
  if (process.env.FIXTURE) await ctx.route(/\/live\/data\/icons\/index\.json/, (r) => r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: "[]" }));
  await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css|sitesearch\.js|advsearch\.js|kofigoal\.js|sitesearch\.js|nav\.css)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : "text/html", body: fs.readFileSync(R + f) }); });
  // the item pictures too: hundreds in one go from the live site were not always answered here (1 of 13 there in three runs on Dec 27 2026)
  const pics = {}; await ctx.route(/^https:\/\/maplefm\.gg\/i\/\d+\.png/, (r) => { const f = R + new URL(r.request().url()).pathname.slice(1), y = fs.existsSync(f); pics[y ? "here" : "missing"] = (pics[y ? "here" : "missing"] || 0) + 1; return y ? r.fulfill({ status: 200, contentType: "image/png", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "load", timeout: 90000 });
  await p.waitForFunction(() => window.fmFirm && document.querySelectorAll("#rows tr[data-item]").length > 0, null, { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(2000);
  const title = () => p.evaluate(() => { const h = document.querySelector("#ip .ih h3, #side .ih h3, #ip .eqb1 .b2-hd h2, #side .eqb1 .b2-hd h2"); return h ? h.innerText.trim() : ""; });
  // close the card the way a person does: Back on a phone, Esc on a desktop
  const close = async () => { if (PHONE) await p.tap("#sheetback"); else await p.keyboard.press("Escape"); await p.waitForTimeout(1200); };
  // Dec 6 2026: Popular re-rendered between finding the chip and scrolling to it ("Element is not attached to the
  // DOM"), so a tap that loses its element looks the selector up again, up to three times
  const tapIt = async (sel) => { for (let i = 0; ; i++) { try { const l = p.locator(sel); await l.scrollIntoViewIfNeeded({ timeout: 15000 }); if (PHONE) await l.tap(); else await l.click(); break; } catch (e) { if (i >= 2 || !/not attached|detached/i.test(e.message)) throw e; await p.waitForTimeout(500); } } await p.waitForTimeout(2500); };
  // 1. The cleaned-up front door (Nov 18 2026): "Free market search", no tagline, no biggest mover, no Ko-fi strip on
  // top; Ko-fi is one line at the end of the stats and first in the menu
  const fd = await p.evaluate(() => { const h = document.getElementById("htitle"), k = document.querySelector("#cards .kofiline"), m = document.querySelector("#menu > *");
    return { title: h ? h.textContent.trim() : "", mover: !!document.getElementById("hdeal"), strip: !!document.getElementById("kofigoal"),
      line: k ? { href: k.href, text: k.innerText.replace(/\s+/g, " ").trim() } : null, menu1: m ? m.className + " " + (m.getAttribute("href") || "") : "" }; });
  ok("heading reads Free Market Search, nothing under it", fd.title === "Free Market Search", fd.title);
  ok("biggest mover and the Ko-fi strip are gone", !fd.mover && !fd.strip);
  ok("Ko-fi line in the stats goes to Ko-fi", fd.line && /ko-fi\.com\/maplefm/.test(fd.line.href) && /Donations keep Club FM free/.test(fd.line.text), JSON.stringify(fd.line));
  ok("Ko-fi is first in the menu", /mkofi .*ko-fi\.com\/maplefm/.test(fd.menu1), fd.menu1);
  // The Popular chips gave way to the price list itself, with the
  // site's best deals beside it on a computer. None on a phone, the Deals page has them
  await p.waitForFunction(() => document.querySelector(innerWidth < 1000 ? "#rows tr[data-item]" : ".fd"), null, { timeout: 30000 }).catch(() => {});
  // The pictures wait for the item list, which can be slow here: 10 s at most. A new scan draws the list again with
  // new pictures, so the look that finds every picture is the one that counts (looking a second time could fall
  // right after such a draw: 4 of 5 there on Dec 27 2026). If none does in that time, the last look says what was missing
  const look = (phone) => { const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight; }, whole = (e) => e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).overflow === "visible";
    const rs = [...document.querySelectorAll("#rows tr[data-item]")].filter(vis), ds = [...document.querySelectorAll(".fd")].filter(vis), sb = document.querySelector(".hsearch .search").getBoundingClientRect();
    return { rows: rs.length, icons: rs.filter((r) => { const im = r.querySelector(".itc img"); return im && im.complete && im.naturalWidth; }).length, priced: rs.filter((r) => /\d/.test(r.cells[1].innerText)).length, cut: rs.map((r) => r.querySelector(".nm b")).filter((e) => !whole(e)).map((e) => e.textContent),
      searchFirst: !!rs[0] && sb.top < rs[0].getBoundingClientRect().top && sb.height >= 44, deals: ds.length, dealsWhole: ds.every((d) => d.dataset.item && /\d/.test(d.innerText) && /under/.test(d.innerText)), sideways: document.documentElement.scrollWidth > innerWidth + 1, first: rs.slice(0, 5).map((r) => r.dataset.item), dl: ds.map((d) => d.dataset.item) }; };
  const seen = await p.waitForFunction("(a) => { const l = (" + look + ")(a); return l.rows && l.icons === l.rows && l.priced === l.rows && l; }", PHONE, { timeout: 10000 }).then((h) => h.jsonValue()).catch(() => null);
  const list = seen || await p.evaluate(look, PHONE);
  ok("the search box comes before the prices", list.searchFirst, JSON.stringify(list));
  ok("prices are on the first screen, each with its picture", list.rows >= (PHONE ? 4 : 8) && list.icons === list.rows && list.priced === list.rows, list.rows + " rows, " + list.icons + " pictures, " + list.priced + " prices; asked for: " + JSON.stringify(pics));
  ok("no item name is cut off and nothing scrolls sideways", !list.cut.length && !list.sideways, list.cut.join(", "));
  // a quiet hour can hold no deal that good (Jan 2 2027, 5:24 AM ET): then the box has to say so, and the board must hold none a player could walk to
  const none = () => p.evaluate(() => { const e = document.querySelector("#fdl .fr-none"); return !!e && e.getClientRects().length > 0 && /^No (deal with 10K profit|fresh deals)/.test(e.textContent) && !FMFRONT.rows().some((x) => (x.st === "up" || x.st === "recent") && x.c && x.r && !x.eq && (FMDEALS._.est(x).net || 0) >= 1e4); });
  ok(PHONE ? "a phone's front page has no deals on it" : "best deals are beside the list", PHONE ? list.deals === 0 : (list.deals > 0 || await none()) && list.deals === await p.evaluate(() => Math.min(document.querySelectorAll("#fdl .fd").length, new Set(FMFRONT.rows().filter((x) => (FMDEALS._.est(x).net || 0) >= 1e4).map((x) => x.item)).size)), list.deals + " deals of 10,000 profit or more"); ok("every deal names its item, price and how far under typical", list.dealsWhole);
  // 2. The most traded items lead, and a row or a deal opens its own item
  const quiet = await p.evaluate(() => [...document.querySelectorAll("#rows tr[data-item]")].filter((r) => { const i = fmD().byName[r.dataset.item], t = r.innerText.toLowerCase(); return i && i.typ && (i.kind === "ask" ? !/asking price|low data/.test(t) : (i.conf === "lead" || i.unreadTyp) && !/rough price|low data/.test(t)); }).map((r) => r.dataset.item));
  ok("a price that is only an asking price, or rough, says so in words", quiet.length === 0, quiet.slice(0, 5).join(", "));
  const opens = async (sel, item) => { await tapIt(sel); const got = await p.evaluate(() => decodeURIComponent((/item=([^&]*)/.exec(location.hash) || [])[1] || "")), t = await title(); ok("a tap on " + item + " opens it", got === item && t.length > 0, got + " / " + t); await close(); };
  for (const n of [list.first[0], list.first[3]]) await opens("#rows tr[data-item=" + JSON.stringify(n) + "]", n);
  if (!PHONE) { await p.mouse.move(5, 300); await p.waitForTimeout(400); }   // the facts of the row under the pointer stand in for the deals until it leaves
  if (list.dl[0]) await opens("#fdl .fd >> nth=0", list.dl[0]);
  // 3. Big sales: only items the board is sure of
  // the owner took the Big sales strip off the header (Nov 28 2026): what's checked now is that it stays off
  ok("Big sales strip is off the header", await p.evaluate(() => !document.getElementById("tickbar")));
  if (await p.evaluate(() => !!document.getElementById("ticker"))) await p.waitForFunction(() => document.querySelector("#ticker [data-item], #ticker .tq"), null, { timeout: 30000 }).catch(() => {});
  const tick = await p.evaluate(() => [...document.querySelectorAll("#ticker [data-item]")].map((s) => s.dataset.item));
  const tickBad = await p.evaluate((ts) => ts.filter((n) => !window.fmFirm(n)), tick);
  ok("Big sales shows only sure items", tickBad.length === 0, tick.length + " sales; unsure: " + tickBad.join(", "));
  // 4. NPC badge: never on an unsure price
  for (const n of ["Two-Handed Sword", "Work Gloves", "Elixir"]) {
    await p.fill("#q", n); await p.waitForTimeout(1500);
    // the way a person picks it: the suggestion under the box
    const hit = await p.evaluate((n) => { const o = [...document.querySelectorAll("#sugg .so")].find((x) => x.innerText.replace(/\s+/g, " ").trim().toLowerCase().startsWith(n.toLowerCase() + " ") && !/scroll|show them/i.test(x.innerText.slice(n.length, n.length + 20))); if (o) o.setAttribute("data-t", "1"); return !!o; }, n);
    const sug = p.locator('#sugg .so[data-t="1"]');
    ok("suggestion offered for " + n, hit);
    if (hit) { if (PHONE) await sug.tap(); else await sug.click(); await p.waitForTimeout(2500); }
    const v = await p.evaluate((n) => { const t = document.querySelector("#ip .vend .tg, #side .vend .tg"), h = document.querySelector("#ip .ih h3, #ip .eqb1 .b2-hd h2"); return { card: h ? h.innerText : "", firm: window.fmFirm(n), badge: t ? t.textContent : "" }; }, n);
    ok("search opens " + n, v.card.toLowerCase() === n.toLowerCase(), v.card);
    ok("NPC badge only on a sure price: " + n, v.firm || !v.badge, JSON.stringify(v));
    await p.screenshot({ path: OUT + "fd-" + n.replace(/\W+/g, "-") + "-" + (PHONE ? "phone" : "desk") + ".png" }); if (v.card) await close(); await p.evaluate(() => scrollTo(0, 0)); await p.fill("#q", "");
  }
  ok("no script errors", !errs.length, errs.slice(0, 2).join("; "));
  // 5. the item list arriving late (a slow phone connection): no shop-window crop stands in for a known item's icon
  const p2 = await ctx.newPage();
  let listUrl = ""; await p2.route(/data\/itemdb\.json/, async (r) => { await new Promise((z) => setTimeout(z, 6000)); listUrl = listUrl || r.request().url(); r.fallback(); });   // fallback: the recorded market answers, not the internet
  await p2.goto("https://maplefm.gg/", { waitUntil: "load", timeout: 90000 });
  await p2.waitForFunction(() => document.querySelectorAll("#rows tr[data-item]").length > 0, null, { timeout: 60000 }).catch(() => {});
  // wait for the late list itself, not only a fixed time. Its address comes from the request: the browser's own record of
  // what it loaded stops at 250 files, and a busy live front page can pass that before the late list arrives
  for (let i = 0; i < 120 && !listUrl; i++) await p2.waitForTimeout(500);
  await p2.waitForTimeout(9000);
  const crops = await p2.evaluate(() => [...document.querySelectorAll("#picks img, #rows img")].filter((im) => /^data:|\/shard|crop/.test(im.getAttribute("src") || "")).map((im) => (im.closest("[data-item]") || {}).dataset ? im.closest("[data-item]").dataset.item : "?"));
  // Stage 5: "known" means the game data has an icon for it. An item listed in /i/missing.json has no icon anywhere (the
  // seven Dec 9 patch items, for now), and a crop is the picture it is meant to show; it is drawn as a marked full tile.
  let why = ""; const noicon = await p2.evaluate(async (u) => { try { const read = (x) => fetch(x).then(async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch (e) { throw new Error(r.status + " " + r.headers.get("content-type") + " from " + r.url + ": " + t.slice(0, 160).replace(/\s+/g, " ")); } });   // a wrong answer names itself
    const [db, miss] = await Promise.all([read(u), read("/i/missing.json")]);
    const m = new Set((Array.isArray(miss) ? miss : Object.keys(miss)).map(String)), out = {}; db.items.forEach((r) => { if (m.has(String(r[1]))) out[r[0]] = 1; }); return { out, files: performance.getEntriesByType("resource").length }; } catch (e) { return { why: String(e) }; } }, listUrl).then((r) => { why = (r.why || r.files + " files loaded") + " | " + listUrl; return r.out || null; });
  ok("slow item list: the list of items with no icon anywhere could be read", !!noicon, why);
  const wrong = crops.filter((n) => !(noicon || {})[n]);
  ok("slow item list: no crops on known items", wrong.length === 0, wrong.slice(0, 5).join(", ") + (crops.length ? " (" + crops.length + " crops on items with no icon anywhere, as intended)" : ""));
  const unmarked = await p2.evaluate(() => [...document.querySelectorAll("#picks img, #rows img")].filter((im) => /^data:/.test(im.getAttribute("src") || "") && !im.classList.contains("cap")).length);
  ok("every shop-window crop shown is marked as one, so it is drawn as a full tile", unmarked === 0, unmarked + " unmarked");
  await p2.close();
  console.log(log.join("\n")); await b.close(); process.exit(log.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})();
