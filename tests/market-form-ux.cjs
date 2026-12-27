// The form that lists an item and the one that changes a listing (Dec 2026). The seller says which world: two buttons with
// the worlds' emblems, none chosen by the page; the chosen one gets a checkmark and the last button names it. Nothing sticks out of its box on a computer or a folding phone, open and
// closed, and the typical price under the item is the chosen world's own.
// Run: NODE_PATH=$(npm root -g) node tests/market-form-ux.cjs [chromium|webkit|firefox]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = process.env.PAGE_ROOT || path.join(__dirname, "..");
const eng = process.argv[2] || "chromium"; let bad = 0; const ok = (n, c, x) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); };
const MINE = { id: "aaaaaaaaaa", item: "Cromi", qty: 3, price: 1e6, stats: "", note: "a note", ign: "Maple", seller: { id: "9", name: "Tester", avatar: "", trades: 0 }, seen: null, created: 1, updated: 1, expires: 9e12, status: "active", source: "site", thread: "", url: "", detail: "", shot: "", world: "Windia", mine: true, offers: [] };
const LETTERS = 91;   // px: "Windia" (47) and "Zenith" (43.3) in Inter bold, 13.76 px, the size of these buttons
const SIZES = [["computer", 1280, 860], ["phone, open", 669, 867], ["phone, closed", 382, 580], ["phone, open sideways", 951, 585], ["phone, closed sideways", 594, 368], ["narrow phone", 320, 568]];
// what is wider than the box it stands in, or cut off at the window's edge
const out = () => [...document.querySelectorAll("#view .panel *")].filter((e) => { const r = e.getBoundingClientRect(), q = e.parentElement.getBoundingClientRect(); return r.width > 2 && (r.right > q.right + 1 || r.left < q.left - 1 || r.right > innerWidth + 1); }).map((e) => e.tagName + "." + e.className + " " + e.textContent.slice(0, 24));
(async () => {
  const b = await pw[eng].launch();
  await Promise.all(SIZES.map(async ([n, w, h], k) => {
    const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 960 }), J = (r, j) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(j) }), errs = []; let posted = null, slow = 0, hold = 0, WAS = "Windia";
    await c.route(/^https?:\/\//, (r) => {
      const u = new URL(r.request().url()), f = path.join(R, decodeURIComponent(u.pathname));
      if (u.host === "api.maplefm.gg") {
        if (u.pathname === "/market/" + MINE.id) return J(r, Object.assign({}, MINE, { world: WAS })); if (u.pathname !== "/market") return J(r, {});
        if (r.request().method() === "POST") { posted = JSON.parse(r.request().postData()); WAS = posted.world; if (hold) return new Promise((k) => setTimeout(k, hold)).then(() => J(r, { ok: false, error: "Slow down a little." })).catch(() => {}); return J(r, { ok: true, listing: Object.assign({}, MINE, posted) }); }
        return J(r, u.searchParams.get("mine") ? { signedIn: true, me: { id: "9", name: "Tester", ign: "Maple", ok: true }, listings: [], offers: [] } : { listings: [Object.assign({}, MINE, { id: "bbbbbbbbbb", mine: false, item: (u.searchParams.get("world") || "Windia") + " thing", world: u.searchParams.get("world") || "Windia" })] });
      }
      const s = /summary-(zenith-)?public\.json/.exec(u.pathname); if (s) return new Promise((k) => setTimeout(k, s[1] ? slow : 0)).then(() => J(r, { world: s[1] ? "Zenith" : "Windia", rows: s[1] ? [{ item: "Cromi", typ: 3e6 }] : [{ item: "Cromi", typ: 1e6 }, { item: "Work Gloves", typ: 2e6, equip: 1 }].concat({ item: "Only Windia", typ: 5 }) })).catch(() => {});
      return u.host === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: "" });
    });
    const p = await c.newPage(); p.setDefaultTimeout(8000); p.on("pageerror", (e) => errs.push(e.message));
    const open = async (h) => { await p.goto("about:blank"); await p.goto("https://maplefm.gg/market.html" + h); }, say = (t, v, x) => ok(n + ": " + t, v, x), text = () => p.innerText("#view .panel"), hint = () => p.innerText("#view .form label .hint"), world = (t) => p.locator(".wsw label", { hasText: t });
    const press = async (l) => { if (w < 960) await l.tap(); else await l.click(); };
    await open("#new"); await p.waitForSelector("[name=item]"); await p.waitForTimeout(300);
    say("nothing sticks out of the form", !(await p.evaluate(out)).length, await p.evaluate(out));
    say("no sideways scrolling", await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 0);
    const pics = await p.$$eval(".wpick .wsw img", (a) => a.map((i) => [i.getAttribute("src"), i.naturalWidth > 0, i.offsetHeight])); say("both worlds with their emblem", pics.length === 2 && pics.every((x) => x[1] && x[2] === 24), pics);
    const hs = await p.$$eval(".wpick .wsw span, .form .btn", (a) => a.map((e) => Math.round(e.getBoundingClientRect().height))); say("buttons a finger can hit", hs.length === 4 && hs.every((x) => x >= (w < 960 ? 44 : 36)), hs);
    // Letters differ from machine to machine (this test loads no web font), and a wide fallback font may need a second row on the narrowest phone. So: with the
    // site's own letters, "Windia" and "Zenith" together (LETTERS), there is room for one row; where the letters here are wider than the room, both buttons stand whole below each other
    const row = await p.evaluate(() => { const q = document.querySelector(".wpick"), g = q.querySelector(".wsw"), cs = getComputedStyle(g), a = [...g.querySelectorAll("span")].filter((e) => /^(Windia|Zenith)$/.test(e.textContent.trim())), t = a.map((e) => { const r = document.createRange(); r.selectNodeContents(e); const l = document.createTreeWalker(e, 4); let n, x = 0; while ((n = l.nextNode())) { r.selectNodeContents(n); x += r.getBoundingClientRect().width; } return x; }), b = a.map((e) => e.getBoundingClientRect());
      const letters = t[0] + t[1], rest = b[0].width + b[1].width - letters + parseFloat(cs.columnGap), room = q.getBoundingClientRect().width - 2 * (parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth)), f = q.getBoundingClientRect(); return { n: a.length, letters, rest, room, high: f.height, whole: b.every((x) => x.left >= f.left && x.right <= f.right + .5 && x.height >= 36), apart: b[0].bottom <= b[1].top + .5 || b[0].right <= b[1].left + .5 }; });
    say("one row for the worlds, on the narrowest phone with its word above", row.n === 2 && row.rest + LETTERS <= row.room && (row.rest + row.letters > row.room || row.high <= (w < 360 ? 80 : 56)) && row.whole && row.apart, row);
    say("no world is chosen by the page", (await p.locator("[name=world]:checked").count()) === 0);
    say("one place to choose a world, not two", (await p.locator("#worldbar").isVisible()) === false);
    say("the first question has the keyboard, not the box below it", (await p.evaluate(() => document.activeElement.name)) === "world", await p.evaluate(() => document.activeElement.name));
    if (w < 821) say("on a phone the form starts at the top, and the heading is still there for screen readers", (await p.locator("#view h2").boundingBox()).y < 180 && (await p.locator("h1").count()) === 1 && !(await p.locator("#who").isVisible()), await p.locator("#view h2").boundingBox());
    say("the example words can be read", await p.evaluate(() => getComputedStyle(document.querySelector("[name=price]"), "::placeholder").color === getComputedStyle(document.querySelector(".form label")).color));
    say("boxes don't make a phone zoom in", (await p.$$eval(".form input:not([type=radio]):not([type=file]),.form textarea", (a) => a.every((e) => parseFloat(getComputedStyle(e).fontSize) >= 16))));
    say("before a world is picked the button claims none", (await p.locator("#view .form .btn.go").innerText()) === "List Item"); await p.fill("[name=item]", "Cromi"); await p.fill("[name=price]", "5m"); say("no typical price before the world is known", (await hint()) === "", await hint());
    await press(p.locator("#view .form .btn.go")); await p.waitForTimeout(200);
    say("without a world nothing is sent, and the form says so", !posted && /Pick the world you're selling on: Windia or Zenith\./.test(await p.innerText(".wpick")), posted);
    const at = await p.locator(".wpick").boundingBox(); say("the message is on the screen", at.y >= 0 && at.y + at.height <= h, at);
    const place = () => p.$$eval(".wpick .wsw label, .form [name=item]", (a) => a.map((e) => { const r = e.getBoundingClientRect(); return [r.left + scrollX, r.top + scrollY, r.width]; })), was = await p.evaluate(() => { const e = document.querySelector(".wpick p"); e.style.display = "none"; }).then(place);
    await p.keyboard.press("Space"); say("the keyboard is on the worlds: Space picks the first", (await p.locator("[name=world]:checked").inputValue()) === "Windia"); await p.waitForTimeout(200);
    say("the message goes once a world is picked", !/Pick the world/.test(await text())); say("Windia's own typical price", /1M/.test(await hint()), await hint());
    await press(world("Zenith")); await p.waitForFunction(() => /3M/.test(document.querySelector("#view .form label .hint").textContent)).catch(() => {}); say("Zenith's own typical price", /3M/.test(await hint()), await hint());
    say("what was typed stays", (await p.inputValue("[name=item]")) === "Cromi" && (await p.inputValue("[name=price]")) === "5m");
    const fill = await p.evaluate(() => [...document.querySelectorAll(".wpick .wsw span")].map((e) => getComputedStyle(e).backgroundColor)); say("the chosen world is filled in, the other isn't", fill[1] === "rgb(109, 63, 209)" && fill[0] !== fill[1], fill);
    const marks = await p.$$eval(".wpick .wsw .ck", (a) => a.map((e) => e.getClientRects().length > 0)), last = () => p.locator("#view .form .btn.go").innerText(); say("the chosen world has the checkmark, the other none", !marks[0] && marks[1], marks); say("the last button says where it goes up", (await last()) === "List on Zenith", await last());
    const now = await place(); say("picking a world moves nothing", now.every((x, i) => i === 2 ? Math.abs(x[2] - was[i][2]) < 1.5 : x.every((v, j) => j === 1 || Math.abs(v - was[i][j]) < 1.5)) && now[1][1] - now[0][1] === was[1][1] - was[0][1], [was, now]);
    await p.reload(); await p.waitForSelector("[name=item]"); await p.waitForTimeout(400); say("a reload keeps the chosen world", (await p.locator("[name=world]:checked").inputValue().catch(() => "")) === "Zenith");
    say("and so does the button after a reload", (await last()) === "List on Zenith", await last());
    hold = 2500; await press(p.locator("#view .form .btn.go")); await p.waitForTimeout(150); await world("Windia").click({ force: true, timeout: 500 }).catch(() => {}); await p.waitForTimeout(60);
    say("while it is on its way the world stands still", posted.world === "Zenith" && (await last()) === "List on Zenith" && (await p.locator("[name=world]:checked").inputValue()) === "Zenith" && (await p.locator("[name=world]:disabled").count()) === 2, await last());
    await p.waitForFunction(() => /Slow down/.test(document.querySelector("#view").innerText), null, { timeout: 8000 }).catch(() => {}); hold = 0; posted = null; say("a refusal is an alert, so a screen reader says it at once", (await p.locator("#view .msg").getAttribute("role")) === "alert"); say("refused by the server: it says so, and world and button work again", /Slow down/.test(await text()) && (await p.locator("[name=world]:disabled").count()) === 0 && (await p.locator("#view .form .btn.go").isEnabled()));
    await p.fill("[name=item]", "Work Gloves"); await press(world("Windia")); await p.waitForTimeout(300); await press(world("Zenith")); await p.waitForTimeout(400);
    await press(p.locator("#view .form .btn.go")); await p.waitForTimeout(400); say("an item the other world hasn't seen yet can be listed there", posted && posted.world === "Zenith" && posted.item === "Work Gloves" && posted.price === 5e6, posted);
    // the market behind the form stays where it was until something is posted, however the worlds are pressed and whatever arrives last
    await p.evaluate(() => { localStorage.removeItem("fm-world"); sessionStorage.clear(); }); slow = 700; await open("#new"); await p.waitForSelector("[name=item]"); await press(world("Zenith")); await press(world("Windia")); await press(world("Zenith"));
    await p.evaluate(() => { location.hash = ""; }); await p.waitForSelector("#worldbar"); await p.waitForTimeout(900); slow = 0;
    const shown = await p.evaluate(() => [document.querySelector(".sitenav [data-hw][aria-pressed=true]").dataset.hw, document.querySelector("#view").innerText]); say("picked and left: the market is still Windia's, with Windia's listings", shown[0] === "Windia" && /Windia thing/.test(shown[1]) && !/Zenith thing/.test(shown[1]), shown);
    await p.evaluate(() => { location.hash = "#new"; }); await p.waitForSelector("[name=item]", { timeout: 3000 }).catch(() => {}); say("the form opens again", (await p.locator("#view [name=price]").count()) === 1);
    await press(world("Zenith")); await p.fill("[name=item]", "Cromi"); await p.fill("[name=price]", "7m"); await press(p.locator("#view .form .btn.go")); await p.waitForFunction(() => /^#l=/.test(location.hash)); await p.waitForTimeout(300);
    const up = await p.waitForFunction(() => { const m = document.querySelector("#view .msg"); return m && document.activeElement === m && [m.textContent, m.getAttribute("role")]; }, null, { timeout: 4000 }).then((h) => h.jsonValue(), () => null); say("after posting, the good news has the keyboard's place, so a screen reader says it", up && /^Your listing is up/.test(up[0]) && up[1] === null, up); /* no role on it: with one, a screen reader said it only every other time after a failed try */
    await p.evaluate(() => { location.hash = "#new"; }); await p.waitForSelector("[name=item]", { timeout: 3000 }).catch(() => {}); say("and after posting in the other world too", (await p.locator("#view [name=price]").count()) === 1);
    await open("#l=" + MINE.id); await p.waitForSelector("#view .form textarea"); await p.waitForTimeout(300); say("nothing sticks out of the form that changes a listing", !(await p.evaluate(out)).length, await p.evaluate(out));
    await open(""); await p.waitForSelector("#worldbar"); await p.waitForTimeout(300); say("the header's switch is on the world shown, and the label above the listings names it", (await p.locator(".sitenav [data-hw][aria-pressed=true]").getAttribute("data-hw")) === "Zenith" && /^Zenith market/.test((await p.locator("#worldbar").innerText()).trim()));
    say("the order box is drawn by the page, without a second frame of the browser's inside it", await p.$eval(".ctl select", (e) => getComputedStyle(e).appearance === "none" && /gradient/.test(getComputedStyle(e).backgroundImage)));
    say("no script errors", !errs.length, errs); await c.close();
  }));
  await b.close(); console.log(bad ? bad + " wrong" : "all right"); process.exit(bad ? 1 : 0);
})();
