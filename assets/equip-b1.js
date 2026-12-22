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
  var REF = null, DAY = 864e5, H = 36e5, ST = null;
  var LS_SORT = "fm-eq-sort";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  function fmt(n) {
    if (n == null || isNaN(n)) return "—";
    // a number that would round up to 1000 of a unit is said in the next one: 999,999 is 1M, never 1000K (the board's
    // short() does the same)
    var a = Math.abs(n), s;
    if (a >= 999.5e6) s = (n / 1e9).toFixed(a >= 9.995e9 ? 1 : 2).replace(/\.?0+$/, "") + "B";
    else if (a >= 999.5e3) s = (n / 1e6).toFixed(a >= 9.995e6 ? 1 : 2).replace(/\.?0+$/, "") + "M";
    else if (a >= 1e3) s = (n / 1e3).toFixed(a >= 99.95e3 ? 0 : 1).replace(/\.0$/, "") + "K";
    else s = String(Math.round(n));
    return s;
  }
  var spoken = function (n) { return n == null ? "none" : n >= 1e6 ? (n / 1e6).toFixed(2).replace(/\.?0+$/, "") + " million" : n >= 1e3 ? Math.round(n / 1e3) + " thousand" : String(n); };
  // "2.5m", "800k", "1,200,000" -> mesos; anything else -> null
  function parsePrice(s) {
    var m = String(s || "").trim().toLowerCase().replace(/,/g, "").match(/^(\d+(?:\.\d+)?)\s*([kmb])?$/); if (!m) return null;
    return Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1));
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
    var pres = (rg && rg.presentation) || {}, H = pres.headline && pres.headline.length ? pres.headline : ["ATT"], HIDE = pres.hide || [];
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
    var copies = [], seen = new Set(), ids = {}; var held = [];   // unconfirmed odd readings: kept for review, not shown
    function add(l, kind) {
      if (!l || l.chat || l.b || seen.has(l)) return; seen.add(l);
      var x = l.x || {}, stats = {};
      Object.keys(x).forEach(function (k) { if (k[0] !== "_" && SN[k] && typeof x[k] === "number") stats[k] = x[k]; });
      // finding O: a copy is one listing object; two copies that agree on everything still differ in where and when
      // they were seen, so nothing here merges copies. The board already folds repeat sightings of one copy together.
      var left = x.SLOTS === undefined ? null : x.SLOTS;
      var c = { id: copies.length, kind: kind, u: l.u, t: l.t, stats: stats, left: left, ch: l.c || null, room: l.r ? String(l.r).replace(/^FM(\d)/, "FM $1") : null,
        shop: l.sh || null, seller: l.s, fresh: l.st === "up", fake: !!l.fake,
        // the seller's in-game name, as the board shows it (owner Dec 22: listings show the IGN, never a shop title);
        // a name the board flags as misread shows "name not read" rather than a wrong name
        ign: typeof l.s === "string" && !/^\s*(\?+|unknown|none|null|undefined|-+|\u2013)\s*$/i.test(l.s) && !l.nu && !(l.stream && l.ns) ? l.s : null };
      c.P = pickP(stats);
      // partner scans are confirmed (owner Dec 22); the shared model needs exactly true
      var cf = l.who === "Partner" || l.who === "VioletScanner" ? true : undefined;
      c.read = rg ? EquipRoll.split(rg, { slotsLeft: left, stats: stats, confirmed: cf }, c.P) : { cls: "unverified-reference", stat: c.P, value: stats[c.P] == null ? null : stats[c.P], base_known: false };
      c.sec = {}; secAll.forEach(function (k) { if (stats[k] != null) c.sec[k] = rg ? EquipRoll.split(rg, { slotsLeft: left, stats: stats, confirmed: cf }, k) : { cls: "unverified-reference", value: stats[k] }; });
      c.cond = c.read.condition || (left == null ? "unknown" : rg && left === rg.slots ? "clean" : "scrolled");
      // owner Dec 22: a reading outside what the item is expected to roll is never shown to visitors unless it is
      // confirmed (partner scans count as confirmed). It is kept, counted and left for review, never deleted or capped.
      // the shared model decides (EquipRoll.publishable): a withheld headline keeps the whole copy back; a withheld
      // secondary stat is simply not drawn and never feeds a row, a filter or a price
      if (c.read.value != null && rg && !EquipRoll.publishable(c.read)) { if (kind === "link") return null; held.push({ id: c.id, stats: stats, left: left, cls: c.read.cls }); return; }
      Object.keys(c.sec).forEach(function (k) { if (rg && !EquipRoll.publishable(c.sec[k])) delete c.sec[k]; });
      if (kind === "link") return c;                   // built from a shared link's own stats: never added to the card
      if (kind === "past") { past.push(c); return; }   // a listing the board saw end: only a shared link to it reads these
      copies.push(c);
    }
    var past = [];
    (it.buy || []).forEach(function (l) { if (l.st !== "gone" && l.st !== "sold") add(l, "ask"); });
    (it.buy || []).forEach(function (l) { if (l.st === "gone" || l.st === "sold") add(l, "past"); });
    (it.sales || []).forEach(function (l) { if (now - l.t <= 14 * DAY) add(l, "sold"); });
    (opt.extra || []).forEach(function (l) { add(l, l.so ? "sold" : "ask"); });
    // nothing read on the headline (a base not confirmed, a reader that skips the stat): show what was read instead
    if (!opt.stat && copies.length && !copies.some(function (c) { return c.read.value != null; })) {
      var cnt = {}; copies.forEach(function (c) { Object.keys(c.stats).forEach(function (k) { if (k !== "SLOTS" && k !== "UP") cnt[k] = (cnt[k] || 0) + 1; }); });
      var top = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0];
      if (top) return model(name, Object.assign({}, opt, { stat: top }));
    }
    // a secondary is a column only when copies actually differ on it (or it is the item's own valued stat)
    var sec = secAll.filter(function (k) { var v = {}; copies.forEach(function (c) { if (c.sec[k] && c.sec[k].value != null) v[c.sec[k].value] = 1; }); return Object.keys(v).length > 1; }).slice(0, 2);
    var base = rg && rg.base_status && /^VERIFIED/.test(rg.base_status) ? (rg.base || {})[P] || 0 : null;
    var fams = {}; copies.forEach(function (c) { if (c.read.value != null) fams[c.P] = 1; });
    return { mk: function (l) { return add(l, "link") || null; }, held: held, past: past, name: name, it: it, rg: rg, P: P, fam: fam, multi: Object.keys(fams).length > 1 || fam.length > 1 && MAIN.indexOf(P) >= 0, sec: sec, base: base, band: base != null ? EquipRoll.band(base) : null, slots: rg ? rg.slots : null, copies: copies,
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
    var lab = small || named ? SN[o.stat] + " " : "";
    return '<span class="b2-v b2-' + tone + (small ? " b2-sm" : "") + '"><b>' + lab + o.value + '</b>' + (tag ? '<i>(' + tag + ')</i>' : "") + "</span>";
  }
  function sayCell(o) {
    if (!o || o.value == null) return "not read";
    var d = EquipRoll.display(o);
    if (d.withheld) return "";
    // the row says slots left once, so the model's slots phrase is left off here
    return String(d.say || (o.stat + " " + o.value)).replace(/, \d+ slots? left$/, "").replace(/^(\w+) /, function (m0, k) { return (SAY[k] || SN[k] || k) + " "; });
  }
  function defaults(o) {
    var sort = "cheap"; try { sort = localStorage.getItem(LS_SORT) || "cheap"; } catch (e) {}
    return { pk: o.pk || null, cond: o.cond || "clean", sel: o.sel != null ? String(o.sel) : null, sort: sort === "recent" ? "recent" : "cheap", f: { mode: "min", v: null, max: null, left: null, sec: {}, fresh: 0, listed: false }, open: false, more: false, rowsAll: false };
  }
  function activeFilters(m, s) {
    var f = s.f, a = [];
    if (f.v != null) a.push({ k: "v", t: SN[m.P] + (f.mode === "exact" ? " = " : " \u2265 ") + f.v });
    if (f.max != null) a.push({ k: "max", t: "\u2264 " + fmt(f.max) });
    if (f.left != null) a.push({ k: "left", t: f.left + "+ slots left" });
    Object.keys(f.sec).forEach(function (k) { if (f.sec[k] != null) a.push({ k: "sec:" + k, t: SN[k] + " \u2265 " + f.sec[k] }); });
    if (f.fresh) a.push({ k: "fresh", t: "seen < " + (f.fresh / H) + "h" });
    if (f.listed) a.push({ k: "listed", t: "listed now" });
    return a;
  }
  function passStat(m, s, c) {
    var f = s.f, v = c.read.value;
    if (s.pk && s.pk !== "all" && c.P !== s.pk) return false;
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
    var g = {};
    m.copies.forEach(function (c) {
      if (!passStat(m, s, c)) return;   // copies whose headline was not read get their own row at the end: unknown, never 0
      var k = rowKey(m, s, c), o = g[k] || (g[k] = { k: k, c0: c, asks: [], sold: [] });
      if (c.kind === "sold") o.sold.push(c); else if (passAsk(s, c)) o.asks.push(c);
    });
    var better = m.rg && m.rg.better === "lower" ? -1 : 1;
    return Object.keys(g).map(function (k) {
      var o = g[k]; o.asks.sort(function (a, b) { return a.u - b.u || b.t - a.t; }); o.sold.sort(function (a, b) { return b.t - a.t; });
      o.low = o.asks[0] || null; o.last = o.sold[0] || null; return o;
    }).filter(function (o) { return !s.f.listed || o.asks.length; })
      .sort(function (a, b) {
        var av = a.c0.read.value, bv = b.c0.read.value; if (av == null || bv == null) return (av == null) - (bv == null);
        var d = better * (bv - av); if (d) return d;
        for (var i = 0; i < m.sec.length; i++) { var q = m.sec[i], x = (b.c0.sec[q] || {}).value || 0, y = (a.c0.sec[q] || {}).value || 0; if (x !== y) return x - y; }
        return (b.c0.left || 0) - (a.c0.left || 0);
      });
  }
  // the shops: every listed copy that passes the filters (and the chosen row), in the chosen order. Ties are broken
  // the same way every time: price, then newest, then shop, so a refresh never shuffles equal listings
  function listings(m, s, R) {
    var row = s.sel != null ? R.filter(function (o) { return o.k === s.sel; })[0] : null;
    var ls = row ? row.asks.slice() : [].concat.apply([], R.map(function (o) { return o.asks; }));
    // a shared link's listing sits in its own box above: never in the sorted list, never counted twice
    if (s.lk && s.lk.hit && !s.lk.closed) ls = ls.filter(function (c) { return c !== s.lk.hit; });
    var tie = function (a, b) { var x = (a.seller || "") + "|" + (a.ch || 0) + "|" + (a.room || "") + "|" + a.id, y = (b.seller || "") + "|" + (b.ch || 0) + "|" + (b.room || "") + "|" + b.id; return x < y ? -1 : x > y ? 1 : 0; };
    ls.sort(s.sort === "recent" ? function (a, b) { return b.t - a.t || a.u - b.u || tie(a, b); } : function (a, b) { return a.u - b.u || b.t - a.t || tie(a, b); });
    return { row: row, ls: ls };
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
      var b = m.rg.base || {}, ks = Object.keys(b).filter(function (k) { if (m.hide.indexOf(k) >= 0) return false; return SN[k] && b[k] && k !== "WDEF" && k !== "MDEF" || (b[k] && m.fam.indexOf(k) >= 0); });
      ks.sort(function (x, y) { return (m.fam.indexOf(y) >= 0) - (m.fam.indexOf(x) >= 0) || (m.sec.indexOf(y) >= 0) - (m.sec.indexOf(x) >= 0); });
      if (!ks.length) ks = Object.keys(b).filter(function (k) { return SN[k] && b[k]; });
      var parts = ks.slice(0, 3).map(function (k) { return "<b>" + b[k] + " " + SN[k] + "</b>"; });
      ref = (parts.length ? "Base " + parts.join(", ") : "No base stats") + " \u00b7 " + m.slots + " slots";
    }
    // the board's own picture loader when it hands one over (its icon sources, then a shop-window crop, else no picture);
    // on its own, the item's icon, dropped if it doesn't load
    var img = opt && opt.icon ? '<img class="b2-ic" alt="">' : m.rg ? '<img class="b2-ic" alt="" src="/i/' + m.rg.id + '.png">' : "";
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
    var cap = opt.view === "phone" ? 9 : 12, at = R.map(function (o) { return o.k; }).indexOf(s.sel), show = s.rowsAll ? R : R.slice(0, Math.max(cap, at + 1));   // the chosen value is never hidden
    var th = '<div class="b2-tr b2-th" role="row"><span role="columnheader">' + (s.pk && s.pk !== "all" ? SN[s.pk] : m.multi ? (m.fam.length > 2 ? "Stat" : m.fam.map(function (k) { return SN[k]; }).join("/")) : SN[m.P]) + (SS.length ? " \u00b7 " + SS.map(function (k) { return SN[k]; }).join(" \u00b7 ") : "") + '</span><span role="columnheader">Lowest ask</span><span role="columnheader">Last sold</span><span role="columnheader">Listed</span></div>';
    var body = show.map(function (o) {
      var on = s.sel === o.k, c = o.c0, sec = SS.map(function (k) { return cell(c.sec[k], k, true); }).join("");
      var left = s.cond !== "clean" ? '<span class="b2-left">' + slotsLeft(c.left) + "</span>" : "";
      var fk = o.asks.concat(o.sold).some(function (x) { return x.fake; }) ? '<i class="b2-fk" title="made-up example">\u25c7</i>' : "";
      var say = sayCell(c.read) + (m.sec.length ? ", " + m.sec.map(function (k) { return sayCell(c.sec[k]); }).join(", ") : "") + (s.cond !== "clean" ? ", " + slotsLeft(c.left) : "") + ". Lowest ask " + (o.low ? spoken(o.low.u) : "none") + ", last sold " + (o.last ? spoken(o.last.u) : "none") + ", " + o.asks.length + " listed.";
      var tr = '<div class="b2-tr' + (on ? " on" : "") + (o.asks.length ? "" : " none") + '" role="row" tabindex="0" data-row="' + esc(o.k) + '" aria-expanded="' + on + '" aria-label="' + esc(say) + '">' +
        '<span class="b2-stat" role="gridcell">' + fk + cell(c.read, m.P, false, m.multi && (!s.pk || s.pk === "all")) + sec + left + "</span>" +
        '<span class="b2-ask" role="gridcell">' + (o.low ? fmt(o.low.u) : "\u2014") + "</span>" +
        '<span class="b2-sold" role="gridcell">' + (o.last ? fmt(o.last.u) + '<small>' + ago(o.last.t) + "</small>" : "\u2014") + "</span>" +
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
      ? '<label class="b2-sel"><span class="b2-vh">Sort</span><select data-sortsel aria-label="Sort listings"><option value="cheap"' + (s.sort === "cheap" ? " selected" : "") + '>Sort: Cheapest</option><option value="recent"' + (s.sort === "recent" ? " selected" : "") + ">Sort: Most recent</option></select></label>"
      : seg("sort", [["cheap", "Cheapest"], ["recent", "Most recent"]], s.sort, "Sort listings");
    var fb = '<button type="button" class="b2-fbtn' + (act.length ? " has" : "") + '" data-act="filters" aria-expanded="' + s.open + '" aria-controls="b2-fp">Filters' + (act.length ? ' <b>' + act.length + "</b>" : "") + "</button>";
    var chips = act.length ? '<div class="b2-chips">' + act.map(function (a) { return '<button type="button" class="b2-chip" data-unset="' + a.k + '" aria-label="Remove filter ' + esc(a.t) + '">' + esc(a.t) + ' <span aria-hidden="true">\u00d7</span></button>'; }).join("") + '<button type="button" class="b2-link" data-act="clear">Clear all</button></div>' : "";
    return '<div class="b2-ctl">' + sort + fb + "</div>" + chips;
  }
  function panel(m, s) {
    if (!s.open) return "";
    var f = s.f, vals = {}; m.copies.forEach(function (c) { if (c.read.value != null) vals[c.read.value] = 1; });
    var vs = Object.keys(vals).map(Number).sort(function (a, b) { return a - b; });
    var step = function (k, v, lo, hi, lab) { return '<div class="b2-step" data-step="' + k + '"><button type="button" data-d="-1" aria-label="' + lab + ' lower">\u2212</button><output aria-live="polite">' + (v == null ? "Any" : v) + '</output><button type="button" data-d="1" aria-label="' + lab + ' higher">+</button></div>'; };
    var h = '<div class="b2-fp" id="b2-fp" role="group" aria-label="Filters">';
    h += '<div class="b2-frow"><span class="b2-fl">' + SN[m.P] + "</span>" + seg("fmode", [["min", "At least"], ["exact", "Exactly"]], f.mode, SN[m.P] + " filter") + step("v", f.v, vs[0], vs[vs.length - 1], SN[m.P]) + "</div>";
    m.sec.forEach(function (k) { h += '<div class="b2-frow"><span class="b2-fl">' + SN[k] + ' at least</span>' + step("sec:" + k, f.sec[k], 0, 99, SN[k]) + "</div>"; });
    h += '<div class="b2-frow"><label class="b2-fl" for="b2-max">Max price</label><input id="b2-max" class="b2-in" inputmode="decimal" placeholder="e.g. 3m or 800k" value="' + (f.max != null ? fmt(f.max) : "") + '"></div>';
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
    var one = function (o, lab) { var z = p(o); if (!z || o === row || seen[o.k]) return; seen[o.k] = 1; out.push(lab + " sold <b>" + fmt(z) + "</b>"); };
    if (m.band > 0 && s.cond === "clean" && v !== m.base) { var b = R.filter(function (o) { return same(o) && o.c0.read.value === m.base; })[0]; if (b) one(b, "Base " + m.base); }
    var up = R.filter(function (o) { return same(o) && o.c0.read.value > v && p(o); }).sort(function (x, y) { return x.c0.read.value - y.c0.read.value; })[0];
    if (up) one(up, String(up.c0.read.value));
    return out.length ? '<span class="b2-cmp">' + out.join(" \u00b7 ") + "</span>" : "";
  }
  function shops(m, s, R, opt) {
    var L = listings(m, s, R), row = L.row, ls = L.ls, n = ls.length, cap = s.more ? n : 8;
    var title = row
      ? '<div class="b2-for"><span class="b2-forl">Shops for</span>' + cell(row.c0.read, m.P, false, true) + m.sec.map(function (k) { return cell(row.c0.sec[k], k, true); }).join("") + '<span class="b2-cond">' + (s.cond === "clean" ? "clean" : slotsLeft(row.c0.left)) + "</span>" + '<button type="button" class="b2-link b2-all" data-act="all">All listings</button>' + vsBase(m, s, R, row) + "</div>"
      : '<div class="b2-for"><span class="b2-forl">All listings</span><span class="b2-cond">' + (s.cond === "any" ? "any condition" : s.cond) + '</span><span class="b2-mut">Pick a value to narrow</span></div>';
    // per-copy differences only: stats every listing here shares are said once, in the title
    var vary = {}; if (!row) vary[m.P] = 1;
    m.sec.forEach(function (k) { var v = {}; ls.forEach(function (c) { v[c.sec[k] ? c.sec[k].value : "?"] = 1; }); if (Object.keys(v).length > 1) vary[k] = 1; });
    var showLeft = s.cond !== "clean" && (!row || ls.some(function (c) { return c.left !== ls[0].left; }));
    var items = ls.slice(0, cap).map(function (c) {
      var a = avail(c), diff = Object.keys(vary).map(function (k) { return k !== m.P ? cell(c.sec[k], k, true) : c.read.value == null ? '<span class="b2-v b2-unk b2-sm"><b>' + (m.fam.length > 2 ? "Stat" : SN[m.P]) + ' \u2014</b></span>' : cell(c.read, k, !!row, m.multi); }).join("") + (showLeft ? '<span class="b2-left">' + slotsLeft(c.left) + "</span>" : "");
      return '<li class="b2-shop"><span class="b2-pr">' + fmt(c.u) + (c.fake ? '<i class="b2-fk">\u25c7</i>' : "") + "</span>" +
        '<span class="b2-wh"><b>' + where(c) + "</b>" + (c.ign ? '<small class="b2-ign">' + esc(c.ign) + "</small>" : '<small class="b2-mut">name not read</small>') + (diff ? '<span class="b2-diff">' + diff + "</span>" : "") + "</span>" +
        '<span class="b2-av b2-av-' + a.k + '"><b>' + ago(c.t) + '</b><small>' + a.s + "</small></span></li>";
    }).join("");
    var more = n > cap ? '<button type="button" class="b2-more" data-act="more">Show ' + (n - cap) + " more</button>" : "";
    var none = n ? "" : '<div class="b2-empty">' + (row && row.sold.length ? "None listed now. Last sold " + fmt(row.sold[0].u) + " " + ago(row.sold[0].t) + " ago." : "None listed now.") + (activeFilters(m, s).length ? ' <button type="button" class="b2-link" data-act="clear">Clear filters</button>' : "") + "</div>";
    var other = s.lk && s.lk.hit && !s.lk.closed && row && row.asks.indexOf(s.lk.hit) >= 0 ? " other" : "";
    var count = '<div class="b2-count" role="status" aria-live="polite">' + n + other + (n === 1 ? " shop" : " shops") + ", " + (s.sort === "recent" ? "most recent first" : "cheapest first") + "</div>";
    return '<section class="b2-shops" aria-label="Where to buy">' + title + controls(m, s, opt) + panel(m, s) + count + '<ul class="b2-list">' + items + "</ul>" + more + none + "</section>";
  }
  // ---------- a shared link (Discord deal posts, shared market links, deal alerts, sale links). The link carries the
  // item, the seller's name, the price, when it was posted and the world; never stats, channel or room. Owner Dec 22:
  // phone, the listing pinned under the header; desktop, its value opened with the listing in its own box above the
  // sorted shops; only genuinely equivalent copies are compared; a gone or sold listing says so and never stands in for
  // another; a held deal is never revealed. Ordinary browsing (no link) never draws any of this.
  function same(a, b) {   // equivalent copies: same headline stat and value, every stat read and equal, same condition and slots left
    if (!a || !b || a.read.value == null || b.read.value == null || a.P !== b.P || a.read.value !== b.read.value) return false;
    if (a.cond === "unknown" || a.cond !== b.cond || a.left !== b.left) return false;
    var ka = Object.keys(a.stats).filter(function (k) { return k !== "SLOTS" && k !== "UP"; }).sort(), kb = Object.keys(b.stats).filter(function (k) { return k !== "SLOTS" && k !== "UP"; }).sort();
    return ka.join() === kb.join() && ka.every(function (k) { return a.stats[k] === b.stats[k]; });
  }
  function linkFind(m, L) {
    var who = String(L.s || "").toLowerCase(), near = function (v) { return v > 0 && L.p > 0 && Math.abs(v - L.p) <= Math.max(1, L.p * 0.002); };
    var mine = function (c) { return c.ign && c.ign.toLowerCase() === who && (!L.p || near(c.u)); };
    var asks = m.copies.filter(function (c) { return c.kind === "ask" && mine(c); }), sold = m.copies.filter(function (c) { return c.kind === "sold" && mine(c); }), past = (m.past || []).filter(mine);
    var r = { L: L, eq: [], cheaper: [] };
    // a members' head start: nothing is matched at all, so no other copy or sale by the same seller at the same price can
    // stand in for it, and no status is given (thread 02 review, Dec 22 2026)
    if (L.held) { r.state = "held"; return r; }
    if (!L.sold && asks.length) { r.hit = asks.sort(function (a, b) { return b.t - a.t; })[0]; r.state = avail(r.hit).k === "now" ? "live" : "uncertain"; r.orig = r.hit; }
    else if (sold.length) { r.state = "sold"; r.orig = sold.sort(function (a, b) { return b.t - a.t; })[0]; }
    else if (!L.ready) r.state = "looking";
    else {
      r.state = "gone"; r.orig = past.sort(function (a, b) { return b.t - a.t; })[0] || null;
      // the board no longer has it: the stats the link itself carries (&x=), if any, never another copy's
      if (!r.orig && L.x && m.mk) { r.orig = m.mk({ s: L.seller, u: L.p, p: L.p, t: (L.t || 0) * 1000, x: L.x }); if (r.orig) r.orig.fromLink = true; }
    }
    var ref = r.orig && r.orig.read.value != null && r.orig.cond !== "unknown" ? r.orig : null;
    r.eq = ref ? m.copies.filter(function (c) { return c.kind === "ask" && c !== r.hit && same(c, ref); }).sort(function (a, b) { return a.u - b.u || b.t - a.t; }) : [];
    r.cheaper = r.hit ? r.eq.filter(function (c) { return c.u < r.hit.u && avail(c).k === "now"; }) : [];
    r.ref = ref;
    return r;
  }
  function linkBox(m, s, opt) {
    var k = s.lk; if (!k || k.closed) return "";
    var line = function (c, sold) {
      var a = avail(c), stat = c.read.value == null ? '<span class="b2-mut">' + SN[m.P] + " not read</span>" : cell(c.read, m.P, false, m.multi) + m.sec.map(function (q) { return cell(c.sec[q], q, true); }).join("");
      var cond = c.cond === "clean" ? "clean" : c.cond === "scrolled" ? slotsLeft(c.left) : "";
      return '<div class="b2-lk-item"><span class="b2-pr">' + fmt(c.u) + "</span>" +
        '<span class="b2-wh"><span class="b2-lk-st">' + stat + (cond ? '<span class="b2-cond">' + cond + "</span>" : "") + "</span>" +
        (c.ch || c.room ? "<b>" + where(c) + "</b>" : "") + (c.ign ? '<small class="b2-ign">' + esc(c.ign) + "</small>" : '<small class="b2-mut">name not read</small>') + "</span>" +
        (c.fromLink ? '<span class="b2-av"><small>' + (c.t ? "posted " + ago(c.t) + " ago" : "") + "</small></span></div>" : '<span class="b2-av b2-av-' + (sold ? "sold" : a.k) + '"><b>' + ago(c.t) + "</b><small>" + (sold ? "sold" : a.s) + "</small></span></div>");
    };
    var head, body = "", say = "";
    if (k.state === "live" || k.state === "uncertain") { head = "From your link"; body = line(k.hit); }
    else if (k.state === "sold") { head = "Sold " + ago(k.orig.t) + " ago"; body = line(k.orig, true); }
    else if (k.state === "gone") { head = "No longer listed"; body = k.orig ? line(k.orig) : '<p class="b2-lk-note">' + esc(k.L.seller || "This seller") + "\u2019s listing" + (k.L.p ? " at " + fmt(k.L.p) : "") + " isn\u2019t in the shops now.</p>"; }
    else if (k.state === "held") { head = "From your link"; body = '<p class="b2-lk-note">This listing can\u2019t be shown yet. Check back in a few minutes.</p>'; }
    else { head = "From your link"; body = '<p class="b2-lk-note">Looking for this listing\u2026</p>'; }
    // the comparison: equivalent copies only (same stats, condition and slots); a copy with any stat unread is never
    // called equivalent. Cheaper ones are pointed out only when they were seen within the hour
    var act = "";
    if (k.ref && k.eq.length) {
      if (k.cheaper.length) say = '<button type="button" class="b2-lk-cheap" data-act="lkrow">' + "Cheaper: " + fmt(k.cheaper[0].u) + " for the same stats, seen " + ago(k.cheaper[0].t) + " ago" + "</button>";
      // desktop: the same value's shops are already open beside the table, right below this box
      if (!(opt.view !== "phone" && s.sel === rowKey(m, s, k.ref))) act = '<button type="button" class="b2-lk-go" data-act="lkrow">' + k.eq.length + (k.hit ? " other" : "") + (k.eq.length === 1 ? " listing" : " listings") + " like this from " + fmt(k.eq[0].u) + "</button>";
    } else if (k.state !== "held" && k.state !== "looking") {
      var all = m.copies.filter(function (c) { return c.kind === "ask" && c !== k.hit; });
      act = all.length ? (k.ref ? '<p class="b2-lk-note">No other listings with these exact stats.</p>' : "") + '<button type="button" class="b2-lk-go" data-act="lkall">All ' + all.length + " listings of this item</button>" : '<p class="b2-lk-note">No other listings of this item now.</p>';
    }
    var tone = k.state === "live" ? "" : " b2-lk-" + k.state;
    return '<section class="b2-lk' + tone + '" aria-label="' + head + '"><div class="b2-lk-h"><b>' + head + '</b><button type="button" class="b2-x" data-act="lkclose" aria-label="Close">\u00d7</button></div>' + body + say + act + "</section>";
  }
  function linkApply(m, s, opt, R) {
    if (!opt.link) { s.lk = null; return; }
    var first = !s.lk || s.lk.L.s !== opt.link.s || s.lk.L.p !== opt.link.p, closed = !first && s.lk.closed, applied = !first && s.lk.applied;
    s.lk = linkFind(m, opt.link); s.lk.closed = closed; s.lk.applied = applied;
    // once the listing is found: the linked copy's condition, and on desktop its value opened beside the table
    if (!applied && s.lk.ref) {
      s.lk.applied = true;
      if (!passStat(m, s, s.lk.ref)) s.cond = s.lk.ref.cond === "clean" || s.lk.ref.cond === "scrolled" ? s.lk.ref.cond : "any";
      if (opt.view !== "phone") s.sel = rowKey(m, s, s.lk.ref);
    }
  }
  function draw(root, m, s, opt) {
    linkApply(m, s, opt);
    var R = rows(m, s);
    if (s.sel != null && !R.some(function (o) { return o.k === s.sel; })) s.sel = null;   // a filter took the chosen value away
    // gloves: ATT or M.ATT, never mixed in one list; earrings and armour: any main stat, or just the one a class wants
    var pks = m.fam.filter(function (k) { return m.copies.some(function (c) { return c.P === k && c.read.value != null; }); });
    var famSeg = pks.length > 1 ? seg("pk", (MAINS(m) ? [["all", "All"]] : []).concat(pks.map(function (k) { return [k, SN[k]]; })), s.pk, "Stat") : "";
    var condSeg = (m.band > 0 || m.verified) ? seg("cond", [["clean", "Clean"], ["scrolled", "Scrolled"], ["any", "All"]], s.cond, "Condition") : "";
    var pinned = linkBox(m, s, opt);
    var left = '<div class="b2-main">' + header(m, opt) + (opt.view === "phone" ? pinned : "") + '<div class="b2-bar">' + famSeg + condSeg + "</div>" + table(m, s, R, opt) + "</div>";
    var html = opt.view === "phone" ? left + (s.sel == null ? shops(m, s, R, opt) : "") : '<div class="b2-split">' + left + '<div class="b2-side">' + pinned + shops(m, s, R, opt) + "</div></div>";
    var fake = m.copies.some(function (c) { return c.fake; }) ? '<div class="b2-fake">\u25c7 made-up example copies for this review (values the recorded market did not have).</div>' : "";
    var focus = document.activeElement && root.contains(document.activeElement) ? focusKey(document.activeElement) : null;
    root.innerHTML = '<div class="b2 b2-' + opt.view + " b2-" + (opt.sort || "B1") + '">' + html + fake + "</div>";
    var ic = root.querySelector(".b2-hd img.b2-ic");
    if (ic) { if (opt.icon) opt.icon(ic, m.name); else ic.addEventListener("error", function () { ic.remove(); }); }
    if (focus) { var el = root.querySelector(focus); if (el) el.focus(); }
  }
  function focusKey(el) {
    var a = ["data-row", "data-sort", "data-pk", "data-cond", "data-fresh", "data-fmode", "data-act", "data-unset", "data-sortsel", "data-listed"];
    for (var i = 0; i < a.length; i++) if (el.hasAttribute(a[i])) { var v = el.getAttribute(a[i]); return "[" + a[i] + (v ? '="' + v.replace(/"/g, '\\"') + '"' : "") + "]"; }
    if (el.closest && el.closest("[data-step]")) { var st = el.closest("[data-step]"); return '[data-step="' + st.getAttribute("data-step") + '"] [data-d="' + el.getAttribute("data-d") + '"]'; }
    if (el.id) return "#" + el.id;
    return null;
  }

  function bind(root, m, s, opt) {
    var redraw = function () { draw(root, m, s, opt); };
    var setSort = function (v) { s.sort = v; try { localStorage.setItem(LS_SORT, v); } catch (e) {} s.more = false; redraw(); };
    root.onclick = function (e) {
      var t = e.target.closest("button, [data-row]"); if (!t || !root.contains(t)) return;
      if (t.hasAttribute("data-row")) { var k = t.getAttribute("data-row"); s.sel = s.sel === k && opt.view === "phone" ? null : k; s.more = false; return redraw(); }
      if (t.hasAttribute("data-sort")) return setSort(t.getAttribute("data-sort"));
      if (t.hasAttribute("data-pk")) { s.pk = t.getAttribute("data-pk"); s.sel = null; s.f.v = null; return redraw(); }
      if (t.hasAttribute("data-cond")) { s.cond = t.getAttribute("data-cond"); s.sel = null; s.f.left = null; return redraw(); }
      if (t.hasAttribute("data-fresh")) { s.f.fresh = +t.getAttribute("data-fresh"); return redraw(); }
      if (t.hasAttribute("data-fmode")) { s.f.mode = t.getAttribute("data-fmode"); return redraw(); }
      if (t.hasAttribute("data-unset")) { var u = t.getAttribute("data-unset"); if (u === "v") s.f.v = null; else if (u === "max") s.f.max = null; else if (u === "left") s.f.left = null; else if (u === "fresh") s.f.fresh = 0; else if (u === "listed") s.f.listed = false; else if (u.indexOf("sec:") === 0) s.f.sec[u.slice(4)] = null; return redraw(); }
      if (t.hasAttribute("data-d")) {
        var key = t.closest("[data-step]").getAttribute("data-step"), d = +t.getAttribute("data-d");
        var vals = {}; m.copies.forEach(function (c) { var v = key === "v" ? c.read.value : key === "left" ? c.left : c.sec[key.slice(4)] && c.sec[key.slice(4)].value; if (v != null) vals[v] = 1; });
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
      if (a === "lkclose" && s.lk) { s.lk.closed = true; return redraw(); }
      if ((a === "lkrow" || a === "lkall") && s.lk) {
        if (a === "lkrow" && s.lk.ref) { if (!passStat(m, s, s.lk.ref)) s.cond = "any"; s.sel = rowKey(m, s, s.lk.ref); } else { s.sel = null; s.cond = "any"; s.f = defaults({}).f; }
        s.more = false; redraw();
        var go = root.querySelector(a === "lkrow" && opt.view === "phone" ? ".b2-inline" : ".b2-shops");
        if (go && go.scrollIntoView) try { go.scrollIntoView({ block: "start", behavior: "smooth" }); } catch (e) {}
        return;
      }
    };
    if (!window.__b2esc) { window.__b2esc = 1; window.addEventListener("keydown", function (e) { if (e.key === "Escape" && ST && ST.s.open) { e.stopImmediatePropagation(); e.preventDefault(); ST.s.open = false; var rt = ST.opt.host || document.querySelector("#ip"); draw(rt, ST.m, ST.s, ST.opt); var fb = rt.querySelector('[data-act="filters"]'); if (fb) fb.focus(); } }, true); }   // capture: Escape closes the filters first, not the whole card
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
      if (t.id === "b2-max") { s.f.max = parsePrice(t.value); return redraw(); }
      if (t.hasAttribute("data-listed")) { s.f.listed = t.checked; return redraw(); }
    };
  }

  window.FMEQB = window.EQB = {
    current: function () { return ST && ST.m; },   // for tests: what was kept back for review (held) is checked here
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
    listings: function () { return ST ? listings(ST.m, ST.s, rows(ST.m, ST.s)).ls.map(function (c) { return { u: c.u, t: c.t, v: c.read.value, cls: c.read.cls, left: c.left, ch: c.ch, room: c.room, sec: Object.keys(c.sec).reduce(function (o, k) { o[k] = c.sec[k].value; return o; }, {}) }; }) : null; },
    warm: function () { return load(); },   // the board fetches the reference data while idle, so the first card opens at once
    parsePrice: parsePrice,
    fmt: fmt,   // for tests: 999,999 must read 1M, never 1000K
  };
})();
