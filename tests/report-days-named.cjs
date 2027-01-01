// Market Close names exactly the days its totals count (Dec 2026). A week once read "Dec 14 to December 21" over the sales of seven days, a quarter
// "79 days" over 75 days with scans, and Next led to the day still running, headed Market Close.
//   NODE_PATH=$(npm root -g) node tests/report-days-named.cjs [engine] [a report.json, for its real figures]
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.join(__dirname, ".."), ENGINE = process.argv[2] || "chromium";
let bad = 0; const ok = (what, c, x) => { console.log((c ? "ok   " : "FAIL ") + what + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
// ---- made the way tools/report.py makes it: a period of n days starts n days before its end, and its totals count from the day after
const plus = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
function made() {
  const first = "2026-10-07", end = "2026-12-21", days = {}, gone = ["2026-10-20", "2026-11-02"];
  for (let d = first, i = 0; d <= "2026-12-22"; d = plus(d, 1), i++) if (!gone.includes(d)) days[d] = { day: d, gainers: [], losers: [], most_traded: [], biggest_sale: null, market: {}, categories: [], stats: { sales: 1000 + i, volume: 1e6, listings: 5000, items: 90 } };
  const ranges = {};
  for (const [key, label, n] of [["3d", "72 hours", 3], ["week", "Week", 7], ["month", "Month", 30], ["quarter", "Quarter", 91], ["year", "Year", 365], ["all", "All time", 0]]) {
    const start = n && plus(end, -n) > first ? plus(end, -n) : first, t = Object.keys(days).filter((d) => (start < d && d <= end) || (start === first && d === start));
    ranges[key] = { key, label, start, end, gainers: [], losers: [], most_traded: [], biggest_sale: null, market: {}, categories: [], stats: { sales: t.reduce((a, d) => a + days[d].stats.sales, 0), volume: 1e6, listings: 1, items: 90, days: t.length } };
  }
  return Object.assign({}, days[end], { first, days, ranges, generated: "2026-12-22T00:40:00-05:00" });
}
(async () => {
  const b = await pw[ENGINE].launch();
  for (const [name, R] of [["made up", made()], ...(process.argv[3] ? [["the file", JSON.parse(fs.readFileSync(process.argv[3], "utf8"))]] : [])]) for (const w of [390, 1280]) {
    const c = await b.newContext({ viewport: { width: w, height: 800 }, serviceWorkers: "block" }), errs = [];
    await c.route("**/*", (r) => { const u = new URL(r.request().url()); if (/report\.json$/.test(u.pathname)) return r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(R) });
      const f = path.join(ROOT, decodeURIComponent(u.pathname)); return u.hostname === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ body: fs.readFileSync(f), contentType: { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".png": "image/png" }[path.extname(f)] || "application/octet-stream" }) : r.abort(); });
    const p = await c.newPage(); p.on("pageerror", (e) => { if (!/access control|Load failed|due to/.test(e.message)) errs.push(e.message); }); const T = (q) => p.locator(q).innerText(), say = (s) => name + ", " + w + " px: " + s;
    await p.goto("https://maplefm.gg/report.html"); await p.waitForSelector(".stats");
    const long = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    ok(say("it opens on the last closed day"), (await T("#sub")).replace(/^Windia \u00b7 /, "") === long(R.day) + " \u00b7 latest report", await T("#sub")); ok(say("Next doesn't lead to a day still running"), await p.locator("#next").isDisabled());
    const lead = await T("#footlead,p.foot:not(:has(#footlead))"); ok(say("a day's lists compare it with the day before"), /day before/.test(lead) && !/period/.test(lead), lead);
    for (const k of Object.keys(R.ranges)) {
      await p.locator(`#tabs button[data-k="${k}"]`).click(); const s = await T("#sub"), g = R.ranges[k], m = s.match(/^(?:Windia \u00b7 )?(\w+ \d+) to \w+, (\w+ \d+, \d+)$/);
      const end = m && new Date(m[2] + " 12:00"), y = end && end.getFullYear(), a = m && new Date(m[1] + ", " + y + " 12:00"); if (a && a > end) a.setFullYear(y - 1);
      const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"), named = m ? Object.keys(R.days).filter((d) => d >= iso(a) && d <= iso(end)) : [];
      const sales = named.reduce((n, d) => n + R.days[d].stats.sales, 0), shown = +(await p.locator(".stats b").first().innerText()).replace(/\D/g, "");
      if (iso(a) >= Object.keys(R.days).sort()[0]) ok(say(k + ": the sales shown are the sales of the days named"), shown === sales, { s, shown, sales }); else ok(say(k + ": it starts with our first day"), iso(a) === R.first, s);
      const note = await p.locator(".note:not(.recnote)").count() ? await T(".note:not(.recnote)") : ""; if (note) ok(say(k + ": the note counts the days with scans and promises nothing more"), note.endsWith("the " + g.stats.days + " days with scans so far."), note);
      const f = await T("#footlead,p.foot:not(:has(#footlead))"); ok(say(k + ": the line under the lists says what a period compares"), /start of the period/.test(f) && (g.start === R.first) !== /the day before the sales are counted/.test(f), f);
    }
    await p.locator('#tabs button[data-k="daily"]').click(); ok(say("back on Daily the line is the day's again"), (await T("#footlead,p.foot:not(:has(#footlead))")) === lead);
    ok(say("nothing wider than the screen, no script error"), !errs.length && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), errs); await c.close();
  }
  await b.close(); console.log(bad ? "\n" + bad + " FAILED" : "\nall ok (" + ENGINE + ")"); process.exit(bad ? 1 : 0);
})();
