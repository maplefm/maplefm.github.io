// The header is one and the same on every page: the places, the Live sign, the worlds, Admin, the name, the menu and the search.
// Compared with the price board's own header, and each button's result is looked at, not only the button.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/site-header.cjs [look,row,world,sign,account,switching,menu]   (ENGINE=webkit|firefox)
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = process.env.ROOT || path.join(__dirname, "..");
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const FX = require("./fixture.cjs"), IX = FX.load(FX.pack), API = "https://api.maplefm.gg", MIN = 6e4, H = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "cache-control": "no-store" };
let bad = 0, n = 0; const ok = (t, c, x) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + t + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 500))); };
const TYPE = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", woff2: "font/woff2" }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PAGES = ["/quests.html", "/map.html", "/contribute.html", "/ranks/", "/market.html", "/shop.html", "/report.html", "/how-it-works.html", "/streamers.html", "/shortcuts.html", "/bot/", "/scan/", "/quests/route/", "/help/", "/terms.html", "/404.html", "/builds/", "/builds/cleric/", "/recap/2026-11-01/"];
let B;
// o: age (minutes since the newest shop scan, by the small file; null: no such file), fast (minutes, in the listings), noTime, me (the account the server gives)
async function open(o, url) {
  const c = await B.newContext({ viewport: { width: o.w || 1366, height: o.h || 768 }, hasTouch: (o.w || 1366) < 1000, serviceWorkers: "block", colorScheme: "light" }), C0 = Date.now(), clk = () => IX.at + Date.now() - C0, asks = { me: 0, fast: 0, sig: 0 };
  await FX.use(c, {});
  const json = (r, x) => r.fulfill({ status: 200, contentType: "application/json", headers: H, body: JSON.stringify(x) }).catch(() => {});
  await c.route(/classicrank\.com/, (r) => json(r, { data: [] }));
  await c.route(/\/live\/data\/scan-(windia|zenith)\.json/, (r) => { const a = /zenith/.test(r.request().url()) && "zen" in o ? o.zen : o.age; return a == null ? r.fulfill({ status: 404, headers: H, body: "" }) : json(r, { scan: clk() - a * MIN }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/sig/, (r) => ++asks.sig && o.noTime ? r.abort() : json(r, { v: 1, at: clk() }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/fast/, (r) => { asks.fast++; const T = (m) => Math.round((clk() - m * MIN) / 1e3); return json(r, { at: clk(), docs: [{ src: "watcher-shop", rows: [{ s: "A", i: "Club FM test item", p: 1, t: T(0) }, { s: "Z", i: "Steel Plate", p: 1, t: T(0), w: /zenith/.test(r.request().url()) ? undefined : "Zenith" }].concat(o.fast == null ? [] : [{ s: "A", i: "Steel Plate", p: 1, t: T(o.fast) }]) }, { src: "chat", rows: [{ s: "C", i: "Steel Plate", p: 1, t: T(0) }] }] }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/(me\/|earn\/|market)/, (r) => json(r, {}));
  await c.route(/^https:\/\/maplefm\.gg\/data\//, (r) => { const f = path.join(R, new URL(r.request().url()).pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "text/plain", body: fs.readFileSync(f) }) : r.fallback(); });
  // what single pages ask for themselves and the pack doesn't hold: none of it belongs to the header
  await c.route(/^https:\/\/(raw\.githubusercontent\.com\/maplefm\/maplefm\.github\.io\/live|maplefm\.gg)\/data\/(world|report)\.json/, (r) => r.fulfill({ status: 404, headers: H, body: "" })); await c.route(/^https:\/\/api\.maplefm\.gg\/(admin\/|chat\/|data\/card)/, (r) => r.fulfill({ status: 204, headers: H, body: "" }));
  // Discord's own page is not part of this: pressing Sign in comes straight back, as the account in o.next
  await c.route(/^https:\/\/api\.maplefm\.gg\/login/, (r) => { o.me = o.next; return r.fulfill({ status: 200, contentType: "text/html", body: "<script>location.replace('https://maplefm.gg" + url + "')</script>" }); });
  await c.route(API + "/me", async (r) => { asks.me++; if (o.down) return r.abort(); if (o.slow) await wait(o.slow); return json(r, o.me ? { signedIn: true, account: o.me } : { signedIn: false }); });
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { const u = new URL(r.request().url()); if (/^\/(data|i)\//.test(u.pathname)) return r.fallback(); let f = path.join(R, decodeURIComponent(u.pathname)); if (f.endsWith("/")) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  // the header's letters are optional: on a slow first visit a page keeps the device's own. Here they always come, so that both headers are measured in the same ones
  await c.route(/\/data\/cheap-(windia|zenith)\.json/, (r) => r.fulfill({ status: 404, contentType: "application/json", body: "{}" }));   // a guide's shop prices: not in the recorded pack
  await c.route(/\/assets\/nav\.css/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: fs.readFileSync(path.join(R, "assets/nav.css"), "utf8").replace("font-display:optional", "font-display:block") }));
  const p = await c.newPage(); p.errs = []; p.asks = asks; p.on("pageerror", (e) => p.errs.push(e.message)); await p.goto("https://maplefm.gg" + url, { waitUntil: "domcontentloaded" }); return p;
}
const box = (p, S) => p.evaluate((S) => Object.fromEntries(Object.entries(S).map(([k, s]) => { const e = [...document.querySelectorAll(s)].find((e) => e.getClientRects().length); if (!e) return [k, null]; const r = e.getBoundingClientRect(); return [k, [r.left, r.top, r.width, r.height].map((x) => Math.round(x * 2) / 2)]; })), S);
const said = (p) => p.evaluate(() => document.getElementById("hdlive").dataset.s), until = (p, s) => p.waitForFunction((s) => document.getElementById("hdlive").dataset.s === s, s, { timeout: 15000 }).then(() => true, () => false);
const PARTS = {
  // the same place, size and words as on the board, at five widths and on a phone
  // a phone zoomed far in: the sign with its word, the worlds and the search are whole, apart from each other, and the page is no wider
  async zoomed() {
    for (const [w, age] of [[195, 3], [195, 47], [215, 47], [240, 47], [130, 47], [260, 47]]) { const off = []; for (const u of ["/contribute.html", "/quests.html", "/report.html", "/recap/2026-12-20/"]) { const p = await open({ w, h: 600, age, fast: age }, u); await until(p, age < 30 ? "live" : "late"); await wait(400);
        const v = await p.evaluate((w) => { const N = document.querySelector(".sn-one"), b = (e) => e.getBoundingClientRect(), S = [["sign", N.querySelector("#hdlive i")], ["word", N.querySelector("#hdlive span")], ["worlds", N.querySelector(".hd-w")], ["search", N.querySelector(".hd-s1 label")], ["logo", N.querySelector(".sn-brand")]].filter(([, e]) => e && getComputedStyle(e).clipPath === "none" && b(e).width > 2), out = [];
          if (b(N).right > w + 1) out.push("header " + Math.round(b(N).right)); S.forEach(([n, e], i) => { const a = b(e); if (a.left < 0 || a.right > w) out.push(n + " outside"); S.slice(i + 1).forEach(([m, f]) => { const z = b(f); if (a.left < z.right - 1 && z.left < a.right - 1 && a.top < z.bottom - 1 && z.top < a.bottom - 1) out.push(n + " on " + m); }); }); if (S.length < 4 && w < 260) out.push("only " + S.map((x) => x[0])); return out; }, w); if (v.length) off.push([u, v]); await p.context().close(); }
      ok(w + " px wide, " + (age < 30 ? "Live" : "Delayed") + ": sign, worlds and search are whole and apart", !off.length, off); }
  },
  async look() {
    // pages no daily run writes again would keep an old header for good
    const old = [], walk = (d) => fs.readdirSync(path.join(R, d), { withFileTypes: true }).forEach((e) => { const f = d + "/" + e.name; if (e.isDirectory()) walk(f); else if (/\.html$/.test(f)) { const t = fs.readFileSync(path.join(R, f), "utf8"); if (t.includes("<!--nav-->") && !t.includes("sn-pin sn-one")) old.push(f); } }); walk("builds"); walk("recap"); ok("build guides and past recaps have it too", !old.filter((f) => f !== "recap/index.html").length, old);
    const board = { logo: ".top .brand", places: ".top .sn-links", worlds: "#worldsw", menu: "#menubtn" }, page = { logo: ".sn-brand", places: ".sn-one .sn-links", worlds: ".hd-w", menu: "#hdmenu" }, me = { id: "900000000000000002", name: "averylongmembername1234567890ab", club: true, admin: true, watchers: [] };
    await Promise.all([[1819, 900], [1366, 768], [1280, 720], [1100, 700], [1000, 700], [390, 844], [320, 640], [594, 368], [667, 375], [669, 867]].filter((x) => !process.env.W || process.env.W.split(",").includes(x[0] + "")).map(async ([w, h]) => {
      const p = await open({ w, h, age: 3, me }, "/"); await p.waitForFunction(() => document.getElementById("adminpill"), null, { timeout: 30000 }).catch(() => {}); await wait(800); await p.evaluate(() => document.fonts.ready.then(() => 1)); const A = await box(p, board), words = (await p.locator(".top .sn-links a").allInnerTexts()).map((x) => x.trim()); await p.context().close();
      const off = [], out = []; for (const u of PAGES) { const q = await open({ w, h, age: 3, me }, u); await q.waitForSelector("#hdadm", { state: "attached", timeout: 15000 }).catch(() => {}); await until(q, "live"); await q.evaluate(() => document.fonts.ready.then(() => 1)); const Z = await box(q, page);
        for (const k in A) { const a = A[k], z = Z[k]; if (!a !== !z || a && (Math.abs(a[0] - z[0]) > 3 || Math.abs(a[1] + a[3] / 2 - z[1] - z[3] / 2) > 3 || k !== "logo" && k !== "places" && Math.abs(a[2] - z[2]) > 3)) off.push([u, k, a, z]); }
        const v = await q.evaluate(() => { const e = [...document.querySelectorAll(".sn-one .sn-brand, .sn-one .sn-links, .hd-r > *, .sn-one .hd-s1")].filter((x) => x.getClientRects().length).map((x) => x.getBoundingClientRect()).sort((a, b) => a.left - b.left), W = document.documentElement.clientWidth; return [document.documentElement.scrollWidth - W, e.some((r, i) => i && r.left < e[i - 1].right - 1), e[e.length - 1].right <= W]; });
        if (v[0] > 0 || v[1] || !v[2]) out.push([u, v]); const s = (await q.locator(".sn-one .sn-links a").allInnerTexts()).map((x) => x.trim()); if (w > 999 && s.join() !== words.join()) off.push([u, s, words]); await q.context().close(); }
      ok(w + ": logo, places, worlds and menu stand where the price board has them, on all " + PAGES.length + " pages", !off.length, off); ok(w + ": nothing overlaps or sticks out, with Admin and a long name", !out.length, out);
    }));
  },
  // the line beside the logo gives way first when it gets tight: each of its words is there whole or not at all, whoever is signed in
  async beside() {
    const nm = (n) => ({ id: "900000000000000002", name: n, club: true, admin: true, watchers: [] });
    for (const u of ["/", "/quests.html"]) { const off = []; let whole = 0, gone = 0; for (const me of [null, nm("sample"), nm("averylongmembername1234567890ab")]) { const p = await open({ w: 1440, h: 800, age: 3, me }, u); if (me) await p.waitForFunction(() => document.querySelector("#adminpill, #hdadm"), null, { timeout: 30000 }).catch(() => {}); await wait(1200); await p.evaluate(() => document.fonts.ready.then(() => 1));
        for (const w of [1280, 1320, 1366, 1400, 1440, 1480, 1536, 1600, 1680, 1760, 1819, 1920]) { await p.setViewportSize({ width: w, height: 800 }); await wait(120); const v = await p.evaluate(() => { const e = document.querySelector(".sn-one .sn-brand small, .top .brand p"), b = e.getBoundingClientRect(), t = [...e.childNodes].find((n) => n.nodeType === 3 && n.data.trim()), r = document.createRange(), out = [];
            for (const m of t.data.matchAll(/\S+/g)) { let c = 0, n = 0; for (let k = m.index; k < m.index + m[0].length; k++) { r.setStart(t, k); r.setEnd(t, k + 1); const x = r.getBoundingClientRect(); n++; if (x.width && x.right <= b.right + 1 && x.top < b.bottom - 4 && x.bottom > b.top + 4) c++; } out.push([m[0], c, n]); } return [out, getComputedStyle(e).textOverflow, getComputedStyle(e).whiteSpace]; });
          if (v[0].some((x) => x[1] && x[1] < x[2])) off.push([w, me && me.name.length, v]); if (v[0].every((x) => x[1] === x[2])) whole++; if (v[0].every((x) => !x[1])) gone++; } await p.context().close(); }
      ok(u + ": no word beside the logo is ever cut, signed out, signed in and with a long name", !off.length, off); ok(u + ": and the whole line shows where there is room", whole > 5, { whole, gone }); }
  },
  // computers: the row with the search is out of the way while someone reads down, and back as soon as they scroll up. Phones have it in the header
  async row() {
    const at = (p) => p.evaluate(() => { const r = document.querySelector(".hd-2"); if (!r) return null; const h = document.querySelector(".sn-one").getBoundingClientRect(), i = [...r.querySelectorAll("input")].find((e) => e.getClientRects().length), b = i && i.closest("label").getBoundingClientRect(); if (!b) return null; const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2), k = r.getBoundingClientRect(); return { y: Math.round(b.top - h.bottom), seen: !!e && r.contains(e), under: k.bottom <= h.bottom + 1, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });
    const till = async (p, f) => { let v = await at(p); for (let k = 0; k < 25 && !f(v); k++) { await wait(150); v = await at(p); } return v; };   // a busy machine takes longer: wait for the page, not for the clock
    await Promise.all([[1366, 768], [1000, 700], [1120, 600]].filter((x) => !process.env.W || process.env.W.split(",").includes(x[0] + "")).map(async ([w, h]) => {
      const off = [], says = []; let looked = 0; for (const u of PAGES) { const p = await open({ w, h, age: 3 }, u); await until(p, "live"); await wait(700); const top = await at(p); if (!top) { await p.context().close(); continue; }
        const names = await p.locator(".hd-2 .playbar a").allInnerTexts(); for (const t of names) if (t.split(" ").some((x) => !/^(to|by|and|of)$/.test(x) && !/^[A-Z]/.test(x))) says.push([u, t]);
        await p.evaluate(() => { const e = document.createElement("div"); e.style.height = "2500px"; document.querySelector(".hd-2").parentNode.appendChild(e); }); await p.mouse.move(4, h / 2);   /* at the edge: a guide has boxes that scroll by themselves */ await wait(100);
        for (let k = 0; k < 4; k++) { await p.mouse.wheel(0, 200); await wait(60); } await wait(300); const down = await till(p, (v) => v.under); for (let k = 0; k < 2; k++) { await p.mouse.wheel(0, -60); await wait(150); }   /* two turns: right after the page has grown the first may only be noted */ await wait(150); const up = await till(p, (v) => v.seen && v.y >= 0 && v.y <= 24);
        for (let k = 0; k < 2; k++) { await p.mouse.wheel(0, 200); await wait(150); } await wait(150); const again = await till(p, (v) => v.under); await p.evaluate(() => document.querySelector(".hd-2 .hd-s2 input").focus({ preventScroll: true })); await wait(300); const key = await till(p, (v) => v.seen); await p.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); }); await wait(300); const home = await till(p, (v) => v.y === top.y); looked++;
        if (!top.seen || !down.under || !up.seen || up.y < 0 || up.y > 24 || !again.under || !key.seen || home.y !== top.y || [top, down, up, key, home].some((x) => x.wide > 0) || p.errs.some((x) => !/importScripts|^Transition was aborted/.test(x))) off.push([u, { top, down, up, again, key, home }, p.errs]); await p.context().close(); }
      ok(w + "x" + h + ": the search is under the header while reading down, back when scrolling up or by the keyboard, on " + looked + " pages", looked > 11 && !off.length, off); ok(w + ": every place in the rows is written the same way", !says.length, says);
    }));
    const p = await open({ w: 1366, h: 768, age: 3 }, "/quests.html"); await wait(2500); await p.mouse.move(600, 400); for (let k = 0; k < 5; k++) { await p.mouse.wheel(0, 200); await wait(60); } await p.mouse.wheel(0, -60); await wait(600); const g = await p.evaluate(() => [document.querySelector(".hd-2").getBoundingClientRect().bottom, document.querySelector(".side").getBoundingClientRect().top]); ok("the quest page's side stays clear of it", g[1] >= g[0] - 1, g); await p.context().close();
  },
  async world() {
    let p = await open({ age: 3, zen: 50 }, "/quests.html"); ok("Live in Windia", await until(p, "live"), await said(p)); await p.click('.hd-w [data-hw="Zenith"]'); await p.waitForFunction(() => document.querySelector('.hd-w [data-hw="Zenith"]') && document.querySelector('.hd-w [data-hw="Zenith"]').getAttribute("aria-pressed") === "true", null, { timeout: 15000 }).catch(() => {});
    ok("Zenith pressed: kept, shown, and the sign is Zenith's own", await until(p, "late") && await p.evaluate(() => localStorage.getItem("fm-world")) === "Zenith" && /in Zenith: 50 minutes ago/.test(await p.locator("#hdlive").getAttribute("title")), await p.locator("#hdlive").getAttribute("title"));
    await p.goto("https://maplefm.gg/contribute.html"); ok("and the next page is in Zenith too", await p.locator('.hd-w [data-hw="Zenith"]').getAttribute("aria-pressed") === "true"); await p.context().close();
    p = await open({ age: 3 }, "/zenith/"); if (await p.locator(".hd-w").count()) { await p.click('.hd-w [data-hw="Windia"]'); await p.waitForURL(/\/windia\/$/, { timeout: 10000 }).catch(() => {}); ok("a page about Zenith: Windia opens Windia's page", /\/windia\/$/.test(p.url()), p.url()); } await p.context().close();
    p = await open({ age: 3 }, "/market.html"); await wait(1500); await p.click('.hd-w [data-hw="Zenith"]'); await wait(2500); const m = await p.evaluate(() => [document.querySelector('.hd-w [aria-pressed="true"]').dataset.hw, document.body.innerText.includes("Zenith market")]); ok("Player market: the header's world changes the page's own", m[0] === "Zenith" && m[1], m); await p.context().close();
  },
  // never a false Live
  async sign() {
    for (const [t, o, want] of [["a scan 29 minutes old", { age: 29, fast: 29 }, "live"], ["a scan 31 minutes old", { age: 31, fast: 31 }, "late"], ["an old small file, a newer scan in the listings", { age: 45, fast: 2 }, "live"], ["no small file", { age: null, fast: 5 }, "live"], ["only trade chat, the other world and the made-up scan are new", { age: 90 }, "late"]]) { const p = await open(o, "/help/"); ok(t + ": " + want, await until(p, want), await said(p)); await p.context().close(); }
    for (const [t, o] of [["the server's time isn't known", { age: 1, noTime: true }], ["a time in the future", { age: -60 }], ["nothing known", { age: null }]]) { const p = await open(o, "/help/"); await wait(3000); await p.click("#hdlive"); const x = [await said(p), await p.locator("#hdtip").innerText()]; ok(t + ": Loading, never Live", x[0] === "wait" && /can't tell/.test(x[1]), x); await p.context().close(); }
    const p = await open({ age: 3 }, "/help/"); await until(p, "live"); await p.click("#hdlive"); ok("pressed, the sign says how old the newest scan is", (await p.locator("#hdtip").innerText()) === "Newest shop scan in Windia: 3 minutes ago."); await p.keyboard.press("Escape"); ok("and Escape closes it", !(await p.locator("#hdtip").isVisible())); ok("a new small file spares the listings", p.asks.fast === 0, p.asks); await p.context().close();
  },
  async account() {
    let p = await open({ age: 3 }, "/quests.html"); await wait(1200); ok("signed out: Sign in, no Admin", (await p.locator("#hdme").innerText()).trim() === "Sign in" && /\/login\?back=quests$/.test(await p.locator("#hdme").getAttribute("href")) && !(await p.locator("#hdadm").count())); await p.context().close();
    p = await open({ age: 3, me: { id: "900000000000000002", name: "sample", club: true, admin: false, watchers: [] } }, "/quests.html"); await p.waitForSelector("#hdme em"); ok("a member: the name and Club, no Admin", /^sample/.test(await p.locator("#hdme").innerText()) && !(await p.locator("#hdadm").count()));
    await p.goto("https://maplefm.gg/help/"); await wait(500); ok("the next page shows the name", /^sample/.test(await p.locator("#hdme").innerText()), p.asks);
    await p.evaluate(() => localStorage.setItem("fm-signed-out", "1")); await p.goto("https://maplefm.gg/terms.html"); ok("signed out elsewhere: the kept name is gone", !/sample/.test(await p.locator("#hdme").innerText().catch(() => "")) || p.asks.me > 2, await p.locator("#hdme").innerText()); await p.context().close();
    p = await open({ age: 3, me: { id: "900000000000000002", name: "<b>x</b>", club: false, admin: true, watchers: [] } }, "/quests.html"); await p.waitForSelector("#hdadm"); ok("an admin gets Admin, and a name is only ever text", (await p.locator("#hdme span").innerText()) === "<b>x</b>" && (await p.locator("#hdadm").getAttribute("href")) === "/admin/"); await p.context().close();
  },
  // signing in, out or as someone else: the next page says who it is now, not who it was. The answers come late, so that what is kept shows
  async switching() {
    const A = { id: "900000000000000002", name: "sample", club: true, admin: true, watchers: [] }, Z = { id: "900000000000000003", name: "second", club: false, admin: false, watchers: [] };
    for (const w of [1366, 390]) {
      const o = { age: 3, w, h: w < 1000 ? 844 : 768 }, p = await open(o, "/quests.html"), t = w + " px: ", go = async (u) => { await p.goto("https://maplefm.gg" + u, { waitUntil: "domcontentloaded" }); return look(); };
      const look = async () => { await p.waitForFunction(() => window.FMMORE, null, { timeout: 15000 }); const at = await name(); await wait(1500); return [at, await name(), await p.locator("#hdadm").count()]; }, name = () => p.evaluate(() => { const e = document.getElementById("hdme"); return e.dataset.in === "1" ? e.querySelector("span").textContent : "Sign in"; });
      const more = async () => { if (w > 1000) return ""; await p.click('.nb [data-nb="more"]'); const x = await p.locator(".nbm").innerText(); await p.keyboard.press("Escape"); return x; };
      const press = async (as) => { o.next = as; if (w > 1000) await p.click("#hdme"); else { o.me = as; await p.evaluate(() => localStorage.setItem("fm-sync-who", "x")); await p.goto("https://maplefm.gg/quests.html"); }   /* on a phone More leads to the price board, which signs in and leaves this note */ await p.waitForURL("https://maplefm.gg/quests.html"); await p.waitForFunction(() => window.FMMORE); };
      let v = await look(); ok(t + "nobody: Sign in", v[1] === "Sign in", v); v = p.asks.me; const s0 = p.asks.sig; await go("/help/"); await go("/terms.html"); await go("/404.html"); ok(t + "nobody ever signed in here: three more pages ask for no account, and the server's time is asked once a visit", s0 === 1 && p.asks.sig === 1 && p.asks.me === v, [v, s0, p.asks]);
      ok(t + "and the sign is there all the same", (await said(p)) === "live", await said(p)); await go("/quests.html");
      await press(A); v = await look(); let m = await more(); ok(t + "back from signing in, the page shows the name and Admin", v[1] === "sample" && v[2] === 1 && !/Sign in/.test(m), [v, m]); o.slow = 700;
      v = await go("/help/"); ok(t + "the next page shows it at once", v[0] === "sample" && v[1] === "sample", v);
      o.me = Z; v = await go("/report.html"); ok(t + "signed in as someone else meanwhile: that name, without the first one's Club and Admin", v[1] === "second" && v[2] === 0 && !(await p.locator("#hdme em").count()), v);
      o.me = null; v = await go("/help/"); ok(t + "signed out without a note: Sign in, once the server has said so", v[1] === "Sign in" && v[2] === 0, v);
      o.me = A; await go("/help/"); await p.evaluate(() => localStorage.setItem("fm-out-at", String(Date.now()))); o.me = Z; v = await go("/terms.html"); ok(t + "a name from before the last sign-out never shows, not even for a moment", v[0] !== "sample" && v[1] === "second", v);
      const q = await p.context().newPage(); await q.goto("https://maplefm.gg/404.html"); o.me = null; await q.evaluate(() => localStorage.setItem("fm-out-at", String(Date.now() + 1))); await wait(1500); ok(t + "signed out in another tab: this one hears of it", (await name()) === "Sign in", await name());
      o.me = null; await go("/help/"); const p2 = await p.context().newPage(); await p2.goto("https://maplefm.gg/terms.html"); o.me = A; await p2.evaluate(() => localStorage.removeItem("fm-out-at")); await p2.evaluate(() => localStorage.setItem("fm-sync-who", "x")); await wait(2200); ok(t + "signed in in another tab: this one hears of it", (await name()) === "sample", await name());
      await p.evaluate(() => sessionStorage.clear()); o.down = true; v = await go("/help/"); ok(t + "the server doesn't answer: Sign in stays, no name is made up", v[1] === "Sign in", v); await p.context().close();
    }
  },
  // signing in through the price board, which has its own script: the pages know from the press on, also when the board
  // never had its answer because the connection is slow
  async board() {
    const A = { id: "900000000000000002", name: "sample", club: false, admin: false, watchers: [] };
    for (const [w, how] of [[1366, "menu"], [390, "menu"], [1366, "link"], [1366, "download"]]) {
      const o = { age: 3, w, h: 800, next: A }, p = await open(o, "/quests.html"); await wait(1200); const kept = await p.evaluate(() => sessionStorage.getItem("fm-hn"));
      if (how === "download") { await p.goto("https://maplefm.gg/contribute.html", { waitUntil: "domcontentloaded" }); await wait(1200); await p.evaluate(() => document.getElementById("dlbtn").click()); }
      else { await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap, null, { timeout: 60000 }); await wait(500); o.slow = 60000; await p.evaluate((how) => { if (how === "menu") return document.getElementById("m-acct").click(); const a = document.createElement("a"); a.href = "https://api.maplefm.gg/login?back=home"; document.body.appendChild(a); a.click(); }, how); }
      await p.waitForURL("https://maplefm.gg/quests.html"); o.slow = 0; await p.goto("https://maplefm.gg/help/", { waitUntil: "domcontentloaded" });
      const got = await p.waitForFunction(() => document.getElementById("hdme").dataset.in === "1", null, { timeout: 5000 }).then(() => true, () => false); ok(w + " px, " + how + ": signed in on another page with its own way in, and the next page knows", !!kept && got, [kept, await p.evaluate(() => localStorage.getItem("fm-in"))]); await p.context().close();
    }
  },
  // somebody sets the device's clock: the age goes by the server's clock, so it stays right. The clock and the page's start move, its stopwatch doesn't
  async clock() {
    const set = (follows) => { const N = Date.now.bind(Date), D = Date, P = performance, o0 = +(localStorage.getItem("t-off") || 0), P0 = P.timeOrigin, start = P0 + o0; let off = o0; window.__set = (m) => { off = m * 6e4; localStorage.setItem("t-off", off); }; Date.now = () => N() + off; Object.defineProperty(P, "timeOrigin", { get: () => follows ? P0 + off : start }); };
    // in Safari the page's start follows the clock while the page is open, in the others it stands
    for (const follows of [false, true]) for (const [age, m] of [[15, 20], [33, -5], [15, 45], [15, -120]]) for (const how of ["the next page", "reload", "this page"]) {
      const p = await open({ age, fast: age }, "/terms.html"), want = age < 30 ? "live" : "late"; await p.context().addInitScript(set, follows); await p.goto("https://maplefm.gg/quests.html", { waitUntil: "domcontentloaded" }); const a = await until(p, want); await wait(300); await p.evaluate((m) => __set(m), m);
      if (how === "reload") await p.reload({ waitUntil: "domcontentloaded" }); else if (how === "this page") await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); else await p.goto("https://maplefm.gg/help/", { waitUntil: "domcontentloaded" });
      await wait(1500); const v = await p.evaluate(() => [document.getElementById("hdlive").dataset.s, document.getElementById("hdlive").title]); ok((follows ? "as in Safari, " : "") + "clock " + (m > 0 ? "+" : "") + m + " min, " + how + ": a scan " + age + " minutes old is still " + (want === "live" ? "Live" : "Delayed"), a && v[0] === want && new RegExp(": " + age + " minutes ago").test(v[1]), v); await p.context().close();
    }
  },
  async menu() {
    // on a phone the logo is a picture, as on the price board: Prices in the bar goes to the same place. On a computer it is the way home
    for (const [w, h] of [[390, 844], [844, 390], [1366, 768]]) {
      const p = await open({ w, h, age: 3 }, "/ranks/"), phone = w < 1000; await wait(600);
      const v = await p.evaluate(() => { const a = document.querySelector(".sn-one .sn-brand"), i = a.querySelector("img"), r = i.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); a.focus(); return { seen: r.width > 20 && getComputedStyle(i).visibility === "visible", link: !!(e && e.closest(".sn-brand")), key: document.activeElement === a, bar: [...document.querySelectorAll('.nb a[href="/"]')].some((x) => x.getClientRects().length) }; });
      ok(w + "x" + h + ": the logo " + (phone ? "shows and is no second way to Prices, which stays in the bar" : "goes to the prices"), v.seen && v.link === !phone && v.key === !phone && v.bar === phone, v); await p.context().close();
    }
    let p = await open({ age: 3 }, "/quests.html"); await wait(800); await p.click("#hdmenu"); const L = (await p.locator(".nbm.hdm a").allInnerTexts()).map((x) => x.trim());   // an older Safari ends each with a new line
    ok("the menu opens with its ten places", L.length === 10 && L.includes("Market Close") && L.includes("Scanner Ranks"), L); const r = await p.locator(".nbm.hdm").boundingBox(); ok("inside the window", r && r.x > 0 && r.x + r.width <= 1366 && r.y + r.height <= 768, r);
    await p.keyboard.press("Escape"); ok("Escape closes it and the keyboard is back on its button", !(await p.locator(".nbm").count()) && await p.evaluate(() => document.activeElement.id) === "hdmenu"); await p.click("#hdmenu"); await p.mouse.click(300, 500); ok("a press elsewhere closes it", !(await p.locator(".nbm").count())); ok("no script errors", !p.errs.length, p.errs); await p.context().close();
    p = await open({ w: 390, h: 844, age: 3, me: { id: "900000000000000002", name: "sample", club: false, admin: true, watchers: [] } }, "/quests.html"); await p.waitForSelector("#hdadm", { state: "attached" }); await p.click('.nb [data-nb="more"]'); const M = await p.locator(".nbm").innerText(); ok("a phone: More has Admin, and no Sign in for someone who is", /Admin/.test(M) && !/Sign in/.test(M), M); await p.context().close();
  },
};
(async () => {
  B = await pw[process.env.ENGINE || "chromium"].launch();
  for (const k of (process.argv[2] || Object.keys(PARTS).join()).split(",")) try { await PARTS[k](); } catch (e) { ok(k + " ran to its end", false, String(e.message).slice(0, 300)); }
  console.log(bad ? bad + " of " + n + " FAILED" : "all " + n + " passed"); await B.close(); process.exit(bad ? 1 : 0);
})();
