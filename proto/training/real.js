// Training prototype: connects the training model (model/train-model.js, window.TrainModel) to the page.
// It only renames and regroups what the model returns; it computes no game number of its own. The one exception is
// display lookups from world.json the model already used (monster level, region name, the Southperry boat).
(function (root) {
  "use strict";
  function iso(t) { if (t == null) return null; var d = typeof t === "number" ? new Date(t) : new Date(t); return isNaN(d) ? null : d.toISOString(); }

  function create(d) {
    var TM = root.TrainModel || (typeof require === "function" ? require("./model/train-model.js") : null);
    var W = d.world;
    var M = TM.create({ world: W, skills: d.skills, mobs: d.mobs, itemdb: d.itemdb, prices: { windia: d.summaries && d.summaries.windia, zenith: d.summaries && d.summaries.zenith }, runs: d.runs, expTable: d.expTable !== undefined ? d.expTable : (root.TrainExp || (typeof require === "function" ? require("./model/train-exp.js") : null)),
      engine: root.ClassicDmg, access: root.TrainAccess, starRecharge: d.starRecharge || undefined });
    var boat = (W.boats || []).filter(function (x) { return x[0] === "Southperry"; }).map(function (x) { return { from: x[0], to: x[1], fare: x[2], npc: x[3], source: "world.json boats (wiki)" }; })[0] || null;

    function mapOut(x) {
      var wm = W.maps[x.map_key] || {}, mh = x.mesos_hr || {}, k = x.kill || {}, sup = x.supplies || {}, hp = sup.hp || {}, mp = sup.mp || {};
      var main = null; (x.mobs || []).forEach(function (m) { if (m.ok && m.counted && (!main || m.count > main.count)) main = m; });
      return {
        map_id: x.map_id, name: x.map_key, label: x.name, region: wm.region || x.region_id, near_town: x.near_town || wm.near || "",
        eligibility: x.access, access_label: x.label || null,
        exp_hr: x.exp_hr,
        kills_hr: k.kills_hr, respawn_limited: !!k.respawn_limited, supply_share: k.supply_share,
        mesos_hr: mh,
        pots_hr: hp.per_hr != null ? hp.per_hr : null, pot_name: hp.item || null, hp_lost_hr: hp.hp_lost_hr != null ? hp.hp_lost_hr : null,
        mp_pots_hr: mp.per_hr != null ? mp.per_hr : null, mp_pot_name: mp.item || null, mp_upper_bound: !!mp.upper_bound,
        supplies: sup,
        kill: { attack: k.attack, hits_to_kill: k.hits_to_kill, hit_chance: k.hit_chance, sec_per_kill: k.sec_per_kill, main_mob: main ? main.name : "" },
        mobs: (x.mobs || []).map(function (m) { var wb = (W.mobs || {})[m.name] || {}; return { mob_id: m.mob_id, name: m.name, count: m.count, counted: m.counted, ok: m.ok, lv: wb.lv != null ? wb.lv : "?", hits: null, hit_chance: null }; }),
        drops: (x.drops || []).map(function (dr) { return { item: dr.item, p: dr.p, value_market: dr.value_market, value_liquid: dr.value_liquid, value_npc: dr.value_npc, via: dr.via, note: dr.note, rare: dr.p != null && dr.p < (M.ASSUME.rare_pct / 100) }; }),
        observed: x.observed, confidence: x.confidence, confidence_notes: x.confidence_notes || [],
        provenance: x.provenance || [], why: x.why || "", start_capital: x.start_capital,
        unavailable: x.unavailable || [], rank: x.rank || {}, pareto: !!(x.rank && x.rank.pareto),
        jackpot_hr: mh.rare_expected || 0, to_beat: x.to_beat_fastest || null
      };
    }
    var NR = { hit_chance: "can't land enough hits", immune: "immune to your attack", kill_time: "kills take too long", access_unknown: "the way in isn't in our map data", unknown: "doesn't pass the bar" };

    function evaluate(ch, o) {
      ch = Object.assign({}, ch); if (ch.build) ch.type = ch.build;
      var r = M.evaluate(ch, Object.assign({ objective: (o && o.objective) || "fastest" }, o || {}));
      // refusals (train-model/0.3.0): a job the character can't be yet, or a level above the cap. Passed through, no maps.
      if (r.status === "invalid_input" || r.status === "unsupported_level") return { status: r.status, code: r.code || r.status, invalid: r.invalid || [r.reason], schema: r.schema, calc_version: r.calc_version, model: "thread-04", raw: r, maps: [], access_unconfirmed: [], not_ranked: [], unavailable: [], data_as_of: {}, character: {}, eligibility: [] };
      var p = r.data_as_of || {};
      return {
        status: r.status || "ok", schema: r.schema, calc_version: r.calc_version, model: "thread-04", raw: r,
        objective: r.objective, objective_status: r.objective_status || null, best: r.best != null ? r.best : undefined,
        data_as_of: { world: p.world, wiki_down_since: W.wiki_down_since || null, prices: iso(p.prices), prices_world: ch.world },
        character: r.character, island: r.character.ranked_as, assumptions: r.assumptions, advancement: r.advancement,
        potion: { hp: null, mp: null }, boat: boat,
        eligibility: r.eligibility,
        maps: r.maps.map(mapOut),
        access_unconfirmed: (r.access_unconfirmed || []).map(mapOut),
        not_ranked: r.not_ranked.filter(function (x) { return x.reason !== "access_unknown"; }).map(function (x) {
          return { name: x.map_key, reason: (NR[x.reason] || x.reason) + (x.monster ? " (" + x.monster + (x.hit_chance != null ? ", " + Math.round(x.hit_chance * 100) + "% hit" : "") + (x.acc_needed ? ", needs " + x.acc_needed + " accuracy" : "") + ")" : "") };
        }),
        unavailable: r.unavailable
      };
    }
    function plan(ch, target, objective) { ch = Object.assign({}, ch); if (ch.build) ch.type = ch.build; return M.plan(ch, target, objective); }
    return { evaluate: evaluate, plan: plan, expToNext: function (L) { return M.expToNext(L).value; },
      // how sure the EXP a level needs is: thread 04's table says per band (PROVISIONAL, or PROVISIONAL_UNVERIFIED for 90-99)
      expStatus: function (L) { var T = root.TrainExp || null; if (!T && typeof require === "function") try { T = require("./model/train-exp.js"); } catch (e) {} return T && T.bands && T.status ? T.status[T.bands[String(L)]] || null : null; }, advancement: M.advancement, version: M.version, world: W, isReal: true,
      jobGraph: M.jobGraph ? M.jobGraph : null, maxLevel: M.MAX_LEVEL || null };
  }
  var API = { create: create };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.TrainReal = API;
})(typeof window !== "undefined" ? window : this);
