// A typed price means the same everywhere: the board's boxes, the equipment card's Max price, the Player Market and the
// server. A box may ask again about a form it can't read, but no two of them may read one text as two different prices.
// Part 1 compares the readers on every form (no browser). Part 2 types into the real boxes on the recorded board.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/price-same.cjs        PART=1 or PART=2 for one part
//   ROOT=<checkout>        the site to test (default: this one)
//   SERVER=<market.js>     another copy of the server's file, for example the one that is live
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(process.env.ROOT || process.env.SITE_ROOT || path.join(__dirname, "..")); process.env.SITE_ROOT = ROOT;
let good = 0, bad = 0; const ok = (n, c, x) => { if (c) good++; else bad++; if (!c || process.env.ALL) console.log((c ? "ok   " : "FAIL ") + n + (x === undefined ? "" : " | " + JSON.stringify(x))); };
// a function taken out of a file by its name; strings and regular expressions in these readers hold only balanced braces
function take(file, name) {
  const t = fs.readFileSync(file, "utf8"), i = t.indexOf("function " + name + "("); if (i < 0) throw new Error("no " + name + " in " + file);
  let d = 0, j = t.indexOf("{", i); for (; j < t.length; j++) { if (t[j] === "{") d++; else if (t[j] === "}" && --d === 0) break; }
  return new Function("return (" + t.slice(i, j + 1) + ")")();
}
const f = (p) => path.join(ROOT, p), num = (fn) => (t) => { const v = fn(t); return typeof v === "number" && v > 0 ? v : null; };
function part1() {
  const board = num(take(f("assets/board.js"), "parseMesos")), card = num(take(f("assets/equip-b1.js"), "parsePrice"));
  const market = num(take(f("market.html"), "amount")), server = num(take(process.env.SERVER ? path.resolve(process.env.SERVER) : f("worker/src/market.js"), "parseMesos"));
  const all = { board, card, market, server };
  // what players type: every reader reads it, and reads it right
  for (const [t, v] of [["150k", 150000], ["95K", 95000], ["380 k", 380000], ["5M", 5e6], ["1.2m", 1.2e6], ["1.5mil", 1.5e6], ["3.45mil", 3.45e6], ["1.1Mill", 1.1e6], ["1.6 mil", 1.6e6], ["2 million", 2e6], ["1.5MIL", 1.5e6],
    ["1b", 1e9], ["1.2bil", 1.2e9], ["1 billion", 1e9], ["1500000", 1.5e6], ["1,500,000", 1.5e6], ["1,200k", 1.2e6], [" 25m ", 25e6], ["0.5k", 500]])
    for (const n in all) ok(n + " reads " + JSON.stringify(t), all[n](t) === v, all[n](t));
  // what is no price stays no price
  for (const t of ["", " ", "abc", "-5m", "mil", "1.5milk", "1.5mb", "1.5mm", "15m obo", "10m-15m", "1.5.5m", "m15", "1e6", "Infinity", "NaN"]) for (const n in all) ok(n + " refuses " + JSON.stringify(t), all[n](t) === null, all[n](t));
  // every other form: the two page readers agree, and neither ever says another price than the server
  const heads = ["0", "1", "7", "12", "15", "150", "999", "1500", "15000", "1500000", "1,5", "1.5", "15,5", "1.25", "1,25", "1.200", "1,200", "15.000", "15,000", "1.2345", "1,2345", "1,200.5", "1.200,5", "1,200,000", "1.200.000", "1,50,000", "12,34", "1 200", "1 5", "1,200,000.5", ".5", "5."];
  const units = ["", "k", "m", "mil", "mill", "million", "b", "bil", "billion", "kk", "mio", "mi", "bill", "g"];
  let forms = 0, asks = {};
  for (const h of heads) for (const sp of ["", " ", "  "]) for (const u of units) for (const t of [h + sp + u, (h + sp + u).toUpperCase(), " " + h + sp + u + " "]) {
    forms++; const b = board(t), c = card(t), s = server(t);
    if (b !== c) ok("board and equipment card agree on " + JSON.stringify(t), false, { board: b, card: c });
    if (b !== null && b !== s) ok("the page never says another price than the server for " + JSON.stringify(t), false, { page: b, server: s });
    if (b === null && s !== null) asks[t.trim().toLowerCase().replace(/\s+/g, " ")] = s;
  }
  ok(forms + " forms compared", forms > 3000);
  if (process.env.ALL) console.log("the server reads these, the board and the card ask again: " + Object.keys(asks).filter((t) => !/ /.test(t)).join("  "));
}
async function part2() {
  const S = require(path.join(__dirname, "qa", "site.cjs")), site = await S.start(), WG = "Work Gloves";
  const wrote = []; const watch = (ctx) => ctx.on("request", (r) => { if (r.method() !== "GET" && !/\/(hit|speed)\b/.test(r.url())) wrote.push(r.url()); });
  for (const view of ["phone", "desktop"]) {
    const ctx = await site.context(view); watch(ctx); const p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
    const say = (n, c, x) => ok(view + ": " + n, c, x), type = async (sel, t) => { const b = p.locator(sel).first(); await b.click(); await b.fill(""); await b.pressSequentially(t); await b.blur(); await p.waitForTimeout(250); };
    await p.goto("https://maplefm.gg/", { waitUntil: "load", timeout: 60000 });
    await p.evaluate((n) => localStorage.setItem("fm-watch", JSON.stringify({ [n]: { t: Date.now() } })), WG);
    await p.goto("https://maplefm.gg/#positions", { waitUntil: "load" }); await p.reload({ waitUntil: "load" });
    await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview; }, null, { timeout: 90000 });
    await p.evaluate(() => { const t = document.querySelector("#tab-pos"); if (t) t.click(); }); await p.waitForSelector("#watch-rows .under-in", { timeout: 20000 });
    const under = () => p.evaluate((n) => (JSON.parse(localStorage.getItem("fm-watch") || "{}")[n] || {}).under || null, WG);
    await type("#watch-rows .under-in", "1.5mil"); say("a price alert takes 1.5mil", (await under()) === 1500000, await under());
    say("and the box still shows what was typed", (await p.inputValue("#watch-rows .under-in")) === "1.5mil");
    await type("#watch-rows .under-in", "1,5m"); say("an unclear price leaves the alert as it was", (await under()) === 1500000, await under());
    await p.reload({ waitUntil: "load" }); await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview; }, null, { timeout: 90000 }); say("the alert is there after a reload", (await under()) === 1500000);
    // My positions
    await p.evaluate(() => { const t = document.querySelector("#tab-pos"); if (t) t.click(); }); await p.waitForSelector("#pos-paid", { state: "visible", timeout: 20000 });
    const held = () => p.evaluate(() => { for (let i = 0; i < localStorage.length; i++) { try { const v = JSON.parse(localStorage.getItem(localStorage.key(i))); if (Array.isArray(v) && v[0] && v[0].i && v[0].side) return v.map((x) => [x.i, x.q, x.p]); } catch (e) {} } return []; });
    await p.fill("#pos-item", WG); await type("#pos-paid", "1.1Mill"); await p.click("#pos-add"); await p.waitForTimeout(400);
    say("My positions takes 1.1Mill", JSON.stringify(await held()) === JSON.stringify([[WG, 1, 1100000]]), await held());
    await p.fill("#pos-item", WG); await type("#pos-paid", "1,5m"); await p.click("#pos-add"); await p.waitForTimeout(400);
    say("and adds nothing for an unclear price", (await held()).length === 1, await held());
    // the smallest profit for a deal alert is a club member's box: shown here without signing in, only to type into it
    const prof = await p.evaluate(() => { const b = document.querySelector("#m-minprof"); if (!b) return null; b.value = "2.5mil"; b.dispatchEvent(new Event("change", { bubbles: true })); return { bad: b.classList.contains("bad"), shown: b.value }; });
    say("the smallest profit takes 2.5mil", !!prof && !prof.bad && prof.shown.replace(/,/g, "") === "2500000", prof);
    // the equipment card
    await p.goto("https://maplefm.gg/#item=" + encodeURIComponent(WG), { waitUntil: "load" }); await p.reload({ waitUntil: "load" });
    await p.waitForSelector("#ip > .eqb1 .b2", { timeout: 90000 }); await p.waitForTimeout(600);
    const most = () => p.evaluate(() => window.FMEQB.state().f.max), dear = () => p.evaluate(() => Math.max(0, ...window.FMEQB.listings().map((c) => c.u)));
    const before = await dear();
    await p.click('#ip .eqb1 [data-act="filters"]'); await p.waitForSelector("#b2-max", { state: "visible", timeout: 10000 });
    await type("#b2-max", "1.5mil"); say("Max price takes 1.5mil", (await most()) === 1500000, await most());
    say("and no listing over it stays", (await dear()) <= 1500000 && before > 1500000, { before, after: await dear() });
    // new prices draw the whole item window again: what is being typed at that moment stays, with the cursor where it was
    { const b = p.locator("#b2-max"), again = () => p.evaluate(async () => { const old = document.getElementById("b2-max"), t = performance.now(); document.getElementById("win").dispatchEvent(new Event("change", { bubbles: true })); while (old.isConnected && performance.now() - t < 5000) await new Promise((r) => setTimeout(r, 20)); await new Promise((r) => setTimeout(r, 200)); return (old.isConnected ? "not drawn again " : "") + document.getElementById("b2-max").value; });
      await type("#b2-max", ""); const all = await most(); await b.click(); await b.pressSequentially("2"); const one = await again(), kept = await most(); await p.keyboard.type(".5mil"); await p.keyboard.press("ArrowLeft"); await p.keyboard.press("ArrowLeft"); await p.keyboard.press("ArrowLeft"); const two = await again(); await p.keyboard.type("0"); const three = await b.inputValue();
      say("new prices while a Max price is being typed: the words stay, and no half price filters the list", all === null && one === "2" && kept === null && two === "2.5mil", { all, one, kept, two }); say("and the cursor stays where it was", three === "2.50mil", three);
      await b.press("Enter"); await p.waitForTimeout(250); say("Enter then takes the whole price", (await most()) === 2500000 && /^2\.5m$|^2\.5M$|^2,500,000$/.test(await b.inputValue()), [await most(), await b.inputValue()]);
      for (const how of ["Enter", "leaving the box"]) { await type("#b2-max", ""); await b.click(); await b.pressSequentially("1.5mil"); const v = await again(), no = await most(); how === "Enter" ? await b.press("Enter") : await b.blur(); await p.waitForTimeout(250);
        say("a whole price, then new prices, then " + how + ": it filters the list", v === "1.5mil" && no === null && (await most()) === 1500000 && (await dear()) <= 1500000, [v, no, await most()]); } }
    await type("#b2-max", "1,5m"); say("Max price never turns 1,5m into 15 million", (await most()) !== 15000000, await most());
    say("no page error", !errs.length, errs); await ctx.close();
  }
  ok("nothing was sent to a server", !wrote.length, wrote); await site.browser.close();
}
(async () => {
  const P = process.env.PART || "12"; if (P.includes("1")) part1(); if (P.includes("2")) await part2();
  console.log(good + " passed, " + bad + " failed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("CRASH " + (e && e.stack || e)); process.exit(2); });
