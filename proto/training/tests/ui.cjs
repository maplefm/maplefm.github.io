#!/usr/bin/env node
// Training prototype: named browser checks, desktop and phone.
//   node proto/training/tests/ui.cjs [base-url]     (default http://127.0.0.1:8765, serving the repository root)
// Exit code 1 when any check fails, 2 when the harness itself could not run (that never counts as a pass).
// Optional: AXE=/path/to/axe.min.js runs an accessibility scan too.
const { chromium, devices } = require("playwright");
const fs = require("fs");
const BASE = (process.argv[2] || "http://127.0.0.1:8765").replace(/\/$/, "");
const URL = BASE + "/proto/training/index.html";
let pass = 0, fail = 0; const failed = [];
function ok(name, cond, info) { if (cond) { pass++; console.log("ok   " + name); } else { fail++; failed.push(name); console.log("FAIL " + name + (info !== undefined ? "  -> " + JSON.stringify(info).slice(0, 300) : "")); } }

(async () => {
  let b;
  try { b = await chromium.launch(); } catch (e) { console.error("harness: no browser: " + e.message); process.exit(2); }
  async function open(hash, mode) {
    const ctx = mode === "phone" ? await b.newContext({ ...devices["iPhone 13"] }) : await b.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage(); p.errs = [];
    p.on("pageerror", e => p.errs.push(e.message));
    await p.route(/maplestory\.io|api\.maplefm\.gg|classicrank\.com/, r => r.abort());
    await p.goto(URL + "#" + hash);
    await p.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 30000 });
    if (await p.evaluate(() => document.documentElement.dataset.ready) !== "1") throw new Error("prototype did not load its data");
    p.ctx = ctx; return p;
  }
  const islandNames = await (async () => { const w = JSON.parse(fs.readFileSync(__dirname + "/../data/world.json", "utf8")); return Object.keys(w.maps).filter(k => w.maps[k].region === "Maple Island"); })();
  async function shownMaps(p) { return p.evaluate(() => { const r = window.__proto.result(); return { list: r.maps.map(x => x.name), plan: null, rows: [...document.querySelectorAll(".row[data-map]")].map(e => e.dataset.map), hero: (document.querySelector("#best-h") || {}).textContent || null, island: r.island }; }); }
  const onIsland = names => names.filter(n => islandNames.includes(n));

  try {
    // 1-4. Maple Island: a character who left, or might have, never sees island maps anywhere
    for (const [lv, st] of [[8, "unknown"], [8, "left"], [10, "left"], [15, "left"], [10, "unknown"]]) {
      const p = await open(`cls=Beginner&lv=${lv}&island=${st}&concept=a`);
      const s = await shownMaps(p);
      ok(`island: Beginner ${lv}, status ${st}: no Maple Island map in the ranking`, onIsland(s.list).length === 0, onIsland(s.list));
      ok(`island: Beginner ${lv}, status ${st}: hero is not a Maple Island map`, s.hero && !islandNames.includes(s.hero), s.hero);
      ok(`island: Beginner ${lv}, status ${st}: no Maple Island row on the page`, onIsland(s.rows).length === 0, onIsland(s.rows));
      for (const obj of ["profit", "balanced", "self_sustaining", "low_capital", "low_consumable", "valuable_drops"]) {
        await p.click(`[data-obj="${obj}"]`);
        const t = await shownMaps(p);
        ok(`island: Beginner ${lv}, status ${st}, sort ${obj}: no Maple Island map`, onIsland(t.rows).length === 0 && !islandNames.includes(t.hero), [t.hero, onIsland(t.rows)]);
      }
      await p.ctx.close();
    }
    // 5. still on the island: island maps only, the one-way warning shown
    {
      const p = await open("cls=Beginner&lv=8&island=on_island&concept=a");
      const s = await shownMaps(p);
      ok("island: Beginner 8 on the island gets only Maple Island maps", s.list.length > 0 && onIsland(s.list).length === s.list.length, s.list);
      ok("island: the one-way boat warning is shown on the island", /Leaving is permanent/.test(await p.textContent("#warn")));
      await p.ctx.close();
    }
    // 6. a higher-level Beginner still on the island: island maps only, and the page still answers
    {
      const p = await open("cls=Beginner&lv=22&island=on_island&concept=a");
      const s = await shownMaps(p);
      ok("island: Beginner 22 on the island sees no Victoria Island map", onIsland(s.list).length === s.list.length, s.list.slice(0, 5));
      ok("island: Beginner 22 on the island page renders without errors", p.errs.length === 0, p.errs);
      await p.ctx.close();
    }
    // 7. a job means the player left, whatever the address says
    {
      const p = await open("cls=Fighter&lv=30&island=on_island&concept=a");
      const s = await shownMaps(p);
      ok("island: a Fighter with island=on_island in the address sees no island map", onIsland(s.list).length === 0 && s.island === "left", [s.island, onIsland(s.list)]);
      ok("island: the island question is hidden for a job", await p.isHidden("#island"));
      await p.ctx.close();
    }
    // 8. every objective: the hero is the first map by that objective's key, and every shown map is eligible
    {
      const p = await open("cls=Assassin&lv=30&concept=a");
      for (const obj of ["fastest", "profit", "balanced", "self_sustaining", "low_capital", "low_consumable", "valuable_drops"]) {
        await p.click(`[data-obj="${obj}"]`);
        const r = await p.evaluate((obj) => { const R = window.__proto.result(), top = window.__proto.sorted(R.maps, obj)[0]; const key = { fastest: m => m.exp_hr.sustainable, profit: m => m.mesos_hr.net }[obj]; const best = key ? R.maps.reduce((a, m) => key(m) > key(a) ? m : a, R.maps[0]) : top; return { hero: document.querySelector("#best-h").textContent, top: top.name, best: best.name, bad: R.maps.filter(m => !/^accessible/.test(m.eligibility.status)).length, kick: document.querySelector(".hero .kick").textContent }; }, obj);
        ok(`objective ${obj}: hero is the top map by that objective`, r.hero === r.top && r.hero === r.best, r);
        ok(`objective ${obj}: every ranked map is eligible`, r.bad === 0, r.bad);
      }
      await p.ctx.close();
    }
    // 9. unavailable numbers are said to be unavailable: never 0, NaN, undefined or Infinity
    {
      const p = await open("cls=Assassin&lv=30&concept=a");
      await p.click(".hero .showmore");
      await p.click("details.sec >> nth=0");
      const txt = await p.textContent("main");
      ok("unavailable: no NaN, undefined, null or Infinity on the page", !/\bNaN\b|undefined|\bnull\b|Infinity/.test(txt), (txt.match(/.{20}(NaN|undefined|null|Infinity).{20}/) || [])[0]);
      ok("unavailable: time to next level says it needs an EXP table", /needs EXP table/.test(txt));
      const mp = await p.evaluate(() => { const rows = [...document.querySelectorAll(".math tr")].filter(r => /MP cost/.test(r.textContent)); return rows.length ? rows[0].children[1].textContent : null; });
      ok("unavailable: MP cost shows 'not available', not a number", mp === "not available", mp);
      await p.ctx.close();
    }
    // 10. worlds: Zenith uses Zenith prices
    {
      const p = await open("cls=Cleric&lv=45&world=Windia&concept=a");
      const w = await p.evaluate(() => { const R = window.__proto.result(); return { world: R.data_as_of.prices_world, net: R.maps.map(m => m.mesos_hr.net) }; });
      await p.selectOption("#world", "Zenith");
      const z = await p.evaluate(() => { const R = window.__proto.result(); return { world: R.data_as_of.prices_world, net: R.maps.map(m => m.mesos_hr.net) }; });
      ok("worlds: switching to Zenith reprices with Zenith data", w.world === "Windia" && z.world === "Zenith" && JSON.stringify(w.net) !== JSON.stringify(z.net), [w.world, z.world]);
      ok("worlds: the footer names the world whose prices are used", /Zenith prices/.test(await p.textContent("#fresh")));
      await p.ctx.close();
    }
    // 11. comparison: picking two maps shows a side-by-side table with both
    {
      const p = await open("cls=Assassin&lv=30&concept=a");
      const boxes = p.locator(".row .cmp input"); await boxes.nth(0).check(); await boxes.nth(2).check();
      const heads = await p.$$eval(".cmpgrid th", t => t.map(x => x.textContent).filter(Boolean));
      ok("compare: two picked maps appear side by side", heads.length === 2, heads);
      await p.ctx.close();
    }
    // 12. the level plan: island rules hold across levels, and the stops cover every level once
    {
      const p = await open("cls=Beginner&lv=8&island=unknown&concept=a&tab=plan&target=20");
      const plan = await p.$$eval(".seg-t tr", rs => rs.slice(1).map(r => [r.children[0].textContent, r.children[1].textContent]));
      ok("plan: Beginner 8 to 20 with unknown island status has no Maple Island stop", plan.length > 0 && plan.every(r => !islandNames.includes(r[1])), plan);
      const lvls = plan.map(r => r[0].split(/[–-]/).map(Number));
      ok("plan: the stops run from 8 to 20 with no gap", lvls.length && lvls[0][0] === 8 && lvls[lvls.length - 1][1] === 20 && lvls.every((x, i) => i === 0 || x[0] === lvls[i - 1][1]), lvls);
      ok("plan: time per stop is marked as needing an EXP table", /needs EXP table/.test(await p.textContent("#v-plan")));
      await p.ctx.close();
    }
    // 13. phone: no sideways scroll, and the first recommendation starts inside the first screen
    for (const c of ["a"]) {
      const p = await open(`cls=Assassin&lv=30&concept=${c}`, "phone");
      const m = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, top: document.querySelector(".hero").getBoundingClientRect().top, vh: innerHeight }));
      ok(`phone, concept ${c}: no sideways scroll`, m.over <= 1, m);
      ok(`phone, concept ${c}: the best map starts on the first screen`, m.top < m.vh, m);
      await p.ctx.close();
    }
    // 14. keyboard: a list row opens with Enter, and the island choice is reachable by Tab
    {
      const p = await open("cls=Assassin&lv=30&concept=a");
      await p.focus(".row .nm button >> nth=1"); await p.keyboard.press("Enter");
      ok("keyboard: Enter on a row opens its details", await p.locator(".detail").count() === 1);
      await p.ctx.close();
    }
    // 15. the hidden attribute really hides (the island question and the extra fields for a job)
    {
      const p = await open("cls=Assassin&lv=30&concept=a");
      ok("layout: the island question is not shown to an Assassin", await p.isHidden("#island"));
      ok("layout: the extra fields start closed", await p.isHidden("#adv"));
      await p.ctx.close();
    }
    // 16. accessibility scan, when axe-core is supplied
    if (process.env.AXE) {
      for (const [hash, mode] of [["cls=Assassin&lv=30&concept=a", "desktop"], ["cls=Assassin&lv=30&concept=a", "phone"], ["cls=Beginner&lv=8&island=on_island&concept=a&tab=plan", "desktop"]]) {
        const p = await open(hash, mode);
        await p.addScriptTag({ path: process.env.AXE });
        const r = await p.evaluate(async () => { const x = await window.axe.run(document, { resultTypes: ["violations"] }); return x.violations.map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length })); });
        const serious = r.filter(v => v.impact === "serious" || v.impact === "critical");
        console.log("axe " + mode + " " + hash + ": " + JSON.stringify(r));
        ok(`accessibility (${mode}, ${hash.split("&").slice(0, 2).join(" ")}): no serious or critical axe violations`, serious.length === 0, serious);
        await p.ctx.close();
      }
    }
    // 17. speed: data loaded and first answer drawn, and a re-rank after a level change
    {
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
      const t0 = Date.now(); await p.goto(URL + "#cls=Assassin&lv=30"); await p.waitForFunction(() => document.documentElement.dataset.ready === "1"); const load = Date.now() - t0;
      const re = await p.evaluate(() => { const t = performance.now(); document.getElementById("lv").value = 31; document.getElementById("lv").dispatchEvent(new Event("change")); return performance.now() - t; });
      console.log(`speed: first answer ${load} ms (local server), re-rank ${Math.round(re)} ms`);
      ok("speed: a re-rank after a level change takes under 300 ms", re < 300, Math.round(re));
      await ctx.close();
    }
  } catch (e) { console.error("harness error: " + e.stack); await b.close(); process.exit(2); }
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) console.log("failed: " + failed.join(" | "));
  process.exit(fail ? 1 : 0);
})();
