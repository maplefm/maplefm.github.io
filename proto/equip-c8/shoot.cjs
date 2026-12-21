// Renders the prototypes on the recorded market pack. node proto/equip-c8/shoot.cjs <outdir> [A,B,C] [items] [views]
// DARK=1 for the dark theme. Isolated: the page is the real board, the card is replaced in the test browser only.
const S = require("../../tests/qa/site.cjs"), fs = require("fs"), path = require("path");
const [out, opts = "A,B,C", items = "Steel Slain,Work Gloves", views = "desktop,phone"] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const now = 1797310000000;
const WGX = [[12, 62e6], [13, 115e6], [14, 199e6], [15, 340e6], [16, 560e6]].map(([v, u], k) => ({ s: "Seller9" + k, u, p: u, q: 1, x: { ATT: v, SLOTS: 0, UP: 5, _ss: { v: { ok: true, su: 5, nat: {}, gain: { ATT: [v, v] }, passed: [5, 5] } } }, t: now - (k + 2) * 3.6e6, c: 3 + k * 4, r: "FM" + (2 + k * 3), sh: "Shop 0" + (9100 + k), st: "up", so: false, fake: true }));
const SEL = { "Steel Slain": { A: { sel: 35 }, B: { sel: 35 }, C: { min: 35 } }, "Work Gloves": { A: { sel: 10 }, B: { sel: "10|0" }, C: { min: 9 } } };
(async () => {
  const { browser, open } = await S.start();
  for (const view of views.split(",")) for (const item of items.split(",")) for (const opt of opts.split(",")) {
    const p = await open("/#item=" + encodeURIComponent(item), view);
    if (process.env.DARK) await p.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip .ih"); }, null, { timeout: 60000 });
    await p.waitForTimeout(2500);
    await p.addStyleTag({ path: path.join(__dirname, "proto.css") }); await p.addScriptTag({ path: path.join(__dirname, "proto.js") });
    const o = Object.assign({ view: view === "tablet" ? "desktop" : view, cond: "clean" }, (SEL[item] || {})[opt] || {}, item === "Work Gloves" ? { extra: WGX } : {});
    const r = await p.evaluate(([opt, item, o]) => window.EQP.render(opt, item, o), [opt, item, o]);
    await p.waitForTimeout(800);
    const h = await p.evaluate(() => { const ip = document.querySelector("#ip"); let sc = ip; while (sc && sc !== document.body) { const s = getComputedStyle(sc); if (/(auto|scroll)/.test(s.overflowY) && sc.scrollHeight > sc.clientHeight + 5) break; sc = sc.parentElement; } return Math.max(ip.scrollHeight, sc && sc !== document.body ? sc.scrollHeight : 0); });
    const vp = p.viewportSize(); await p.setViewportSize({ width: vp.width, height: Math.min(9000, Math.max(vp.height, h + 220)) }); await p.waitForTimeout(700);
    const f = path.join(out, `opt${opt}-${item.toLowerCase().replace(/\W+/g, "-")}-${view}${process.env.DARK ? "-dark" : ""}.png`);
    const el = await p.$("#ip"); const bb = await el.boundingBox();
    const shopY = await p.evaluate(() => { const ip = document.querySelector("#ip"), s = ip.querySelector(".q-exp .q-shop, .q-side .q-shop, .q-list .q-shop, .q-card"); return s ? Math.round(s.getBoundingClientRect().top - ip.getBoundingClientRect().top) : null; });
    r.firstShopY = shopY; r.cardH = Math.round(bb.height);
    Object.assign(r, await p.evaluate(() => { const ip = document.querySelector("#ip"); return { words: (ip.innerText || "").split(/\s+/).filter(Boolean).length, controls: ip.querySelectorAll("button,a,input,select,summary").length }; }));
    await p.screenshot({ path: f, clip: { x: Math.max(0, bb.x - 8), y: Math.max(0, bb.y - 8), width: Math.min(vp.width, bb.width + 16), height: bb.height + 16 } });
    console.log(f, JSON.stringify(r), Math.round(bb.height)); await p.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
