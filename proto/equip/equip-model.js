// Equipment prototype model (Cycle 5, thread 01). Offline and inactive: reads the prototype's own data file, never the
// live board. Shared by the three listing designs and the tests (works in a page and in Node).
//
// Rules this file keeps (owner, Cycle 5 sections 4-7):
//  - a copy's stat is the TOTAL its popup showed ("9 ATT" is 9 attack on the item), never a bonus over a clean copy;
//  - a stat the popup did not show is 0 only when the item has no line for it (the game hides a line at 0); when the
//    item normally has it, the read missed it and the value is unknown (null), never 0 and never "clean";
//  - every observed value is its own step: no "or more" group decides what can be found, and there is no ceiling on
//    a stat (a 15 or 22 ATT glove is found like any other);
//  - a price shown for a step comes only from copies at that exact step, labelled by what it is (listed now, sold,
//    older listing); a neighbour's price never stands in for a step with no evidence.
(function (root) {
  "use strict";
  var K = ["now", "older", "sold"], ST = [null, "up", "old", "gone", "sold"];
  var LABEL = { ATT: "ATT", MATT: "Magic ATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", HP: "HP", MP: "MP", WDEF: "Weapon DEF", MDEF: "Magic DEF", ACC: "Accuracy", AVOID: "Avoid", SPEED: "Speed", JUMP: "Jump", CRIT: "Crit Rate", CRITDMG: "Crit Damage" };
  var SHORT = { ATT: "ATT", MATT: "M.ATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", HP: "HP", MP: "MP", WDEF: "W.DEF", MDEF: "M.DEF", ACC: "ACC", AVOID: "AVD", SPEED: "Speed", JUMP: "Jump", CRIT: "Crit", CRITDMG: "Crit Dmg" };
  var MAINS = ["STR", "DEX", "INT", "LUK"];
  var PER = { CRIT: "%", CRITDMG: "%" };

  function decode(raw) {
    var stats = raw.stats, worlds = {};
    Object.keys(raw.worlds).forEach(function (w) {
      var W = raw.worlds[w], items = {};
      Object.keys(W.items).forEach(function (n) {
        var it = W.items[n];
        var copies = it.c.map(function (r, idx) {
          var x = null;
          if (r[8] != null) { x = {}; if (r[8]) r[8].split(",").forEach(function (p) { var a = p.split(":"); x[stats[+a[0]]] = +a[1]; }); }
          return { id: w + ":" + n + ":" + idx, k: K[r[0]], u: r[1], q: r[2], ago: r[3], st: ST[r[4]], seller: W.sellers[r[5]], ch: r[6] || null, room: r[7] || null, x: x, left: r[9] < 0 ? null : r[9], used: r[10] < 0 ? null : r[10], passed: r[11] < 0 ? null : r[11], ok: !!r[12] };
        });
        items[n] = { name: n, world: w, kind: it.kind, wep: it.wep, base: it.base || {}, vals: it.vals || [], key: it.key, copies: copies };
      });
      worlds[w] = { at: W.at, items: items };
    });
    return { note: raw.note, worlds: worlds };
  }

  // thread 04's equipment-stat registry (clubfm.equip_registry/1): base stats, slots, which stats each class values,
  // and classify() for a copy's condition. Optional: without it the model falls back to the slot count alone.
  var REG = null, RC = (typeof module !== "undefined" && module.exports) ? null : root.EquipRegistry;
  function attachRegistry(data, reg, classifier) {
    REG = reg; if (classifier) RC = classifier;
    Object.keys(data.worlds).forEach(function (w) { var I = data.worlds[w].items; Object.keys(I).forEach(function (n) {
      var r = reg.items[n]; if (!r) return;
      var rec = JSON.parse(JSON.stringify(r)); rec.ceiling_for_flagging_only = {}; Object.keys(r.ceiling || {}).forEach(function (k) { rec.ceiling_for_flagging_only[k] = { value: r.ceiling[k] }; });
      I[n].rec = rec; I[n].cat = reg.categories[r.category] || null;
    }); });
  }
  function classify(item, c) {
    if (!item.rec || !RC || !c.x) return null;
    if (c._cls !== undefined) return c._cls;
    var st = {}, rec = item.rec, may = function (k) { return k in (rec.base || {}) || (rec.scrollable_stats || []).indexOf(k) > -1; };
    RC.STATS.forEach(function (k) { var t = total(item, c, k); if (t != null && (t !== 0 || may(k))) st[k] = t; });
    return (c._cls = RC.classify(item.rec, item.cat, { stats: st, slots_left: c.left, passed: c.passed, tooltip_complete: c.left != null }));
  }
  function flags(item, c) { var r = classify(item, c); return r ? r.flags : []; }

  // the total a copy shows for a stat; null when it is not known
  // Cycle 6 finding D: a line the popup did not show is 0 only on a COMPLETE read (the slots line, the popup's last
  // line, was read) and only when this item's natural roll can reach 0 for that stat. Otherwise it is unknown (null).
  function natRange(b) { return b > 0 ? Math.min(Math.floor(b / 10) + 1, 5) : 0; }
  function total(item, c, k) {
    if (!c || !c.x) return null;
    var v = c.x[k];
    if (typeof v === "number") return isFinite(v) ? v : null;
    if (c.left == null) return null;
    var b = item.base[k] || 0;
    return b - natRange(b) <= 0 ? 0 : null;
  }
  function slotsBase(item) { return item.base.SLOTS || null; }
  // clean: no upgrade slot used. Enhanced: one or more used. Unknown: the slot line was not read.
  // with the registry: clean, enhanced, no-gain (slots used, nothing added), uncertain (could be a low roll plus a
  // scroll: never called clean) or unknown (slots not read)
  function condition(item, c) {
    if (!c.x || c.used == null) return "unknown";
    var r = classify(item, c);
    if (r) return r.condition === "clean" ? "clean" : r.condition === "enhanced" ? "enhanced" : r.condition === "slots used, no gain" ? "no-gain" : r.condition === "unknown" ? "unknown" : "uncertain";
    return c.used === 0 ? "clean" : "enhanced";
  }
  // the stats players look at first on this item, in order: gloves attack then crit, weapons their attack, other
  // equips the stats their copies actually carry (main stats, then the item's own value order)
  function headline(item, cls) {
    var out = [], add = function (k) { if (out.indexOf(k) < 0) out.push(k); };
    var seen = item._seen; if (!seen) { seen = item._seen = {}; item.copies.forEach(function (c) { if (c.x) Object.keys(c.x).forEach(function (k) { if (c.x[k]) seen[k] = (seen[k] || 0) + 1; }); }); }
    // the registry says which stats each class pays for on this item: that class's list first, or every class's
    var vb = item.rec && item.rec.valued_by_class;
    if (vb) {
      var lists = cls && vb[cls] ? [vb[cls]] : Object.keys(vb).map(function (c) { return vb[c]; }), score = {};
      lists.forEach(function (l) { l.forEach(function (k, i) { score[k] = (score[k] || 0) + Math.pow(10, Math.max(0, 4 - i)); }); });
      Object.keys(score).filter(function (k) { return seen[k] || (item.base[k] || 0) > 0; }).sort(function (a, b) { return score[b] - score[a] || (seen[b] || 0) - (seen[a] || 0); }).forEach(add);
      if (out.length) return out.slice(0, 4);
    }
    if (item.kind === "Glove") { add("ATT"); if (item.base.CRIT || seen.CRIT) add("CRIT"); }
    if (item.wep) add(/^(Wand|Staff)$/.test(item.kind) ? "MATT" : "ATT");
    item.vals.forEach(function (k) { if (k === "MAIN") MAINS.forEach(function (m) { if (seen[m]) add(m); }); else if (seen[k] || item.base[k]) add(k); });
    if (!out.length) Object.keys(seen).sort(function (a, b) { return seen[b] - seen[a]; }).slice(0, 2).forEach(add);
    // stats a reasonable number of copies carry beyond the defaults, busiest first
    Object.keys(seen).filter(function (k) { return out.indexOf(k) < 0 && k !== "WDEF" && k !== "MDEF" && seen[k] >= 3; }).sort(function (a, b) { return seen[b] - seen[a]; }).forEach(add);
    return out.slice(0, 4);
  }
  function median(a) { if (!a.length) return null; var s = a.slice().sort(function (x, y) { return x - y; }), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  function live(c) { return c.k === "now" && c.st !== "gone" && c.st !== "sold"; }

  // ---------------------------------------------------------------- evidence (same rules as thread 06's engine)
  // Cycle 6 findings B, C, E. A sold price becomes an ESTIMATE only with 3+ sales from 2+ different, known sellers in
  // the last 14 days (engine rule equipprice/1: sold_min 3, sold_sellers 2). Fewer: the sales are shown as they are,
  // with no estimate. A missing, blank or placeholder seller never counts as a seller. Rows with a price or quantity
  // that is not a positive number, a whole quantity, or a time in the future are left out and counted.
  var RULE = { soldMin: 3, soldSellers: 2, windowMin: 14 * 1440 };   // mirrors EquipEvidence.RULES (sold_min, sold_sellers, window_days), checked by tests/findings.cjs
  function sellerKey(c) { var s = c && c.seller; if (typeof s !== "string") return null; s = s.trim().toLowerCase(); return !s || /^(\?+|unknown|none|null|undefined|-+|–)$/.test(s) ? null : s; }
  function valid(c) {
    if (!c || typeof c.u !== "number" || !isFinite(c.u) || c.u <= 0) return false;
    if (c.q != null && (typeof c.q !== "number" || !isFinite(c.q) || c.q < 1 || Math.round(c.q) !== c.q)) return false;
    if (typeof c.ago !== "number" || !isFinite(c.ago) || c.ago < 0) return false;
    return true;
  }
  // the same sale seen again (same seller, price and stats within 10 minutes) counts once
  function dedupe(list) { var seen = {}, out = []; list.forEach(function (c) { var k = (sellerKey(c) || "#" + c.id) + "|" + c.u + "|" + JSON.stringify(c.x || null) + "|" + c.left + "|" + Math.floor(c.ago / 10); if (seen[k]) return; seen[k] = 1; out.push(c); }); return out; }
  // Cycle 6: one set of evidence rules for the site and the engine. The rules live in thread 06's EquipEvidence
  // (assets/equip-evidence.js, the browser copy of tools/equipprice); this file only turns copies into its rows.
  // Placeholder seller names ("?", "unknown") are blanked first: an unknown seller never counts as a second seller.
  var EE = (typeof module !== "undefined" && module.exports) ? (function () { try { return require("./model/equip-evidence.js"); } catch (e) { return null; } })() : root.EquipEvidence || null;
  function evidence(sold) {
    if (!EE) return { sales: 0, sellers: 0, estimate: null, met: false, why: "evidence rules not loaded" };
    // copies here carry no first-seen time, so the same seller, price and stats seen again within 10 minutes is taken as
    // one sighting (the engine gets that from each listing's first-seen time) before EquipEvidence counts sales
    var now = Math.floor(Date.now() / 1000), rows = dedupe(sold.filter(valid)).map(function (c) {
      var x = null; if (c.x) { x = {}; Object.keys(c.x).forEach(function (k) { x[k] = c.x[k]; }); if (c.left != null) x.SLOTS = c.left; }
      return { i: "item", p: typeof c.u === "number" && typeof (c.q == null ? 1 : c.q) === "number" ? Math.round(c.u * (c.q == null ? 1 : c.q)) : NaN, q: c.q == null ? 1 : c.q,
               t: typeof c.ago === "number" ? Math.round(now - c.ago * 60) : NaN, s: sellerKey(c), x: x, so: true };
    });
    var P = EE.prepare(rows, { item: { base: {} } }, now), L = P.items.item || [], e = EE.evidence(L, now);
    var n = e.sales, sellers = e.sale_sellers, ok = e.basis === "sold";
    var why = ok ? "" : n === 0 ? "no sales in " + EE.RULES.window_days + " days" : n < EE.RULES.sold_min ? n + (n === 1 ? " sale" : " sales") + " in " + EE.RULES.window_days + " days (" + EE.RULES.sold_min + " needed)" : "all " + n + " sales from " + (sellers === 1 ? "one seller" : "sellers we can't tell apart") + " (" + EE.RULES.sold_sellers + " needed)";
    return { sales: n, sellers: sellers, estimate: ok ? e.estimate : null, met: ok, why: why, confidence: e.confidence, rejected: P.rejected };
  }

  // one step per observed total of stat k: what is listed now, what sold in 14 days, older listings, and when it was
  // last seen. No step borrows another step's price. Cycle 6 finding F: a step whose copies have different slots left
  // is labelled a same-stat comparison (not an exact match) and its evidence is also split by slots left.
  function bucket(list) {
    var nowU = list.now.map(function (c) { return c.u; }), ev = evidence(list.sold);
    return { now: list.now, older: list.older, sold: list.sold, cheapest: nowU.length ? Math.min.apply(null, nowU) : null, ev: ev, soldMid: ev.estimate };
  }
  function ladder(item, k, filt) {
    var at = {}, unknown = 0, invalid = 0;
    item.copies.forEach(function (c) {
      if (filt && !filt(c)) return;
      if (!valid(c)) { invalid++; return; }
      var v = total(item, c, k); if (v == null) { unknown++; return; }
      var s = at[v] || (at[v] = { v: v, now: [], older: [], sold: [], seen: Infinity });
      if (c.k === "sold") s.sold.push(c); else if (live(c)) s.now.push(c); else s.older.push(c);
      s.seen = Math.min(s.seen, c.ago);
    });
    var steps = Object.keys(at).map(Number).sort(function (a, b) { return a - b; }).map(function (v) {
      var s = at[v], b = bucket(s), oldU = s.older.length;
      s.cheapest = b.cheapest; s.ev = b.ev; s.soldMid = b.soldMid;
      s.lastSold = s.sold.length ? s.sold.reduce(function (a, c) { return c.ago < a.ago ? c : a; }) : null;
      s.lastOlder = s.older.length ? s.older.reduce(function (a, c) { return c.ago < a.ago ? c : a; }) : null;
      // what the step's price rests on, in words a player reads
      s.basis = b.ev.met ? "sold" : s.sold.length ? "few-sold" : s.now.length ? "listed" : oldU ? "older" : "none";
      s.base = (item.base[k] || 0);
      var by = {}; ["now", "older", "sold"].forEach(function (w) { s[w].forEach(function (c) { var l = c.left == null ? "?" : c.left; (by[l] || (by[l] = { now: [], older: [], sold: [] }))[w].push(c); }); });
      var lefts = Object.keys(by);
      s.bySlots = lefts.sort(function (x, y) { return (x === "?") - (y === "?") || y - x; }).map(function (l) { var bb = bucket(by[l]); return { left: l === "?" ? null : +l, now: bb.now.length, sold: bb.sold.length, older: bb.older.length, cheapest: bb.cheapest, soldMid: bb.soldMid, ev: bb.ev }; });
      s.exact = lefts.length <= 1 && lefts[0] !== "?";
      s.comparison = s.exact ? "exact: same " + k + " and slots left" : "same " + k + " only (stat only, slots left mixed)";
      return s;
    });
    return { k: k, steps: steps, unknown: unknown, invalid: invalid, rule: RULE };
  }

  // ---------------------------------------------------------------- search
  var STATW = [
    [/^(crit ?dmg|crit ?damage|cdmg)$/, "CRITDMG"], [/^(crit|crit ?rate|critical)$/, "CRIT"],
    [/^(m\.?att|matt|matk|magic ?att(ack)?|magic)$/, "MATT"], [/^(att|atk|attk|attack|w\.?att|watk|weapon ?att(ack)?)$/, "ATT"],
    [/^(str|strength)$/, "STR"], [/^(dex|dexterity)$/, "DEX"], [/^(int|intelligence)$/, "INT"], [/^(luk|luck)$/, "LUK"],
    [/^(acc|accuracy)$/, "ACC"], [/^(avoid|avoidability|avd)$/, "AVOID"], [/^(speed|spd)$/, "SPEED"], [/^(jump)$/, "JUMP"],
    [/^(w\.?def|wdef)$/, "WDEF"], [/^(m\.?def|mdef)$/, "MDEF"], [/^(hp)$/, "HP"], [/^(mp)$/, "MP"]];
  var STATRE = "(crit ?dmg|crit ?damage|cdmg|crit ?rate|critical|crit|m\\.?att|matt|matk|magic ?attack|magic ?att|magic|w\\.?att|watk|weapon ?attack|weapon ?att|attack|attk|atk|att|strength|str|dexterity|dex|intelligence|int|luck|luk|accuracy|acc|avoidability|avoid|avd|speed|spd|jump|w\\.?def|wdef|m\\.?def|mdef|hp|mp)";
  function statKey(w) { w = w.toLowerCase().replace(/\s+/g, " "); for (var i = 0; i < STATW.length; i++) if (STATW[i][0].test(w)) return STATW[i][1]; return null; }
  // category words: "gloves" means every glove, "earrings" every earring...
  var KINDW = [[/^(gloves?|glove|mittens?|gauntlets?)$/, "Glove"], [/^(earrings?|ear|earing)$/, "Earrings"], [/^(overalls?|ova|ovr|robe)$/, "Overall"], [/^(shoes?|boots?)$/, "Shoes"], [/^(claws?)$/, "Claw"], [/^(capes?|cloaks?)$/, "Cape"], [/^(hats?|helm|helmets?|caps?)$/, "Hat"], [/^(tops?|topwear|shirts?)$/, "Top"], [/^(bottoms?|pants)$/, "Bottom"], [/^(shields?)$/, "Shield"], [/^(daggers?)$/, "Dagger"], [/^(wands?)$/, "Wand"], [/^(staffs?|staves)$/, "Staff"], [/^(bows?)$/, "Bow"], [/^(crossbows?|xbows?|cbows?)$/, "Crossbow"], [/^(spears?)$/, "Spear"]];
  function kindOf(w) { for (var i = 0; i < KINDW.length; i++) if (KINDW[i][0].test(w)) return KINDW[i][1]; return null; }
  var ALIAS = { wg: "Work Gloves", "work glove": "Work Gloves", bwg: "Brown Work Gloves" };
  function money(s) { var m = /^(\d+(?:\.\d+)?)\s*([kmb])?$/i.exec(s); if (!m) return null; var v = +m[1]; var u = (m[2] || "").toLowerCase(); return Math.round(v * (u === "b" ? 1e9 : u === "m" ? 1e6 : u === "k" ? 1e3 : 1)); }

  // Reads a player's search into { item | kind, stats: [{k, lo, hi}], clean, enhanced, leftMin, leftMax, sort,
  // priceMax, priceMin, used: [words read], left: [words not used] }. A number with a "+" and no stat word ("Work
  // Gloves 10+") means the item's own headline stat. The words it did not understand are returned, never guessed.
  function parse(q, W) {
    var s = " " + String(q || "").toLowerCase().replace(/[≥]/g, ">=").replace(/[≤]/g, "<=").replace(/[–—]/g, "-").replace(/\s+/g, " ") + " ";
    var out = { q: q, stats: [], clean: false, enhanced: false, leftMin: null, leftMax: null, sort: null, priceMax: null, priceMin: null, read: [], item: null, kind: null };
    function take(re, fn) { var m, guard = 0; while (guard++ < 8 && (m = re.exec(s))) { if (fn(m) === false) break; out.read.push(m[0].trim()); s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length); } }
    function addStat(k, lo, hi) { var o = null; out.stats.forEach(function (x) { if (x.k === k) o = x; }); if (!o) { o = { k: k, lo: null, hi: null }; out.stats.push(o); } if (lo != null) o.lo = lo; if (hi != null) o.hi = hi; }
    // price words first, so "under 20m" is never read as 20 of a stat
    take(/\s(?:under|below|less than|max|cheaper than|<=?)\s*(\d+(?:\.\d+)?\s*[kmb])(?=\s)/, function (m) { out.priceMax = money(m[1].replace(/\s/g, "")); });
    take(/\s(?:over|above|more than|min|>=?)\s*(\d+(?:\.\d+)?\s*[kmb])(?=\s)/, function (m) { out.priceMin = money(m[1].replace(/\s/g, "")); });
    // ranges: "9-12 att", "att 9-12", "9 to 12 att"
    take(new RegExp("\\s(\\d{1,3})\\s*(?:-|to)\\s*(\\d{1,3})\\s*" + STATRE + "(?=\\s)"), function (m) { var a = +m[1], b = +m[2]; addStat(statKey(m[3]), Math.min(a, b), Math.max(a, b)); });
    take(new RegExp("\\s" + STATRE + "\\s*(\\d{1,3})\\s*(?:-|to)\\s*(\\d{1,3})(?=\\s)"), function (m) { var a = +m[2], b = +m[3]; addStat(statKey(m[1]), Math.min(a, b), Math.max(a, b)); });
    // at least / at most: "at least 10 att", "10+ att", "10 or more att", ">=10 att", "att 10+", "max 3 att"
    take(new RegExp("\\s(?:at least|min(?:imum)?|>=|>)\\s*(\\d{1,3})\\s*" + STATRE + "(?=\\s)"), function (m) { addStat(statKey(m[2]), +m[1] + (/^>$/.test(m[0].trim().replace(/\d.*/, "").trim()) ? 1 : 0), null); });
    take(new RegExp("\\s(?:at most|max(?:imum)?|<=|<)\\s*(\\d{1,3})\\s*" + STATRE + "(?=\\s)"), function (m) { addStat(statKey(m[2]), null, +m[1]); });
    take(new RegExp("\\s(\\d{1,3})\\s*(?:\\+|\\s?or more|\\s?or higher)\\s*" + STATRE + "(?=\\s)"), function (m) { addStat(statKey(m[2]), +m[1], null); });
    take(new RegExp("\\s" + STATRE + "\\s*(\\d{1,3})\\s*(?:\\+|\\s?or more|\\s?or higher)(?=\\s)"), function (m) { addStat(statKey(m[1]), +m[2], null); });
    // exact: "9 att", "att 9", "+9 att" (a total, never a bonus)
    take(new RegExp("\\s\\+?(\\d{1,3})\\s*" + STATRE + "(?=\\s)"), function (m) { var k = statKey(m[2]); addStat(k, +m[1], +m[1]); });
    take(new RegExp("\\s" + STATRE + "\\s*\\+?(\\d{1,3})(?=\\s)"), function (m) { var k = statKey(m[1]); addStat(k, +m[2], +m[2]); });
    // slots: "with slots", "slots left", "2 slots", "2+ slots", "0 slots", "no slots"
    take(/\s(?:(?:with |has )?(?:remaining|free|open|spare|unused) slots?|with slots|slots? left|slots? remaining|has slots)(?=\s)/, function () { out.leftMin = Math.max(1, out.leftMin || 0); });
    take(/\s(?:no slots|0 slots(?: left)?|full(?:y)? scrolled)(?=\s)/, function () { out.leftMax = 0; });
    take(/\s(\d)\s*\+?\s*slots?(?: left)?(?=\s)/, function (m) { out.leftMin = +m[1]; });
    take(/\s(clean|unscrolled|stock|untouched)(?=\s)/, function () { out.clean = true; });
    take(/\s(enhanced|scrolled|upgraded)(?=\s)/, function () { out.enhanced = true; });
    take(/\s(cheapest|lowest price|cheap)(?=\s)/, function () { out.sort = "price"; });
    take(/\s(best|highest|top)(?=\s)/, function () { out.sort = "stat"; });
    take(/\s(newest|latest|recent)(?=\s)/, function () { out.sort = "new"; });
    // a bare "10+" or "9-12" after the item: its headline stat
    var bare = null;
    take(/\s(\d{1,3})\s*\+(?=\s)/, function (m) { bare = { lo: +m[1], hi: null }; });
    if (!bare) take(/\s(\d{1,3})\s*-\s*(\d{1,3})(?=\s)/, function (m) { bare = { lo: Math.min(+m[1], +m[2]), hi: Math.max(+m[1], +m[2]) }; });
    // the rest names the item or the kind
    var rest = s.replace(/\b(for|with|the|a|an|gloves? with|show|me|find|buy|price|of|in|on|windia|zenith)\b/g, " ").replace(/\s+/g, " ").trim();
    var names = W ? Object.keys(W.items) : [];
    var hit = null;
    if (rest) {
      rest = rest.split(" ").map(function (w) { return ALIAS[w] && W && W.items[ALIAS[w]] ? ALIAS[w].toLowerCase() : w; }).join(" ");
      if (!hit) names.forEach(function (n) { if (n.toLowerCase() === rest) hit = n; });
      // the longest item name whose words are all in the rest
      if (!hit) { var best = null; names.forEach(function (n) { var ws = n.toLowerCase().replace(/[^a-z0-9' ]/g, "").split(" "); if (ws.every(function (w) { return (" " + rest + " ").indexOf(" " + w + " ") >= 0 || (" " + rest + " ").indexOf(" " + w.replace(/s$/, "") + " ") >= 0; }) && (!best || n.length > best.length)) best = n; }); hit = best; }
      if (hit) { out.item = hit; var hl = hit.toLowerCase().split(" "); rest = rest.split(" ").filter(function (w) { return hl.indexOf(w) < 0 && hl.indexOf(w + "s") < 0; }).join(" ").trim(); }
      if (!hit) { var ws2 = rest.split(" "); for (var i = 0; i < ws2.length; i++) { var kd = kindOf(ws2[i]); if (kd) { out.kind = kd; ws2.splice(i, 1); rest = ws2.join(" ").trim(); break; } } }
    }
    if (bare) {
      var hk = out.item && W ? headline(W.items[out.item])[0] : out.kind === "Glove" ? "ATT" : null;
      if (hk) { addStat(hk, bare.lo, bare.hi); out.read.push(bare.lo + (bare.hi == null ? "+" : "-" + bare.hi)); } else rest = (rest + " " + bare.lo + "+").trim();
    }
    out.unused = rest ? rest.split(" ").filter(Boolean) : [];
    // one item: a stat word for the item's crit line ("crit" on earrings is crit damage)
    if (out.item && W) { var it = W.items[out.item]; out.stats.forEach(function (x) { if (x.k === "CRIT" && !it.base.CRIT && it.base.CRITDMG) x.k = "CRITDMG"; }); }
    return out;
  }

  // the copies that answer a query, with each copy's item; f: parsed query plus UI filters
  // f.show: { now, older, sold }  f.cond: "any"|"clean"|"enhanced"
  function select(W, f) {
    var items = f.item ? [W.items[f.item]].filter(Boolean) : f.kind ? Object.keys(W.items).map(function (n) { return W.items[n]; }).filter(function (it) { return it.kind === f.kind; }) : [];
    var show = f.show || { now: true, older: false, sold: false }, rows = [], unsure = 0, unread = 0;
    items.forEach(function (it) {
      it.copies.forEach(function (c) {
        if (c.k === "sold" ? !show.sold : c.k === "older" ? !show.older : !show.now) return;
        if (c.k === "now" && !live(c)) return;
        if (f.priceMax != null && c.u > f.priceMax) return;
        if (f.priceMin != null && c.u < f.priceMin) return;
        if (!c.x) { if (f.stats.length || f.clean || f.enhanced || f.leftMin != null || f.leftMax != null) { unread++; return; } }
        var cond = condition(it, c);
        if ((f.clean || f.cond === "clean") && cond !== "clean") { if (cond === "unknown") unsure++; return; }
        if ((f.enhanced || f.cond === "enhanced") && cond !== "enhanced") { if (cond === "unknown") unsure++; return; }
        if (f.leftMin != null && !(c.left != null && c.left >= f.leftMin)) { if (c.left == null) unsure++; return; }
        if (f.leftMax != null && !(c.left != null && c.left <= f.leftMax)) { if (c.left == null) unsure++; return; }
        for (var i = 0; i < f.stats.length; i++) {
          var w = f.stats[i], t = total(it, c, w.k);
          if (t == null) { unsure++; return; }
          if (w.lo != null && t < w.lo) return;
          if (w.hi != null && t > w.hi) return;
        }
        rows.push({ item: it, c: c });
      });
    });
    var sk = f.sortKey || (f.sort === "price" ? "price" : f.sort === "new" ? "new" : f.sort === "stat" ? "stat" : null);
    var hk = f.stats[0] ? f.stats[0].k : items[0] ? headline(items[0])[0] : null;
    var cmp = {
      price: function (a, b) { return a.c.u - b.c.u; },
      "price-desc": function (a, b) { return b.c.u - a.c.u; },
      "new": function (a, b) { return a.c.ago - b.c.ago; },
      stat: function (a, b) { return ((total(b.item, b.c, hk) || -1) - (total(a.item, a.c, hk) || -1)) || a.c.u - b.c.u; },
      "stat-asc": function (a, b) { return ((total(a.item, a.c, hk) == null ? 1e9 : total(a.item, a.c, hk)) - (total(b.item, b.c, hk) == null ? 1e9 : total(b.item, b.c, hk))) || a.c.u - b.c.u; }
    }[sk || (f.stats.length ? "price" : "new")];
    // listed now first, then older listings, then sales, each sorted
    var order = { now: 0, older: 1, sold: 2 };
    rows.sort(function (a, b) { return (order[a.c.k] - order[b.c.k]) || cmp(a, b); });
    return { rows: rows, unsure: unsure, unread: unread, items: items, sortKey: sk || (f.stats.length ? "price" : "new"), hk: hk };
  }

  // For a stat query with no exact copy listed now: what we know about that exact step instead (last seen, sales),
  // and which steps ARE listed now. Never a neighbour's price as this step's value.
  function answerFor(W, f) {
    if (!f.item || !f.stats.length) return null;
    var it = W.items[f.item], w = f.stats[0], L = ladder(it, w.k), inRange = L.steps.filter(function (s) { return (w.lo == null || s.v >= w.lo) && (w.hi == null || s.v <= w.hi); });
    var nowSteps = inRange.filter(function (s) { return s.now.length; });
    var seen = inRange.filter(function (s) { return s.now.length || s.older.length || s.sold.length; });
    var lastSeen = seen.length ? Math.min.apply(null, seen.map(function (s) { return s.seen; })) : null;
    var listedNear = L.steps.filter(function (s) { return s.now.length; }).map(function (s) { return s.v; });
    return { stat: w, steps: inRange, listedNow: nowSteps.length, lastSeen: lastSeen, listedElsewhere: listedNear, everSeen: seen.length > 0, unknown: L.unknown };
  }

  // Cycle 6 finding A: whole numbers keep their zeros (100M, not 1M), and a value that would print as 1000K or 1000M
  // rolls up to the next unit. Same rules as the live board's short(). Unknown is "–", never 0.
  function trimDec(s) { return s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, ""); }
  function fmt(n) {
    if (n == null || typeof n !== "number" || !isFinite(n)) return "–";
    if (n > 0 && n < 10 && Math.round(n) !== n) return String(Math.round(n * 100) / 100);
    n = Math.round(n);
    if (n >= 999.5e6) return trimDec((n / 1e9).toFixed(2)) + "B";
    if (n >= 999.5e3) return trimDec((n / 1e6).toFixed(n >= 9.95e6 ? 1 : 2)) + "M";
    if (n >= 1e4) return trimDec((n / 1e3).toFixed(n >= 99.95e3 ? 0 : 1)) + "K";
    return n.toLocaleString("en-US");
  }
  // the exact amount, for the title, the compare view and screen readers
  function exact(n) { return n == null || !isFinite(n) ? "unknown" : (n > 0 && n < 10 && Math.round(n) !== n ? String(Math.round(n * 100) / 100) : Math.round(n).toLocaleString("en-US")) + " mesos"; }
  function ago(m) { if (m == null) return "–"; if (m < 1) return "just now"; if (m < 60) return m + "m ago"; if (m < 48 * 60) return Math.round(m / 60) + "h ago"; return Math.round(m / 1440) + "d ago"; }
  function statText(k, v) { return v + (PER[k] || "") + " " + SHORT[k]; }

  var API = { RULE: RULE, evidence: evidence, valid: valid, sellerKey: sellerKey, natRange: natRange, exact: exact, attachRegistry: attachRegistry, classify: classify, flags: flags, decode: decode, total: total, condition: condition, headline: headline, ladder: ladder, parse: parse, select: select, answerFor: answerFor, fmt: fmt, ago: ago, statText: statText, LABEL: LABEL, SHORT: SHORT, slotsBase: slotsBase, median: median };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.EquipModel = API;
})(this);
