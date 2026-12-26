// A typical price the board marks as unclear (`check`) never judges a listing on the player market: no label, no deal, not in the
// order either. Equipment is judged only as an exact
// clean copy with its attack written out, never without written stats. No board, no judgement.
// Run: NODE_PATH=$(npm root -g) node tests/market-unsure-price.cjs [chromium|firefox|webkit]      PAGE=<file>  SHOTS=<dir> saves pictures
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = process.env.REPO || path.join(__dirname, "..");
const eng = process.argv[2] || "chromium", PAGE = process.env.PAGE || path.join(R, "market.html"), SHOTS = process.env.SHOTS || "";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 300)));
const t = Math.floor(Date.now() / 1000), JUDGED = /\d+%\s*(under|over|below|above)|typical price$/i;
const L = (id, item, price, stats) => ({ id: "00000000" + id, item, qty: 1, price, stats: stats || "", note: "", detail: "", shot: "", ign: "MoMaple", seller: { id: "1", name: "maplemo", avatar: "", trades: 0 }, seen: null, created: t - 600, updated: t, expires: t + 5e5, status: "active", source: "site", thread: "", world: "Windia" });
const LIST = [L("a1", "Power Elixir", 500000), L("a2", "White Potion", 500000), L("a3", "Steel Slain", 500000, "34 ATT, clean"), L("a4", "Work Gloves", 100000), L("a5", "Red Potion", 950000)];
const row = (item, check, x) => Object.assign({ item, cat: "Use", kind: "sale", basis: "sold", conf: "high", typ: 1e6, salesN: 40, n: 40 }, check ? { check: true, flags: ["Our watchers see about 105 but streams see about 250"] } : {}, x);
const gloves = { equip: true, cat: "Equips", lad: [["ATT", [["Clean", "sold", 0, 0, 1e6, 12, 0, 1]]]] }, slain = { equip: true, cat: "Weapons", lad: [["ATT", [["Clean 34 ATT", "sold", 0, 0, 1e6, 12, 0, 1]]]] };
const phone = Object.assign({ viewport: { width: 390, height: 844 }, hasTouch: true }, eng === "firefox" ? {} : { isMobile: true }), desk = { viewport: { width: 1440, height: 900 } };
(async () => {
  const b = await pw[eng].launch();
  async function open(view, marked) { const none = marked === "no board"; marked = marked === true;
    const ROWS = [row("Power Elixir", marked), row("White Potion", false), row("Steel Slain", marked, slain), row("Work Gloves", false, gloves), row("Red Potion", false)];
    const ctx = await b.newContext(Object.assign({ colorScheme: "light", deviceScaleFactor: SHOTS ? 2 : 1 }, view));
    const json = (r, x, st) => r.fulfill({ status: st || 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: JSON.stringify(x) });
    await ctx.route(/^https?:\/\//, (r) => {
      const u = new URL(r.request().url()), f = path.join(R, decodeURIComponent(u.pathname));
      if (u.host === "api.maplefm.gg") {
        const m = /^\/market\/(\w+)$/.exec(u.pathname); if (m) return json(r, LIST.find((l) => l.id === m[1]));
        if (u.pathname === "/market") return json(r, u.searchParams.get("mine") ? { signedIn: true, me: { id: "2", name: "tester", ign: "TestBuyer", ok: true }, listings: [], offers: [] } : { listings: LIST });
        return r.fulfill({ status: 204, body: "" });
      }
      if (/summary-public\.json/.test(u.pathname)) return none ? r.abort() : json(r, { world: "Windia", rows: ROWS });
      if (u.host === "maplefm.gg" && u.pathname === "/market.html") return r.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(PAGE) });
      if (u.host === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ path: f });
      if (/fonts\.g/.test(u.host)) return SHOTS ? r.continue() : r.abort();
      return r.fulfill({ status: 404, body: "" });
    });
    const p = await ctx.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); return p;
  }
  const text = async (p, hash, sel) => { await p.goto("about:blank"); await p.goto("https://maplefm.gg/market.html" + hash); await p.waitForTimeout(1300); return p.evaluate((s) => document.querySelector(s).innerText.replace(/\s+/g, " "), sel); };
  for (const [vn, view] of [["phone", phone], ["computer", desk]]) for (const marked of [false, true, "no board"]) {
    const p = await open(view, marked), n = vn + (marked === true ? ", marked: " : marked ? ", board not loaded: " : ", not marked: ");
    if (marked === "no board") { const x = await text(p, "", "main"); ok(n + "all five listed, none judged", ["Power Elixir", "White Potion", "Steel Slain", "Work Gloves", "Red Potion"].every((y) => x.includes(y)) && !JUDGED.test(x) && !/fair price/.test(x), x); ok(n + "no script errors", !p.errs.length, p.errs); await p.context().close(); continue; }
    const list = await text(p, "", "main"); if (SHOTS) await p.screenshot({ path: SHOTS + "/list-" + vn + (marked ? "-marked" : "") + ".png" });
    ok(n + "the list has all five", ["Power Elixir", "White Potion", "Steel Slain", "Work Gloves", "Red Potion"].every((x) => list.includes(x)), list);
    const each = await p.evaluate((names) => names.map((x) => { const e = [...document.querySelectorAll("main a, main article, main .card, main tr, main li")].filter((y) => y.innerText.includes(x)).sort((a, c) => a.innerText.length - c.innerText.length); return (e.find((y) => /500/.test(y.innerText)) || { innerText: "" }).innerText; }), ["Power Elixir", "White Potion", "Steel Slain"]);
    ok(n + "the item with a sure price is judged", /50% under/.test(each[1]), each);
    ok(n + "the scroll is " + (marked ? "not " : "") + "judged", /50% under/.test(each[0]) !== marked && (!marked || !JUDGED.test(each[0])), each);
    ok(n + "the claw with its clean attack written out is " + (marked ? "not " : "") + "judged", marked ? !JUDGED.test(each[2]) : /50% under/.test(each[2]), each);
    const tiles = () => p.evaluate((ns) => [...document.querySelectorAll("a.tile")].map((e) => ns.find((x) => e.innerText.includes(x)) + (e.classList.contains("hot") ? "*" : "")).join(), ["Power Elixir", "White Potion", "Steel Slain", "Work Gloves", "Red Potion"]);
    const hot = (await tiles()).split(",").filter((x) => /\*$/.test(x)).sort().join(); ok(n + "only a sure deal is lit up", hot === (marked ? "White Potion*" : "Power Elixir*,Steel Slain*,White Potion*"), hot);
    ok(n + "gloves without written stats are not set against clean ones", !JUDGED.test(await p.evaluate(() => [...document.querySelectorAll("a.tile")].find((e) => /Work Gloves/.test(e.innerText)).innerText)));
    await p.selectOption(".ctl select", "deal"); const order = (await tiles()).replace(/\*/g, "").split(","); ok(n + "best deal first, whatever can't be judged last", marked ? order.slice(0, 2).join() === "White Potion,Red Potion" : order.slice(0, 3).sort().join() === "Power Elixir,Steel Slain,White Potion" && order[3] === "Red Potion", order);
    await p.click('.chips button:has-text("Deals")'); const deals = (await tiles()).replace(/\*/g, "").split(",").sort().join(); ok(n + "the Deals filter holds only sure deals", deals === (marked ? "White Potion" : "Power Elixir,Steel Slain,White Potion"), deals);
    const g = await text(p, "#l=00000000a4", "main"); ok(n + "the gloves' own page sets no typical price beside them and doesn't judge", /Work Gloves/.test(g) && !/Typical/.test(g) && !JUDGED.test(g), g);
    const one = await text(p, "#l=00000000a1", "main"); if (SHOTS) await p.screenshot({ path: SHOTS + "/listing-" + vn + (marked ? "-marked" : "") + ".png" });
    ok(n + "the listing says so", marked ? /unclear right now/.test(one) && !/50% under/.test(one) : /50% under/.test(one) && !/unclear/.test(one), one);
    await p.goto("about:blank"); await p.goto("https://maplefm.gg/market.html#new=Power%20Elixir"); await p.waitForTimeout(1300); await p.click(".wsw label:has-text('Windia')"); await p.waitForTimeout(200);
    const form = await p.evaluate(() => document.querySelector("main").innerText.replace(/\s+/g, " "));
    ok(n + "the sell form", marked ? /typical price is unclear right now/.test(form) && !/Typical on the board/.test(form) : /Typical on the board: 1M/.test(form), form);
    ok(n + "no script errors", !p.errs.length, p.errs); await p.context().close();
  }
  await b.close(); console.log(log.join("\n")); const f = log.filter((x) => x.startsWith("FAIL")).length; console.log(log.length - f + " passed, " + f + " failed"); process.exit(f ? 1 : 0);
})();
