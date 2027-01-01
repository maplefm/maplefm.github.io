// The search box (Dec 23 2026):
//   - while there is something in it, the word Clear stands at its end: one press empties it, the whole list is back and
//     the box is ready for the next word. No typed letter runs under it, and no second clear from the browser beside it
//   - in Best deals and Mega Deals the words shorten the deals themselves: no list of items covers them, Enter and an
//     opened deal stay in Deals, and one press shows every price for the same words
//   - Clear works with a phone's keyboard open and from a keyboard alone; world and filters stay as they were
// Recorded market, a made-up member and made-up deals.
//
// Run: NODE_PATH=$(npm root -g) node tests/search-box.cjs [size,size]     ENGINE=webkit|firefox   ROOT=<checkout>
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.resolve(process.env.ROOT || path.join(__dirname, "..")), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const SIZES = { small: [320, 568], phone: [390, 664], side: [844, 390], wide: [669, 835], desk: [1366, 768] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
let bad = 0, n = 0; const ok = (s, t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + s + ": " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note).slice(0, 400))); };

async function open(b, s) {
  const [w, h] = SIZES[s], touch = s !== "desk", c = await b.newContext(Object.assign({ viewport: { width: w, height: h }, hasTouch: touch, serviceWorkers: "block" }, ENG === "firefox" ? {} : { isMobile: touch }));
  c.deals = [];
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c, {});
  await c.route(/\/data\/(live\.)?(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }));
  await c.route(/\/live\/data\/icons\/index\.json/, (r) => J(r, []));
  await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, (r) => J(r, { world: "Windia", deals: c.deals }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/fast\?club=1&world=zenith/, (r) => r.fulfill({ status: 404, headers: cors, body: "" }));   // not in the recording: Zenith's board is
  await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { settings: {}, updated: 0 }));
  await c.route(/^https:\/\/([a-z.]*\.)?classicrank\.com\//, (r) => J(r, { data: [] }));
  await c.route(/^https:\/\/maplefm\.gg\/data\/(sitesearch\.json|fmrooms\.json|fmmini\/)/, (r) => { const f = path.join(ROOT, new URL(r.request().url()).pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)], body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await c.addInitScript(() => { try { localStorage.setItem("fm-nudge", JSON.stringify({ off: 1 })); } catch (e) {} });   // the one tip per visit floats where a sideways phone has its search
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr"), null, { timeout: 60000 }); await p.waitForTimeout(400);
  c.deals = await p.evaluate(() => { const at = Math.floor(Date.now() / 1000), out = []; for (const i of fmD().list) { if (i.equip || !i.typ || !i.buy || out.length > 23) continue; const x = i.buy.find((l) => l.c && /^FM\d/.test(l.r || "") && l.s); if (x) out.push({ t: at - 60 * (out.length + 1), item: i.item, s: x.s, p: Math.round(i.typ * .6), q: 1, where: x.r + " ch" + x.c, flip: Math.round(i.typ * .35), off: .4, typ: i.typ, roll: "" }); } return out; });
  return p;
}
const press = (l, s) => s === "desk" ? l.click() : l.tap();
const Q = (p) => p.evaluate(() => {
  const AT = ["prices", "deals", "mega", "sell", "pos"].find((t) => { const v = document.getElementById(t + "-view"); return v && !v.hidden; }), q = document.querySelector("#q"), c = document.querySelector("#qclr"), r = q.getBoundingClientRect(), b = c.getBoundingClientRect(), on = !!c.offsetHeight, e = on && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2), cs = getComputedStyle(q);
  return { v: q.value, on, word: c.textContent, seen: e === c, tall: Math.round(b.height), wide: Math.round(b.width), inside: b.left >= r.left && b.right <= r.right + 1, free: r.right - parseFloat(cs.paddingRight) <= b.left + 1, room: Math.round(r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)), focus: document.activeElement === q, sugg: !document.querySelector("#sugg").hidden, tab: AT, card: /bigcard|sheet/.test(document.body.className), rows: [...document.querySelectorAll({ prices: ":is(#rows, .rowg) > tr[data-item]", deals: "#deal-rows > tr[data-item]", mega: "#mega-rows > tr[data-item]" }[AT])].map((t) => t.dataset.item) };
});
const type = async (p, s, w) => { await press(p.locator("#q"), s); await p.evaluate(() => { const q = document.querySelector("#q"); q.value = ""; }); await p.keyboard.type(w, { delay: 15 }); await p.waitForTimeout(700); };
const close = async (p, s) => { if (s === "desk") await p.keyboard.press("Escape"); else await press(p.locator("#sheetback"), s); await p.waitForTimeout(600); };

async function clear(b, s) {
  const p = await open(b, s); let r = await Q(p); const all = r.rows.length;
  ok(s, "an empty search has nothing to clear", !r.on, r);
  await type(p, s, "work gloves"); r = await Q(p);
  ok(s, "typed words bring Clear, in the box and at its end", r.on && r.seen && r.inside && r.word === "Clear" && r.sugg, r);
  ok(s, "it is big enough for a thumb, and the words end before it", r.tall >= 44 && r.wide >= 44 && r.free && r.room >= 80, r);
  await press(p.locator("#qclr"), s); await p.waitForTimeout(700); r = await Q(p);
  ok(s, "one press empties the search: every price is back, the box is ready for the next word", r.v === "" && !r.on && !r.sugg && r.focus && r.rows.length >= all && r.tab === "prices" && !r.card, [all, r]);
  await type(p, s, "steel slain"); r = await Q(p); ok(s, "and the next word finds its item", r.sugg && r.on, r);
  await press(p.locator("#sugg .so").first(), s); await p.waitForTimeout(900); r = await Q(p); ok(s, "with an item open Clear is there too", r.card && r.on && r.seen, r);
  await press(p.locator("#qclr"), s); await p.waitForTimeout(400); r = await Q(p); ok(s, "and empties the search without closing the item", r.v === "" && r.card, r);
  ok(s, "the browser's own x is left out", await p.evaluate(() => [...document.styleSheets].some((S) => { try { return [...S.cssRules].some((x) => /search-cancel-button/.test(x.selectorText || "") && /^#q/.test(x.selectorText) && x.style.display === "none"); } catch (e) { return false; } })));
  ok(s, "no script errors", !p.errs.length, p.errs); await p.context().close();
}
// a shop's price that turns two hours old while a test runs leaves the list by rule: that is all that may be missing from it
const aged = (p, L) => L.length < 3 && p.evaluate((L) => L.every((n) => { const i = fmD().list.find((i) => i.item === n), h = i && i.bestL ? (Date.now() - i.bestL.t) / 36e5 : 0; return h >= 2 && h < 2.1; }), L);
async function deals(b, s) {
  const p = await open(b, s);
  for (const [tab, name] of [["mega", "Mega Deals"], ["deals", "Best deals"]]) {
    await p.evaluate((t) => document.querySelector("#tab-" + t).click(), tab); await p.waitForFunction((t) => document.querySelector((t === "mega" ? "#mega-rows" : "#deal-rows") + " > tr[data-item]"), tab, { timeout: 20000 }); await p.waitForTimeout(500);
    const all = (await Q(p)).rows, word = all.some((x) => /scroll/i.test(x)) && !all.every((x) => /scroll/i.test(x)) ? "scroll" : all[0].split(" ")[0].toLowerCase(), hit = (L) => L.length && L.every((x) => x.toLowerCase().includes(word));
    await type(p, s, word); let r = await Q(p); const few = r.rows;
    ok(s, name + ": a word shortens the deals to the ones it names", r.tab === tab && hit(few) && few.length < all.length, [word, all.length, few]);
    ok(s, name + ": and no list of items covers them", !r.sugg && r.on, r);
    await p.keyboard.press("Enter"); await p.waitForTimeout(700); r = await Q(p); ok(s, name + ": Enter stays with those deals and opens nothing", r.tab === tab && !r.card && r.rows.length === few.length && r.v === word, r);
    await press(p.locator((tab === "mega" ? "#mega-rows" : "#deal-rows") + " > tr[data-item] td").first(), s); await p.waitForTimeout(900); r = await Q(p); ok(s, name + ": a deal opens its item over them", r.card && r.tab === tab, r);
    await close(p, s); r = await Q(p); ok(s, name + ": closing it is back at the same deals, the word still there", !r.card && r.tab === tab && r.v === word && r.rows.length === few.length, r);
    await press(p.locator("#qclr"), s); await p.waitForTimeout(600); r = await Q(p); ok(s, name + ": Clear brings the deals back (a long list draws 60 first)", r.tab === tab && (r.rows.length >= Math.min(60, all.length) || await aged(p, all.filter((x) => !r.rows.includes(x)))) && r.rows.length > few.length && !r.sugg, [all.length, r.rows.length]);
    // one or two deals need no sorting: no order named, only plain words over the columns, and both are back with the whole list
    const sorts = () => p.evaluate((t) => { const v = document.querySelector("#" + t + "-view"), on = (e) => e.getClientRects().length > 0, V = FMDEALS._.views[t === "deals" ? "best" : t]; return { n: V.shown.on.length + V.shown.off.length, btn: [...v.querySelectorAll(".dl-ord, .dl-t thead button")].filter(on).length, heads: [...v.querySelectorAll(".dl-hd")].filter(on).length, table: V.lay === "dl-w3", say: v.querySelector('[role="status"].dl-sr').textContent, sorted: v.querySelectorAll("[aria-sort]").length }; }, tab);
    const all3 = await sorts(), lone = await p.evaluate((t) => { const N = FMDEALS._.views[t === "deals" ? "best" : t].rows.map((r) => r.name.toLowerCase()); return N.find((x) => N.filter((y) => y.includes(x)).length === 1); }, tab);
    await type(p, s, lone); await p.waitForTimeout(400); const one = await sorts(); await press(p.locator("#qclr"), s); await p.waitForTimeout(600); const back3 = await sorts();
    ok(s, name + ": one deal has nothing to sort, says so in the right words, and the whole list can be sorted again", one.n === 1 && !one.btn && !one.sorted && !!one.heads === one.table && one.say === "1 deal available" && all3.btn === (one.table ? 7 : 1) && back3.btn === all3.btn && back3.heads === all3.heads && back3.sorted === 1, { lone, all3, one, back3 });
    // the same with Filter open: emptying the search, or closing Filter, brings the sorting back at once
    const fb = p.locator("#" + tab + "-view .dl-fb"); await type(p, s, lone); await p.waitForTimeout(400); await press(fb, s); await p.waitForTimeout(300); const held = await sorts(); await press(p.locator("#qclr"), s); await p.waitForTimeout(600); const emptied = await sorts(); await press(fb, s); await p.waitForTimeout(300); const shut = await sorts();
    ok(s, name + ": sorting is back when the search is emptied with Filter open, and after Filter closes", !held.btn && emptied.btn === all3.btn && shut.btn === all3.btn, { held, emptied, shut });
    // a budget with one deal: nothing jumps while it is typed, closing Filter takes the sorting away, and undoing it brings it back
    const low = await p.evaluate((t) => { const L = FMDEALS._.views[t === "deals" ? "best" : t].shown.on.map((w) => w.r.p).sort((a, b) => a - b); return L[2] > L[0] ? String(L[2] - 1) : ""; }, tab);
    if (low) { await press(fb, s); const bi = p.locator("#" + tab + '-view input[data-f="budget"]').first(); await bi.fill(low); await p.waitForTimeout(400); const typing = await sorts(); await press(fb, s); await p.waitForTimeout(300); const few2 = await sorts(); await press(fb, s); await bi.fill(""); await p.waitForTimeout(300); await press(fb, s); await p.waitForTimeout(300); const again = await sorts();
      ok(s, name + ": with a filter that leaves one or two deals, sorting goes only when Filter closes, and comes back with the deals", typing.n < 3 && typing.btn === all3.btn && !few2.btn && again.btn === all3.btn, { low, typing, few2, again }); }
    // typed from far down the list: what it finds, or that it finds nothing, is on the screen and not above it
    await p.evaluate(() => scrollTo(0, 2400)); await p.waitForTimeout(300); await type(p, s, "zzqx"); await p.waitForTimeout(300); r = await Q(p);
    const top = await p.evaluate((t) => { const e = document.querySelector("#" + t + "-view .dl-none strong"), b = e.getBoundingClientRect(), a = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return [Math.round(scrollY), Math.round(b.top), !!a && e.contains(a)]; }, tab); ok(s, name + ": typed far down the list, the answer is on the screen", top[2], top); const said = await p.evaluate((t) => document.querySelector("#" + t + "-view [role=status].dl-sr").textContent, tab); ok(s, name + ": and says it aloud", /^No deals match/.test(said), said);
    ok(s, name + ": a word no deal has says so, and doesn't call the market empty", !r.rows.length && await p.evaluate((t) => /No .*match/.test(document.querySelector("#" + t + "-view").innerText) && !/last 24 hours$|No deals in view|under typical in the last day/m.test([...document.querySelectorAll("#" + t + "-view .empty")].filter((e) => e.offsetHeight).map((e) => e.innerText).join(" ")), tab), await p.evaluate((t) => document.querySelector("#" + t + "-view").innerText.slice(0, 300), tab));
    await type(p, s, word); await p.keyboard.press("Enter"); await p.waitForTimeout(400);
    // the word stands in the box, with Clear: no tag, count or second Clear repeats it, and the way out comes after the last deal
    const once = await p.evaluate((t) => { const v = document.querySelector("#" + t + "-view"), on = (e) => e.getClientRects().length > 0, L = [...v.querySelectorAll(".dl-chip, .dl-clr, .dl-tags button")].filter(on).map((e) => e.textContent), f = [...v.querySelectorAll("button")].find((e) => on(e) && /^Filter/.test(e.textContent)), last = [...v.querySelectorAll("tr[data-item]")].filter(on).pop(), o = [...v.querySelectorAll(".dl-look")].filter(on); return { again: L, filter: f ? f.textContent : "", out: o.length, after: !!last && o.length === 1 && o[0].getBoundingClientRect().top >= last.getBoundingClientRect().bottom - 1 }; }, tab);
    ok(s, name + ": the search is named once, and the way to all prices follows the last deal", !once.again.length && !/\(/.test(once.filter) && once.out === 1 && once.after, once);
    if (s === "side") { const h = await p.evaluate((t) => { const e = document.querySelector("#" + t + "-view .dl-bar"); return e ? Math.round(e.getBoundingClientRect().height) : 0; }, tab); ok(s, tab + ": the searched list's buttons leave a phone on its side room for deals", h > 0 && h <= 125, h); }
    await press(p.locator("#" + tab + "-view button:visible", { hasText: "in all prices" }), s); await p.waitForTimeout(900); r = await Q(p);
    ok(s, name + ": one press shows every price for the same word", r.tab === "prices" && r.v === word && !r.card && hit(r.rows.slice(0, 5)), [r.tab, r.v, r.rows.slice(0, 8)]);
    // that press is one step: Back is the same deals again, never a page that looks unchanged and never another site
    await p.goBack({ timeout: 4000 }).catch(() => {}); await p.waitForTimeout(800); r = await Q(p).catch(() => ({ gone: p.url() })); ok(s, name + ": Back returns to those deals, the word still there", r.tab === tab && r.v === word && r.rows.length === few.length, r);
    await press(p.locator("#qclr"), s); await p.waitForTimeout(500);
  }
  // with an item open, the search looks up another item, and closing that is still Deals
  await p.evaluate(() => document.querySelector("#tab-mega").click()); await p.waitForTimeout(500); await press(p.locator("#mega-rows > tr[data-item] td").first(), s); await p.waitForTimeout(900);
  await type(p, s, "steel slain"); let r = await Q(p); ok(s, "with an item open the search still lists items", r.sugg && r.card, r);
  await press(p.locator("#sugg .so").first(), s); await p.waitForTimeout(900); await close(p, s); r = await Q(p); ok(s, "and closing the one it opened is back in Mega Deals", r.tab === "mega" && !r.card, r);
  ok(s, "no script errors in Deals", !p.errs.length, p.errs); await p.context().close();
}
// with the phone's keyboard open only the top half of the screen is left; and Clear can be reached without a finger or a mouse
async function keys(b, s) {
  const p = await open(b, s), [w, h] = SIZES[s]; let r;
  if (s !== "desk") {
    const left = h > w ? Math.round(h * .5) : h - 200;
    for (const tab of ["prices", "mega"]) {
      await p.setViewportSize({ width: w, height: h }); await p.evaluate((t) => { document.querySelector("#tab-" + t).click(); window.scrollTo(0, 0); }, tab); await p.waitForTimeout(500);
      await press(p.locator("#q"), s); await p.setViewportSize({ width: w, height: left }); await p.waitForTimeout(300); await p.keyboard.type("scroll", { delay: 15 }); await p.waitForTimeout(700); r = await Q(p);
      ok(s, tab + ", keyboard open (" + left + " px left): Clear can be seen and pressed", r.on && r.seen && r.focus && r.tab === tab, r);
      await p.evaluate(() => { window.lost = 0; document.querySelector("#q").addEventListener("blur", () => window.lost++); });   // the box losing its place for a moment folds the keyboard away
      await press(p.locator("#qclr"), s); await p.waitForTimeout(500); r = await Q(p); const lost = await p.evaluate(() => window.lost); ok(s, tab + ", keyboard open: one press empties the search and the keyboard stays", r.v === "" && r.focus && r.tab === tab && !lost, [lost, r]);
    }
    await p.setViewportSize({ width: w, height: h });
  }
  for (const key of ["Enter", "Space"]) {
    await type(p, s, "scroll"); await p.keyboard.press("Tab"); const at = await p.evaluate(() => { const e = document.activeElement, c = getComputedStyle(e); return [e.id, e.innerText, c.outlineStyle, parseFloat(c.outlineWidth)]; });
    ok(s, "Tab goes from the words to Clear, and it shows that it is chosen", at[0] === "qclr" && at[2] !== "none" && at[3] >= 2, at);
    await p.keyboard.press(key); await p.waitForTimeout(500); r = await Q(p); ok(s, key + " on it empties the search and goes back to the box", r.v === "" && r.focus && !r.on, r);
  }
  await p.context().close();
}
// a search in Deals changes the words and nothing else: the world and the filters stay as they were
async function kept(b, s) {
  const p = await open(b, s), W = () => p.evaluate(() => ({ world: document.querySelector('#worldsw [aria-pressed="true"]').dataset.world, alt: document.body.classList.contains("altworld"), url: location.search, low: document.querySelector("#f-low").checked, cash: document.querySelector("#f-cash").checked, sort: [...document.querySelectorAll("#deals-view th")].map((e) => e.getAttribute("aria-sort") || "").join() }));
  for (const w of ["Windia", "Zenith"]) {
    await p.evaluate((x) => document.querySelector('#worldsw [data-world="' + x + '"]').click(), w);
    await p.waitForFunction((x) => (x === "Zenith") === document.body.classList.contains("altworld") && document.querySelectorAll("#rows tr[data-item]").length > 5, w, { timeout: 60000 }); await p.waitForTimeout(500);
    await p.evaluate(() => { document.querySelector("#tab-deals").click(); const c = document.querySelector("#f-cash"); if (c.checked) c.click(); }); await p.waitForTimeout(700);
    const was = await W(), all = (await Q(p)).rows, word = all.length ? all[0].split(" ")[0].toLowerCase() : "a", few = (o) => JSON.stringify(Object.assign({}, o, { sort: 0 })), same = async () => JSON.stringify(await W()) === JSON.stringify(was), kept1 = async () => few(await W()) === few(was);   // one deal shows no sorting, on purpose
    ok(s, w + ", Deals without the Cash Shop: there are deals to search", all.length > 1 && was.world === w && !was.cash, [all.length, was]);
    await type(p, s, word); await p.keyboard.press("Enter"); await p.waitForTimeout(600); let r = await Q(p);
    ok(s, w + ": Enter stays in Deals, in this world, with these filters", r.tab === "deals" && !r.card && await kept1() && r.rows.length > 0 && r.rows.every((x) => all.includes(x) && x.toLowerCase().includes(word)), [word, was, await W(), r.rows.slice(0, 5)]);
    await press(p.locator("#deal-rows > tr[data-item] td").first(), s); await p.waitForTimeout(900); await close(p, s); r = await Q(p); ok(s, w + ": so does opening a deal and closing it", r.tab === "deals" && r.v === word && await kept1(), [r.tab, r.v, await W()]);
    await press(p.locator("#qclr"), s); await p.waitForTimeout(600); r = await Q(p);
    const gone = all.filter((x) => !r.rows.includes(x));
    ok(s, w + ": and Clear brings back the same deals", r.tab === "deals" && await aged(p, gone) && r.rows.filter((x) => all.includes(x)).join() === all.filter((x) => !gone.includes(x)).join() && r.rows.length <= all.length && await same(), [all.length, r.rows.length, gone, await W()]);
  }
  ok(s, "no script errors with worlds and filters", !p.errs.length, p.errs); await p.context().close();
}
(async () => {
  const b = await pw[ENG].launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});
  for (const s of (process.argv[2] || "small,phone,side,wide,desk").split(",")) { await clear(b, s); await deals(b, s); await keys(b, s); await kept(b, s); }
  await b.close(); console.log(bad ? bad + " of " + n + " checks failed" : "all " + n + " ok"); process.exit(bad ? 1 : process.exitCode || 0);
})();
