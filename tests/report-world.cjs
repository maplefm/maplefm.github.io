// The market report counts Windia's shops only: the page and its PDF say so, for a day and for every range, and an item
// pressed there opens on Windia's prices, also for a player who picked Zenith. Made-up report, nothing asked from outside.
//   node tests/report-world.cjs [chromium|webkit|firefox]
const http = require("http"), fs = require("fs"), path = require("path"), pw = require("playwright");
const ROOT = path.join(__dirname, ".."), KIND = process.argv[2] || "chromium";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const day = (d) => ({ day: d, lists: "sales", gainers: [{ item: "Pine Test Scroll", chg: 0.12, price: 1120000, was: 1000000, seen: 14 }], losers: [{ item: "Oak Test Potion", chg: -0.08, price: 920, was: 1000, seen: 31 }],
  most_traded: [{ item: "Elm Test Stars", sales: 9, volume: 63000000 }], biggest_sale: { item: "Elm Test Stars", price: 9000000 }, stats: { sales: 41, volume: 210000000, listings: 5200, items: 640 }, categories: [], market: {} });
const D = ["2026-12-22", "2026-12-23", "2026-12-24"], range = (label, start, lists) => ({ ...day("2026-12-24"), lists, label, start, end: "2026-12-24" });
const REPORT = { ...day(D[2]), days: Object.fromEntries(D.map((d) => [d, day(d)])), first: "2026-11-01", ranges: { "3d": range("72 hours", D[0], "sales"), week: range("Week", "2026-12-18", "sales"), month: range("Month", "2026-11-25"), all: range("All time", "2026-11-01") } };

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
    ok(w + "the foot says which day the changes are measured against", /middle sold price that day with the day before, from the sales our scanners saw, for items with at least 20 on both days/.test(await p.textContent(".foot")), await p.textContent(".foot"));
    await p.click("#prev");
    ok(w + "an earlier day names Windia", await sub() === "Windia · Wednesday, December 23, 2026", await sub());
    for (const k of Object.keys(REPORT.ranges)) { await p.click('#tabs button[data-k="' + k + '"]'); ok(w + "the range " + k + " names Windia", /^Windia · \w+ \d+ to Thursday, December 24, 2026$/.test(await sub()), await sub()); }
    // the PDF takes its line from the page the moment the button is pressed
    await p.evaluate(() => { const b = document.getElementById("pdf"); b.hidden = false; window.alert = () => {}; b.click(); });
    const pdf = await p.textContent("#pdfwhen");
    ok(w + "the PDF names Windia", /^Windia · .+ · exported .+ ET$/.test(pdf), pdf);
    ok(w + "the PDF leaves that path out", await p.evaluate(() => { const h = document.documentElement; h.classList.add("pdfdoc"); const hid = getComputedStyle(document.querySelector(".crumbs")).display === "none"; h.classList.remove("pdfdoc"); return hid; }), "shown");
    // a whole PDF of one day, drawn for real: what the drawing tool finds at the coin when it starts, and how many pages come out
    await p.waitForFunction(() => !document.getElementById("pdf").disabled, null, { timeout: 60000 });
    await p.click('#tabs button[data-k="daily"]');
    const drawn = await p.evaluate(async () => {
      const coin = () => getComputedStyle(document.querySelector(".mz"), "::after").content, r = { page: coin() }, h2c = window.html2canvas;
      window.html2canvas = (e, o) => { r.coin = coin(); const then = o.onclone; return h2c(e, { ...o, onclone: (d) => { then(d); r.menu = d.defaultView.getComputedStyle(d.querySelector(".nb")).display; } }); };
      jspdf.jsPDF.API.save = function () { r.pages = this.internal.getNumberOfPages(); return this; };
      const b = document.getElementById("pdf"); b.click();
      for (let i = 0; i < 300 && (r.pages === undefined || b.disabled); i++) await new Promise((ok) => setTimeout(ok, 100));
      window.html2canvas = h2c; r.after = coin(); return r;
    });
    ok(w + "the PDF of a day is one page", drawn.pages === 1, JSON.stringify(drawn));
    ok(w + "the PDF leaves the menu out", drawn.menu === "none", JSON.stringify(drawn));
    ok(w + "the PDF draws the coin without words over it", drawn.coin === '""', JSON.stringify(drawn));
    ok(w + "the page still says mesos to screen readers, before and after", /mesos/.test(drawn.page) && drawn.after === drawn.page, JSON.stringify(drawn));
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
  // without the mark (a day made before its lists came from sales) a day shows no gainers and losers and doesn't explain them
  for (const mark of [true, false]) {
    const cx = await br.newContext({ viewport: { width: 390, height: 844 } }), p = await cx.newPage(), R = JSON.parse(JSON.stringify(REPORT));
    if (!mark) { delete R.lists; for (const d of Object.values(R.days)) delete d.lists; }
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
  // the first day made from sales: the days before it keep their lists out of sight
  {
    const cx = await br.newContext({ viewport: { width: 390, height: 844 } }), p = await cx.newPage(), R = JSON.parse(JSON.stringify(REPORT));
    for (const d of D.slice(0, 2)) delete R.days[d].lists;
    await cx.route((u) => u.origin !== B, (r) => /report\.json/.test(r.request().url()) ? r.fulfill({ json: R, headers: { "access-control-allow-origin": "*" } }) : r.abort());
    await p.goto(B + "/report.html"); await p.waitForSelector(".row");
    const heads = () => p.$$eval(".lists h3", (a) => a.length), says = () => p.$eval(".row .r", (a) => a.textContent), now = await heads(), day1 = await says();
    await p.click("#prev"); const before = await heads(), text = await p.textContent("#body");
    ok("only the marked day shows its gainers and losers", now === 3 && before === 1 && !/Pine Test Scroll|Oak Test Potion/.test(text), now + " " + before);
    const at = async (k) => { await p.click('#tabs button[data-k="' + k + '"]'); return await says(); }, wk = await at("week"), foot1 = await p.textContent("#footlead"), mo = await at("month"), foot2 = await p.textContent("#footlead");
    ok("a day's and a week's row say no count of their own, a month's row counts prices seen", day1 === "+12.0%" && wk === "+12.0%" && /^\+12\.0%14 seen$/.test(mo), [day1, wk, mo].join(" | "));
    ok("the week names the days whose sales it compares and nothing else, the month its prices and where they start", /middle sold price on Dec 18 and Dec 19 with Dec 23 and Dec 24, .*at least 20 in both\.$/.test(foot1) && /watcher and stream scans.*Prices start Nov 25/.test(foot2), foot1 + " | " + foot2);
    R.ranges["3d"].start = "2026-12-21"; await p.goto("about:blank"); await p.goto(B + "/report.html#3d"); await p.waitForSelector(".row"); const foot3 = await p.textContent("#footlead");
    ok("72 hours: the two days before the last two", /on Dec 21 and Dec 22 with Dec 23 and Dec 24,/.test(foot3) && !/Prices start/.test(foot3), foot3);
    R.ranges.week.lists = "none"; R.ranges.week.gainers = []; R.ranges.week.losers = []; await p.goto("about:blank"); await p.goto(B + "/report.html#week"); await p.waitForSelector(".row");
    ok("a week made without the sales record shows the most traded list alone", await heads() === 1 && await p.$eval("#footlead", (e) => e.hidden), await heads());
    await cx.close();
  }
  await br.close(); srv.close();
  console.log(n + " checks, " + fails.length + " failed");
  process.exit(fails.length || !n ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
