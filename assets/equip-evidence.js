/* MapleFM exact-stat equipment evidence: the browser's copy of tools/equipprice/engine.py's rules.
 *
 * One set of rules for the site and the engine (Cycle 6, review findings B-F):
 * - "sold" needs 3+ sales of the exact value from 2+ KNOWN sellers; the estimate is their median. Fewer: "few sales",
 *   "asking only" or "history only", and no estimate. A descriptive middle of too few sales is never a market value.
 * - A missing, blank or malformed seller is unknown and never counts as a seller of its own (finding C).
 * - Rows with a bad price, quantity or time, or seen after the pricing moment, are rejected and counted (finding E).
 * - A missing stat on an incomplete read is unknown (null), never 0; a malformed stat value flags the read (finding D).
 * - An exact line is the same stats, slots left and condition; a stat-value table says it is broader (finding F).
 * RULES below must equal tools/equipprice/rules.json, and tools/equipprice/tests/vectors.json runs against both
 * implementations (tests/test_vectors.py and tests/vectors.cjs), so the two cannot drift apart unnoticed.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.EquipEvidence = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var RULES = {
    schema: "equipprice.rules/1", sold_min: 3, sold_sellers: 2, window_days: 14, current_hours: 24, hold_seconds: 600,
    min_time: 1735689600, future_skew_seconds: 300, max_price: 100000000000, max_quantity: 32767, max_stat: 99999,
    max_slots: 99,
    confidence: { high: { sales: 8, sellers: 4, last_sale_days: 3, max_spread: 0.5 }, moderate: { sales: 5, sellers: 3 },
                  outdated_after_days: 7 }
  };
  var DAY = 86400;
  var PRIMARY = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "CRIT", "CRITDMG", "ACC", "AVOID", "SPEED", "JUMP"];
  var STATS = PRIMARY.concat(["WDEF", "MDEF", "HP", "MP"]);
  var STAT_ONLY = "stat only: other stats, slots left and condition may differ";

  // the SAME rule as tools/equipprice/engine.py norm_seller: NFKC, lowercase, sharp s as ss, final sigma as sigma,
  // then this explicit list of spaces
  // (JS's \s and Python's str.split() disagree on some characters, so neither is used)
  var SPACES = /[\t\n\v\f\r \x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+/g;
  var PLACEHOLDER_SELLERS = ["unknown", "n/a", "na", "none", "null", "nil", "undefined", "nan", "anonymous", "unk"];
  function normSeller(s) {
    if (typeof s !== "string") return null;
    var n = s.normalize("NFKC").toLowerCase().replace(/\u00df/g, "ss").replace(/\u03c2/g, "\u03c3").replace(SPACES, " ").replace(/^ +| +$/g, "");
    // a placeholder is not a person: no letter or digit at all ("?", "-", "..."), or a word that means "no name"
    if (!/[\p{L}\p{N}]/u.test(n) || PLACEHOLDER_SELLERS.indexOf(n) >= 0) return null;
    return n;
  }
  // a whole number in [lo, hi] (5.0 counts as 5); anything else is null
  function int(v, lo, hi) {
    if (typeof v !== "number" || !isFinite(v) || Math.floor(v) !== v) return null;
    return v >= lo && v <= hi ? v : null;
  }
  function checkRow(r, now) {
    if (!r || typeof r !== "object" || Array.isArray(r)) return "not a row";
    if (typeof r.i !== "string" || !r.i.trim()) return "no item";
    if (int(r.p, 1, RULES.max_price) === null) return "bad price";
    if (int(r.q == null ? 1 : r.q, 1, RULES.max_quantity) === null) return "bad quantity";
    var t = int(r.t, RULES.min_time, Math.pow(2, 40));
    if (t === null) return "bad or missing time";
    if (t > now + RULES.future_skew_seconds) return "seen after the pricing time";
    if (r.fs != null) {
      var fs = int(r.fs, RULES.min_time, Math.pow(2, 40));
      if (fs === null) return "bad first-seen time";
      if (fs > t + RULES.future_skew_seconds) return "first seen after last seen";
    }
    if (r.x != null && (typeof r.x !== "object" || Array.isArray(r.x))) return "stats not an object";
    return null;
  }
  function plausibleMax(info, k) {
    var b = (info.base || {})[k] || 0, slots = (info.base || {}).SLOTS || 7;
    return b + Math.max(5, Math.floor(b * 0.1) + 5) + 5 * slots;
  }
  // one checked row -> one listing record (null when it isn't an equip listing)
  function normalize(r, info) {
    if (!info || r.b) return null;
    var q = r.q == null ? 1 : int(r.q, 1, RULES.max_quantity), p = int(r.p, 1, RULES.max_price);
    var x = r.x || {}, stats = {}, bad = [], k;
    Object.keys(x).forEach(function (k) {
      if (STATS.indexOf(k) < 0) return;
      var n = int(x[k], 0, RULES.max_stat);
      if (n === null) bad.push(k); else stats[k] = n;
    });
    var slots = "SLOTS" in x ? int(x.SLOTS, 0, RULES.max_slots) : null;
    var up = "UP" in x ? int(x.UP, 0, RULES.max_slots) : null;
    if ("SLOTS" in x && slots === null) bad.push("SLOTS");
    if ("UP" in x && up === null) bad.push("UP");
    var nStats = Object.keys(stats).length, read = nStats > 0 || slots !== null;
    var t = int(r.t, RULES.min_time, Math.pow(2, 40));
    // finding O: identical copies in one shop are numbered (_o 0, 1, 2...); each is its own listing (engine.py mirror)
    var rec = { item: r.i, u: p / q, sold: r.so === true, t: t, fs: int(r.fs, RULES.min_time, Math.pow(2, 40)) || t,
                copy: int(r._o, 0, 999) || 0, seller: normSeller(r.s), read: read, stats: read ? stats : null, slots: read ? slots : null,
                up: read ? up : null, bad: bad.sort() };
    rec.full = !!(read && nStats && slots !== null && !bad.length);
    if (read) {
      if (rec.full) PRIMARY.forEach(function (k) { if (!(k in rec.stats) && !(info.base || {})[k]) rec.stats[k] = 0; });
      rec.check = Object.keys(rec.stats).filter(function (k) { return rec.stats[k] > plausibleMax(info, k); }).sort();
      if (bad.length) rec.check.push("malformed read");
    }
    return rec;
  }
  function dedupe(recs) {
    var out = {}, order = [];
    recs.forEach(function (r) {
      var k = JSON.stringify([r.item, r.seller, r.u, sortedStats(r.stats), r.fs, r.slots, r.copy || 0]);
      var o = out[k];
      if (!o) { out[k] = Object.assign({}, r); order.push(k); }
      else { o.sold = o.sold || r.sold; o.t = Math.max(o.t, r.t); }
    });
    return order.map(function (k) { return out[k]; });
  }
  function sortedStats(s) {
    if (!s) return null;
    var o = {}; Object.keys(s).sort().forEach(function (k) { o[k] = s[k]; }); return o;
  }
  function median(v) {
    if (!v.length) return null;
    var a = v.slice().sort(function (x, y) { return x - y; }), m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  // Python statistics.quantiles(data, n=4) with its default "exclusive" method, so both sides get the same spread
  function quartiles(a) {
    var ld = a.length, m = ld + 1, n = 4, out = [];
    for (var i = 1; i < n; i++) {
      var j = Math.floor(i * m / n); j = j < 1 ? 1 : j > ld - 1 ? ld - 1 : j;
      var d = i * m - j * n;
      out.push((a[j - 1] * (n - d) + a[j] * d) / n);
    }
    return out;
  }
  var PROT = { top_share_limited: 0.5, top_share_moderate: 0.34 };
  function confidence(sold, nSellers, lastSale, now, nSales) {
    var n = nSales === undefined || nSales === null ? sold.length : nSales;
    var q = sold.length >= 4 ? quartiles(sold) : [sold[0], median(sold), sold[sold.length - 1]];
    var med = median(sold), spread = med ? (q[2] - q[0]) / med : null, age = (now - lastSale) / DAY;
    var C = RULES.confidence, lvl;
    if (age > C.outdated_after_days) lvl = "potentially outdated";
    else if (n >= C.high.sales && nSellers >= C.high.sellers && age <= C.high.last_sale_days && spread !== null && spread <= C.high.max_spread) lvl = "high";
    else if (n >= C.moderate.sales && nSellers >= C.moderate.sellers) lvl = "moderate";
    else lvl = "limited";
    return { confidence: lvl, spread: spread === null ? null : Math.round(spread * 1000) / 1000,
             sales_per_day: Math.round(sold.length / RULES.window_days * 100) / 100 };
  }
  // the evidence for one exact value (or one exact line)
  function evidence(L, now, windowD) {
    windowD = windowD || RULES.window_days;
    var lo = now - windowD * DAY;
    var inw = L.filter(function (r) { return r.t >= lo; });
    var soldRows = inw.filter(function (r) { return r.sold; });
    var sold = soldRows.map(function (r) { return r.u; }).sort(function (a, b) { return a - b; });
    var saleSellers = {}; soldRows.forEach(function (r) { if (r.seller) saleSellers[r.seller] = 1; });
    var nSaleSellers = Object.keys(saleSellers).length;
    var cur = L.filter(function (r) { return !r.sold && r.t >= now - RULES.current_hours * 3600; }).map(function (r) { return r.u; }).sort(function (a, b) { return a - b; });
    var asks = inw.filter(function (r) { return !r.sold; }).map(function (r) { return r.u; }).sort(function (a, b) { return a - b; });
    var sellers = {}; L.forEach(function (r) { if (r.seller) sellers[r.seller] = 1; });
    var e = { listings: L.length, in_window: inw.length, sales: sold.length, asks: asks.length, up_now: cur.length,
              sellers: Object.keys(sellers).length, sale_sellers: nSaleSellers,
              unknown_seller_sales: soldRows.filter(function (r) { return !r.seller; }).length,
              last_seen: L.length ? Math.max.apply(null, L.map(function (r) { return r.t; })) : null,
              first_seen: L.length ? Math.min.apply(null, L.map(function (r) { return r.fs || r.t; })) : null };
    if (sold.length >= RULES.sold_min && nSaleSellers >= RULES.sold_sellers) {
      // PROTECTION (Cycle 8, proposed; same rule as tools/equipprice/engine.py): one vote per known seller. Each
      // seller's sales become that seller's own median and the estimate is the median of those votes, so a few sellers
      // reporting many sales cannot set the price. Unnamed sales are counted but carry no vote. Nothing is rejected.
      var byS = {}; soldRows.forEach(function (r) { if (r.seller) (byS[r.seller] = byS[r.seller] || []).push(r.u); });
      var keys = Object.keys(byS), votes = keys.map(function (k) { return median(byS[k].slice().sort(function (a, b) { return a - b; })); }).sort(function (a, b) { return a - b; });
      var named = 0, top = 0; keys.forEach(function (k) { named += byS[k].length; if (byS[k].length > top) top = byS[k].length; });
      top = named ? top / named : 1;
      var uq = {}; soldRows.forEach(function (r) { if (r.seller) uq[r.seller + "|" + r.u + "|" + Math.floor(r.t / DAY)] = 1; });
      var uniq = Object.keys(uq).length;
      e.basis = "sold"; e.estimate = median(votes); e.sold_low = sold[0]; e.sold_high = sold[sold.length - 1]; e.seller_votes = votes.length;
      e.top_seller_share = Math.round(top * 1000) / 1000; e.distinct_sales = uniq;
      var c = confidence(votes, nSaleSellers, Math.max.apply(null, soldRows.map(function (r) { return r.t; })), now, uniq);
      c.sales_per_day = Math.round(sold.length / RULES.window_days * 100) / 100;
      if (top >= PROT.top_share_limited && (c.confidence === "high" || c.confidence === "moderate")) { c.confidence = "limited"; c.concentrated = true; }
      else if (top >= PROT.top_share_moderate && c.confidence === "high") { c.confidence = "moderate"; c.concentrated = true; }
      Object.assign(e, c);
    } else if (sold.length) { e.basis = "few sales"; e.estimate = null; e.sales_seen = sold; }
    else if (asks.length || cur.length) { e.basis = "asking only"; e.estimate = null; }
    else {
      e.basis = "history only"; e.estimate = null;
      e.last_prices = L.slice().sort(function (a, b) { return b.t - a.t; }).slice(0, 3).map(function (r) { return r.u; });
    }
    if (e.basis !== "sold") e.confidence = "insufficient evidence";
    if (soldRows.length) e.last_sale = Math.max.apply(null, soldRows.map(function (r) { return r.t; }));
    if (cur.length) e.cheapest_now = cur[0];
    if (asks.length) e.ask_middle = median(asks);
    return e;
  }
  // rows -> {rejected, listings by item} using the same checks and de-duplication as the engine
  function prepare(rows, itemdb, now) {
    var rejected = {}, recs = [];
    rows.forEach(function (r) {
      var why = checkRow(r, now);
      if (why) {
        if (!r || typeof r !== "object" || itemdb[r.i] || why === "no item") rejected[why] = (rejected[why] || 0) + 1;
        return;
      }
      var n = normalize(r, itemdb[r.i]);
      if (n) { recs.push(n); if (n.bad.length) rejected["malformed stat (kept as unknown)"] = (rejected["malformed stat (kept as unknown)"] || 0) + 1; }
    });
    var by = {}; dedupe(recs).forEach(function (r) { (by[r.item] = by[r.item] || []).push(r); });
    return { rejected: rejected, items: by };
  }
  // exact values of one stat: [{value, ...evidence}], broader than an exact line, and labelled so
  function statValues(listings, info, stat, now, windowD) {
    var vals = {};
    listings.forEach(function (r) { if (r.read && !r.check.length && stat in r.stats) (vals[r.stats[stat]] = vals[r.stats[stat]] || []).push(r); });
    return { comparison: STAT_ONLY,
             values: Object.keys(vals).map(Number).sort(function (a, b) { return a - b; }).map(function (v) {
               var e = Object.assign(evidence(vals[v], now, windowD), { value: v, comparison: STAT_ONLY });
               // sales from more than one exact line (say 9 ATT with 0 and 2 slots left): a broader comparison, never above "limited"
               var lo = now - (windowD || RULES.window_days) * DAY, seen = {};
               vals[v].forEach(function (r) { if (r.sold && r.t >= lo) seen[JSON.stringify([sortedStats(r.stats), r.slots, r.up === null ? null : r.up === 0])] = 1; });
               e.sale_lines = Object.keys(seen).length;
               if (e.sale_lines > 1 && e.basis === "sold" && (e.confidence === "high" || e.confidence === "moderate")) e.confidence = "limited";
               return e;
             }) };
  }
  // exact lines without the registry: same stats AND slots left AND condition
  function lines(listings, info, now, windowD) {
    var by = {}, keys = [];
    listings.forEach(function (r) {
      if (!r.read || r.check.length || !r.full) return;
      var cond = r.up === 0 ? "clean" : r.up ? "enhanced" : "condition unknown";
      var st = PRIMARY.filter(function (k) { return k in r.stats && r.stats[k] !== ((info.base || {})[k] || 0); }).map(function (k) { return [k, r.stats[k]]; });
      var key = JSON.stringify([st, r.slots, cond]);
      if (!by[key]) { by[key] = []; keys.push(key); }
      by[key].push(r);
    });
    return keys.map(function (key) {
      var k = JSON.parse(key), st = k[0], sl = k[1], cond = k[2];
      return Object.assign(evidence(by[key], now, windowD), {
        line: st.map(function (p) { return { stat: p[0], value: p[1] }; }), slots_left: sl, condition: cond,
        label: (st.map(function (p) { return p[1] + " " + p[0]; }).join(", ") || "base stats") + " · " + cond + " · " + sl + " slots left",
        comparison: cond !== "condition unknown" ? "exact" : "exact where read; condition unknown" });
    }).sort(function (a, b) { return b.listings - a.listings || (a.label < b.label ? -1 : 1); });
  }
  return { RULES: RULES, normSeller: normSeller, checkRow: checkRow, normalize: normalize, dedupe: dedupe,
           evidence: evidence, confidence: confidence, prepare: prepare, statValues: statValues, lines: lines,
           median: median, quartiles: quartiles };
});
