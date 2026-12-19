// Club FM training model (Dev Cycle 1, Dec 2026): eligibility first, then combat, EXP, money and ranking modes.
//   var model = TrainModel.create({ world, skills, mobs, itemdb, prices: { windia, zenith }, runs, engine, expTable });
//   model.evaluate(character, options)  -> clubfm.training.result/1 (docs/training/README.md, schema in tools/training/)
//   model.plan(character, target, objective) -> clubfm.training.plan/2: a level-by-level route with money simulated
//   model.plan_best(character, target) -> the fastest route that never runs out of money (needs an EXP table)
// Nothing here fetches: the caller passes the data in, so the page, the static builders and the tests share one model.
// Every number says where it comes from (provenance ids, tools/training/provenance.json). What no approved source gives
// is null with a reason in "unavailable", never a guess. Combat still runs on the legacy formulas in classic-dmg.js:
// their lineage is a source the project no longer allows, so every result built on them is marked provisional
// (provenance "legacy-combat") until measured replacements exist (docs/training/formula-provenance.md).
(function (root) {
  "use strict";
  var SCHEMA = "clubfm.training.result/2", PLAN_SCHEMA = "clubfm.training.plan/3", CALC = "train-model/0.3.0";
  // assumptions, each named and shown: change one here and every number that uses it moves (tests check the plumbing)
  var ASSUME = {
    carry_potions: 200,          // potions a player carries out: a restock trip every this many
    restock_trip_s: 120,         // a trip to town and back: return scroll, buy, walk back
    conservative_supply: 0.6,    // conservative EXP: share of the respawn supply one player gets (sustainable uses the engine's 0.8)
    min_sales_for_market: 3,     // fewer recent sales than this: market value unknown, not counted
    rare_pct: 1,                  // a drop rarer than this percent counts as a jackpot, not income
    min_income_coverage: 0.5,    // net mesos is stated only when measured meso drops AND measured drop rates each cover this share of kills
    play_hours_per_day: 4,       // market cap: the board's sales a day are shared over this many hours of one player's farming
    stale_price_hours: 12,       // prices older than this (by the summary's own time): market income withheld
    arrow_price_per_arrow: true, // wiki shop prices for arrows are per arrow (1-2 mesos); stars are per set and stay unknown
    restock_return_scroll: true, // each supply cycle ends with one Return Scroll - Nearest Town (400, wiki shop price) to go restock
    starter_weapon_steps: 1,     // starter preset: this many weapon steps below the best clean shop weapon
    well_watk: 6, well_acc: 10   // well-equipped preset: +6 weapon or magic attack (three successful 60% scrolls), +10 accuracy from gear
  };
  var RANK_MODES = ["fastest", "profit", "balanced", "self_sustaining", "low_capital", "low_consumable", "valuable_drops"];
  // job advancement levels: Nexon's notices for Classic World (level cap 100, 1st job at 10, 2nd at 30, no 3rd job yet)
  var ADVANCE = [
    { from: "Beginner", to: "1st job", level: 10, source: "Nexon Classic World notices, as recorded in reference/game-mechanics.md (Sources 4)" },
    { from: "1st job", to: "2nd job", level: 30, source: "Nexon Classic World notices, as recorded in reference/game-mechanics.md (Sources 4)" },
    { from: "2nd job", to: "3rd job", level: null, source: "Not released; Nexon named a test server for early 2027" }
  ];
  // ---------------------------------------------------------------- job advancement graph
  // Which job can follow which, and from what level. Built from the job ids in the approved game data (a 2nd job's id is
  // its 1st job's id plus 10, 20 or 30, e.g. Fighter 110 under Warrior 100) and Nexon's notices (1st job at 10, 2nd job
  // at 30, level cap 100, no 3rd job yet). The 2nd job quests in the approved quest data agree: quests 20000, 20100,
  // 20200 and 20300 ("The Warrior's/Magician's/Bowman's/Thief's Next Journey") are level 30 and open only to job 100,
  // 200, 300 and 400 respectively. Advancing later than the earliest level is allowed, and a Beginner may stay a
  // Beginner. Stat requirements and the instructor's test are known to exist but are not modelled: a route that
  // advances is "conditional" on them.
  var MAX_LEVEL = 100, LEVEL_CAP_SOURCE = "Nexon Classic World notices: level cap 100";
  var GRAPH_SOURCE = { levels: "Nexon Classic World notices, as recorded in reference/game-mechanics.md (Sources 4)", ids: "job ids in maplestory.io Classic World game data (skill ids)", quests: "approved quest data: 20000-20003, 20100-20103, 20200-20203, 20300-20303 (level 30, one 1st job each)" };
  var SECOND_JOB_QUEST = { 100: 20000, 200: 20100, 300: 20200, 400: 20300 };
  function makeGraph(CD) {
  var JOB_GRAPH = (function () {
    var g = {}, byBase = {};
    Object.keys(CD.JOBS).forEach(function (n) { var J = CD.JOBS[n]; if (J.base && !J.job) byBase[J.base] = n; });
    Object.keys(CD.JOBS).forEach(function (n) {
      var J = CD.JOBS[n], tier = n === "Beginner" ? 0 : J.job ? 2 : 1;
      g[n] = { job: n, job_id: tier === 0 ? 0 : tier === 1 ? J.base : J.job, tier: tier, family: J.fam,
        parent: tier === 0 ? null : tier === 1 ? "Beginner" : byBase[J.base] || null,
        min_level: tier === 0 ? 1 : tier === 1 ? ADVANCE[0].level : ADVANCE[1].level,
        quest: tier === 2 ? SECOND_JOB_QUEST[J.base] || null : null, children: [] };
    });
    Object.keys(g).forEach(function (n) { if (g[n].parent && g[g[n].parent]) g[g[n].parent].children.push(n); });
    return g;
  })();
  function ancestors(n) { var out = [], p = JOB_GRAPH[n] && JOB_GRAPH[n].parent; while (p) { out.push(p); p = JOB_GRAPH[p].parent; } return out; }
  // can a character at this level be this job at all? null when fine, else the reason
  function jobLevelProblem(job, level) {
    var n = CD.jobName(job), g = n && JOB_GRAPH[n];
    if (!g) return null;
    if (level < g.min_level) return "job: " + n + " is a " + (g.tier === 1 ? "1st" : "2nd") + " job, which starts at level " + g.min_level + " (" + GRAPH_SOURCE.levels + "); a level " + level + " character can't be one";
    return null;
  }
  // a route's job changes. path: job names (or { job, level }) in the order taken; the current job and its ancestors are
  // skipped, so ["Warrior", "Fighter"] works from Beginner, Warrior or Fighter. Each change must be to a child of the job
  // before it, at or after that child's first level. Returns { changes: [{ job, level, from }], bad: [...] }.
  function pathSchedule(ch, target) {
    var cur = CD.jobName(ch.job) || "Beginner", L0 = ch.level, out = { changes: [], bad: [] }, path = ch.path || [], at = L0;
    if (!Array.isArray(path)) { out.bad.push("path: a list of job names, or { job, level } entries"); return out; }
    var skip = [cur].concat(ancestors(cur));
    var lastSkip = Infinity;   // skip is current job first, then its ancestors: a valid prefix walks it from the end
    for (var i = 0; i < path.length; i++) {
      var e = path[i], name = CD.jobName(e && typeof e === "object" ? e.job : e), lv = e && typeof e === "object" && e.level != null ? e.level : null;
      if (!name) { out.bad.push("path[" + i + "]: unknown job " + JSON.stringify(e)); continue; }
      // the current job, or its 1st job written out as in the older [1st job, 2nd job] form, is no change; going back is refused
      if (name === "Beginner" && cur !== "Beginner") { out.bad.push("path[" + i + "]: invalid advancement " + cur + " -> Beginner (a job change can't go back)"); break; }
      // the lineage written first must be in order (Warrior, then Fighter), not shuffled ([Fighter, Warrior] is refused)
      if (skip.indexOf(name) >= 0 && !out.changes.length) { if (skip.indexOf(name) > lastSkip) { out.bad.push("path[" + i + "]: " + name + " comes after " + path[i - 1] + " in the path but before it in the job order"); break; } lastSkip = skip.indexOf(name); continue; }
      var g = JOB_GRAPH[name];
      if (g.parent !== cur) {
        var why = JOB_GRAPH[cur].children.length ? cur + " can advance only to " + JOB_GRAPH[cur].children.join(", ") : cur + " has no further job advancement in Classic World yet";
        out.bad.push("path[" + i + "]: invalid advancement " + cur + " -> " + name + " (" + why + ")"); break;
      }
      if (lv != null && !(typeof lv === "number" && lv === Math.floor(lv))) { out.bad.push("path[" + i + "].level: a whole number"); break; }
      var when = lv != null ? lv : Math.max(g.min_level, at);
      if (when < g.min_level) { out.bad.push("path[" + i + "]: invalid advancement " + cur + " -> " + name + " at level " + when + " (it opens at level " + g.min_level + ")"); break; }
      if (when < at) { out.bad.push("path[" + i + "]: " + name + " at level " + when + " comes before the previous change (level " + at + ")"); break; }
      out.changes.push({ job: name, level: when, from: cur, quest: g.quest }); cur = name; at = when;
    }
    return out;
  }
  function jobAt(ch, sched, L) { var j = CD.jobName(ch.job) || "Beginner"; sched.changes.forEach(function (c) { if (L >= c.level) j = c.job; }); return j; }
  return { JOB_GRAPH: JOB_GRAPH, ancestors: ancestors, jobLevelProblem: jobLevelProblem, pathSchedule: pathSchedule, jobAt: jobAt };
  }
  function num(x) { return typeof x === "number" && isFinite(x) ? x : null; }
  function r0(x) { return x == null ? null : Math.round(x); }

  function create(opt) {
    var CD = opt.engine || (typeof require === "function" ? require("./classic-dmg.js") : root.ClassicDmg);
    var JG = makeGraph(CD), JOB_GRAPH = JG.JOB_GRAPH, jobLevelProblem = JG.jobLevelProblem, pathSchedule = JG.pathSchedule, jobAt = JG.jobAt;
    var TA = opt.access || (typeof require === "function" ? require("./train-access.js") : root.TrainAccess);
    var W = opt.world, E = CD.Engine(opt.skills), MOBX = opt.mobs || {}, unavailableAll = [];
    if (opt.runs) try { E.calFromRuns(opt.runs.runs || opt.runs); } catch (e) {}
    var NPC = {};   // item name -> NPC sell price (game data via maplestory.io: data/itemdb.json column 6)
    ((opt.itemdb && opt.itemdb.items) || []).forEach(function (r) { if (r && r[0] && !(r[0] in NPC)) NPC[r[0]] = r[6] || 0; });
    // world -> item -> board row, reduced to what valuation needs. Public summaries only (the members' hold is already
    // applied to them); never pass a members' summary. Valuation rules agreed with thread 03 (dev-cycle-1/03/A-market).
    // NPC shop prices from the item guide (wiki shop pages, CC BY-NC-SA, item.s = [[npc, town, price, note, npc id]]):
    // item -> { price: cheapest shop, unit: the price is per piece }. Arrows are taken as priced per arrow (an assumption,
    // ASSUME.arrow_price_per_arrow: the wiki lists them at 1-2 mesos). Throwing stars are sold as a set and recharged;
    // the set size and recharge price are not in approved data, so their per-throw cost stays unknown (unit false).
    var SHOP = {};
    var GI = (opt.shops && opt.shops.items) || {};
    Object.keys(GI).forEach(function (n) { var e = GI[n], s = e && e.s; if (!Array.isArray(s) || !s.length) return; var p = Math.min.apply(null, s.map(function (x) { return x[2]; }).filter(function (x) { return typeof x === "number" && x > 0; })); if (isFinite(p)) SHOP[n] = { price: p, unit: ASSUME.arrow_price_per_arrow && /Arrows for (Bows|Crossbows)$/.test(n) }; });
    var PRICES = {};
    Object.keys(opt.prices || {}).forEach(function (w) {
      var P = PRICES[w] = {}, d = opt.prices[w]; if (!d) { PRICES[w] = null; return; }
      (d.rows || []).forEach(function (r) {
        if (!r || !r.item || !r.typ) return;
        var x = { typ: r.typ, lo: r.lo || r.typ, sales: r.salesN || 0, listings: r.n || 0, conf: r.conf || "", basis: r.basis || "", sale: r.kind ? r.kind === "sale" : (r.salesN || 0) > 0, check: !!r.check, equip: !!r.equip || /^Equip/.test(r.cat || ""), perDay: null };
        // a dropped equip is almost always clean: its price is the Clean grade, not the typical (which mixes scrolled copies)
        if (x.equip) { x.clean = null; (r.lad || []).forEach(function (g) { (g[1] || []).forEach(function (q) { if (q[0] === "Clean" && q[1] === "sold" && !x.clean) x.clean = { lo: q[2], typ: q[4], sales: q[6] || 0 }; }); }); }
        if (Array.isArray(r.dailyC) && r.dailyC.length) { var c = r.dailyC.slice(-7); x.perDay = c.reduce(function (a, d) { return a + (d[2] || 0); }, 0) / c.length; }
        else if (Array.isArray(r.daily) && r.daily.length && r.salesN) x.perDay = r.salesN / Math.max(7, r.daily.length);
        P[r.item] = x;
      });
      P.__at = d.at || null;
    });
    // Throwing-star recharge price per star, v3.0.0 (Dec 9 2026). Two lineages agree: Nexon's patch notes give the price of a
    // full recharge (Subi 250 ... Ilbi 1,761) and the v3.1.0 game data gives unitPrice x set size equal to it (Ilbi 1,760).
    // Per star thrown the cost is unitPrice. opt.starRecharge overrides (name -> mesos per star).
    var STAR_RECHARGE = opt.starRecharge || { "Subi Throwing Stars": 0.5, "Wolbi Throwing Stars": 0.7, "Mokbi Throwing Stars": 1, "Kumbi Throwing Stars": 1.2, "Tobi Throwing Stars": 1.5,
      "Steely Throwing Knives": 1.8, "Ilbi Throwing Stars": 2.2, "Hwabi Throwing Stars": 2.5, "Snowball": 0.7, "Wooden Top": 1, "Icicle": 1.2 };
    var EXPT = opt.expTable && opt.expTable.levels ? opt.expTable : null;
    if (!EXPT) unavailableAll.push({ field: "exp_to_next", reason: "No EXP-per-level table from an approved source is in the repository; maplestory.io and the wiki were not reachable from the build environment. Time to level stays unavailable until one is added with its source." });

    // ---------------------------------------------------------------- the character, as the engine sees it
    function build(ch) {
      var job = CD.jobName(ch.job) || "Beginner", L = Math.max(1, Math.min(200, ch.level | 0 || 1));
      var b = E.typical(job, L, ch.type || null);
      var preset = ch.preset || "typical"; b.preset = preset; b.assumed = [];
      if (preset === "starter") {
        Object.keys(b.gear).forEach(function (c) {
          var list = (opt.skills.weapons[c] || []).filter(function (w) { return w[1] <= L; }).sort(function (x, y) { return x[1] - y[1]; });
          var w = list[Math.max(0, list.length - 1 - ASSUME.starter_weapon_steps)]; if (w) { b.gear[c].name = w[0]; b.gear[c].watk = w[2]; b.gear[c].matk = w[3]; b.gear[c].spd = w[4]; }
        });
        b.assumed.push("starter: a clean shop weapon " + ASSUME.starter_weapon_steps + " step below the best for the level, no scrolls, no accuracy gear");
      } else if (preset === "well") {
        Object.keys(b.gear).forEach(function (c) { b.gear[c].scroll = ASSUME.well_watk; if (b.gear[c].matk) b.gear[c].matk += ASSUME.well_watk; });
        b.gearAcc = ASSUME.well_acc; b.assumed.push("well-equipped: +" + ASSUME.well_watk + " attack from scrolls, +" + ASSUME.well_acc + " accuracy from gear (assumptions, not measured)");
      } else if (preset === "custom") {
        var s = ch.stats || {}; ["str", "dex", "int", "luk"].forEach(function (k) { if (num(s[k]) != null) b[k] = s[k]; });
        if (num(s.acc)) b.accTotal = s.acc;
        if (ch.range && ch.range[1] > 0) { b.range = ch.range; b.rangeW = ch.rangeW || (CD.JOBS[job].fam === "Magician" ? "magic" : E.weaponAt(b, L)); }
        if (ch.skills) b.skills = ch.skills;
        b.assumed.push("custom: the player's own numbers where given, typical for the rest");
      } else b.assumed.push("typical: best clean shop weapon for the level, usual stat split and skill order");
      return b;
    }
    // what one unit of an item is worth in one world, decided once (thread 03's rules):
    //   liquid: NPC price, or the board's quarter-low sale price when the board calls it firm (sold, not flagged, not a
    //           lead, 3+ sales) and fresh (24h, 3d or clean basis); market_extra: what selling at typical would add (not
    //           counted in net). Asking-only and flagged prices are never income.
    function unitValue(item, world) {
      var npc = NPC[item] || 0, P = PRICES[world], r = P && P[item], out = { npc: npc, liquid: npc, via: "npc", market: null, extra: 0, perDay: null, note: null };
      if (!r) return out;
      if (r.equip) { if (!r.clean) { out.note = "equipment with no clean-grade sales"; return out; } r = { typ: r.clean.typ, lo: r.clean.lo, sales: r.clean.sales, sale: true, check: r.check, conf: r.conf, basis: r.basis, perDay: null }; }
      if (!r.sale) { out.note = "asking prices only"; return out; }
      if (r.check) { out.note = "the board flags this price"; return out; }
      out.market = r.typ; out.perDay = r.perDay;
      var firm = r.conf !== "lead" && r.sales >= ASSUME.min_sales_for_market, fresh = r.basis === "24h" || r.basis === "3d" || r.basis === "clean";
      if (firm && fresh && r.lo > npc) { out.liquid = r.lo; out.via = "market"; }
      out.extra = Math.max(0, r.typ - out.liquid);
      return out;
    }
    // money for one kill on one monster, in one world (per kill; a market cap per hour is applied in mapResult)
    function killMoney(name, world) {
      var x = MOBX[name], mz = x && x[5], drops = (x && x[6]) || [];
      var out = { meso: null, meso_src: null, npc: 0, market: 0, mnpc: 0, extra: 0, rare: 0, rare_items: [], lines: [], unrated_drops: !x || !x[6] || !x[6].length };
      if (mz && mz[1]) {
        var v = (mz[0] + mz[1]) / 2 * (mz[2] || 70) / 100;
        if (mz[3] === "wiki") { out.meso = v; out.meso_src = "wiki-meso"; } else { out.meso_legacy = v; out.meso_src = "legacy-reported-meso"; }
      }
      drops.forEach(function (d) {
        var item = d[0], pct = d[1] / 100, u = unitValue(item, world);
        if (d[1] < ASSUME.rare_pct) { out.rare += pct * (u.liquid + u.extra); out.rare_items.push({ item: item, p: pct, value_npc: u.npc, value_liquid: u.liquid, value_market: u.market, via: u.via, note: u.note }); return; }
        if (u.via === "market") { out.market += pct * u.liquid; out.mnpc += pct * u.npc; } else out.npc += pct * u.liquid;
        out.extra += pct * u.extra;
        out.lines.push({ item: item, p: pct, u: u });
      });
      return out;
    }
    function cheapest(kind, world) {
      var best = null, P = PRICES[world] || {};
      Object.keys(W.pots || {}).forEach(function (n) { var p = W.pots[n]; if (!p[kind] || p.pct) return; var fm = P[n] && P[n].typ, price = Math.min(p.npc || 1e12, fm || 1e12); if (price >= 1e12) return; var per = price / p[kind]; if (!best || per < best.per) best = { name: n, per: per, price: price, from: fm && fm < (p.npc || 1e12) ? "market" : "npc" }; });
      return best;
    }
    // incoming damage: the page's estimate (map.html touch()), moved here unchanged. Unsourced: provenance "touch-model"
    var GEAR = { Warrior: [3.5, function (L) { return 8 + 0.2 * L; }], Magician: [1.2, function (L) { return 10 + 0.4 * L; }], Bowman: [2.2, function (L) { return 15 + 0.6 * L; }], Thief: [2.2, function (L) { return 25 + 1.3 * L; }], Beginner: [1.0, function (L) { return 6 + 0.2 * L; }] };
    var TOUCH = { Warrior: 0.35, Beginner: 0.35, Magician: 0.15, Bowman: 0.15, Thief: 0.2 };
    function touch(mob, L, fam) {
      var g = GEAR[fam] || GEAR.Bowman, DEF = g[0] * L, raw = (mob.atk || 0) * 1.3;
      var dmg = Math.max(1, raw * (1 - DEF / (DEF + 300 + 2 * raw)) - (DEF / 25 + L / 10));
      var G = Math.max(0, L - mob.lv), A = (mob.acc || 1) * 100 / (5 * (G + 51)), eva = g[1](L), Ev = eva / (1 + eva / 80) / (1 + G / 40), D = A - Ev, f = 0.15 + 0.2 / (1 + Math.exp(D / 12)), c;
      if (Ev > A * (1 + f)) c = Math.min(0.03, Math.max(0.02, Math.exp((A - Ev) / 18) * 0.03)); else { var q = Ev / A; c = q <= 1 - f ? 1 : q >= 1 + f ? 0 : (1 + f - q) / (2 * f); }
      return { dmg: dmg, hit: c + (1 - c) * 0.08 };
    }

    // ---------------------------------------------------------------- one map
    // Money rule (Dev Cycle 2): a figure that rests on something unknown is null, never 0. A total is null when any part
    // of it is null. A partial figure (what is known so far) is kept apart under its own name and never ranked as a total.
    function mapResult(b, ch, h, acc, world, fam, stalePrices) {
      var m = h.m, rows = h.rows.filter(function (r) { return r.count; }), tot = 0, unavailable = [], prov = ["access-graph", "legacy-combat", "spawns", "walk-model", "respawn-model"];
      var main = null; h.rows.forEach(function (r) { if (r.ok && (!main || r.n > main.n)) main = r; });
      // EXP an hour, four ways
      var capFull = h.cap / 0.8, theo = Math.min(3600 / Math.max(h.ks, 0.001), capFull) * h.exp;
      var sust = h.eph;
      // money (per kill, spawn-weighted), only what an approved source or our own board supports
      var meso = 0, mesoKnown = 0, legacyMeso = 0, legacyKnown = 0, npc = 0, market = 0, mnpc = 0, extra = 0, rare = 0, rareItems = [], unrated = 0, n = 0, units = {};
      rows.forEach(function (r) {
        var k = killMoney(r.name, world); n += r.n;
        if (k.meso != null) { meso += k.meso * r.n; mesoKnown += r.n; } else if (k.meso_legacy != null) { legacyMeso += k.meso_legacy * r.n; legacyKnown += r.n; }
        npc += k.npc * r.n; market += k.market * r.n; mnpc += k.mnpc * r.n; extra += k.extra * r.n; rare += k.rare * r.n; if (k.unrated_drops) unrated += r.n;
        k.rare_items.forEach(function (x) { rareItems.push(x); });
        k.lines.forEach(function (l) { if (l.u.via === "market" && l.u.perDay != null) { var q = units[l.item] || (units[l.item] = { p: 0, u: l.u }); q.p += l.p * r.n; } });
      });
      tot = n || 1; meso /= tot; npc /= tot; market /= tot; mnpc /= tot; extra /= tot; rare /= tot; legacyMeso /= tot;
      var kph = h.kph, mesoShare = n ? mesoKnown / tot : 0, dropShare = n ? 1 - unrated / tot : 0;
      // the market only takes so much: units an hour above the board's sales a day / play hours a day go to the NPC instead
      var capCut = 0;
      Object.keys(units).forEach(function (it) { var q = units[it], perHr = q.p / tot * kph, cap = q.u.perDay / ASSUME.play_hours_per_day; if (perHr > cap) capCut += (perHr - cap) * (q.u.liquid - q.u.npc); });
      if (mesoShare < 1) unavailable.push({ field: "mesos_hr.meso_drops", reason: Math.round((1 - mesoShare) * 100) + "% of kills are monsters with no wiki-measured meso drop; their mesos are not counted" });
      if (dropShare < 1) unavailable.push({ field: "mesos_hr.drops", reason: Math.round((1 - dropShare) * 100) + "% of kills are monsters with no measured drop rates; their drops are not counted" });
      if (!PRICES[world]) unavailable.push({ field: "mesos_hr.market", reason: "no price data for " + world });

      // ---- supplies: HP and MP potions, ammunition, restock trips. Each in units an hour and mesos an hour
      var worst = null, worstName = null; rows.forEach(function (r) { if (!worst || (r.mob.atk || 0) > (worst.atk || 0)) { worst = r.mob; worstName = r.name; } });
      var hp = cheapest("hp", world), mpPot = cheapest("mp", world), t = worst ? touch(worst, b.lv, fam) : { dmg: 0, hit: 0 };
      var hpHr = kph * (TOUCH[fam] || 0.2) * t.hit * t.dmg, hpPots = hpHr > 0 ? (hp ? hpHr / ((W.pots[hp.name] || {}).hp || 100) : null) : 0, hpCost = hpHr > 0 ? (hp ? hpHr * hp.per : null) : 0;
      if (hpHr > 0 && !hp) unavailable.push({ field: "mesos_hr.hp_cost", reason: "no HP potion price in " + world });
      var atk = main && main.r && main.r.atk, mpCast = 0, projCast = 1;
      if (atk && atk.id !== "basic") {
        var s = opt.skills.skills[String(atk.id)], lv = atk.lv, at = function (k) { var v = s && s.lv && s.lv[k]; return Array.isArray(v) ? (v[Math.min(lv, v.length) - 1] || 0) : (v || 0); };
        mpCast = at("mp"); projCast = at("b") || 1;
      }
      var castsHr = main && main.r ? kph * main.r.casts / Math.max(main.r.hc, 0.01) : 0, mpHr = castsHr * mpCast;
      var mpPots = mpHr > 0 ? (mpPot ? mpHr / ((W.pots[mpPot.name] || {}).mp || 100) : null) : 0, mpCost = mpHr > 0 ? (mpPot ? mpHr * mpPot.per : null) : 0;
      if (mpHr > 0) unavailable.push({ field: "mesos_hr.mp_cost", reason: "an upper bound: MP regeneration is not credited (no approved source for its rate)" });
      // ammunition: arrows have a per-arrow shop price (wiki shop data); throwing stars are sold by the set and recharged,
      // stars: since Dev Cycle 4 the recharge price per star (STAR_RECHARGE) prices a claw user's ammunition
      var ammoName = atk && /^(Claw|Bow|Crossbow)$/.test(atk.w || "") ? atk.ammo || null : null, ammoHr = ammoName ? castsHr * projCast : 0, ammoPrice = null, ammoCost = 0, ammoBasis = null;
      if (ammoName) {
        var sh = SHOP[ammoName];
        if (sh && sh.unit) { ammoPrice = sh.price; ammoCost = ammoHr * sh.price; prov.push("shop-prices-wiki"); }
        else if (STAR_RECHARGE[ammoName] != null) { ammoPrice = STAR_RECHARGE[ammoName]; ammoCost = ammoHr * ammoPrice; ammoBasis = "recharge"; prov.push("star-recharge-v3"); }
        else { ammoCost = null; unavailable.push({ field: "mesos_hr.ammo_cost", reason: ammoName + ": " + (sh ? "sold by the set; the set size and recharge price are not in approved data" : "no shop price in approved data") }); }
      }
      // a restock trip every supply cycle: one Return Scroll - Nearest Town (wiki shop price), when the player uses one
      var cycleH = (function () { var mx = Math.max(hpPots || 0, mpPots || 0); return mx > 0 ? Math.min(1, ASSUME.carry_potions / mx) : 1; })();
      var scroll = ASSUME.restock_return_scroll && W.scrolls && W.scrolls.nearest ? W.scrolls.nearest.price : 0, tripsHr = (hpPots || mpPots) ? 1 / cycleH : 0, travelCost = tripsHr * scroll;
      var costHr = [hpCost, mpCost, ammoCost, travelCost].some(function (x) { return x == null; }) ? null : hpCost + mpCost + ammoCost + travelCost;
      if (costHr == null) unavailable.push({ field: "mesos_hr.total_cost", reason: "a supply has no price: " + [hpCost == null ? "HP potions" : null, mpCost == null ? "MP potions" : null, ammoCost == null ? "ammunition" : null].filter(Boolean).join(", ") + " (other_cost and net are null for the same reason)" });
      var knownCostHr = (hpCost || 0) + (mpCost || 0) + (ammoCost || 0) + travelCost;   // the part of the costs we can price
      // money to start: one supply cycle of everything, plus the fares on the way in (requirements with a cost)
      var fares = 0, faresKnown = true, acc0 = acc.maps[h.pg];
      (acc0 ? acc0.requirements : []).forEach(function (q) { if (q.code === "boat_fare" || q.code === "cab_fare") { if (q.cost == null) faresKnown = false; else fares += q.cost; } });
      var cycleCost = costHr == null ? null : costHr * cycleH, startCapital = cycleCost == null || !faresKnown ? null : cycleCost + fares;

      // ---- EXP
      var trips = tripsHr, down = Math.min(0.5, trips * ASSUME.restock_trip_s / 3600);
      var consKph = Math.min(3600 / (h.ks + h.walk), h.cap / 0.8 * ASSUME.conservative_supply) * (1 - down), cons = consKph * h.exp;
      // the respawn ceiling: h.cap is the engine's spawn supply an hour (7.56 s refill at 3 of 4 points, an unsourced
      // assumption). It rarely binds, so the result also says how close the kill rate is to it, and what EXP would be if
      // refills were twice as slow (a sensitivity, not an estimate)
      var supplyHr = h.cap, slowKph = Math.min(3600 / (h.ks + h.walk), supplyHr / 2 * 0.8), slow = slowKph * h.exp;
      var observed = null;
      ((opt.runs && (opt.runs.runs || opt.runs)) || []).forEach(function (r) { if (r.map === h.pg && Math.abs(r.level - b.lv) <= 3 && (CD.JOBS[r.job] || {}).fam === fam && r.per_hour) observed = { exp_hr: r.per_hour.exp, mesos_hr: r.hours ? Math.round(r.mesos / r.hours) : null, level: r.level, job: r.job, logged: r.logged }; });

      // ---- income
      var live = PRICES[world] && !stalePrices, mesoHr = kph * meso, npcHr = kph * npc, firmHr = live ? Math.max(0, kph * market - capCut) : null, mkHr = live ? kph * extra : null, rareHr = live ? kph * rare : null;
      if (capCut > 0 && live) unavailable.push({ field: "mesos_hr.market_firm", reason: "more of some items than the board sells: the rest valued at the NPC price" });
      if (!live) npcHr += kph * mnpc;   // without fresh prices, firm-market items still sell to the NPC
      var countedIncome = mesoHr + npcHr + (firmHr || 0);   // a floor: only what is measured and priced
      // income is complete enough to state when measured meso drops AND measured drop rates cover the threshold share of kills
      var incomeOk = n > 0 && mesoShare >= ASSUME.min_income_coverage && dropShare >= ASSUME.min_income_coverage;
      var liquid = incomeOk ? countedIncome : null;
      if (!incomeOk) unavailable.push({ field: "mesos_hr.liquid", reason: "measured meso drops cover " + Math.round(mesoShare * 100) + "% and measured drop rates " + Math.round(dropShare * 100) + "% of kills (both need " + Math.round(ASSUME.min_income_coverage * 100) + "%): income is shown only as the counted part" });
      if (rareHr != null && dropShare < ASSUME.min_income_coverage) rareHr = null;
      var net = liquid == null || costHr == null ? null : liquid - costHr;
      var netExp = net == null || mkHr == null || rareHr == null ? null : net + mkHr + rareHr;
      var gross = liquid == null || mkHr == null || rareHr == null ? null : liquid + mkHr + rareHr;
      if (net == null) unavailable.push({ field: "mesos_hr.net", reason: liquid == null ? "income incomplete (see mesos_hr.liquid)" : "a cost is unknown (see the cost fields)" });
      // Dev Cycle 4 (owner decision G1/G3): player-reported meso drops are kept and shown as a separate, lower-confidence
      // basis. "net" above stays measured-only; "with_reported" adds the reported meso drops and says how much rests on them.
      var repShare = n ? (mesoKnown + legacyKnown) / tot : 0, repOk = n > 0 && repShare >= ASSUME.min_income_coverage && dropShare >= ASSUME.min_income_coverage;
      var liquidRep = repOk ? countedIncome + kph * legacyMeso : null, netRep = liquidRep == null || costHr == null ? null : liquidRep - costHr;
      var withReported = { basis: "measured + player-reported meso drops (REPORTED)", meso_coverage: Math.round(repShare * 1000) / 1000, reported_meso_hr: r0(kph * legacyMeso), liquid: r0(liquidRep), net: r0(netRep),
        reported_share_of_liquid: liquidRep > 0 ? Math.round(kph * legacyMeso / liquidRep * 1000) / 1000 : null, adds_net: net == null && netRep != null };
      var netStatus = net != null ? "estimated" : liquid == null && costHr == null ? "income_and_costs_incomplete" : liquid == null ? "income_incomplete" : "costs_incomplete";
      var conf = "low", why = ["combat uses legacy formulas (provisional)"];
      if (b.range && b.range[1] > 0) why.push("damage from the player's own Stats window range");
      if (acc0 && acc0.status === "unknown") why.push("the way in isn't in our map data");
      if (m.mobs_partial) why.push("spawn counts incomplete");
      if (!incomeOk) why.push("income not fully measured");
      prov.push("wiki-meso", "wiki-drop-rates", "npc-sell-gamedata", "board-prices", "touch-model", "skill-mp-gamedata", "potion-npc-prices");
      return {
        map_id: m.id || null, map_key: h.pg, name: m.name || h.pg, region_id: TA.slug(m.region), near_town: m.near || null,
        access: acc0 ? { status: acc0.status, requirements: acc0.requirements, reasons: acc0.reasons } : null,
        exp_hr: { theoretical: r0(theo), sustainable: r0(sust), conservative: r0(cons), observed: observed ? observed.exp_hr : null, if_respawn_half_speed: r0(slow) },
        mesos_hr: { world: world, meso_drops: mesoKnown ? r0(mesoHr) : null, npc_sales: dropShare > 0 ? r0(npcHr) : null, market_firm: dropShare > 0 ? r0(firmHr) : null, liquid: r0(liquid), market_dependent: r0(mkHr), rare_expected: r0(rareHr), gross: r0(gross),
          rare_share: gross > 0 && rareHr != null ? Math.round(rareHr / gross * 1000) / 1000 : null,
          hp_cost: r0(hpCost), mp_cost: r0(mpCost), ammo_cost: r0(ammoCost), travel_cost: r0(travelCost), other_cost: ammoCost == null ? null : r0(ammoCost + travelCost), total_cost: r0(costHr),
          net: r0(net), net_expected: r0(netExp), net_status: netStatus,
          counted_income: r0(countedIncome), known_costs: r0(knownCostHr), net_counted_part: costHr == null ? null : r0(countedIncome - costHr),
          income_coverage: Math.round(mesoShare * 1000) / 1000, drop_coverage: Math.round(dropShare * 1000) / 1000,
          legacy_meso_not_counted: legacyMeso ? r0(kph * legacyMeso) : 0, with_reported: withReported,
          potions: { hp: hp && hp.name, hp_per_hr: hpPots == null ? null : Math.round(hpPots * 10) / 10, mp: mpPot && mpPot.name, mp_per_hr: mpPots == null ? null : Math.round(mpPots * 10) / 10 } },
        supplies: { hp: { item: hp ? hp.name : null, per_hr: hpPots == null ? null : Math.round(hpPots * 10) / 10, mesos_hr: r0(hpCost), unit_price: hp ? hp.price : null, from: hp ? hp.from : null, hp_lost_hr: r0(hpHr), touch: worst ? { monster: worstName, touch_rate: TOUCH[fam] || 0.2, hit_chance: Math.round(t.hit * 1000) / 1000, damage_per_touch: Math.round(t.dmg), class_family: fam, provenance: "touch-model", note: "unsourced estimate: one touch rate per class family (ranged and melee alike until a measured session)" } : null },
          mp: { item: mpPot ? mpPot.name : null, per_hr: mpPots == null ? null : Math.round(mpPots * 10) / 10, mesos_hr: r0(mpCost), unit_price: mpPot ? mpPot.price : null, from: mpPot ? mpPot.from : null, mp_used_hr: r0(mpHr), upper_bound: mpHr > 0 },
          ammo: { item: ammoName, per_hr: ammoName ? r0(ammoHr) : 0, mesos_hr: r0(ammoCost), unit_price: ammoPrice, basis: ammoBasis, note: ammoBasis === "recharge" ? "recharge cost per star thrown (v3.0.0); assumes the character already owns a set" : null },
          restock: { cycle_hours: Math.round(cycleH * 10000) / 10000, trips_hr: Math.round(tripsHr * 100) / 100, return_scroll: scroll, mesos_hr: r0(travelCost) },
          cycle_cost: r0(cycleCost), fares: faresKnown ? fares : null },
        kill: { hits_to_kill: main && main.r ? main.r.casts : null, hit_chance: main && main.r ? Math.round(main.r.hc * 1000) / 1000 : null, sec_per_kill: Math.round(h.ks * 100) / 100, kills_hr: r0(kph), respawn_limited: !!h.capped, supply_hr: r0(supplyHr), supply_share: supplyHr > 0 ? Math.round(kph / supplyHr * 1000) / 1000 : null, attack: atk ? atk.name : null, attempts_hr: r0(castsHr) },
        mobs: h.rows.map(function (r) { return { mob_id: r.mob.id || null, name: r.name, count: r.n, counted: !!r.count, ok: !!r.ok }; }),
        drops: rareItems, observed: observed, start_capital: r0(startCapital),
        break_even_hours: startCapital != null && net != null && net > 0 ? Math.round(startCapital / net * 100) / 100 : null,
        why: E.why(h), confidence: conf, confidence_notes: why, provenance: prov, unavailable: unavailable, rank: {}
      };
    }

    // ---------------------------------------------------------------- everything for one character
    // a character as thread 01's page (class) or thread 06's v1 context (class_id, left_maple_island, "well-equipped") sends it
    var CLASS_IDS = { 0: "Beginner", 100: "Warrior", 110: "Fighter", 120: "Page", 130: "Spearman", 200: "Magician", 210: "Fire Poison Wizard", 220: "Ice Lightning Wizard", 230: "Cleric", 300: "Bowman", 310: "Hunter", 320: "Crossbowman", 400: "Thief", 410: "Assassin", 420: "Bandit" };
    function normal(ch) {
      var c = Object.assign({}, ch || {});
      if (!c.job && c.class) c.job = c.class;
      if (!c.job && c.class_id != null) c.job = CLASS_IDS[c.class_id];
      if (c.island_status == null && "left_maple_island" in c) c.island_status = c.left_maple_island === true ? "left" : c.left_maple_island === false ? "on_island" : "unknown";
      if (c.preset === "well-equipped") c.preset = "well";
      if (typeof c.world === "string") c.world = c.world.toLowerCase();
      return c;
    }
    // inputs a model can't honestly answer for are refused with a list of what is wrong, never clamped silently
    function invalid(ch, extra) {
      var bad = [];
      if (ch.job != null && !CD.jobName(ch.job)) bad.push("job: unknown job " + JSON.stringify(ch.job));
      if (!(typeof ch.level === "number" && ch.level === Math.floor(ch.level) && ch.level >= 1 && ch.level <= 200)) bad.push("level: a whole number from 1 to 200");
      if (ch.mesos != null && !(typeof ch.mesos === "number" && isFinite(ch.mesos) && ch.mesos >= 0)) bad.push("mesos: a number 0 or more, or left out when unknown");
      if (ch.exp_pct != null && !(typeof ch.exp_pct === "number" && ch.exp_pct >= 0 && ch.exp_pct < 100)) bad.push("exp_pct: a number from 0 to under 100");
      if (ch.world != null && !/^(windia|zenith)$/.test(ch.world)) bad.push("world: windia or zenith");
      if (ch.island_status != null && !/^(on_island|left|unknown)$/.test(ch.island_status)) bad.push("island_status: on_island, left or unknown");
      if (ch.preset != null && !/^(starter|typical|well|custom)$/.test(ch.preset)) bad.push("preset: starter, typical, well-equipped or custom");
      // a job the character can't be at this level (a level 20 Fighter, a level 5 Warrior) is refused before any calculation
      if (!bad.length && ch.job != null) { var jp = jobLevelProblem(ch.job, ch.level); if (jp) bad.push(jp); }
      return bad.concat(extra || []);
    }
    function evaluate(ch, o) {
      o = o || {}; ch = normal(ch);
      var mode = o.objective || "fastest", bad = invalid(ch, RANK_MODES.concat(["custom"]).indexOf(mode) < 0 ? ["objective: one of " + RANK_MODES.concat(["custom"]).join(", ")] : []);
      if (bad.length) return { schema: SCHEMA, calc_version: CALC, status: "invalid_input", code: bad.some(isAdvancementProblem) ? "invalid_advancement" : "invalid_input", invalid: bad };
      if (ch.level > MAX_LEVEL) return { schema: SCHEMA, calc_version: CALC, status: "unsupported_level", code: "unsupported_level", reason: "level " + ch.level + " is above Classic World's level cap of " + MAX_LEVEL + " (" + LEVEL_CAP_SOURCE + ")", maps: [] };
      var world = ch.world || "windia", b = build(ch), fam = (CD.JOBS[b.job] || CD.JOBS.Beginner).fam;
      var acc = TA.evaluate(W, { job: b.job, level: b.lv, island_status: ch.island_status });
      var staleNow = staleHours(world, o.now), stalePrices = staleNow != null && staleNow > ASSUME.stale_price_hours;
      var rk = E.rankMaps(b, W, { island: acc.situation.rankAs === "on_island" }), maps = [], notRanked = [], unconfirmed = [];
      rk.fit.forEach(function (h) { var a = acc.maps[h.pg]; if (!a || !a.rankable) return; if (a.status === "unknown" && o.include_unknown_access !== true) { var u = mapResult(b, ch, h, acc, world, fam, stalePrices); u.label = "access unconfirmed: the way in isn't in our map data"; unconfirmed.push(u); notRanked.push({ map_id: a.map_id, map_key: h.pg, name: a.name, reason: "access_unknown" }); return; } maps.push(mapResult(b, ch, h, acc, world, fam, stalePrices)); });
      rk.skip.forEach(function (h) { var a = acc.maps[h.pg]; if (!a || !a.rankable || Math.abs(h.lv - b.lv) > 6) return; var f = h.fail[0]; notRanked.push({ map_id: h.m.id || null, map_key: h.pg, name: h.m.name || h.pg, reason: f ? (f.r && f.r.hc < E.HIT_BAR ? "hit_chance" : f.r && f.r.el === 0 ? "immune" : "kill_time") : "unknown", monster: f ? f.name : null, hit_chance: f && f.r ? Math.round(f.r.hc * 1000) / 1000 : null, acc_needed: f ? E.accNeeded(b.lv, f.mob) : null }); });
      var st = rankAll(maps, ch, o, mode);
      // comparable maps first, in the objective's order; then maps the objective can't judge, by EXP, with rank null
      maps.sort(function (a, c) { var ra = a.rank[mode], rc = c.rank[mode]; if (ra != null && rc != null) return ra - rc; if (ra != null) return -1; if (rc != null) return 1; return (c.exp_hr.sustainable || 0) - (a.exp_hr.sustainable || 0); });
      var unav = unavailableAll.slice(); if (!PRICES[world]) unav.push({ field: "prices", reason: "no prices for world " + world });
      // stale prices: market-dependent money is withheld (null), not shown at an old value
      if (stalePrices) { unav.push({ field: "mesos_hr.market_dependent", reason: "prices for " + world + " are " + Math.floor(staleNow) + " hours old; market and rare-drop income not counted, items valued at the NPC price" }); maps.forEach(function (x) { x.confidence_notes.push("prices stale"); }); }
      if (!st.evaluable) unav.push({ field: "objective", reason: st.message });
      return {
        schema: SCHEMA, calc_version: CALC, access_version: TA.VERSION, status: "ok", data_as_of: { world: W.built || null, wiki_copy: W.wiki_built || null, prices: PRICES[world] ? PRICES[world].__at : null },
        character: { job: b.job, level: b.lv, preset: b.preset, world: world, mesos: num(ch.mesos), island_status: acc.situation.where, ranked_as: acc.situation.rankAs, forced_left: acc.situation.forced, assumptions: b.assumed },
        objective: mode, objective_status: st, best: st.evaluable && maps.length ? maps[0].map_key : null,
        eligibility: Object.keys(acc.maps).map(function (k) { var e = acc.maps[k]; return { map_id: e.map_id, map_key: e.map_key, status: e.status, rankable: e.rankable, reasons: e.reasons, requirements: e.requirements }; }),
        maps: maps, not_ranked: notRanked, access_unconfirmed: unconfirmed.sort(function (a, c) { return (c.exp_hr.sustainable || 0) - (a.exp_hr.sustainable || 0); }), pareto: maps.filter(function (x) { return x.rank.pareto === true; }).map(function (x) { return x.map_key; }),
        assumptions: ASSUME, advancement: ADVANCE, exp_to_next: expToNext(b.lv), unavailable: unav
      };
    }
    // ranking modes. Each mode ranks only the maps whose deciding figure is known: a map with an unknown figure gets
    // rank null for that mode ("insufficient evidence"), never a place as if the figure were 0. A mode with no comparable
    // map names no winner.
    var NEEDS = {
      fastest: function (x) { return x.exp_hr.sustainable != null; },
      profit: function (x) { return x.mesos_hr.net != null; },
      balanced: function (x) { return x.exp_hr.sustainable != null && x.mesos_hr.net != null; },
      self_sustaining: function (x) { return x.mesos_hr.net != null; },
      low_capital: function (x) { return x.start_capital != null; },
      low_consumable: function (x) { return x.mesos_hr.total_cost != null; },
      valuable_drops: function (x) { return x.mesos_hr.rare_expected != null; }
    };
    NEEDS.custom = NEEDS.balanced;
    function rankAll(maps, ch, o, mode) {
      var cap = num(ch.mesos);
      var mx = { e: 1, n: 1 }; maps.forEach(function (x) { mx.e = Math.max(mx.e, x.exp_hr.sustainable || 0); if (x.mesos_hr.net != null) mx.n = Math.max(mx.n, x.mesos_hr.net); });
      var w = o.weights || { exp: 0.5, net: 0.5 };
      var key = {
        fastest: function (x) { return -x.exp_hr.sustainable; },
        profit: function (x) { return -x.mesos_hr.net; },
        balanced: function (x) { return -((w.exp || 0) * x.exp_hr.sustainable / mx.e + (w.net || 0) * Math.max(0, x.mesos_hr.net) / mx.n); },
        // pays for itself first (by EXP), then known to lose money (by EXP)
        self_sustaining: function (x) { return (x.mesos_hr.net < 0 ? 1e12 : 0) - x.exp_hr.sustainable; },
        // with mesos given: maps the player can afford first (by EXP), then the rest by what they cost to start
        low_capital: function (x) { return cap != null ? (x.start_capital > cap ? 1e12 + x.start_capital : -x.exp_hr.sustainable) : x.start_capital; },
        low_consumable: function (x) { return x.mesos_hr.total_cost; },
        valuable_drops: function (x) { return -x.mesos_hr.rare_expected; }
      };
      key.custom = key.balanced;
      // a map whose way in isn't confirmed is never ahead of one that is, in any mode (only reachable with include_unknown_access)
      var unk = function (x) { return x.access && x.access.status === "unknown" ? 1 : 0; };
      // low consumable: when no map has every supply priced and only ammunition is missing, rank on the priced part
      // (potions and travel) and say so in objective_status.basis. Never mixed: either every ranked map is full or every one is partial
      var lcPartial = !maps.some(NEEDS.low_consumable) && maps.some(function (x) { var z = x.mesos_hr; return z.ammo_cost === null && z.hp_cost != null && z.mp_cost != null && z.travel_cost != null; });
      var needs = Object.assign({}, NEEDS), lcBasis = "all supplies";
      if (lcPartial) { needs.low_consumable = function (x) { var z = x.mesos_hr; return z.ammo_cost === null && z.hp_cost != null && z.mp_cost != null && z.travel_cost != null; }; key.low_consumable = function (x) { return x.mesos_hr.known_costs; }; lcBasis = "potions and travel only: the ammunition price is not in approved data"; }
      Object.keys(key).forEach(function (k) {
        maps.forEach(function (x) { x.rank[k] = null; });
        maps.filter(needs[k]).sort(function (a, c) { return unk(a) - unk(c) || key[k](a) - key[k](c); }).forEach(function (x, i) { x.rank[k] = i + 1; });
      });
      // Pareto: among maps with a known net, no other has both more EXP and more net. Unknown net: null (not judged)
      var known = maps.filter(NEEDS.balanced);
      maps.forEach(function (x) { x.rank.pareto = NEEDS.balanced(x) ? !known.some(function (y) { return y !== x && y.exp_hr.sustainable >= x.exp_hr.sustainable && y.mesos_hr.net >= x.mesos_hr.net && (y.exp_hr.sustainable > x.exp_hr.sustainable || y.mesos_hr.net > x.mesos_hr.net); }) : null; });
      // what would move the runner-up above the leader (fastest)
      var lead = maps.slice().sort(function (a, c) { return a.rank.fastest - c.rank.fastest; });
      lead.forEach(function (x, i) { if (i === 0) return; var t = lead[0]; x.to_beat_fastest = t.exp_hr.sustainable ? Math.round(((t.exp_hr.sustainable / Math.max(1, x.exp_hr.sustainable)) - 1) * 1000) / 10 + "% more EXP an hour than now" : null; });
      var comparable = maps.filter(needs[mode]).length, ins = maps.length - comparable;
      var LABEL = { profit: "net mesos", balanced: "net mesos", custom: "net mesos", self_sustaining: "net mesos", low_capital: "starting cost", low_consumable: "supply cost", valuable_drops: "rare-drop value", fastest: "EXP" };
      return { objective: mode, evaluable: comparable > 0, comparable: comparable, insufficient_evidence: ins,
        message: comparable > 0 ? (ins ? comparable + " maps compared on " + LABEL[mode] + "; " + ins + " more lack the evidence and are listed after them, unranked" : null)
          : "No map here has a known " + LABEL[mode] + ", so this objective can't pick a winner" + (maps.length ? ". The maps are listed by EXP instead." : "."),
        alternative: comparable > 0 || !maps.length ? null : "fastest", basis: mode === "low_consumable" ? lcBasis : null };
    }
    // the summary's "at" is epoch ms on the live branch; an ISO string is accepted too. No "now" given: not checked
    function staleHours(world, now) {
      var at = PRICES[world] && PRICES[world].__at; if (!at || !now) return null;
      var t = typeof at === "number" ? at : Date.parse(at), n = typeof now === "number" ? now : Date.parse(now); return isFinite(t) && isFinite(n) ? (n - t) / 36e5 : null;
    }
    function expToNext(L) {
      if (!EXPT) return { value: null, source: null };
      var v = EXPT.levels[String(L)]; return { value: num(v), source: v != null ? EXPT.source || null : null };
    }

    // ---------------------------------------------------------------- a route from now to a target level
    // Money is simulated in supply cycles: at the start of each cycle the player buys one cycle of supplies (potions,
    // arrows, the restock scroll) with money already in hand, then earns while they last. Fares are paid when a step
    // moves to a map that needs them. A step the player can't pay for earns nothing; the route stops being an
    // executable plan at that point and says why and how much is missing. When a step's income or costs are unknown,
    // the balance from then on is unknown (null), never carried as if nothing was earned or spent.
    function stepMoney(pick, hrs, bal) {
      // returns { ok, bal (null if unknown), need (the least money that starts AND finishes this step), short, at_hours, floor }
      var z = pick.mesos_hr, cyc = pick.supplies.restock.cycle_hours || 1, cost = z.total_cost, inc = z.liquid;
      var fares = pick.supplies.fares, cycleCost = pick.supplies.cycle_cost;
      if (cycleCost == null || fares == null) return { ok: null, bal: null, need: null, why: "a cost is unknown, so funding can't be checked" };
      if (hrs == null) {
        var need0 = fares + cycleCost;
        if (bal == null) return { ok: null, bal: null, need: Math.ceil(need0), why: "the balance is already unknown" };
        return bal < need0 ? { ok: false, bal: bal, need: Math.ceil(need0), short: Math.ceil(need0 - bal), at_hours: 0, why: "can't pay for the first supplies" + (fares ? " and fares" : "") }
          : { ok: true, bal: null, need: Math.ceil(need0), why: "time on this step unknown (no EXP table), so the balance after it is unknown" };
      }
      if (inc == null) {
        // income unknown: only costs are certain. The least money that surely finishes is every cost with no income counted;
        // the least that starts is the first cycle. Funding is "true" only when even the no-income case is paid for
        var start = fares + cost * Math.min(cyc, hrs), worst = fares + cost * hrs;
        if (bal == null) return { ok: null, bal: null, need: null, why: "the balance is already unknown" };
        if (bal < start) return { ok: false, bal: bal, need: Math.ceil(start), short: Math.ceil(start - bal), at_hours: 0, why: "can't pay for the first supplies" + (fares ? " and fares" : "") };
        var floor = bal - worst;
        return { ok: floor >= 0 ? true : null, bal: null, need: null, floor: Math.round(floor), why: "income unknown: the balance after this step is unknown; the floor counts costs only" + (floor < 0 ? ", and it goes below zero, so funding depends on income we can't measure" : "") };
      }
      // cycle by cycle: buy a cycle's supplies from money in hand, then earn while they last. need = the largest
      // (fares + this cycle's purchase - what earlier cycles netted) over all cycles
      var t = 0, run = 0, need = fares, b2 = bal == null ? null : bal - fares, failAt = null;
      while (t < hrs - 1e-9) {
        var len = Math.min(cyc, hrs - t), buy = cost * len;
        need = Math.max(need, fares + buy - run);
        if (b2 != null && failAt == null) { if (b2 < buy - 1e-6) failAt = { t: t, short: buy - b2 }; else b2 = b2 - buy + inc * len; }
        run += (inc - cost) * len; t += len;
      }
      if (bal == null) return { ok: null, bal: null, need: Math.ceil(need), why: "the balance is already unknown" };
      if (failAt) return { ok: false, bal: Math.round(b2), need: Math.ceil(need), short: Math.ceil(need - bal), at_hours: Math.round(failAt.t * 100) / 100, why: failAt.t > 0 ? "runs out of money for supplies after " + (Math.round(failAt.t * 100) / 100) + " h" : "can't pay for the first supplies" + (fares ? " and fares" : "") };
      return { ok: true, need: Math.ceil(need), bal: b2 };
    }
    // route status (plan/3). The first segment the model can't stand behind stops the dependable projection: levels from
    // there on are listed as an illustration (no money, no time totals) with the reason. A route is "executable" only when
    // every level has a confirmed map, an EXP requirement, and money checked from the starting mesos with no condition.
    var ROUTE_STATUSES = ["executable", "conditional", "illustrative", "insufficient_funds", "no_eligible_location", "insufficient_game_data", "invalid_advancement", "unsupported_level", "incomplete_route"];
    var LEGACY_ROUTE_TYPE = { executable: "executable", insufficient_funds: "illustrative_after_infeasible", illustrative: "unfunded_unchecked" };
    // access requirements that can stop a player (entry rules we don't have, an unconfirmed fare). A hidden portal, a level
    // gate the character already meets, partial spawn counts and "still on the island" are information, not conditions.
    var CONDITION_CODES = ["npc_entry", "behind_npc_entry", "entrance_unknown", "no_exit", "fare_unconfirmed"];
    function isAdvancementProblem(m) { return /invalid advancement|starts at level|comes before the previous change|in the job order/.test(m); }
    function plan(ch, target, objective, po) {
      ch = normal(ch); po = po || {}; objective = objective || "fastest";
      var bad = invalid(ch, (function () { var x = []; if (!(typeof target === "number" && target === Math.floor(target) && target > (ch.level | 0) && target <= 200)) x.push("target: a whole number above the current level, up to 200"); if (RANK_MODES.concat(["custom"]).indexOf(objective) < 0) x.push("objective: one of " + RANK_MODES.concat(["custom"]).join(", ")); if (ch.path != null && !Array.isArray(ch.path)) x.push("path: a list of job names, or { job, level } entries"); return x; })());
      var sched = bad.length ? { changes: [], bad: [] } : pathSchedule(ch, target);
      bad = bad.concat(sched.bad);
      if (bad.length) { var adv = bad.some(isAdvancementProblem); return { schema: PLAN_SCHEMA, calc_version: CALC, status: "invalid_input", route_status: adv ? "invalid_advancement" : "incomplete_route", route_type: "not_executable", executable: false, invalid: bad, stopped_at: { level: ch.level, status: adv ? "invalid_advancement" : "incomplete_route", why: bad.join("; ") } }; }
      var L0 = ch.level, T = target, bal = num(ch.mesos), levels = [], warnings = [], conds = [], first = { infeasible: null, money_unknown: null, objective_unavailable: [] }, timeKnown = !!EXPT, totalH = 0, depH = 0, prevMap = null, prevPick = null, prevIsl = null, stop = null;
      var job0 = CD.jobName(ch.job) || "Beginner";
      function stopAt(L, status, why) { if (!stop) stop = { level: L, status: status, why: why }; }
      function off(lvl) { lvl.dependable = false; lvl.illustrative = true; lvl.mesos_at_start = lvl.mesos_at_start == null ? null : lvl.mesos_at_start; lvl.mesos_at_end = null; bal = null; levels.push(lvl); }
      if (!sched.changes.length) JG.JOB_GRAPH[job0].children.forEach(function (k) { var m = JG.JOB_GRAPH[k].min_level; if (m < T && !warnings.some(function (w) { return w.indexOf("stays a " + job0) >= 0; })) warnings.push("No job change in the path: the character stays a " + job0 + " through level " + (T - 1) + " (advancing from level " + Math.max(m, L0) + " is allowed, not required)."); });
      for (var L = L0; L < T; L++) {
        var job = jobAt(ch, sched, L), c = Object.assign({}, ch, { level: L, job: job });
        delete c.path;
        if (sched.changes.length && job !== "Beginner") c.island_status = "left";
        sched.changes.forEach(function (cg) { if (cg.level === L) { warnings.push("Level " + L + ": " + cg.from + " -> " + cg.job + " (" + GRAPH_SOURCE.levels + (cg.quest ? "; 2nd job quest chain from " + cg.quest : "") + "). Stat requirements and the instructor's test are not modelled."); conds.push({ level: L, levels: [L], kind: "advancement", what: cg.from + " -> " + cg.job }); } });
        var lvl = { level: L, job: job };
        if (L >= MAX_LEVEL) { stopAt(L, "unsupported_level", "level " + L + " is at or above Classic World's level cap of " + MAX_LEVEL + " (" + LEVEL_CAP_SOURCE + ")"); lvl.map_key = null; lvl.reason = "above the level cap"; off(lvl); continue; }
        var r = evaluate(c, { objective: objective, now: ch.now });
        if (r.status !== "ok") { stopAt(L, "incomplete_route", "level " + L + " as " + job + " can't be evaluated: " + (r.invalid || [r.reason]).join("; ")); lvl.map_key = null; lvl.reason = "can't be evaluated"; off(lvl); continue; }
        lvl.job = r.character.job;
        var ordered = r.objective_status.evaluable ? r.maps.filter(function (x) { return x.rank[objective] != null; }) : [];
        var mode = objective;
        if (!ordered.length && r.maps.length) { ordered = r.maps.slice().sort(function (a, b2) { return a.rank.fastest - b2.rank.fastest; }); mode = "fastest"; lvl.objective_unavailable = r.objective_status.message; first.objective_unavailable.push(L); }
        if (!ordered.length) { stopAt(L, "no_eligible_location", "no map with confirmed access fits a level " + L + " " + lvl.job + (r.character.ranked_as === "on_island" ? " on Maple Island" : "") + " with this build"); lvl.map_key = null; lvl.reason = "nothing fits this level for this build"; off(lvl); continue; }
        // leaving the island (a Beginner on the island who takes a job): the Southperry ship fare
        var isl = r.character.ranked_as === "on_island", boat = prevIsl === true && !isl ? shipFare() : 0;
        var need = expToNext(L).value, frac = L === L0 ? 1 - (num(ch.exp_pct) || 0) / 100 : 1;
        var hoursOn = function (x) { return need != null && x.exp_hr.sustainable ? need * frac / x.exp_hr.sustainable : null; };
        var pick = ordered[0], why = mode === objective ? objective : "fastest (" + objective + " can't be judged here)", mres = null, startBal = stop ? null : bal;
        // funding, only while the route is dependable and the balance known: the best map the player can actually pay for
        if (!stop && bal != null) {
          var balIn = bal - boat, tried = [];
          for (var i = 0; i < ordered.length; i++) {
            var x = ordered[i], fare = sameRegion(prevPick, x) ? Object.assign({}, x, { supplies: Object.assign({}, x.supplies, { fares: 0 }) }) : x;
            var res = stepMoney(fare, hoursOn(x), balIn);
            tried.push({ map_key: x.map_key, ok: res.ok, short: res.short, need: res.need, at_hours: res.at_hours });
            if (res.ok !== false) { pick = x; mres = res; if (i > 0) why = (mode === objective ? objective : "fastest") + " among maps the character can pay for (the best one needs " + tried[0].short + " more mesos)"; break; }
          }
          if (!mres) {
            // nothing affordable: the route stops here. Report the smallest amount that would start one
            var cheap = tried.filter(function (t2) { return t2.need != null; }).sort(function (a, c2) { return a.need - c2.need; })[0] || null;
            first.infeasible = { level: L, available: Math.round(balIn), minimum_funding: cheap ? cheap.need : null, minimum_to_start: cheap ? { map_key: cheap.map_key, mesos: cheap.need, shortfall: cheap.need - Math.round(balIn) } : null,
              best_pick: ordered[0].map_key, best_pick_needs: tried[0].need, runs_out_after_hours: tried[0].at_hours || 0,
              why: "no map at level " + L + " can be paid for through the level with " + Math.round(balIn) + " mesos" + (cheap ? "; the cheapest needs " + cheap.need : "") };
            stopAt(L, "insufficient_funds", first.infeasible.why);
          }
        }
        // without the level's EXP requirement only the start can be paid for or not (checked above); the rest can't be projected
        if (need == null) stopAt(L, "insufficient_game_data", EXPT ? "no EXP requirement for level " + L + " in the EXP table" : "no EXP table from an approved source, so time and money through each level can't be projected");
        var hrs = hoursOn(pick);
        if (hrs == null) timeKnown = false; else totalH += hrs;
        lvl.map_key = pick.map_key; lvl.name = pick.name; lvl.chosen_for = why; lvl.exp_hr = pick.exp_hr.sustainable; lvl.net_mesos_hr = pick.mesos_hr.net; lvl.net_status = pick.mesos_hr.net_status;
        lvl.start_capital = pick.start_capital; lvl.hours = hrs == null ? null : Math.round(hrs * 1000) / 1000; lvl.access = pick.access && pick.access.status; lvl.requirements = pick.access ? pick.access.requirements : [];
        lvl.boat_fare = boat || 0;
        lvl.mesos_at_start = startBal == null ? null : Math.round(startBal);
        if (mres && !stop) {
          lvl.funded = mres.ok; lvl.funding_note = mres.why || null;
          if (mres.bal == null && first.money_unknown == null) first.money_unknown = { level: L, why: mres.why };
          bal = mres.bal; lvl.mesos_at_end = bal == null ? null : Math.round(bal); if (mres.floor != null) lvl.mesos_floor_at_end = mres.floor;
        } else { lvl.funded = first.infeasible ? false : null; lvl.mesos_at_end = null; if (!stop && bal == null && first.money_unknown == null) first.money_unknown = { level: L, why: ch.mesos == null ? "starting mesos not given" : "the balance became unknown earlier" }; }
        lvl.fares_paid = sameRegion(prevPick, pick) ? 0 : pick.supplies.fares; prevMap = pick.map_key; prevPick = pick; prevIsl = isl;
        if (stop) { off(lvl); continue; }
        lvl.dependable = true; lvl.illustrative = false;
        if (depH != null) depH = hrs == null ? null : depH + hrs;
        var gating = pick.access && pick.access.status === "accessible_with_requirements" ? (pick.access.requirements || []).filter(function (q) { return CONDITION_CODES.indexOf(q.code) >= 0; }) : [];
        if (gating.length) { var cw = pick.name + ": " + gating.map(function (q) { return q.text || q.code; }).join("; "), ce = conds.filter(function (q) { return q.kind === "access" && q.what === cw; })[0]; if (ce) ce.levels.push(L); else conds.push({ level: L, levels: [L], kind: "access", what: cw }); }
        levels.push(lvl);
      }
      // group consecutive levels on the same map, job and reason; keep each level's own numbers inside the step
      var steps = [];
      levels.forEach(function (l) {
        var s2 = steps[steps.length - 1];
        if (s2 && s2.map_key === l.map_key && s2.job === l.job && s2.chosen_for === (l.chosen_for || null) && s2.reason === (l.reason || null) && !!s2.illustrative === !!l.illustrative) {
          s2.to = l.level + 1; s2.levels.push(l); s2.hours = s2.hours == null || l.hours == null ? null : Math.round((s2.hours + l.hours) * 1000) / 1000;
          s2.exp_hr_range = [Math.min(s2.exp_hr_range[0], l.exp_hr), Math.max(s2.exp_hr_range[1], l.exp_hr)]; s2.mesos_at_end = l.mesos_at_end;
        } else steps.push({ from: l.level, to: l.level + 1, job: l.job, map_key: l.map_key, name: l.name || null, chosen_for: l.chosen_for || null, reason: l.reason || null, exp_hr_range: [l.exp_hr, l.exp_hr], hours: l.hours == null ? null : l.hours, start_capital: l.start_capital, mesos_at_start: l.mesos_at_start, mesos_at_end: l.mesos_at_end, funded: l.funded, dependable: !!l.dependable, illustrative: !!l.illustrative, access: l.access, requirements: l.requirements, levels: [l] });
      });
      var moneyKnown = ch.mesos != null && !first.money_unknown;
      var status = stop ? stop.status : ch.mesos == null ? "illustrative" : first.money_unknown || conds.length ? "conditional" : "executable";
      var legacy = LEGACY_ROUTE_TYPE[status] || (status === "conditional" ? (moneyKnown ? "executable" : "executable_with_unknown_money") : "not_executable");
      var unav = [];
      // plan/2 readers look for field "hours"; "total_hours" is kept for plan/3 readers that already use it.
      if (stop) { var stopWhy = "the route stops being dependable at level " + stop.level + " (" + stop.status + "): " + stop.why; unav.push({ field: "hours", reason: stopWhy }); unav.push({ field: "total_hours", reason: stopWhy }); }
      else if (!EXPT) unav.push({ field: "hours", reason: "no EXP table from an approved source" });
      else if (!timeKnown) unav.push({ field: "hours", reason: "a level in the route has no hours" });
      if (first.money_unknown) unav.push({ field: "end_mesos", reason: "from level " + first.money_unknown.level + ": " + first.money_unknown.why });
      if (first.objective_unavailable.length) unav.push({ field: "objective", reason: objective + " can't be judged at level" + (first.objective_unavailable.length > 1 ? "s " : " ") + compress(first.objective_unavailable) + ": those steps follow EXP instead" });
      var depTo = stop ? stop.level : T;
      return { schema: PLAN_SCHEMA, calc_version: CALC, status: "ok", method: "greedy", from: L0, to: T, objective: objective,
        route_status: status, route_type: legacy, executable: status === "executable",
        stopped_at: stop, dependable_to: depTo, dependable_hours: depTo > L0 && depH != null && EXPT ? Math.round(depH * 1000) / 1000 : null,
        conditions: conds, job_changes: sched.changes, infeasible: first.infeasible, steps: steps,
        total_hours: !stop && timeKnown ? Math.round(totalH * 1000) / 1000 : null,
        end_mesos: (status === "executable" || (status === "conditional" && moneyKnown)) && timeKnown && bal != null ? Math.round(bal) : null,
        advancement: warnings, unavailable: unav,
        note: "Each level takes the objective's best map the character can pay for at that moment (greedy). It is not shown to be the best whole route; see plan_best for a funded fastest route. Levels from stopped_at on are an illustration only." };
    }
    // fares: the access graph prices each map's way in from Lith Harbor. A step pays them when it moves to another region
    // (a map in the region the character is already in costs nothing more). The way back (e.g. Florina to Lith) has no
    // confirmed fare and is not charged: an approximation, listed in the plan's assumptions.
    function sameRegion(a, b) { return !!a && !!b && a.region_id != null && a.region_id === b.region_id; }
    function shipFare() { var s2 = (W.boats || []).filter(function (x) { return x[0] === "Southperry"; })[0]; return s2 && s2[2] != null ? s2[2] : 0; }
    function compress(a) { var out = [], s0 = a[0], p = a[0]; for (var i = 1; i <= a.length; i++) { if (a[i] === p + 1) { p = a[i]; continue; } out.push(s0 === p ? String(s0) : s0 + "-" + p); s0 = p = a[i]; } return out.join(", "); }

    // ---------------------------------------------------------------- the fastest funded route (resource-constrained)
    // Labels per level: (map, hours so far, balance). A label is dropped when another reaches the same level on the same
    // map with no more hours and no less money. Each level tries every comparable map the balance can pay for. This finds
    // the minimum total time among routes that never run out of money, for the maps and numbers given (tests compare it
    // with brute force on small cases). It needs an EXP table, starting mesos, and known money on every map it uses; maps
    // with unknown money are not used, because funding through them can't be checked.
    function planBest(ch, target, po) {
      ch = normal(ch); po = po || {};
      var bad = invalid(ch, (function () { var x = []; if (!(typeof target === "number" && target === Math.floor(target) && target > (ch.level | 0) && target <= 200)) x.push("target: a whole number above the current level, up to 200"); if (ch.mesos == null) x.push("mesos: needed for a funded route"); if (!EXPT) x.push("an EXP table is needed for a funded route"); return x; })());
      var sched = bad.length ? { changes: [], bad: [] } : pathSchedule(ch, target);
      bad = bad.concat(sched.bad);
      if (bad.length) { var adv = bad.some(isAdvancementProblem); return { schema: PLAN_SCHEMA, calc_version: CALC, status: "invalid_input", route_status: adv ? "invalid_advancement" : "incomplete_route", route_type: "not_executable", executable: false, invalid: bad, method: "best_funded" }; }
      function stopped(L, st, why) { return { schema: PLAN_SCHEMA, calc_version: CALC, status: st === "insufficient_funds" ? "infeasible" : "unavailable", method: "best_funded", route_status: st, route_type: st === "insufficient_funds" ? "illustrative_after_infeasible" : "not_executable", executable: false, stopped_at: { level: L, status: st, why: why }, reason: why, infeasible: st === "insufficient_funds" ? { level: L, why: why } : null }; }
      var L0 = ch.level, T = target, maxLabels = po.max_labels || 60, labels = [{ map: null, region: null, h: 0, bal: ch.mesos, isl: null, trail: [] }];
      for (var L = L0; L < T; L++) {
        var job = jobAt(ch, sched, L), c = Object.assign({}, ch, { level: L, job: job });
        delete c.path;
        if (sched.changes.length && job !== "Beginner") c.island_status = "left";
        if (L >= MAX_LEVEL) return stopped(L, "unsupported_level", "level " + L + " is at or above Classic World's level cap of " + MAX_LEVEL);
        var r = evaluate(c, { objective: "fastest", now: ch.now });
        if (r.status !== "ok") return stopped(L, "incomplete_route", "level " + L + " as " + job + " can't be evaluated");
        if (!r.maps.length) return stopped(L, "no_eligible_location", "no map with confirmed access fits a level " + L + " " + job + " with this build");
        var need = expToNext(L).value, frac = L === L0 ? 1 - (num(ch.exp_pct) || 0) / 100 : 1;
        if (need == null) return stopped(L, "insufficient_game_data", "no EXP requirement for level " + L);
        var cands = r.maps.filter(function (x) { return x.mesos_hr.net != null && x.supplies.cycle_cost != null && x.supplies.fares != null && x.exp_hr.sustainable > 0; });
        var isl = r.character.ranked_as === "on_island", next = [];
        labels.forEach(function (lb) {
          var boat = lb.isl === true && !isl ? shipFare() : 0;
          cands.forEach(function (x) {
            var hrs = need * frac / x.exp_hr.sustainable, xs = lb.region != null && lb.region === x.region_id ? Object.assign({}, x, { supplies: Object.assign({}, x.supplies, { fares: 0 }) }) : x;
            var res = stepMoney(xs, hrs, lb.bal - boat);
            if (res.ok !== true || res.bal == null) return;
            next.push({ map: x.map_key, region: x.region_id, h: lb.h + hrs, bal: res.bal, isl: isl, trail: lb.trail.concat([{ level: L, map_key: x.map_key, hours: Math.round(hrs * 1000) / 1000, mesos_at_end: Math.round(res.bal) }]) });
          });
        });
        if (!next.length) return stopped(L, cands.length ? "insufficient_funds" : "insufficient_game_data", cands.length ? "no funded route reaches level " + (L + 1) + " from the starting mesos with maps whose money is known" : "no map at level " + L + " has known money, so no funded route can be checked");
        // keep the non-dominated labels per map (fewer hours, more money), then the best overall up to the cap
        var byMap = {};
        next.forEach(function (lb) { (byMap[lb.map] = byMap[lb.map] || []).push(lb); });
        labels = [];
        Object.keys(byMap).forEach(function (k) {
          var arr = byMap[k].sort(function (a, b2) { return a.h - b2.h || b2.bal - a.bal; }), bestBal = -Infinity;
          arr.forEach(function (lb) { if (lb.bal > bestBal + 1e-9) { labels.push(lb); bestBal = lb.bal; } });
        });
        labels.sort(function (a, b2) { return a.h - b2.h || b2.bal - a.bal; });
        if (labels.length > maxLabels) labels = labels.slice(0, maxLabels);
      }
      var best = labels[0];
      return { schema: PLAN_SCHEMA, calc_version: CALC, status: "ok", method: "best_funded", objective: "fastest", from: L0, to: T, route_status: sched.changes.length ? "conditional" : "executable", route_type: "executable", executable: !sched.changes.length, conditions: sched.changes.map(function (cg) { return { level: cg.level, kind: "advancement", what: cg.from + " -> " + cg.job }; }), job_changes: sched.changes, total_hours: Math.round(best.h * 1000) / 1000, end_mesos: Math.round(best.bal), levels: best.trail,
        note: "Minimum total time among routes that never run out of money, using only maps whose money is known" + (labels.length >= maxLabels ? " (search capped at " + maxLabels + " routes a level, so near-ties may be missed)" : "") };
    }
    return { evaluate: evaluate, plan: plan, plan_best: planBest, expToNext: expToNext, advancement: function () { return ADVANCE.slice(); }, jobGraph: function () { return JSON.parse(JSON.stringify(JOB_GRAPH)); }, pathSchedule: function (ch, t) { return pathSchedule(normal(ch), t); }, MAX_LEVEL: MAX_LEVEL, ROUTE_STATUSES: ROUTE_STATUSES.slice(), ASSUME: ASSUME, version: CALC };
  }
  var API = { create: create, SCHEMA: SCHEMA, PLAN_SCHEMA: PLAN_SCHEMA, VERSION: CALC, RANK_MODES: RANK_MODES };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.TrainModel = API;
})(typeof window !== "undefined" ? window : this);
