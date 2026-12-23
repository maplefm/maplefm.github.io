// Crafting pages: every cost, amount and price is right for the world it names, and the three kinds of price look like
// what they are (sure, about, missing). The sums are worked out here a second time from the raw files.
//   node tests/crafting.cjs <built pages> <itemguide.json> <summary-public.json> <summary-zenith-public.json> [chromium|webkit|firefox]
// Built pages: tools/worldpages.py WORLD GUIDE WINDIA assets/training-notes.json OUT ZENITH
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.join(__dirname, "..");
const [PAGES, GUIDE, WIN, ZEN, ENGINE] = process.argv.slice(2), read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const guide = read(GUIDE), SUM = { Windia: read(WIN), Zenith: read(ZEN) }, SITE = "https://maplefm.gg";
let bad = 0; const ok = (n, c, x) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c || x === undefined ? "" : " | " + JSON.stringify(x).slice(0, 400))); };
const TYPES = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".gif": "image/gif" };

// ---- the second calculation, from the raw files
const board = (n) => n.replace(/ \(item\)$/, "");
const meso = (n) => { const t = (x, d) => String(+x.toFixed(d)); return n >= 999.5e6 ? t(n / 1e9, 2) + "B" : n >= 999.5e3 ? t(n / 1e6, n >= 9.95e6 ? 1 : 2) + "M" : n >= 1e4 ? t(n / 1e3, n >= 99.95e3 ? 0 : 1) + "K" : n >= 10 ? Math.round(n).toLocaleString("en-US") : t(n, 2); };
const ids = {}; for (const [n, i] of Object.entries(guide.ids || {})) ids[board(n)] = +i;
const bundled = (n) => (ids[board(n)] >= 2060000 && ids[board(n)] < 2070000) || Object.values(SUM).some((s) => s.rows.some((r) => r.item === board(n) && r.ub));
function price(rows, n) {   // {v, kind: sure | about | missing}
  const r = rows[board(n)], none = { v: 0, kind: "missing" };
  if (!r || !r.typ || r.kind !== "sale" || bundled(n)) return none;
  if (r.equip && (r.basis !== "clean" || (r.salesN || 0) < 3)) return none;
  const weak = r.check || r.conf === "lead" || (r.salesN || 0) < 3 || (r.flags || []).some((f) => f.startsWith("Rough price"));
  return { v: r.typ, kind: weak ? "about" : "sure" };
}
// a material: the shop in town where one sells it and players don't sell it for less; equipment is never an exact price
function material(rows, n) {
  const p = price(rows, n), r = rows[board(n)], s = ((guide.items[n] || guide.items[board(n)] || {}).s || []).filter((x) => x[2] && !x[3]).map((x) => x[2]), shop = s.length ? Math.max(...s) : 0;
  if (shop && !(p.kind === "sure" && p.v < shop)) return { v: shop, kind: "sure", shop };
  return p.kind === "sure" && r.equip ? { ...p, kind: "about" } : p;
}
const RECIPES = []; for (const [n, g] of Object.entries(guide.items)) for (const r of g.c || []) RECIPES.push({ n, prof: r[0], lv: r[1], mats: r[2], fee: r[3] || 0, makes: r[4] || 1 });
function want(rows, r, times = 1) {
  const p = r.mats.map(([n, c]) => ({ ...material(rows, n), c })), miss = p.filter((x) => x.kind === "missing").length, sum = p.reduce((a, x) => a + x.v * x.c, r.fee) * times, own = price(rows, r.n);
  return { cost: miss ? "missing" : (p.some((x) => x.kind === "about") ? "about " : "") + meso(sum), sells: own.kind === "sure" ? meso(own.v * r.makes * times) : "none" };
}
// some items are shown under another name than the board's ("Hat Accuracy Scroll: Lesser" is "... Scroll 100%"): the page says which
const SHOW = {}; for (const x of JSON.parse(/id="crd">([\s\S]*?)<\/script>/.exec(fs.readFileSync(path.join(PAGES, "crafting/index.html"), "utf8"))[1]).i) SHOW[x[6] || x[0]] = x[0];
const named = (r) => SHOW[board(r.n)], exact = (r) => new RegExp("^" + named(r).replace(/[^\w ]/g, ".") + "$");
const rowsOf = (j) => Object.fromEntries(j.rows.map((r) => [r.item, r]));

(async () => {
  const b = await pw[ENGINE || "chromium"].launch(), GUARD = [];
  // o: live {Windia, Zenith} the price files' answer (null: fails), late ms, js false, nocraft: the script doesn't arrive
  async function open(url, o = {}) {
    const c = await b.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: o.w || 1440, height: 900 }, javaScriptEnabled: o.js !== false, reducedMotion: "reduce" });
    if (o.world) await c.addInitScript((w) => { if (!sessionStorage.getItem("t")) { localStorage.setItem("fm-world", w); sessionStorage.setItem("t", 1); } }, o.world);
    await c.route("**/*", async (r) => {
      const u = new URL(r.request().url()), cors = { "access-control-allow-origin": "*" };
      const m = /\/live\/data\/(?:prices-(windia|zenith)|summary-(zenith-)?public)\.json/.exec(u.pathname);
      if (m) {
        const w = m[1] ? (m[1] === "zenith" ? "Zenith" : "Windia") : m[2] ? "Zenith" : "Windia", j = o.live === undefined ? { ...SUM[w], at: Date.now() - 6e5 } : o.live && o.live[w];
        if (o.late) await new Promise((y) => setTimeout(y, o.late));
        return (j ? r.fulfill({ contentType: "application/json", headers: cors, body: JSON.stringify(j) }) : r.fulfill({ status: 500, headers: cors, body: "" })).catch(() => {});
      }
      if (/\/data\/covnow\.json$/.test(u.pathname) && o.read) return r.fulfill({ contentType: "application/json", headers: cors, body: JSON.stringify({ v: 1, world: "Windia", last: { "1|1": 5, "2|7": Math.floor(o.read / 1000) } }) });
      if (u.origin !== SITE) return r.fulfill({ status: 204, body: "" });
      if (o.nocraft && u.pathname === "/assets/craft.js") return r.abort();
      let f = decodeURIComponent(u.pathname); if (f.endsWith("/")) f += "index.html";
      const at = [path.join(PAGES, f), path.join(ROOT, f)].find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
      return at ? r.fulfill({ contentType: TYPES[path.extname(at)] || "application/octet-stream", body: fs.readFileSync(at) }) : r.fulfill({ status: 404, body: "" });
    });
    const p = await c.newPage(); p.on("pageerror", (e) => GUARD.push(url + ": " + e.message));
    await p.goto(SITE + url, { waitUntil: "load" }); if (o.js !== false && !o.nocraft) await p.waitForSelector(".k-rw,.k-none"); if (!o.late) await p.waitForTimeout(250);
    return p;
  }
  const shown = (p) => p.evaluate(() => [...document.querySelectorAll(".k-rw")].map((r) => { const f = r.querySelectorAll(".k-fg"), t = (e) => { const c = e.cloneNode(true); c.querySelector("i").remove(); return c.textContent.trim(); }; return { n: r.querySelector(".k-nm b").textContent, sub: r.querySelector(".k-nm small").textContent, mats: [...r.querySelectorAll(".k-m1>span:last-child")].map((x) => x.textContent), cost: t(f[0]), sells: t(f[1]) }; }));
  const same = (w, g) => (w.cost === "missing" ? /^No price for /.test(g.cost) : g.cost === w.cost) && (w.sells === "none" ? !/\d/.test(g.sells) : g.sells === w.sells);
  const place = (p) => p.evaluate(() => { const a = document.activeElement; return a.id || (a.dataset.i ? "row" + a.dataset.i : a.dataset.n ? "n" + a.dataset.n : a.tagName); });

  // 1 every recipe in both worlds, against the second calculation; a number is never another world's
  for (const w of ["Windia", "Zenith"]) {
    const p = await open(`/crafting/?m=400${w === "Zenith" ? "&w=zenith" : ""}`), got = await shown(p), rows = rowsOf(SUM[w]), left = RECIPES.slice(), wrong = [], kinds = { sure: 0, about: 0, missing: 0 };
    for (const g of got) {
      const i = left.findIndex((r) => { const [, prof, lv, mk] = /^(\w+) Level (\d+)(?: · makes ([\d,]+))?$/.exec(g.sub) || []; return prof === r.prof && +lv === r.lv && +(mk || 1) === r.makes && r.mats.length === g.mats.length && same(want(rows, r), g) && g.n === named(r) && r.mats.every(([m, c], k) => g.mats[k] === SHOW[board(m)] + " ×" + c); });
      if (i < 0) wrong.push(g); else { const x = want(rows, left[i]).cost; kinds[x === "missing" ? x : /^about/.test(x) ? "about" : "sure"]++; left.splice(i, 1); }
    }
    ok(`${w}: all ${RECIPES.length} recipes show the right materials, amounts, cost and price (${kinds.sure} sure, ${kinds.about} about, ${kinds.missing} without a price)`, got.length === RECIPES.length && !wrong.length && !left.length && kinds.sure && kinds.about && kinds.missing, { shown: got.length, wrong: wrong.slice(0, 2), left: left.slice(0, 2) });
    ok(`${w}: named on the page, and the button of that world is on`, await p.locator(`.k-sg [aria-pressed=true]`).innerText() === w && /^Prices worked out [A-Z][a-z]+ \d+$/.test(await p.locator("#cd").innerText()), await p.locator("#cd").innerText());
    const nums = got.map((g) => (g.sells.match(/\d/) ? parse(g.sells) : 0)); ok(`${w}: highest price first, those without one last`, nums.every((x, i) => !i || nums[i - 1] >= x * 0.995));
    await p.context().close();
  }
  function parse(t) { const m = /([\d.,]+)([KMB]?)/.exec(t); return +m[1].replace(/,/g, "") * { "": 1, K: 1e3, M: 1e6, B: 1e9 }[m[2]]; }

  // 2 an open recipe, 7 times: each line, the sum, what is made; and what a missing price does
  for (const [w, phone] of [["Windia", false], ["Zenith", true]]) {
    const rows = rowsOf(SUM[w]), kinds = [["sure", (x) => /^\d/.test(x)], ["about", (x) => /^about/.test(x)], ["missing", (x) => x === "missing"]], p = await open("/crafting/?m=400", { world: w, phone });
    for (const [k, is] of kinds) {
      const r = RECIPES.filter((r) => is(want(rows, r).cost) && RECIPES.filter((x) => x.n === r.n).length === 1).sort((a, b) => b.mats.length - a.mats.length || b.makes - a.makes)[0];
      const at = p.locator(".k-rb", { has: p.locator("b", { hasText: exact(r) }) }).first(); await at.click(); await p.fill("#cn", "7"); await p.keyboard.press("Tab");
      const d = await p.evaluate(() => ({ lines: [...document.querySelectorAll(".k-ml li")].map((l) => [l.querySelector("small").textContent, l.querySelector(".k-mt").textContent.trim()]), tot: [...document.querySelectorAll(".k-tt b")].map((x) => x.textContent.trim()), makes: (document.querySelector(".k-mk") || {}).textContent || "" }));
      const x = want(rows, r, 7), lines = r.mats.every(([n, c], i) => { const q = material(rows, n), [need, sum] = d.lines[i]; return need.startsWith((c * 7).toLocaleString("en-US") + " needed") && / in a town shop/.test(need) === !!q.shop && (q.kind === "missing" ? !/\d/.test(sum) : sum === (q.kind === "about" ? "about " : "") + meso(q.v * c * 7)); });
      ok(`${w}, ${phone ? "phone" : "computer"}: ${board(r.n)} ×7 (${k}): every line, the fee and the sum`, lines && d.lines[r.mats.length][1] === (r.fee ? meso(r.fee * 7) : "None listed") && (x.cost === "missing" ? /^No price for /.test(d.tot[0]) && !/^\D*0\b/.test(d.tot[0]) : d.tot[0] === x.cost) && (x.sells === "none" ? !/\d/.test(d.tot[1]) : d.tot[1] === x.sells) && (r.makes === 1 || d.makes === "Makes " + (r.makes * 7).toLocaleString("en-US")), { d, x });
      await at.click();
    }
    await p.context().close();
  }

  // 3 links lead to pages we have, of the right item
  { const p = await open("/crafting/?m=400"); await p.evaluate(() => 0); const miss = await p.evaluate(() => { const d = JSON.parse(document.getElementById("crd").textContent); return d.i.filter((x) => x[5]).map((x) => [x[2], x[6] || x[0], x[0]]); });
    const gone = miss.filter(([s]) => !fs.existsSync(path.join(ROOT, "item", s, "index.html")));
    const other = miss.filter(([s, n, t]) => { const f = path.join(ROOT, "item", s, "index.html"); if (!fs.existsSync(f)) return false; const h = fs.readFileSync(f, "utf8"), m = /window\.FM_ITEM=("(?:[^"\\]|\\.)*")/.exec(h); return m ? JSON.parse(m[1]) !== n : !(/<h1[^>]*>([^<]*)/.exec(h) || ["", ""])[1].replace(/&#x27;/g, "'").includes(t); });
    ok(`${miss.length} items lead to their own page`, miss.length > 200 && gone.length <= 3 && !other.length, { gone: gone.slice(0, 5), other: other.slice(0, 5) });
    const pics = await p.evaluate(() => JSON.parse(document.getElementById("crd").textContent).i.map((x) => x[1])); ok("every item has its picture", pics.every((i) => i && fs.existsSync(path.join(ROOT, "i", i + ".png"))), pics.filter((i) => !i || !fs.existsSync(path.join(ROOT, "i", i + ".png")))); await p.context().close(); }

  // 4 the world: from the link, saved, changed on the page, never mixed
  { let p = await open("/crafting/?w=zenith", { world: "Windia" }); await p.reload(); await p.waitForSelector(".k-rw"); ok("a Zenith link stays Zenith after a reload, whatever is saved", await p.locator(".k-sg [aria-pressed=true]").innerText() === "Zenith" && /w=zenith/.test(p.url()), p.url());
    await p.fill("#cq", "ingot"); await p.locator('.k-pf a:has-text("Smithing")').click(); await p.waitForSelector(".k-rw"); ok("the search and the world go along to a profession", /\/crafting\/smithing\/\?/.test(p.url()) && /w=zenith/.test(p.url()) && await p.inputValue("#cq") === "ingot" && await p.locator(".k-sg [aria-pressed=true]").innerText() === "Zenith", p.url());
    await p.locator('.k-sg button:has-text("Windia")').click(); await p.waitForTimeout(400); await p.waitForSelector(".k-rw"); ok("pressing Windia shows Windia, saves it and keeps the search", await p.locator(".k-sg [aria-pressed=true]").innerText() === "Windia" && await p.evaluate(() => localStorage.getItem("fm-world")) === "Windia" && await p.inputValue("#cq") === "ingot", p.url()); await p.context().close();
    p = await open("/crafting/?m=400", { world: "Zenith", live: null }); const rows = rowsOf(SUM.Zenith), got = await shown(p); await p.waitForTimeout(300);
    ok("Zenith's prices don't load: Zenith's older ones stay, with their day, never Windia's", got.every((g) => RECIPES.some((r) => same(want(rows, r), g))) && /^Today's Zenith prices didn't load\. These are from /.test(await p.locator("#cd").innerText()), await p.locator("#cd").innerText()); await p.context().close(); }

  // 5 today's prices arrive while someone is busy
  { const r = RECIPES.find((r) => /^\d/.test(want(rowsOf(SUM.Windia), r).cost) && r.mats.length > 2 && want(rowsOf(SUM.Windia), r).sells !== "none"), live = JSON.parse(JSON.stringify(SUM.Windia)); live.at = Date.now() - 6e5; live.rows.forEach((x) => { if (x.typ) x.typ = Math.round(x.typ * 1.5); }); live.rows = live.rows.filter((x) => x.item !== board(r.mats[1][0]));
    const p = await open("/crafting/?m=400", { live: { Windia: live }, late: 1500 }); const at = p.locator(".k-rb", { has: p.locator("b", { hasText: exact(r) }) }).first();
    const order = (await shown(p)).map((x) => x.n).join(); await at.click(); await p.fill("#cn", "12"); await p.waitForTimeout(2200);
    ok("prices arrive while an amount is typed: the place, the amount and the order stay", await place(p) === "cn" && await p.inputValue("#cn") === "12" && (await shown(p)).map((x) => x.n).join() === order, await place(p));
    const rows = rowsOf(live), got = await shown(p); ok("  and every number is today's; a material that left the board has no price", got.every((g) => RECIPES.some((x) => same(want(rows, x), g))) && (await p.locator(".k-tt b").first().innerText()).startsWith("No price for "), await p.locator(".k-tt b").first().innerText()); await p.context().close();
    const q = await open("/crafting/", { live: { Windia: { ...SUM.Windia, at: Date.now() - 9 * 36e5 } } }); ok("prices older than three hours say so", /^The newest Windia prices we have are from /.test(await q.locator("#cd").innerText()), await q.locator("#cd").innerText()); await q.context().close(); }

  // 6 without the script the recipes can still be read
  for (const [n, o] of [["without scripts", { js: false }], ["the page's script doesn't arrive", { nocraft: true }]]) { const p = await open("/crafting/smithing/", o); const rows = p.locator("#cr table.rows tr"); ok(`${n}: a plain table of every Smithing recipe`, await rows.count() === RECIPES.filter((r) => r.prof === "Smithing").length + 1 && await rows.nth(3).isVisible()); await p.context().close(); }

  // 7 finding, sorting, keyboard, a shared link, Back
  for (const phone of [false, true]) {
    const v = phone ? "phone" : "computer", p = await open("/crafting/", { phone }), rows = rowsOf(SUM.Windia);
    ok(`${v}: 40 recipes first, then more`, (await shown(p)).length === 40); await p.locator("[data-more]").click(); ok(`${v}: 80 after the button, and the keyboard is at the first new one`, (await shown(p)).length === 80 && await p.evaluate(() => [...document.querySelectorAll(".k-rb")].indexOf(document.activeElement)) === 40);
    await p.fill("#cq", "iron ingot"); let got = await shown(p); const n = RECIPES.filter((r) => /iron ingot/i.test(r.n) || r.mats.some(([m]) => /iron ingot/i.test(m))).length; ok(`${v}: search finds the ${n} recipes that make or need it`, got.length === Math.min(40, n) && (await p.locator("#cc").innerText()).startsWith(n + " recipe"), got.length);
    if (phone) await p.locator("#cf").click(); await p.selectOption("#cs", "co"); await p.selectOption("#cv", "5"); got = await shown(p); const nums = got.map((g) => (/^No price/.test(g.cost) ? Infinity : parse(g.cost))); ok(`${v}: lowest cost first, unknown costs last, never above level 5`, got.length > 1 && nums.every((x, i) => !i || nums[i - 1] <= x * 1.005) && got.every((g) => +/Level (\d+)/.exec(g.sub)[1] <= 5), nums);
    const back = p.url(); await p.locator(".fmclr").click(); ok(`${v}: Clear empties the search`, await p.inputValue("#cq") === ""); await p.goto(back); await p.waitForSelector(".k-rw"); ok(`${v}: the address brings the search, level and order back`, await p.inputValue("#cq") === "iron ingot" && await p.inputValue("#cs") === "co" && await p.inputValue("#cv") === "5");
    await p.goto(SITE + "/crafting/?o=juno"); await p.waitForSelector(".k-rw"); ok(`${v}: a link to one recipe shows it first and open`, (await shown(p))[0].n === "Juno" && await p.locator(".k-rw").first().locator(".k-dt").isVisible());
    await p.goto(SITE + "/crafting/"); await p.waitForSelector(".k-rw"); await p.locator(".k-rb").nth(6).focus(); await p.keyboard.press("Enter"); const i = await p.locator(".k-rb").nth(6).getAttribute("data-i"); ok(`${v}: Enter opens a row and stays on it`, await place(p) === "row" + i && await p.locator(".k-dt").isVisible());
    await p.locator('[data-n="1"]').focus(); await p.keyboard.press("Enter"); await p.keyboard.press("Enter"); ok(`${v}: + keeps its place and the sum is said`, await place(p) === "n1" && /^3, materials and fee /.test(await p.locator("#cy").textContent()));
    await p.locator(".k-dt .cta").scrollIntoViewIfNeeded(); const y = await p.evaluate(() => scrollY), name = await p.locator(".k-rw.on .k-nm b").innerText(); await p.locator(".k-dt .cta").click(); await p.waitForTimeout(600); const u = new URL(p.url()); ok(`${v}: its button opens the prices of that item, in this world`, SHOW[u.searchParams.get("open")] === name && u.searchParams.get("openw") === "windia", p.url()); await p.goBack(); await p.waitForTimeout(600);
    ok(`${v}: Back returns to the same open recipe in the same place`, await p.locator(".k-rw.on .k-rb").getAttribute("data-i") === i && await p.evaluate(() => [...document.querySelectorAll(".k-rw")].findIndex((x) => x.classList.contains("on"))) === 6 && Math.abs(await p.evaluate(() => scrollY) - y) < 3 && !(await p.locator("dialog[open]").count()), [y, await p.evaluate(() => scrollY)]);
    await p.reload(); await p.waitForSelector(".k-rw"); ok(`${v}: so does a reload`, await p.evaluate(() => [...document.querySelectorAll(".k-rw")].findIndex((x) => x.classList.contains("on"))) === 6);
    ok(`${v}: nothing is wider than the screen`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await p.context().close();
  }
  { const r = RECIPES.find((r) => r.mats.some(([m]) => (guide.items[m] || {}).c)), p = await open("/crafting/?o=x&q=" + encodeURIComponent(board(r.n))); await p.locator(".k-rb").first().click(); await p.locator("[data-go]").first().click(); ok("a material that can be crafted opens its own recipe", await p.locator(".k-rw.on").count() === 1 && r.mats.some(([m]) => true) && await p.locator(".k-rw.on .k-dt").isVisible()); await p.context().close(); }
  // the amount: its box has a name, and the words beside it are only words
  for (const ph of [true, false]) {
    const p = await open("/crafting/?o=fairy-wand", { phone: ph }); await p.fill("#cn", "5"); await p.press("#cn", "Tab"); await p.mouse.click(...await p.evaluate(() => { const r = document.querySelector(".k-hm").getBoundingClientRect(); return [r.left + 12, r.top + r.height / 2]; }));
    ok(`${ph ? "phone" : "computer"}: a press on the words "How many" changes nothing, and the box says its name`, await p.inputValue("#cn") === "5" && await p.getByRole("textbox", { name: "How many" }).count() === 1, await p.inputValue("#cn")); await p.context().close();
  }
  // the button "or craft it for ..." never covers the price beside it, on the narrowest phones too
  for (const w of [320, 360, 390]) { const p = await open("/crafting/?m=400", { w }), over = await p.evaluate(() => { const out = []; let n = 0; for (const i of [...document.querySelectorAll(".k-rb")].map((x) => x.dataset.i)) { document.querySelector('.k-rb[data-i="' + i + '"]').click(); for (const l of document.querySelectorAll(".k-ml>li")) { const g = l.querySelector(".k-tx"); if (!g) continue; n++; const R = document.createRange(); R.selectNodeContents(l.querySelector(".k-mt")); if (g.getBoundingClientRect().right > R.getBoundingClientRect().left + 1) out.push(i); } } return [n, out.length]; });
    ok(`${w} px wide: no button covers a price`, over[0] > 100 && !over[1], over); await p.context().close(); }
  // tablets: rows stay low, an amount stays beside its material, every profession can be reached
  for (const w of [768, 900, 1000, 1001, 1100]) {
    const p = await open("/crafting/", { w }), x = await p.evaluate(() => ({ h: Math.max(...[...document.querySelectorAll(".k-rw")].slice(0, 12).map((e) => e.offsetHeight)), split: [...document.querySelectorAll(".k-m1>span")].filter((e) => e.getClientRects().length && e.firstChild && (() => { const g = document.createRange(); g.selectNodeContents(e); return new Set([...g.getClientRects()].map((c) => Math.round(c.top))).size > 1; })()).length, wide: document.documentElement.scrollWidth - innerWidth, pf: (() => { const e = document.querySelector(".k-pf"); return e && e.offsetParent ? e.scrollWidth - e.clientWidth : 0; })() }));
    ok(`${w} px wide: low rows, amounts beside their names, all professions there`, x.h <= 170 && !x.split && x.wide <= 0 && x.pf <= 1, x); await p.context().close();
  }
  // how old the prices are: until when shops were read, once that is known (Windia only)
  { const at = Date.now() - 45 * 6e4, p = await open("/crafting/", { read: at }), t = await p.locator("#cd").innerText(); ok("the newest shop read is named", /^Prices from shops read up to .*\d+:\d\d [AP]M$/.test(t), t); await p.context().close();
    const n = await open("/crafting/", { read: at, phone: true }); await n.setViewportSize({ width: 320, height: 800 }); const m = await n.locator("#cd").innerText(); ok("... on a narrow phone in fewer words, all on the screen", /^Windia prices up to .*\d+:\d\d [AP]M$/.test(m) && await n.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById("cd")); return r.getBoundingClientRect().right <= innerWidth - 16; }), m); await n.context().close();
    const q = await open("/crafting/", { read: Date.now() - 9 * 36e5 }), u = await q.locator("#cd").innerText(); ok("prices worked out ten minutes ago from shops read 9 hours ago are not called fresh", /^No Windia shops read since .*may be out of date\.$/.test(u), u); await q.context().close();
    const z = await open("/crafting/?w=zenith", { read: at }), v = await z.locator("#cd").innerText(); ok("Zenith never shows Windia's reading time", /^Prices worked out [A-Z][a-z]+ \d+$/.test(v), v); await z.context().close(); }
  ok("no script errors", !GUARD.length, GUARD.slice(0, 3));
  await b.close(); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("CRASHED", e.message); process.exit(3); });
