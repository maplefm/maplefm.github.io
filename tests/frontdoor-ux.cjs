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
  await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|deals\.js|deals\.css|sitesearch\.js|advsearch\.js|kofigoal\.js|sitesearch\.js|nav\.css)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : "text/html", body: fs.readFileSync(R + f) }); });
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "load", timeout: 90000 });
  await p.waitForFunction(() => window.fmFirm && document.querySelectorAll("#picks .pk").length > 0, null, { timeout: 60000 }).catch(() => {});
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
  // Popular now (Nov 28 2026, search-first front page): icon chips, two rows on a desktop, two columns of five on a
  // phone; every chip shows its icon and nothing is cut off or scrolls sideways
  const row = await p.evaluate(() => { const box = document.getElementById("picks"), ks = [...box.querySelectorAll(".pk")], r = box.getBoundingClientRect();
    const tops = new Set(ks.map((k) => Math.round(k.getBoundingClientRect().top))), lefts = new Set(ks.map((k) => Math.round(k.getBoundingClientRect().left)));
    const shown = ks.filter((k) => k.getBoundingClientRect().bottom <= r.bottom + 1);
    return { n: ks.length, shown: shown.length, shownRows: new Set(shown.map((k) => Math.round(k.getBoundingClientRect().top))).size, cutX: shown.filter((k) => k.getBoundingClientRect().right > r.right + 1).length, rows: tops.size, cols: lefts.size, icons: ks.filter((k) => k.querySelector("img")).length, sideways: box.scrollWidth > box.clientWidth + 1, minW: Math.round(Math.min.apply(null, ks.map((k) => k.getBoundingClientRect().width))),
      // a label cut off ("Gloves Attack Sc…") is cramped; a short name ("Leaf") in a narrow chip is not
      cut: ks.filter((k) => [...k.querySelectorAll("*")].concat([k]).some((e) => (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) && getComputedStyle(e).overflow !== "visible" && getComputedStyle(e).display !== "none")).map((k) => k.textContent.trim()) }; });
  // Dec 8 2026 (owner: get the Price Board higher): one row on a desktop, the chips that fit, each whole; the rest
  // wrap out of sight below the row
  ok(PHONE ? "10 popular items in two columns on a phone" : "popular items are one row on a desktop", PHONE ? row.n === 10 && row.cols === 2 && row.rows === 5 : row.n >= 8 && row.shown >= 4 && row.shownRows === 1, JSON.stringify(row));
  ok("every popular item shows its icon and none is cut off", row.icons === row.n && (PHONE ? row.shown === row.n : row.cutX === 0), JSON.stringify(row));
  // Dec 2 2026: a fixed 100 px minimum failed whenever a short name was popular (92 px, nothing cut off); the test is
  // now whether any name is cut off. Phones keep the 140 px: their chips sit in equal columns.
  ok("popular items never scroll sideways and aren't cramped", !row.sideways && !row.cut.length && (PHONE ? row.minW >= 140 : row.minW >= 60), JSON.stringify(row));
  // 2. Popular: every pick is a sure price and opens itself
  const picks = await p.evaluate(() => [...document.querySelectorAll("#picks .pk")].map((b) => ({ item: b.dataset.item, label: b.getAttribute("aria-label") })));
  const unsure = await p.evaluate((ps) => ps.filter((x) => !window.fmFirm(x.item)).map((x) => x.item), picks);
  ok("Popular has picks", picks.length >= 5, picks.length + " picks");
  ok("Popular shows only sure prices", unsure.length === 0, unsure.join(", "));
  for (const k of [0, picks.length - 1]) {
    if (!picks[k]) continue;
    // tap the chip by its item, not its place: Popular can re-render between reading the picks and the tap (Dec 3 2026:
    // pick 13 read Scimitar, the 14th chip was Iron Ore by the time it was tapped)
    if (!(await p.locator("#picks .pk[data-item=" + JSON.stringify(picks[k].item) + "]").count())) continue;
    await tapIt("#picks .pk[data-item=" + JSON.stringify(picks[k].item) + "] >> nth=0");
    const t = await title();
    // a chip with a short name reads it first, then the full one: "Shoes Speed 60%: Shoes Speed Scroll 60%, about 180K mesos"
    ok("Popular pick " + k + " opens itself", t && (picks[k].label.indexOf(t) === 0 || picks[k].label.indexOf(": " + t + ",") > 0), picks[k].label + " -> " + t); await close();
  }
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
  let listUrl = ""; await p2.route(/data\/itemdb\.json/, async (r) => { await new Promise((z) => setTimeout(z, 6000)); listUrl = listUrl || r.request().url(); r.continue(); });
  await p2.goto("https://maplefm.gg/", { waitUntil: "load", timeout: 90000 });
  await p2.waitForFunction(() => document.querySelectorAll("#picks .pk").length > 0, null, { timeout: 60000 }).catch(() => {});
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
