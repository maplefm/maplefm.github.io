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
    // 8. every objective: the hero is the first map by that objective's key among maps that have the number; every shown map is eligible;
    //    and an objective no map has evidence for names no winner (Cycle 2 review: "prevent unavailable objectives from declaring a false winner")
    for (const who of ["cls=Assassin&lv=30", "cls=Fighter&lv=55", "cls=Warrior&lv=12"]) {
      const p = await open(who + "&concept=a");
      for (const obj of ["fastest", "profit", "balanced", "self_sustaining", "low_capital", "low_consumable", "valuable_drops"]) {
        await p.click(`[data-obj="${obj}"]`);
        const r = await p.evaluate((obj) => { const R = window.__proto.result(); // the test's own idea of which maps have the number, independent of the page's code
          const need = { fastest: m => m.exp_hr.sustainable != null, profit: m => m.mesos_hr.net != null, balanced: m => m.mesos_hr.net != null, self_sustaining: m => m.mesos_hr.net != null, low_capital: m => m.start_capital != null, low_consumable: m => m.mesos_hr.total_cost != null || (!!(R.objective_status && R.objective_status.basis && R.objective_status.basis !== 'all supplies') && m.mesos_hr.known_costs != null), valuable_drops: m => m.jackpot_hr != null && m.jackpot_hr > 0 }[obj];
          const sp = { ok: R.maps.filter(need) }, okl = window.__proto.sorted(sp.ok, obj), top = okl[0]; const key = { fastest: m => m.exp_hr.sustainable, profit: m => m.mesos_hr.net }[obj]; const best = key && sp.ok.length ? sp.ok.reduce((a, m) => key(m) > key(a) ? m : a, sp.ok[0]) : top; const k = document.querySelector(".hero .kick"); const os = R.objective_status; return { model_says: os ? os.evaluable : null, n: R.maps.length, ok: sp.ok.length, hero: document.querySelector("#best-h").textContent, top: top && top.name, best: best && best.name, bad: R.maps.filter(m => !/^accessible/.test(m.eligibility.status)).length, kick: k && k.textContent, rows: [...document.querySelectorAll(".list .row .rk")].slice(0, 3).map(e => e.textContent) }; }, obj);
        if (r.model_says != null) ok(`objective ${obj} (${who}): the page agrees with the model on whether there is a winner`, r.model_says === (r.ok > 0) && r.model_says === !/can't rank/.test(r.hero), r);
        if (r.ok) ok(`objective ${obj} (${who}): hero is the top map by that objective among maps that have the number`, r.hero === r.top && r.hero === r.best && /^Best for you/.test(r.kick), r);
        else ok(`objective ${obj} (${who}): no map has the number, so no winner is named and rows are unnumbered`, /can't rank/.test(r.hero) && !/Best for you/.test(r.kick || "") && r.rows.every(x => x === "–"), r);
        ok(`objective ${obj} (${who}): every ranked map is eligible`, r.bad === 0, r.bad);
      }
      await p.ctx.close();
    }
    // 8b. unknown money stays unknown: Fighter 55 by profit has no "≈0", no break-even, and the partial view is labelled as partial
    {
      const p = await open("cls=Fighter&lv=55&obj=profit&concept=a");
      const t = await p.textContent("main");
      ok("unknown profit: Fighter 55 by profit never shows a profit of 0", !/Profit\/h\s*≈?0\b/.test(t) && !/break even/i.test(t), (t.match(/.{30}Profit\/h.{30}/) || [])[0]);
      const btn = await p.$("text=Show what we can count for each map");
      ok("unknown profit: the page offers to show what it can count instead", !!btn);
      if (btn) await btn.click();
      const q = await p.evaluate(() => [...document.querySelectorAll(".row .v.m")].slice(0, 5).map(e => e.textContent));
      ok("unknown profit: the 'what we can count' view keeps profit 'not available' and labels the counted part", q.length > 0 && q.every(x => /not available/.test(x)) && q.some(x => /counted part/.test(x)), q);
      await p.ctx.close();
    }
    // 8c. zero mesos: the hero says you can't start, and offers an affordable map or the minimum you need
    {
      const p = await open("cls=Warrior&lv=12&mesos=0&obj=profit&concept=a");
      const t = await p.evaluate(() => ({ money: document.querySelector(".hero .money").textContent, aff: (document.querySelector(".hero .afford") || {}).textContent || "" }));
      ok("zero mesos: Warrior 12 with 0 mesos is told it can't start the top map", /can't start here yet/.test(t.money), t.money.slice(0, 300));
      ok("zero mesos: and is given an affordable map or the minimum needed", /You can afford|You need at least/.test(t.aff), t.aff);
      await p.ctx.close();
    }
    // 8d. the three kinds of figure: estimates carry ≈, unknowns say 'not available', and the footer explains both
    {
      const p = await open("cls=Assassin&lv=30&concept=a");
      const t = await p.evaluate(() => ({ kpis: [...document.querySelectorAll(".hero .kpi .num")].map(e => e.textContent), foot: document.querySelector("#fresh").textContent }));
      ok("figures: every hero number is an estimate (≈) or 'not available'", t.kpis.every(x => /^≈|^not available$/.test(x)), t.kpis);
      ok("figures: the footer explains ≈, 'not available' and 0", /≈ marks an estimate/.test(t.foot) && /not available/.test(t.foot) && /0 means exactly zero/.test(t.foot), t.foot);
      ok("words: no internal names on the page (thread, stand-in, provenance ids)", !/thread 0|provenance\.json|calc_version|income_coverage/.test(await p.textContent("body")));
      await p.ctx.close();
    }
    // 8e. the hero says why, shows how to get in, supplies in potions and mesos, and the next move
    {
      const p = await open("cls=Assassin&lv=30&concept=a");
      const h = await p.evaluate(() => { const q = s => (document.querySelector(".hero " + s) || {}).textContent || ""; return { why: q(".whylist"), access: q(".access"), money: q(".money"), next: q(".next"), conf: q(".conf"), thumb: !!document.querySelector(".hero .thumb svg") }; });
      ok("hero: says why it won, against the runner-up", /of the \d+ maps we can compare/.test(h.why) && /ahead of/.test(h.why), h.why);
      ok("hero: shows how to get in", /^Getting in:/.test(h.access), h.access);
      ok("hero: potions as counts and as mesos", /≈[\d,.]+K? \w+.*\(≈[\d,.]+K?\)/.test(h.money), h.money.slice(0, 200));
      ok("hero: the potion guess is explained (touch rate and HP lost per kill)", /HP per kill/.test(h.money) && /touches you on \d+% of kills/.test(h.money), h.money);
      ok("hero: confidence in plain words", /confidence/.test(h.conf), h.conf);
      ok("hero: the next move is named", /^Next:/.test(h.next), h.next);
      ok("hero: a to-scale spawn picture of the map", h.thumb);
      await p.ctx.close();
    }
    // 8e2. a partial ranking says what it leaves out: Fewest potions for a claw user ranks on potions and travel only.
    // Since Cycle 4 every supply has a price (thread 04 added star recharge prices), so the partial case is made by
    // leaving those prices out (#stars=off); the check fails if that no longer gives a partial ranking.
    {
      const p = await open("cls=Assassin&lv=30&obj=low_consumable&concept=a&stars=off");
      const t = await p.evaluate(() => ({ basis: (window.__proto.result().objective_status || {}).basis, why: (document.querySelector(".hero .whylist") || {}).textContent || "" }));
      ok("partial ranking: Fewest potions for an Assassin says it leaves out the ammunition price", t.basis && t.basis !== "all supplies" && /potions and travel only/.test(t.why), t);
      await p.ctx.close();
    }
    // 8f. numbered monster variants with the same stats (Jr. Boogie 1 and 2 on Land of Wild Boar) show once, counts added
    {
      const p = await open("cls=Assassin&lv=28&concept=a&open=Land%20of%20Wild%20Boar");
      if (await p.$(".list > .showmore")) await p.click(".list > .showmore");
      const r = await p.evaluate(() => { const d = document.querySelector(".row.open + .detail") || document.querySelector(".detail"); return d ? [...d.querySelectorAll(".mobsrow .mob b")].map(e => e.textContent) : null; });
      ok("monsters: Jr. Boogie 1 and 2 show once as 'Jr. Boogie ×6'", !!r && r.includes("Jr. Boogie ×6") && !r.some(n => /Jr\. Boogie \d/.test(n)), r);
      await p.ctx.close();
    }
    // 9. unavailable numbers are said to be unavailable: never 0, NaN, undefined or Infinity
    {
      const p = await open("cls=Assassin&lv=30&concept=a");
      await p.click(".hero .showmore");
      await p.click("details.sec >> nth=0");
      const txt = await p.textContent("main");
      ok("unavailable: no NaN, undefined, null or Infinity on the page", !/\bNaN\b|undefined|\bnull\b|Infinity/.test(txt), (txt.match(/.{20}(NaN|undefined|null|Infinity).{20}/) || [])[0]);
      const p0 = await open("cls=Assassin&lv=30&concept=a&exp=off");
      ok("unavailable: without an EXP table, time to next level says it needs one", /needs the official EXP table/.test(await p0.textContent("main")));
      const kp = await p.$$eval(".hero .kpi", ks => ks.map(k => k.textContent)).then(ks => ks.find(k => /Time to next level/.test(k)) || "");
      ok("estimate: with thread 04's EXP table, time to next level is an estimate that says the table is not yet confirmed", /≈[\d.,]+\s?[KM]? h/.test(kp) && /not yet confirmed in game/.test(kp), kp);
      // the model has no net for a map whose meso drops are mostly unmeasured: its row must say so, never show 0
      const nn = await p.evaluate(() => { const R = window.__proto.result(), x = R.maps.filter(m => m.mesos_hr.net === null)[0]; if (!x) return { none: true }; const row = document.querySelector('.row[data-map="' + CSS.escape(x.name) + '"] .v.m b'); return { name: x.name, shown: row ? row.textContent : "(row not in the top 10)" }; });
      ok("unavailable: a map with no net mesos says 'not available' in its row, not 0", nn.none || nn.shown === "not available" || nn.shown === "(row not in the top 10)", nn);
      const mp = await p.evaluate(() => { const R = window.__proto.result(), top = window.__proto.sorted(R.maps, "fastest")[0], rows = [...document.querySelectorAll(".math tr")].filter(r => /^MP/.test(r.textContent)); return { model: top.mesos_hr.mp_cost, shown: rows.length ? rows[0].children[1].textContent : null }; });
      ok("unavailable: the MP line matches the model (a cost when it has one, 'not available' when not)", mp.model == null ? mp.shown === "not available" : /^−/.test(mp.shown || ""), mp);
      await p.ctx.close();
    }
    // 10. worlds: Zenith uses Zenith prices
    {
      const p = await open("cls=Cleric&lv=45&world=Windia&concept=a");
      const w = await p.evaluate(() => { const R = window.__proto.result(); return { world: R.data_as_of.prices_world, net: R.maps.map(m => Object.assign({}, m.mesos_hr, { world: null })) }; });
      await p.selectOption("#world", "Zenith");
      const z = await p.evaluate(() => { const R = window.__proto.result(); return { world: R.data_as_of.prices_world, net: R.maps.map(m => Object.assign({}, m.mesos_hr, { world: null })) }; });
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
    // 11b. maps whose way in isn't confirmed are never ranked or the hero, only listed under their own label
    {
      const p = await open("cls=Fighter&lv=35&concept=a");
      const u = await p.evaluate(() => { const R = window.__proto.result(); return { unconf: (R.access_unconfirmed || []).map(x => x.name), ranked: R.maps.filter(x => x.eligibility.status === "unknown").map(x => x.name), hero: document.querySelector("#best-h").textContent, label: [...document.querySelectorAll("details.sec summary")].map(s => s.textContent).filter(t => /Way in not confirmed/.test(t)) }; });
      ok("access: a map with an unconfirmed way in is never ranked", u.ranked.length === 0, u.ranked);
      ok("access: a map with an unconfirmed way in is never the best pick", !u.unconf.includes(u.hero), u);
      ok("access: unconfirmed maps are listed under their own label", u.unconf.length === 0 || u.label.length === 1, u);
      await p.ctx.close();
    }
    // 11c. the stand-in (today's production formulas) still opens for comparison
    {
      const p = await open("cls=Assassin&lv=30&concept=a&model=standin");
      const m = await p.evaluate(() => ({ model: window.__proto.result().model, hero: document.querySelector("#best-h").textContent, foot: document.querySelector("#fresh").textContent }));
      ok("models: #model=standin shows the stand-in, labelled in the footer", m.model === "stand-in" && /stand-in/.test(m.foot) && !!m.hero, m);
      ok("models: the stand-in page has no script errors", p.errs.length === 0, p.errs);
      await p.ctx.close();
    }
    // 12. the level plan: island rules hold across levels, and the stops cover every level once
    {
      const p = await open("cls=Beginner&lv=8&island=unknown&concept=a&tab=plan&target=20");
      const plan = await p.$$eval(".seg-t tr", rs => rs.slice(1).filter(r => r.children.length > 2).map(r => [r.children[0].textContent.replace(/^(Now|Next): /, ""), (r.children[1].querySelector(".mapn") || r.children[1]).textContent]));
      ok("plan: Beginner 8 to 20 with unknown island status has no Maple Island stop", plan.length > 0 && plan.every(r => !islandNames.includes(r[1])), plan);
      const lvls = plan.map(r => r[0].split(/[–-]/).map(Number));
      ok("plan: the stops run from 8 to 20 with no gap", lvls.length && lvls[0][0] === 8 && lvls[lvls.length - 1][1] === 20 && lvls.every((x, i) => i === 0 || x[0] === lvls[i - 1][1]), lvls);
      const pt = await p.textContent("#v-plan"), hrs = await p.$$eval(".seg-t tr", rs => rs.slice(1).filter(r => r.children.length > 4).map(r => r.children[6].textContent));
      ok("plan: with the EXP table each stop has hours, marked as estimates from an unconfirmed table", /Hours are estimates/.test(pt) && /not yet confirmed in game/.test(pt) && hrs.some(h => /≈/.test(h)), hrs.slice(0, 4));
      const p2 = await open("cls=Beginner&lv=8&island=unknown&concept=a&tab=plan&target=20&exp=off");
      ok("plan: without an EXP table, time per stop is marked as needing one", /can.t show hours yet|approved table of how much EXP/.test(await p2.textContent("#v-plan")));
      await p.ctx.close();
    }
    {
      const p = await open("cls=Assassin&lv=25&concept=a&tab=plan&target=40");
      const rows = await p.$$eval(".seg-t tr", rs => rs.slice(1).filter(r => r.children.length > 2).map(r => [r.children[0].textContent.replace(/^(Now|Next): /, ""), r.children[2].textContent]));
      const at = L => (rows.find(r => { const [a, b] = r[0].split(/[–-]/).map(Number); return L >= a && L < b; }) || [])[1];
      ok("plan: an Assassin planned from 25 is a Thief until 30, an Assassin from 30", at(25) === "Thief" && at(29) === "Thief" && at(30) === "Assassin" && at(39) === "Assassin", rows);
      const marks = await p.evaluate(() => ({ job: [...document.querySelectorAll(".seg-t tr.jobrow")].map(r => r.textContent), next: (document.querySelector(".seg-t tr.nextstop") || {}).textContent || "" }));
      ok("plan: the job advancement and the next stop are marked", marks.job.some(t => /Level 30: job advancement to Assassin/.test(t)) && /^Next: /.test(marks.next), marks);
      await p.ctx.close();
    }
    // 12b. an unfunded route: Warrior 12 with 0 mesos by profit can't start; the page says where it fails and what it needs,
    //      and every step after that is marked as illustration with no money figures (Cycle 2 review, unfunded progression)
    {
      const p = await open("cls=Warrior&lv=12&mesos=0&obj=profit&concept=a&tab=plan&target=20");
      const r = await p.evaluate(() => ({ box: (document.querySelector(".infeasible") || {}).textContent || "", rows: [...document.querySelectorAll(".seg-t tr")].slice(1).filter(x => x.children.length > 2).map(x => ({ illus: x.classList.contains("illus"), name: x.children[1].textContent, after: x.children[5].textContent })) }));
      ok("plan: zero mesos, the page says the route can't be paid for and what the cheapest start needs", /can't pay for this route at level 12/.test(r.box) && /needs ≈[\d,.]+K? for supplies/.test(r.box), r.box);
      ok("plan: zero mesos, every step after the shortfall is marked illustration only and shows no mesos", r.rows.length > 0 && r.rows.every(x => !x.illus || (/illustration only/.test(x.name) && x.after === "—")), r.rows);
      await p.ctx.close();
    }
    {
      const p = await open("cls=Warrior&lv=12&mesos=2000000&obj=profit&concept=a&tab=plan&target=20");
      const r = await p.evaluate(() => ({ box: !!document.querySelector(".infeasible"), note: (document.querySelector(".payable") || {}).textContent || "", stop: (document.querySelector(".stopbox") || {}).textContent || "", rows: [...document.querySelectorAll(".seg-t tr")].slice(1).filter(x => x.children.length > 2).map(x => ({ illus: x.classList.contains("illus"), name: x.children[1].textContent, after: x.children[5].textContent })) }));
      // plan/3: with enough mesos but no approved EXP table the model stops dependable projection at once (insufficient_game_data);
      // the page must say why, show no shortfall, and must not call the route payable
      ok("plan: with enough mesos the route has no shortfall and is never both stopped and called payable", !r.box && (/You can pay to start/.test(r.note) || r.stop) && !(r.stop && /You can pay to start/.test(r.note)) && r.rows.length > 0 && r.rows.every(x => !/can't afford/.test(x.name)), r);
      const p3 = await open("cls=Warrior&lv=12&mesos=2000000&obj=profit&concept=a&tab=plan&target=20&exp=off");
      const st3 = await p3.evaluate(() => ({ note: (document.querySelector(".payable") || {}).textContent || "", stop: (document.querySelector(".stopbox") || {}).textContent || "" }));
      ok("plan: without an EXP table the route says it can't be counted on yet instead of calling it payable", /approved table of how much EXP/.test(st3.stop) && !/You can pay to start/.test(st3.note), st3);
      await p.ctx.close();
    }
    // 13. phone: no sideways scroll, and the first recommendation starts inside the first screen
    for (const c of ["a"]) {
      const p = await open(`cls=Assassin&lv=30&concept=${c}`, "phone");
      const m = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, top: document.querySelector(".hero").getBoundingClientRect().top, vh: innerHeight }));
      ok(`phone, concept ${c}: no sideways scroll`, m.over <= 1, m);
      ok(`phone, concept ${c}: the best map starts on the first screen`, m.top < m.vh, m);
      const o = await p.evaluate(() => [...document.querySelectorAll("[data-obj]")].map(b => { const r = b.getBoundingClientRect(); return { t: b.textContent, in: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }; }));
      ok(`phone, concept ${c}: every ranking choice is visible without scrolling sideways`, o.length === 7 && o.every(x => x.in), o);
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
    // 16a. a link that spells the world in lower case still selects it (Cycle 4: zenith in a link showed a blank picker)
    {
      const p = await open("cls=Assassin&lv=30&concept=a&world=zenith");
      const w = await p.evaluate(() => ({ sel: document.getElementById("world").value, st: window.__proto.state.world }));
      ok("worlds: a lower-case world in the link selects it", w.sel === "Zenith" && w.st === "Zenith", w);
      await p.ctx.close();
    }
    // 16b. reported meso drops (Cycle 4, owner G1/G3): shown apart and labelled as reported, never inside the profit figure
    {
      const seen = [];
      for (const h of ["cls=Fighter&lv=55&concept=a&obj=fastest", "cls=Assassin&lv=30&concept=a&obj=fastest", "cls=Cleric&lv=45&concept=a&obj=fastest", "cls=Hunter&lv=40&concept=a&obj=fastest"]) {
        const p = await open(h);
        const r = await p.evaluate(() => { const hm = (document.querySelector(".hero[data-map]") || { dataset: {} }).dataset.map, top = window.__proto.result().maps.find(m => m.name === hm) || {};
          const wr = (top.mesos_hr || {}).with_reported || null;
          return { wr, note: [...document.querySelectorAll(".hero ~ * .note.reported, .note.reported")].map(n => n.textContent)[0] || "", profit: ([...document.querySelectorAll(".hero .kpi")].find(k => /Profit an hour/.test(k.textContent)) || {}).textContent || "" }; });
        seen.push({ h, rep: r.wr && r.wr.reported_meso_hr, note: !!r.note, profit: r.profit.slice(0, 120) });
        await p.ctx.close();
      }
      const withRep = seen.filter(s => s.rep > 0);
      ok("reported: player-reported meso drops get their own note marked as reported, and only where the model has some (" + withRep.length + " of " + seen.length + " cases have some)", withRep.length > 0 && withRep.every(s => s.note) && seen.filter(s => !s.rep).every(s => !s.note), seen);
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
