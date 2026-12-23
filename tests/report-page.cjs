// Market report page (report.html) in a real browser, on a made-up report file: the world is named, a day that hasn't
// closed yet is never offered, "Sales recorded" and its note always show, and with the unknown-quantity switch on the
// volume reads "At least" right before the amount with the count said apart, without the amount being cut short on a
// phone. Planted faults at the end must each make a check fail. Synthetic items only.
// Run: NODE_PATH=$(npm root -g) node tests/report-page.cjs   (exit 1 on any failure)
const pw = require("playwright"), fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.dirname(__dirname), HOST = "https://maplefm.gg/";
const CT = f => f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : f.endsWith(".js") ? "application/javascript" : f.endsWith(".png") ? "image/png" : f.endsWith(".json") ? "application/json" : "application/octet-stream";

function day(d, sales, volume, unread) {
  return { day: d, market: { value: 100, chg: 0 }, categories: [], gainers: [], losers: [],
    most_traded: [{ item: "Test Ore", sales: 40, volume: 4000000, cat: "Etc", ...(unread ? { unread: 12 } : {}) }, { item: "Test Sword", sales: 3, volume: 900000, cat: "Weapons" }],
    biggest_sale: { item: "Test Ore of Unusually Long Name", price: 500000, unread: true }, stats: { sales, volume, listings: 5000, items: 300, ...(unread != null ? { unread } : {}) } };
}
function report(on) {
  // the marks stay in the file after the switch goes off (days saved while it was on): only the flag hides them
  const days = { "2026-11-18": day("2026-11-18", 900, 1.2e9, 300), "2026-11-19": day("2026-11-19", 1000, 1.32e9, 3158),
    "2026-11-20": day("2026-11-20", 400, 0.4e9, 50) };   // the 20th hasn't closed: the report's own day is the 19th
  const wk = { ...day("2026-11-19", 95821, 12.72e9, 3158), key: "week", label: "Week", start: "2026-11-13", end: "2026-11-19" };
  wk.stats.days = 7; wk.stats.unread_days_missing = 6; wk.most_traded[0].unread_days_missing = 5;
  return { ...days["2026-11-19"], generated: "2026-11-20T08:19:28-05:00", history: [], days, first: "2026-11-18",
    ranges: { week: wk }, ...(on ? { unread_counts: true } : {}) };
}
async function page(b, site, rep, vp, hash) {
  const c = await b.newContext({ viewport: vp, deviceScaleFactor: 1 }), p = await c.newPage(), errs = [];
  p.on("pageerror", e => errs.push(String(e)));
  await p.route("**/*", r => {
    const u = r.request().url().split("?")[0];
    if (u.endsWith("/data/report.json")) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rep) });
    if (!u.startsWith(HOST)) return r.abort();
    const f = path.join(site, u.slice(HOST.length) || "index.html");
    return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: CT(f), body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" });
  });
  await p.goto(HOST + "report.html" + (hash || ""), { waitUntil: "load" }); await p.waitForTimeout(800);
  return { c, p, errs };
}
const read = p => p.evaluate(() => {
  const st = [...document.querySelectorAll(".stats > div")].map(d => ({ k: (d.querySelector("small") || {}).textContent, b: d.querySelector("b"), n: d.querySelector("em") }));
  const v = st.find(x => /meso volume/i.test(x.k || "")) || {}, s0 = st[0] || {};
  const row = [...document.querySelectorAll(".row")].find(r => /Test Ore/.test(r.textContent));
  return { sub: document.getElementById("sub").textContent, next: document.getElementById("next").disabled, first: (s0.k || "").trim(),
    vol: v.b ? v.b.textContent.trim() : null, volClip: v.b ? v.b.scrollWidth > v.b.clientWidth + 1 : null, nc: v.n ? v.n.textContent.trim() : "",
    note: !!document.querySelector(".recnote") && /^This report counts only part of the sales our scanners saw\..*can't confirm the trade went through/.test(document.querySelector(".recnote").textContent),
    big: (() => { const d = st.find(x => /biggest sale/i.test(x.k || "")); return d && d.n ? { t: d.n.textContent.trim(), clip: d.n.scrollWidth > d.n.clientWidth + 1 } : null; })(),
    ore: row ? row.textContent.replace(/\s+/g, " ").trim() : "" };
});
async function checks(site) {
  const b = await pw.chromium.launch(), res = [], ok = (n, c, x) => res.push([n, !!c, x]);
  try {
    const D = { width: 1366, height: 900 }, P = { width: 390, height: 844 };
    let { c, p, errs } = await page(b, site, report(true), D);
    let r = await read(p);
    ok("the world is named on the day view", r.sub.startsWith("Windia · "), r.sub);
    ok("the report's own day is the latest one offered", /Thursday, November 19, 2026 · latest report$/.test(r.sub) && r.next, r.sub + " next disabled " + r.next);
    ok("'Sales recorded' with the note", r.first === "Sales recorded" && r.note, r.first);
    ok("switch on: 'At least' right before the amount", /^At least\s*1\.32B$/.test(r.vol), r.vol);
    ok("switch on: the unknown count said apart", r.nc === "Quantity unknown for 3,158 sales.", r.nc);
    ok("switch on: Most traded row says 'At least' before its volume", /At least\s*4\.00M/.test(r.ore) && /quantity unknown for 12/.test(r.ore), r.ore);
    ok("no script errors", !errs.length, errs.join("; ")); await c.close();
    ({ c, p } = await page(b, site, report(true), D, "#2026-11-20")); r = await read(p);
    ok("a day that hasn't closed can't be opened by its address", !/November 20/.test(r.sub), r.sub); await c.close();
    ({ c, p } = await page(b, site, report(true), { width: 360, height: 780 })); r = await read(p);
    ok("phone 360, marks on: the biggest sale keeps its name, then the mark, nothing cut", r.big && r.big.t === "Test Ore of Unusually Long Name, quantity unknown" && !r.big.clip, JSON.stringify(r.big)); await c.close();
    ({ c, p } = await page(b, site, report(true), P, "#week")); r = await read(p);
    ok("week: the world is named", r.sub.startsWith("Windia · "), r.sub);
    ok("week, phone: the amount isn't cut short", /^At least\s*12\.72B$/.test(r.vol) && r.volClip === false, r.vol + " clipped " + r.volClip);
    ok("week: a floor when some days have no marks", r.nc === "Quantity unknown for at least 3,158 sales.", r.nc); await c.close();
    ({ c, p } = await page(b, site, report(false), D)); r = await read(p);
    ok("switch off: no 'At least' and no count", r.vol === "1.32B" && r.nc === "" && !/At least|quantity unknown/i.test(r.ore), r.vol + " | " + r.nc + " | " + r.ore);
    ok("switch off: 'Sales recorded' and the note still show", r.first === "Sales recorded" && r.note, r.first);
    ok("switch off: the biggest sale has no mark", r.big && r.big.t === "Test Ore of Unusually Long Name", JSON.stringify(r.big)); await c.close();
  } catch (e) { ok("the page ran", false, String(e)); }
  await b.close(); return res;
}
(async () => {
  let fails = 0;
  for (const [n, k, x] of await checks(ROOT)) { fails += !k; console.log((k ? "ok   " : "FAIL ") + n + (k ? "" : " | " + x)); }
  const FAULTS = [["the day filter removed", "return !j.day || d <= j.day;", "return true;"],
    ["the world dropped from the day view", '"Windia · " + dayName(day)', "dayName(day)"],
    ["the amount cut short on a phone", ".stats b.flr { white-space: normal; }", ".stats b.flr { }"],
    ["'At least' moved after the amount", 'w.appendChild(el("span", "atlw", "At least ")); w.appendChild(m);', 'w.appendChild(m); w.appendChild(el("span", "atlw", " at least"));'],
    ["the note shown only with the switch on", 'wrap.appendChild(el("p", "note recnote",', 'if (on) wrap.appendChild(el("p", "note recnote",'],
    ["marks shown with the switch off", "var on = R.unread_counts === true;", "var on = true;"],
    ["the biggest sale's mark put before the name again", "bsNote = bs ? bs.item + bsMark : \"\";", "bsNote = bs ? bsMark + bs.item : \"\";"],
    ["the biggest sale's marked line cut short", "x[1] === mv || (x[2] === bsNote && bsMark) ? \"nc\" : null", "x[1] === mv ? \"nc\" : null"],
    ["the note back to 'the sales our scanners saw, a part of each day's trading'", "This report counts only part of the sales our scanners saw.", "Sales recorded are only the sales our scanners saw, a part of each day's trading."]];
  const src = fs.readFileSync(path.join(ROOT, "report.html"), "utf8");
  for (const [n, a, z] of FAULTS) {
    if (src.split(a).length !== 2) { fails++; console.log("FAIL planted fault '" + n + "': the text to change is not there"); continue; }
    const t = fs.mkdtempSync(path.join(os.tmpdir(), "rp-"));
    for (const d of ["assets"]) if (fs.existsSync(path.join(ROOT, d))) fs.cpSync(path.join(ROOT, d), path.join(t, d), { recursive: true });
    fs.writeFileSync(path.join(t, "report.html"), src.replace(a, z));
    const res = await checks(t), ran = res.every(([k]) => k !== "the page ran") || res.some(([k, v]) => k !== "the page ran" && !v);
    const caught = res.some(([k, v]) => k !== "the page ran" && !v);
    fails += !caught; console.log((caught ? "ok   " : "FAIL ") + "planted fault caught: " + n + (ran ? "" : " (crashed: does not count)"));
    fs.rmSync(t, { recursive: true, force: true });
  }
  process.exit(fails ? 1 : 0);
})();
