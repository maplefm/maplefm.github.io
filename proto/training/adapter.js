// Training prototype: STAND-IN model adapter.
//
// The prototype's UI talks to one interface, agreed with thread 04 on Dec 18 2026:
//   TrainModel.create({ world, skills, mobs, prices: { windia, zenith }, runs }).evaluate(character, options)
//   -> { schema: "clubfm.training.result/1", ... maps[], not_ranked[], eligibility[], unavailable[] }
// Thread 04 owns the real model (branch training-model: assets/train-access.js, assets/train-model.js). Until it lands,
// this file answers the same interface from what production computes today:
//   1. EXP an hour, kills an hour, hits and hit chance: ClassicDmg.rankMaps / mapHour (assets/classic-dmg.js), unchanged.
//   2. Mesos, drop value and HP potion cost: ported from map.html's mobMesos, mobDrops, touch and hourly
//      (main at cdf3c0bf93, map.html lines 328-335 and 637-660), split into the contract's separate fields.
//   3. Eligibility: a stand-in rule keyed on stable map ids and the region field. Maple Island maps are never ranked
//      unless the player says they are still on the island, and only a Beginner can be. Thread 04 replaces this.
// Anything the current code does not compute is returned as null and listed in `unavailable`, never estimated here.
// If window.TrainModel (thread 04's model) is already loaded, the page uses that instead of this stand-in.
(function (root) {
  "use strict";
  var SCHEMA = "clubfm.training.result/1", CALC = "standin-2026-12-18.1";
  // thread 04's copy of the engine (model/): the same numbers as production's, plus its island option
  var CD = root.ClassicDmg || (typeof global !== "undefined" && global.ClassicDmg) || (typeof require === "function" ? require("./model/classic-dmg.js") : null);

  // map.html constants, copied unchanged so the stand-in matches production's numbers
  var GEAR = { Warrior: [3.5, function (L) { return 8 + 0.2 * L; }], Magician: [1.2, function (L) { return 10 + 0.4 * L; }], Bowman: [2.2, function (L) { return 15 + 0.6 * L; }], Thief: [2.2, function (L) { return 25 + 1.3 * L; }], Beginner: [1.0, function (L) { return 6 + 0.2 * L; }] };
  var TOUCH = { Warrior: 0.35, Beginner: 0.35, Magician: 0.15, Bowman: 0.15, Thief: 0.2 };
  var ISLAND_REGION = "Maple Island";
  // Maple Island's map ids sit below 2,000,000 in the game files (0 Mushroom Town to 1021 Tomato Field in world.json)
  var ISLAND_ID_MAX = 2000000;

  function isIsland(m) { return m.region === ISLAND_REGION; }
  function idSaysIsland(m) { return typeof m.id === "number" && m.id >= 0 && m.id < ISLAND_ID_MAX; }

  function create(data) {
    if (!CD) throw new Error("ClassicDmg is not loaded");
    var W = JSON.parse(JSON.stringify(data.world)), MOBX = data.mobs || {}, PR = data.prices || {};
    var ENG = CD.Engine(data.skills);
    if (ENG.calFromRuns) ENG.calFromRuns((data.runs && data.runs.runs) || []);
    // one row per monster, as map.html does: the game lists some spawn groups twice
    Object.keys(W.maps).forEach(function (pg) { var m = W.maps[pg], by = {}, out = []; (m.mobs || []).forEach(function (x) { if (by[x[0]]) by[x[0]][1] += x[1]; else { by[x[0]] = [x[0], x[1]]; out.push(by[x[0]]); } }); m.mobs = out; });

    function priceMap(world) { var p = PR[String(world || "").toLowerCase()]; return p && p.items ? p : null; }

    function bestPot(kind, items) {
      var best = null;
      Object.keys(W.pots).forEach(function (n) {
        var p = W.pots[n]; if (!p[kind] || p.pct) return;
        var fm = items && items[n] ? items[n].typ : 0, price = Math.min(p.npc || 1e9, fm || 1e9); if (price >= 1e9) return;
        var per = price / p[kind]; if (!best || per < best.per) best = { name: n, per: per, price: price, restores: p[kind], from: fm && fm < (p.npc || 1e9) ? "Free Market typical" : "NPC shop" };
      });
      return best;
    }
    function touch(mob, L, fam) {
      var g = GEAR[fam] || GEAR.Bowman, DEF = g[0] * L, raw = mob.atk * 1.3;
      var dmg = Math.max(1, raw * (1 - DEF / (DEF + 300 + 2 * raw)) - (DEF / 25 + L / 10));
      var G = Math.max(0, L - mob.lv), A = mob.acc * 100 / (5 * (G + 51)), eva = g[1](L), E = eva / (1 + eva / 80) / (1 + G / 40), D = A - E, f = 0.15 + 0.2 / (1 + Math.exp(D / 12)), c;
      if (E > A * (1 + f)) c = Math.min(0.03, Math.max(0.02, Math.exp((A - E) / 18) * 0.03)); else { var q = E / A; c = q <= 1 - f ? 1 : q >= 1 + f ? 0 : (1 + f - q) / (2 * f); }
      return { dmg: dmg, hit: c + (1 - c) * 0.08 };
    }
    function mobMesos(n, mb) {
      var x = MOBX[n], z = x && x[5];
      if (z && z[1]) return { v: (z[0] + z[1]) / 2 * (z[2] || 70) / 100, src: "wiki" };
      return { v: (Math.floor(2.1 * mb.lv) + 3) * 0.7, src: "formula" };
    }
    function mobDrops(n, items) {
      var x = MOBX[n], d = (x && x[6]) || [], v = 0, list = [];
      d.forEach(function (it) {
        var name = it[0], pct = +it[1], pr = items && items[name];
        var p = isFinite(pct) && pct > 0 ? pct / 100 : null;
        var counted = !!(pr && !pr.equip && p !== null && pct >= 1);
        if (counted) v += p * pr.typ;
        list.push({ item: name, p: p, p_source: p !== null ? "MapleStory Classic Wiki, Nov 29 copy (data/mobs.json)" : null, value_market: pr ? pr.typ : null, market_range: pr ? [pr.lo, pr.hi] : null, sales_24h: pr ? pr.sales : null, listings: pr ? pr.n : null, equip: pr ? pr.equip : null, rare: p !== null && p < 0.01, counted: counted });
      });
      return { v: v, list: list };
    }
    function observed(job, L, name) {
      var best = null;
      ((data.runs && data.runs.runs) || []).forEach(function (r) { if (r.map === name && r.job === job && Math.abs((r.level || 0) - L) <= 3 && r.per_hour) best = r; });
      return best ? { exp_hr: best.per_hour.exp, mesos_hr: best.per_hour.mesos, hours: best.hours, level: best.level, logged: best.logged } : null;
    }

    function eligibility(ch) {
      var status = ch.island_status === "on_island" ? "on_island" : "left";
      // a job means the player has left: every 1st job instructor is on Victoria Island and nothing leads back
      if (ch.class !== "Beginner") status = "left";
      var out = {};
      Object.keys(W.maps).forEach(function (pg) {
        var m = W.maps[pg], reasons = [], st = "accessible";
        var reg = isIsland(m), byId = idSaysIsland(m);
        if (reg !== byId) { st = "unknown"; reasons.push({ code: "region_id_disagree", text: "Region and map id disagree about Maple Island", source: "world.json" }); }
        else if (reg) {
          if (status === "on_island") reasons.push({ code: "on_maple_island", text: "You said you're still on Maple Island", source: "player" });
          else { st = "inaccessible"; reasons.push({ code: ch.island_status === "unknown" && ch.class === "Beginner" ? "island_unknown_treated_left" : "left_maple_island", text: ch.class !== "Beginner" ? "Maple Island: no way back once you leave, and every job instructor is on Victoria Island" : ch.island_status === "unknown" ? "Maple Island: not shown unless you say you're still there" : "Maple Island: no way back once you leave", source: "game rule (owner, Dec 2026); world.json boats" }); }
        } else if (status === "on_island") {
          st = "accessible_with_requirements"; reasons.push({ code: "leave_island_one_way", text: "Needs the boat from Southperry. Leaving Maple Island is permanent", source: "world.json boats" });
        } else if (m.region === "Hidden Street") {
          st = "accessible_with_requirements"; reasons.push({ code: "hidden_street_unmodelled", text: "Hidden Street: entry requirements are not modelled yet", source: "stand-in" });
        }
        out[pg] = { map_id: m.id, name: pg, status: st, reasons: reasons };
      });
      return { island: status, byPage: out };
    }

    function buildFor(ch) {
      var types = CD.buildTypes ? CD.buildTypes(ch.class) : ["pure"];
      var type = ch.build && types.indexOf(ch.build) >= 0 ? ch.build : types[0] || "pure";
      var b = ENG.typical(ch.class, ch.level, type, null);
      return { b: b, type: type, types: types };
    }

    function evaluate(ch, opt) {
      opt = opt || {};
      ch = Object.assign({ class: "Beginner", level: 1, exp_pct: 0, world: "Windia", mesos: null, preset: "typical", island_status: "unknown" }, ch || {});
      var unavailable = [
        { field: "mesos_hr.mp_cost", reason: "Today's code counts no MP use. Thread 04's model adds it." },
        { field: "mesos_hr.other_cost", reason: "Ammunition, star recharge, return scrolls and travel aren't counted today." },
        { field: "exp_hr.conservative", reason: "No conservative variant is computed today. It won't be invented here." },
        { field: "time_to_level", reason: "No EXP table from an approved source is in the repository yet." }
      ];
      if (ch.preset !== "typical") unavailable.push({ field: "preset." + ch.preset, reason: "Only the 'typical gear' preset exists today. Starter and well-equipped presets need thread 04's definitions." });
      var fam = (CD.JOBS[ch.class] || {}).fam || "Beginner";
      var bt = buildFor(ch), b = bt.b, L = ch.level;
      var el = eligibility(ch);
      var pm = priceMap(ch.world), items = pm ? pm.items : null;
      if (!pm) unavailable.push({ field: "mesos_hr", reason: "No price snapshot for " + ch.world + "." });
      var hp = bestPot("hp", items), mp = bestPot("mp", items);
      // thread 04's copy of the engine leaves island maps out unless told the character is on the island
      var rk = ENG.rankMaps(b, W, Object.assign({ island: el.island === "on_island" }, opt.window || {}));
      var maps = [], notRanked = [];
      function money(h, m) {
        if (!items) return { gross: null, liquid: null, market_dependent: null, hp_cost: null, mp_cost: null, other_cost: null, net: null, pots_hr: null };
        var mz = 0, dv = 0, tot = 0, worst = null, drops = [];
        h.rows.forEach(function (row) {
          if (!row.mob || row.mob.boss) return; if (!worst || row.mob.atk > worst.atk) worst = row.mob;
          if (!row.count) return;
          var mm = mobMesos(row.name, row.mob), dd = mobDrops(row.name, items);
          tot += row.n; mz += mm.v * row.n; dv += dd.v * row.n;
          dd.list.forEach(function (d) { d.mob = row.name; d.share = row.n; drops.push(d); });
        });
        if (!tot) return null;
        mz /= tot; dv /= tot;
        var t = touch(worst, L, fam), hpHr = h.kph * (TOUCH[fam] || 0.2) * t.hit * t.dmg;
        var potHr = hp ? hpHr / hp.restores : null, hpCost = hp ? hpHr * hp.per : null;
        var gross = h.kph * mz, md = h.kph * dv;
        return { gross: gross, liquid: gross, market_dependent: md, hp_cost: hpCost, mp_cost: null, other_cost: null, net: hpCost === null ? null : gross + md - hpCost, pots_hr: potHr, hp_taken_hr: hpHr, drops: drops };
      }
      function one(h, ranked) {
        var m = h.m, e = el.byPage[h.pg], mon = money(h, m) || {};
        var main = null; h.rows.forEach(function (r) { if (r.ok && (!main || r.n > main.n)) main = r; });
        var obs = observed(ch.class, L, h.pg);
        var o = {
          map_id: m.id, name: h.pg, region: m.region, near_town: m.near || "", type: m.type,
          eligibility: e,
          exp_hr: { theoretical: h.ks > 0 ? 3600 / h.ks * h.exp : null, sustainable: h.eph || 0, conservative: null, observed: obs ? obs.exp_hr : null },
          kills_hr: h.kph, respawn_limited: !!h.capped, walk_s: h.walk, walk_from_simulator: !!h.walkSim,
          mesos_hr: { gross: mon.gross, liquid: mon.liquid, market_dependent: mon.market_dependent, hp_cost: mon.hp_cost, mp_cost: null, other_cost: null, net: mon.net },
          pots_hr: mon.pots_hr, hp_taken_hr: mon.hp_taken_hr,
          kill: main ? { attack: main.r.atk && main.r.atk.name, hits_to_kill: main.r.casts, hit_chance: main.r.hc, sec_per_kill: h.ks, main_mob: main.name } : null,
          mobs: h.rows.map(function (r) { return { mob_id: r.mob && r.mob.id, name: r.name, count: r.n, lv: r.mob && r.mob.lv, hp: r.mob && r.mob.hp, exp: r.mob && r.mob.exp, hits: r.r ? r.r.casts : null, hit_chance: r.r ? r.r.hc : null, ok: !!r.ok, counted: !!r.count, weak: r.mob && r.mob.weak, resist: r.mob && r.mob.resist }; }),
          drops: mon.drops || [],
          observed: obs,
          confidence: obs ? "medium" : "low",
          provenance: ["classic-dmg.js@cdf3c0bf93", "map.html:hourly@cdf3c0bf93", "world.json " + W.built, pm ? ch.world + " prices " + pm.at : "no prices"],
          why: CD && ENG.why ? ENG.why(h) : "",
          avg_mob_lv: h.lv
        };
        if (!ranked) o.reason = (h.fail || []).map(function (r) { return r.name + (r.r ? " needs " + r.r.casts + " hits at " + Math.round(r.r.hc * 100) + "% hit" : " can't be hit"); }).join("; ") || "fails the hit or kill bar";
        return o;
      }
      rk.fit.forEach(function (h) { var e = el.byPage[h.pg]; if (e.status === "accessible" || e.status === "accessible_with_requirements") maps.push(one(h, true)); });
      rk.skip.forEach(function (h) { var e = el.byPage[h.pg]; if (e.status === "accessible" || e.status === "accessible_with_requirements") notRanked.push(one(h, false)); });
      // in island mode, only island maps are ranked: Victoria Island is shown as the one-way next step
      if (el.island === "on_island") { maps = maps.filter(function (x) { return x.region === ISLAND_REGION; }); notRanked = notRanked.filter(function (x) { return x.region === ISLAND_REGION; }); }
      rankAll(maps);
      return {
        schema: SCHEMA, calc_version: CALC, model: "stand-in", data_as_of: { world: W.built, wiki_down_since: W.wiki_down_since || null, prices: pm ? pm.at : null, prices_world: ch.world },
        character: ch, build: { type: bt.type, types: bt.types, summary: b && b.notes ? b.notes : null, b: b }, island: el.island,
        potion: { hp: hp, mp: mp },
        boat: (W.boats || []).filter(function (x) { return x[0] === "Southperry"; }).map(function (x) { return { from: x[0], to: x[1], fare: x[2], npc: x[3], source: "world.json boats (wiki)" }; })[0] || null,
        eligibility: Object.keys(el.byPage).map(function (k) { return el.byPage[k]; }),
        maps: maps, not_ranked: notRanked, unavailable: unavailable
      };
    }
    return { create: create, evaluate: evaluate, expToNext: function () { return null; }, isStandIn: true, world: W };
  }

  // the ranking modes, all transparent: each is one sort key the UI can explain in one line
  function rankAll(maps) {
    var maxE = 1, maxN = 1;
    maps.forEach(function (x) { maxE = Math.max(maxE, x.exp_hr.sustainable || 0); maxN = Math.max(maxN, x.mesos_hr.net || 0); });
    maps.forEach(function (x) {
      var n = x.mesos_hr.net;
      x.score = { exp: (x.exp_hr.sustainable || 0) / maxE, net: n === null ? null : Math.max(0, n) / maxN };
      x.score.balanced = n === null ? null : 0.5 * x.score.exp + 0.5 * x.score.net;
      x.pareto = !maps.some(function (y) { return y !== x && y.exp_hr.sustainable >= x.exp_hr.sustainable && (y.mesos_hr.net || 0) >= (n || 0) && (y.exp_hr.sustainable > x.exp_hr.sustainable || (y.mesos_hr.net || 0) > (n || 0)); });
      var jack = 0; (x.drops || []).forEach(function (d) { if (d.rare && d.p !== null && d.value_market) jack += d.p * d.value_market * (x.kills_hr || 0) * (d.share || 1) / Math.max(1, x.mobs.reduce(function (s, m) { return s + (m.counted ? m.count : 0); }, 0)); });
      x.jackpot_hr = jack;
    });
    function order(key, cmp) { maps.slice().sort(cmp).forEach(function (x, i) { x.rank = x.rank || {}; x.rank[key] = i + 1; }); }
    var E = function (x) { return x.exp_hr.sustainable || 0; }, N = function (x) { return x.mesos_hr.net === null ? -Infinity : x.mesos_hr.net; }, C = function (x) { return x.mesos_hr.hp_cost === null ? Infinity : x.mesos_hr.hp_cost; };
    order("fastest", function (a, b) { return E(b) - E(a); });
    order("profit", function (a, b) { return N(b) - N(a) || E(b) - E(a); });
    order("balanced", function (a, b) { return (b.score.balanced || 0) - (a.score.balanced || 0); });
    order("self_sustaining", function (a, b) { var sa = N(a) >= 0, sb = N(b) >= 0; return sa !== sb ? (sb ? 1 : -1) : E(b) - E(a); });
    order("low_capital", function (a, b) { return C(a) - C(b) || E(b) - E(a); });
    order("low_consumable", function (a, b) { return (a.pots_hr || 0) - (b.pots_hr || 0) || E(b) - E(a); });
    order("valuable_drops", function (a, b) { return (b.jackpot_hr || 0) - (a.jackpot_hr || 0) || E(b) - E(a); });
  }

  var API = { create: create, SCHEMA: SCHEMA, CALC: CALC, rankAll: rankAll };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.TrainStandIn = API;
})(typeof window !== "undefined" ? window : this);
