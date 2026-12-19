/* Equipment-stat registry reader (clubfm.equip_registry/1). Same rules as tools/gamedata/equip_registry.py classify();
 * tests/equip-registry.cjs runs both on the same cases and requires identical answers.
 * classify(itemRecord, categoryRecord, observation) -> exact variant, condition and flags for one copy seen on the market.
 * Nothing is dropped, clipped or grouped: a value above the computed ceiling or outside the scroll table is kept and
 * flagged. A stat that was not read stays null (never 0). Slots that were not read leave the condition unknown (never clean).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.EquipRegistry = factory();
}(this, function () {
  "use strict";
  var STATS = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "HP", "MP", "WDEF", "MDEF", "ACC", "AVOID", "SPEED", "JUMP", "CRIT", "CRITDMG"];
  function natRange(b) { return b > 0 ? Math.min(Math.floor(b / 10) + 1, 5) : 0; }
  function steps(cat, k) {
    var s = { 0: 1 };
    ((cat && cat.scroll_lines) || []).forEach(function (ln) { ln.grades.forEach(function (g) { s[g.adds[k] || 0] = 1; }); });
    return Object.keys(s).map(Number).sort(function (a, b) { return a - b; });
  }
  function reach(st, lo, hi, limit) {
    var cur = { 0: 1 }, out = {};
    for (var p = 0; p <= hi; p++) {
      if (p >= lo) Object.keys(cur).forEach(function (a) { out[a] = 1; });
      if (p === hi) break;
      var nx = {};
      Object.keys(cur).forEach(function (a) { st.forEach(function (b) { var w = +a + b; if (w <= limit) nx[w] = 1; }); });
      cur = nx;
    }
    return Object.keys(out).map(Number).sort(function (a, b) { return a - b; });
  }
  function sortKeys(o) { var r = {}; Object.keys(o || {}).sort().forEach(function (k) { r[k] = o[k]; }); return r; }
  function isInt(v) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v; }
  function classify(rec, cat, obs) {
    var base = rec.base || {}, slots = rec.slots == null ? null : rec.slots, got = (obs && obs.stats) || {};
    var sl = obs && obs.slots_left != null ? obs.slots_left : null, passed = obs && obs.passed != null ? obs.passed : null;
    var flags = [], unknown = [], used = null;
    if (sl !== null && slots !== null) { if (sl < 0 || sl > slots) flags.push("slots_impossible"); else used = slots - sl; }
    if (passed !== null && (passed < 0 || (used !== null && passed > used))) { flags.push("passed_impossible"); passed = null; }
    var valued = [];
    Object.keys(rec.valued_by_class || {}).forEach(function (c) { rec.valued_by_class[c].forEach(function (k) { if (valued.indexOf(k) < 0) valued.push(k); }); });
    var scr = rec.scrollable_stats || [];
    var keys = STATS.filter(function (k) { return k in base || scr.indexOf(k) > -1 || valued.indexOf(k) > -1 || k in got; });
    var stats = {}, natural = {}, gain = {};
    // finding D (Cycle 6): a read is complete only if the slots line (the last line) was read too; on a complete read a
    // missing line is 0 only where the item can roll to 0, otherwise it is unknown and flagged base_line_missing
    var complete = !!(obs && obs.tooltip_complete) && sl !== null;
    keys.forEach(function (k) {
      var v = k in got ? got[k] : (complete ? 0 : null);
      if (!(k in got) && complete && (base[k] || 0) - natRange(base[k] || 0) > 0) { flags.push("base_line_missing:" + k); v = null; }
      if (v === null || v === undefined) { stats[k] = null; if (valued.indexOf(k) > -1 || k in base) unknown.push(k); return; }
      if (!isInt(v)) { flags.push("not_a_number:" + k); stats[k] = null; unknown.push(k); return; }
      stats[k] = v;
      var b = base[k] || 0, r = natRange(b), d = v - b;
      var c = rec.ceiling_for_flagging_only && rec.ceiling_for_flagging_only[k], cv = c ? c.value : null;
      if (cv !== null && cv !== undefined && v > cv) flags.push("above_computed_ceiling:" + k);
      if (!(k in base) && scr.indexOf(k) < 0) { if (v !== 0) flags.push("stat_this_item_cannot_have:" + k); return; }   // 0 on a complete read is not a finding
      if (used === null) return;
      if (used === 0) { natural[k] = [d, d]; gain[k] = [0, 0]; if (Math.abs(d) > r) flags.push("outside_natural_roll:" + k); return; }
      var lo = passed !== null ? passed : 0, hi = passed !== null ? passed : used;
      var rs = reach(steps(cat, k), lo, hi, d + r).filter(function (g) { return Math.abs(d - g) <= r; });
      if (!rs.length) { flags.push("unexplained_by_scroll_table:" + k); return; }
      gain[k] = [rs[0], rs[rs.length - 1]];
      natural[k] = [d - rs[rs.length - 1], d - rs[0]];
    });
    var cond, gk = Object.keys(gain);
    if (used === null) cond = "unknown";
    else if (used === 0) cond = "clean";
    else if (gk.some(function (k) { return gain[k][0] > 0; })) cond = "enhanced";
    else if (gk.every(function (k) { return gain[k][1] === 0; }) && !unknown.some(function (k) { return valued.indexOf(k) > -1; })) cond = "slots used, no gain";
    else cond = "slots used, gain uncertain";
    var key = rec.id + "|" + cond + "|slots_left=" + (sl === null ? "?" : sl) + "|" +
      STATS.filter(function (k) { return valued.indexOf(k) > -1; }).map(function (k) { return k + "=" + (stats[k] == null ? "?" : stats[k]); }).join(",");
    return { id: rec.id, condition: cond, slots_used: used, stats: stats, unknown_stats: unknown, natural: natural,
      scroll_gain: gain, flags: flags, variant_key: key, complete: !unknown.length && used !== null };
  }
  var MISFIT = ["stat_this_item_cannot_have", "unexplained_by_scroll_table", "slots_impossible", "above_computed_ceiling", "outside_natural_roll"];
  function misfit(res) { return res.flags.filter(function (f) { return MISFIT.indexOf(f.split(":")[0]) > -1; }).length; }
  // A copy seen under a name -> which item it is. Every item with that name is tried and the best-fitting kept; ambiguous
  // when more than one still fits (Blue Moon is an earring and a top). Never take the first item with the name.
  function resolve(reg, name, obs) {
    var ids = Object.keys(reg.items).map(function (k) { return reg.items[k]; }).filter(function (r) { return r.name === name; }).map(function (r) { return r.id; });
    ids.sort(function (a, b) { return a - b; });
    var scored = ids.map(function (i) { var rec = reg.items[String(i)], res = classify(rec, reg.categories[rec.category], obs); return [misfit(res), i, res]; });
    if (!scored.length) return { name: name, candidates: [], ambiguous: false, id: null, same_stats: false, price_id: null, result: null };
    var best = Math.min.apply(null, scored.map(function (x) { return x[0]; }));
    var keep = scored.filter(function (x) { return x[0] === best; });
    // twins with the same category, base stats and slots share one price id (the lowest): priced together, not dropped
    var sig = function (i) { var r = reg.items[String(i)]; return JSON.stringify([r.category, sortKeys(r.base), r.slots]); };
    var same = keep.length > 1 && keep.every(function (x) { return sig(x[1]) === sig(keep[0][1]); });
    var one = keep.length === 1;
    return { name: name, candidates: keep.map(function (x) { return x[1]; }), ambiguous: keep.length > 1, id: one ? keep[0][1] : null,
      same_stats: same, price_id: one || same ? keep[0][1] : null, result: one || same ? keep[0][2] : null };
  }
  return { STATS: STATS, natRange: natRange, classify: classify, resolve: resolve, schema: "clubfm.equip_registry/1", classifierVersion: "2026-12-19.c6d" };
}));
