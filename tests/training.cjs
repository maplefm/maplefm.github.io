// The Training page (assets/train.js, tools/trainpage.py), on a phone and a computer: what a player does on it, and that
// every number shown is the one the calculation gave.
//   node tests/training.cjs PAGES_DIR RANK.json          PAGES_DIR: built by tools/worldpages.py; RANK.json: tools/buildrank.cjs on the same map data
//   ENGINE=webkit|firefox; RATE=1 also loads every job and level (slow)
const pw = require("playwright"), fs = require("fs"), path = require("path");
const [DIR, RF] = process.argv.slice(2), ROOT = path.join(__dirname, ".."), ENGINE = process.env.ENGINE || "chromium", RANK = JSON.parse(fs.readFileSync(RF, "utf8")).builds;
const T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
let bad = 0, LOW = null, SAYS = null; const ok = (n, y, w) => { if (!y) bad++; console.log((y ? "ok   " : "FAIL ") + n + (y ? "" : " | " + String(JSON.stringify(w)).slice(0, 300))); };
const K = (n) => (n >= 99950 ? Math.round(n / 1e3) + "K" : n >= 1e4 ? Math.round(n / 100) / 10 + "K" : (Math.round(n / 10) * 10).toLocaleString("en-US"));

// ---- the files against the calculation, without a browser
const file = (s) => JSON.parse(fs.readFileSync(path.join(DIR, "training", "data", s + ".json"), "utf8"));
const page = fs.readFileSync(path.join(DIR, "training", "index.html"), "utf8"), D = JSON.parse(/id="tgd">(.*?)<\/script>/s.exec(page)[1].replace(/<\\\//g, "</"));
{
  const off = [], gaps = [], jumps = [], small = [];
  for (const [s] of D.jobs) {
    const f = file(s), top = (L) => RANK[s][L].maps;
    for (let L = 10; L <= f.last; L++) {
      const a = f.lv[L].map((e) => [f.maps[e[0]][1], e[1], e[3], e[5]]), b = top(L).map((m) => [m.map, m.exp_h, m.casts, m.touch]);
      if (JSON.stringify(a) !== JSON.stringify(b) || !a.length) off.push([s, L]);
      const r = f.road.filter((x) => L >= x[0] && L <= x[1]);
      if (r.length !== 1) { gaps.push([s, L]); continue; }
      const m = top(L).find((x) => x.map === f.maps[r[0][2]][1]), fine = (l) => { const y = top(l).find((x) => x.map === f.maps[r[0][2]][1]); return y && y.exp_h >= top(l)[0].exp_h * 0.9; };
      if (!fine(L) && !(L > r[0][0] && L < r[0][1] && fine(L - 1) && fine(L + 1))) jumps.push([s, L]);
      if (fine(L) && (m.exp_h < r[0][3] || m.exp_h > r[0][4])) jumps.push([s, L, "EXP"]);
    }
    f.maps.concat(D.maps).forEach((m) => { if (!fs.existsSync(path.join(DIR, "map", m[0], "index.html"))) small.push(m[0]); });
  }
  const lows = [], LOWS = []; for (const [s] of D.jobs) { const f = file(s); for (let L = 10; L <= f.last; L++) { const a = f.low[L] && [f.maps[f.low[L][0]][1], f.low[L][1]], b = RANK[s][L].left_out_low[0]; if (b) LOWS.push([s, L]); if (JSON.stringify(a || 0) !== JSON.stringify(b ? [b.map, b.exp_h] : 0)) lows.push([s, L]); } }
  if (LOWS.length) { const [s, L] = LOWS[LOWS.length - 1]; LOW = { s, L, m: RANK[s][L].left_out_low[0] }; }
  ok("maps with much lower monsters are named apart exactly where the calculation does", !lows.length, lows.slice(0, 5));
  // what the estimate counts as always on, and what it leaves out, is said at exactly the levels where it does so
  const says = []; for (const [s] of D.jobs) { const f = file(s); for (let L = 10; L <= f.last; L++) { const r = RANK[s][L], k = r.buffs.map((x) => x.skill), n = r.flags.some((x) => /not counted/.test(x)); if (JSON.stringify(f.says[L] || 0) !== JSON.stringify(k.length || n ? [k, +n] : 0)) says.push([s, L]); if (k.length && (!SAYS || n)) SAYS = { s, L, k, n }; if (r.flags.some((x) => !/^EXP an hour is an estimate|counted as kept up|not counted: how often|more than 15 levels below|past level 70/.test(x))) says.push([s, L, "a note the page doesn't know"]); } }
  ok("what the estimates count and leave out is in the page's data", !says.length, says.slice(0, 5));
  ok("19 build guides in the page", D.jobs.length === 19, D.jobs.length);
  ok("every level of every guide shows the calculation's maps and numbers", !off.length, off.slice(0, 5));
  ok("the road covers every level once", !gaps.length, gaps.slice(0, 5));
  ok("the road's map is within 10% of the best at its levels (or is again a level later)", !jumps.length, jumps.slice(0, 5));
  ok("every map has its page", !small.length, small.slice(0, 5));
  ok("the plain list is in the page for readers without scripts", /<div id="tg"><h1>/.test(page) && /Potions and money/.test(page) && (page.match(/href="\/training\/level-/g) || []).length >= 6);
}

(async () => {
  const b = await pw[ENGINE].launch(), PR = { rows: [] };
  const open = async (v, q, o = {}) => {
    const c = await b.newContext({ viewport: v === "p" ? { width: o.w || 390, height: 780 } : { width: 1280, height: 900 }, hasTouch: v === "p", ...(ENGINE === "firefox" ? {} : { isMobile: v === "p" }), javaScriptEnabled: !o.nojs, serviceWorkers: "block" });
    const err = []; c.err = err; c.asked = [];
    await c.route(/.*/, (r) => {
      const u = new URL(r.request().url());
      if (/\/data\/prices-|\/data\/summary-/.test(u.pathname)) return o.prices ? r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(o.prices) }) : r.abort();
      if (u.hostname !== "maplefm.gg") return r.fulfill({ status: 204, body: "" });
      let p = decodeURIComponent(u.pathname); if (/\/training\/data\//.test(p)) { c.asked.push(p); if (o.fail && o.fail.n-- > 0) return r.abort(); }
      if (p.endsWith("/")) p += "index.html";
      const f = [DIR, ROOT].map((d) => path.join(d, p)).find((x) => fs.existsSync(x) && fs.statSync(x).isFile());
      return f ? r.fulfill({ contentType: T[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" });
    });
    const p = await c.newPage(); p.on("pageerror", (e) => /ViewTransition/.test(e.message) || err.push(e.message)); await p.goto("https://maplefm.gg/training/" + q); await p.waitForTimeout(150);
    return [p, c];
  };
  const best = (s, L) => RANK[s][L].maps[0], h3 = (p) => p.locator(".t-big h3").innerText(), say = (p) => p.textContent("#tsay"), foc = (p) => p.evaluate(() => document.activeElement.id || Object.values(document.activeElement.dataset)[0]);
  const wide = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  for (const v of ["p", "d"]) {
    let [p, c] = await open(v, "");
    ok(v + " start: four classes, no level yet, nothing said", (await p.locator("[data-c]").count()) === 4 && !(await p.locator("#tl").count()) && (await say(p)) === "");
    ok(v + " level ranges are there", (await p.locator(".t-bl a").count()) === D.ranges.length);
    await p.click("[data-c=magician]"); ok(v + " a class: the keyboard goes to the level", (await foc(p)) === "tl" && /Now your level/.test(await say(p)), await say(p));
    await p.selectOption("#tl", "16"); await p.waitForSelector(".t-big");
    ok(v + " under 30 a class and a level are enough", (await h3(p)).includes(best("magician", 16).map), await h3(p));
    await p.click("[data-j=cleric]"); await p.waitForTimeout(200); await p.waitForSelector(".t-big"); await p.selectOption("#tl", "34"); await p.waitForTimeout(100);
    ok(v + " Cleric at 34: map, EXP as an estimate", (await h3(p)).includes(best("cleric", 34).map) && (await p.locator(".t-big .t-xp b").innerText()) === "≈" + K(best("cleric", 34).exp_h), await h3(p));
    ok(v + " the answer is said", (await say(p)).startsWith("Level 34, Cleric: " + best("cleric", 34).map), await say(p));
    ok(v + " the address keeps the choice", /\?job=cleric&lv=34$/.test(p.url()), p.url());
    ok(v + " close calls are said", (await p.locator(".t-eq").count()) === (RANK.cleric[34].close ? 1 : 0));
    ok(v + " weapon and points are the guide's", (await p.locator(".t-wp h3").innerText()) === RANK.cleric[34].weapon && (await p.locator(".t-st b").allInnerTexts()).join() === Object.values(RANK.cleric[34].stats).join(), await p.locator(".t-st b").allInnerTexts());
    ok(v + " no price without a price list: the page's own", /\d|Unclear|No recent/.test(await p.locator("[data-fm]").innerText()));
    await p.locator("summary", { hasText: "The road to level 70" }).click();
    ok(v + " the road: one line is You, at 34", (await p.locator(".t-rd tr.on").count()) === 1 && /You/i.test(await p.locator(".t-rd tr.on th").innerText()));
    ok(v + " nothing sticks out", (await wide(p)) <= 0, await wide(p));
    await p.selectOption("#tl", "60"); await p.waitForTimeout(80); ok(v + " another level keeps the road open and moves You", await p.locator(".t-rd tr.on").isVisible());
    await p.goto("https://maplefm.gg/map/henesys/"); await p.goBack(); await p.waitForSelector(".t-big"); ok(v + " Back brings the same answer", (await h3(p)).includes(best("cleric", 60).map), await h3(p));
    await p.click("[data-ch]"); ok(v + " Change shows the choices with the keyboard on the class", (await foc(p)) === "magician"); await p.click("[data-c=thief]"); ok(v + " another class forgets the job and asks for one", /cl=thief&lv=60/.test(p.url()) && (await p.locator("[data-j]").count()) === 4, p.url());
    ok(v + " no script errors", !c.err.length, c.err); await c.close();

    if (LOW) { [p, c] = await open(v, "?job=" + LOW.s + "&lv=" + LOW.L); await p.waitForSelector(".t-big"); const t = await p.locator(".t-lo").first().innerText(); ok(v + " a much lower map is a maybe, with the reason", t.startsWith("Maybe better: " + LOW.m.map + " ≈" + K(LOW.m.exp_h)) && t.includes(" " + (LOW.L - LOW.m.monster_level) + " levels below you") && /confirmed/.test(t), t); await c.close(); }
    for (const [q, want] of [["?job=assassin&lv=35", /The estimates count Wolbi Throwing Stars \(attack 17\)\./], ["?cl=thief&lv=15", /The estimates count Subi Throwing Stars \(attack 15\)\./], ["?job=hunter&lv=35", /The estimates count Arrows for Bows\./], ["?job=cleric&lv=35", null]]) { [p, c] = await open(v, q); await p.waitForSelector(".t-big"); const t = (await p.locator(".t-a").innerText()).replace(/\s+/g, " "); ok(v + " " + q + (want ? " names the stars or arrows the estimates count" : " names none"), want ? want.test(t) : !/The estimates count [A-Z][a-z]+ (Throwing|for) /.test(t), t.slice(-400)); await c.close(); }
    if (SAYS) { [p, c] = await open(v, "?job=" + SAYS.s + "&lv=" + SAYS.L); await p.waitForSelector(".t-big"); const t = await p.locator(".t-a section").first().innerText(); ok(v + " says what the estimates count and leave out", SAYS.k.every((x) => t.includes(x)) && /as always on/.test(t) && (!SAYS.n || /Final Attack isn’t/.test(t)), t.slice(-300)); await c.close(); }
    [p, c] = await open(v, "?job=sindit&lv=6"); await p.waitForSelector(".t-big");
    ok(v + " before 10: beginner maps, and the island's own for who is still there", (await h3(p)).includes(D.maps[D.beg[6][0][0][0]][1]) && (await p.locator(".t-is li").count()) === D.beg[6][1].length); await c.close();
    for (const q of ["?cl=mage", "?job=nobody&lv=20", "?cl=constructor", "?lv=999", "?lv=abc&cl=thief", "?lv=-3"]) {
      [p, c] = await open(v, q); ok(v + " unknown " + q + ": the page still works", (await p.locator("[data-c],[data-ch]").count()) > 0 && !/undefined|NaN/.test(await p.innerText("#tg")) && !c.err.length && !/mage|nobody|constructor|999|abc|-3/.test(p.url()), p.url()); await c.close();
    }
    [p, c] = await open(v, "?job=hunter&lv=45&w=zenith"); await p.waitForSelector(".t-big"); ok(v + " Zenith is said beside the price, and stays in the address", /Zenith/.test(await p.locator(".t-dl").innerText()) && /w=zenith/.test(p.url()), p.url()); await c.close();
    // a file that doesn't arrive: said, not blank; Try again works; the guide is offered
    const fail = { n: 1 }; [p, c] = await open(v, "?job=assassin&lv=40", { fail }); await p.waitForSelector("[data-again]");
    ok(v + " a failed load is said and offers the guide", /didn’t load/.test(await p.innerText("#tg")) && (await p.locator('a[href="/builds/assassin/"]').count()) === 1); await p.click("[data-again]"); await p.waitForSelector(".t-big"); ok(v + " Try again works", (await h3(p)).includes(best("assassin", 40).map)); await c.close();
    [p, c] = await open(v, "?job=cleric&lv=34", { nojs: true }); ok(v + " without scripts the plain list shows", await p.locator("#tg h1").isVisible() && (await p.locator('#tg a[href^="/training/level-"]').first().isVisible())); await c.close();
  }
  // today's price: only a sure one is a plain number
  const g = RANK.cleric[34].weapon, row = (x) => ({ rows: [{ item: g, typ: 12345, salesN: 9, kind: "sale", equip: true, basis: "clean", flags: [], ...x }] });
  for (const [n, x, w] of [["sure", {}, /^12\.3K/], ["our sources disagree", { check: true }, /^Unclear/], ["scrolled copies in it", { basis: "3d" }, /^Unclear/], ["only asked for", { kind: "ask" }, /^No recent sale/], ["two sales", { salesN: 2 }, /^about/]]) {
    const [p, c] = await open("d", "?job=cleric&lv=34", { prices: row(x) }); await p.waitForSelector(".t-big"); await p.waitForTimeout(150); const t = (await p.locator("[data-fm]").innerText()).trim(); ok("price, " + n, w.test(t), t); await c.close();
  }
  for (const w of [320, 360, 390]) for (const q of ["", "?job=spearman-polearm&lv=33", "?cl=warrior&lv=22", "?job=fire-poison&lv=70"]) {
    const [p, c] = await open("p", q, { w }); await p.waitForTimeout(150); for (const s of await p.locator("#tg summary").all()) await s.click(); const x = await p.evaluate(() => [...document.querySelectorAll("#tg button,#tg select,#tg summary,#tg .navh")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent.slice(0, 20)));
    ok(w + " " + (q || "start") + ": fits, buttons 44 high", (await wide(p)) <= 0 && !x.length, [await wide(p), x]); await c.close();
  }
  await b.close(); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})();
