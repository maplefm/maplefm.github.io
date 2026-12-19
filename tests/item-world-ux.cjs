// Item pages by world (Nov 29 2026): a visitor who picked Zenith on the board sees Zenith's live price and Zenith's
// record on an item page, labeled; Windia visitors see Windia's; a Zenith visitor on an item with no Zenith price is
// told the numbers are Windia's. Serves the page and item/live.js from this checkout.
// Run: NODE_PATH=$(npm root -g) node tests/item-world-ux.cjs [chromium|webkit]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const which = process.argv[2] || "chromium";
const local = (c) => c.route(/^https:\/\/maplefm\.gg\//, (r) => {
  let f = new URL(r.request().url()).pathname; if (f.endsWith("/")) f += "index.html";
  const p = path.join(R, f); if (!p.startsWith(R) || !fs.existsSync(p)) return r.fulfill({ status: 204, body: "" });
  r.fulfill({ status: 200, contentType: f.endsWith(".js") ? "application/javascript" : f.endsWith(".css") ? "text/css" : f.endsWith(".html") ? "text/html" : "application/octet-stream", body: fs.readFileSync(p) });
});
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + x)); if (!c) fails++; };
const row = (typ) => ({ item: "Work Gloves", kind: "sale", typ, lo: typ * 0.9, hi: typ * 1.1, salesN: 40, n: 60, conf: "watched" });
const files = {
  "summary-public.json": { at: Date.now(), rows: [row(2000)] },
  "summary-zenith-public.json": { at: Date.now(), rows: [row(7000)] },
  "records-windia.json": { "Work Gloves": { p: 9000, q: 1, t: 1795983000, by: "Brann" } },
  "records-zenith.json": { "Work Gloves": { p: 31000, q: 1, t: 1795983000, by: "Partner" } },
};
(async () => {
  const bt = pw[which], b = await bt.launch();
  for (const [w, expect] of [["windia", { typ: "2,000", rec: "Record sale: 9,000", upd: /^Live as of/ }], ["zenith", { typ: "7,000", rec: "Zenith record sale: 31K", upd: /^Zenith prices, live/ }]]) {
    const c = await b.newContext(which === "webkit" ? pw.devices["iPhone 13"] : {}); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await c.route(/raw\.githubusercontent\.com\/.*\/live\/data\/([^?]+)/, (r) => { const f = r.request().url().split("/data/")[1].split("?")[0]; const body = files[f]; r.fulfill(body ? { status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) } : { status: 404, body: "" }); });
    await c.route(/api\.maplefm\.gg|maplestory\.io/, (r) => r.fulfill({ status: 204, body: "" })); await local(c);
    await p.goto(`https://maplefm.gg/item/work-gloves/?w=${w}`); await p.waitForTimeout(1500);
    const typ = await p.textContent("#typ").catch(() => ""), rec = await p.textContent(".rec").catch(() => ""), upd = await p.textContent("#upd").catch(() => "");
    ok(`${w}: typical is ${w}'s`, typ.trim() === expect.typ, typ);
    ok(`${w}: record line is ${w}'s`, rec.startsWith(expect.rec), rec);
    ok(`${w}: labeled`, expect.upd.test(upd.trim()), upd);
    ok(`${w}: no script errors`, !errs.length, errs.join("; "));
    await c.close();
  }
  // a Zenith visitor on an item Zenith has no price for: told it's Windia's, no Zenith record shown
  delete files["summary-zenith-public.json"].rows; files["summary-zenith-public.json"].rows = []; delete files["records-zenith.json"]["Work Gloves"];
  const c = await b.newContext(); const p = await c.newPage();
  await c.route(/raw\.githubusercontent\.com\/.*\/live\/data\/([^?]+)/, (r) => { const f = r.request().url().split("/data/")[1].split("?")[0]; r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(files[f] || {}) }); });
  await c.route(/api\.maplefm\.gg|maplestory\.io/, (r) => r.fulfill({ status: 204, body: "" })); await local(c);
  await p.goto(`https://maplefm.gg/item/work-gloves/?w=zenith`); await p.waitForTimeout(1500);
  ok("zenith, no zenith price: says the numbers are Windia's", /No Zenith price for this yet/.test(await p.textContent("#upd")), await p.textContent("#upd"));
  ok("zenith, no zenith record: no record line", !(await p.$(".rec")), "record shown");
  await b.close(); process.exit(fails ? 1 : 0);
})();
