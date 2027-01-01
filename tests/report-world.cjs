// The market report counts Windia's shops only: the page and its PDF say so, for a day and for every range, and an item
// pressed there opens on Windia's prices, also for a player who picked Zenith. Made-up report, nothing asked from outside.
//   node tests/report-world.cjs [chromium|webkit|firefox]
const http = require("http"), fs = require("fs"), path = require("path"), pw = require("playwright");
const ROOT = path.join(__dirname, ".."), KIND = process.argv[2] || "chromium";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const day = (d) => ({ day: d, gainers: [{ item: "Pine Test Scroll", chg: 0.12, price: 1120000, was: 1000000, seen: 14 }], losers: [{ item: "Oak Test Potion", chg: -0.08, price: 920, was: 1000, seen: 31 }],
  most_traded: [{ item: "Elm Test Stars", sales: 9, volume: 63000000 }], biggest_sale: { item: "Elm Test Stars", price: 9000000 }, stats: { sales: 41, volume: 210000000, listings: 5200, items: 640 }, categories: [], market: {} });
const D = ["2026-12-22", "2026-12-23", "2026-12-24"], range = (label, start) => ({ ...day("2026-12-24"), label, start, end: "2026-12-24" });
const REPORT = { ...day(D[2]), daily_lists: true, days: Object.fromEntries(D.map((d) => [d, day(d)])), first: "2026-11-01", ranges: { "3d": range("72 hours", D[0]), week: range("Week", "2026-12-18"), month: range("Month", "2026-11-25"), all: range("All time", "2026-11-01") } };

(async () => {
  const srv = http.createServer((q, r) => {
    const f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r);
  }).listen(0);
  await new Promise((ok) => srv.on("listening", ok));
  const B = "http://127.0.0.1:" + srv.address().port, br = await pw[KIND].launch(), fails = []; let n = 0;
  const ok = (what, good, seen) => { n++; console.log((good ? "  ok   " : "  FAIL ") + what + (good ? "" : ": " + seen)); if (!good) fails.push(what); };
  for (const saved of ["Windia", "Zenith"]) {
    const cx = await br.newContext({ viewport: { width: 1100, height: 900 } }), p = await cx.newPage(), cards = [];
    await cx.route((u) => u.origin !== B, (r) => {
      const u = r.request().url();
      if (/report\.json/.test(u)) return r.fulfill({ json: REPORT, headers: { "access-control-allow-origin": "*" } });
      if (/\/data\/card\?/.test(u)) cards.push(u);
      return r.abort();
    });
    await cx.addInitScript((w) => { if (!localStorage.getItem("fm-world")) localStorage.setItem("fm-world", w); }, saved);
    const sub = () => p.textContent("#sub");
    await p.goto(B + "/report.html"); await p.waitForSelector(".row");
    const w = "saved world " + saved + ": ";
    ok(w + "the latest day names Windia", await sub() === "Windia · Thursday, December 24, 2026 · latest report", await sub());
    ok(w + "the path above the title names this page", await p.textContent('.crumbs [aria-current="page"]') === "Market Close", await p.textContent(".crumbs"));
    ok(w + "the foot says which day the changes are measured against", /with the last earlier day that has scans \(usually the day before, at most 4 days back\)/.test(await p.textContent(".foot")), await p.textContent(".foot"));
    await p.click("#prev");
    ok(w + "an earlier day names Windia", await sub() === "Windia · Wednesday, December 23, 2026", await sub());
    for (const k of Object.keys(REPORT.ranges)) { await p.click('#tabs button[data-k="' + k + '"]'); ok(w + "the range " + k + " names Windia", /^Windia · \w+ \d+ to Thursday, December 24, 2026$/.test(await sub()), await sub()); }
    // the PDF takes its line from the page the moment the button is pressed
    await p.evaluate(() => { const b = document.getElementById("pdf"); b.hidden = false; window.alert = () => {}; b.click(); });
    const pdf = await p.textContent("#pdfwhen");
    ok(w + "the PDF names Windia", /^Windia · .+ · exported .+ ET$/.test(pdf), pdf);
    ok(w + "the PDF leaves that path out", await p.evaluate(() => { const h = document.documentElement; h.classList.add("pdfdoc"); const hid = getComputedStyle(document.querySelector(".crumbs")).display === "none"; h.classList.remove("pdfdoc"); return hid; }), "shown");
    await p.click('#tabs button[data-k="daily"]');
    const hrefs = await p.$$eval("a.row", (a) => a.map((x) => x.getAttribute("href")));
    ok(w + "every item link names Windia", hrefs.length === 3 && hrefs.every((h) => /[?&]w=windia#item=/.test(h)), hrefs.join(" "));
    await p.click("a.row");
    await p.waitForSelector("dialog.qc[open] iframe");
    const src = await p.waitForFunction(() => { const f = document.querySelector("dialog.qc iframe"), u = f && f.getAttribute("data-u"); return u || null; }).then((h) => h.jsonValue());
    ok(w + "a pressed item's card opens on Windia", /[?&]w=windia(&|#)/.test(src), src);
    ok(w + "the card asks for Windia's prices", cards.length > 0 && !cards.some((u) => /w=zenith/i.test(u)), cards.join(" "));
    ok(w + "the saved world stays", await p.evaluate(() => localStorage.getItem("fm-world")) === saved, "changed");
    await cx.close();
  }
  // without the mark (the daily lists are left out for now) a day shows no gainers and losers and doesn't explain them
  for (const mark of [true, false]) {
    const cx = await br.newContext({ viewport: { width: 390, height: 844 } }), p = await cx.newPage(), R = { ...REPORT, daily_lists: mark };
    if (!mark) delete R.daily_lists;
    await cx.route((u) => u.origin !== B, (r) => /report\.json/.test(r.request().url()) ? r.fulfill({ json: R, headers: { "access-control-allow-origin": "*" } }) : r.abort());
    await p.goto(B + "/report.html"); await p.waitForSelector(".row");
    const heads = () => p.$$eval(".lists h3", (a) => a.map((x) => x.textContent).join(", ")), foot = () => p.evaluate(() => document.querySelector(".foot").innerText.trim());
    const all = "Top gainers, Top losers, Most traded", w = mark ? "with the mark: " : "without the mark: ";
    for (const press of ["", "#prev"]) {
      if (press) await p.click(press);
      ok(w + (press ? "an earlier day" : "the latest day") + " lists " + (mark ? "all three" : "only the most traded"), await heads() === (mark ? all : "Most traded"), await heads());
    }
    ok(w + "the foot " + (mark ? "explains the lists" : "says nothing about them"), mark ? /^Gainers and losers compare/.test(await foot()) : await foot() === "Spot holders and junk are left out. Closes at midnight Eastern.", await foot());
    await p.setViewportSize({ width: 1280, height: 900 });
    const wide = () => p.evaluate(() => Math.round(100 * document.querySelector(".lists .panel:last-child").getBoundingClientRect().width / document.querySelector(".stats").getBoundingClientRect().width));
    ok(w + "on a computer the most traded list takes " + (mark ? "a third of the width" : "the whole width"), mark ? await wide() < 40 : await wide() === 100, await wide() + "%");
    await p.click('#tabs button[data-k="week"]');
    ok(w + "the week lists all three and explains them", await heads() === all && /^Gainers and losers compare.*scrolled copies\. Closes/.test(await foot()), await heads() + " | " + await foot());
    await cx.close();
  }
  await br.close(); srv.close();
  console.log(n + " checks, " + fails.length + " failed");
  process.exit(fails.length || !n ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
