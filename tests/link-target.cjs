// Every link our Discord posts send opens what it names.
//  1. Every item on the board, both worlds: the item's own name, as a link carries it, finds that item and no other.
//     The four Chaos Robes opened Blue Sauna Robe ("chaos" was read as a scroll's kind).
//  2. An equipment listing link: the listing is on the screen once the card has settled, also when the equipment view
//     arrives late. A visitor who scrolls is left alone.
//     It is the right listing too: that seller, that price, on that item, in that world.
//  3. A short link to an item with no page of its own opens it on the board, and the bot's crew link opens the crew tab.
// Run: NODE_PATH=$(npm root -g) [FIXTURE=market-a] node tests/link-target.cjs [desktop|phone]   (exit 1 on any failure)
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..") + "/", PHONE = process.argv[2] === "phone";
const FX = require("./fixture.cjs"), log = [], ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const opts = () => PHONE ? Object.assign({}, pw.devices["iPhone 13"]) : { viewport: { width: 1440, height: 900 } };
const TYPE = { html: "text/html", js: "text/javascript", css: "text/css" };
const setup = async (ctx, slow) => {
  await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(earn(\.html)?|contribute\.html)(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w.-]+\.(js|css)/, async (r) => {
    const u = new URL(r.request().url()), f = u.pathname === "/" ? "index.html" : u.pathname === "/earn" ? "earn.html" : u.pathname.slice(1);
    if (slow && /equip-/.test(f)) await new Promise((k) => setTimeout(k, slow));
    if (!fs.existsSync(R + f)) return r.fulfill({ status: 404, body: "" });
    return r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()], body: fs.readFileSync(R + f) }).catch(() => null);
  });
  // an address with no page answers with the site's own 404 page, as GitHub does
  await ctx.route(/^https:\/\/maplefm\.gg\/c\/no-page|^https:\/\/maplefm\.gg\/c\/blue-chaos-robe/, (r) => r.fulfill({ status: 404, contentType: "text/html", body: fs.readFileSync(R + "404.html") }));
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  await ctx.route(/api\.maplefm\.gg\/earn\/(rate|status)/, (r) => r.fulfill({ status: 401, contentType: "application/json", body: "{}" }));   // the Earn page signed out
  await ctx.route(/\/live\/data\/icons\/(index|spi)\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));   // asked for late, and not in the recorded pack
  await ctx.route(/classicrank\.com|discordapp\.com|cloudflareinsights/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
};
const ready = (p) => p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 20, null, { timeout: 180000 });
// In the page: its clock stops 2 seconds after the linked card last changed size, and from then on only __later moves it.
// So what the page does after 14, 20 or 60 seconds is tried the same way on a fast machine and a slow one.
const clock = () => {
  const real = Date.now.bind(Date); let held = 0, last = 0;
  Date.now = () => held || real(); window.__later = (ms) => { held += ms; };
  const t = setInterval(() => {
    const ip = document.getElementById("ip"); if (!ip || !document.querySelector("#side .li.linkhit") || !document.querySelector("#side .eqv h4")) return;
    if (!last) { last = real(); new ResizeObserver(() => { if (!held) last = real(); }).observe(ip); return; }
    if (real() - last > 2000) { held = window.__held = last + 2000; clearInterval(t); }
  }, 100);
};
// a day on which scans still earned pay: crews are on the Earn page until then (tests/pay-end.cjs has the days after)
const PAYDAYS = () => { const D = Date, off = D.parse("2026-12-30T17:00:00Z") - D.now(); window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + off); } static now() { return D.now() + off; } }; };
const where = (p) => p.evaluate(() => { const x = document.querySelector("#side .li.linkhit"); if (!x) return { on: false, top: null }; const a = x.getBoundingClientRect(), e = document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2); return { on: !!(e && x.contains(e)), top: Math.round(a.top) }; });
(async () => {
  const b = FX.attach(await pw.chromium.launch()), errs = [];
  const open = async (url, slow, late, init) => { const c = await b.newContext(opts()); if (init) await c.addInitScript(init); await setup(c, slow); if (late) await c.route(/\/data\/itemdb\.json/, async (r) => { await new Promise((k) => setTimeout(k, late)); return r.fallback().catch(() => null); }); const p = await c.newPage(); p.on("pageerror", (e) => errs.push(e.message)); await p.goto(url, { waitUntil: "load" }).catch(() => null); return { c, p }; };
  let tried = 0;
  for (const w of ["windia", "zenith"]) {
    let { c, p } = await open("https://maplefm.gg/?w=" + w); await ready(p);
    await p.waitForFunction(() => window.fmQA.search("Blue Chaos Robe", 1).length && window.fmQA.search("zakum helmet", 1).length, null, { timeout: 60000 }).catch(() => null); await p.waitForTimeout(3000);   // the game's item list is in
    const r = await p.evaluate(() => {
      const names = window.fmQA.items().filter((n) => !/\u2026$/.test(n) && !/^Scroll: /.test(n)), bad = [];
      names.forEach((n) => { const h = window.fmQA.search(n, 8); if (!h.length || h[0].n !== n) bad.push(n + " -> " + (h[0] ? h[0].n : "nothing")); });
      const robes = ["Blue Chaos Robe", "White Chaos Robe", "Dark Chaos Robe", "Blood Chaos Robe"].filter((n) => (window.fmQA.search(n.toLowerCase(), 1)[0] || {}).n !== n);
      const kinds = window.fmQA.search("gloves attack chaos", 1)[0], now = Date.now(), eq = [];
      for (const i of window.fmD().list) {
        if (!i.equip || eq.length > 2) continue;
        const by = {}, g = (i.buy || []).filter((x) => !x.chat && x.st !== "gone" && x.st !== "sold" && x.u > 0 && x.s && !x.stream && !x.ns && !x.nu); g.forEach((x) => { by[x.s] = (by[x.s] || 0) + 1; });
        const one = g.filter((x) => by[x.s] === 1); if (one.length > 2) eq.push({ n: i.item, s: one[one.length - 1].s, p: one[one.length - 1].u });
      }
      // rarely seen names: the board's search leaves them out until the game's item list has arrived
      const rare = window.fmD().list.filter((i) => names.includes(i.item) && i.n > 0 && i.n < 3).map((i) => i.item).slice(0, 40).filter((n, k) => k % 13 === 0).slice(0, 3);
      // game items nobody has listed or sold: only the game's own item list knows them
      const nobody = ["Vintage Glasses", "Glowing Mushroom", "Maple Shield", "Zakum Helmet", "Horned Tail Necklace", "Red Headband", "Green Headband", "Blue Moon", "Pink Bandana"].filter((n) => !window.fmD().list.some((i) => i.item.toLowerCase() === n.toLowerCase()) && (window.fmQA.search(n, 1)[0] || {}).n === n).slice(0, 2);
      // one seller with two different copies at one price: the link can't say which it was
      let twins = null;
      for (const gear of [2, 1, 0]) for (const i of window.fmD().list) {   // gear with different stats first, then any gear, then anything
        if (twins || !!i.equip !== gear > 0) continue; const by = {};
        (i.buy || []).filter((x) => !x.chat && x.st !== "gone" && x.st !== "sold" && x.u > 0 && x.s && !x.stream && !x.ns && !x.nu).forEach((x) => { const k = x.s + "|" + x.u; (by[k] = by[k] || []).push(x); });
        for (const k in by) if (by[k].length > 1 && by[k].length < 5 && (gear < 2 || new Set(by[k].map((x) => JSON.stringify(x.x || ""))).size > 1)) { twins = { n: i.item, s: by[k][0].s, p: by[k][0].u, k: by[k].length, gear }; break; }
      }
      // one seller with two copies a hair apart in price: the exact one is meant, not both
      let near = null; const pl = (x) => !x.chat && x.st !== "gone" && x.st !== "sold" && x.u > 500 && x.u === Math.round(x.u) && x.s && !x.stream && !x.ns && !x.nu;
      for (const i of window.fmD().list) { const g = (i.buy || []).filter(pl); for (const x of g) { const y = g.find((v) => v.s === x.s && v.u !== x.u && Math.abs(v.u - x.u) <= x.u * 0.002); if (!near && y && g.filter((v) => v.s === x.s && v.u === x.u).length === 1) near = { n: i.item, s: x.s, p: x.u, other: y.u }; } }
      return { near, twins, rare, nobody, n: names.length, bad, robes, kind: kinds ? kinds.n : "", eq };
    });
    await c.close();
    ok(w + ": every item's own name finds that item", r.n > 100 && !r.bad.length, r.n + " items, wrong " + r.bad.length + " " + r.bad.slice(0, 5).join("; "));
    ok(w + ": the four Chaos Robes are found by name", !r.robes.length, r.robes.join(", "));
    ok(w + ": \"chaos\" with a scroll still means the scroll", !r.kind || /Scroll: Chaos$/.test(r.kind), r.kind);
    ok(w + ": rarely seen items were found to try", r.rare.length > 0, r.rare.join(", "));
    ok(w + ": items nobody is selling were found to try", r.nobody.length > 0, r.nobody.join(", "));
    const late = r.rare.concat(r.nobody).flatMap((n) => ["/?w=" + w + "&q=", "/?w=" + w + "#item="].map((how) => [n, how]));
    while (late.length) await Promise.all(late.splice(0, 3).map(async ([n, how]) => {   // three pages at a time
      const o = await open("https://maplefm.gg" + how + encodeURIComponent(n), 0, 5000);
      await o.p.waitForFunction(() => /item=/.test(location.hash) && performance.now() > 7000, null, { timeout: 30000 }).catch(() => null); await o.p.waitForTimeout(1500);
      const h = await o.p.evaluate(() => decodeURIComponent(location.hash)); ok(w + ": the game's item list arrives late: " + (how.includes("#") ? "an item link" : "a Discord link") + " still opens " + n, h === "#item=" + n, h); await o.c.close();
    }));
    ok(w + ": a seller with two copies at one price was found to try", !!r.twins, r.twins ? r.twins.n + ", " + r.twins.k + " copies, kind " + r.twins.gear : "");
    if (r.twins) {
      ({ c, p } = await open("https://maplefm.gg/?q=" + encodeURIComponent(r.twins.n) + "&s=" + encodeURIComponent(r.twins.s) + "&p=" + Math.round(r.twins.p) + "&w=" + w));
      await p.waitForFunction(() => document.querySelector("#side .li.linkhit"), null, { timeout: 90000 }).catch(() => null); await p.waitForTimeout(4500);
      const t = await p.evaluate(() => { const h = [...document.querySelectorAll("#side .li.linkhit")]; return { rows: h.length, label: h.map((x) => getComputedStyle(x, "::after").content), note: (document.querySelector("#side .linkmany") || {}).textContent || "", wide: document.documentElement.scrollWidth - innerWidth }; });
      ok(w + ": several listings fit the link: each is called a possible match, and the page says so", t.rows === r.twins.k && t.label.every((x) => x === '"Possible match"') && t.note.startsWith(r.twins.k + " listings fit this link") && t.wide <= 0, JSON.stringify(t));
      if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + "-" + w + (PHONE ? "-phone" : "-desktop") + ".png" });
      await c.close();
    }
    if (w === "windia") ok(w + ": a seller with two copies a hair apart in price was found to try", !!r.near, r.near ? r.near.n + " at " + r.near.p + " and " + r.near.other : "");
    if (r.near) {
      ({ c, p } = await open("https://maplefm.gg/?q=" + encodeURIComponent(r.near.n) + "&s=" + encodeURIComponent(r.near.s) + "&p=" + r.near.p + "&w=" + w));
      await p.waitForFunction(() => document.querySelector("#side .li.linkhit"), null, { timeout: 90000 }).catch(() => null); await p.waitForTimeout(2000);
      const t = await p.evaluate(() => [...document.querySelectorAll("#side .li.linkhit")].map((x) => getComputedStyle(x, "::after").content));
      ok(w + ": a copy at exactly the link's price is the one marked, not one a hair apart", t.length === 1 && t[0] === '"From Discord"' && !(await p.evaluate(() => !!document.querySelector("#side .linkmany"))), JSON.stringify([r.near.p, r.near.other, t])); await c.close();
      // no copy at exactly the link's price: the price in a post can be rounded, so the ones a hair apart are still found
      ({ c, p } = await open("https://maplefm.gg/?q=" + encodeURIComponent(r.near.n) + "&s=" + encodeURIComponent(r.near.s) + "&p=" + (r.near.p + r.near.other) / 2 + "&w=" + w));
      await p.waitForFunction(() => document.querySelector("#side .li.linkhit"), null, { timeout: 90000 }).catch(() => null);
      ok(w + ": a price that was rounded in the post still finds its listing", await p.evaluate(() => document.querySelectorAll("#side .li.linkhit").length) > 1); await c.close();
    }
    // a listing link with a name nobody knows never opens an item that only begins the same, or that the name goes on from
    for (const q of ["Blue Sauna", "Work Gloves Extra"]) for (const how of ["&s=Seller1&p=5000", "&L=AAAAAAAAAAAAAAAA"]) {
      ({ c, p } = await open("https://maplefm.gg/?q=" + encodeURIComponent(q) + how + "&w=" + w)); await ready(p);
      await p.waitForFunction((q) => (document.getElementById("q") || {}).value === q, q, { timeout: 60000 }).catch(() => null); await p.waitForTimeout(1500);
      const v = await p.evaluate(() => ({ h: decodeURIComponent(location.hash), q: document.getElementById("q").value, gone: /isn't up any more/.test(document.getElementById("side").textContent) }));
      ok(w + ": a listing link to an unknown name (" + q + ", " + how[1] + "=) opens no other item", v.h === "" && v.q === q && !v.gone, JSON.stringify(v)); await c.close();
    }
    for (const [k, l] of r.eq.entries()) {
      const slow = [0, 1500, 0][k]; tried++;
      ({ c, p } = await open("https://maplefm.gg/?q=" + encodeURIComponent(l.n) + "&s=" + encodeURIComponent(l.s) + "&p=" + Math.round(l.p) + "&w=" + w, slow, 0, k < 2 && clock));
      await p.waitForFunction(() => document.querySelector("#side .li.linkhit") && document.querySelector("#side .eqv h4"), null, { timeout: 90000 }).catch(() => null);
      await p.waitForTimeout(2500); let s = await where(p);
      ok(w + ": equipment link " + (k + 1) + (slow ? ", equipment view late" : "") + ": the listing is on the screen", s.on, JSON.stringify(s));
      // the right listing, not only a listing: its seller, its price, the item's name on the card and the world of the link
      const got = await p.evaluate(({ n, s, u }) => { const x = document.querySelector("#side .li.linkhit"), t = x ? x.textContent.replace(/\s+/g, " ") : "", card = document.getElementById("ip").textContent;
        const i = window.fmD().list.find((v) => v.item === n), l = i && (i.buy || []).filter((v) => v.s === s && v.u === u);
        return { seller: t.toLowerCase().includes(s.toLowerCase()), item: decodeURIComponent(location.hash) === "#item=" + n && card.includes(n), rows: document.querySelectorAll("#side .li.linkhit").length, known: !!(l && l.length), label: x ? getComputedStyle(x, "::after").content : "", t }; }, { n: l.n, s: l.s, u: l.p });
      ok(w + ": equipment link " + (k + 1) + " marks that seller's listing, on that item", got.seller && got.item && got.known && got.rows === 1 && got.label === '"From Discord"', JSON.stringify({ seller: got.seller, item: got.item, known: got.known, rows: got.rows }));
      const price = await p.evaluate((u) => { const t = document.querySelector("#side .li.linkhit").textContent.replace(/,/g, ""), m = [...t.matchAll(/(\d+(?:\.\d+)?)\s*([KMB])?/g)].map((x) => x[1] * ({ K: 1e3, M: 1e6, B: 1e9 }[x[2]] || 1)); return m.some((v) => Math.abs(v - u) <= u * 0.01); }, l.p).catch(() => false);
      ok(w + ": equipment link " + (k + 1) + " shows the price it named", price, String(l.p));
      const wd = await p.evaluate(() => (document.querySelector('#worldsw button[aria-pressed="true"]') || { dataset: {} }).dataset.world);
      ok(w + ": equipment link " + (k + 1) + " stays in its world", String(wd).toLowerCase() === w, String(wd));
      const later = (ms) => p.evaluate((ms) => window.__later(ms), ms);
      const still = () => p.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
      const top = () => p.evaluate(() => { let e = document.querySelector("#side .li.linkhit"); while (e && !(e.scrollTop > 0)) e = e.parentElement; if (e) e.scrollTop = 0; else scrollTo(0, 0); });
      // the card gets 3000 pixels taller, and the page's own timers (0.7 s) get their turn first however slow the machine is
      const grow = async () => { await p.evaluate(() => new Promise((done) => { const d = document.createElement("div"); d.style.height = "3000px"; const x = document.getElementById("ip"); x.insertBefore(d, x.firstChild); requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => setTimeout(done, 300), 1500))); })); return where(p); };
      if (k < 2) { const at = await p.waitForFunction(() => window.__held, null, { timeout: 60000 }).then((h) => h.jsonValue()).catch(() => 0); ok(w + ": equipment link " + (k + 1) + ": the page's clock is held just after the card settled", at > 0, String(at)); await still(); }
      if (k === 0) {   // the card grows above the list without anyone touching it (Safari doesn't hold its place by itself, so neither does this page here)
        s = await grow(); ok(w + ": the card grows late: the listing comes back on the screen", s.on, JSON.stringify(s));
        for (const n of [1, 2]) { await later(14000); s = await grow(); ok(w + ": a slow phone, the card still growing after " + 14 * n + " more seconds: the listing comes back", s.on, JSON.stringify(s)); }
        // a scroll with no wheel, key, touch or mouse (a screen reader, a search in the page) is the visitor's own
        await later(2000); await top(); await p.waitForTimeout(400);
        s = await grow(); ok(w + ": a screen reader that scrolls away is left alone", !s.on, JSON.stringify(s));
      }
      if (k === 1) {   // and it ends: a page that was still for a while, or a card that never stops growing, doesn't pull anyone back
        if (w === "windia") { await later(21000); s = await grow(); ok(w + ": after 20 still seconds the page doesn't move by itself any more", !s.on, JSON.stringify(s)); }
        else { for (let n = 0; n < 5; n++) { await later(14000); s = await grow(); if (n < 2) ok(w + ": the card keeps growing, " + 14 * (n + 1) + " more seconds: still held", s.on, JSON.stringify(s)); } ok(w + ": after a minute the page doesn't move by itself any more", !s.on, JSON.stringify(s)); }
      }
      if (k === 2) {   // someone who scrolls away stays where they went, also when the card changes height
        await p.mouse.move(PHONE ? 190 : 700, 500); await p.keyboard.press("Shift");
        await p.evaluate(() => { let e = document.querySelector("#side .li.linkhit"); while (e && !(e.scrollTop > 0)) e = e.parentElement; if (e) e.scrollTop = 0; else scrollTo(0, 0); const d = document.createElement("div"); d.style.height = "40px"; document.getElementById("ip").appendChild(d); });
        await p.waitForTimeout(1500); s = await where(p); ok(w + ": a visitor who scrolls away is left alone", !s.on, JSON.stringify(s));
      }
      await c.close();
    }
  }
  ok("equipment links were tried", tried >= 3, String(tried));
  let { c, p } = await open("https://maplefm.gg/c/blue-chaos-robe?w=zenith&ref=dc-digest-zenith");
  await p.waitForFunction(() => /item=/.test(location.hash), null, { timeout: 90000 }).catch(() => null);
  const at = await p.evaluate(() => location.search + decodeURIComponent(location.hash));
  ok("a short link with no page opens the item, in its world", at === "?w=zenith#item=Blue Chaos Robe", at); await c.close();
  ({ c, p } = await open("https://maplefm.gg/earn#crew", 0, 0, PAYDAYS)); await p.waitForTimeout(1500);
  const crew = await p.evaluate(() => { const t = document.getElementById("tab-crew"); return { h: location.pathname + location.hash, on: !!t && (t.getAttribute("aria-selected") === "true" || t.classList.contains("on")) }; });
  ok("the bot's crew link opens the crew tab", crew.h === "/contribute.html#crew" && crew.on, JSON.stringify(crew)); await c.close();
  ({ c, p } = await open("https://maplefm.gg/earn?r=ABC234")); await p.waitForTimeout(1000);
  const inv = await p.evaluate(() => location.pathname + location.search + location.hash); ok("a crew invite keeps its code", inv === "/contribute.html?r=ABC234#earn", inv); await c.close();
  ok("no script errors", !errs.length, errs.slice(0, 3).join("; "));
  console.log(log.join("\n")); await b.close(); process.exit(log.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message); process.exit(1); });
