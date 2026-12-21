// A short phone recording of B1: pick a value, switch the order, filter, clear. node rec.cjs <outdir>
// (recorded on the market pack in the test browser; the page clock is the pack's, so ages read as they did then)
const S = require("../../../tests/qa/site.cjs"), path = require("path"), fs = require("fs");
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
(async () => {
  const { browser, open } = await S.start();
  const nc = browser.newContext.bind(browser);
  browser.newContext = (o) => nc(Object.assign(o || {}, { recordVideo: { dir: out, size: { width: 390, height: 844 } } }));
  const p = await open("/#item=Steel%20Slain", "phone");
  await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip .ih"); }, null, { timeout: 60000 });
  await p.waitForTimeout(2000);
  await p.addStyleTag({ path: path.join(__dirname, "eqb.css") });
  await p.addScriptTag({ path: path.join(__dirname, "equip-roll.js") }); await p.addScriptTag({ path: path.join(__dirname, "eqb.js") });
  await p.evaluate(() => localStorage.removeItem("fm-eq-sort"));
  await p.evaluate(() => window.EQB.render("Steel Slain", { view: "phone", sort: "B1" }));
  const t0 = Date.now(), marks = [];
  const mark = (s) => marks.push(((Date.now() - t0) / 1000).toFixed(1) + "s " + s);
  const scrollTo = (sel) => p.evaluate((s) => { const e = document.querySelector(s); if (e) e.scrollIntoView({ block: "center" }); }, sel);
  await p.waitForTimeout(1500); mark("card open");
  await scrollTo('#ip [data-row="35"]'); await p.waitForTimeout(700);
  await p.tap('#ip [data-row="35"]'); mark("tapped 35 (+1): its shops open under the row"); await p.waitForTimeout(1600);
  await scrollTo("#ip .b2-inline .b2-ctl"); await p.waitForTimeout(600);
  await p.tap('#ip [data-sort="recent"]'); mark("Most recent"); await p.waitForTimeout(1400);
  await p.tap('#ip [data-sort="cheap"]'); mark("Cheapest"); await p.waitForTimeout(1000);
  await p.tap('#ip [data-act="filters"]'); mark("Filters open"); await p.waitForTimeout(900);
  await scrollTo("#ip .b2-fp"); await p.waitForTimeout(500);
  await p.tap('#ip [data-fresh="21600000"]'); mark("seen within 6h"); await p.waitForTimeout(1100);
  await p.tap('#ip .b2-done'); mark("Done: 1 filter chip"); await p.waitForTimeout(1300);
  await p.tap('#ip .b2-chips [data-act="clear"]'); mark("Clear all"); await p.waitForTimeout(1300);
  await scrollTo('#ip [data-row="35"]'); await p.tap('#ip [data-row="35"]'); mark("tap again: closed"); await p.waitForTimeout(1200);
  const v = p.video(); await p.close(); const f = await v.path();
  fs.renameSync(f, path.join(out, "b1-phone-flow.webm")); fs.writeFileSync(path.join(out, "b1-phone-flow-steps.txt"), marks.join("\n") + "\n");
  console.log(marks.join("\n")); await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
