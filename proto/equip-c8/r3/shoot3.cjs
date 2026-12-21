// Option B round 3: renders the prototype on the recorded market pack (the real board page, the card swapped in the
// test browser only). node proto/equip-c8/r3/shoot3.cjs <outdir> <job,job,...>
// A job is name:item:view[:key=value...], for example b1:Steel Slain:phone:sel=35  b2:Work Gloves:desktop:open=1
// DARK=1 dark theme. Keys: sel (row key), cond, sort (cheap|recent), open (filters panel), v, mode, max, fresh, listed,
// sec.CRIT, left, more, extra (none|wg|slain). Prints the card height, first shop position and words per picture.
const S = require("../../../tests/qa/site.cjs"), fs = require("fs"), path = require("path");
const [out, jobs] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const NOW = 1797310000000;
// Work Gloves the recorded market did not have: 12 to 20 ATT, all from scrolls (gloves have no ATT of their own).
// Made-up examples, marked with a diamond on the card. Prices are illustrative.
const wg = (v, u, crit, left, k, mins) => ({ s: "Seller9" + String(k).padStart(2, "0"), u, p: u, q: 1, t: NOW - mins * 6e4, c: 3 + (k % 17), r: "FM" + (1 + (k % 22)), sh: "example shop " + k, st: mins < 360 ? "up" : "old", fake: true, x: { ATT: v, CRIT: crit, WDEF: 6, SLOTS: left, UP: 5 - left } });
const EXTRA = {
  wg: [wg(12, 62e6, 1, 0, 1, 25), wg(12, 66e6, 2, 0, 2, 140), wg(13, 115e6, 1, 0, 3, 40), wg(14, 199e6, 1, 0, 4, 12), wg(14, 210e6, 2, 0, 5, 300), wg(15, 340e6, 1, 0, 6, 75), wg(16, 560e6, 1, 0, 7, 20), wg(17, 900e6, 1, 0, 8, 600), wg(20, 2.4e9, 2, 0, 9, 900)],
  // a clean 38 (+4, green), a 48 with its history confirmed (+4 natural, +10 scrolls), a 46 whose history can't be told
  // apart (+12?, grey), and a clean 39 that is past what the item is expected to roll: shown as read, grey, "(+5?)"
  slain: [{ s: "Seller9P2", u: 22e6, p: 22e6, q: 1, t: NOW - 35 * 6e4, c: 12, r: "FM4", sh: "example shop 38", st: "up", fake: true, x: { ATT: 38, SLOTS: 7, UP: 0 } },
    { s: "Seller9P3", u: 95e6, p: 95e6, q: 1, t: NOW - 80 * 6e4, c: 6, r: "FM9", sh: "example shop 48", st: "up", fake: true, x: { ATT: 48, SLOTS: 5, UP: 2 } },
    { s: "Seller9P4", u: 61e6, p: 61e6, q: 1, t: NOW - 20 * 6e4, c: 15, r: "FM12", sh: "example shop 46", st: "up", fake: true, x: { ATT: 46, SLOTS: 5, UP: 2 } },
    { s: "Seller9P1", u: 45e6, p: 45e6, q: 1, t: NOW - 50 * 6e4, c: 9, r: "FM7", sh: "example shop P", st: "up", fake: true, x: { ATT: 39, SLOTS: 7, UP: 0 } }],
};
(async () => {
  const { browser, open, VIEWS } = await S.start();
  if (process.env.DSF) for (const k of Object.keys(VIEWS)) VIEWS[k].deviceScaleFactor = +process.env.DSF;   // pictures for people: 2x
  for (const job of jobs.split(";")) {
    const [opt, item, view, ...kv] = job.split(":"), o = Object.fromEntries(kv.map((s) => s.split("=")));
    const p = await open("/#item=" + encodeURIComponent(item), view === "narrow" ? "narrow" : view);
    if (process.env.DARK) await p.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip .ih"); }, null, { timeout: 60000 });
    await p.waitForTimeout(2000);
    await p.addStyleTag({ path: path.join(__dirname, "eqb.css") });
    await p.addScriptTag({ path: path.join(__dirname, "equip-roll.js") }); await p.addScriptTag({ path: path.join(__dirname, "eqb.js") });
    const st = { f: {} };
    if (o.sel) st.sel = o.sel; if (o.cond) st.cond = o.cond; if (o.sort) st.sort = o.sort; if (o.open) st.open = true; if (o.more) st.more = true;
    if (o.v) st.f.v = +o.v; if (o.mode) st.f.mode = o.mode; if (o.max) st.f.max = +o.max; if (o.fresh) st.f.fresh = +o.fresh; if (o.listed) st.f.listed = true; if (o.left) st.f.left = +o.left;
    Object.keys(o).filter((k) => k.startsWith("sec.")).forEach((k) => { st.f.sec = st.f.sec || {}; st.f.sec[k.slice(4)] = +o[k]; });
    const extra = (o.extra || (item === "Work Gloves" ? "wg" : item === "Steel Slain" ? "slain" : "none")).split(",").flatMap((k) => EXTRA[k] || []);
    const r = await p.evaluate(([item, opts]) => { window.__item = item; window.__opts = opts; return window.EQB.render(item, opts); }, [item, { view: view === "desktop" || view === "tablet" ? "desktop" : "phone", sort: opt.toUpperCase() === "B2" ? "B2" : "B1", extra, state: st }]);
    if (o.selv) { await p.evaluate((v) => { const r = window.EQB.rows().filter((o) => String(o.c0.read.value) === v && o.asks.length)[0]; if (r) { const st = window.EQB.state(); window.EQB.render(window.__item, Object.assign({}, window.__opts, { state: Object.assign(st, { sel: r.k }) })); } }, o.selv); }
    await p.waitForTimeout(500);
    const vp = p.viewportSize();
    const h = await p.evaluate(() => document.querySelector("#ip").scrollHeight);
    await p.setViewportSize({ width: vp.width, height: Math.min(9000, Math.max(vp.height, h + 260)) }); await p.waitForTimeout(500);
    const el = await p.$("#ip"), bb = await el.boundingBox();
    const m = await p.evaluate(() => { const ip = document.querySelector("#ip"), s = ip.querySelector(".b2-shop"), t = ip.getBoundingClientRect().top;
      return { firstShopY: s ? Math.round(s.getBoundingClientRect().top - t) : null, words: (ip.innerText || "").split(/\s+/).filter(Boolean).length, rows: ip.querySelectorAll("[data-row]").length, shops: ip.querySelectorAll(".b2-shop").length,
        overflowX: Math.max(0, ip.scrollWidth - ip.clientWidth), tooSmall: [...ip.querySelectorAll("button,select,input,[data-row]")].filter((e) => { const b = e.getBoundingClientRect(); return b.width && b.height < 24; }).length }; });
    const name = `${opt}-${item.toLowerCase().replace(/\W+/g, "-")}-${view}${kv.length ? "-" + kv.join("-").replace(/[^\w.-]+/g, "_") : ""}${process.env.DARK ? "-dark" : ""}.png`;
    const f = path.join(out, name);
    await p.screenshot({ path: f, clip: { x: Math.max(0, bb.x - 8), y: Math.max(0, bb.y - 8), width: Math.min(vp.width, bb.width + 16), height: bb.height + 16 } });
    console.log(f, JSON.stringify(Object.assign({ h: Math.round(bb.height) }, r, m)), p.errs.length ? "ERR " + p.errs.join(" | ").slice(0, 300) : "");
    await p.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
