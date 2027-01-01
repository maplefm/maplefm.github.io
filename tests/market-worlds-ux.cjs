// The player market page by world (Nov 29 2026): asks the Worker for one world, shows only that world's listings,
// a switch for signed-out visitors, a one-world member sees their world, and a new listing must pick a world.
// Run: NODE_PATH=$(npm root -g) node tests/market-worlds-ux.cjs [chromium|webkit]
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..");
const eng = process.argv[2] || "chromium";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x)));
const L = (id, item, world) => ({ id, item, qty: 1, price: 100000, stats: "", note: "", ign: "Sel" + id, seller: { id: "1", name: "S", avatar: "", trades: 0 }, seen: null, created: 1, updated: 1, expires: 9e9, status: "active", source: "site", thread: "", url: "", detail: "", shot: "", world });
(async () => {
  const b = await pw[eng].launch();
  for (const who of ["out", "zenith-member"]) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    const asked = [], slow = {}; let posted = null;
    await ctx.route(/api\.maplefm\.gg\/market(\?|$)/, async (r) => {
      const u = new URL(r.request().url());
      if (r.request().method() === "POST") { posted = JSON.parse(r.request().postData() || "{}"); return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, listing: L("n1", posted.item, posted.world) }) }); }
      if (u.searchParams.get("mine")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(who === "out" ? { signedIn: false } : { signedIn: true, worlds: ["Zenith"], me: { id: "9", name: "Zed", ign: "Zed", ok: true }, listings: [], offers: [] }) });
      asked.push(u.searchParams.get("world"));
      const w = u.searchParams.get("world") || "Windia";
      if (slow[w]) await new Promise((z) => setTimeout(z, slow[w]));
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ listings: w === "Zenith" ? [L("z1", "Pan Lid", "Zenith")] : [L("w1", "Cromi", "Windia"), L("w2", "Work Gloves", "Windia")] }) });
    });
    await ctx.route(/api\.maplefm\.gg\/market\/00000000a1/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(L("00000000a1", "Pan Lid", "Zenith")) }));
    await ctx.route(/api\.maplefm\.gg\/(?!market)/, (r) => r.fulfill({ status: 204, body: "" }));
    await ctx.route(/raw\.githubusercontent\.com\/.*summary(-zenith)?-public\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ world: /zenith/.test(r.request().url()) ? "Zenith" : "Windia", rows: [{ item: "Cromi", typ: 1e6 }, { item: "Pan Lid", typ: 2e5 }, { item: "Work Gloves", typ: 3000 }] }) }));
    await ctx.route(/^https:\/\/maplefm\.gg\/market\.html/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(R + "/market.html") }));
    await ctx.route(/^https:\/\/maplefm\.gg\/assets\/head\.js/, (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: fs.readFileSync(R + "/assets/head.js") }));     // the header's worlds
    const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("https://maplefm.gg/market.html"); await p.waitForTimeout(2500);
    const txt = () => p.evaluate(() => document.getElementById("view").innerText), head = () => p.$$eval('.sitenav [data-hw][aria-pressed="true"]', (a) => a.map((x) => x.dataset.hw).join("+"));
    if (who === "out") {
      ok("signed out: asks the Worker for Windia", asked.includes("Windia"), asked);
      let t = await txt();
      ok("shows Windia's listings only", /Cromi/.test(t) && !/Pan Lid/.test(t), t.slice(0, 200));
      const sw = await p.$$(".sitenav [data-hw]");
      ok("one world switch for a signed-out visitor, in the header", sw.length === 2 && (await p.$$("#worldbar button")).length === 0, sw.length);
      await p.click(".sitenav [data-hw=Zenith]"); await p.waitForTimeout(1500);
      t = await txt();
      ok("switching shows Zenith's listings only", /Pan Lid/.test(t) && !/Cromi/.test(t), t.slice(0, 200));
      ok("and remembers it like the board does", (await p.evaluate(() => localStorage.getItem("fm-world"))) === "zenith");
      // both worlds pressed one after the other on a slow connection: the first one's answer comes last and changes nothing
      slow.Windia = 1500; await p.click(".sitenav [data-hw=Windia]"); await p.waitForTimeout(150); await p.click(".sitenav [data-hw=Zenith]"); await p.waitForTimeout(2200); delete slow.Windia;
      await p.fill("#view input[type=search]", "Pan"); await p.waitForTimeout(600); t = await txt();   // the search draws the list again
      ok("a list that comes too late doesn't empty the other world's", /Pan Lid/.test(t) && !/Nothing listed/.test(t), t.slice(0, 200));
      // a link to a Zenith listing, for someone whose own world is Windia: the page and the header say the same, and Windia is one press away
      for (const late of [false, true]) {
        const how = late ? " (the header's script comes last)" : ""; await p.evaluate(() => localStorage.setItem("fm-world", "windia")); if (late) await ctx.route(/\/assets\/head\.js/, async (r) => { await new Promise((z) => setTimeout(z, 1200)); return r.fulfill({ status: 200, contentType: "text/javascript", body: fs.readFileSync(R + "/assets/head.js") }); });
        await p.goto("about:blank"); await p.goto("https://maplefm.gg/market.html#l=00000000a1"); await p.waitForTimeout(2500); t = await txt();
        ok("a link to a Zenith listing opens it" + how, /Pan Lid/.test(t), t.slice(0, 200));
        ok("the header says Zenith too" + how, (await head()) === "Zenith", await head());
        await p.click(".sitenav [data-hw=Windia]"); await p.waitForTimeout(900);
        ok("and one press goes back to Windia" + how, (await head()) === "Windia" && (await p.innerText("#worldbar .wl")) === "Windia market" && /Cromi/.test(t = await txt()) && !/Pan Lid/.test(t), [await head(), await p.innerText("#worldbar .wl"), t.slice(0, 200)]);
      }
    } else {
      let t = await txt();
      ok("the header shows their world", (await head()) === "Zenith", await head());
      ok("a Zenith member sees Zenith's market", /Pan Lid/.test(t) && !/Cromi/.test(t), [asked, t.slice(0, 200)]);
      ok("with no switch", (await p.$$("#worldbar button")).length === 0);
      await p.goto("https://maplefm.gg/market.html#new"); await p.waitForTimeout(1500);
      const radios = await p.$$eval("input[name=world]", (a) => a.map((x) => x.value + ":" + x.checked));
      ok("the new listing form asks for the world and picks none itself", radios.join(",") === "Windia:false,Zenith:false", radios);
      await p.fill("input[name=item], #f-item, input[list]", "Pan Lid").catch(() => {});
      await p.fill("input[name=price]", "90k").catch(() => {});
      await p.click("button.btn.go"); await p.waitForTimeout(800);
      ok("without a world nothing is posted, and the form says so", !posted && /Pick the world you're selling on: Windia or Zenith\./.test(await txt()), posted);
      await p.click(".wsw label:has-text('Zenith')");
      ok("the message goes once a world is picked", !/Pick the world/.test(await txt()));
      await p.click("button.btn.go"); await p.waitForTimeout(800);
      ok("a posted listing carries its world", posted && posted.world === "Zenith", posted);
    }
    ok(who + ": no script errors", !errs.length, errs);
    await ctx.close();
  }
  await b.close(); console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})();
