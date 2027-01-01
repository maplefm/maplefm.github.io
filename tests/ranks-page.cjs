// The Scanner Ranks page (/ranks/): the right people in the right order, the visitor's own place, both lists, the ranks panel.
// Made-up names only. Run: NODE_PATH=$(npm root -g) node tests/ranks-page.cjs   (ENGINE=webkit|firefox)
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = process.env.ROOT || path.join(__dirname, "..");
const TYPE = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", woff2: "font/woff2", svg: "image/svg+xml", ico: "image/x-icon" };
const H = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
let bad = 0, n = 0; const ok = (t, c, x) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + t + (c ? "" : " | " + JSON.stringify(x === undefined ? "" : x).slice(0, 400))); };
const day = (k) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - k * 864e5));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
// 14 players with sales, one without, two guests, 120 streams. "constructor" is a name a player can really have
const who = { TopOne: { [day(30)]: [100000, 900, 9e5], [day(1)]: [2000, 40, 9e3] }, SecondTwo: { [day(20)]: [50000, 400, 1e5] }, constructor: { [day(9)]: [2600, 90, 9e3] }, SmallSam: { [day(2)]: [999, 30, 4e3] }, NoSales: { [day(2)]: [0, 12, 900] }, Guest: { [day(2)]: [7000, 12, 900] }, "Guest-0a1b": { [day(2)]: [70, 12, 900] } };
for (let k = 1; k <= 10; k++) who["Player" + k] = { [day(12)]: [500 - k * 45, 5, 80] };
const stream = []; for (let k = 1; k <= 120; k++) { const s = k === 120 ? "<b>loud</b>" : "streamer_" + k; stream.push(s.toLowerCase()); who[s] = { [day(3)]: [3000 - k * 20, 9, 200] }; }
const LEDGER = { who, stream, world: { TopOne: "windia", SecondTwo: "zenith", constructor: "windia", SmallSam: "both" }, updated: new Date(Date.now() - 3 * 6e4).toISOString() };
const PEOPLE = [{ world: "windia", name: "TopOne", photo: "https://msavatar1.nexon.net/x/top.png" }, { world: "windia", name: "SecondTwo", photo: "https://msavatar1.nexon.net/x/wrong-world.png" }, { world: "windia", name: "SmallSam", photo: "https://msavatar1.nexon.net/x/a.png" }, { world: "zenith", name: "SmallSam", photo: "https://msavatar1.nexon.net/x/b.png" }];
let B;
async function open(o = {}) {
  const c = await B.newContext({ viewport: { width: o.w || 1366, height: o.h || 768 }, hasTouch: (o.w || 1366) < 1000, ...(o.phone && process.env.ENGINE !== "firefox" ? { isMobile: true } : {}), serviceWorkers: "block", colorScheme: o.dark ? "dark" : "light" }), st = { fail: o.fail, asked: "" };
  const json = (r, x) => r.fulfill({ status: 200, contentType: "application/json", headers: H, body: JSON.stringify(x) }).catch(() => {});
  await c.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (/\/live\/data\/ranks\.json$/.test(u.pathname)) return st.fail ? r.fulfill({ status: 503, headers: H, body: "" }) : json(r, LEDGER);
    if (u.host === "classicrank.com") { st.asked += " " + u.searchParams.get("names"); return json(r, { data: PEOPLE }); }
    if (/nexon\.net$/.test(u.host)) return r.fulfill({ status: 200, contentType: "image/png", body: PNG });
    if (u.host === "api.maplefm.gg") return u.pathname === "/me" ? setTimeout(() => json(r, o.me ? { signedIn: true, account: o.me } : { signedIn: false }), o.slow || 0) : json(r, u.pathname === "/public/supporters" ? [{ ign: "secondtwo", tier: "Gold", lifetime: true }] : {});
    if (u.host !== "maplefm.gg") return r.fulfill({ status: 404, headers: H, body: "" });
    let f = path.join(R, decodeURIComponent(u.pathname)); if (f.endsWith("/")) f += "index.html";
    return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "text/plain", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" });
  });
  if (o.saved) await c.addInitScript((s) => { if (!localStorage.getItem("t-set")) { localStorage.setItem("t-set", "1"); for (const k in s) localStorage.setItem(k, s[k]); } }, o.saved);
  await c.addInitScript(() => { window.CLS = 0; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.CLS += e.value; (window.MOVED = window.MOVED || []).push([Math.round(e.startTime), +e.value.toFixed(4)].concat((e.sources || []).map((x) => (x.node ? x.node.nodeName + "." + (x.node.id || x.node.className) : "gone") + " " + [x.previousRect, x.currentRect].map((b) => [b.x, b.y, b.width, b.height].map(Math.round).join(",")).join(" > ")))); })).observe({ type: "layout-shift", buffered: true }); } catch (e) {} });
  const p = await c.newPage(); p.st = st; p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); await p.goto("https://maplefm.gg/ranks/" + (o.hash || ""), { waitUntil: "domcontentloaded" });
  if (!o.fail) await p.waitForFunction(() => document.querySelector("#list .r") && document.querySelector("#you h2")); return p;
}
const names = (p) => p.locator("#list .l1 b").allInnerTexts(), text = (p, s) => p.locator(s).innerText();
(async () => {
  B = await pw[process.env.ENGINE || "chromium"].launch();
  // the ranks here and on the price board are the same twelve
  const tiers = (f) => { const s = fs.readFileSync(path.join(R, "assets", f), "utf8"), m = /TIERS = (\[\[[\s\S]*?\]\])/.exec(s); return m ? [...m[1].matchAll(/\[(\d+), "(\w+)", "(#?\w+)"/g)].map((x) => x.slice(1, 3).join(" ")) : []; };
  ok("the 12 ranks and what each needs are the price board's", tiers("ranks.js").length === 12 && tiers("ranks.js").join() === tiers("board.js").join(), [tiers("ranks.js"), tiers("board.js")]);

  let p = await open(), l = await names(p);
  ok("most sales first; guests and players without a sale left out", l.slice(0, 4).join() === "TopOne,SecondTwo,constructor,SmallSam" && !/Guest|NoSales|streamer/.test(l.join()), l);
  ok("the counts beside Players and Streams", /Players\s*14/.test(await text(p, "#k-players")) && /Streams\s*120/.test(await text(p, "#k-streams")), await text(p, ".sg"));
  ok("the row says the rank, all sales and the last 7 days", /102,000/.test(await text(p, "#list li:first-child")) && /\+2,000 in 7 days/.test(await text(p, "#list li:first-child")) && /Mythic/.test(await text(p, "#list li:first-child")), await text(p, "#list li:first-child"));
  ok("how old the count is", /Updated 3 minutes ago\./.test(await text(p, "#when")), await text(p, "#when"));
  await p.waitForSelector("#list li:nth-child(1) .pc img", { timeout: 8000 }).catch(() => {});
  const pic = await p.evaluate(() => [1, 2, 4].map((k) => !!document.querySelector("#list li:nth-child(" + k + ") .pc img")));
  ok("a picture only for the character in the scanner's own world; two characters of one name: none", pic.join() === "true,false,false", pic);
  ok("no picture is asked for a stream", !/streamer/.test(p.st.asked), p.st.asked);
  ok("a supporter has the heart, with the tier", /Gold tier · lifetime/.test(await p.locator("#list li:nth-child(2) .hrt").getAttribute("aria-label", { timeout: 3000 }).catch(() => "")));
  ok("signed out: where are you, with Sign In", /Where are you/.test(await text(p, "#you")) && /\/login\?back=earn$/.test(await p.locator("#you .go").getAttribute("href")));
  // press a row, say who you are, and it stays after a new visit
  await p.click("#list li:nth-child(4) .r"); ok("a pressed row opens: what is left, shops, days, worlds", /1 more sale to Tycoon\.[\s\S]*30 shops visited on 1 day[\s\S]*both worlds/.test(await text(p, "#list li:nth-child(4)")), await text(p, "#list li:nth-child(4)"));
  ok("and the pressed row keeps the keyboard", await p.evaluate(() => document.activeElement.dataset.n) === "SmallSam");
  await p.click("#list li:nth-child(4) .det .bt"); ok("This Is Me: the place at the top", /SmallSam[\s\S]*#4[\s\S]*of 14 players/.test(await text(p, "#you")), await text(p, "#you"));
  const at = (q, id) => q.waitForFunction((id) => document.activeElement.id === id, id, { timeout: 3000 }).then(() => true, () => false);
  ok("the keyboard goes to that place", await at(p, "you"));
  await p.reload(); await p.waitForSelector("#you .me-t"); ok("still there after a new visit", /SmallSam/.test(await text(p, "#you")));
  await p.click("#list li:nth-child(2) .r"); await p.click("#list li:nth-child(2) .det .bt"); ok("signed out on a big name: never told that their own Mega Deals are unlocked", /SecondTwo/.test(await text(p, "#you")) && !/are unlocked/.test(await text(p, "#you")), await text(p, "#you"));
  await p.click("#list li:nth-child(2) .r"); ok("the own row says Not Me", (await text(p, "#list li:nth-child(2) .det .bt")) === "Not Me"); await p.click("#list li:nth-child(2) .det .bt"); ok("Not Me: no place any more, and an empty name the board can take to the account", /Where are you/.test(await text(p, "#you")) && await p.evaluate(() => localStorage.getItem("fm-me")) === "" && await at(p, "you"));
  await p.click("#list li:nth-child(4) .r"); await p.click("#list li:nth-child(4) .det .bt");
  // the ranks panel
  const lad = await p.locator("#ladder li").allInnerTexts(); ok("12 ranks with how many stand there; Titan says what it unlocks", lad.length === 12 && /Titan[\s\S]*50,000 sales[\s\S]*Unlocks Mega Deals[\s\S]*1/.test(lad[1]) && /Immortal[\s\S]*0/.test(lad[2]), lad.slice(0, 3));
  ok("a rank nobody has is no button", await p.locator("#ladder li:nth-child(3) button").count() === 0);
  await p.click("#ladder li:nth-child(6) button"); ok("a pressed rank names who stands there", (await text(p, "#ladder .names")) === "constructor", await text(p, "#ladder li:nth-child(6)"));
  // all players, then find
  ok("no search box before Show All", await p.locator("#find").isHidden()); const before = (await names(p)).length; await p.click("#foot .bt");
  ok("Show All shows them all, and the box to find one", before === 12 && (await names(p)).length === 14 && await p.locator("#find").isVisible(), before); ok("and says so to a screen reader", await p.waitForFunction(() => document.getElementById("said").textContent === "Showing 14 of 14", null, { timeout: 3000 }).then(() => true, () => false)); await p.fill("#q", "PLAYER1"); l = await names(p); ok("found in any spelling, with their real place", l.join() === "Player1,Player10" && (await text(p, "#list li:nth-child(1) .po")) === "5", l);
  await p.fill("#q", "zzz"); ok("nobody found is said", /No player with that name/.test(await text(p, "#foot")));
  await p.click("#clear"); ok("Clear brings everybody back and stays in the box", (await names(p)).length === 14 && await at(p, "q") && await p.locator("#clear").isHidden());
  // streams
  await p.click("#k-streams"); l = await names(p); ok("Streams: their own list, order and link", l[0] === "streamer_1" && /#streams$/.test(p.url()) && /12 of 120/.test(await text(p, "#foot")), [l[0], p.url()]);
  await p.click("#list li:nth-child(1) .r"); ok("an opened stream links to its Twitch channel", (await p.locator("#list li:nth-child(1) .det a").getAttribute("href")) === "https://www.twitch.tv/streamer_1");
  await p.click("#foot .bt"); ok("50 more", (await names(p)).length === 62); await p.fill("#q", "loud"); ok("a stream's name is only ever text", (await names(p)).join() === "<b>loud</b>" && await p.locator("#list b b").count() === 0); await p.click("#list li:nth-child(1) .r"); ok("and that name has no Twitch link", await p.locator("#list .det a").count() === 0 && await p.locator("#list .det .bt").count() === 1);
  ok("no Mega Deals promise on the streams' ranks", !/Mega Deals/.test(await text(p, "#ladder"))); ok("no script errors", !p.errs.length, p.errs); await p.context().close();

  p = await open({ hash: "#streams" }); ok("a link to the streams opens the streams", (await names(p))[0] === "streamer_1"); ok("signed out, the streams come without a question about you", await p.locator("#you").isHidden()); await p.context().close();
  // signed in
  p = await open({ me: { id: "900000000000000001", name: "sample", ign: "secondtwo", watchers: [] }, saved: { "fm-me": "SmallSam" }, slow: 700 }); await p.waitForFunction(() => /SecondTwo/.test(document.getElementById("you").innerText), null, { timeout: 5000 }).catch(() => {});
  ok("signed in: the account's own character wins over a name picked here", /SecondTwo[\s\S]*#2/.test(await text(p, "#you")) && /Mega Deals are unlocked/.test(await text(p, "#you")), await text(p, "#you")); await p.click("#list li:nth-child(4) .r"); ok("and no This Is Me", await p.locator("#list .det .bt").count() === 0); await p.context().close();
  p = await open({ me: { id: "900000000000000001", name: "sample", ign: "NewHere", watchers: [] } }); ok("signed in without a sale yet: how to start", /not on the list yet/.test(await text(p, "#you")) && /contribute\.html#setup$/.test(await p.locator("#you .go").getAttribute("href")), await text(p, "#you"));
  await p.click("#list li:nth-child(4) .r"); await p.click("#list li:nth-child(4) .det .bt"); ok("signed in, but no character on the list: This Is Me works, kept where the board syncs it from", /SmallSam/.test(await text(p, "#you")) && await p.evaluate(() => localStorage.getItem("fm-me")) === "SmallSam" && /SYNC_KEYS = \[[^\]]*"fm-me"/.test(fs.readFileSync(path.join(R, "assets/board.js"), "utf8")), await text(p, "#you")); await p.context().close();
  // the ranks don't answer, then they do
  p = await open({ fail: 1 }); const shown = await p.waitForSelector("#again", { state: "visible", timeout: 8000 }).then(() => true, () => false); ok("no ranks: said, with Try Again", shown && /haven't loaded/.test(await text(p, ".late-n"))); p.st.fail = 0; if (shown) await p.click("#again"); await p.waitForSelector("#list .r", { timeout: 5000 }).catch(() => {}); ok("Try Again brings them", (await names(p))[0] === "TopOne" && await p.locator(".late-n").isHidden()); await p.context().close();
  // back from signing in: here again, but only when this page sent them
  p = await open(); await p.evaluate(() => sessionStorage.setItem("fm-after", String(Date.now()))); await p.goto("https://maplefm.gg/contribute.html#signed-in"); await p.waitForURL(/\/ranks\/$/, { timeout: 5000 }).catch(() => {}); ok("signed in from here: back here", /\/ranks\/$/.test(p.url()), p.url());
  await p.goto("https://maplefm.gg/contribute.html#signed-in"); await p.waitForTimeout(600); ok("signed in from the Earn page: that page stays", /contribute/.test(p.url())); await p.evaluate(() => sessionStorage.setItem("fm-after", String(Date.now() - 36e5))); await p.goto("https://maplefm.gg/contribute.html?x#signed-in"); await p.waitForTimeout(600); ok("an old try an hour ago doesn't count", /contribute/.test(p.url())); await p.context().close();
  // every size: nothing sideways, nothing covers something else, presses are big enough, the page doesn't jump
  await Promise.all([[320, 640], [382, 580], [390, 844], [669, 867], [720, 800], [820, 800], [867, 669], [871, 499, 1], [900, 600, 1], [900, 600], [945, 600], [1000, 700], [1366, 768], [1819, 900]].map(async ([w, h, phone]) => {
    const out = []; for (const hash of ["", "#streams"]) { const q = await open({ w, h, phone, hash, saved: { "fm-me": "TopOne" }, slow: 300 }); await q.waitForTimeout(900); const [jump, moved] = await q.evaluate(() => [window.CLS, window.MOVED]); await q.click("#list li:nth-child(1) .r");
      const v = await q.evaluate(() => { const hit = (a, b) => { a = a.getBoundingClientRect(); b = b.getBoundingClientRect(); return a.width && b.width && a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1; }, r = [...document.querySelectorAll("#list .r")];
        return { side: document.documentElement.scrollWidth - innerWidth, over: r.filter((x) => { const t = x.querySelector(".tot"); return [...x.querySelectorAll(".l1 b, .tg")].some((e) => hit(e, t)); }).length, small: [...document.querySelectorAll("main button, main a, #find label, #clear")].filter((x) => { const b = x.getBoundingClientRect(); return b.width && b.height < 44; }).length }; });
      if (v.side > 0 || v.over || v.small || jump > 0.02) out.push([hash, v, jump, jump > 0.02 ? moved : ""]); await q.context().close(); } ok(w + " x " + h + (phone ? ", a phone" : "") + ": fits, no overlap, big enough to press, no jump", !out.length, out);
  }));
  // letters twice as large, set in the browser or by the phone itself: still nothing sideways or on top of each other
  for (const how of ["browser", "phone"]) for (const [w, h] of [[320, 640], [390, 844], [669, 867], [1366, 768]]) {
    const q = await open({ w, h, saved: { "fm-me": "TopOne" } }); await q.evaluate((how) => { if (how === "browser") { document.documentElement.style.fontSize = "200%"; return; } const L = [...document.querySelectorAll("main *")].map((e) => [e, parseFloat(getComputedStyle(e).fontSize)]); L.forEach(([e, f]) => { e.style.fontSize = f * 2 + "px"; }); }, how); await q.waitForTimeout(300);
    const v = await q.evaluate(() => { const hit = (a, b) => { a = a.getBoundingClientRect(); b = b.getBoundingClientRect(); return a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1; }; return [document.documentElement.scrollWidth - innerWidth, [...document.querySelectorAll("#list .r")].filter((x) => [...x.querySelectorAll(".l1 b, .tg")].some((e) => hit(e, x.querySelector(".tot")))).length, [...document.querySelectorAll("#you, #list .r, #ladder .k, .sg button")].filter((e) => e.scrollWidth > e.clientWidth + 1).length]; });
    ok("letters at 200% (" + how + "), " + w + " wide", v.join() === "0,0,0", v); await q.context().close();
  }
  console.log((bad ? bad + " of " + n + " FAILED" : "all " + n + " passed")); await B.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
