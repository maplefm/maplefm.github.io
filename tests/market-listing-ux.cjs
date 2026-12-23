// The player market page: which prices gear is put beside. Found on the live site Dec 22 2026: an opened listing put the clean
// price beside scrolled gear (a +16 MATT Dark Manute asking 3.3M beside "50K (clean)"). Gear is compared only with its exact equal.
// Every result is what a player gets: which prices the page says. Made-up sellers, nothing is sent.
// Run: NODE_PATH=$(npm root -g) node tests/market-listing-ux.cjs [chromium|firefox|webkit]      SHOTS=<dir> also saves pictures
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const eng = process.argv[2] || "chromium", PAGE = process.env.PAGE || path.join(R, "market.html"), SHOTS = process.env.SHOTS || "";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x)));
const t = Math.floor(Date.now() / 1000);
const ID = (n) => ("00000000a" + n).slice(-10);
const L = (n, item, price, o) => Object.assign({ id: ID(n), item, qty: 1, price, stats: "", note: "", detail: "", shot: "", ign: "MoMaple", seller: { id: "1", name: "maplemo", avatar: "", trades: 0 }, seen: null, created: t - 7200, updated: t - 7200, expires: t + 5e5, status: "active", source: "site", thread: "", world: "Windia" }, o);
const LIST = [
  L(1, "Dark Manute", 3300000, { stats: "+16 MATT", note: "Avg option with 16 matt" }),
  L(2, "Dark Manute", 3300000, { detail: "M.ATT 16 · 0 slots" }),                      // stats only from the seller's screenshot
  L(3, "Claw Attack Scroll: Intermediate", 690000),
  L("17", "Claw Attack Scroll: Intermediate", 690000, { stats: "60%", detail: "Success rate: 60%" }),   // a scroll has one price, whatever is typed
  L(4, "Steel Slain", 2450000, { stats: "35 ATT, clean" }),
  L("a", "Steel Slain", 2450000),                                                       // gear with no stats given: nobody knows it's clean
  L("c", "Steel Slain", 1500000, { stats: "34 ATT, clean" }), L("d", "Steel Slain", 2450000, { stats: "Clean 34 att" }),   // the board prices exactly this copy
  L("e", "Steel Slain", 1500000, { stats: "34 ATT" }), L("f", "Steel Slain", 1500000, { stats: "34 ATT, clean", detail: "W.ATT 41 · 0 slots" }),
  L("10", "Steel Slain", 1500000, { stats: "34 ATT, clean, 5 slots" }), L("11", "Steel Slain", 1500000, { stats: "34 MATT, clean" }), L("12", "Steel Slain", 1500000, { stats: "33 ATT, clean" }), L("13", "Steel Slain", 1500000, { stats: "scrolled 34 ATT" }), L("14", "Steel Slain", 1500000, { stats: "not clean 34 ATT" }), L("15", "Steel Slain", 1500000, { stats: "36 ATT, clean" }), L("16", "Work Gloves", 1500000, { stats: "2 ATT, clean" }),
  L("b", "White Label Ring", 2200000),                                                  // a cash ring: no slots, no rolls, one price
  // cash items whose board row has no sales, few sales, or none lately
  L("20", "Asked Only Hat", 100000), L("21", "Few Sales Hat", 100000), L("22", "Old Sales Hat", 100000), L("23", "Five Sales Hat", 100000),
].concat([5, 6, 7, 8, 9].map((n) => L(n, "Claw Attack Scroll: Intermediate", 700000 + n)));
const ROWS = [{ item: "Work Gloves", equip: true, cat: "Equips", typ: 2000, lad: [["ATT", [["Clean 2 ATT", "sold", 1e6, 13e5, 1190000, 9, 20, 0]]]] }, { item: "Dark Manute", equip: true, cat: "Equips", typ: 49999 }, { item: "Steel Slain", equip: true, cat: "Weapons", typ: 1894443, lad: [["ATT", [["Clean 33 ATT", "asking", 7e5, 1e6, 869999, 0, 11, 0], ["Clean 34 ATT", "sold", 1325000, 1962500, 1894443, 8, 20, 0], ["Clean 36 ATT", "sold", 27e5, 299e4, 2888888, 2, 9, 0], ["Clean 35 ATT or more", "sold", 27e5, 299e4, 2888888, 13, 15, 0]]]] }, { item: "Claw Attack Scroll: Intermediate", cat: "Scrolls", typ: 710000 }, { item: "White Label Ring", cat: "Cash", typ: 2600000 },
  { item: "Asked Only Hat", cat: "Cash", typ: 200000, kind: "ask", basis: "ask", salesN: 1 }, { item: "Few Sales Hat", cat: "Cash", typ: 200000, kind: "sale", basis: "3d", salesN: 4 }, { item: "Old Sales Hat", cat: "Cash", typ: 200000, kind: "sale", basis: "old", salesN: 9 }, { item: "Five Sales Hat", cat: "Cash", typ: 200000, kind: "sale", basis: "24h", salesN: 5 }];
const json = (r, b) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: JSON.stringify(b) });
(async () => {
  const b = await pw[eng].launch();
  async function open(view, hash) {
    const ctx = await b.newContext(Object.assign({ colorScheme: "light", deviceScaleFactor: SHOTS ? 2 : 1 }, view));
    await ctx.route(/^https?:\/\//, (r) => {
      const u = new URL(r.request().url()), f = path.join(R, decodeURIComponent(u.pathname));
      if (u.host === "api.maplefm.gg") {
        const one = /^\/market\/(\w+)$/.exec(u.pathname);
        if (one) return json(r, Object.assign({ _: 1 }, LIST.find((l) => l.id === one[1])));
        if (u.pathname === "/market") return json(r, u.searchParams.get("mine") ? { signedIn: false } : { listings: LIST });
        return r.fulfill({ status: 204, body: "" });
      }
      if (/summary-public\.json/.test(u.pathname)) return json(r, { world: "Windia", rows: ROWS });
      if (u.host === "maplefm.gg" && u.pathname === "/market.html") return r.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(PAGE) });
      if (u.host === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ path: f });
      if (/fonts\.g/.test(u.host)) return SHOTS ? r.continue() : r.abort();
      return r.fulfill({ status: 404, body: "" });
    });
    const p = await ctx.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
    await p.goto("https://maplefm.gg/market.html" + (hash || "")); await p.waitForSelector(hash ? ".dt .price" : ".tile", { timeout: 15000 }); await p.waitForTimeout(400);
    return p;
  }
  const mob = eng === "firefox" ? {} : { isMobile: true };
  for (const [n, id, item] of [["scrolled gear", 1, "Dark Manute"], ["gear with only a stats screenshot", 2, "Dark Manute"], ["clean gear on a rung that covers several values", 4, "Steel Slain"], ["gear not said to be clean", "e", "Steel Slain"], ["a stats screenshot that says otherwise", "f", "Steel Slain"], ["clean with something else typed", "10", "Steel Slain"], ["another stat", "11", "Steel Slain"], ["a rung with no sales", "12", "Steel Slain"], ["the word scrolled", "13", "Steel Slain"], ["not clean", "14", "Steel Slain"], ["a rung with only 2 sales", "15", "Steel Slain"], ["gloves", "16", "Work Gloves"], ["gear with no stats given", "a", "Steel Slain"]]) {
    const p = await open({ viewport: { width: 1440, height: 900 } }, "#l=" + ID(id)), x = await p.innerText(".dt");
    ok(n + ": its own price and stats show", x.includes(item) && /3\.3M|2\.45M|1\.5M/.test(x), x.slice(0, 200));
    ok(n + ": no typical or clean price beside it", !/typical|\(clean\)|50K|1\.89M|1\.19M|2\.89M|% (under|over)|fair price/i.test(x), (x.match(/.*(typical|clean\)|under|over).*/gi) || []).join(" / "));
    ok(n + ": the way to its prices stays", (await p.$$(".dt a[href^='/?w=windia#item=']")).length === 1);
    if (SHOTS && id === 1) await p.screenshot({ path: path.join(SHOTS, "opened-scrolled-computer.png") });
    await p.context().close();
    if (SHOTS && id === 1) { const q = await open(Object.assign({ viewport: { width: 390, height: 844 }, hasTouch: true }, mob), "#l=00000000a1"); await q.screenshot({ path: path.join(SHOTS, "opened-scrolled-phone.png") }); await q.context().close(); }
  }
  let p = await open({ viewport: { width: 1440, height: 900 } });
  const tiles = await p.$$eval("a.tile", (a) => a.map((e) => ({ id: e.hash.replace(/^#l=0+a/, ""), t: e.innerText.replace(/\s+/g, " "), hot: e.classList.contains("hot") })));
  const cmp = /% (under|over)|fair price/, tile = (id) => tiles.find((x) => x.id === id) || { t: "" };
  ok("list: no gear tile says under, over or fair, or is lit up as a deal", ["1", "2", "4", "a", "e", "f", "10", "11", "12", "13", "14", "15", "16"].every((id) => tile(id).t && !cmp.test(tile(id).t) && !tile(id).hot), tiles.filter((x) => cmp.test(x.t)));
  ok("list: scrolls and cash items still do", cmp.test(tile("3").t) && /15% under/.test(tile("b").t), [tile("3"), tile("b")]);
  ok("list: clean gear with an exact equal keeps its comparison", /21% under/.test(tile("c").t) && /29% over/.test(tile("d").t), [tile("c"), tile("d")]);
  const tags = await p.$$eval("a.tile", (a) => Object.fromEntries(a.map((e) => [e.hash.replace(/^#l=0+a/, ""), [...e.querySelectorAll(".tag")].map((x) => x.className + "=" + x.textContent)])));
  ok("list: a price that is only asked is never compared with", !cmp.test(tile("20").t) && tile("20").t.includes("Asked Only"), tile("20"));
  ok("list: few or old sales are said without a colour, and not lit up", ["21", "22"].every((i) => tags[i].join() === "tag=50% under" && !tile(i).hot), [tags["21"], tags["22"]]);
  ok("list: five sales are enough for a deal", /tag hot=.*50% under/.test(tags["23"].join()) && tile("23").hot, tags["23"]);
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "list-computer.png") });
  const dl = p.locator("button", { hasText: /Deals/ }).first();
  if (await dl.count()) { await dl.click(); await p.waitForTimeout(150); const in_ = await p.$$eval("a.tile", (a) => a.map((e) => e.hash.replace(/^#l=0+a/, ""))); ok("the deals filter leaves out asked, few and old", in_.includes("23") && !in_.some((i) => ["20", "21", "22"].includes(i)), in_); } else ok("there is a deals filter", false, 0);
  await p.context().close();
  p = await open({ viewport: { width: 1440, height: 900 } }, "#l=00000000ac"); let y = await p.innerText(".dt");
  ok("clean gear with an exact equal: its typical price, and which copy it is for", /Typical for a clean 34 ATT copy\s*1\.89M/.test(y) && /21% under/.test(y), y.slice(0, 300)); await p.context().close();
  p = await open({ viewport: { width: 1440, height: 900 } }, "#l=00000000ab"); let x = await p.innerText(".dt");
  ok("a cash ring keeps its comparison", /Typical on the board\s*2\.6M/.test(x) && /15% under/.test(x), x.slice(0, 300)); await p.context().close();
  p = await open({ viewport: { width: 1440, height: 900 } }, "#l=00000000a3"); x = await p.innerText(".dt");
  ok("a scroll keeps its comparison: typical price and the share under or over", /Typical on the board\s*710K/.test(x) && /fair price|% (under|over)/.test(x), x.slice(0, 300));
  await p.context().close(); p = await open({ viewport: { width: 1440, height: 900 } }, "#l=" + ID("17")); x = await p.innerText(".dt");
  ok("a scroll with words in the stats box keeps it too", /Typical on the board\s*710K/.test(x) && /fair price|% (under|over)/.test(x), x.slice(0, 300));
  await p.context().close(); p = await open({ viewport: { width: 1440, height: 900 } }, "#l=" + ID("20")); x = await p.innerText(".dt");
  ok("opened: no typical price from asking prices", /Typical on the board\s*not enough sales yet/.test(x) && !/% (under|over)|fair price/i.test(x), (x.match(/.*(typical|under|over).*/gi) || []).join(" / "));
  await b.close(); console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.error("CRASH (not a pass, not a catch)", e); process.exit(2); });
