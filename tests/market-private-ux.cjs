// The listing page when the server no longer says who the seller is on Discord (Dec 22 2026): only the buyer in a deal gets
// "Message seller on Discord", never a link to nobody, and a picture that won't load leaves no broken mark. The page also
// has to work with the server from before, because the page goes out first. Made-up accounts, nothing leaves the test.
// Run: NODE_PATH=$(npm root -g) node tests/market-private-ux.cjs [chromium|firefox|webkit]   PAGE=<file> SHOTS=<dir>
const pw = require("playwright"), fs = require("fs"), path = require("path");
const PAGE = process.env.PAGE || path.join(__dirname, "../market.html"), OUT = process.env.SHOTS, ID = "0123456789", SELLER = "900000000000000101";
let fails = 0, n = 0; const ok = (t, c, x) => { n++; console.log((c ? "ok   " : "FAIL ") + t + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const now = Math.floor(Date.now() / 1000), POST = "https://discord.com/channels/1/2";
const base = (seller, more) => Object.assign({ id: ID, item: "Cromi", qty: 1, price: 900000, stats: "", note: "", ign: "Madesell", seller: Object.assign({ name: "Madeseller", avatar: "https://api.maplefm.gg/market/" + ID + "/face", trades: 3 }, seller), seen: null, created: now - 3600, updated: now - 3600, expires: now + 5e5, status: "active", source: "site", thread: POST, url: "", detail: "", shot: "", world: "Windia", offers: 0 }, more);
const ME = { id: "900000000000000303", name: "Madeother", ign: "Madeother", ok: true };
const CASES = [
  ["signed out", base({}), null, false], ["a member, nothing agreed", base({}), ME, false], ["the buyer on hold", base({ id: SELLER }, { status: "pending", iAmBuyer: true, myOffers: [] }), ME, true],
  ["no picture to load", base({}), null, false, 404], ["a listing with no post", base({}, { thread: "" }), null, false],
  ["the server from before", base({ id: SELLER }), null, true],
  // seen by somebody who looks at Windia: its link to the price board names Zenith (Dec 22 2026)
  ["a Zenith listing", base({}, { world: "Zenith" }), null, false]];
(async () => {
  const b = await pw[process.argv[2] || "chromium"].launch(), png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  for (const [w, h, size] of [[390, 844, "phone"], [1280, 900, "computer"]]) for (const [name, l, me, dm, face] of CASES) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: OUT ? 2 : 1, colorScheme: "light" }), json = (r, o) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: JSON.stringify(o) });
    await ctx.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.pathname === "/market.html") return r.fulfill({ contentType: "text/html", body: fs.readFileSync(PAGE) });
      if (u.pathname.endsWith("/face")) return face ? r.fulfill({ status: face, body: "not found" }) : r.fulfill({ contentType: "image/png", body: png });
      if (u.pathname === "/market" && u.searchParams.get("mine")) return json(r, me ? { signedIn: true, worlds: ["Windia"], me, listings: [], offers: [] } : { signedIn: false });
      if (u.pathname === "/market") return json(r, { at: now, listings: [l] });
      if (u.pathname === "/market/" + ID) return json(r, l);
      if (/summary-public\.json$/.test(u.pathname)) return json(r, { world: "Windia", rows: [{ item: "Cromi", kind: "sale", typ: 1300000 }] });
      if (u.hostname === "maplefm.gg" && /^\/(assets|favicon|icon)/.test(u.pathname)) { const f = path.join(__dirname, "..", u.pathname); if (fs.existsSync(f)) return r.fulfill({ body: fs.readFileSync(f), contentType: f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : "image/png" }); }
      return r.fulfill({ status: 204, body: "" });
    });
    const p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); const T = size + ", " + name + ": ";
    if (l.world === "Windia") {   // the list is one world's
      await p.goto("https://maplefm.gg/market.html"); await p.waitForSelector("#view .seller", { timeout: 15000 }); await p.waitForTimeout(600);
      const pics = await p.$$eval("#view .seller img", (a) => a.map((i) => i.complete && i.naturalWidth > 0));
      ok(T + (face ? "the list shows no broken picture" : "the list shows the seller's picture"), face ? !pics.length : pics.length === 1 && pics[0], pics);
    }
    await p.goto("https://maplefm.gg/market.html#l=" + ID); await p.waitForLoadState("networkidle"); await p.reload();   // a listing of the other world is loaded twice, and cutting that off is an error in Safari's engine
    await p.waitForFunction(() => /Madesell/.test(document.getElementById("view").innerText) && /price board/.test(document.getElementById("view").innerText), null, { timeout: 15000 }); await p.waitForTimeout(300);
    const links = await p.$$eval("#view a", (a) => a.map((x) => [x.textContent, x.href])), msg = links.filter((x) => x[0] === "Message seller on Discord");
    ok(T + (dm ? "can message the seller" : "no message button"), dm ? msg.length === 1 && msg[0][1] === "https://discord.com/users/" + SELLER : !msg.length, msg);
    const bl = links.filter((x) => /price board/.test(x[0])); ok(T + "the link to the price board names the listing's world", bl.length > 0 && bl.every((x) => x[1] === "https://maplefm.gg/?w=" + l.world.toLowerCase() + "#item=Cromi"), bl);
    ok(T + "no link to nobody", !links.some((x) => /undefined|null|users\/?$/.test(x[1])), links);
    ok(T + "the #selling post is there when there is one", links.some((x) => x[1] === POST) === !!l.thread, links);
    ok(T + "no script errors", !errs.length, errs);
    if (OUT) await p.screenshot({ path: path.join(OUT, (size + "-" + name).replace(/[^a-z]+/g, "-") + ".png"), fullPage: false });
    await ctx.close();
  }
  await b.close(); console.log(n - fails + " of " + n + " passed"); process.exit(fails ? 1 : 0);
})();
