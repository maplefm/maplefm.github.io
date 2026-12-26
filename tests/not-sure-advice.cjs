// A price the site calls not sure gets no selling advice on the item card.
// The board's item card showed "Sells for", "List at" and "Good buy under" for every item on the new pricing, also when
// the price was a lead (older sales only) or doubted. The item pages, site search and Discord already say "No sure
// typical yet" for those (firm() false). On Dec 25 that was 93 Windia and 145 Zenith cards, e.g. Zenith Yellow Shades:
// Sells for 500K and List at 500K from 4 sales between 150K and 1M, the newest 3 days old. Rule: a doubtful
// price never drives a recommendation.
// On the recorded market, for items on the new pricing (not equipment, which opens the B1 card or a clean price):
//   1. not sure (fmFirm false): the card says "No sure typical yet" with the range, and has no Sells for, List at or
//      Good buy under;
//   2. sure: the card keeps Sells for and List at exactly as before;
//   3. the recorded market holds leads, doubted prices and sure ones, so no half passes empty; also on a phone.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/not-sure-advice.cjs      ASSETS=<dir> tests another build
const S = require("./qa/site.cjs");   // the real board on the recorded market pack, signed out
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && note !== "" ? " | " + note : ""));
const card = async (p, n) => { await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, n);
  const h = await p.waitForFunction((n) => { const ip = document.querySelector("#ip"); if (!ip || ip.dataset.item !== n || !ip.querySelector(".ih h3")) return null;
    return [...ip.querySelectorAll(".hsv")].map((d) => ((d.querySelector("dt") || {}).textContent || "") + " = " + ((d.querySelector("dd") || {}).textContent || "").replace(/\s+/g, " ").trim()); }, n, { timeout: 20000, polling: 50 });
  return h.jsonValue(); };
(async () => {
  const site = await S.start();
  for (const vp of [{ view: "desktop", tag: "computer" }, { view: "phone", tag: "phone" }]) {
    const ctx = await site.context(vp.view);
    const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("https://maplefm.gg/?equip=cur", { waitUntil: "load", timeout: 60000 }); await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && D.list.length > 50; }, null, { timeout: 90000 });
    const pick = await p.evaluate(() => { const L = window.fmD().list.filter((i) => i.v2 && i.v2.live && i.typ && i.cat !== "Weapons" && i.cat !== "Equips");
      const ns = L.filter((i) => !window.fmFirm(i.item)), su = L.filter((i) => window.fmFirm(i.item)), lead = ns.filter((i) => i.conf === "lead"), dbt = ns.filter((i) => i.conf !== "lead");
      const one = (i) => ({ n: i.item, why: i.conf === "lead" ? "a lead" : "doubted", spread: i.hi > i.lo * 1.05 });
      return { ns: lead.slice(0, 4).concat(dbt.slice(0, 4)).map(one), su: su.slice(0, 6).map((i) => i.item), nsN: ns.length, leadN: lead.length, dbtN: dbt.length, suN: su.length }; });
    ok(vp.tag + " 3. the recorded market has items on the new pricing that are not sure", pick.nsN > 0, pick.leadN + " leads, " + pick.dbtN + " doubted, " + pick.suN + " sure");
    ok(vp.tag + " 3. the not-sure ones include leads on older sales and doubted prices", pick.leadN > 0 && pick.dbtN > 0);
    ok(vp.tag + " 3. and items that are sure", pick.suN > 0);
    for (const o of pick.ns) { const h = await card(p, o.n);
      ok(vp.tag + " 1. not sure (" + o.why + "), " + o.n + ": No sure typical yet with the range it sold at, no Sells for, List at or Good buy under",
        h.some((x) => (o.spread ? /^No sure typical yet = \S+ to \S/ : /^No sure typical yet = \S/).test(x)) && !h.some((x) => /^(Sells for|List at|Good buy under) =/.test(x)), h.join(" | ")); }
    for (const n of pick.su) { const h = await card(p, n);
      ok(vp.tag + " 2. sure, " + n + ": Sells for and List at as before, no not-sure line",
        h.some((x) => /^Sells for = \S/.test(x)) && h.some((x) => /^List at = \S/.test(x)) && !h.some((x) => /^No sure typical yet/.test(x)), h.join(" | ")); }
    ok(vp.tag + " no page errors", !errs.length, errs.join(" | ").slice(0, 200));
    await ctx.close();
  }
  await site.browser.close();
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length; console.log(bad ? bad + " failed" : "all ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });
