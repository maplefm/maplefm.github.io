// Equipment card B1 (Cycle 8, thread 01). The owner approved B1 as shown in Visual Reviews 3-5 and its launch on
// Dec 22 2026. The board (assets/board.js b1Load) shows it for every equipment item; ?equip=cur shows the card before it,
// and any load or draw failure falls back to that card. Rules it keeps:
//  - colours and every reading's text come ONLY from thread 04's shared model, assets/equip-roll.js display() (finding
//    P), with data/equip-rolls.public.json (visitor-safe: actual, base, difference; no rarity, counts, prices or ranges);
//  - every stat reads "value (difference from base)", slots left in words; no natural/scroll breakdown (owner Dec 22);
//  - a reading outside what the item is expected to roll is never shown unless confirmed (partner scans), and is never
//    capped or deleted (owner Dec 22: "If it's not confirmed, then we don't put it out");
//  - listings name the seller's in-game name, never the shop title; no stars, rarity or legends; copies are never
//    merged (finding O). It reads only what the board already gives this visitor, so member-only listings stay member-only.
//   FMEQB.render(name, { host: element, view: "phone" | "desktop" })
(function () {
  "use strict";
  var REF = null, DAY = 864e5, H = 36e5, ST = null, CAME = null;   // CAME: the deal this card was opened from, so its shop can be marked
  var LS_SORT = "fm-eq-sort";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  function fmt(n) {
    if (n == null || isNaN(n)) return "—";
    // a number that would round up to 1000 of a unit is said in the next one: 999,999 is 1M, never 1000K (the board's
    // short() does the same)
    var a = Math.abs(n), s;
    if (a >= 999.5e6) s = (a >= 9.995e9 ? Math.round(n / 1e8) / 10 : Math.round(n / 1e7) / 100).toFixed(a >= 9.995e9 ? 1 : 2).replace(/\.?0+$/, "") + "B";
    else if (a >= 999.5e3) s = (a >= 9.995e6 ? Math.round(n / 1e5) / 10 : Math.round(n / 1e4) / 100).toFixed(a >= 9.995e6 ? 1 : 2).replace(/\.?0+$/, "") + "M";
    else if (a >= 1e3) s = (a >= 99.95e3 ? Math.round(n / 1e3) : Math.round(n / 100) / 10).toFixed(a >= 99.95e3 ? 0 : 1).replace(/\.0$/, "") + "K";
    else s = String(Math.round(n));
    return s;
  }
  var spoken = function (n) { return n == null ? "none" : (n >= 1e6 ? (Math.round(n / 1e4) / 100).toFixed(2).replace(/\.?0+$/, "") + " million" : n >= 1e3 ? Math.round(n / 1e3) + " thousand" : String(n)) + " mesos"; };
  // a meso amount: the number with the in-game coin after it (.mz in nav.css, which also says "mesos" to a screen reader)
  var mz = function (n) { return n == null || isNaN(n) ? "\u2014" : '<span class="mz">' + fmt(n) + "</span>"; };
  // "2.5m", "2.5mil", "800k", "1,200,000" -> mesos; anything else -> null. The same reading as parseMesos in board.js
  // (tests/price-same.cjs holds them together): "1,5m" can be meant two ways, so it is not read
  function parsePrice(s) {
    var m = /^\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(k|m|mil|mill|million|b|bil|billion)?\s*$/i.exec(String(s == null ? "" : s)); if (!m) return null;
    var v = parseFloat(m[1].replace(/,/g, "") + (m[2] || "")); if (!isFinite(v)) return null;
    return Math.round(v * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[3] || "").charAt(0).toLowerCase()] || 1));
  }
  function ago(t) { var m = Math.max(1, Math.round((Date.now() - t) / 6e4)); if (m < 60) return m + "m"; var h = Math.round(m / 60); if (h < 48) return h + "h"; return Math.round(h / 24) + "d"; }
  var SN = { ATT: "ATT", MATT: "M.ATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", ACC: "ACC", AVOID: "AVD", SPEED: "Speed", JUMP: "Jump", HP: "HP", MP: "MP", WDEF: "W.DEF", MDEF: "M.DEF", CRIT: "Crit", CRITDMG: "Crit dmg" };
  var SAY = { ATT: "attack", MATT: "magic attack", ACC: "accuracy", AVOID: "avoid", WDEF: "weapon defense", MDEF: "magic defense", CRIT: "critical rate", CRITDMG: "critical damage" };
  function load() {
    return REF ? Promise.resolve() : fetch("/data/equip-rolls.public.json?v=" + (window.__B1V || "")).then(function (r) { return r.json(); }).then(function (j) { REF = { byName: {} }; (j.items || []).forEach(function (it) { REF.byName[it.name] = it; }); });
  }

  // ---------- model: every copy the board holds, each with the shared model's reading of every stat that matters
  function model(name, opt) {
    var D = fmD(), it = D.byName[name] || { buy: [], sales: [] }, rg = REF.byName[name] || null, now = Date.now();
    // the headline: what the item is bought for. Earrings, capes, hats and armour sell on whichever main stat a copy has
    // (9 DEX, 7 LUK), gloves on ATT or M.ATT: each copy is read on the highest of its family and the cell names the stat
    // which stats those are, defense left out, is decided in one place for every page: EquipRoll.shown
    var pres = EquipRoll.shown(rg), H = pres.headline, HIDE = pres.hide;
    var MAIN = ["STR", "DEX", "INT", "LUK"], fam = H.filter(function (k) { return MAIN.indexOf(k) >= 0; });
    if (!fam.length) fam = H[0] === "ATT" && H.indexOf("MATT") >= 0 ? ["ATT", "MATT"] : [H[0]];
    if (opt.stat) fam = [opt.stat];
    var baseOf = (rg && rg.base) || {}, P = fam.filter(function (k) { return baseOf[k]; })[0] || fam[0];
    var pickP = function (stats) {
      var best = null; fam.forEach(function (k) { var v = stats[k]; if (typeof v === "number" && (best == null || v > stats[best] || (v === stats[best] && baseOf[k] && !baseOf[best]))) best = k; });
      if (best == null) fam.forEach(function (k) { if (best == null && baseOf[k]) best = k; });
      return best || fam[0];
    };
        // what else a buyer checks comes from Game Data's per-item presentation (shown, hidden), never a table kept here
    var secAll = H.filter(function (k) { return fam.indexOf(k) < 0; }).concat(pres.show || [])
      .filter(function (k, i, a) { return SN[k] && fam.indexOf(k) < 0 && a.indexOf(k) === i && HIDE.indexOf(k) < 0; });
    var copies = [], seen = new Set(), ids = {}, alike = {}; var held = [];   // unconfirmed odd readings: kept for review, not shown
    // one sale once, as the ordinary card counts them: the same seller and price within 10 minutes is one sale, however
    // many scanners saw it. The board says which (opt.sales); on its own every sale counts
    var once = opt.sales ? new Set(opt.sales) : null;
    function add(l, kind) {
      if (!l || l.chat || l.b || seen.has(l)) return; seen.add(l);
      var x = l.x || {}, stats = {};
      Object.keys(x).forEach(function (k) { if (k[0] !== "_" && SN[k] && typeof x[k] === "number") stats[k] = x[k]; });
      // finding O: a copy is one listing object; two copies that agree on everything still differ in where and when
      // they were seen, so nothing here merges copies. The board already folds repeat sightings of one copy together.
      var left = x.SLOTS === undefined ? null : x.SLOTS;
      var c = { id: copies.length, kind: kind, u: l.u, t: l.t, stats: stats, left: left, ch: l.c || null, room: l.r ? String(l.r).replace(/^FM(\d)/, "FM $1") : null,
        shop: l.sh || null, seller: l.s, fresh: l.st === "up", fake: !!l.fake, l: l, rep: kind === "ask" && !l.chat, dup: kind === "sold" && !!once && !once.has(l),
        // the same copy after a live update, for compare. A code: the page's text never holds a name it doesn't show. A shop
        // that is seen again has a new time, so a listing goes by what it is and where; a sale keeps its time
        ck: [kind, l.s, l.u, l.c, l.r, kind === "sold" ? l.t + "|" + (l.oc || 0) : JSON.stringify(Object.keys(stats).sort().map(function (k) { return [k, stats[k]]; }))].join("|"),
        // the seller's in-game name, as the board shows it (owner Dec 22: listings show the IGN, never a shop title);
        // a name the board flags as misread shows "name not read" rather than a wrong name
        ign: typeof l.s === "string" && !/^\s*(\?+|unknown|none|null|undefined|-+|\u2013)\s*$/i.test(l.s) && !l.nu && !l.ns ? l.s : null };
      c.P = pickP(stats);
      // partner scans are confirmed (owner Dec 22); the shared model needs exactly true
      var cf = c.cf = l.who === "Partner" || l.who === "VioletScanner" ? true : undefined;
      c.read = rg ? EquipRoll.split(rg, { slotsLeft: left, stats: stats, confirmed: cf }, c.P) : { cls: "unverified-reference", stat: c.P, value: stats[c.P] == null ? null : stats[c.P], base_known: false };
      c.sec = {}; secAll.forEach(function (k) { if (stats[k] != null) c.sec[k] = rg ? EquipRoll.split(rg, { slotsLeft: left, stats: stats, confirmed: cf }, k) : { cls: "unverified-reference", value: stats[k] }; });
      c.cond = c.read.condition || (left == null ? "unknown" : rg && left === rg.slots ? "clean" : "scrolled");
      // owner Dec 22: a reading outside what the item is expected to roll is never shown to visitors unless it is
      // confirmed (partner scans count as confirmed). It is kept, counted and left for review, never deleted or capped.
      // the shared model decides (EquipRoll.publishable): a withheld headline keeps the whole copy back; a withheld
      // secondary stat is simply not drawn and never feeds a row, a filter or a price
      if (c.read.value != null && rg && !EquipRoll.publishable(c.read)) { held.push({ id: c.id, stats: stats, left: left, cls: c.read.cls }); return; }
      Object.keys(c.sec).forEach(function (k) { if (rg && !EquipRoll.publishable(c.sec[k])) delete c.sec[k]; });
      // one shop can hold several alike at one price: the first, the second, …
      var n = alike[c.ck] = (alike[c.ck] || 0) + 1; c.ck = key(c.ck + "|" + n);
      copies.push(c);
    }
    (it.buy || []).forEach(function (l) { if (l.st !== "gone" && l.st !== "sold") add(l, "ask"); });
    (it.sales || []).forEach(function (l) { if (now - l.t <= 14 * DAY) add(l, "sold"); });
    (opt.extra || []).forEach(function (l) { add(l, l.so ? "sold" : "ask"); });
    // nothing read on the headline (a base not confirmed, a reader that skips the stat): show what was read instead
    if (!opt.stat && copies.length && !copies.some(function (c) { return c.read.value != null; })) {
      var cnt = {}; copies.forEach(function (c) { Object.keys(c.stats).forEach(function (k) { if (k !== "SLOTS" && k !== "UP") cnt[k] = (cnt[k] || 0) + 1; }); });
      // never magic defense, and defense only when nothing else was read; the stat read most, then the one players look for first
      var top = Object.keys(cnt).filter(function (k) { return k !== "MDEF"; }).sort(function (a, b) { return (a === "WDEF") - (b === "WDEF") || cnt[b] - cnt[a] || EquipRoll.PRIORITY.indexOf(a) - EquipRoll.PRIORITY.indexOf(b); })[0];
      if (top) return model(name, Object.assign({}, opt, { stat: top }));
    }
    // a secondary is a column only when copies actually differ on it (or it is the item's own valued stat)
    var sec = secAll.filter(function (k) { var v = {}; copies.forEach(function (c) { if (c.sec[k] && c.sec[k].value != null) v[c.sec[k].value] = 1; }); return Object.keys(v).length > 1; }).slice(0, 2);
    var base = rg && rg.base_status && /^VERIFIED/.test(rg.base_status) ? (rg.base || {})[P] || 0 : null;
    var fams = {}; copies.forEach(function (c) { if (c.read.value != null) fams[c.P] = 1; });
    // gloves with M.ATT read and no ATT anywhere are M.ATT gloves: the card names that stat, also on copies without one
    var only = Object.keys(fams);
    if (only.length === 1 && only[0] !== P && MAIN.indexOf(P) < 0) { P = only[0]; copies.forEach(function (c) { if (c.read.value == null) { c.P = P; c.read.stat = P; } }); }
    return { held: held, name: name, it: it, rg: rg, P: P, fam: fam, multi: Object.keys(fams).length > 1 || fam.length > 1 && MAIN.indexOf(P) >= 0, sec: sec, base: base, band: base != null ? EquipRoll.band(base) : null, slots: rg ? rg.slots : null, copies: copies,
      hide: HIDE, verified: !!(rg && /^VERIFIED/.test(rg.base_status || "")), lv: rg && rg.req_level, cls: rg && rg.classes, cat: rg && rg.category };
  }

  // ---------- one stat cell: "36 (+2)" with the colour and a symbol from the shared model's class (never our own rule)
  // the shared model's display (equip-roll/3): tone, roll text, scroll part and the star all come from EquipRoll.display,
  // so ATT, DEF, ACC and crit look alike and the card keeps no colour rule of its own
  // Owner, Visual Review 3: no stars, no rarity, no grading. equip-roll/4's display() has none to give (rarity is
  // internal to Game Data); the tones are green, neutral, red, blue and grey only.
  var TONE = { green: "hi", neutral: "base", red: "lo", blue: "scr", grey: "unk" };
  var sgn = function (n) { return n > 0 ? "+" + n : n < 0 ? "\u2212" + Math.abs(n) : "0"; };
  // every shown stat reads "value (difference from base)": clean "36 (+2)", scrolled "42 (+8)". Text and tone come only from
  // the shared model's display() (equip-roll 5.2; finding P): clean copies green/neutral/red by roll; scrolled copies blue
  // only where some scroll gain is certain, else neutral (red below base); grey for a confirmed odd scan. No breakdown,
  // no "?" (owner Dec 22). A withheld (unconfirmed) reading is never drawn.
  function cell(o, P, small, named) {
    if (!o || o.value == null) return small ? "" : '<span class="b2-v b2-unk"><b>\u2014</b><i>not read</i></span>';
    if (o.cls === "invalid-input") return '<span class="b2-v b2-unk"><b>' + esc(o.value) + '</b><i>unreadable</i></span>';
    var d = EquipRoll.display(o);
    if (d.withheld) return "";
    var tone = !o.base_known ? "plain" : TONE[d.tone] || "plain";
    var tag = !o.base_known || d.vs_base == null ? "" : d.vs_base === "0" ? "Base" : d.vs_base;
    var lab = small || named ? (SN[o.stat] || o.stat) + " " : "";
    return '<span class="b2-v b2-' + tone + (small ? " b2-sm" : "") + '"><b>' + lab + o.value + '</b>' + (tag ? '<i>(' + tag + ')</i>' : "") + "</span>";
  }
  function sayCell(o) {
    if (!o || o.value == null) return "not read";
    var d = EquipRoll.display(o);
    if (d.withheld) return "";
    // the row says slots left once, so the model's slots phrase is left off here
    return String(d.say || (o.stat + " " + o.value)).replace(/, \d+ slots? left$/, "").replace(/^(\w+) /, function (m0, k) { return (SAY[k] || SN[k] || k) + " "; });
  }
  function key(t) { var a = 5381, b = 52711; for (var n = 0; n < t.length; n++) { a = (a * 33 ^ t.charCodeAt(n)) >>> 0; b = (b * 31 + t.charCodeAt(n)) >>> 0; } return a.toString(36) + b.toString(36); }
  // recent sales open newest first, whatever order the shops are in
  function order(s) { return s.tab === "sales" ? s.sortS : s.sort; }
  function defaults(o) {
    var sort = "cheap"; try { sort = localStorage.getItem(LS_SORT) || "cheap"; } catch (e) {}
    return { pk: o.pk || null, cond: o.cond || "clean", sel: o.sel != null ? String(o.sel) : null, sort: sort === "recent" ? "recent" : "cheap", f: { mode: "min", v: null, max: null, left: null, sec: {}, fresh: 0, listed: false }, open: false, more: false, rowsAll: false, tab: "buy", sortS: "recent", cmp: false, side: false, pick: [] };
  }
  // the stats to choose between: only those a copy of the chosen condition really has. Clean gloves have no attack until a
  // scroll adds it, so Clean offers neither ATT nor M.ATT there. Read from the copies, never from a list kept here: a clean
  // copy that does show one brings its button back. With nothing to choose every copy is listed, and the visitor's pick
  // waits for the next condition that has it
  function hasCond(s, c) { return s.cond === "any" || c.cond === s.cond; }
  function kinds(m, s) { return m.fam.filter(function (k) { return m.copies.some(function (c) { return c.P === k && c.read.value != null && hasCond(s, c); }); }); }
  function pkOf(m, s) { var K = kinds(m, s); return K.length < 2 ? "all" : K.indexOf(s.pk) >= 0 ? s.pk : MAINS(m) || !s.pk ? "all" : K[0]; }
  // a clean copy of an item whose own stats hold none of these: nothing was missed, there is nothing to read
  function bare(m, c) { return c.read.value == null && c.cond === "clean" && m.verified && !m.fam.some(function (k) { return m.rg.base && m.rg.base[k]; }) && Object.keys(c.stats).length > 0; }
  function onlyBare(m, s) { return s.cond === "clean" && !kinds(m, s).length && m.copies.some(function (c) { return bare(m, c); }); }
  function mainWord(m, s) { var k = pkOf(m, s), K = kinds(m, s); return k !== "all" ? SN[k] : K.length === 1 ? SN[K[0]] : m.fam.length > 2 ? "Stat" : m.multi && K.length ? m.fam.map(function (x) { return SN[x]; }).join("/") : SN[m.P]; }
  // clean copies without a first stat are listed by the stats they do have (gloves by crit)
  function byRest(m, s, R) { return onlyBare(m, s) && R.some(function (o) { return m.sec.some(function (k) { return o.c0.sec[k] && o.c0.sec[k].value != null; }); }); }
  // the first stat of a row. A clean copy with none reads "Clean", or leaves the place to the rest (all of them)
  function lead(m, c, rest, more) { return !bare(m, c) || (rest && !more) ? cell(c.read, m.P, false, true) : rest ? "" : '<span class="b2-v b2-base"><b>Clean</b></span>'; }
  function activeFilters(m, s) {
    var f = s.f, a = [];
    if (f.v != null) a.push({ k: "v", t: mainWord(m, s) + (f.mode === "exact" ? " = " : " \u2265 ") + f.v });
    if (f.max != null) a.push({ k: "max", t: "\u2264 " + fmt(f.max) + " mesos", h: "\u2264 " + mz(f.max) });
    if (f.left != null) a.push({ k: "left", t: f.left + "+ slots left" });
    Object.keys(f.sec).forEach(function (k) { if (f.sec[k] != null) a.push({ k: "sec:" + k, t: SN[k] + " \u2265 " + f.sec[k] }); });
    if (f.fresh) a.push({ k: "fresh", t: "seen < " + (f.fresh / H) + "h" });
    if (f.listed) a.push({ k: "listed", t: "listed now" });
    return a;
  }
  function passStat(m, s, c, pk) {
    var f = s.f, v = c.read.value;
    if (pk !== "all" && c.P !== pk) return false;
    if (s.cond === "clean" && c.cond !== "clean") return false;
    if (s.cond === "scrolled" && c.cond !== "scrolled") return false;
    if (f.v != null && (v == null || (f.mode === "exact" ? v !== f.v : v < f.v))) return false;
    if (f.left != null && (c.left == null || c.left < f.left)) return false;
    for (var k in f.sec) if (f.sec[k] != null && (!c.sec[k] || c.sec[k].value == null || c.sec[k].value < f.sec[k])) return false;
    return true;
  }
  function passAsk(s, c) { var f = s.f; if (f.max != null && c.u > f.max) return false; if (f.fresh && Date.now() - c.t > f.fresh) return false; return true; }
  // a row is one exact combination: the headline value, every shown secondary, and slots left once scrolled
  var MAINS = function (m) { return m.fam.some(function (k) { return ["STR", "DEX", "INT", "LUK"].indexOf(k) >= 0; }); };
  function rowKey(m, s, c) { var k = (m.multi ? c.P + ":" : "") + c.read.value; m.sec.forEach(function (q) { k += "|" + (c.sec[q] ? c.sec[q].value : "?"); }); if (s.cond !== "clean") k += "|L" + (c.left == null ? "?" : c.left); return k; }
  function rows(m, s) {
    var g = {}, pk = pkOf(m, s);
    m.copies.forEach(function (c) {
      if (!passStat(m, s, c, pk)) return;   // copies whose headline was not read get their own row at the end: unknown, never 0
      var k = rowKey(m, s, c), o = g[k] || (g[k] = { k: k, c0: c, asks: [], sold: [] });
      if (c.kind === "sold") o.sold.push(c); else if (passAsk(s, c)) o.asks.push(c);
    });
    var better = m.rg && m.rg.better === "lower" ? -1 : 1;
    return Object.keys(g).map(function (k) {
      var o = g[k]; o.asks.sort(function (a, b) { return a.u - b.u || b.t - a.t; }); o.sold.sort(function (a, b) { return b.t - a.t; });
      o.low = o.asks[0] || null; o.last = o.sold[0] || null; return o;
    }).filter(function (o) { return !s.f.listed || o.asks.length; })
      .sort(function (a, b) {
        var av = a.c0.read.value, bv = b.c0.read.value; if ((av == null) !== (bv == null)) return (av == null) - (bv == null);
        var d = av == null ? 0 : better * (bv - av); if (d) return d;
        for (var i = 0; i < m.sec.length; i++) { var q = m.sec[i], x = (b.c0.sec[q] || {}).value || 0, y = (a.c0.sec[q] || {}).value || 0; if (x !== y) return x - y; }
        return (b.c0.left || 0) - (a.c0.left || 0);
      });
  }
  // the shops: every listed copy that passes the filters (and the chosen row), in the chosen order. Ties are broken
  // the same way every time: price, then newest, then shop, so a refresh never shuffles equal listings
  function listings(m, s, R) {
    var row = s.sel != null ? R.filter(function (o) { return o.k === s.sel; })[0] : null;
    var of = function (o) { return s.tab === "sales" ? o.sold.filter(function (c) { return !c.dup && passAsk(s, c); }) : o.asks; };
    var ls = row ? of(row).slice() : [].concat.apply([], R.map(of));
    var tie = function (a, b) { var x = (a.seller || "") + "|" + (a.ch || 0) + "|" + (a.room || "") + "|" + a.id, y = (b.seller || "") + "|" + (b.ch || 0) + "|" + (b.room || "") + "|" + b.id; return x < y ? -1 : x > y ? 1 : 0; };
    ls.sort(order(s) === "recent" ? function (a, b) { return b.t - a.t || a.u - b.u || tie(a, b); } : function (a, b) { return a.u - b.u || b.t - a.t || tie(a, b); });
    // the shop of the deal that was pressed comes first, until the visitor picks another order
    var first = s.tab !== "sales" && CAME && CAME.item === m.name && !CAME.free ? ls.filter(CAME.is) : [];
    if (first.length) ls = first.concat(ls.filter(function (c) { return first.indexOf(c) < 0; }));
    var n = function (f) { return row ? f(row) : R.reduce(function (a, o) { return a + f(o); }, 0); };
    return { row: row, ls: ls, first: first.length > 0, nBuy: n(function (o) { return o.asks.length; }), nSales: n(function (o) { return o.sold.filter(function (c) { return !c.dup && passAsk(s, c); }).length; }) };
  }

  // ---------- drawing
  function avail(c) {
    var age = Date.now() - c.t;
    if (age < H) return { k: "now", t: "Seen " + ago(c.t) + " ago", s: "likely open" };
    if (age < 6 * H) return { k: "recent", t: "Seen " + ago(c.t) + " ago", s: "may have sold" };
    return { k: "old", t: "Seen " + ago(c.t) + " ago", s: "may be gone" };
  }
  function where(c) { return [c.ch ? "Ch " + c.ch : null, c.room].filter(Boolean).join(" \u00b7 ") || "\u2014"; }
  function header(m, opt) {
    var meta = [m.lv ? "Level " + m.lv : null, m.cls ? (m.cls.length >= 5 ? "All classes" : m.cls.join(", ")) : null, m.cat].filter(Boolean).join(" \u00b7 ");
    // the standard stats a player compares against, then slots. No roll ranges: an expected range is for checking
    // readings, not a limit to print (owner section 5)
    var ref;
    if (!m.verified) ref = '<span class="b2-mut">Base stats not confirmed \u00b7 ' + (m.slots ? m.slots + " slots" : "slots \u2014") + "</span>";
    else {
      var b = m.rg.base || {}, ks = Object.keys(b).filter(function (k) { return SN[k] && b[k] && (m.fam.indexOf(k) >= 0 || m.hide.indexOf(k) < 0 && k !== "WDEF" && k !== "MDEF"); });
      ks.sort(function (x, y) { return (m.fam.indexOf(y) >= 0) - (m.fam.indexOf(x) >= 0) || (m.sec.indexOf(y) >= 0) - (m.sec.indexOf(x) >= 0); });
      var any = Object.keys(b).filter(function (k) { return SN[k] && b[k]; });
      if (!ks.length) { ks = any.filter(function (k) { return k !== "MDEF" && k !== "WDEF"; }); if (!ks.length) ks = any.filter(function (k) { return k !== "MDEF"; }); }
      var parts = ks.slice(0, 3).map(function (k) { return "<b>" + b[k] + " " + SN[k] + "</b>"; });
      ref = (parts.length ? "Base " + parts.join(", ") + " \u00b7 " : any.length ? "" : "No base stats \u00b7 ") + m.slots + " slots";
    }
    // the board's own picture loader when it hands one over (its icon sources, then a shop-window crop, else no picture);
    // on its own, the item's icon, dropped if it doesn't load
    var img = opt && opt.icon ? '<img class="b2-ic" alt="">' : m.rg ? '<img class="b2-ic" alt="" src="/i/' + m.rg.id + '.png">' : "";
    // what a shop run by the game pays, in full and in words: a floor to sell above, never one of the market's prices
    var npc = opt && opt.npc && m.rg ? opt.npc(m.rg.id, m.name) : 0;
    if (npc) ref += '</div><div class="b2-npc">NPC shops pay <b class="mz">' + npc.toLocaleString("en-US") + "</b> each";
    return '<div class="b2-hd">' + img + '<div><h2>' + esc(m.name) + '</h2><div class="b2-meta">' + esc(meta) + '</div><div class="b2-ref">' + ref + "</div></div></div>";
  }
  // "5 slots left", said plainly; never "5/7" (owner Dec 22)
  function slotsLeft(left) { return left == null ? "slots unknown" : left + (left === 1 ? " slot left" : " slots left"); }
  function seg(name, opts, cur, label) {
    return '<div class="b2-seg" role="radiogroup" aria-label="' + esc(label) + '">' + opts.map(function (o) { return '<button type="button" role="radio" data-' + name + '="' + o[0] + '" aria-checked="' + (o[0] === cur) + '"' + (o[0] === cur ? ' class="on"' : "") + ">" + o[1] + "</button>"; }).join("") + "</div>";
  }
  function table(m, s, R, opt) {
    // a secondary column only when a copy on screen has it (clean Pan Lids have no ACC; scrolled ones may)
    var SS = m.sec.filter(function (k) { return R.some(function (o) { return o.c0.sec[k] && o.c0.sec[k].value != null; }); });
    var rest = byRest(m, s, R);
    var cap = opt.view === "phone" ? 9 : 12, at = R.map(function (o) { return o.k; }).indexOf(s.sel), show = s.rowsAll ? R : R.slice(0, Math.max(cap, at + 1));   // the chosen value is never hidden
    var th = '<div class="b2-tr b2-th" role="row"><span role="columnheader">' + (rest ? [] : [mainWord(m, s)]).concat(SS.map(function (k) { return SN[k]; })).join(" \u00b7 ") + '</span><span role="columnheader">Lowest ask</span><span role="columnheader">Last sold</span><span role="columnheader">Listed</span></div>';
    var body = show.map(function (o) {
      var on = s.sel === o.k, c = o.c0, sec = SS.map(function (k) { return cell(c.sec[k], k, true); }).join("");
      var left = s.cond !== "clean" ? '<span class="b2-left">' + slotsLeft(c.left) + "</span>" : "";
      var fk = o.asks.concat(o.sold).some(function (x) { return x.fake; }) ? '<i class="b2-fk" title="made-up example">\u25c7</i>' : "";
      var say = (bare(m, c) ? "Clean" : sayCell(c.read)) + (m.sec.length ? ", " + m.sec.map(function (k) { return sayCell(c.sec[k]); }).join(", ") : "") + (s.cond !== "clean" ? ", " + slotsLeft(c.left) : "") + ". Lowest ask " + (o.low ? spoken(o.low.u) : "none") + ", last sold " + (o.last ? spoken(o.last.u) : "none") + ", " + o.asks.length + " listed.";
      var tr = '<div class="b2-tr' + (on ? " on" : "") + (o.asks.length ? "" : " none") + '" role="row" tabindex="0" data-row="' + esc(o.k) + '" aria-expanded="' + on + '" aria-label="' + esc(say) + '">' +
        '<span class="b2-stat" role="gridcell">' + fk + lead(m, c, rest, sec) + sec + left + "</span>" +
        '<span class="b2-ask" role="gridcell">' + (o.low ? mz(o.low.u) : "\u2014") + "</span>" +
        '<span class="b2-sold" role="gridcell">' + (o.last ? mz(o.last.u) + '<small>' + ago(o.last.t) + "</small>" : "\u2014") + "</span>" +
        '<span class="b2-n" role="gridcell">' + (o.asks.length || '<span class="b2-mut">0</span>') + '<i class="b2-chev" aria-hidden="true">' + (on ? "\u25be" : "\u203a") + "</i></span></div>";
      if (on && opt.view === "phone") tr += '<div class="b2-inline" role="row"><div role="gridcell">' + shops(m, s, R, opt) + "</div></div>";
      return tr;
    }).join("");
    var more = R.length > show.length ? '<button type="button" class="b2-more" data-act="rows">Show all ' + R.length + " values</button>" : "";
    var empty = R.length ? "" : '<div class="b2-empty">No copies match. <button type="button" class="b2-link" data-act="clear">Clear filters</button></div>';
    return '<div class="b2-tbl" role="treegrid" aria-label="Price by ' + SN[m.P] + '">' + th + body + "</div>" + more + empty;
  }
  function controls(m, s, opt) {
    var act = activeFilters(m, s);
    var sort = opt.sort === "B2"
      ? '<label class="b2-sel"><span class="b2-vh">Sort</span><select data-sortsel aria-label="Sort listings"><option value="cheap"' + (order(s) === "cheap" ? " selected" : "") + '>Sort: Cheapest</option><option value="recent"' + (order(s) === "recent" ? " selected" : "") + ">Sort: Most recent</option></select></label>"
      : seg("sort", [["cheap", "Cheapest"], ["recent", "Most recent"]], order(s), s.tab === "sales" ? "Sort sales" : "Sort listings");
    var fb = '<button type="button" class="b2-fbtn' + (act.length ? " has" : "") + '" data-act="filters" aria-expanded="' + s.open + '" aria-controls="b2-fp">Filters' + (act.length ? ' <b>' + act.length + "</b>" : "") + "</button>";
    var chips = act.length ? '<div class="b2-chips">' + act.map(function (a) { return '<button type="button" class="b2-chip" data-unset="' + a.k + '" aria-label="Remove filter ' + esc(a.t) + '">' + (a.h || esc(a.t)) + ' <span aria-hidden="true">\u00d7</span></button>'; }).join("") + '<button type="button" class="b2-link" data-act="clear">Clear all</button></div>' : "";
    return '<div class="b2-ctl">' + sort + fb + "</div>" + chips;
  }
  function panel(m, s) {
    if (!s.open) return "";
    var f = s.f, W = mainWord(m, s);
    var step = function (k, v, lo, hi, lab) { return '<div class="b2-step" data-step="' + k + '"><button type="button" data-d="-1" aria-label="' + lab + ' lower">\u2212</button><output aria-live="polite">' + (v == null ? "Any" : v) + '</output><button type="button" data-d="1" aria-label="' + lab + ' higher">+</button></div>'; };
    var h = '<div class="b2-fp" id="b2-fp" role="group" aria-label="Filters">';
    if (!onlyBare(m, s)) h += '<div class="b2-frow"><span class="b2-fl">' + W + "</span>" + seg("fmode", [["min", "At least"], ["exact", "Exactly"]], f.mode, W + " filter") + step("v", f.v, 0, 0, W) + "</div>";
    m.sec.forEach(function (k) { h += '<div class="b2-frow"><span class="b2-fl">' + SN[k] + ' at least</span>' + step("sec:" + k, f.sec[k], 0, 99, SN[k]) + "</div>"; });
    h += '<div class="b2-frow"><label class="b2-fl" for="b2-max">Max price</label><input id="b2-max" class="b2-in" inputmode="text" placeholder="e.g. 3m or 800k" value="' + (f.max != null ? fmt(f.max) : "") + '"></div>';
    if (s.cond !== "clean") h += '<div class="b2-frow"><span class="b2-fl">Slots left at least</span>' + step("left", f.left, 0, m.slots || 10, "Slots left") + "</div>";
    h += '<div class="b2-frow"><span class="b2-fl">Seen within</span>' + seg("fresh", [["0", "Any"], ["3600000", "1h"], ["21600000", "6h"], ["86400000", "24h"]], String(f.fresh), "Seen within") + "</div>";
    h += '<div class="b2-frow"><label class="b2-fl" for="b2-listed">Only values listed now</label><input type="checkbox" id="b2-listed" data-listed' + (f.listed ? " checked" : "") + "></div>";
    h += '<div class="b2-fend"><button type="button" class="b2-link" data-act="clear">Clear all</button><button type="button" class="b2-done" data-act="filters">Done</button></div></div>';
    return h;
  }
  // what a step up or down sells for: the neighbours' last sales, as plain prices (no ratios, no sentences). Sales only:
  // an ask is not a price paid
  function vsBase(m, s, R, row) {
    if (!row) return "";
    var p = function (o) { return o.last && !o.last.fake ? o.last.u : null; };
    var same = function (o) { return o.c0.P === row.c0.P && m.sec.every(function (k) { return (o.c0.sec[k] || {}).value === (row.c0.sec[k] || {}).value; }) && (s.cond === "clean" || o.c0.left === row.c0.left); };
    var v = row.c0.read.value, out = [], seen = {};
    var one = function (o, lab) { var z = p(o); if (!z || o === row || seen[o.k]) return; seen[o.k] = 1; out.push(lab + " sold <b>" + mz(z) + "</b>"); };
    if (m.band > 0 && s.cond === "clean" && v !== m.base) { var b = R.filter(function (o) { return same(o) && o.c0.read.value === m.base; })[0]; if (b) one(b, "Base " + m.base); }
    var up = R.filter(function (o) { return same(o) && o.c0.read.value > v && p(o); }).sort(function (x, y) { return x.c0.read.value - y.c0.read.value; })[0];
    if (up) one(up, String(up.c0.read.value));
    return out.length ? '<span class="b2-cmp">' + out.join(" \u00b7 ") + "</span>" : "";
  }
  function shops(m, s, R, opt) {
    var L = listings(m, s, R), row = L.row, ls = L.ls, n = ls.length, cap = s.more || (CAME && CAME.item === m.name && s.tab !== "sales" && ls.slice(8).some(CAME.is)) ? n : 8;
    var rsec = row ? m.sec.map(function (k) { return cell(row.c0.sec[k], k, true); }).join("") : "";
    var title = row
      ? '<div class="b2-for"><span class="b2-forl">Shops for</span>' + lead(m, row.c0, byRest(m, s, R), rsec) + rsec + '<span class="b2-cond">' + (s.cond === "clean" ? "clean" : slotsLeft(row.c0.left)) + "</span>" + '<button type="button" class="b2-link b2-all" data-act="all">All listings</button>' + vsBase(m, s, R, row) + "</div>"
      : '<div class="b2-for"><span class="b2-forl">All listings</span><span class="b2-cond">' + (s.cond === "any" ? "any condition" : s.cond) + '</span><span class="b2-mut">Pick a value to narrow</span></div>';
    // per-copy differences only: stats every listing here shares are said once, in the title
    var vary = {}; if (!row) vary[m.P] = 1;
    m.sec.forEach(function (k) { var v = {}; ls.forEach(function (c) { v[c.sec[k] ? c.sec[k].value : "?"] = 1; }); if (Object.keys(v).length > 1) vary[k] = 1; });
    var showLeft = s.cond !== "clean" && (!row || ls.some(function (c) { return c.left !== ls[0].left; }));
    var sales = s.tab === "sales", max = opt.view === "phone" ? 3 : 4, full = s.pick.length >= max;
    var items = ls.slice(0, cap).map(function (c) {
      var a = avail(c), diff = Object.keys(vary).map(function (k) { return k !== m.P ? cell(c.sec[k], k, true) : bare(m, c) ? (s.cond === "clean" ? "" : '<span class="b2-v b2-base b2-sm"><b>Clean</b></span>') : c.read.value == null ? '<span class="b2-v b2-unk b2-sm"><b>' + (m.fam.length > 2 ? "Stat" : SN[m.P]) + ' \u2014</b></span>' : cell(c.read, k, !!row, true); }).join("") + (showLeft ? '<span class="b2-left">' + slotsLeft(c.left) + "</span>" : "");
      var hot = !sales && CAME && CAME.item === m.name && CAME.is(c), on = s.pick.indexOf(c.ck) >= 0, name = c.ign ? '<small class="b2-ign">' + esc(c.ign) + "</small>" : '<small class="b2-mut">name not read</small>';
      if (opt.tv && c.l && c.l.stream && !s.cmp) name += '<span data-tvof="' + c.id + '"></span>';   // read from a stream: the broadcast at that moment, as on every other item
      // comparing: each line is one big tick, and the pin and Report sold step aside until it is done
      var tick = s.cmp ? '<input type="checkbox" class="b2-tick" data-pick="' + esc(c.ck) + '"' + (on ? " checked" : full ? " disabled" : "") + ' aria-label="Compare ' + esc(fmt(c.u) + " mesos, " + sayCell(c.read) + (c.ign ? ", " + c.ign : "")) + '">' : "";
      // the shop's spot is the board's own pin: a tap (or the mouse over it) shows it on the room's map
      var at = sales ? "" : opt.pin && !s.cmp && (c.ch || c.room) ? '<span data-pinof="' + c.id + '"><b>' + where(c) + "</b></span>" : "<b>" + where(c) + "</b>";
      var tail = sales ? '<span class="b2-av"><b class="b2-plainb">' + ago(c.t) + " ago</b></span>"
        : '<span class="b2-av b2-av-' + a.k + '"><b>' + ago(c.t) + '</b><small>' + a.s + "</small></span>" + (opt.sold && c.rep && !s.cmp ? '<span class="b2-rep" data-rep="' + c.id + '"></span>' : "");
      return "<li" + (!s.cmp && opt.tip && gameView(m, c) ? ' data-tip="' + c.id + '"' : "") + (s.cmp ? "><label" : "") + ' class="b2-shop' + (hot ? " b2-came" : "") + (sales ? " b2-sale" : "") + (s.cmp ? " b2-pick" + (on ? " on" : "") : "") + '">' + tick + '<span class="b2-pr">' + mz(c.u) + (c.fake ? '<i class="b2-fk">\u25c7</i>' : "") + "</span>" +
        '<span class="b2-wh">' + at + '<span class="b2-who">' + name + (sales && (c.ch || c.room) ? '<small class="b2-mut">' + where(c) + "</small>" : "") + "</span>" + (diff ? '<span class="b2-diff">' + diff + "</span>" : "") + (hot ? '<small class="b2-camet">This deal</small>' : "") + "</span>" + tail + (s.cmp ? "</label>" : "") + "</li>";
    }).join("");
    var more = n > cap ? '<button type="button" class="b2-more" data-act="more">Show ' + (n - cap) + " more</button>" : "";
    var none = n ? "" : '<div class="b2-empty">' + (sales ? "No sales seen in 14 days." : (row && row.sold.length ? "None listed now. Last sold " + mz(row.sold[0].u) + " " + ago(row.sold[0].t) + " ago." : "None listed now.")) + (activeFilters(m, s).length ? ' <button type="button" class="b2-link" data-act="clear">Clear filters</button>' : "") + "</div>";
    // the number stands on the tab; the line is shown only while the deal that was pressed comes first
    var put1 = L.first && n > 1, count = '<div class="' + (put1 ? "b2-count" : "b2-vh") + '" role="status" aria-live="polite">' + n + (sales ? n === 1 ? " sale" : " sales" : n === 1 ? " shop" : " shops") + ", " + (put1 ? "this deal first, then " : "") + (order(s) === "recent" ? "most recent" : "cheapest") + (put1 ? "" : " first") + "</div>";
    var tabs = '<div class="b2-tabs"><div role="tablist" aria-label="Listings or sales">' + [["buy", "Shops", L.nBuy], ["sales", "Recent sales", L.nSales]].map(function (t) { return '<button type="button" role="tab" data-tab2="' + t[0] + '" aria-selected="' + (s.tab === t[0]) + '">' + t[1] + " <b>" + t[2].toLocaleString("en-US") + "</b></button>"; }).join("") + "</div>" + (L.nBuy + L.nSales > 1 && !s.cmp ? '<button type="button" class="b2-link" data-act="cmp">Compare</button>' : "") + "</div>";
    var picked = s.pick.map(function (k) { return m.copies.filter(function (c) { return c.ck === k; })[0]; }).filter(Boolean); s.pick = picked.map(function (c) { return c.ck; });
    if (s.side && picked.length > 1) return '<section class="b2-shops" aria-label="Copies side by side">' + side(m, picked, opt) + "</section>";
    s.side = false;
    var bar = s.cmp ? '<div class="b2-cbar"><span role="status">' + (picked.length < 2 ? "Tick " + (picked.length ? "1 more copy" : "2 copies") : picked.length + " picked") + '</span><button type="button" class="b2-link" data-act="cmpoff">Cancel</button><button type="button" class="b2-done" data-act="side"' + (picked.length < 2 ? " disabled" : "") + ">Side by side</button></div>" : "";
    return '<section class="b2-shops" aria-label="Where to buy">' + title + tabs + controls(m, s, opt) + panel(m, s) + count + (sales && n ? '<p class="b2-same b2-seenby">Seen sold by scanners in the last 14 days</p>' : "") + (n ? '<ul class="b2-list">' + items + "</ul>" : "") + more + none + bar + "</section>";
  }
  // the item as the game shows it opens from a line (mouse over it, or a tap) only when that copy was read in full: the
  // slots left, and every stat a new one has. A reading that is held back, or a line the reader may have missed, opens
  // nothing: a stat that isn't there would read as 0. "pic": only the game's own picture of this copy is sure
  function gameView(m, c) {
    var b = m.rg && m.rg.base || {}, rd = { slotsLeft: c.left, stats: c.stats, confirmed: c.cf };
    if (c.left != null && m.verified && Object.keys(b).every(function (k) { return !b[k] || !SN[k] || k === "MDEF" || c.stats[k] != null; }) &&
      Object.keys(c.stats).every(function (k) { return k === "SLOTS" || k === "UP" || EquipRoll.publishable(EquipRoll.split(m.rg, rd, k)); })) return "full";
    return /^[0-9a-f]{16}$/.test((c.l.x || {})._img || "") ? "pic" : "";
  }
  // picked copies side by side: only what differs gets a row, what they share is said once underneath. The best number
  // of a row says so in a word, never by colour alone
  function side(m, P, opt) {
    var body = "", same = [];
    var row = function (lab, cells, texts, best) { if (texts.every(function (t) { return t === texts[0]; })) return same.push(texts[0]); body += "<tr><th scope=\"row\">" + lab + "</th>" + cells.map(function (h, i) { return "<td>" + h + (best && best.i.indexOf(i) >= 0 ? '<small class="b2-best">' + best.w + "</small>" : "") + "</td>"; }).join("") + "</tr>"; };
    var top = function (v, w, low) { var k = v.filter(function (x) { return x != null; }); if (k.length < 2) return null; var z = Math[low ? "min" : "max"].apply(null, k), i = []; v.forEach(function (x, j) { if (x === z) i.push(j); }); return i.length < v.length ? { i: i, w: w } : null; };
    var pr = P.map(function (c) { return c.u; }); row("Price", pr.map(function (u) { return '<b class="b2-pr">' + mz(u) + "</b>"; }), pr.map(function (u) { return "Price " + fmt(u) + " mesos"; }), top(pr, "lowest", true));
    // every stat read on any of them, the ones it is bought for first. A reading held back for review is never drawn
    var ks = m.fam.concat(m.sec); P.forEach(function (c) { Object.keys(c.stats).forEach(function (k) { if (SN[k] && ks.indexOf(k) < 0 && m.hide.indexOf(k) < 0) ks.push(k); }); });
    ks.forEach(function (k) {
      var o = P.map(function (c) { return k === c.P ? c.read : c.sec[k] || (c.stats[k] == null ? null : m.rg ? EquipRoll.split(m.rg, { slotsLeft: c.left, stats: c.stats, confirmed: c.cf }, k) : { cls: "unverified-reference", value: c.stats[k] }); }).map(function (x) { return x && x.value != null && (!m.rg || EquipRoll.publishable(x)) ? x : null; });
      if (!o.some(Boolean)) return; var v = o.map(function (x) { return x && x.value; });
      row(SN[k], o.map(function (x) { return x ? cell(x, k) : '<span class="b2-mut">not read</span>'; }), v.map(function (x) { return SN[k] + (x == null ? " not read" : " " + x); }), top(v, "highest"));
    });
    var L = P.map(function (c) { return c.left; }); row("Slots left", L.map(function (x) { return x == null ? '<span class="b2-mut">not read</span>' : "<b>" + x + "</b>"; }), L.map(slotsLeft), top(L, "most"));
    row("Seen", P.map(function (c) { return ago(c.t) + " ago"; }), P.map(function (c, i) { return i; }));
    row("Seller", P.map(function (c) { return c.ign ? esc(c.ign) : '<span class="b2-mut">name not read</span>'; }), P.map(function (c, i) { return i; }));
    row("Shop", P.map(function (c) { return c.kind === "sold" ? '<span class="b2-mut">sold</span>' : opt.pin && opt.view !== "phone" && (c.ch || c.room) ? '<span data-pinof="' + c.id + '"><b>' + where(c) + "</b></span>" : where(c).replace(" \u00b7 ", "<br>"); }), P.map(function (c, i) { return i; }));
    return '<div class="b2-shead"><button type="button" class="b2-link" data-act="sideoff">\u2039 Change copies</button><button type="button" class="b2-link" data-act="cmpoff">Done</button></div>' +
      '<div class="b2-cmpt"><table><caption class="b2-vh">Copies side by side</caption><tbody>' + body + "</tbody></table></div>" + (same.length ? '<p class="b2-same">Same on ' + (P.length === 2 ? "both" : "all") + ": " + same.map(esc).join(" \u00b7 ") + "</p>" : "");
  }
  function draw(root, m, s, opt) {
    // gloves: ATT or M.ATT, never mixed in one list; earrings and armour: any main stat, or just the one a class wants
    var R = rows(m, s);
    if (s.sel != null && !R.some(function (o) { return o.k === s.sel; })) s.sel = null;   // a filter took the chosen value away
    var pks = kinds(m, s);
    var famSeg = pks.length > 1 ? seg("pk", (MAINS(m) ? [["all", "All"]] : []).concat(pks.map(function (k) { return [k, SN[k]]; })), pkOf(m, s), "Stat") : "";
    var condSeg = (m.band > 0 || m.verified) ? seg("cond", [["clean", "Clean"], ["scrolled", "Scrolled"], ["any", "All"]], s.cond, "Condition") : "";
    var left = '<div class="b2-main">' + header(m, opt) + (CAME && CAME.item === m.name && CAME.gone && CAME.gone() ? '<div class="b2-empty b2-gone" role="status">' + esc(CAME.gone()) + "</div>" : "") + '<div class="b2-bar">' + famSeg + condSeg + "</div>" + table(m, s, R, opt) + "</div>";
    var html = opt.view === "phone" ? left + (s.sel == null ? shops(m, s, R, opt) : "") : '<div class="b2-split">' + left + '<div class="b2-side">' + shops(m, s, R, opt) + "</div></div>";
    var fake = m.copies.some(function (c) { return c.fake; }) ? '<div class="b2-fake">\u25c7 made-up example copies for this review (values the recorded market did not have).</div>' : "";
    var was = document.activeElement && root.contains(document.activeElement) ? document.activeElement : null, focus = was ? focusKey(was) : null;
    // new prices draw the open card again while someone types a Max price: taking that box away would count as having finished
    // typing, so half a price would filter the list. The words and the cursor go over to the new box
    var half = was && was.id === "b2-max" && was.value !== was.defaultValue, typed = half && draw.of === m.name ? [was.value, was.selectionStart, was.selectionEnd] : null, done = root.onchange; draw.of = m.name;   // another item's card starts empty
    if (half) { root.onchange = null; was.blur(); }
    root.innerHTML = '<div class="b2 b2-' + opt.view + " b2-" + (opt.sort || "B1") + '">' + html + fake + "</div>";
    // the board's own report button, so a report works the same on every item
    if (opt.sold) [].forEach.call(root.querySelectorAll("[data-rep]"), function (h) { var c = m.copies[+h.getAttribute("data-rep")]; if (c && c.rep) { var b = opt.sold(c.l); b.setAttribute("data-k", "data-rep" + c.ck); h.appendChild(b); } });
    var ic = root.querySelector(".b2-hd img.b2-ic");
    if (ic) { if (opt.icon) opt.icon(ic, m.name); else ic.addEventListener("error", function () { ic.remove(); }); }
    // the board's own pin and stream link, so they look and work the same as on every other item
    var put = function (sel, make) { [].forEach.call(root.querySelectorAll("[" + sel + "]"), function (h) { var c = m.copies.filter(function (x) { return String(x.id) === h.getAttribute(sel); })[0]; if (!c) return; var b = make(c); if (b) { b.setAttribute("data-k", sel + c.ck); h.replaceWith(b); } }); };
    if (opt.pin) put("data-pinof", function (c) { var b = opt.pin(c.l); if (b.lastChild) b.lastChild.data = where(c); return b; });
    if (opt.tip) [].forEach.call(root.querySelectorAll("[data-tip]"), function (li) { var c = m.copies.filter(function (x) { return String(x.id) === li.getAttribute("data-tip"); })[0]; opt.tip(li, c.l, gameView(m, c)); });
    if (opt.tv) put("data-tvof", function (c) { return opt.tv(c.l); });
    if (focus) { var el = root.querySelector(focus); if (el) el.focus({ preventScroll: true }); if (el && typed) { el.value = typed[0]; el.setSelectionRange(typed[1], typed[2]);
      // the browser only reports what was typed into this box itself, so a price finished before the change of boxes is reported here
      var end = function () { if (el.isConnected && el.value !== el.defaultValue) el.dispatchEvent(new Event("change", { bubbles: true })); };
      el.addEventListener("blur", end); el.addEventListener("keydown", function (e) { if (e.key === "Enter") setTimeout(end, 0); }); } }
    if (half) root.onchange = done;
  }
  function focusKey(el) {
    var a = ["data-row", "data-sort", "data-pk", "data-cond", "data-fresh", "data-fmode", "data-act", "data-unset", "data-sortsel", "data-listed", "data-tab2", "data-pick", "data-k"];
    for (var i = 0; i < a.length; i++) if (el.hasAttribute(a[i])) { var v = el.getAttribute(a[i]); return "[" + a[i] + (v ? '="' + v.replace(/"/g, '\\"') + '"' : "") + "]"; }
    if (el.closest && el.closest("[data-step]")) { var st = el.closest("[data-step]"); return '[data-step="' + st.getAttribute("data-step") + '"] [data-d="' + el.getAttribute("data-d") + '"]'; }
    if (el.id) return "#" + el.id;
    return null;
  }

  function bind(root, m, s, opt) {
    var redraw = function () { draw(root, m, s, opt); };
    var setSort = function (v) { if (s.tab === "sales") { s.sortS = v; s.more = false; return redraw(); } s.sort = v; if (CAME) CAME.free = true; try { localStorage.setItem(LS_SORT, v); } catch (e) {} s.more = false; redraw(); };
    root.onclick = function (e) {
      var t = e.target.closest("button, [data-row]"); if (!t || !root.contains(t)) return;
      if (t.hasAttribute("data-tab2")) { s.tab = t.getAttribute("data-tab2"); s.more = false; return redraw(); }
      if (t.hasAttribute("data-row")) { var k = t.getAttribute("data-row"); s.sel = s.sel === k && opt.view === "phone" ? null : k; s.more = false; return redraw(); }
      if (t.hasAttribute("data-sort")) return setSort(t.getAttribute("data-sort"));
      if (t.hasAttribute("data-pk")) { s.pk = t.getAttribute("data-pk"); s.sel = null; s.f.v = null; return redraw(); }
      if (t.hasAttribute("data-cond")) { s.cond = t.getAttribute("data-cond"); s.sel = null; s.f.left = null; s.f.v = null; return redraw(); }
      if (t.hasAttribute("data-fresh")) { s.f.fresh = +t.getAttribute("data-fresh"); return redraw(); }
      if (t.hasAttribute("data-fmode")) { s.f.mode = t.getAttribute("data-fmode"); return redraw(); }
      if (t.hasAttribute("data-unset")) { var u = t.getAttribute("data-unset"); if (u === "v") s.f.v = null; else if (u === "max") s.f.max = null; else if (u === "left") s.f.left = null; else if (u === "fresh") s.f.fresh = 0; else if (u === "listed") s.f.listed = false; else if (u.indexOf("sec:") === 0) s.f.sec[u.slice(4)] = null; return redraw(); }
      if (t.hasAttribute("data-d")) {
        var key = t.closest("[data-step]").getAttribute("data-step"), d = +t.getAttribute("data-d");
        var vals = {}, pk = pkOf(m, s); m.copies.forEach(function (c) { if (!hasCond(s, c) || (pk !== "all" && c.P !== pk)) return; var v = key === "v" ? c.read.value : key === "left" ? c.left : c.sec[key.slice(4)] && c.sec[key.slice(4)].value; if (v != null) vals[v] = 1; });
        var vs = Object.keys(vals).map(Number).sort(function (a, b) { return a - b; });
        var cur = key === "v" ? s.f.v : key === "left" ? s.f.left : s.f.sec[key.slice(4)];
        // step through the values copies really have, so every press changes what is shown
        var nx = cur == null ? (d > 0 ? vs[0] : vs[vs.length - 1]) : d > 0 ? vs.filter(function (v) { return v > cur; })[0] : vs.filter(function (v) { return v < cur; }).pop();
        if (nx === undefined) nx = null;
        if (key === "v") s.f.v = nx; else if (key === "left") s.f.left = nx; else s.f.sec[key.slice(4)] = nx;
        return redraw();
      }
      var a = t.getAttribute("data-act");
      if (a === "filters") { s.open = !s.open; return redraw(); }
      if (a === "clear") { s.f = defaults({}).f; return redraw(); }
      if (a === "all") { s.sel = null; return redraw(); }
      if (a === "more") { s.more = true; return redraw(); }
      if (a === "rows") { s.rowsAll = true; return redraw(); }
      if (a === "cmp") { s.cmp = true; return redraw(); }
      if (a === "cmpoff") { s.cmp = s.side = false; s.pick = []; return redraw(); }
      if (a === "side") { s.side = true; redraw(); var sh = root.querySelector(opt.view === "phone" ? ".b2-shead" : ".b2"); if (sh) sh.scrollIntoView({ block: "start" }); var bk = root.querySelector('[data-act="sideoff"]'); if (bk) bk.focus({ preventScroll: true }); return; }
      if (a === "sideoff") { s.side = false; return redraw(); }
    };
    if (!window.__b2esc) { window.__b2esc = 1; window.addEventListener("keydown", function (e) { if (e.key !== "Escape" || !ST || !(ST.s.open || ST.s.cmp) || document.querySelector(".pinpop")) return; var S = ST.s, rt = ST.opt.host || document.querySelector("#ip"), b2 = rt && rt.querySelector(".b2"); if (!b2 || !b2.offsetHeight) return;
      e.stopImmediatePropagation(); e.preventDefault(); var to = S.open ? "filters" : S.side ? "side" : "cmp"; if (S.open) S.open = false; else if (S.side) S.side = false; else { S.cmp = false; S.pick = []; }
      draw(rt, ST.m, S, ST.opt); var fb = rt.querySelector('[data-act="' + to + '"]'); if (fb) fb.focus(); }, true); }   // capture: Escape goes one step back (filters, side by side, comparing) before it closes the card
    root.onkeydown = function (e) {
      var t = e.target;
      if (t.hasAttribute && t.hasAttribute("data-row") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); t.click(); return; }
      if (t.hasAttribute && t.hasAttribute("data-row") && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault(); var all = [].slice.call(root.querySelectorAll("[data-row]")), i = all.indexOf(t), n = all[i + (e.key === "ArrowDown" ? 1 : -1)]; if (n) n.focus(); return;
      }
    };
    root.onchange = function (e) {
      var t = e.target;
      if (t.hasAttribute("data-sortsel")) return setSort(t.value);
      if (t.id === "b2-max") { s.f.max = parsePrice(t.value); t.defaultValue = t.value; return redraw(); }
      if (t.hasAttribute("data-listed")) { s.f.listed = t.checked; return redraw(); }
      if (t.hasAttribute("data-pick")) { var pk = t.getAttribute("data-pick"); s.pick = s.pick.filter(function (k) { return k !== pk; }); if (t.checked) s.pick.push(pk); return redraw(); }
    };
  }

  window.FMEQB = window.EQB = {
    current: function () { return ST && ST.m; }, opt: function () { return ST && ST.opt; },
    came: function (o) { CAME = o; },
    // the item's base from the shared reference, for the board's own chips and popup (Dec 22 2026): null until the
    // reference has loaded (asking starts the load); known is false when the base isn't verified, so a stat missing
    // from a verified base is a real 0 and a stat missing from an unverified one stays unknown
    ref: function () { return load(); },   // resolves once the shared reference has loaded
    baseNow: function (name) {
      if (!REF) { load().catch(function () {}); return null; }
      var it = REF.byName[name]; if (!it) return { known: false, base: {} };
      return { known: it.base_status === "VERIFIED" || it.base_status === "VERIFIED_CLIENT_ONLY", base: it.base || {}, rolls: it.rolls || {} };
    },   // for tests: what was kept back for review (held) is checked here
    render: function (name, opt) {
      opt = Object.assign({ view: "desktop", sort: "B1" }, opt || {});
      return load().then(function () {
        var m = model(name, opt), root = opt.host || document.querySelector("#ip");
        // the board redraws the open item on every live update: the same item keeps what the visitor picked (value,
        // condition, filters, order, open panels); a different item starts fresh
        var keep = ST && ST.m && ST.m.name === name && !opt.fresh && !opt.state && !opt.cond, s = keep ? ST.s : defaults(opt);
        if (!keep && !opt.cond && !(m.band > 0)) s.cond = "any";
        if (!keep && !s.pk && m.fam.length > 1) s.pk = MAINS(m) ? "all" : m.fam[0];   // gloves and other scroll-only stats: clean copies are not what is bought
        if (opt.state) Object.keys(opt.state).forEach(function (k) { if (k === "f") Object.assign(s.f, opt.state.f); else s[k] = opt.state[k]; });
        ST = { m: m, s: s, opt: opt };
        draw(root, m, s, opt); bind(root, m, s, opt);
        return { copies: m.copies.length, sec: m.sec, P: m.P };
      });
    },
    state: function () { return ST && { sel: ST.s.sel, sort: ST.s.sort, cond: ST.s.cond, f: JSON.parse(JSON.stringify(ST.s.f)), open: ST.s.open }; },
    model: function (name, opt) { return load().then(function () { return model(name, opt || {}); }); },
    rows: function () { return ST ? rows(ST.m, ST.s) : null; },
    listings: function () { return ST ? listings(ST.m, ST.s, rows(ST.m, ST.s)).ls.map(function (c) { return { l: c.l, u: c.u, t: c.t, v: c.read.value, cls: c.read.cls, left: c.left, ch: c.ch, room: c.room, sec: Object.keys(c.sec).reduce(function (o, k) { o[k] = c.sec[k].value; return o; }, {}) }; }) : null; },
    warm: function () { return load(); },   // the board fetches the reference data while idle, so the first card opens at once
    parsePrice: parsePrice,
    fmt: fmt,   // for tests: 999,999 must read 1M, never 1000K
  };
})();
