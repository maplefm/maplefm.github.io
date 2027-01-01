// Item pages by world (Nov 29 2026; every number since Dec 22 2026). A page is built from Windia's numbers and
// item/live.js turns it into the visitor's world, the one saved on the board (fm-world) or in ?w=. With Zenith picked:
// 1. no number of Windia's may be left on the page, whatever Zenith's price is like: sure, clean gear, unsure, asked
//    only, missing, slow to load or not loading at all;
// 2. Zenith's own numbers are there and named;
// 3. a Windia visitor's page is as it was built, with Windia's live numbers.
// Uses real built pages, so a new Windia number added to the template fails here too: the ones in this checkout, which
// are the pages live until the next build, and with ITEM_PAGES the ones this version's builder makes. Both matter: a line
// the builder added once took the place of the price line, and only the new pages kept Windia's "Sells for".
// 4. on a slow connection nothing of Windia's shows before the page's script has run.
// Run: ITEM_PAGES=<freshly built pages> NODE_PATH=$(npm root -g) node tests/item-world-ux.cjs [chromium|webkit]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const which = process.argv[2] || "chromium";
// The pages read the small prices-<world>.json and, when it can't be had, the big summary. By default only the big one
// answers here; with SMALL=1 only the small one does, holding just the fields tools/vault.py puts in it.
const SMALL = process.env.SMALL === "1";
const FIELDS = SMALL && /^PRICES = \(([^)]*)\)/m.exec(fs.readFileSync(path.join(R, "tools", "vault.py"), "utf8"))[1].match(/\w+/g).concat("flags");
const cut = (j) => !SMALL ? j : Object.assign({}, j, { rows: j.rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => FIELDS.includes(k)))) });
const priceFile = (url) => { const m = (SMALL ? /\/live\/data\/prices-(windia|zenith)\.json/ : /\/live\/data\/summary-(?:(zenith)-)?public\.json/).exec(url); return m ? m[1] || "windia" : ""; };
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + x)); if (!c) fails++; };

// the pages: one item with every plain part (List at, the answer sentence, the days, prices of other items) and one
// piece of gear
const FRESH = process.env.ITEM_PAGES;
const pick = (root, want) => { for (const d of fs.readdirSync(path.join(root, "item"))) { const file = path.join(root, "item", d, "index.html"); if (!fs.existsSync(file)) continue; const h = fs.readFileSync(file, "utf8"); if (want.every((w) => h.includes(w))) return { slug: d, html: h, set: root === R ? "" : ", new build", name: JSON.parse(/window\.FM_ITEM=("(?:[^"\\]|\\.)*")/.exec(h)[1]) }; } throw new Error("no built page in " + root + " has " + want.join(" + ")); };
const plain = (root) => pick(root, ["window.FM_ITEM", 'class="note v2p"', 'class="ans"', 'class="chg ', 'data-tab="History"', 'class="rel"', "NPC pays"]);
const gear = (root) => pick(root, ["window.FM_ITEM", "Typical clean", 'data-tab="History"', 'data-tab="Stats"']);
const PAGES = [R].concat(FRESH ? [FRESH] : []).flatMap((root) => [plain(root), gear(root)]);
const isPlain = (p) => PAGES.indexOf(p) % 2 === 0;
console.log("pages: " + PAGES.map((p) => p.name + p.set).join(", "));

// Zenith's numbers are ones no built page has
const row = (item, x) => Object.assign({ item, kind: "sale", typ: 7770777, lo: 6660666, hi: 8880888, salesN: 41, n: 63, conf: "watched", flags: [], basis: "sales", v2p: null }, x);
const Z = {
  "sure, with List at": [{ v2p: [7990799, 5550555] }, { big: "6.66M to 8.88M", note: "Sells for 7,770,777 · Watched", v2p: "List at 7.99M · Good buy under 5.55M", grid: "Sells for 7.77M|Sales seen 41|Listings seen 63" }],
  "sure, without List at": [{}, { big: "6.66M to 8.88M", note: "Typical 7,770,777 · Watched", v2p: "", grid: "Typical 7.77M|Sales seen 41|Listings seen 63" }],
  "clean gear": [{ equip: true, basis: "clean", v2p: [7990799, 5550555], best: 6110611 }, { big: "6.66M to 8.88MClean", note: "Typical clean 7,770,777 · Watched", v2p: "", grid: "Typical, clean 7.77M|Sales seen 41|Listings seen 63" + (SMALL ? "" : "|Cheapest ask now 6.11M") }],
  "a lead": [{ conf: "lead", v2p: [7990799, 5550555] }, { big: "6.66M to 8.88M", note: "No sure typical yet, the range is what was seen", v2p: "", grid: "Typical not sure yet|Sales seen 41|Listings seen 63" }],
  "asked only": [{ kind: "ask", salesN: 0, basis: "ask", conf: "lead" }, { big: "6.66M to 8.88M", note: "No sure typical yet, the range is what was seen", v2p: "", grid: "Typical not sure yet|Sales seen 0|Listings seen 63" }],
  "too few sales": [{ salesN: 2 }, { big: "6.66M to 8.88M", note: "No sure typical yet, the range is what was seen", v2p: "", grid: "Typical not sure yet|Sales seen 2|Listings seen 63" }],
  "flagged": [{ check: true }, { big: "6.66M to 8.88M", note: "No sure typical yet, the range is what was seen", v2p: "", grid: "Typical not sure yet|Sales seen 41|Listings seen 63" }],
  "no price": [null, { big: "No Zenith price yet", note: "It fills in as players scan Zenith.", v2p: "", grid: "" }],
  "not loading": ["500", { big: "Zenith's price didn't load", note: "Reload the page to try again, or open the live card.", v2p: "", grid: "" }],
  "still loading": ["hang", { big: "…", note: "Loading Zenith's price.", v2p: "", grid: "" }],
};

// every amount in the parts that are Windia's on the built page
const strip = (h) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ");
// a day is not a price: "December 29, 2026" on both sides read as a Windia number left behind
const undated = (t) => t.replace(/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.? \d{1,2}\b,?/g, " ");
const money = (t) => undated(t).match(/\d[\d,]*(?:\.\d+)?[KMB]?/g) || [];

(async () => {
  const b = await pw[which].launch();
  const open = async (page, world, how, zen, phone) => {
    const c = await b.newContext(phone ? pw.devices["iPhone 13"] : { viewport: { width: 1280, height: 900 } }), p = await c.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    if (how === "saved") await c.addInitScript((w) => { try { localStorage.setItem("fm-world", w); } catch (e) {} }, world);
    await c.route(/^https?:\/\//, (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === "maplefm.gg") {
        if (u.pathname === `/item/${page.slug}/`) return r.fulfill({ status: 200, contentType: "text/html", body: page.html });
        let f = u.pathname; if (f.endsWith("/")) f += "index.html"; const file = path.join(R, f);
        if (!file.startsWith(R) || !fs.existsSync(file)) return r.fulfill({ status: 204, body: "" });
        return r.fulfill({ status: 200, contentType: f.endsWith(".js") ? "application/javascript" : f.endsWith(".css") ? "text/css" : f.endsWith(".html") ? "text/html" : "application/octet-stream", body: fs.readFileSync(file) });
      }
      const f = /\/live\/data\/([^?]+)/.exec(r.request().url()), send = (j) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(j.rows ? cut(j) : j) });
      const wf = priceFile(r.request().url());
      if (wf === "windia") return send({ at: Date.now(), world: "Windia", rows: [row(page.name, { typ: 3330333, lo: 2220222, hi: 4440444, v2p: [3550355, 2110211] })] });
      if (wf === "zenith") {
        if (zen === "500") return r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, body: "" });
        if (zen === "hang") return;   // never answered
        return send({ at: Date.now(), world: "Zenith", rows: zen ? [row(page.name, zen)] : [] });
      }
      if (f && f[1] === "records-windia.json") return send({ [page.name]: { p: 9110911, q: 1, t: 1795983000 } });
      if (f && f[1] === "records-zenith.json") return send(zen && typeof zen === "object" ? { [page.name]: { p: 9330933, q: 1, t: 1795983000 } } : {});
      return r.fulfill({ status: 204, body: "" });
    });
    await p.goto(`https://maplefm.gg/item/${page.slug}/` + (how === "link" ? "?w=" + world.toLowerCase() : ""), { waitUntil: "domcontentloaded" });
    await p.waitForTimeout(700);
    const got = await p.evaluate(() => {
      const t = (q) => { const e = document.querySelector(q); return e && e.getClientRects().length ? e.textContent.replace(/\s+/g, " ").trim() : ""; }, lay = document.querySelector(".lay-item");
      return {
        title: document.title, sub: t(".head .sub"), big: t(".head .big"), chg: t(".head .chg"), note: t(".head .big ~ p.note:not(.v2p):not(.rec)"), v2p: t(".head .v2p"), rec: t(".rec"), upd: t("#upd"), sum: t(".head .sum"), cta: document.querySelector(".head .cta").getAttribute("href"),
        grid: [...document.querySelectorAll(".head .grid > div")].map((d) => d.firstElementChild.textContent + " " + d.lastElementChild.textContent).filter((x) => !/^(NPC pays|Cash Shop)/.test(x)).join("|"), npc: [...document.querySelectorAll(".head .grid > div")].map((d) => d.textContent).filter((x) => /^NPC pays/.test(x)).join(),
        // the parts that are the same in every world are left out of the search for Windia's numbers
        text: (() => { const k = lay.cloneNode(true); k.querySelectorAll('[data-tab="How to get"], [data-tab="Stats"]').forEach((e) => e.remove()); return k.innerHTML; })(),
        coin: [...document.querySelectorAll(".head .mz")].map((x) => x.textContent).filter((x) => !/^\d/.test(x)).join("|"), more: [...document.querySelectorAll('[data-tab="More"] h2')].map((x) => x.textContent).join("|"),
        tabs: [...document.querySelectorAll(".ptabs button")].map((x) => x.textContent), secs: [...document.querySelectorAll(".lay-item section[data-tab]")].map((x) => x.dataset.tab), cols: [...lay.children].filter((x) => x.classList.contains("col")).length + " " + lay.className, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    await c.close(); got.errs = errs; return got;
  };
  const built = (page) => { const t = /<div class="lay lay-item[\s\S]*?<p class="note" id="upd">/.exec(page.html)[0].replace(/<section class="blk" data-tab="(How to get|Stats)">[\s\S]*?<\/section>/g, ""); return t; };
  for (const page of PAGES) {
    const who = page.name + page.set;
    const same = new Set(money(page.name + " " + (/<p class="sub">.*?<\/p>/.exec(page.html) || [""])[0]));   // "Gloves Attack Scroll 60%" keeps its 60
    const kept = strip(built(page)).match(/(NPC pays|An NPC pays|Cash Shop) [\d.,KMB]+|(Best measured drop|Drops from)[^.]*(\.\d+[^.]*)?\./g) || []; kept.forEach((x) => money(x).forEach((m) => same.add(m)));
    const others = money((page.html.match(/<div class="rel">[\s\S]*?<\/div>/) || [""])[0].replace(/<a [\s\S]*?<\/a>/g, (a) => strip(a).replace(/ · [^·]*$/, ""))); others.forEach((m) => same.add(m));
    const windia = new Set(money(strip(built(page))).filter((m) => !same.has(m) && m.length > 1));
    ok(`${who}: the built page has Windia numbers to look for`, windia.size >= 5, [...windia].join(" "));
    for (const [kind, [zen, want]] of Object.entries(Z)) for (const how of kind === "a lead" || kind === "no price" ? ["saved", "link"] : ["saved"]) {
      const g = await open(page, "Zenith", how, zen, which === "webkit" || how === "link"), n = `${who}, Zenith ${how === "link" ? "in the address" : "saved"}, ${kind}`;
      const text = strip(g.text).replace(/20\d\d/g, ""), left = money(text).filter((m) => windia.has(m) && !/^(41|63|2|0)$/.test(m));
      ok(`${n}: none of Windia's numbers`, !left.length, left.join(" "));
      ok(`${n}: no other Windia words`, !/Windia/.test(text) && !g.chg && !/%/.test(g.big) && !/(sell for|Sells for \d.* to|sales seen so far|over the last)/.test(g.sum), text.slice(0, 300));
      ok(`${n}: Zenith named`, g.sub.includes("· Zenith ·") && /in Zenith · Club FM$/.test(g.title) && g.cta.startsWith("/?w=zenith#item="), JSON.stringify([g.sub, g.title, g.cta]));
      const note = g.note.replace(/ · how prices work$/, "");
      ok(`${n}: Zenith's own numbers`, g.big === want.big && note === want.note && g.v2p === want.v2p && g.grid === want.grid, JSON.stringify([g.big, note, g.v2p, g.grid]));
      ok(`${n}: what the page says last`, (zen === "500" || zen === "hang" ? /^See Windia's price$/ : /^Zenith prices, live as of .*\. See Windia's price$/).test(g.upd), g.upd);
      ok(`${n}: record line`, zen && typeof zen === "object" ? g.rec.startsWith("Zenith record sale: 9.33M") : !g.rec, g.rec);
      ok(`${n}: only parts that are the same in every world`, !g.secs.some((s) => /Zenith|Stacks|History|Grades/.test(s)) && g.tabs.every((t) => g.secs.includes(t)) && new RegExp("\\bn" + g.cols.split(" ")[0] + "\\b").test(g.cols), JSON.stringify([g.secs, g.tabs, g.cols]));
      ok(`${n}: a meso coin only beside an amount, and no "prices" over a list without them`, !g.coin && !/prices/.test(g.more), g.coin + " " + g.more);
      ok(`${n}: no script errors, nothing wider than the screen`, !g.errs.length && g.wide <= 0, g.errs.join("; ") + " " + g.wide);
    }
    for (const how of ["none", "saved", "link"]) {
      const g = await open(page, "Windia", how, null), n = `${who}, Windia ${how}`;
      const secs = [...page.html.matchAll(/<section class="blk[^"]*" data-tab="([^"]+)"/g)].map((m) => m[1]);
      ok(`${n}: every part still there`, g.secs.join() === secs.join() && g.sub.includes("· Windia ·"), g.secs.join() + " | " + secs.join());
      ok(`${n}: Windia's live numbers`, g.big.startsWith("2.22M to 4.44M") && g.grid.includes("3.33M") && g.note.includes("3,330,333") && (!isPlain(page) || g.v2p === "List at 3.55M · Good buy under 2.11M"), JSON.stringify([g.big, g.grid, g.note, g.v2p]));
      ok(`${n}: record and time`, g.rec.startsWith("Record sale: 9.11M") && /^Live as of/.test(g.upd) && g.cta.startsWith("/#item="), JSON.stringify([g.rec, g.upd, g.cta]));
      ok(`${n}: no script errors`, !g.errs.length, g.errs.join("; "));
    }
  }
  // the ways in and out: from Zenith's page to Windia's by its link, and the world picked on the board while a page is
  // open (in another tab, or before pressing Back, when the browser shows the page it kept)
  for (const PLAIN of PAGES.filter(isPlain)) {
    const c = await b.newContext({ viewport: { width: 1280, height: 900 } }), serve = (r) => {
      const u = new URL(r.request().url()); if (u.pathname === `/item/${PLAIN.slug}/`) return r.fulfill({ status: 200, contentType: "text/html", body: PLAIN.html });
      const f = path.join(R, u.pathname.endsWith("/") ? u.pathname + "index.html" : u.pathname);
      if (priceFile(u.href)) return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ at: Date.now(), rows: [row(PLAIN.name, /zenith/.test(u.pathname) ? {} : { typ: 3330333, lo: 2220222, hi: 4440444 })] }) });
      return u.hostname === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: f.endsWith(".js") ? "application/javascript" : f.endsWith(".css") ? "text/css" : "text/html", body: fs.readFileSync(f) }) : r.fulfill({ status: 204, body: "" });
    };
    await c.route(/^https?:\/\//, serve);
    const p = await c.newPage(), url = `https://maplefm.gg/item/${PLAIN.slug}/`, big = async (q) => { await (q || p).waitForTimeout(900); return ((await (q || p).textContent(".head .sub")) + " " + (await (q || p).textContent("#rng").catch(() => ""))).replace(/\s+/g, " "); };
    await p.goto(url); let t = await big(); ok("no world picked: Windia" + PLAIN.set, /Windia.*2\.22M/.test(t), t);
    const p2 = await c.newPage(); await p2.goto(url + "?w=windia"); await big(p2);
    await p2.evaluate(() => localStorage.setItem("fm-world", "Zenith"));
    t = await big(); ok("Zenith picked in another tab: this page follows" + PLAIN.set, /Zenith.*6\.66M/.test(t), t);
    t = await big(p2); ok("a page opened with ?w= keeps the world in its address" + PLAIN.set, /Windia.*2\.22M/.test(t), t);
    await p.click("#upd a"); t = await big(); ok("See Windia's price opens Windia's page, not the card popup" + PLAIN.set, /\?w=windia/.test(p.url()) && !/open=/.test(p.url()) && /Windia.*2\.22M/.test(t), p.url() + " " + t);
    await p.goto(url); await big();
    await p.evaluate(() => { localStorage.setItem("fm-world", "Windia"); dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
    t = await big(); ok("Windia picked before pressing Back: the kept page follows" + PLAIN.set, /Windia.*2\.22M/.test(t), t);
    await c.close();
  }
  // a slow connection: the page is drawn before item/live.js arrives. A Zenith visitor sees the name and "Loading", never
  // Windia's numbers, not even for a moment; a Windia visitor sees the page at once. Needs freshly built pages (the
  // smoke job's "Page builders" step makes them), since this is in the page itself.
  if (!FRESH) console.log("skip  slow connection: set ITEM_PAGES to freshly built pages");
  else for (const pg of PAGES.filter((x) => x.set)) for (const [world, how] of [["Zenith", "saved"], ["Zenith", "link"], ["Windia", "saved"], ["Windia", ""]]) for (const fail of [false, true]) {
    const html = pg.html, n = `slow connection, ${pg.name}, ${world} (${how || "nothing picked"}), page script ${fail ? "never arrives" : "late"}`;
    const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage();
    if (how === "saved") await c.addInitScript((w) => { try { localStorage.setItem("fm-world", w); } catch (e) {} }, world);
    await c.route(/^https?:\/\//, async (r) => {
      const u = new URL(r.request().url()), f = path.join(R, u.pathname);
      if (u.pathname === `/item/${pg.slug}/`) return r.fulfill({ status: 200, contentType: "text/html", body: html });
      if (priceFile(u.href)) return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ at: Date.now(), rows: [row(pg.name, /zenith/.test(u.pathname) ? {} : { typ: 3330333, lo: 2220222, hi: 4440444 })] }) });
      if (u.pathname === "/item/live.js") { await new Promise((y) => setTimeout(y, 1500)); if (fail) return r.abort().catch(() => {}); }
      return u.hostname === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: f.endsWith(".js") ? "application/javascript" : "text/css", body: fs.readFileSync(f) }).catch(() => {}) : r.fulfill({ status: 204, body: "" });
    });
    p.goto(`https://maplefm.gg/item/${pg.slug}/` + (how === "link" ? "?w=" + world.toLowerCase() : "")).catch(() => {});
    await p.waitForSelector(".lay-item", { state: "attached" }); await p.waitForTimeout(500);
    const see = () => p.evaluate(() => ({ t: document.querySelector("main .card").innerText.replace(/\s+/g, " "), title: document.title })), early = await see(); await p.waitForTimeout(2200); const late = await see();
    const nums = money(early.t.replace(pg.name, ""));
    if (world === "Zenith") {
      ok(n + ": no number and no Windia before it", !nums.length && !/Windia/.test(early.t + early.title) && /Loading Zenith's price\./.test(early.t), early.t + " | " + early.title);
      if (fail) ok(n + ": says it didn't load, still no number", /Zenith's price didn't load\. Reload the page/.test(late.t) && !money(late.t.replace(pg.name, "")).length, late.t.slice(0, 200));
      else ok(n + ": then Zenith's price, and all of the page", /6\.66M to 8\.88M/.test(late.t) && !/Loading Zenith/.test(late.t) && !(await p.$("#owl")) && await p.evaluate(() => [...document.querySelectorAll(".lay-item section, .lay-item section *")].every((e) => getComputedStyle(e).visibility === "visible")), late.t.slice(0, 200));
    } else ok(n + ": the page is there at once", nums.length > 3 && /Windia/.test(early.t) && !/Loading/.test(early.t), early.t.slice(0, 200));
    await c.close();
  }
  await b.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})();
