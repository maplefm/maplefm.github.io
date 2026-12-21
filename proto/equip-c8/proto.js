// Equipment card prototypes, Cycle 8 visual review (thread 01, Dec 21 2026). ISOLATED: never linked from the site and
// never shipped. Injected into the real board page by proto/equip-c8/shoot.cjs on the recorded market pack, so every
// option draws the same copies with the site's own fonts, colours and icons.
//   EQP.render("A" | "B" | "C", "Steel Slain", { view: "phone" | "desktop", sel: 35, cond: "clean" })
(function () {
  "use strict";
  var REG = null, DAY = 864e5;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  function fmt(n) {
    if (n == null || isNaN(n)) return "—";
    var a = Math.abs(n), s;
    if (a >= 1e9) s = (n / 1e9).toFixed(a >= 1e10 ? 1 : 2).replace(/\.?0+$/, "") + "B";
    else if (a >= 1e6) s = (n / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(/\.?0+$/, "") + "M";
    else if (a >= 1e3) s = (n / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "K";
    else s = String(n);
    return s;
  }
  var full = function (n) { return n == null ? "" : Number(n).toLocaleString("en-US") + " mesos"; };
  function ago(t) {
    var m = Math.max(1, Math.round((Date.now() - t) / 6e4));
    if (m < 60) return m + "m"; var h = Math.round(m / 60); if (h < 48) return h + "h"; return Math.round(h / 24) + "d";
  }
  var natBand = function (b) { return b > 0 ? Math.min(Math.floor(b / 10) + 1, 5) : 0; };   // registry rule natural_roll (CORROBORATED)
  var SN = { ATT: "ATT", MATT: "M.ATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", ACC: "ACC", AVOID: "AVD", SPEED: "Speed", JUMP: "Jump", HP: "HP", MP: "MP", WDEF: "W.DEF", MDEF: "M.DEF", CRIT: "Crit", CRITDMG: "Crit dmg" };

  function regOf(name) { if (!REG) return null; for (var k in REG.items) if (REG.items[k].name === name) return REG.items[k]; return null; }
  function load() { return REG ? Promise.resolve() : fetch("/data/equip-registry.json").then(function (r) { return r.json(); }).then(function (j) { REG = j; }); }

  // ---------- the model: every copy, and its split into base, natural roll and scroll gain where that is known
  function model(name, opt) {
    var D = fmD(), it = D.byName[name], rg = regOf(name), now = Date.now();
    var P = opt.stat || (rg && rg.own_price_lines && rg.own_price_lines[0]) || "ATT";
    var base = rg && rg.base ? (rg.base[P] || 0) : null, slots = rg ? rg.slots : null;
    var band = base != null ? natBand(base) : null, mode = base > 0 ? "roll" : "scroll";   // gloves: ATT comes only from scrolls
    var seen = {}, out = [];
    function add(l, kind) {
      var x = l.x || {}; if (l.chat || l.b) return;
      var key = kind + "|" + String(l.s).toLowerCase() + "|" + l.u + "|" + x.SLOTS + "|" + x[P];
      if (seen[key]) return; seen[key] = 1;
      var left = typeof x.SLOTS === "number" ? x.SLOTS : null, ss = x._ss && x._ss.v && x._ss.v.ok ? x._ss.v : null;
      var su = ss ? ss.su : left != null && slots != null ? slots - left : null;
      // a stat line missing from the read is 0 only on a copy that cannot have it: no base value and no scroll used
      var v = typeof x[P] === "number" ? x[P] : (su === 0 && !(base > 0) ? 0 : null);
      var clean = su === 0, nat = null, gain = null;
      if (v != null && base != null) {
        if (clean) nat = [v - base, v - base];
        else if (ss && ss.nat && ss.nat[P]) nat = ss.nat[P];
        if (ss && ss.gain && ss.gain[P]) gain = ss.gain[P]; else if (clean) gain = [0, 0];
      }
      out.push({ kind: kind, u: l.u, t: l.t, v: v, left: left, su: su, clean: clean, nat: nat, gain: gain, passed: ss ? ss.passed : null,
        ch: l.c, room: l.r ? String(l.r).replace(/^FM/, "FM ") : null, shop: l.sh, seller: l.s, up: l.st === "up", fake: !!l.fake });
    }
    (it.buy || []).forEach(function (l) { if (l.st !== "gone" && l.st !== "sold") add(l, "ask"); });
    (it.sales || []).forEach(function (l) { if (now - l.t <= 14 * DAY) add(l, "sold"); });
    (opt.extra || []).forEach(function (l) { add(l, l.so ? "sold" : "ask"); });
    return { name: name, it: it, rg: rg, P: P, base: base, slots: slots, band: band, mode: mode, copies: out, id: rg && rg.id,
      lv: rg && rg.req_level, cls: rg && rg.classes, cat: rg && rg.category, baseStatus: rg && rg.base_status };
  }
  // where a value sits against the standard base: the class drives colour, and a sign and symbol say the same in words
  function rollOf(m, d) {
    if (m.mode === "scroll") return { cls: "scr", sym: "", txt: "from scrolls", short: "" };
    if (d == null || m.base == null) return { cls: "unk", sym: "?", txt: "roll ?", short: "?" };
    if (d === 0) return { cls: "base", sym: "=", txt: "Base", short: "Base" };
    var s = (d > 0 ? "+" : "−") + Math.abs(d);
    if (d > 0 && m.band >= 2 && d >= m.band) return { cls: "max", sym: "★", txt: s + " max roll", short: s };
    return d > 0 ? { cls: "hi", sym: "▲", txt: s, short: s } : { cls: "lo", sym: "▼", txt: s, short: s };
  }
  function groups(m, cond, valueOnly) {
    var g = {};
    m.copies.forEach(function (c) {
      if (c.v == null) return;
      if (m.mode === "roll" && cond === "clean" && !c.clean) return;
      if (m.mode === "roll" && cond === "scrolled" && c.clean) return;
      var byLeft = !valueOnly && ((m.mode === "roll" && cond === "scrolled") || m.mode === "scroll");
      var k = byLeft ? c.v + "|" + c.left : String(c.v);
      var o = g[k] = g[k] || { v: c.v, left: byLeft ? c.left : null, asks: [], sold: [] };
      (c.kind === "ask" ? o.asks : o.sold).push(c);
    });
    return Object.keys(g).map(function (k) {
      var o = g[k]; o.asks.sort(function (a, b) { return a.u - b.u; }); o.sold.sort(function (a, b) { return b.t - a.t; });
      o.low = o.asks[0] ? o.asks[0].u : null; o.last = o.sold[0] || null;
      if (m.mode === "roll") {
        if (cond === "clean") o.d = o.v - m.base;
        else { var n = o.asks.concat(o.sold).map(function (c) { return c.nat && c.nat[0] === c.nat[1] ? c.nat[0] : null; }); o.d = n.every(function (x) { return x != null && x === n[0]; }) ? n[0] : null; }
      } else o.d = null;
      o.fake = o.asks.concat(o.sold).some(function (c) { return c.fake; });
      return o;
    }).sort(function (a, b) { return b.v - a.v || (b.left || 0) - (a.left || 0); });
  }
  var condTxt = function (m, c) {
    if (m.mode === "scroll") return c.left == null ? "slots ?" : c.left + "/" + m.slots + " left";
    if (c.clean) return "Clean " + m.slots + "/" + m.slots;
    if (c.left == null) return "Slots ?";
    return c.left + "/" + m.slots + " left";
  };
  // the split as a player reads it: 36 = 34 base +2 roll; 46 = 34 +2 roll +10 scrolls; unknown parts stay grey
  function split(m, c, P) {
    if (c.v == null) return '<span class="q-unk">not read</span>';
    if (m.mode === "scroll") return "";
    var parts = ['<span class="q-mut">' + m.base + ' base</span>'];
    if (c.nat && c.nat[0] === c.nat[1]) { var r = rollOf(m, c.nat[0]); parts.push('<span class="q-' + r.cls + '">' + (c.nat[0] === 0 ? "=0" : r.short) + ' roll</span>'); }
    else if (c.nat) parts.push('<span class="q-unk">roll ' + sg(c.nat[0]) + "…" + sg(c.nat[1]) + '</span>');
    else parts.push('<span class="q-unk">roll ?</span>');
    if (!c.clean) { if (c.gain && c.gain[0] === c.gain[1]) parts.push('<span class="q-scr">+' + c.gain[0] + ' scrolls</span>'); else if (c.gain) parts.push('<span class="q-scr q-unkb">+' + c.gain[0] + "…" + c.gain[1] + ' scrolls</span>'); }
    return parts.join(" ");
  }
  var sg = function (n) { return n > 0 ? "+" + n : n < 0 ? "−" + Math.abs(n) : "0"; };
  function vchip(m, v, d, big, fake) {
    var r = rollOf(m, d);
    return '<span class="q-v q-' + r.cls + (big ? " q-big" : "") + '">' + (fake ? '<i class="q-fk">◇</i>' : "") + '<b>' + v + '</b>' + (m.mode === "roll" ? '<i>' + (r.cls === "unk" ? "?" : r.sym + (d ? Math.abs(d) : "")) + "</i>" : "") + "</span>";
  }
  function where(c) { return c.ch != null ? "Ch " + c.ch + (c.room ? " · " + c.room : "") : (c.room || "—"); }
  function header(m, style) {
    var it = m.it, cl = m.copies.filter(function (c) { return c.kind === "ask" && (m.mode === "scroll" || c.clean); }).sort(function (a, b) { return a.u - b.u; })[0];
    var last = m.copies.filter(function (c) { return c.kind === "sold"; }).sort(function (a, b) { return b.t - a.t; })[0];
    var meta = [m.lv ? "Lv " + m.lv : null, m.cls ? m.cls.join(", ") : null, m.cat].filter(Boolean).join(" · ");
    var baseLine = m.mode === "roll"
      ? 'Base <b>' + m.base + " " + SN[m.P] + '</b> · rolls <b>' + (m.base - m.band) + "–" + (m.base + m.band) + '</b> clean · ' + m.slots + " slots"
      : 'No ' + SN[m.P] + ' of its own: every ' + SN[m.P] + ' is from scrolls · ' + m.slots + " slots";
    if (m.base == null) baseLine = '<span class="q-unk">Base stats not confirmed yet: actual stats shown, no comparison</span>';
    var bc = m.mode === "roll" ? m.copies.filter(function (c) { return c.kind === "ask" && c.clean && c.v === m.base; }).sort(function (a, b) { return a.u - b.u; })[0] : null;
    var nNow = m.copies.filter(function (c) { return c.kind === "ask"; }).length;
    var pills = [
      m.mode === "roll" ? ["Clean " + m.base + " " + SN[m.P] + " from", bc && bc.u] : ["Listed now", null, nNow],
      m.mode === "roll" ? ["Typical clean", typeof it.typ === "number" ? it.typ : null] : null,
      ["Last sold" + (last && last.v != null ? " · " + last.v + " " + SN[m.P] : ""), last && last.u],
    ];
    return '<div class="q-head q-head-' + style + '"><img class="q-ic" src="/i/' + m.id + '.png" alt=""><div class="q-ht"><h2>' + esc(m.name) + '</h2><div class="q-meta">' + esc(meta) + '</div><div class="q-base">' + baseLine + '</div></div>' +
      '<div class="q-pills">' + pills.filter(Boolean).map(function (p) { return '<div class="q-pill"><b title="' + full(p[1]) + '">' + (p[2] != null ? p[2] : fmt(p[1])) + '</b><span>' + p[0] + "</span></div>"; }).join("") + "</div></div>";
  }
  function legend(m) {
    if (m.mode !== "roll") return '<div class="q-leg"><span class="q-scr">■ from scrolls</span><span class="q-unk">■ unknown</span></div>';
    return '<div class="q-leg"><span class="q-lo">▼ below base</span><span class="q-base">= base ' + m.base + '</span><span class="q-hi">▲ above</span><span class="q-max">★ max roll +' + m.band + '</span><span class="q-scr">■ scrolls</span><span class="q-unk">? unknown</span></div>';
  }
  function seg(cur, opts, attr) { return '<div class="q-seg" role="group">' + opts.map(function (o) { return '<button ' + attr + '="' + o[0] + '" aria-pressed="' + (o[0] === cur) + '">' + o[1] + "</button>"; }).join("") + "</div>"; }
  function condCounts(m) { var a = { clean: 0, scrolled: 0 }; m.copies.forEach(function (c) { if (c.kind === "ask" && c.v != null) a[c.clean ? "clean" : "scrolled"]++; }); return a; }
  function shopRow(m, c, compact) {
    var bare = compact === "bare";
    return '<div class="q-shop' + (c.up ? "" : " q-old") + (bare ? " q-bare" : "") + '"><div class="q-sp"><b title="' + full(c.u) + '">' + fmt(c.u) + '</b>' + (c.kind === "sold" ? '<em>sold</em>' : "") + '</div>' +
      (bare ? "" : '<div class="q-ss">' + vchip(m, c.v, c.nat && c.nat[0] === c.nat[1] && (c.clean || m.mode === "roll") ? c.nat[0] : null) + '<span class="q-cond">' + condTxt(m, c) + '</span>' + (compact || c.clean || m.mode === "scroll" ? "" : '<div class="q-split">' + split(m, c) + "</div>") + '</div>') +
      '<div class="q-sw"><span class="q-loc">' + where(c) + '</span><span class="q-sh">' + esc(c.shop || "") + '</span></div><div class="q-st">' + ago(c.t) + '<span>' + (c.kind === "sold" ? "" : c.up ? "still up" : "older") + "</span></div></div>";
  }
  var fakeNote = function (m) { return m.copies.some(function (c) { return c.fake; }) ? '<div class="q-fake">Rows marked ◇ are made-up examples for this review (12+ ATT gloves were not seen in the recorded data).</div>' : ""; };

  // ---------- Option A: restored and refined. The earlier card (Where to buy first), with a one-line price-by-stat
  // strip above it that filters the list, and coloured stat values in each listing
  function A(m, o) {
    var cond = m.mode === "roll" ? o.cond || "clean" : "all", gs = groups(m, cond, true), cc = condCounts(m);
    var sel = o.sel != null ? o.sel : null;
    var list = m.copies.filter(function (c) { return c.kind === "ask" && c.v != null && (cond === "all" || (cond === "clean") === c.clean) && (sel == null || c.v === sel); }).sort(function (a, b) { return a.u - b.u; });
    var strip = gs.filter(function (g) { return g.left == null || true; }).slice().reverse().map(function (g) {
      var r = rollOf(m, g.d);
      return '<button class="q-chip q-' + r.cls + (g.v === sel ? " on" : "") + '" data-v="' + g.v + '"><span class="q-cv">' + (g.fake ? "◇" : "") + g.v + '<i>' + (m.mode === "roll" ? (r.cls === "unk" ? "?" : r.sym + (g.d ? Math.abs(g.d) : "")) : "") + '</i></span><span class="q-ca">' + fmt(g.low) + '</span><span class="q-cs">' + (g.last ? fmt(g.last.u) + " sold" : "no sale") + "</span></button>";
    }).join("");
    return header(m, "a") +
      '<div class="q-strip-h"><b>Price by ' + SN[m.P] + '</b>' + (m.mode === "roll" ? seg(cond, [["clean", "Clean " + cc.clean], ["scrolled", "Scrolled " + cc.scrolled]], "data-cond") : "") + legend(m) + '</div>' +
      '<div class="q-strip">' + strip + '</div><div class="q-strip-k"><span>lowest ask</span><span>last sold</span></div>' + fakeNote(m) +
      '<div class="q-tabs"><button aria-selected="true">Where to buy <b>' + list.length + '</b></button><button>Recent sales</button>' + (sel != null ? '<span class="q-filt">' + sel + " " + SN[m.P] + ' only ✕</span>' : "") + '</div>' +
      '<div class="q-list">' + list.slice(0, o.view === "phone" ? 6 : 9).map(function (c) { return shopRow(m, c, false); }).join("") + "</div>";
  }
  // ---------- Option B: compact market table. One row per exact value; tap a row and its shops show (beside the table
  // on a desktop, under the row on a phone)
  function B(m, o) {
    var cond = m.mode === "roll" ? o.cond || "clean" : "all", gs = groups(m, cond), cc = condCounts(m);
    var sel = o.sel != null ? String(o.sel) : null;
    var key = function (g) { return g.v + (g.left != null ? "|" + g.left : ""); };
    var shops = function (g, n) { return g.asks.slice(0, n).map(function (c) { return shopRow(m, c, cond === "clean" || m.mode === "scroll" ? "bare" : true); }).join("") + (g.asks.length > n ? '<div class="q-more">All ' + g.asks.length + " shops ›</div>" : "") + (!g.asks.length ? '<div class="q-none">None listed now' + (g.last ? " · last sold " + fmt(g.last.u) + " " + ago(g.last.t) + " ago" : "") + "</div>" : ""); };
    var head = "<tr><th>" + SN[m.P] + "</th><th>" + (m.mode === "roll" && cond !== "scrolled" ? "Roll" : "Slots") + '</th><th class="r">Lowest ask</th><th class="r">Last sold</th><th class="r">Listed</th></tr>';
    var CAP = o.view === "phone" ? 9 : 12, hidden = gs.length > CAP + 2 ? gs.slice(CAP) : [];
    var rows = gs.slice(0, hidden.length ? CAP : gs.length).map(function (g) {
      var r = rollOf(m, g.d), on = key(g) === sel;
      var second = m.mode === "roll" && cond !== "scrolled" ? '<span class="q-' + r.cls + '">' + (r.cls === "base" ? "Base" : r.sym + " " + r.short) + "</span>" : (g.left == null ? '<span class="q-unk">?</span>' : g.left + " of " + m.slots + " left");
      var tr = '<tr class="q-r' + (on ? " on" : "") + '" data-k="' + key(g) + '"><td>' + vchip(m, g.v, cond === "scrolled" ? null : g.d, false, g.fake) + "</td><td>" + second + '</td><td class="r"><b title="' + full(g.low) + '">' + fmt(g.low) + '</b></td><td class="r">' + (g.last ? '<span title="' + full(g.last.u) + '">' + fmt(g.last.u) + "</span><small>" + ago(g.last.t) + "</small>" : '<span class="q-mut">—</span>') + '</td><td class="r">' + (g.asks.length || '<span class="q-mut">0</span>') + "</td></tr>";
      if (on && o.view === "phone") tr += '<tr class="q-exp"><td colspan="5">' + shops(g, 3) + "</td></tr>";
      return tr;
    }).join("") + (hidden.length ? '<tr class="q-morer"><td colspan="5">Show ' + hidden.length + ' more rows: ' + hidden[hidden.length - 1].v + "–" + hidden[0].v + " " + SN[m.P] + " ▾</td></tr>" : "");
    var selG = gs.filter(function (g) { return key(g) === sel; })[0];
    var side = o.view === "phone" ? "" : '<aside class="q-side"><div class="q-sideh">' + (selG ? 'Shops with <b>' + selG.v + " " + SN[m.P] + "</b>" + (cond === "clean" ? " · clean" : selG.left != null ? " · " + selG.left + " slots left" : "") + ' <span class="q-mut">' + selG.asks.length + "</span>" : "Pick a row to see its shops") + "</div>" + (selG ? shops(selG, 7) : "") + "</aside>";
    return header(m, "b") +
      '<div class="q-bbar">' + (m.mode === "roll" ? seg(cond, [["clean", "Clean <b>" + cc.clean + "</b>"], ["scrolled", "Scrolled <b>" + cc.scrolled + "</b>"]], "data-cond") : '<span class="q-bt">Every ' + SN[m.P] + " value</span>") + legend(m) + "</div>" + fakeNote(m) +
      '<div class="q-split2"><div class="q-tw"><table class="q-t">' + head + rows + "</table></div>" + side + "</div>";
  }
  // ---------- Option C: shopping-first explorer. Pick a value on the ladder (bar height = lowest ask), set a minimum and
  // condition, and the matching shops show as cards right under it
  function C(m, o) {
    var cond = m.mode === "roll" ? o.cond || "clean" : "all", gs = groups(m, "clean" === cond ? "clean" : cond === "scrolled" ? "byval" : "all", true);
    if (cond === "scrolled") gs = (function () { var g = {}; m.copies.forEach(function (c) { if (c.v == null || c.clean) return; var x = g[c.v] = g[c.v] || { v: c.v, asks: [], sold: [] }; (c.kind === "ask" ? x.asks : x.sold).push(c); }); return Object.keys(g).map(function (k) { var x = g[k]; x.asks.sort(function (a, b) { return a.u - b.u; }); x.low = x.asks[0] ? x.asks[0].u : null; x.d = null; return x; }).sort(function (a, b) { return b.v - a.v; }); })();
    var min = o.min != null ? o.min : null, sel = o.sel != null ? o.sel : null, cc = condCounts(m);
    var lows = gs.map(function (g) { return g.low; }).filter(Boolean), lo = Math.log(Math.min.apply(null, lows)), hi = Math.log(Math.max.apply(null, lows));
    var ladder = gs.slice().reverse().map(function (g) {
      var r = rollOf(m, cond === "clean" || m.mode === "scroll" ? g.d : null), h = g.low ? 18 + 62 * ((Math.log(g.low) - lo) / Math.max(0.01, hi - lo)) : 4;
      var dim = (min != null && g.v < min) ? " dim" : "";
      return '<button class="q-rung q-' + r.cls + (g.v === sel ? " on" : "") + dim + '"><span class="q-bar" style="height:' + h.toFixed(0) + 'px"></span><span class="q-rv">' + (g.fake ? "◇" : "") + g.v + '</span><span class="q-rd">' + (m.mode === "roll" && cond === "clean" ? (r.cls === "base" ? "base" : r.short) : "") + '</span><span class="q-rp">' + (g.low ? fmt(g.low) : "—") + "</span></button>";
    }).join("");
    var pick = m.copies.filter(function (c) { return c.kind === "ask" && c.v != null && (cond === "all" || (cond === "clean") === c.clean) && (sel != null ? c.v === sel : min == null || c.v >= min); }).sort(function (a, b) { return a.u - b.u; });
    var card = function (c) {
      var d = c.nat && c.nat[0] === c.nat[1] ? c.nat[0] : null, r = rollOf(m, d);
      var bar = "";
      if (m.mode === "roll" && c.v != null) {
        var tot = Math.max(c.v, 1), b = m.base, nat = d, g = c.gain && c.gain[0] === c.gain[1] ? c.gain[0] : null;
        var w = function (x) { return (100 * Math.max(0, x) / tot).toFixed(1) + "%"; };
        if (nat != null && (c.clean || g != null)) bar = '<span class="q-sb"><i class="s-b" style="width:' + w(b + Math.min(nat, 0)) + '"></i>' + (nat < 0 ? '<i class="s-lo" style="width:' + w(-nat) + '"></i>' : nat > 0 ? '<i class="s-hi" style="width:' + w(nat) + '"></i>' : "") + (g ? '<i class="s-scr" style="width:' + w(g) + '"></i>' : "") + "</span>";
        else bar = '<span class="q-sb"><i class="s-b" style="width:' + w(Math.min(b, c.v)) + '"></i><i class="s-unk" style="width:' + w(c.v - Math.min(b, c.v)) + '"></i></span>';
      }
      return '<div class="q-card' + (c.up ? "" : " q-old") + '"><div class="q-cp"><b title="' + full(c.u) + '">' + fmt(c.u) + '</b><span class="q-ago">' + ago(c.t) + (c.up ? " · still up" : " · older") + '</span></div>' +
        '<div class="q-cstat">' + vchip(m, c.v, c.clean || m.mode === "roll" ? d : null, true) + '<span class="q-cond">' + condTxt(m, c) + "</span></div>" + bar + (c.clean || m.mode === "scroll" ? "" : '<div class="q-split">' + split(m, c) + "</div>") +
        '<div class="q-cw"><span class="q-loc">' + where(c) + '</span><span class="q-sh">' + esc(c.shop || "") + "</span></div></div>";
    };
    return header(m, "c") +
      '<div class="q-find"><div class="q-findh"><b>Find your ' + SN[m.P] + '</b>' + (m.mode === "roll" ? seg(cond, [["clean", "Clean"], ["scrolled", "Scrolled"], ["all", "Any"]], "data-cond") : "") +
      '<span class="q-min">Min ' + SN[m.P] + ' <button>−</button><b>' + (min != null ? min : "any") + '</b><button>+</button></span></div>' +
      '<div class="q-ladder">' + ladder + '</div>' + legend(m) + fakeNote(m) + "</div>" +
      '<div class="q-resh"><b>' + pick.length + " for sale" + (sel != null ? " · " + sel + " " + SN[m.P] : min != null ? " · " + min + "+ " + SN[m.P] : "") + '</b><span class="q-sort">Cheapest first ▾</span></div>' +
      '<div class="q-cards">' + pick.slice(0, o.view === "phone" ? 5 : 9).map(card).join("") + "</div>";
  }

  window.EQP = {
    render: function (opt, name, o) {
      o = o || {};
      return load().then(function () {
        var m = model(name, o), ip = document.querySelector("#ip");
        var html = ({ A: A, B: B, C: C })[opt](m, o);
        ip.innerHTML = '<div class="q-root q-opt-' + opt + " q-" + (o.view || "desktop") + '">' + html + "</div>";
        // a row of values opens on the chosen one (or the minimum), as a player would have scrolled it
        [].forEach.call(ip.querySelectorAll(".q-strip, .q-ladder"), function (row) { var t = row.querySelector(".on") || row.querySelector(".q-rung:not(.dim)"); if (t) row.scrollLeft = Math.max(0, t.offsetLeft - row.offsetLeft - row.clientWidth / 2 + t.clientWidth / 2); });
        return { copies: m.copies.length, mode: m.mode };
      });
    },
    model: function (name, o) { return load().then(function () { return model(name, o || {}); }); },
  };
})();
