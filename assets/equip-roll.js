/* Shared equipment roll model: natural roll vs scrolls for one stat of one equipment copy (thread 04).
   v5.1: a scrolled copy whose roll/scroll split is unknown shows its actual value only (no difference, no scroll
   range): an unconfirmed breakdown is not published either.
   v5, Dec 22 2026 (owner rule): a reading that cannot be confirmed is never published. display() withholds
   suspicious readings unless the copy is confirmed (copy.confirmed === true: partner scans, or a reading checked
   in game), and always withholds invalid input. Withheld readings stay in split() for private review.
   v4, Dec 21 2026 (owner Visual Review 3): no stars, rarity marks or percentages for visitors. split() and display()
   no longer carry rarity at all; it lives only in EquipRoll.internal.rarity() for analysis and anomaly work.
   A reading outside the expected natural range is "suspicious": kept, shown grey with a "?" difference, never
   dropped, never coloured as a roll. Expected ranges flag, they never block. v3: rarity tiers. v2: findings P and Q. This is the ONLY place a roll is classified; pages and prototypes must
   call it instead of keeping their own rule (finding P: a prototype's own rule gave a 39 ATT Steel Slain a gold star).

   item: a record from equip-rolls.json (base, base_status, slots, rolls, scroll_lines).
   copy: {slotsLeft: integer | null, stats: {ATT: 9, ...}, confirmed: true | absent}. null or absent = not read.
   Never guess, never coerce. confirmed must be exactly true (the caller sets it for partner scans); anything else
   counts as unconfirmed.

   Every result keeps the observed value. Classes (field `cls`), in the order they are decided:
     invalid-input         the copy's slots or value cannot be real (negative, fractional, text, more slots than the item has)
     not-read              the stat was not read
     unverified-reference  the item's base is unknown or conflicting: no base, no roll, no colour (finding Q)
     suspicious            outside the expected range for a natural roll plus what the used slots could add: kept, shown
                           grey and unconfirmed, sent for review (scanner misread, wrong item, or a real exception)
     above | base | below  confirmed natural roll
     enhanced              base-0 stat with a confirmed scroll gain
     unknown-roll          several roll/scroll histories fit: show vs base, no roll colour
     no-roll               the item does not come with this stat and no scroll added any
   `enhanced: true` is also set beside a roll class when scrolls certainly added to the stat.
 */
(function (root) {
  var VERSION = "equip-roll/5.2 2026-12-22";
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
               confirmed: !!copy && copy.confirmed === true, notes: []};
    var slots = item && item.slots, left = copy ? copy.slotsLeft : null;
    if (left === undefined) left = null;
    // 1. the copy's own readings must be possible numbers
    if (left != null && !isCount(left)) { out.cls = "invalid-input"; out.notes.push("slots left is not a whole number of 0 or more: " + JSON.stringify(left)); return out; }
    if (left != null && slots != null && left > slots) { out.cls = "invalid-input"; out.notes.push("more slots left (" + left + ") than the item has (" + slots + ")"); return out; }
    if (v != null && !isCount(v)) { out.cls = "invalid-input"; out.notes.push("stat value is not a whole number of 0 or more: " + JSON.stringify(v)); return out; }
    out.slots_left_read = left; out.slots_total = slots == null ? null : slots;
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
      out.review = true;
      out.notes.push("outside the expected range (natural " + (base - N) + "-" + (base + N) + " plus what " + (out.used_slots == null ? "any" : out.used_slots) + " used slot(s) can add): unconfirmed. Kept and sent for review: misread, wrong item, or a real exception");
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
    }
    return out;
  }
  // INTERNAL ONLY (owner, Visual Review 3): natural roll rarity for analysis and anomaly work. Never on a visitor page.
  // Needs the full research file (equip-rolls.json); the public file has no rarity, so this returns null there.
  function internalRarity(item, o) {
    var out = {rarity: null, max_roll: false, rarity_share: null, rarity_note: null};
    if (!o || !o.roll || o.roll.exact == null || !o.base_known) { out.rarity_note = "natural roll not known exactly"; return out; }
    var N = band(o.base), lo = o.roll.exact; out.max_roll = N > 0 && lo === N;
    if (lo > 0 && N > 0) rate(item, o.stat, o.base + lo, out); else out.rarity_note = "not above base";
    return out;
  }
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
    if (o.cls === "suspicious") return o.value + " (" + (o.vs_base >= 0 ? "+" : "\u2212") + Math.abs(o.vs_base) + "?)";
    if (o.roll && o.roll.exact != null && band(o.base) > 0) {
      var r = o.roll.exact, s = r === 0 ? "Base" : (r > 0 ? "+" : "\u2212") + Math.abs(r);
      return o.value + " (" + s + (o.enhanced ? ", +" + o.scrolls.exact + " scrolls" : "") + ")";
    }
    if (o.cls === "enhanced") return o.value + " (+" + o.scrolls.exact + ")";
    if (o.cls === "no-roll") return String(o.value);
    return o.value + " (" + (o.vs_base === 0 ? "Base" : (o.vs_base > 0 ? "+" : "\u2212") + Math.abs(o.vs_base)) + ")";
  }
  // the same parts and tones for every stat (ATT, MATT, DEF, ACC, CRIT ...): actual, base, difference, roll.
  // Tones (owner, Visual Review 3): green = confirmed above-base natural roll, neutral = base, red = below base,
  // blue = confirmed scroll gain (kept apart from the roll), grey = unknown or unconfirmed. No gold, no stars, no
  // rarity. Never a price or market colour. Every tone has signed numbers or words beside it, never colour alone.
  function sgn(n) { return n === 0 ? "0" : (n > 0 ? "+" : "\u2212") + Math.abs(n); }
  // Owner rule (Dec 22 2026): bad data is never given out. Invalid input is never published; a reading outside the
  // expected range is published only when the copy is confirmed (partner scans). Everything else read is published.
  function publishable(o) { return o.cls !== "invalid-input" && (o.cls !== "suspicious" || o.confirmed === true); }
  function display(o) {
    if (!publishable(o)) return {stat: o.stat, withheld: true, value: null, base: null, base_known: false, vs_base: null,
                                  roll: null, scrolls: null, slots_left: null, slots_total: null, slots_text: null,
                                  tone: null, unconfirmed: true, review: true, text: "", say: ""};
    // Owner (Dec 22 2026, 7:41 PM ET): no roll/scroll breakdown for visitors. Show the stat, its difference from the
    // base, and how many slots are left. The split stays inside split() for checks and review only.
    var d = {stat: o.stat, withheld: false, value: o.value, base: o.base_known ? o.base : null, base_known: !!o.base_known,
             vs_base: o.vs_base == null ? null : sgn(o.vs_base), roll: null, scrolls: null,
             slots_left: o.slots_left_read == null ? null : o.slots_left_read, slots_total: o.slots_total == null ? null : o.slots_total,
             slots_text: null, tone: "neutral", unconfirmed: false, review: !!o.review, text: "", say: ""};
    if (d.slots_left != null) d.slots_text = d.slots_left + (d.slots_left === 1 ? " slot left" : " slots left");
    if (o.cls === "invalid-input") { d.tone = "grey"; d.unconfirmed = true; d.text = "unreadable"; d.say = o.stat + " unreadable"; return d; }
    if (o.value == null) { d.tone = "grey"; d.unconfirmed = true; d.text = "?"; d.say = o.stat + " not read"; return d; }
    if (!o.base_known) { d.tone = "grey"; d.unconfirmed = true; d.text = String(o.value); d.say = o.stat + " " + o.value + ", no verified base to compare"; return d; }
    var diff = o.vs_base, dt = diff === 0 ? "Base" : sgn(diff);
    d.text = o.cls === "no-roll" && diff === 0 ? String(o.value) : o.value + " (" + dt + ")";
    if (o.cls === "suspicious") d.tone = "grey";                       // only reaches here when confirmed (partner)
    else if (o.condition === "clean" && o.roll && o.roll.exact != null && band(o.base) > 0)
      d.tone = o.roll.exact > 0 ? "green" : o.roll.exact < 0 ? "red" : "neutral";   // a clean copy: the difference is its roll
    else if (diff < 0) d.tone = "red";                                // scrolls never subtract: the roll is surely below base
    else if (o.scrolls && (o.scrolls.exact != null ? o.scrolls.exact : o.scrolls.min) > 0) d.tone = "blue";  // some scroll gain is certain
    else d.tone = "neutral";                                         // could be roll or scrolls: no claim either way
    var w = [o.stat + " " + o.value, "base " + o.base];
    if (o.cls === "suspicious") w.push(sgn(diff) + " versus base, outside the usual range, confirmed scan");
    else w.push(diff === 0 ? "at base" : Math.abs(diff) + (diff > 0 ? " above" : " below") + " base");
    if (d.slots_text) w.push(d.slots_text);
    d.say = w.join(", ");
    return d;
  }
  // which stats a visitor is shown for an item, one rule for every page (owner, Dec 27 2026). Magic defense never; weapon defense
  // only on shields and on what has no other stat. Display only: both are still read, kept and searched
  var PRIORITY = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "HP", "MP", "SPEED", "JUMP", "ACC", "AVOID", "CRIT", "CRITDMG", "WDEF"];
  function shown(rg) {
    var p = (rg && rg.presentation) || {}, b = (rg && rg.base) || {}, shield = !!rg && rg.category === "Shield";
    var other = PRIORITY.filter(function (k) { return k !== "WDEF" && b[k]; });
    var wdef = shield || (!other.length && !!b.WDEF);
    var ok = function (k) { return k !== "MDEF" && (k !== "WDEF" || wdef); };
    var head = (p.headline && p.headline.length ? p.headline : ["ATT"]).filter(ok);
    if (!head.length) head = other.length ? [other[0]] : wdef ? ["WDEF"] : ["ATT"];
    var hide = (p.hide || []).filter(function (k) { return head.indexOf(k) < 0; });
    ["MDEF"].concat(wdef ? [] : ["WDEF"]).forEach(function (k) { if (hide.indexOf(k) < 0) hide.push(k); });
    var o = {}; for (var k in p) o[k] = p[k];
    o.headline = head; o.show = (p.show || []).filter(ok); o.hide = hide;
    return o;
  }
  var api = {VERSION: VERSION, PRIORITY: PRIORITY, shown: shown, band: band, split: split, classify: classify, label: label, display: display, publishable: publishable,
             internal: {rarity: internalRarity}};
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.EquipRoll = api;
})(this);
