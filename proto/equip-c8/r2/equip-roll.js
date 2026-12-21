/* Shared equipment roll model: natural roll vs scrolls for one stat of one equipment copy (thread 04).
   v3, Dec 21 2026: owner approved gold for the rarest 5% of reliable natural rolls, with perfect rolls kept apart
   from other rare rolls. Rarity is a separate field (`rarity`: "perfect" | "rare" | null); the class stays
   above | base | below. display() gives every stat the same parts and tones. v2: reviewer findings P and Q. This is the ONLY place a roll is classified; pages and prototypes must
   call it instead of keeping their own rule (finding P: a prototype's own rule gave a 39 ATT Steel Slain a gold star).

   item: a record from equip-rolls.json (base, base_status, slots, rolls, scroll_lines).
   copy: {slotsLeft: integer | null, stats: {ATT: 9, ...}}. null or absent = not read. Never guess, never coerce.

   Every result keeps the observed value. Classes (field `cls`), in the order they are decided:
     invalid-input         the copy's slots or value cannot be real (negative, fractional, text, more slots than the item has)
     not-read              the stat was not read
     unverified-reference  the item's base is unknown or conflicting: no base, no roll, no colour (finding Q)
     suspicious            the value fits neither the natural band nor anything the used slots could add: kept, flagged
     above | base | below  confirmed natural roll; `rarity` says if it is a perfect or rare roll (see below)
     enhanced              base-0 stat with a confirmed scroll gain
     unknown-roll          several roll/scroll histories fit: show vs base, no roll colour
     no-roll               the item does not come with this stat and no scroll added any
   `enhanced: true` is also set beside a roll class when scrolls certainly added to the stat.

   Rarity (natural roll quality only; never scrolls, never price):
     rarity "perfect"  the natural roll is the top of the band AND that roll is in the rarest 5% of this item's copies
     rarity "rare"     in the rarest 5% but not the top of the band
     rarity null       anything else, including not enough reliable copies (rarity_note says why)
     max_roll true     the natural roll is the top of the band, whether or not it is rare (a band-1 +1 is common)
   Needs: an exact natural roll, a VERIFIED base, and the item's rolls[k].rarity.by_value entry from equip-rolls.json
   (200+ qualifying clean copies; the 95% upper bound of "rolled at least this well" at most 5%). */
(function (root) {
  var VERSION = "equip-roll/3 2026-12-21";
  var KNOWN = {VERIFIED: 1, VERIFIED_CLIENT_ONLY: 1};
  function band(b) { return b > 0 ? Math.min(Math.floor(b / 10) + 1, 5) : 0; }
  function isCount(x) { return typeof x === "number" && isFinite(x) && x >= 0 && Math.floor(x) === x; }
  function gainsFor(item, k) {
    var g = {};
    (item.scroll_lines || []).forEach(function (l) {
      Object.keys(l.adds_per_success || {}).forEach(function (gr) { var v = l.adds_per_success[gr][k]; if (v > 0) g[v] = 1; });
    });
    return Object.keys(g).map(Number);
  }
  function reachable(gains, slots) {
    var s = {0: 1};
    for (var i = 0; i < slots; i++) {
      var n = {}; Object.keys(s).forEach(function (t) { t = +t; n[t] = 1; gains.forEach(function (g) { n[t + g] = 1; }); }); s = n;
    }
    return s;
  }
  function split(item, copy, k) {
    var stats = (copy && copy.stats) || {}, v = stats[k] === undefined ? null : stats[k];
    var out = {model: VERSION, stat: k, value: v, base: null, base_known: false, vs_base: null, condition: "unknown",
               used_slots: null, roll: null, scrolls: null, cls: "not-read", enhanced: false,
               rarity: null, max_roll: false, rarity_share: null, rarity_note: null, notes: []};
    var slots = item && item.slots, left = copy ? copy.slotsLeft : null;
    if (left === undefined) left = null;
    // 1. the copy's own readings must be possible numbers
    if (left != null && !isCount(left)) { out.cls = "invalid-input"; out.notes.push("slots left is not a whole number of 0 or more: " + JSON.stringify(left)); return out; }
    if (left != null && slots != null && left > slots) { out.cls = "invalid-input"; out.notes.push("more slots left (" + left + ") than the item has (" + slots + ")"); return out; }
    if (v != null && !isCount(v)) { out.cls = "invalid-input"; out.notes.push("stat value is not a whole number of 0 or more: " + JSON.stringify(v)); return out; }
    if (left != null && slots != null) { out.used_slots = slots - left; out.condition = left === slots ? "clean" : "scrolled"; }
    else out.notes.push(slots == null ? "the item's slot count is unknown" : "slots left not read: condition unknown, never clean");
    if (v == null) { out.notes.push("not read"); return out; }
    // 2. the reference must be known; a confirmed 0 (stat absent from a VERIFIED base) is different from unknown
    if (!item || !KNOWN[item.base_status]) {
      out.cls = "unverified-reference";
      out.notes.push("base " + (item && item.base_status ? item.base_status.toLowerCase() : "unknown") + ": the copy's value is shown as read, with no comparison");
      return out;
    }
    var base = (item.base || {})[k]; base = base == null ? 0 : base;
    out.base = base; out.base_known = true; out.vs_base = v - base;
    // 3. which natural rolls the used slots could turn into this value
    var N = band(base), gains = gainsFor(item, k);
    var maxUsed = out.used_slots != null ? out.used_slots : (slots != null ? slots : null);
    if (maxUsed == null && gains.length) { out.cls = "unknown-roll"; out.notes.push("slot count unknown: the split cannot be bounded"); return out; }
    var reach = gains.length ? reachable(gains, maxUsed) : {0: 1};
    var feas = [];
    for (var r = -N; r <= N; r++) if (reach[v - base - r]) feas.push(r);
    if (!feas.length) {
      out.cls = "suspicious";
      out.notes.push("outside the natural band (" + (base - N) + "-" + (base + N) + ") and what " + (out.used_slots == null ? "any" : out.used_slots) + " used slot(s) can add: misread, wrong item or an unseen roll. Kept for review, never coloured");
      return out;
    }
    var lo = feas[0], hi = feas[feas.length - 1];
    out.roll = lo === hi ? {exact: lo} : {min: lo, max: hi};
    out.scrolls = lo === hi ? {exact: v - base - lo} : {min: v - base - hi, max: v - base - lo};
    out.enhanced = (lo === hi ? out.scrolls.exact : out.scrolls.min) > 0;
    if (N === 0) out.cls = out.enhanced ? "enhanced" : "no-roll";
    else if (lo !== hi) out.cls = "unknown-roll";
    else {
      out.cls = lo < 0 ? "below" : lo === 0 ? "base" : "above";
      out.max_roll = lo === N;
      if (lo > 0) rate(item, k, base + lo, out);
    }
    if (out.rarity_note == null && out.cls === "unknown-roll") out.rarity_note = "natural roll not known exactly";
    return out;
  }
  // natural roll quality, from the item's own reliable clean copies; nothing else may set it
  function rate(item, k, natural, out) {
    if (item.base_status !== "VERIFIED") { out.rarity_note = "base not VERIFIED"; return; }
    var ra = ((item.rolls || {})[k] || {}).rarity;
    if (!ra || !ra.reliable) { out.rarity_note = (ra && ra.why_not) || "no rarity data for this item"; return; }
    var e = (ra.by_value || {})[String(natural)];
    if (!e) { out.rarity_note = "no rarity entry for " + natural; return; }
    out.rarity_share = e.share_at_or_above;
    if (e.tier === "perfect" || e.tier === "rare") out.rarity = e.tier;
    else out.rarity_note = "not in the rarest 5% (" + (Math.round(e.share_at_or_above * 1000) / 10) + "% of copies roll at least this well)";
  }
  // every stat worth showing on this copy: the item's own and anything read
  var ORDER = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "HP", "MP", "WDEF", "MDEF", "ACC", "AVOID", "SPEED", "JUMP", "CRIT", "CRITDMG"];
  function classify(item, copy) {
    var ks = {};
    Object.keys((item && item.base) || {}).forEach(function (k) { ks[k] = 1; });
    Object.keys((copy && copy.stats) || {}).forEach(function (k) { if (ORDER.indexOf(k) >= 0) ks[k] = 1; });
    return ORDER.filter(function (k) { return ks[k]; }).map(function (k) { return split(item, copy, k); });
  }
  // the owner's "36 (+2)" form: value and the confirmed roll in one cell; vs base when the roll is not known
  function label(o) {
    if (o.cls === "invalid-input") return "unreadable";
    if (o.value == null) return "?";
    if (!o.base_known) return String(o.value);
    if (o.cls === "suspicious") return o.value + " (check)";
    if (o.roll && o.roll.exact != null && band(o.base) > 0) {
      var r = o.roll.exact, s = r === 0 ? "Base" : (r > 0 ? "+" : "\u2212") + Math.abs(r);
      return o.value + " (" + s + (o.enhanced ? ", +" + o.scrolls.exact + " scrolls" : "") + ")";
    }
    if (o.cls === "enhanced") return o.value + " (+" + o.scrolls.exact + " scrolls)";
    if (o.cls === "no-roll") return String(o.value);
    return o.value + " (" + (o.vs_base >= 0 ? "+" : "\u2212") + Math.abs(o.vs_base) + " vs base)";
  }
  // the same parts and tones for every stat (ATT, MATT, DEF, ACC, CRIT ...): actual, base, difference, roll quality.
  // tone of the roll: gold (perfect or rare), green (above), neutral (base), red (below);
  // scrolls are a separate blue part; grey = unknown, unverified, check, unreadable. Never a price or market colour.
  function sgn(n) { return n === 0 ? "0" : (n > 0 ? "+" : "\u2212") + Math.abs(n); }
  function display(o) {
    var d = {stat: o.stat, value: o.value, base: o.base_known ? o.base : null, vs_base: o.vs_base == null ? null : sgn(o.vs_base),
             roll: null, scrolls: null, rarity: o.rarity, max_roll: o.max_roll, tone: "grey", symbol: null, text: label(o), say: ""};
    var r = o.roll && o.roll.exact != null ? o.roll.exact : null;
    if (r != null && band(o.base) > 0) {
      d.roll = {text: r === 0 ? "Base" : sgn(r), tone: o.rarity ? "gold" : r > 0 ? "green" : r < 0 ? "red" : "neutral"};
      d.tone = d.roll.tone;
      d.symbol = o.rarity === "perfect" ? "\u2605" : o.rarity === "rare" ? "\u2606" : null;
    } else if (o.cls === "no-roll" || o.cls === "enhanced") d.tone = "neutral";
    if (o.scrolls && o.scrolls.exact != null && o.scrolls.exact > 0) d.scrolls = {text: "+" + o.scrolls.exact, tone: "blue"};
    else if (o.scrolls && o.scrolls.max > 0) d.scrolls = {text: "+" + Math.max(o.scrolls.min, 0) + "\u2013" + o.scrolls.max, tone: "blue"};
    // words for screen readers and colour-blind visitors: never colour alone
    var w = [o.stat + " " + (o.value == null ? "not read" : o.value)];
    if (o.cls === "invalid-input") w = [o.stat + " unreadable"];
    else if (o.cls === "suspicious") w.push("outside the possible range, needs checking");
    else if (!o.base_known) { if (o.value != null) w.push("no verified base to compare"); }
    else {
      w.push("base " + o.base);
      if (d.roll) w.push(r === 0 ? "natural roll at base" : "natural roll " + Math.abs(r) + (r > 0 ? " above" : " below") + " base");
      if (o.rarity === "perfect") w.push("perfect roll, rarest " + Math.max(Math.round(o.rarity_share * 1000) / 10, 0.1) + "% or less");
      else if (o.rarity === "rare") w.push("rare roll, rarest " + Math.max(Math.round(o.rarity_share * 1000) / 10, 0.1) + "%");
      if (d.scrolls) w.push("plus " + d.scrolls.text.slice(1) + " from scrolls");
      if (o.cls === "unknown-roll") w.push(sgn(o.vs_base) + " versus base, natural roll unknown");
    }
    d.say = w.join(", ");
    return d;
  }
  var api = {VERSION: VERSION, band: band, split: split, classify: classify, label: label, display: display};
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.EquipRoll = api;
})(this);
