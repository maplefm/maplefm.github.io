// Club FM training model (Dev Cycle 1, Dec 2026): eligibility first, then combat, EXP, money and ranking modes.
//   var model = TrainModel.create({ world, skills, mobs, itemdb, prices: { windia, zenith }, runs, engine, expTable });
//   model.evaluate(character, options)  -> clubfm.training.result/1 (docs/training/README.md, schema in tools/training/)
//   model.plan(character, target, objective) -> a level-by-level route
// Nothing here fetches: the caller passes the data in, so the page, the static builders and the tests share one model.
// Every number says where it comes from (provenance ids, tools/training/provenance.json). What no approved source gives
// is null with a reason in "unavailable", never a guess. Combat still runs on the legacy formulas in classic-dmg.js:
// their lineage is a source the project no longer allows, so every result built on them is marked provisional
// (provenance "legacy-combat") until measured replacements exist (docs/training/formula-provenance.md).
(function (root) {
  "use strict";
  var SCHEMA = "clubfm.training.result/1", CALC = "train-model/0.1.0";
  // assumptions, each named and shown: change one here and every number that uses it moves (tests check the plumbing)
  var ASSUME = {
    carry_potions: 200,          // potions a player carries out: a restock trip every this many
    restock_trip_s: 120,         // a trip to town and back: return scroll, buy, walk back
    conservative_supply: 0.6,    // conservative EXP: share of the respawn supply one player gets (sustainable uses the engine's 0.8)
    min_sales_for_market: 3,     // fewer recent sales than this: market value unknown, not counted
    rare_pct: 1,                  // a drop rarer than this percent counts as a jackpot, not income
    min_income_coverage: 0.5,
    play_hours_per_day: 4,       // market cap: the board's sales a day are shared over this many hours of one player's farming
    stale_price_hours: 12,       // prices older than this (by the summary's own time): market income withheld    // net mesos is stated only when measured meso drops cover this share of kills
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
  function num(x) { return typeof x === "number" && isFinite(x) ? x : null; }
  function r0(x) { return x == null ? null : Math.round(x); }

  function create(opt) {
    var CD = opt.engine || (typeof require === "function" ? require("./classic-dmg.js") : root.ClassicDmg);
    var TA = opt.access || (typeof require === "function" ? require("./train-access.js") : root.TrainAccess);
    var W = opt.world, E = CD.Engine(opt.skills), MOBX = opt.mobs || {}, unavailableAll = [];
    if (opt.runs) try { E.calFromRuns(opt.runs.runs || opt.runs); } catch (e) {}
    var NPC = {};   // item name -> NPC sell price (game data via maplestory.io: data/itemdb.json column 6)
    ((opt.itemdb && opt.itemdb.items) || []).forEach(function (r) { if (r && r[0] && !(r[0] in NPC)) NPC[r[0]] = r[6] || 0; });
    // world -> item -> board row, reduced to what valuation needs. Public summaries only (the members' hold is already
    // applied to them); never pass a members' summary. Valuation rules agreed with thread 03 (dev-cycle-1/03/A-market).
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
    function mapResult(b, ch, h, acc, world, fam, stalePrices) {
      var m = h.m, rows = h.rows.filter(function (r) { return r.count; }), tot = 0, unavailable = [], prov = ["access-graph", "legacy-combat", "spawns", "walk-model", "respawn-model"];
      var main = null; h.rows.forEach(function (r) { if (r.ok && (!main || r.n > main.n)) main = r; });
      // EXP an hour, four ways
      var capFull = h.cap / 0.8, theo = Math.min(3600 / Math.max(h.ks, 0.001), capFull) * h.exp;
      var sust = h.eph;
      // money (per kill, spawn-weighted), only what an approved source or our own board supports
      var meso = 0, mesoKnown = 0, legacyMeso = 0, npc = 0, market = 0, mnpc = 0, extra = 0, rare = 0, rareItems = [], unrated = 0, n = 0, units = {};
      rows.forEach(function (r) {
        var k = killMoney(r.name, world); n += r.n;
        if (k.meso != null) { meso += k.meso * r.n; mesoKnown += r.n; } else if (k.meso_legacy != null) legacyMeso += k.meso_legacy * r.n;
        npc += k.npc * r.n; market += k.market * r.n; mnpc += k.mnpc * r.n; extra += k.extra * r.n; rare += k.rare * r.n; if (k.unrated_drops) unrated += r.n;
        k.rare_items.forEach(function (x) { rareItems.push(x); });
        k.lines.forEach(function (l) { if (l.u.via === "market" && l.u.perDay != null) { var q = units[l.item] || (units[l.item] = { p: 0, u: l.u }); q.p += l.p * r.n; } });
      });
      tot = n || 1; meso /= tot; npc /= tot; market /= tot; mnpc /= tot; extra /= tot; rare /= tot; legacyMeso /= tot;
      // the market only takes so much: units an hour above the board's sales a day / play hours a day go to the NPC instead
      var capCut = 0;
      Object.keys(units).forEach(function (it) { var q = units[it], perHr = q.p / tot * h.kph, cap = q.u.perDay / ASSUME.play_hours_per_day; if (perHr > cap) capCut += (perHr - cap) * (q.u.liquid - q.u.npc); });
      var mesoShare = mesoKnown / tot, kph = h.kph;
      if (mesoShare < 1) unavailable.push({ field: "mesos_hr.meso_drops", reason: Math.round((1 - mesoShare) * 100) + "% of spawns have no wiki-measured meso drop; not counted" });
      if (unrated / tot > 0) unavailable.push({ field: "drops", reason: Math.round(unrated / tot * 100) + "% of spawns have no measured drop rates; their drops are not counted" });
      if (!PRICES[world]) unavailable.push({ field: "mesos_hr.market", reason: "no price data for " + world });
      // expenses
      var worst = null; rows.forEach(function (r) { if (!worst || (r.mob.atk || 0) > (worst.atk || 0)) worst = r.mob; });
      var hp = cheapest("hp", world), mpPot = cheapest("mp", world), t = worst ? touch(worst, b.lv, fam) : { dmg: 0, hit: 0 };
      var hpHr = kph * (TOUCH[fam] || 0.2) * t.hit * t.dmg, hpCost = hp ? hpHr * hp.per : null, hpPots = hp ? hpHr / ((W.pots[hp.name] || {}).hp || 100) : null;
      var atk = main && main.r && main.r.atk, mpCast = 0;
      if (atk && atk.id !== "basic") { var s = opt.skills.skills[String(atk.id)], lv = atk.lv; var mp = s && s.lv && s.lv.mp; mpCast = Array.isArray(mp) ? (mp[Math.min(lv, mp.length) - 1] || 0) : (mp || 0); }
      var castsHr = main && main.r ? kph * main.r.casts / Math.max(main.r.hc, 0.01) : 0, mpHr = castsHr * mpCast, mpCost = mpPot ? mpHr * mpPot.per : null;
      if (mpHr) unavailable.push({ field: "mesos_hr.mp_cost", reason: "upper bound: MP regeneration is not credited (no approved source for its rate)" });
      var ammo = atk && /^(Claw|Bow|Crossbow)$/.test(atk.w || "") ? null : 0;
      if (ammo === null) unavailable.push({ field: "mesos_hr.other_cost", reason: "ammunition cost: stars, arrows and recharges have no buy prices in our data" });
      var mpPots = mpPot ? mpHr / ((W.pots[mpPot.name] || {}).mp || 100) : 0;
      // conservative: restock trips take time, and a player gets less of the respawn supply
      var trips = ((hpPots || 0) + (mpPots || 0)) / ASSUME.carry_potions, down = Math.min(0.5, trips * ASSUME.restock_trip_s / 3600);
      var consKph = Math.min(3600 / (h.ks + h.walk), h.cap / 0.8 * ASSUME.conservative_supply) * (1 - down), cons = consKph * h.exp;
      // the respawn ceiling: h.cap is the engine's spawn supply an hour (7.56 s refill at 3 of 4 points, an unsourced
      // assumption). It rarely binds, so the result also says how close the kill rate is to it, and what EXP would be if
      // refills were twice as slow (a sensitivity, not an estimate)
      var supplyHr = h.cap, slowKph = Math.min(3600 / (h.ks + h.walk), supplyHr / 2 * 0.8), slow = slowKph * h.exp;
      var observed = null;
      ((opt.runs && (opt.runs.runs || opt.runs)) || []).forEach(function (r) { if (r.map === h.pg && Math.abs(r.level - b.lv) <= 3 && (CD.JOBS[r.job] || {}).fam === fam && r.per_hour) observed = { exp_hr: r.per_hour.exp, mesos_hr: r.hours ? Math.round(r.mesos / r.hours) : null, level: r.level, job: r.job, logged: r.logged }; });
      var live = PRICES[world] && !stalePrices, mesoHr = kph * meso, npcHr = kph * npc, firmHr = live ? Math.max(0, kph * market - capCut) : null, mkHr = live ? kph * extra : null, rareHr = live ? kph * rare : null;
      if (capCut > 0 && live) unavailable.push({ field: "mesos_hr.market_firm", reason: "more of some items than the board sells: the rest valued at the NPC price" });
      // without fresh prices, firm-market items still sell to the NPC
      if (!live) npcHr += kph * mnpc;
      var reliable = (mesoHr || 0) + npcHr + (firmHr || 0), gross = reliable + (mkHr || 0) + (rareHr || 0);
      var exp = (hpCost == null ? 0 : hpCost) + (mpCost == null ? 0 : mpCost);
      // net is only stated when measured meso drops cover at least half the kills; otherwise the counted part is a floor
      var netKnown = hpCost == null ? null : reliable - exp, net = mesoShare >= ASSUME.min_income_coverage ? netKnown : null;
      var netExp = net == null ? null : net + (mkHr || 0) + (rareHr || 0);
      if (net == null && netKnown != null) unavailable.push({ field: "mesos_hr.net", reason: "only " + Math.round(mesoShare * 100) + "% of kills have measured meso drops; net_counted_part is a floor, not an estimate" });
      var conf = "low", why = ["combat uses legacy formulas (provisional)"];
      if (b.range && b.range[1] > 0) why.push("damage from the player's own Stats window range");
      var acc0 = acc.maps[h.pg]; if (acc0 && acc0.status === "unknown") why.push("the way in isn't in our map data");
      if (m.mobs_partial) why.push("spawn counts incomplete");
      if (mesoShare < 0.5) why.push("most meso drops unmeasured");
      prov.push("wiki-meso", "wiki-drop-rates", "npc-sell-gamedata", "board-prices", "touch-model", "skill-mp-gamedata", "potion-npc-prices");
      return {
        map_id: m.id || null, map_key: h.pg, name: m.name || h.pg, region_id: TA.slug(m.region), near_town: m.near || null,
        access: acc0 ? { status: acc0.status, requirements: acc0.requirements, reasons: acc0.reasons } : null,
        exp_hr: { theoretical: r0(theo), sustainable: r0(sust), conservative: r0(cons), observed: observed ? observed.exp_hr : null, if_respawn_half_speed: r0(slow) },
        mesos_hr: { world: world, meso_drops: r0(mesoHr), npc_sales: r0(npcHr), market_firm: r0(firmHr), gross: r0(gross), liquid: r0(reliable), market_dependent: r0(mkHr), rare_expected: r0(rareHr),
          rare_share: gross > 0 && rareHr != null ? Math.round(rareHr / gross * 1000) / 1000 : null, hp_cost: r0(hpCost), mp_cost: r0(mpCost), other_cost: ammo, total_cost: r0(exp), net: r0(net), net_expected: r0(netExp), net_counted_part: r0(netKnown), income_coverage: Math.round(mesoShare * 1000) / 1000,
          legacy_meso_not_counted: legacyMeso ? r0(kph * legacyMeso) : 0, potions: { hp: hp && hp.name, hp_per_hr: hpPots == null ? null : Math.round(hpPots * 10) / 10, mp: mpPot && mpPot.name, mp_per_hr: Math.round(mpPots * 10) / 10 } },
        kill: { hits_to_kill: main && main.r ? main.r.casts : null, hit_chance: main && main.r ? Math.round(main.r.hc * 1000) / 1000 : null, sec_per_kill: Math.round(h.ks * 100) / 100, kills_hr: r0(kph), respawn_limited: !!h.capped, supply_hr: r0(supplyHr), supply_share: supplyHr > 0 ? Math.round(kph / supplyHr * 1000) / 1000 : null, attack: atk ? atk.name : null },
        mobs: h.rows.map(function (r) { return { mob_id: r.mob.id || null, name: r.name, count: r.n, counted: !!r.count, ok: !!r.ok }; }),
        drops: rareItems, observed: observed, start_capital: r0(((hpPots || 0) + (mpPots || 0)) > 0 ? Math.min(ASSUME.carry_potions, (hpPots || 0)) * (hp ? hp.price : 0) + Math.min(ASSUME.carry_potions, mpPots || 0) * (mpPot ? mpPot.price : 0) : 0) + (acc0 ? acc0.requirements.reduce(function (s, q) { return s + (q.cost || 0); }, 0) : 0),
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
    function evaluate(ch, o) {
      o = o || {}; ch = normal(ch);
      var world = (ch.world || "windia").toLowerCase(), b = build(ch), fam = (CD.JOBS[b.job] || CD.JOBS.Beginner).fam;
      var acc = TA.evaluate(W, { job: b.job, level: b.lv, island_status: ch.island_status });
      var staleNow = staleHours(world, o.now), stalePrices = staleNow != null && staleNow > ASSUME.stale_price_hours;
      var rk = E.rankMaps(b, W, { island: acc.situation.rankAs === "on_island" }), maps = [], notRanked = [], unconfirmed = [];
      rk.fit.forEach(function (h) { var a = acc.maps[h.pg]; if (!a || !a.rankable) return; if (a.status === "unknown" && o.include_unknown_access !== true) { var u = mapResult(b, ch, h, acc, world, fam, stalePrices); u.label = "access unconfirmed: the way in isn't in our map data"; unconfirmed.push(u); notRanked.push({ map_id: a.map_id, map_key: h.pg, name: a.name, reason: "access_unknown" }); return; } maps.push(mapResult(b, ch, h, acc, world, fam, stalePrices)); });
      rk.skip.forEach(function (h) { var a = acc.maps[h.pg]; if (!a || !a.rankable || Math.abs(h.lv - b.lv) > 6) return; var f = h.fail[0]; notRanked.push({ map_id: h.m.id || null, map_key: h.pg, name: h.m.name || h.pg, reason: f ? (f.r && f.r.hc < E.HIT_BAR ? "hit_chance" : f.r && f.r.el === 0 ? "immune" : "kill_time") : "unknown", monster: f ? f.name : null, hit_chance: f && f.r ? Math.round(f.r.hc * 1000) / 1000 : null, acc_needed: f ? E.accNeeded(b.lv, f.mob) : null }); });
      rankAll(maps, ch, o);
      var mode = o.objective || "fastest";
      maps.sort(function (a, c) { return (a.rank[mode] || 1e9) - (c.rank[mode] || 1e9); });
      var unav = unavailableAll.slice(); if (!PRICES[world]) unav.push({ field: "prices", reason: "no prices for world " + world });
      // stale prices: market-dependent money is withheld (null), not shown at an old value
      if (stalePrices) { unav.push({ field: "mesos_hr.market_dependent", reason: "prices for " + world + " are " + Math.floor(staleNow) + " hours old; market and rare-drop income not counted, items valued at the NPC price" }); maps.forEach(function (x) { x.confidence_notes.push("prices stale"); }); }
      return {
        schema: SCHEMA, calc_version: CALC, access_version: TA.VERSION, data_as_of: { world: W.built || null, wiki_copy: W.wiki_built || null, prices: PRICES[world] ? PRICES[world].__at : null },
        character: { job: b.job, level: b.lv, preset: b.preset, world: world, mesos: num(ch.mesos), island_status: acc.situation.where, ranked_as: acc.situation.rankAs, forced_left: acc.situation.forced, assumptions: b.assumed },
        objective: mode, eligibility: Object.keys(acc.maps).map(function (k) { var e = acc.maps[k]; return { map_id: e.map_id, map_key: e.map_key, status: e.status, rankable: e.rankable, reasons: e.reasons, requirements: e.requirements }; }),
        maps: maps, not_ranked: notRanked, access_unconfirmed: unconfirmed.sort(function (a, c) { return (c.exp_hr.sustainable || 0) - (a.exp_hr.sustainable || 0); }), pareto: maps.filter(function (x) { return x.rank.pareto; }).map(function (x) { return x.map_key; }),
        assumptions: ASSUME, advancement: ADVANCE, exp_to_next: expToNext(b.lv), unavailable: unav
      };
    }
    // ranking modes. Each mode is its own order; a missing number sorts last, never counts as zero profit
    function rankAll(maps, ch, o) {
      var cap = num(ch.mesos);
      var mx = { e: 1, n: 1 }; maps.forEach(function (x) { mx.e = Math.max(mx.e, x.exp_hr.sustainable || 0); mx.n = Math.max(mx.n, x.mesos_hr.net || 0); });
      var w = o.weights || { exp: 0.5, net: 0.5 };
      var key = {
        fastest: function (x) { return -(x.exp_hr.sustainable || 0); },
        profit: function (x) { return x.mesos_hr.net == null ? 1e15 : -x.mesos_hr.net; },
        balanced: function (x) { return -((w.exp || 0) * (x.exp_hr.sustainable || 0) / mx.e + (w.net || 0) * Math.max(0, x.mesos_hr.net || 0) / mx.n); },
        // known to pay for itself first, then unknown, then known to lose money; EXP within each tier
        self_sustaining: function (x) { var n = x.mesos_hr.net; return (n == null ? 1e12 : n < 0 ? 2e12 : 0) - (x.exp_hr.sustainable || 0); },
        // maps the player can afford first (by EXP), then the rest by what they cost to start
        low_capital: function (x) { return cap != null && x.start_capital > cap ? 1e12 + x.start_capital : cap != null ? -(x.exp_hr.sustainable || 0) : x.start_capital; },
        low_consumable: function (x) { return x.mesos_hr.total_cost == null ? 1e15 : x.mesos_hr.total_cost; },
        valuable_drops: function (x) { return -(x.mesos_hr.rare_expected || 0); }
      };
      key.custom = key.balanced;
      // a map whose way in isn't confirmed is never ahead of one that is, in any mode (only reachable with include_unknown_access)
      var unk = function (x) { return x.access && x.access.status === "unknown" ? 1 : 0; };
      Object.keys(key).forEach(function (k) { maps.slice().sort(function (a, c) { return unk(a) - unk(c) || key[k](a) - key[k](c); }).forEach(function (x, i) { x.rank[k] = i + 1; }); });
      // Pareto: no other map has both more EXP and more net mesos
      maps.forEach(function (x) { x.rank.pareto = !maps.some(function (y) { return y !== x && (y.exp_hr.sustainable || 0) >= (x.exp_hr.sustainable || 0) && (y.mesos_hr.net || -1e15) >= (x.mesos_hr.net || -1e15) && ((y.exp_hr.sustainable || 0) > (x.exp_hr.sustainable || 0) || (y.mesos_hr.net || -1e15) > (x.mesos_hr.net || -1e15)); }); });
      // what would move the runner-up above the leader, per mode with a number
      var lead = maps.slice().sort(function (a, c) { return a.rank.fastest - c.rank.fastest; });
      lead.forEach(function (x, i) { if (i === 0) return; var t = lead[0]; x.to_beat_fastest = t.exp_hr.sustainable ? Math.round(((t.exp_hr.sustainable / Math.max(1, x.exp_hr.sustainable)) - 1) * 1000) / 10 + "% more EXP an hour than now" : null; });
    }
    // the summary's "at" is epoch ms on the live branch; an ISO string is accepted too. No "now" given: not checked
    function staleHours(world, now) {
      var at = PRICES[world] && PRICES[world].__at; if (!at || !now) return null;
      var t = typeof at === "number" ? at : Date.parse(at), n = typeof now === "number" ? now : Date.parse(now); return isFinite(t) && isFinite(n) ? (n - t) / 36e5 : null;
    }
    function expToNext(L) {
      if (!EXPT) return { value: null, source: null };
      var v = EXPT.levels[String(L)]; return { value: num(v), source: EXPT.source || null };
    }

    // ---------------------------------------------------------------- a route from now to a target level
    // At each level: the objective's best map, or, if the player can't fund it, the best self-sustaining one. Money
    // carries over. Time needs an EXP table: without one the route lists maps and transitions with time unavailable.
    function plan(ch, target, objective) {
      ch = normal(ch); objective = objective || "fastest"; var L0 = ch.level | 0, T = Math.min(target | 0, 200), mesos = num(ch.mesos), steps = [], totalH = 0, timeKnown = !!EXPT, warnings = [];
      for (var L = L0; L < T; L++) {
        // job path: ch.path = ["Warrior", "Fighter"] advances at the advancement levels; without one the job stays as given
        var c = Object.assign({}, ch, { level: L }), path = ch.path || [];
        if (path.length) { var j = ch.job; ADVANCE.forEach(function (a, i) { if (a.level != null && L >= a.level && path[i]) j = path[i]; }); c.job = j; if (j !== "Beginner") c.island_status = "left"; }
        ADVANCE.forEach(function (a) { if (a.level === L && L > L0) warnings.push("Level " + L + ": " + a.to + " advancement (" + a.source + ")"); });
        var r = evaluate(c, { objective: objective, now: ch.now }), pick = r.maps[0], why = objective, funded = true, m0 = mesos;
        if (pick && mesos != null && pick.start_capital > mesos) {
          var alt = r.maps.slice().sort(function (a, b) { return a.rank.self_sustaining - b.rank.self_sustaining; }).filter(function (x) { return x.start_capital <= mesos; })[0];
          if (alt) { pick = alt; why = "self_sustaining (could not fund " + objective + ")"; }
          else { funded = false; why = objective + " (short of starting money: no map here can be started with " + Math.round(mesos) + " mesos)"; }
        }
        var last = steps[steps.length - 1];
        if (!pick) {
          if (last && last.map_key === null && last.job === c.job) last.to = L + 1;
          else steps.push({ from: L, to: L + 1, job: c.job, map_key: null, reason: "nothing fits this level for this build", hours: null });
          timeKnown = false; continue;
        }
        var need = expToNext(L).value, hrs = need != null && pick.exp_hr.sustainable ? need * (1 - (L === L0 ? (num(ch.exp_pct) || 0) / 100 : 0)) / pick.exp_hr.sustainable : null;
        if (hrs != null) { totalH += hrs; if (mesos != null && pick.mesos_hr.net != null) mesos += pick.mesos_hr.net * hrs; } else timeKnown = false;
        if (last && last.map_key === pick.map_key && last.job === c.job && last.chosen_for === why) { last.to = L + 1; last.hours = last.hours == null || hrs == null ? null : last.hours + hrs; }
        else steps.push({ from: L, to: L + 1, job: c.job, map_key: pick.map_key, name: pick.name, exp_hr: pick.exp_hr.sustainable, net_mesos_hr: pick.mesos_hr.net, start_capital: pick.start_capital, mesos_at_start: m0 == null ? null : Math.round(m0), funded: funded, chosen_for: why, hours: hrs, access: pick.access && pick.access.status });
      }
      return { schema: "clubfm.training.plan/1", calc_version: CALC, from: L0, to: T, objective: objective, steps: steps, total_hours: timeKnown ? Math.round(totalH * 10) / 10 : null, end_mesos: timeKnown && mesos != null ? Math.round(mesos) : null, advancement: warnings, unavailable: timeKnown ? [] : [{ field: "hours", reason: EXPT ? "a level in the route has no ranked map" : "no EXP table from an approved source" }, { field: "mesos_at_start", reason: "without time per step, money earned on the way is not added: each step shows the starting money only" }] };
    }
    return { evaluate: evaluate, plan: plan, expToNext: expToNext, advancement: function () { return ADVANCE.slice(); }, ASSUME: ASSUME, version: CALC };
  }
  var API = { create: create, SCHEMA: SCHEMA, VERSION: CALC, RANK_MODES: RANK_MODES };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.TrainModel = API;
})(typeof window !== "undefined" ? window : this);
