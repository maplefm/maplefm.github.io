// My Items (Cycle 8, thread 11): one page for what a player holds, lists and has sold. The owner chose the Mix on Dec 22
// 2026: the value and its line on top, with a typing bar to add ("11 steely"). Rules it keeps:
//  - there is one list, the trade journal (fm-trades), read and saved through the board (assets/board.js, MIH). This file
//    never keeps a copy of it, and the numbers are worked out from it every time the page is drawn;
//  - a cost the player doesn't know stays unknown: never 0, never a profit. Every profit says "before fees" (or after the
//    fee the player set);
//  - an item without a price stays in the list and is left out of the total, and the page says how many. Equipment has a
//    price only from copies with the same stats and slots left (equip-roll.js draws the stats, as on the item card);
//  - Quick is never above Typical and Patient never below it. The cheapest shop is shown as what it is: a fact about the
//    market. No odds and no times: nobody has checked any yet;
//  - the value line has only days this browser noted, and days whose sales we have for every item held. No day is made up;
//  - pictures are read in this page (inv-read.js) and never leave it.
// It needs no service beyond the site's own files: no AI, no server of its own, no schedule.
(function () {
  "use strict";
  var H, ROOT, REF = null, REFP = null, DAY = 864e5;
  var ST = { tab: "hold", rng: 30, sel: null, pick: {}, all: {}, view: "list" }, UNDO = null, TT = 0, DRAW = 0, NOTED = "";
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var num = function (n) { return Number(n).toLocaleString("en-US"); };
  function money(v, sign) { if (v == null) return ""; var a = H.short(Math.abs(v)); return (Math.round(v) < 0 ? "\u2212" : sign && Math.round(v) > 0 ? "+" : "") + a; }
  function signed(v) { return '<b class="' + (Math.round(v) > 0 ? "up" : Math.round(v) < 0 ? "down" : "") + '">' + money(v, 1) + "</b>"; }
  function dayText(t) { return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" }); }
  function dayMs(d) { var p = d.split("-"); return new Date(+p[0], p[1] - 1, +p[2], 12).getTime(); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function plural(n, w) { return num(n) + " " + w + (n === 1 ? "" : "s"); }

  /* ---------- items ---------- */
  var SN = { ATT: "ATT", MATT: "M.ATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", ACC: "ACC", AVOID: "AVD", SPEED: "Speed", JUMP: "Jump", HP: "HP", MP: "MP", WDEF: "W.DEF", MDEF: "M.DEF", CRIT: "Crit", CRITDMG: "Crit dmg" }, STATS = Object.keys(SN);
  var isStar = function (n) { return /Throwing[- ](Stars|Knives)$/.test(n); }, isEq = function (n) { return H.isEquip(n); };
  function refs() { return REFP || (REFP = fetch("/data/equip-rolls.public.json?v=" + H.b1v()).then(function (r) { return r.json(); }).then(function (j) { REF = {}; (j.items || []).forEach(function (i) { REF[i.name] = i; }); }, function () { REFP = null; REF = REF || null; })); }
  function xkey(x) { return x ? Object.keys(x).filter(function (k) { return k !== "SLOTS" && typeof x[k] === "number"; }).concat(x.SLOTS != null ? "SLOTS" : []).sort().map(function (k) { return k + x[k]; }).join(";") : ""; }
  var slotsText = function (n) { return n === 0 ? "no slots left" : n + (n === 1 ? " slot left" : " slots left"); };
  // "8 (+8) ATT · 2 (+1) Crit · no slots left": the shared model's numbers and colours. The player's own copy, as they gave it
  function statText(n, x, plain) {
    if (!x) return ""; var rg = REF && REF[n], out = [], base = rg ? rg.base || {} : {};
    STATS.forEach(function (k) {
      if (x[k] == null || ((k === "WDEF" || k === "MDEF") && !(rg && rg.presentation && (rg.presentation.headline || []).concat(rg.presentation.show || []).indexOf(k) >= 0)) || (/SPEED|JUMP|HP|MP|AVOID|ACC/.test(k) && x[k] === (base[k] || 0))) return;
      var d = rg && window.EquipRoll ? EquipRoll.display(EquipRoll.split(rg, { slotsLeft: x.SLOTS == null ? null : x.SLOTS, stats: x, confirmed: true }, k)) : null, df = d && !d.withheld && d.base_known && d.vs_base && d.vs_base !== "0" ? d.vs_base : "";
      var tone = { green: "up", red: "down", blue: "blue" }[d && d.tone] || "mut"; out.push(plain ? x[k] + (df ? " (" + df + ")" : "") + " " + SN[k] : '<span class="nw">' + x[k] + (df ? ' <span class="' + tone + '">(' + df + ")</span>" : "") + " " + SN[k] + "</span>");
    });
    if (x.SLOTS != null) out.push(plain ? slotsText(x.SLOTS) : '<span class="nw">' + slotsText(x.SLOTS) + "</span>"); return out.join(" · ");
  }
  function qtyText(n, q) { return isStar(n) ? num(q) + (q === 1 ? " set" : " sets") : isEq(n) ? (q > 1 ? num(q) + " like this" : "") : "× " + num(q); }
  function named(n, q) { return (isStar(n) ? num(q) + (q === 1 ? " set of " : " sets of ") : q > 1 ? num(q) + " " : "") + H.show(n); }
  function icon(n, s) { return '<span class="m-ic' + (s ? " m-big" : "") + '" data-ic="' + esc(n) + '" aria-hidden="true"></span>'; }
  function icons(r) { $$("[data-ic]", r).forEach(function (s) { var im = new Image(); im.alt = ""; im.decoding = "async"; H.icon(im, s.getAttribute("data-ic")); s.removeAttribute("data-ic"); s.appendChild(im); }); }

  /* ---------- the journal: what is held, listed and sold comes from it, nowhere else ---------- */
  // Every change is made on the newest list and saved at once. Undo puts back only the entries it changed, and only where
  // nothing else has changed them since (another device, another tab).
  function change(msg, fn) {
    var J = JSON.stringify, was = {}, L = H.trades().map(function (t) { was[t.id] = J(t); return JSON.parse(was[t.id]); }), out = fn(L) || L, now = {}, diff = [];
    out.forEach(function (t) { now[t.id] = J(t); if (now[t.id] !== was[t.id]) diff.push([t.id, was[t.id] || null, now[t.id]]); }); Object.keys(was).forEach(function (id) { if (!now[id]) diff.push([id, was[id], null]); });
    H.save(out); UNDO = diff; render(); toast(H.room() || msg, !!diff.length); return diff.length;
  }
  function undo() {
    if (!UNDO) return; var u = {}, kept = 0; UNDO.forEach(function (d) { u[d[0]] = d; }); UNDO = null;
    var L = H.trades().slice(), have = {}, out = []; L.forEach(function (t) { have[t.id] = 1; var d = u[t.id]; if (!d) return out.push(t); if (d[2] !== JSON.stringify(t)) { kept++; return out.push(t); } if (d[1]) out.push(JSON.parse(d[1])); });
    Object.keys(u).forEach(function (id) { if (!have[id] && u[id][1] && !u[id][2]) out.push(JSON.parse(u[id][1])); });
    H.save(out); hideToast(); render(); say(kept ? "Undone, except " + plural(kept, "entry") + " that changed since" : "Undone");
  }
  var OPS = {
    add: function (L, o) { var t = { id: o.id || uid(), i: o.n, side: "buy", q: o.q, p: o.p == null ? null : o.p, t: o.t || Date.now(), w: o.w || H.world() }; if (o.x) t.x = o.x; if (o.ask) t.ask = o.ask; L.push(t); return L; },
    // the number shown is what is left; what was sold from this purchase stays part of it
    edit: function (L, id, sold, o) { L.forEach(function (t) { if (t.id !== id) return; t.q = o.q + sold; t.p = o.p; t.t = o.t; if (o.x) t.x = o.x; else delete t.x; }); return L; },
    remove: function (L, id, sold) { return L.filter(function (t) { if (t.id !== id) return true; if (!sold) return false; t.q = sold; delete t.ask; return true; }); },
    // listing some of a purchase splits it, so the rest stays in Holding with its own cost and date
    list: function (L, lots, q, ask) { var by = {}, left = q; L.forEach(function (t) { by[t.id] = t; }); lots.forEach(function (l) { var t = by[l.tr.id], k = Math.min(left, l.q); if (!t || !(k > 0)) return; left -= k; if (k === l.q) { t.ask = ask; return; } t.q -= k; var c = JSON.parse(JSON.stringify(t)); c.id = uid(); c.q = k; c.ask = ask; L.push(c); }); return L; },
    unlist: function (L, ids) { L.forEach(function (t) { if (ids.indexOf(t.id) >= 0) delete t.ask; }); return L; },
    sell: function (L, g, q, p, t) { var left = q, of = []; g.lots.forEach(function (l) { var k = Math.min(left, l.q); if (k > 0) { of.push([l.tr.id, k]); left -= k; } }); var s = { id: uid(), i: g.n, side: "sell", q: q, p: p, t: t || Date.now(), w: H.world(), of: of }; if (g.x) s.x = g.x; L.push(s); return L; }
  };
  function groups() {
    var led = H.ledger(), hold = {}, list = {}, G = { hold: [], list: [], sold: [], led: led };
    led.lots.forEach(function (l) { if (!(l.q > 0)) return; var tr = l.tr, on = tr.ask > 0, m = on ? list : hold, k = (on ? "l|" + tr.ask + "|" : "h|") + l.i + "|" + xkey(tr.x) + (isEq(l.i) && !tr.x ? "|" + tr.id : ""), g = m[k]; if (!g) G[on ? "list" : "hold"].push(g = m[k] = { k: k, st: on ? "list" : "hold", n: l.i, x: tr.x || null, ask: tr.ask || null, lots: [], q: 0 }); g.lots.push(l); g.q += l.q; });
    G.hold.concat(G.list).forEach(function (g) { g.p = H.price(g.n, g.x); g.v = g.p && g.p.typ ? g.p.typ * g.q : null; });
    G.sold = led.closed.map(function (c) { return { k: "s|" + c.tr.id, st: "sold", n: c.tr.i, x: c.tr.x || (c.from.length === 1 && c.from[0][0].tr.x) || null, q: c.tr.q, c: c, tr: c.tr }; }).sort(function (a, b) { return b.tr.t - a.tr.t; });
    var by = function (f) { return function (a, b) { var x = f(a), y = f(b); return (y == null ? -1 : y) - (x == null ? -1 : x) || (a.n < b.n ? -1 : a.n > b.n ? 1 : a.k < b.k ? -1 : 1); }; };
    G.hold.sort(by(function (g) { return g.v; })); G.list.sort(by(function (g) { return g.ask * g.q; })); return G;
  }
  function totals(G) {
    var t = { v: 0, un: 0, stats: 0, cost: 0, gain: 0, known: 0, q: 0, few: 0, quick: 0, pat: 0, real: 0, rk: 0, rn: G.sold.length, ask: 0 }, f = 1 - G.led.fee;
    G.hold.concat(G.list).forEach(function (g) {
      if (g.v == null) { t.un++; if (isEq(g.n) && !(g.x && g.x.SLOTS != null)) t.stats++; } else { t.v += g.v; t.quick += g.p.quick != null ? g.p.quick * g.q : g.v; t.pat += (g.p.pat || g.p.typ) * g.q; if (g.p.basis === "asking") t.ask++; if (g.p.quick == null || !g.p.pat) t.few++; }
      g.lots.forEach(function (l) { t.q += l.q; if (l.p == null) return; t.known += l.q; t.cost += l.p * l.q; if (g.v != null) t.gain += (g.p.typ * f - l.p) * l.q; });
    });
    G.sold.forEach(function (s) { if (s.c.matched) { t.rk++; t.real += s.c.pl; } }); return t;
  }
  var feeWord = function (G) { return G.led.fee ? "after your " + Math.round(G.led.fee * 1000) / 10 + "% fee" : "before fees"; };

  /* ---------- the value line ---------- */
  // One note a day in this browser (fm-worth): the day, the total, and how much of the change since the last note came from
  // prices (dp), from items added, sold or removed (di), and from items that got or lost a price (dn).
  function book() { var b = H.get("fm-worth", null); return b && b.v === 1 ? b : { v: 1 }; }
  function step(last, now) {
    var o = { dp: 0, di: 0, dn: 0 }, ks = {}; Object.keys(last).concat(Object.keys(now)).forEach(function (k) { ks[k] = 1; });
    Object.keys(ks).forEach(function (k) {
      var a = last[k] || [0, 0], b = now[k] || [0, 0], p0 = a[0], q0 = a[1], p1 = b[0], q1 = b[1], m = Math.min(q0, q1);
      if (q0 && q1 && (!p0 || !p1)) { o.dn += q1 * p1 - q0 * p0; return; }
      o.dp += m * (p1 - p0); o.di += (q1 - q0) * (q1 > q0 ? p1 : p0);
    }); return o;
  }
  function note(G) {
    if (!H.ready()) return; G = G || groups(); var all = G.hold.concat(G.list); if (!all.length && !G.sold.length) return;
    var b = book(), w = H.world(), W = b[w], today = H.day(Date.now()), now = {}, v = 0;
    all.forEach(function (g) { var k = g.n + "|" + (g.x ? xkey(g.x) : ""), e = now[k] || (now[k] = [0, 0]); e[0] = g.v == null ? 0 : g.p.typ; e[1] += g.q; if (g.v != null) v += g.v; });
    if (!W) W = b[w] = { d: past(G), last: null };
    var sig = JSON.stringify(now), e = W.d[W.d.length - 1]; if (NOTED === w + today + sig && e && e[0] === today) return; NOTED = w + today + sig;
    var s = W.last ? step(W.last, now) : e ? { dp: 0, di: 0, dn: 0, first: 1 } : { dp: 0, di: v, dn: 0 };
    if (s.first) { s.dp = v - e[1]; if (Math.abs(s.dp) < 1) s.dp = 0; }
    if (e && e[0] === today) { e[1] = Math.round(v); e[2] = Math.round(e[2] + s.dp); e[3] = Math.round(e[3] + s.di); e[4] = Math.round((e[4] || 0) + s.dn); } else W.d.push([today, Math.round(v), Math.round(s.dp), Math.round(s.di), Math.round(s.dn)]);
    W.last = now; H.put("fm-worth", b);
  }
  // the days just before the first note, only where every item held that day had a sale that day or up to three days before.
  // An item with no price today is left out of those days too, as it is left out of today's total
  function past(G) {
    var no = {}; G.hold.concat(G.list).forEach(function (g) { if (g.v == null) no[g.n + "|" + xkey(g.x)] = 1; });
    var L = G.led.lots.filter(function (l) { return !no[l.i + "|" + xkey(l.tr.x)]; }), days = [], out = [], P = {}, prev = null; for (var i = 7; i >= 1; i--) days.push(H.day(Date.now() - i * DAY));
    var end = function (d) { return dayMs(d) + DAY / 2; }, price = function (l, d) { var k = l.i + "|" + xkey(l.tr.x), m = P[k] || (P[k] = H.past(l.i, l.tr.x)); for (var z = 0; z < 4; z++) { var u = m[H.day(dayMs(d) - z * DAY)]; if (u) return u; } return null; };
    var sold = {}; G.led.closed.forEach(function (c) { c.from.forEach(function (f) { (sold[f[0].tr.id] || (sold[f[0].tr.id] = [])).push([c.tr.t, f[1]]); }); });
    days.forEach(function (d) {
      var now = {}, v = 0, ok = true, any = false; L.forEach(function (l) { if (!ok || l.t > end(d)) return; var q = l.tr.q; (sold[l.tr.id] || []).forEach(function (s) { if (s[0] <= end(d)) q -= s[1]; }); if (!(q > 0)) return; var p = price(l, d); if (!p) { ok = false; return; } any = true; var k = l.i + "|" + xkey(l.tr.x), e = now[k] || (now[k] = [p, 0]); e[1] += q; v += p * q; });
      if (!ok || !any) { prev = null; if (!ok) out = []; return; } var s = prev ? step(prev, now) : { dp: 0, di: v, dn: 0 }; out.push([d, Math.round(v), Math.round(s.dp), Math.round(s.di), 0]); prev = now;
    }); return out;
  }
  function series(days) { var W = book()[H.world()], d = W ? W.d : []; if (!days) return d; var from = H.day(Date.now() - days * DAY); return d.filter(function (e) { return e[0] >= from; }); }
  function moves(days) { var o = { p: 0, i: 0, n: 0 }; series(days).forEach(function (e, k) { if (!k) return; o.p += e[2]; o.i += e[3]; o.n += e[4] || 0; }); return o; }
  function chart(el, days, h) {
    var s = series(days), W = Math.max(280, el.clientWidth || 600), HH = h, L = 46, B = 24, T = 10;
    if (s.length < 2) { el.innerHTML = '<p class="mut line0">' + (s.length ? "The line starts tomorrow, with today's value as its first point." : "The line starts with your first priced item.") + "</p>"; return; }
    var mx = Math.max.apply(0, s.map(function (p) { return p[1]; })) || 1, st = Math.pow(10, Math.floor(Math.log(mx) / Math.LN10 + 1e-9)), stp = [0.2, 0.25, 0.5, 1, 2, 2.5, 5].map(function (k) { return k * st; }).filter(function (k) { return mx / k <= 3.6; })[0], top = Math.ceil(mx / stp - 1e-9) * stp, t0 = dayMs(s[0][0]), t1 = dayMs(s[s.length - 1][0]), e = s.length - 1;
    var X = function (i) { return L + (W - L - 8) * (dayMs(s[i][0]) - t0) / (t1 - t0); }, Y = function (v) { return T + (HH - T - B) * (1 - v / top); }, g = "", i;
    for (i = 0; i * stp <= top + 1; i++) g += '<line x1="' + L + '" x2="' + W + '" y1="' + Y(i * stp) + '" y2="' + Y(i * stp) + '" class="m-gl"/><text x="' + (L - 8) + '" y="' + (Y(i * stp) + 4) + '" text-anchor="end">' + (i ? H.short(i * stp) : "0") + "</text>";
    var pts = s.map(function (p, j) { return X(j).toFixed(1) + "," + Y(p[1]).toFixed(1); }).join(" ");
    el.innerHTML = '<div class="ch"><svg viewBox="0 0 ' + W + " " + HH + '" role="img" aria-label="What your items were worth, from ' + money(s[0][1]) + " on " + dayText(t0) + " to " + money(s[e][1]) + " on " + dayText(t1) + '">' + g + '<text x="' + L + '" y="' + (HH - 5) + '">' + dayText(t0) + '</text><text x="' + (W - 2) + '" y="' + (HH - 5) + '" text-anchor="end">' + dayText(t1) + '</text><polygon points="' + L + "," + Y(0) + " " + pts + " " + X(e) + "," + Y(0) + '"/><polyline points="' + pts + '"/><line class="cx" y1="' + T + '" y2="' + (HH - B) + '" opacity="0"/><circle cx="' + X(e) + '" cy="' + Y(s[e][1]) + '" r="4.5"/></svg><div class="m-tip" hidden></div></div>';
    var box = $(".ch", el), tip = $(".m-tip", el), cx = $(".cx", el), dot = $("circle", el);
    function at(ev) { var r = box.getBoundingClientRect(), x = (ev.clientX - r.left) * W / r.width, j = 0; s.forEach(function (_, k) { if (Math.abs(X(k) - x) < Math.abs(X(j) - x)) j = k; }); var p = s[j]; tip.hidden = false; tip.innerHTML = "<b>" + money(p[1]) + "</b> · " + dayText(dayMs(p[0])) + (j ? "<br>Prices " + money(p[2], 1) + " · Items " + money(p[3], 1) + (p[4] ? "<br>Newly priced " + money(p[4], 1) : "") : ""); tip.style.left = Math.max(80, Math.min(r.width - 80, X(j) * r.width / W)) + "px"; cx.setAttribute("x1", X(j)); cx.setAttribute("x2", X(j)); cx.setAttribute("opacity", ".5"); dot.setAttribute("cx", X(j)); dot.setAttribute("cy", Y(p[1])); }
    function off() { tip.hidden = true; cx.setAttribute("opacity", "0"); dot.setAttribute("cx", X(e)); dot.setAttribute("cy", Y(s[e][1])); }
    box.addEventListener("pointermove", at); box.addEventListener("pointerdown", at); box.addEventListener("pointerleave", off);
  }

  /* ---------- the page ---------- */
  var BAR = '<form class="bar" autocomplete="off"><div class="barin"><input type="search" id="mi-q" placeholder="Add an item: 11 steely" aria-label="Add an item. You can type how many first, for example 11 steely" enterkeyhint="done" autocapitalize="off" spellcheck="false"><div class="m-sugg res" id="mi-sugg" hidden></div></div><button type="button" class="btn" data-act="scan">Scan inventory</button></form>';
  function render() { cancelAnimationFrame(DRAW); DRAW = 0; if (!ROOT || !H.on()) return; draw(); }
  function changed() { if (!ROOT || !H.on() || DRAW) return; DRAW = requestAnimationFrame(function () { DRAW = 0; if (H.on()) draw(); }); }
  function draw() {
    if (!REF) refs().then(changed);
    var keep = $("#mi-q", ROOT), typed = keep ? keep.value : "", had = keep && document.activeElement === keep, ready = H.ready();
    if (ready && adopt()) return;
    var G = groups(), t = totals(G), any = G.hold.length + G.list.length + G.sold.length; if (ready) note(G);
    var g = G[ST.tab], wide = innerWidth > 1000, short = innerHeight < 480, cur = ST.sel && find(G, ST.sel); if (!cur) ST.sel = null; if (wide && !cur && g.length) cur = g[0];
    ROOT.innerHTML = '<div class="pt"><h1>My Items</h1></div>' + BAR + notices(G) + '<div class="grid' + (any ? "" : " one") + '"><div class="col">' + (any ? '<section class="m-card" aria-label="What your items are worth"><div class="m-hero"><div class="hv"><span class="mut">Worth about</span><div class="m-big" id="mi-worth">' + (ready || t.v ? money(Math.round(t.v)) || "0" : "…") + "</div></div>" + rngs() + '<div id="mi-ch"></div></div>' + facts(G, t) + unpriced(t) + more(G, t) + "</section>" : "") +
      '<section class="m-card" aria-label="Your items">' + (any ? '<div class="tabs2">' + tabs(G) + (ST.tab === "hold" && g.length > 3 ? viewBtn() : "") + "</div>" : "") + (ST.tab === "sold" && t.rk ? '<div class="sm mut colh">Profit ' + feeWord(G) + "</div>" : "") + (g.length ? items(g, cur) : none(any)) + "</section>" + watchBox() + "</div>" + (any && wide ? '<aside class="m-card m-panel" id="mi-side" aria-label="The item you picked">' + (cur ? detail(cur, G) : '<p class="mut">Pick an item to see what to ask for it.</p>') + "</aside>" : "") + "</div>";
    ROOT.setAttribute("data-ready", ready ? "1" : "0");
    if ($("#mi-ch", ROOT)) chart($("#mi-ch", ROOT), ST.rng, short ? 110 : wide ? 210 : 120);
    icons(ROOT); wire(G); if (wide && cur) wireDetail($("#mi-side", ROOT), cur);
    var q = $("#mi-q", ROOT); if (typed) { q.value = typed; if (had) suggest(); } if (had) q.focus({ preventScroll: true });
    var wb = $("#mi-watch", ROOT); if (wb && wb.open) H.watch($("#mi-watchin", ROOT));
  }
  function rngs() { var d = series(0); if (d.length < 2) return ""; var span = (Date.now() - dayMs(d[0][0])) / DAY, r = [[7, "7D", "7 days"], [30, "30D", "30 days"], [90, "90D", "90 days"], [0, "All", "All of it"]].filter(function (x) { return !x[0] || span > x[0] || x[0] === 7; }); if (span <= 7) return ""; if (!r.some(function (x) { return x[0] === ST.rng; })) ST.rng = 0; return '<div class="m-rng" role="group" aria-label="Period">' + r.map(function (x) { return '<button type="button" data-rng="' + x[0] + '" aria-label="' + x[2] + '" aria-pressed="' + (ST.rng === x[0]) + '">' + x[1] + "</button>"; }).join("") + "</div>"; }
  function facts(G, t) { var m = moves(ST.rng), has = series(ST.rng).length > 1; return '<div class="stats3"><div><span class="sm mut">Price changes</span>' + (has ? signed(m.p) : "<b>–</b>") + '</div><div><span class="sm mut">Items in and out</span><b>' + (has ? money(m.i, 1) : "–") + '</b></div><div><span class="sm mut">Profit from sales</span><span id="mi-profit">' + (t.rk ? signed(t.real) : "<b>–</b>") + '</span><span class="sm mut">' + feeWord(G) + (t.rk && t.rk < t.rn ? "<br>" + t.rk + " of " + t.rn + " sales" : "") + "</span></div></div>"; }
  function unpriced(t) { if (!t.un || !H.ready()) return ""; return '<p class="m-note" id="mi-un">' + (t.stats === t.un ? plural(t.un, "item") + (t.un === 1 ? " needs its" : " need their") + " stats first, so " + (t.un === 1 ? "it isn't" : "they aren't") + " in the total." : t.stats ? plural(t.un, "item") + " aren't in the total: " + t.stats + (t.stats === 1 ? " needs its" : " need their") + " stats, " + (t.un - t.stats) + (t.un - t.stats === 1 ? " has" : " have") + " no price yet." : plural(t.un, "item") + (t.un === 1 ? " has" : " have") + " no price yet and " + (t.un === 1 ? "isn't" : "aren't") + " in the total.") + "</p>"; }
  function more(G, t) {
    if (!G.hold.length && !G.list.length) return ""; var r = function (a, b) { return '<div class="lot"><span>' + a + "</span><b>" + b + "</b></div>"; }, m = moves(ST.rng);
    return '<details class="m-more"' + (ST.more ? " open" : "") + '><summary>All the numbers</summary><div>' + r("If all sold at Quick prices", money(Math.round(t.quick)) || "0") + r("If all sold at Typical prices", money(Math.round(t.v)) || "0") + r("If all sold at Patient prices", money(Math.round(t.pat)) || "0") + (t.known ? r("Paid for " + (t.known < t.q ? "the " + num(t.known) + " with a cost" : "all of it"), money(Math.round(t.cost))) + r("Gain if sold at Typical, " + feeWord(G), signed(t.gain)) : r("Paid", '<span class="mut">no costs set</span>')) + (m.n ? r("Items that got or lost a price", money(m.n, 1)) : "") + '<p class="sm mut">The line has one point for each day you open Club FM in this browser.' + (t.ask ? " " + plural(t.ask, "price") + (t.ask === 1 ? " comes" : " come") + " from asking prices, because no recent sale was seen." : "") + (t.few ? " An item with too few sales for a Quick or Patient price counts at Typical." : "") + '</p><div class="two"><label class="feel">Sale fee, % <input type="text" inputmode="decimal" id="mi-fee" value="' + (G.led.fee ? Math.round(G.led.fee * 1000) / 10 : "") + '" placeholder="none"></label><button type="button" class="btn m-sml" data-act="csv">Export CSV</button></div></div></details>';
  }
  function tabs(G) { return '<div class="m-seg" role="tablist" aria-label="Your items">' + [["hold", "Holding"], ["list", "Listed"], ["sold", "Sold"]].map(function (t) { return '<button type="button" role="tab" data-tab="' + t[0] + '" aria-selected="' + (ST.tab === t[0]) + '">' + t[1] + "<small>" + num(G[t[0]].length) + "</small></button>"; }).join("") + "</div>"; }
  function viewBtn() { var gr = ST.view === "grid"; return '<button type="button" class="btn vw" data-act="view" aria-label="' + (gr ? "Show as a list" : "Show as a grid") + '" title="' + (gr ? "List" : "Grid") + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (gr ? "M4 6h16M4 12h16M4 18h16" : "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z") + '"/></svg></button>'; }
  function items(g, cur) { var max = ST.all[ST.tab] ? g.length : 100, L = g.slice(0, max), k = cur && cur.k; return (ST.view === "grid" && ST.tab === "hold" ? '<div class="bag">' + L.map(function (r) { return slot(r, k); }).join("") + "</div>" : L.map(function (r) { return row(r, k); }).join("")) + (g.length > max ? '<button type="button" class="btn moreb" data-act="all">Show all ' + num(g.length) + "</button>" : ""); }
  function row(g, k) {
    var v, s = [statText(g.n, g.x), qtyText(g.n, g.q)].filter(Boolean).join(" · ");
    if (g.st === "hold") { v = g.v == null ? '<span class="mut sm">' + (isEq(g.n) && !(g.x && g.x.SLOTS != null) ? "Add stats" : H.ready() ? "No price yet" : "…") + "</span>" : "<b>" + money(g.v) + "</b>" + trend(g.p); if (g.v != null && g.q > 1) s += " at " + money(g.p.typ); }
    else if (g.st === "list") v = "<b>" + money(g.ask * g.q) + "</b>" + rank(g);
    else { var c = g.c; s = [s, dayText(g.tr.t)].filter(Boolean).join(" · "); v = "<b>" + money(g.tr.p * g.q) + "</b>" + (c.matched ? '<span class="sm ' + (c.pl >= 0 ? "up" : "down") + '">' + money(c.pl, 1) + "</span>" : '<span class="sm mut">cost not set</span>'); }
    return '<button type="button" class="row' + (g.k === k ? " m-sel" : "") + '" data-k="' + esc(g.k) + '">' + icon(g.n) + '<span class="n"><b>' + esc(H.show(g.n)) + '</b><span class="sm mut">' + s + '</span></span><span class="v">' + v + "</span></button>";
  }
  function slot(g, k) { var x = g.x ? statText(g.n, g.x, 1).split(" · ")[0] : ""; return '<button type="button" class="m-slot' + (g.k === k ? " m-sel" : "") + '" data-k="' + esc(g.k) + '" aria-label="' + esc(named(g.n, g.q) + (g.x ? ", " + statText(g.n, g.x, 1) : "") + ", " + (g.v == null ? "no price yet" : money(g.v))) + '">' + (g.q > 1 ? '<span class="q">' + num(g.q) + "</span>" : "") + icon(g.n) + (x ? '<span class="sm mut">' + esc(x) + "</span>" : "") + "<b>" + (g.v == null ? '<span class="mut">–</span>' : money(g.v)) + "</b></button>"; }
  function trend(p) { var d = p && p.d7; if (d == null || Math.abs(d) < 0.01) return ""; return '<span class="sm ' + (d > 0 ? "up" : "down") + '" title="Price over the past 7 days">' + (d > 0 ? "▲" : "▼") + " " + Math.round(Math.abs(d) * 100) + '%<span class="mut"> 7d</span></span>'; }
  function rank(g) { if (!g.p || !g.p.low.length) return H.ready() ? '<span class="sm mut">no other shop seen</span>' : ""; var b = g.p.low.filter(function (z) { return z.u < g.ask; }).length; return '<span class="sm mut">' + (b ? num(b) + (b === 1 ? " shop" : " shops") + " cheaper" : "cheapest now") + "</span>"; }
  function none(any) { return '<div class="m-empty"><h2>' + (ST.tab === "list" ? "Nothing listed" : ST.tab === "sold" ? "No sales yet" : any ? "Nothing in Holding" : "What's in your bag?") + "</h2>" + (ST.tab === "hold" ? '<div class="two mid"><button type="button" class="btn pri" data-act="add">Add an item</button><button type="button" class="btn" data-act="scan">Scan inventory</button></div>' : ST.tab === "list" ? '<p class="mut">Pick an item in Holding and choose what to ask.</p>' : "") + "</div>"; }
  function watchBox() { return '<details class="m-card m-watch" id="mi-watch"' + (ST.watch ? " open" : "") + '><summary>Watchlist and price alerts</summary><div id="mi-watchin"></div></details>'; }

  /* ---------- things that need the player's word ---------- */
  function asideId(e) { var o = e.mine || e.theirs || {}; return [e.k, e.at || 0, JSON.stringify(e.mine || null).length, JSON.stringify(e.theirs || null).length, o.id || o.i || ""].join("|"); }
  // the entry in the list that a set-aside one is about, if it is still there
  function asideNow(e) { var o = e.mine || e.theirs, id = e.k === "fm-sell" ? fromSell(o).id : o.id; return H.trades().filter(function (t) { return t.id === id; })[0] || null; }
  // removed here but changed elsewhere (mine is null), or lowered the same way on two devices (mine.was): only a question while the entry is still there
  function aside() { var done = H.get("fm-sync-left-done", []) || []; return (H.get("fm-sync-left", []) || []).filter(function (e) { return e && (e.mine || e.theirs) && (e.k === "fm-trades" || e.k === "fm-sell") && done.indexOf(asideId(e)) < 0 && ((e.mine && !twice(e)) || asideNow(e)); }); }
  function twice(e) { return !!(e.mine && e.theirs && e.mine.was > 0 && e.mine.q === e.theirs.q); }
  function notices(G) {
    var h = "", a = aside(), nw = H.trades().filter(function (t) { return !t.w; }), dup = pending(), r = H.room(); if (r) h += '<div class="m-ask" role="alert"><span>' + esc(r) + "</span></div>";
    if (a.length) h += '<div class="m-ask"><span>' + plural(a.length, "entry") + " from this device didn't match your account, so " + (a.length === 1 ? "it was" : "they were") + ' set aside.</span><button type="button" class="btn m-sml" data-act="aside">Look</button></div>'.replace("entrys", "entries");
    if (nw.length && H.ready()) h += '<div class="m-ask"><span>Which world ' + (nw.length === 1 ? "is your older entry" : "are your " + num(nw.length) + " older entries") + ' from?</span><span class="two"><button type="button" class="btn m-sml" data-w="Windia">Windia</button><button type="button" class="btn m-sml" data-w="Zenith">Zenith</button></span></div>';
    if (dup.length && H.ready()) h += '<div class="m-ask"><span>' + plural(dup.length, "item") + " on your old sell list " + (dup.length === 1 ? "is" : "are") + ' already here.</span><button type="button" class="btn m-sml" data-act="dup">Look</button></div>';
    return h.replace(/entrys/g, "entries");
  }
  // Sell my items becomes part of this list. An item the journal doesn't have comes in with an unknown cost; its id and
  // contents are made from the saved entry alone, so two devices doing this make the same one. One that is already held is
  // never added by itself: it could be the same copies. The old list is left as it is, marked with how many came over.
  function pending() { var have = {}; H.trades().forEach(function (t) { have[t.i] = 1; }); return H.sell().filter(function (s) { return s && s.i && (s.q || 1) > (s.in || 0) && have[s.i]; }); }
  function sid(s) { var h = 5381; for (var i = 0; i < s.i.length; i++) h = ((h * 33) ^ s.i.charCodeAt(i)) >>> 0; return "s" + h.toString(36) + "-" + (s.in || 0); }
  function fromSell(s) { return { id: sid(s), i: s.i, side: "buy", q: (s.q || 1) - (s.in || 0), p: null, t: s.t || 1 }; }
  function adopt() {
    var have = {}, L = H.trades(); L.forEach(function (t) { have[t.i] = 1; }); var S = H.sell().filter(function (s) { return s && s.i && (s.q || 1) > (s.in || 0) && !have[s.i]; }); if (!S.length) return false;
    var ids = {}; L.forEach(function (t) { ids[t.id] = 1; }); var add = S.map(fromSell).filter(function (t) { return !ids[t.id]; }); S.forEach(function (s) { s.in = s.q || 1; });
    H.save(L.concat(add)); H.saveSell(); setTimeout(function () { render(); toast(plural(add.length, "item") + " from your sell list " + (add.length === 1 ? "is" : "are") + " here now"); }, 0); return true;
  }
  function dupSheet() {
    var el = sheet("Already here"), held = {}; H.ledger().lots.forEach(function (l) { held[l.i] = (held[l.i] || 0) + l.q; });
    body(el, '<p>Add these only if they are more copies, not the same ones.</p><div class="rows">' + pending().map(function (s, k) { return '<div class="row">' + icon(s.i) + '<span class="n"><b>' + esc(H.show(s.i)) + '</b><span class="sm mut">sell list ' + num((s.q || 1) - (s.in || 0)) + " · here " + num(held[s.i] || 0) + '</span></span><button type="button" class="btn m-sml" data-dy="' + k + '">Add</button><button type="button" class="btn m-sml" data-dn="' + k + '">Same ones</button></div>'; }).join("") + "</div>");
    var P = pending(), next = function () { if (pending().length) dupSheet(); else { close(); render(); } };
    $$("[data-dy]", el).forEach(function (b) { b.onclick = function () { var s = P[+b.dataset.dy], t = fromSell(s); t.w = H.world(); s.in = s.q || 1; H.saveSell(); change(named(t.i, t.q) + " added", function (L) { return L.filter(function (z) { return z.id !== t.id; }).concat(t); }); next(); }; });
    $$("[data-dn]", el).forEach(function (b) { b.onclick = function () { var s = P[+b.dataset.dn]; s.in = s.q || 1; H.saveSell(); next(); }; });
  }
  function entryText(k, e) { if (!e) return "nothing"; if (k === "fm-sell") return named(e.i, e.q || 1); return (e.side === "sell" ? "Sold " : "") + named(e.i, e.q) + (e.x ? ", " + statText(e.i, e.x, 1) : "") + (e.p != null ? ", " + (e.side === "sell" ? "for " : "paid ") + money(e.p) + (e.q > 1 ? " each" : "") : "") + ", " + dayText(e.t); }
  // what a merge set aside (fm-sync-left) is never deleted here. Putting one back is a change like any other, with Undo;
  // "Leave it out" only stops asking about it.
  function asideSheet() {
    var A = aside(), el = sheet("Set aside"); if (!A.length) { close(); render(); return; }
    body(el, "<p>This device and your account disagreed on " + (A.length === 1 ? "this entry" : "these") + ". Your list has your account's version.</p>" + A.slice(0, 50).map(function (e, k) {
      var same = asideNow(e), o = e.mine || e.theirs, left = twice(e) ? e.mine.q + e.theirs.q - e.mine.was : 0, l1, l2, yes, no;
      if (!e.mine) { l1 = "You removed this here, but it was changed on another device"; l2 = "so it is still in your list"; yes = "Remove it"; no = "Keep it"; }
      else if (twice(e)) { l1 = "Two devices each changed " + num(e.mine.was) + " to " + num(e.mine.q); l2 = left > 0 ? "If some left on each, you have " + num(left) : "If some left on each, you have none"; yes = left > 0 ? "Make it " + num(left) : "Remove it"; no = "Keep " + num(e.mine.q); }
      else { l1 = "This device had"; l2 = "Your list has " + entryText(e.k, same); yes = same ? "Use this instead" : "Put it back"; no = "Leave it out"; }
      return '<div class="asd">' + icon(o.i) + '<div class="n"><span class="sm mut">' + l1 + "</span><b>" + esc(entryText(e.k, e.mine && !twice(e) ? e.mine : same)) + '</b><span class="sm mut">' + esc(l2) + '</span><div class="two"><button type="button" class="btn m-sml" data-back="' + k + '">' + yes + '</button><button type="button" class="btn m-sml" data-skip="' + k + '">' + no + "</button></div></div></div>";
    }).join("") + (A.length > 50 ? '<p class="mut">' + num(A.length - 50) + " more after these.</p>" : ""));
    var mark = function (e) { var d = H.get("fm-sync-left-done", []) || []; d.push(asideId(e)); H.put("fm-sync-left-done", d); }, next = function () { if (aside().length) asideSheet(); else { close(); render(); } };
    // answered only once the list with the answer in it is saved: with a full browser the question stays
    var put = function (e, msg, fn) { change(msg, fn); if (!H.room()) mark(e); next(); };
    $$("[data-back]", el).forEach(function (b) { b.onclick = function () {
      var e = A[+b.dataset.back], now = asideNow(e), m, left;
      if (!e.mine) return put(e, "Removed", function (L) { return L.filter(function (t) { return t.id !== now.id; }); });
      if (twice(e)) { left = e.mine.q + e.theirs.q - e.mine.was; return put(e, left > 0 ? "Now " + num(left) : "Removed", function (L) { if (left <= 0) return L.filter(function (t) { return t.id !== now.id; }); L.forEach(function (t) { if (t.id === now.id) t.q = left; }); return L; }); }
      m = JSON.parse(JSON.stringify(e.mine)); if (e.k === "fm-sell") { m = fromSell({ i: m.i, q: m.q || 1, t: m.t }); m.w = H.world(); }
      put(e, "Put back", function (L) { return L.filter(function (t) { return t.id !== m.id; }).concat(m); }); }; });
    $$("[data-skip]", el).forEach(function (b) { b.onclick = function () { mark(A[+b.dataset.skip]); next(); }; });
  }

  /* ---------- one item ---------- */
  function find(G, k) { return G.hold.concat(G.list, G.sold).filter(function (g) { return g.k === k; })[0] || null; }
  function pct(a, b) { return Math.round((a / b - 1) * 100); }
  function strat(g, on) {
    var p = g.p, c = function (k, nm, v, o) { return '<button type="button" data-px="' + k + '" data-v="' + v + '" aria-pressed="' + (on === k) + '"' + (v ? "" : " disabled") + "><small>" + nm + "</small><b>" + (v ? money(v) : "–") + "</b><small>" + o + "</small></button>"; }, same = p.quick != null && p.quick >= p.typ * 0.995;
    return '<div class="px">' + c("quick", "Quick", same ? p.typ : p.quick, same ? "same as Typical" : p.quick ? Math.abs(pct(p.quick, p.typ)) + "% under" : "too few sales") + c("typ", "Typical", p.typ, p.basis === "sold" ? "middle sale" : "middle ask") + c("pat", "Patient", p.pat, p.pat ? pct(p.pat, p.typ) + "% over" : "too few sales") + "</div>";
  }
  function priceOf(g) { var a = ST.pick[g.k]; if (a && a.v) return a; return { k: "typ", v: Math.round(g.p.typ) }; }
  function market(g, ask, led) {
    var p = g.p, low = p.low[0], h = "", r = function (a, b) { return '<div class="lot"><span>' + a + "</span>" + b + "</div>"; };
    var d = low && p.typ ? pct(low.u, p.typ) : 0;
    h += r("Cheapest shop now" + (low && p.typ && Math.abs(d) >= 2 ? '<span class="sm mut blk">' + Math.abs(d) + "% " + (d > 0 ? "over" : "under") + " recent " + (p.basis === "sold" ? "sales" : "asks") + "</span>" : ""), low ? "<b>" + money(low.u) + "</b>" : '<span class="mut">none seen</span>');
    if (ask) { if (g.q > 1 || led.fee) h += r(g.q > 1 ? "All " + num(g.q) + " at this price" : "After your fee", '<b id="mi-get">' + money(Math.round(ask * g.q * (1 - led.fee))) + "</b>"); h += r("Profit " + feeWord({ led: led }) + knownNote(g), '<span id="mi-gain">' + gainOf(g, ask, led) + "</span>"); }
    if (p.npc && p.npc >= p.typ * 0.9) h += r("An NPC shop pays", "<b>" + money(p.npc) + "</b>"); return '<div class="mk">' + h + "</div>";
  }
  function knownQ(g) { return g.lots.reduce(function (s, l) { return s + (l.p != null ? l.q : 0); }, 0); }
  function knownNote(g) { var k = knownQ(g); return k && k < g.q ? '<span class="sm mut blk">on the ' + num(k) + " with a cost</span>" : ""; }
  function gainOf(g, ask, led) { if (!knownQ(g)) return '<span class="mut">cost not set</span>'; return signed(g.lots.reduce(function (s, l) { return s + (l.p == null ? 0 : (ask * (1 - led.fee) - l.p) * l.q); }, 0)); }
  function why(g) {
    var p = g.p, eq = isEq(g.n); return '<details class="m-why"><summary>How these prices are worked out</summary><p class="sm mut">' + (p.basis === "sold" ? (eq ? "From " + plural(p.n, "recent sale") + " of copies with these exact stats and slots left. " : "From " + (p.n ? plural(p.n, "recent sale") : "recent sales") + " on " + H.world() + ". ") + "Typical is the middle one." : "No recent sale was seen, so Typical is the middle asking price.") + " Quick is just under the cheapest shop, but never under the low end of recent sales or over Typical. " + (p.pat ? "Patient is what the best quarter of recent sales got (" + num(p.over) + " of " + num(p.n) + ")." : "Patient needs more sales than we have seen.") + " These are past prices, not a promise that yours will sell.</p></details>";
  }
  function lots(g) { return '<div class="lots">' + g.lots.map(function (l) { return '<div class="lot"><span>' + (g.q > 1 ? num(l.q) + " · " : "") + (l.p == null ? '<span class="mut">cost not set</span>' : "paid " + money(l.p) + (l.q > 1 ? " each" : "")) + (l.tr.t > 1e10 ? ' <span class="mut">· ' + dayText(l.t) + "</span>" : "") + '</span><button type="button" class="link" data-edit="' + esc(l.tr.id) + '">Edit</button></div>'; }).join("") + "</div>"; }
  function head(g) { return '<div class="m-sh">' + icon(g.n, 1) + '<div class="n"><h2>' + esc(H.show(g.n)) + '</h2><span class="sm mut">' + [statText(g.n, g.x), qtyText(g.n, g.q)].filter(Boolean).join(" · ") + '</span></div><button type="button" class="m-x closer" aria-label="Close">×</button></div>'; }
  function detail(g, G) {
    var h = head(g), led = G.led;
    if (g.st === "sold") { var c = g.c; return h + '<div class="sum"><span class="mut">Sold for' + (g.q > 1 ? " each" : "") + "</span><b>" + money(g.tr.p) + '</b></div><div class="lot"><span>Profit ' + feeWord(G) + (c.matched && c.matched < g.q ? '<span class="sm mut blk">on the ' + num(c.matched) + " with a cost</span>" : "") + "</span>" + (c.matched ? signed(c.pl) : '<span class="mut">cost not set</span>') + '</div><div class="lot"><span>Sold</span><span>' + dayText(g.tr.t) + '</span></div><div class="two"><button type="button" class="btn" data-esale="' + esc(g.tr.id) + '">Edit</button><button type="button" class="btn" data-do="unsell">Not sold after all</button></div>'; }
    if (!g.p || !g.p.typ) {
      var nost = isEq(g.n) && !(g.x && g.x.SLOTS != null); h += '<div class="nop">' + (nost ? "<p>Its price depends on its stats" + (g.x ? " and slots left" : "") + '.</p><button type="button" class="btn pri wide" data-do="stats">Add stats</button>' : !H.ready() ? "<p>Loading prices…</p>" : g.p && g.p.n ? "<p>" + (g.p.n === 1 ? "One like this sold for " + money(g.p.seen[0]) : "Two like this sold, for " + g.p.seen.map(function (v) { return money(v); }).join(" and ")) + ". That is too few to call a price.</p>" : "<p>No sale of " + (isEq(g.n) ? "a copy like this" : "this") + " was seen lately, so there is no fair price to show yet.</p>") + "</div>";
      if (g.p && g.p.low.length) h += '<div class="mk"><div class="lot"><span>Cheapest shop now</span><b>' + money(g.p.low[0].u) + "</b></div></div>";
      if (g.st === "hold" && !nost) h += askForm(g, null); if (g.st === "list") h += '<div class="lot"><span>You ask' + (g.q > 1 ? " for each" : "") + "</span><b>" + money(g.ask) + "</b></div>";
      return h + (g.st === "list" ? '<div class="two"><button type="button" class="btn pri" data-do="sold">Sold</button><button type="button" class="btn" data-do="back">Stop listing</button></div>' : '<button type="button" class="btn wide" data-do="sold">Sold</button>') + lots(g) + goto(g);
    }
    if (g.st === "hold") { var a = priceOf(g); return h + '<div class="sum"><span class="mut">Worth about</span><b>' + money(g.v) + "</b></div>" + strat(g, a.k) + market(g, a.v, led) + askForm(g, a.v) + why(g) + lots(g) + goto(g); }
    return h + '<div class="sum"><span class="mut">You ask' + (g.q > 1 ? " for each" : "") + "</span><b>" + money(g.ask) + "</b></div>" + strat(g, null) + market(g, g.ask, led) + '<div class="two"><button type="button" class="btn pri" data-do="sold">Sold</button><button type="button" class="btn" data-do="back">Stop listing</button></div>' + why(g) + lots(g) + goto(g);
  }
  function askForm(g, v) { return '<div class="askf"><label class="lab" for="mi-ask">Ask' + (g.q > 1 ? " for each" : "") + '</label><div class="askr"><input type="text" id="mi-ask" inputmode="decimal" autocomplete="off" value="' + (v ? H.short(v) : "") + '" data-v="' + (v || "") + '" placeholder="11.3M"><button type="button" class="btn pri" data-do="list">List</button><button type="button" class="btn" data-do="sold">Sold</button></div><p class="err" role="alert" hidden></p></div>'; }
  function goto(g) { return '<button type="button" class="link" data-do="open">See it on the Price Board</button>'; }
  // a price typed as "11.3M" that still reads as the number it came from is that number, not 11,300,000
  function readPrice(i) { var t = i.value.trim(), v = +i.getAttribute("data-v"); if (!t) return null; if (v && t === H.short(v)) return v; var p = H.parse(t); return p > 0 ? p : NaN; }
  var BADP = "Write the price like 9.8M or 9800000.";
  function fail(el, m, i) { var e = $(".err", el); e.textContent = m; e.hidden = false; if (i) { i.setAttribute("aria-invalid", "true"); i.focus(); } }
  function wireDetail(el, g, redo) {
    var again = redo || render, inp = $("#mi-ask", el);
    $$("[data-px]", el).forEach(function (b) { b.onclick = function () { var v = Math.round(+b.dataset.v); if (g.st === "list") { change("You ask " + money(v) + " now", function (L) { return OPS.list(L, g.lots, g.q, v); }); ST.sel = g.k.replace(/^l\|\d+/, "l|" + v); again(); return; } ST.pick[g.k] = { k: b.dataset.px, v: v }; again(b.dataset.px); }; });
    if (inp) inp.oninput = function () { var v = readPrice(inp), led = H.ledger(); inp.removeAttribute("aria-invalid"); $(".askf .err", el).hidden = true; $$("[data-px]", el).forEach(function (b) { b.setAttribute("aria-pressed", v && Math.round(+b.dataset.v) === v ? "true" : "false"); }); if ($("#mi-get", el)) { $("#mi-get", el).textContent = v ? money(Math.round(v * g.q * (1 - led.fee))) : "–"; $("#mi-gain", el).innerHTML = v ? gainOf(g, v, led) : "–"; } };
    $$("[data-edit]", el).forEach(function (b) { b.onclick = function () { itemSheet({ edit: b.dataset.edit }); }; });
    $$("[data-esale]", el).forEach(function (b) { b.onclick = function () { saleSheet(g); }; });
    $$("[data-do]", el).forEach(function (b) { b.onclick = function () {
      var d = b.dataset.do, v = inp ? readPrice(inp) : null;
      if (d === "sold") return soldSheet(g, v > 0 ? v : g.ask || null); if (d === "open") { close(); H.open(g.n); return; }
      if (d === "stats") return statSheet(g.n, g.x, function (x) { close(); change("Stats saved", function (L) { var ids = g.lots.map(function (l) { return l.tr.id; }); L.forEach(function (t) { if (ids.indexOf(t.id) >= 0) t.x = x; }); }); });
      if (d === "list") { if (!(v > 0)) return fail($(".askf", el), v == null ? "What do you ask" + (g.q > 1 ? " for each?" : "?") : BADP, inp); if (g.q > 1) return listSheet(g, v); close(); ST.sel = null; change(H.show(g.n) + " listed at " + money(v), function (L) { return OPS.list(L, g.lots, g.q, v); }); return; }
      if (d === "back") { close(); ST.sel = null; change(H.show(g.n) + " is back in Holding", function (L) { return OPS.unlist(L, g.lots.map(function (l) { return l.tr.id; })); }); }
      if (d === "unsell") { close(); ST.sel = null; change("Back in Holding", function (L) { return L.filter(function (t) { return t.id !== g.tr.id; }); }); }
    }; });
    var c = $(".closer", el); if (c) c.onclick = function () { ST.sel = null; close(); render(); };
  }
  function openItem(k) { ST.sel = k; if (innerWidth > 1000) { render(); return; } var G = groups(); if (!find(G, k)) return; var el = sheetRaw(); (function draw() { var G2 = groups(), g = find(G2, ST.sel || k); if (!g) { close(); return; } el.innerHTML = detail(g, G2); icons(el); label(el); wireDetail(el, g, draw); })(); focusSheet(); }

  /* ---------- sheets ---------- */
  var LASTF = null;
  function sheetRaw(wide) { shut(); hideToast(); if (!LASTF) LASTF = document.activeElement; var v = document.createElement("div"); v.className = "mi veil"; v.innerHTML = '<div class="m-sheet' + (wide ? " wide" : "") + '" role="dialog" aria-modal="true"></div>'; document.body.appendChild(v); document.documentElement.classList.add("mi-open"); v.addEventListener("pointerdown", function (e) { if (e.target === v) { close(); if (ST.sel) { ST.sel = null; render(); } } }); return $(".m-sheet", v); }
  function sheet(title, n, wide) { var el = sheetRaw(wide); el.innerHTML = '<div class="m-sh">' + (n ? icon(n, 1) : "") + "<h2>" + esc(title) + '</h2><button type="button" class="m-x closer" aria-label="Close">×</button></div>'; $(".closer", el).onclick = close; label(el); icons(el); focusSheet(); return el; }
  function body(el, h) { el.insertAdjacentHTML("beforeend", h); icons(el); return el; }
  function label(el) { var h = $("h2", el); if (h) { h.id = "mi-st"; el.setAttribute("aria-labelledby", "mi-st"); } }
  function focusSheet() { var x = $(".mi.veil .closer"); if (x) x.focus({ preventScroll: true }); }
  function shut() { var v = $(".mi.veil"); if (v) v.remove(); document.documentElement.classList.remove("mi-open"); }
  function close() { shut(); READ = null; if (LASTF && document.contains(LASTF)) LASTF.focus({ preventScroll: true }); LASTF = null; }
  document.addEventListener("keydown", function (e) {
    var s = $(".mi.veil .m-sheet"); if (!s) return; if (e.key === "Escape") { e.stopPropagation(); close(); if (ST.sel) { ST.sel = null; render(); } }
    if (e.key === "Tab") { var f = $$("button:not(:disabled),input,summary,select", s).filter(function (n) { return n.offsetParent; }); if (!f.length) return; if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); } }
  });
  function toast(m, un) { hideToast(); var t = document.createElement("div"); t.className = "mi toast"; t.innerHTML = "<span>" + esc(m) + "</span>" + (un ? '<button type="button" id="mi-undo">Undo</button>' : ""); document.body.appendChild(t); if (un) $("#mi-undo").onclick = undo; say(m); TT = setTimeout(hideToast, 9000); }
  function hideToast() { clearTimeout(TT); $$(".mi.toast").forEach(function (t) { t.remove(); }); }
  function say(m) { var l = $("#mi-live"); if (!l) { l = document.createElement("div"); l.id = "mi-live"; l.setAttribute("role", "status"); l.setAttribute("aria-live", "polite"); document.body.appendChild(l); } l.textContent = m; }
  function qtyBox(id, q, lab, max) { return '<div><label class="lab" for="' + id + '">' + lab + (max ? "<span>of " + num(max) + "</span>" : "") + '</label><div class="step"><button type="button" class="btn" data-st="-1" aria-label="One fewer">−</button><input type="text" inputmode="numeric" id="' + id + '" value="' + (q || "") + '" autocomplete="off"><button type="button" class="btn" data-st="1" aria-label="One more">+</button></div></div>'; }
  function readQ(i) { var t = i.value.trim(); return /^\d{1,3}(,\d{3})+$|^\d+$/.test(t) ? +t.replace(/,/g, "") : NaN; }
  function wireQ(el, id, max, on) { var i = $("#" + id, el); $$(".step [data-st]", el).forEach(function (b) { b.onclick = function () { var v = (readQ(i) || 0) + +b.dataset.st; i.value = Math.max(1, max ? Math.min(max, v) : v); if (on) on(); }; }); i.onfocus = function () { i.select(); }; if (on) i.oninput = on; return i; }
  function dateVal(t) { return t > 1e10 ? H.day(t) : ""; }
  function dateOf(v, old) { if (!v) return old || Date.now(); if (old && H.day(old) === v) return old; if (v === H.day(Date.now())) return Date.now(); return dayMs(v); }
  function price(id, lab, v, opt) { return '<div><label class="lab" for="' + id + '">' + lab + (opt ? "<span>optional</span>" : "") + '</label><input type="text" id="' + id + '" inputmode="decimal" autocomplete="off" value="' + (v != null ? H.short(v) : "") + '" data-v="' + (v != null ? v : "") + '" placeholder="' + (opt ? "Not set" : "11.3M") + '"></div>'; }

  // One form to add and to edit. The item, once picked, is never swapped for another one.
  function itemSheet(o) {
    var L = H.ledger(), lot = o.edit ? L.lots.filter(function (l) { return l.tr.id === o.edit; })[0] : null; if (o.edit && !lot) return; var n = lot ? lot.i : o.n; if (!n) return pickSheet();
    var x = lot ? lot.tr.x || null : o.x || null, q = lot ? lot.q : o.q === undefined ? 1 : o.q, p = lot ? lot.p : o.p == null ? null : o.p, sold = lot ? lot.tr.q - lot.q : 0, eq = isEq(n), star = isStar(n), day = lot ? dateVal(lot.t) : H.day(Date.now()), el;
    function form() {
      el = sheet(H.show(n), n);
      body(el, (eq ? '<div><div class="lab">Stats</div>' + (x ? '<div class="lot"><span>' + statText(n, x) + '</span><button type="button" class="link" id="mi-stats">Change</button></div>' : '<div class="two"><button type="button" class="btn" id="mi-stats">Type them</button><button type="button" class="btn" id="mi-pop">From a screenshot</button></div>') + "</div>" : "") + qtyBox("mi-n", q, star ? "How many sets?" : "How many?") + (o.ask ? '<p class="askq">' + esc(o.ask) + "</p>" : "") +
        '<div class="two">' + price("mi-c", "Paid" + (eq && q === 1 ? "" : " for each"), p, 1) + '<div><label class="lab" for="mi-d">Date<span>optional</span></label><input type="date" id="mi-d" max="' + H.day(Date.now()) + '" value="' + day + '"></div></div><div class="sum"><span class="mut" id="mi-each"></span><b id="mi-tot"></b></div><p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-save"></button>' + (lot ? '<button type="button" class="btn wide" id="mi-del">Remove</button>' : ""));
      var iq = wireQ(el, "mi-n", 0, upd), ic = $("#mi-c", el), id = $("#mi-d", el), save = $("#mi-save", el);
      function upd() { var v = readQ(iq), P = H.price(n, x), ty = P && P.typ; $("#mi-each", el).textContent = !(v > 0) ? "" : ty ? (star ? qtyText(n, v || 0) : num(v || 0)) + " × " + money(ty) : eq && !(x && x.SLOTS != null) ? "Priced once it has stats" : H.ready() ? "No price yet" : "Loading prices…"; $("#mi-tot", el).textContent = ty && v ? money(ty * v) : ""; save.textContent = lot ? "Save" : "Add " + (v > 0 ? (star ? qtyText(n, v) : num(v)) : ""); save.disabled = !(v > 0); $(".err", el).hidden = true; return v; }
      var hold = function () { q = readQ(iq) || null; var c = readPrice(ic); if (c === c) p = c; day = id.value; };
      if ($("#mi-stats", el)) $("#mi-stats", el).onclick = function () { hold(); statSheet(n, x, function (z) { x = z; form(); }, form); }; if ($("#mi-pop", el)) $("#mi-pop", el).onclick = function () { hold(); popSheet(n, function (z) { x = z; form(); }, form); };
      save.onclick = function () {
        var v = upd(), c = readPrice(ic); if (!(v > 0)) return; if (c !== c) return fail(el, "Write the price like 9.8M or 9800000, or leave it empty.", ic); var t = dateOf(id.value, lot && lot.t); close();
        if (lot) change("Saved", function (L2) { return OPS.edit(L2, lot.tr.id, sold, { q: v, p: c, t: t, x: x }); }); else { ST.tab = "hold"; change(named(n, v) + " added", function (L2) { return OPS.add(L2, { n: n, q: v, p: c, t: t, x: x }); }); }
      };
      if ($("#mi-del", el)) $("#mi-del", el).onclick = function () { close(); ST.sel = null; change(named(n, lot.q) + " removed", function (L2) { return OPS.remove(L2, lot.tr.id, sold); }); };
      iq.onkeydown = ic.onkeydown = id.onkeydown = function (ev) { if (ev.key === "Enter") { ev.preventDefault(); if (!save.disabled) save.click(); } }; upd(); if (!eq || x) iq.focus();
    }
    form();
  }
  function pickSheet() {
    var el = body(sheet("Add an item"), '<input type="search" id="mi-aq" placeholder="Item name" autocomplete="off" aria-label="Item name" spellcheck="false"><div class="res"></div><button type="button" class="btn wide" id="mi-asc">Scan inventory instead</button>'), i = $("#mi-aq", el), box = $(".res", el);
    $("#mi-asc", el).onclick = function () { scanSheet(); }; i.oninput = function () { var P = parse(i.value); fill(box, P, function (n) { choose(n, P, true); }); }; i.onkeydown = function (ev) { if (ev.key === "Enter") { ev.preventDefault(); enter(box, parse(i.value), true); } if (ev.key === "ArrowDown" && $(".row", box)) { ev.preventDefault(); $(".row", box).focus(); } }; i.focus();
  }
  function listSheet(g, v) {
    var el = body(sheet("List at " + money(v), g.n), qtyBox("mi-lq", g.q, isStar(g.n) ? "How many sets?" : "How many?", g.q) + '<p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-ls">List</button>'), i = wireQ(el, "mi-lq", g.q);
    $("#mi-ls", el).onclick = function () { var q = readQ(i); if (!(q >= 1 && q <= g.q)) return fail(el, "You have " + num(g.q) + ".", i); close(); ST.sel = null; change(named(g.n, q) + " listed at " + money(v), function (L) { return OPS.list(L, g.lots, q, v); }); }; i.onkeydown = function (e) { if (e.key === "Enter") $("#mi-ls", el).click(); }; i.focus();
  }
  function soldSheet(g, each) {
    each = each || (g.p && g.p.typ ? Math.round(g.p.typ) : null);
    var el = body(sheet("Sold", g.n), '<p class="m-nm">' + esc(H.show(g.n)) + (g.x ? ' <span class="mut sm">' + statText(g.n, g.x) + "</span>" : "") + "</p>" + (g.q > 1 ? qtyBox("mi-sq", g.q, isStar(g.n) ? "Sets sold" : "How many?", g.q) : "") + '<div class="two">' + price("mi-sp", "Sold for" + (g.q > 1 ? " each" : ""), each) + '<div><label class="lab" for="mi-sd">Date</label><input type="date" id="mi-sd" max="' + H.day(Date.now()) + '" value="' + H.day(Date.now()) + '"></div></div><p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-ss">Save sale</button>');
    var i = g.q > 1 ? wireQ(el, "mi-sq", g.q) : null, ip = $("#mi-sp", el), go = $("#mi-ss", el); (i || ip).focus(); if (!i) ip.select();
    go.onclick = function () { var q = i ? readQ(i) : 1, v = readPrice(ip); if (!(q >= 1 && q <= g.q)) return fail(el, "You have " + num(g.q) + ".", i); if (!(v > 0)) return fail(el, BADP, ip); var t = dateOf($("#mi-sd", el).value); close(); ST.sel = null; change(named(g.n, q) + " sold", function (L) { return OPS.sell(L, g, q, v, t); }); };
    $$("input", el).forEach(function (z) { z.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); go.click(); } }; });
  }
  function saleSheet(g) {
    var tr = g.tr, el = body(sheet("Edit sale", g.n), '<p class="m-nm">' + esc(named(g.n, tr.q)) + '</p><div class="two">' + price("mi-sp", "Sold for" + (tr.q > 1 ? " each" : ""), tr.p) + '<div><label class="lab" for="mi-sd">Date</label><input type="date" id="mi-sd" max="' + H.day(Date.now()) + '" value="' + dateVal(tr.t) + '"></div></div><p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-ss">Save</button>'), ip = $("#mi-sp", el);
    $("#mi-ss", el).onclick = function () { var v = readPrice(ip), d = $("#mi-sd", el).value; if (!(v > 0)) return fail(el, BADP, ip); close(); change("Saved", function (L) { L.forEach(function (t) { if (t.id === tr.id) { t.p = v; t.t = dateOf(d, tr.t); } }); }); };
  }
  function askKeys(n) { var r = REF && REF[n], pr = (r && r.presentation) || {}, b = (r && r.base) || H.base(n) || {}, k = (pr.headline || ["ATT"]).concat(pr.show || []); STATS.forEach(function (s) { if (b[s] > 0 && k.indexOf(s) < 0 && !/DEF|HP|MP|AVOID|SPEED|JUMP/.test(s)) k.push(s); }); return { head: pr.headline || ["ATT"], keys: k.filter(function (s, i) { return SN[s] && k.indexOf(s) === i; }), base: b, slots: r ? r.slots : b.SLOTS }; }
  // the stat that sets the price and the slots left are never filled in for the player: an item is not taken for clean
  function statSheet(n, x, ok, back) {
    if (!REF) { refs().then(function () { if (REF) statSheet(n, x, ok, back); else (back || close)(); }); return; }
    var K = askKeys(n), el = sheet(H.show(n), n), f = function (k, lab, v, ph, note) { return '<div><label class="lab" for="mi-x' + k + '">' + lab + (note ? "<span>" + note + "</span>" : "") + '</label><input type="text" inputmode="numeric" autocomplete="off" id="mi-x' + k + '" value="' + (v == null ? "" : v) + '" placeholder="' + ph + '"></div>'; };
    if (back) $(".closer", el).onclick = back;
    body(el, '<div class="three">' + K.keys.map(function (k) { var hd = K.head.indexOf(k) >= 0, b = K.base[k] || 0; return f(k, SN[k], x && x[k] != null ? x[k] : hd ? null : b || null, hd && b ? "" : "0", b ? "base " + b : ""); }).join("") + f("SLOTS", "Slots left", x && x.SLOTS, "", K.slots ? "of " + K.slots : "") + '</div><p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-xs">Use these stats</button>');
    var go = $("#mi-xs", el); go.onclick = function () {
      var o = {}, bad = null, need = null; K.keys.concat("SLOTS").forEach(function (k) { var i = $("#mi-x" + k, el), t = i.value.trim(); if (t === "") { if ((K.head.indexOf(k) >= 0 && K.base[k] > 0 && K.head.length === 1) || k === "SLOTS") need = need || i; return; } if (!/^\d{1,4}$/.test(t)) { bad = bad || i; return; } if (+t || K.base[k] > 0 || k === "SLOTS") o[k] = +t; });
      if (bad) return fail(el, "Use whole numbers.", bad); if (K.slots && o.SLOTS > K.slots) return fail(el, "It has " + K.slots + " slots at most.", $("#mi-xSLOTS", el)); if (need) return fail(el, need.id === "mi-xSLOTS" ? "How many slots are left? It changes the price." : "Fill in " + SN[need.id.slice(4)] + " too.", need); ok(o);
    }; $$("input", el).forEach(function (i) { i.onfocus = function () { i.select(); }; i.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); go.click(); } }; });
    var hs = K.head.filter(function (k) { return x && x[k] != null; }).length, fi = $("#mi-x" + (hs ? "SLOTS" : K.head[0]), el) || $("input", el); fi.focus();
  }

  /* ---------- the typing bar ---------- */
  var SW = [["CRITDMG", "crit(?:ical)? ?(?:damage|dmg)|cdmg"], ["CRIT", "crit(?:ical)?(?: ?rate)?"], ["MATT", "m\\.?att(?:ack)?|matk|magic ?att(?:ack)?"], ["ATT", "w?\\.?att(?:ack)?|w?atk"], ["STR", "str"], ["DEX", "dex"], ["INT", "int"], ["LUK", "luk"], ["ACC", "acc(?:uracy)?"], ["AVOID", "avoid"], ["SPEED", "speed"], ["JUMP", "jump"], ["HP", "hp"], ["MP", "mp"]];
  // "11 steely", "3 sets of steely", "steely x11", "100 power elixirs", "10 att work gloves", "work gloves 10 att 0 slots",
  // "11 steely @ 9.8m". A number that belongs to the item's own name ("Vaulter 2000") stays there. What was typed is only
  // ever read here; the player sees the item and the number it stands for before anything is saved.
  function parse(s) {
    var P = { q: null, t: String(s || "").trim().replace(/\s+/g, " "), x: null, p: null, sets: false, raw: "" }, m; P.raw = P.t; if (!P.t) return P;
    if ((m = /\s*(?:@|\bpaid|\bfor)\s*(\d[\d,.]*\s*[kmb]?)(?:\s*(?:each|ea))?$/i.exec(P.t)) && H.parse(m[1]) > 0) { P.p = H.parse(m[1]); P.amb = !/@|each|ea$/i.test(m[0]); P.t = P.t.slice(0, m.index).trim(); }
    if (whole(P.t)) return P;
    if (!/scroll|%/i.test(P.t)) {
      if ((m = /(?:^|\s)(\d{1,2}|no)\s*slots?(?:\s*left)?(?=\s|$)/i.exec(P.t))) { P.x = { SLOTS: /no/i.test(m[1]) ? 0 : +m[1] }; P.t = P.t.replace(m[0], " ").trim(); }
      SW.forEach(function (w) { var r = new RegExp("(?:^|\\s)\\+?(\\d{1,3})\\s*(?:" + w[1] + ")(?=\\s|$)", "i").exec(P.t); if (r && P.t.replace(r[0], " ").trim()) { (P.x = P.x || {})[w[0]] = +r[1]; if (P.sq == null) P.sq = +r[1]; P.t = P.t.replace(r[0], " ").replace(/\s+/g, " ").trim(); } });
    }
    if ((m = /^(\d[\d,]*)\s*(?:x\s+|\u00d7\s*)?(sets?\s+(?:of\s+)?|of\s+)?(?=\D)(.+)$/i.exec(P.t)) && !/^\d+\s*%/.test(P.t) && !/^'s/.test(m[3])) { P.q = +m[1].replace(/,/g, ""); P.sets = /^set/i.test(m[2] || ""); P.t = m[3].trim(); }
    else if ((m = /^(\D.*?)\s*(?:[x\u00d7]\s*(\d[\d,]*)|\s(\d[\d,]*)\s*sets?)$/i.exec(P.t))) { P.q = +(m[2] || m[3]).replace(/,/g, ""); P.sets = !!m[3]; P.t = m[1].trim(); }
    return P;
  }
  function whole(t) { if (!/\d/.test(t)) return false; var l = t.toLowerCase(); return l.length > 3 && !/^\d+$/.test(l) && H.names().some(function (n) { n = n.toLowerCase(); return n === l || (/^\d/.test(l) && /[a-z]{2}/.test(l) && n.indexOf(l) === 0) || (l.length > 6 && n.indexOf(l) === 0 && /\d$/.test(l)); }); }
  function look(P) { if (!/[a-z]/i.test(P.t)) return []; var L = H.search(P.t, 12); if (!L.length && / /.test(P.t) === false && /s$/i.test(P.t)) L = H.search(P.t.slice(0, -1), 12); if (!L.length && /s$/i.test(P.t)) L = H.search(P.t.replace(/s$/i, ""), 12); if (P.x && P.x.SLOTS !== undefined || (P.x && P.sq != null)) { var e = L.filter(function (r) { return isEq(r.n); }); if (e.length) L = e; } return L.slice(0, 6); }
  // sure only when it is the item's name, or the only item whose name has every word typed
  function sure(L, P) { if (!L.length) return null; var t = P.t.toLowerCase(), f = L[0], nm = [f.n.toLowerCase(), H.show(f.n).toLowerCase()]; if (nm.indexOf(t) >= 0 || nm.indexOf(t.replace(/s$/, "")) >= 0) return f.n; var w = t.split(" "), has = function (r) { var a = " " + r.n.toLowerCase() + " " + H.show(r.n).toLowerCase(); return w.every(function (z) { return a.indexOf(" " + z) >= 0 || a.indexOf(" " + z.replace(/s$/, "")) >= 0; }); }, all = H.search(P.t, 30).filter(has); return all.length === 1 && all[0].n === f.n ? f.n : null; }
  function qOf(n, P) { return P.q != null ? P.q : P.x && !isEq(n) && P.sq != null ? P.sq : 1; }
  function fill(box, P, on) {
    var L = P.t ? look(P) : []; box.innerHTML = L.map(function (r) { var n = r.n, eq = isEq(n), q = qOf(n, P), p = eq ? null : H.price(n), s = eq ? [P.x ? statText(n, P.x) : "", q > 1 ? num(q) + " of them" : ""].filter(Boolean).join(" · ") : q > 1 || isStar(n) ? qtyText(n, q) : ""; return '<button type="button" class="row" data-n="' + esc(n) + '">' + icon(n) + '<span class="n"><b>' + esc(H.show(n)) + "</b>" + (s ? '<span class="sm mut">' + s + "</span>" : "") + '</span><span class="v">' + (p && p.typ ? "<b>" + money(p.typ * q) + "</b>" : '<span class="sm mut">' + (eq ? "by stats" : "no price yet") + "</span>") + "</span></button>"; }).join("") || (P.t.length > 1 && /[a-z]/i.test(P.t) ? '<p class="mut pad">No item with that name.</p>' : "");
    icons(box); box.hidden = !box.innerHTML; $$(".row", box).forEach(function (b, i, a) { b.onclick = function () { on(b.dataset.n); }; b.onkeydown = function (e) { if (e.key === "ArrowDown" && a[i + 1]) { e.preventDefault(); a[i + 1].focus(); } if (e.key === "ArrowUp") { e.preventDefault(); (a[i - 1] || $("#mi-q") || a[i]).focus(); } }; });
  }
  // adds at once only when nothing is in doubt; otherwise the form opens with what was understood filled in
  function choose(n, P, form) {
    var eq = isEq(n), q = qOf(n, P), star = isStar(n), o = { n: n, q: q, p: P.p, x: null }; clear();
    if (!(q > 0) || q > 1e9) { o.q = null; o.ask = "How many?"; return itemSheet(o); }
    if (eq) { if (P.x) return refs().then(function () { statSheet(n, P.x, function (x) { o.x = x; itemSheet(o); }, function () { itemSheet(o); }); }); return itemSheet(o); }
    if (P.amb && q > 1) return itemSheet(o);   // "for 5k": each, or all of them? the form says each
    if (P.sets && !star) { o.q = null; o.ask = H.show(n) + " doesn't come in sets. How many do you have?"; return itemSheet(o); }
    if (star && q >= 100 && !P.sets) { o.q = null; o.ask = "Is " + num(q) + " the number of sets? One set is one slot in your bag, however many are left in it."; return itemSheet(o); }
    if (form) return itemSheet(o); ST.tab = "hold"; change(named(n, q) + " added", function (L) { return OPS.add(L, o); }); var i = $("#mi-q", ROOT); if (i) i.focus({ preventScroll: true });
  }
  function clear() { var i = ROOT && $("#mi-q", ROOT); if (i) { i.value = ""; $("#mi-sugg", ROOT).hidden = true; } }
  function enter(box, P, form) { var L = look(P), n = sure(L, P); if (n) choose(n, P, form); else if ($(".row", box)) $(".row", box).focus(); }
  function suggest() { var P = parse($("#mi-q", ROOT).value); fill($("#mi-sugg", ROOT), P, function (n) { choose(n, P); }); }

  /* ---------- pictures ---------- */
  var READ = null, RDP = null;
  function reader() { return window.ItemRead ? Promise.resolve(window.ItemRead) : RDP || (RDP = new Promise(function (ok, no) { var s = document.createElement("script"); s.src = "/assets/inv-read.js?v=" + H.miv(); s.onload = function () { window.ItemRead ? ok(window.ItemRead) : no(); }; s.onerror = no; document.head.appendChild(s); }).then(function (R) { return R.load().then(function () { return R; }); }).catch(function (e) { RDP = null; throw e; })); }
  function pixels(f) { return createImageBitmap(f).then(function (b) { if (b.width * b.height > 4e7) throw new Error("big"); var c = document.createElement("canvas"); c.width = b.width; c.height = b.height; var x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(b, 0, 0); b.close(); return x.getImageData(0, 0, c.width, c.height); }); }
  function thumb(im, r) { if (!im || !r) return ""; var c = document.createElement("canvas"); c.width = Math.max(1, Math.round(r.w)); c.height = Math.max(1, Math.round(r.h)); c.getContext("2d").putImageData(im, -Math.round(r.x), -Math.round(r.y)); return c.toDataURL(); }
  var LOCAL = '<p class="sm mut">Read on this device. Pictures are never uploaded or kept.</p>';
  function drop(el, sel, many, go) { var d = $(".drop", el), i = $("input", d); i.onchange = function () { if (i.files.length) go([].slice.call(i.files)); }; d.ondragover = function (e) { e.preventDefault(); d.classList.add("on"); }; d.ondragleave = function () { d.classList.remove("on"); }; d.ondrop = function (e) { e.preventDefault(); go([].slice.call(e.dataTransfer.files).filter(function (f) { return /^image\//.test(f.type); })); }; }
  function popSheet(n, ok, back) {
    var el = body(sheet(H.show(n), n), '<label class="drop"><b>Choose a picture of its stats</b><span class="mut">Hover the item in the game, then take a screenshot</span><input type="file" accept="image/*" hidden></label>' + LOCAL + '<button type="button" class="btn wide" id="mi-type">Type the stats</button>'), typ = function (x) { statSheet(n, x, ok, back); }; $(".closer", el).onclick = back || close; $("#mi-type", el).onclick = function () { typ(null); };
    drop(el, 0, 0, function (F) { if (!F[0]) return; busy(1); reader().then(function (R) { return pixels(F[0]).then(function (im) { return R.read(im); }); }).then(function (r) { var w = (r.rows || []).filter(function (z) { return z.stats; })[0]; if (!w) { popSheet(n, ok, back); body($(".mi.veil .m-sheet"), '<p class="err">No stats could be read in that picture.</p>'); return; } var x = Object.assign({}, w.stats); if (w.slots != null) x.SLOTS = w.slots; if (w.name && w.name !== n) { popSheet(n, ok, back); body($(".mi.veil .m-sheet"), '<p class="err">That picture shows ' + esc(H.show(w.name)) + ".</p>"); return; } if (w.statsSure && x.SLOTS != null) ok(x); else typ(x); }).catch(function () { typ(null); }); });
  }
  function busy(n) { var el = sheetRaw(true); el.innerHTML = '<div class="m-empty" role="status"><h2>Reading ' + plural(n, "picture") + "…</h2></div>"; }
  function scanSheet() {
    var S = H.sources(), src = S.filter(function (s) { return s.on && s.v; })[0], el = body(sheet("Scan inventory", null, true), '<label class="drop"><b>Choose screenshots</b><span class="mut">Your open bag or shop, as many as you like<span class="fine">. You can also drop or paste them here</span></span><input type="file" accept="image/*" multiple hidden></label>' + LOCAL + '<details class="m-why"' + (src ? " open" : "") + '><summary>Use items hovered in the game</summary><div class="two"><label class="feel">Read by <select id="mi-src">' + S.map(function (s) { return '<option value="' + esc(s.v) + '"' + (s.on ? " selected" : "") + ">" + esc(s.t) + "</option>"; }).join("") + '</select></label><button type="button" class="btn" id="mi-game">Get them</button></div><p class="sm mut">Hover each item for a second with FM Watcher running. They arrive within minutes.</p></details>');
    drop(el, 0, 1, readAll); $("#mi-game", el).onclick = function () { H.source($("#mi-src", el).value).then(function () { var g = H.game(); if (!g.length) { body(el, '<p class="err">No hovered items yet.</p>'); return; } READ = { rows: g.map(function (z) { var x = null; if (z.x) { x = {}; STATS.concat("SLOTS").forEach(function (k) { if (typeof z.x[k] === "number") x[k] = z.x[k]; }); if (!Object.keys(x).length) x = null; } return { n: z.n, q: 1, qs: true, x: isEq(z.n) ? x : null, g: z.g, alt: [] }; }), dup: 0, none: 0 }; review(); }); };
  }
  document.addEventListener("paste", function (e) { if (!H || !H.on() || ($(".mi.veil") && !$(".mi.veil .drop") && !READ)) return; var f = [].slice.call((e.clipboardData || {}).files || []).filter(function (z) { return /^image\//.test(z.type); }); if (f.length) { e.preventDefault(); readAll(f); } });
  function readAll(F) {
    if (!F.length) return; var old = READ && READ.res ? READ : null; busy(F.length); var J = { res: old ? old.res : [], ims: old ? old.ims : [], fixed: old ? old.rows : null, none: 0, why: {} };
    reader().then(function (R) {
      return F.reduce(function (p, f) { return p.then(function () { return pixels(f); }).then(function (im) { return new Promise(function (ok) { setTimeout(function () { ok(im); }, 0); }).then(function () { return R.read(im); }).then(function (r) { if (!r.rows || !r.rows.length) { J.none++; if (r.why) J.why[r.why] = 1; return; } J.res.push(r); J.ims.push(im); }); }).catch(function () { J.none++; }); }, Promise.resolve()).then(function () { return R.merge(J.res); });
    }).then(function (rows) {
      READ = { res: J.res, ims: J.ims, none: J.none, why: J.why, dup: 0, rows: [] };
      (rows || []).forEach(function (r) { if (r.dup) { READ.dup++; return; } if (!r.name && !(r.choices || []).length && r.state === "unread" && !r.crop) return; READ.rows.push({ n: r.state === "sure" ? r.name : null, guess: r.state === "unsure" ? r.name : null, alt: (r.choices || []).map(function (c) { return c.name; }).sort(function (a, b) { return r.state === "pick" ? H.sold(b) - H.sold(a) : 0; }), q: r.q || 1, qs: r.qSure !== false && r.q != null, x: r.stats && r.statsSure ? Object.assign({}, r.stats, r.slots != null ? { SLOTS: r.slots } : {}) : null, hint: r.stats && !r.statsSure ? r.stats : null, ask: r.price || null, img: thumb(J.ims[r.pic || 0], r.crop) }); });
      READ.rows = stars(READ.rows); review();
    }).catch(function () { READ = null; var el = body(sheet("The picture reader didn't load"), '<p>Check your connection and try again. Nothing was saved.</p><button type="button" class="btn pri wide">Try again</button>'); $(".btn", el).onclick = scanSheet; });
  }
  // several slots of the same stars are several sets of one item
  function stars(R) { var by = {}; return R.filter(function (r) { if (!r.n || !isStar(r.n) || r.ask) return true; if (by[r.n]) { by[r.n].q += r.q; return false; } by[r.n] = r; return true; }); }
  function nItems(R) { var k = {}; R.forEach(function (r, i) { k[r.n + "|" + xkey(r.x) + "|" + (r.ask || "") + (isEq(r.n) && !r.x ? "|" + i : "")] = 1; }); return Object.keys(k).length; }
  function review() {
    var R = READ; if (!R) return; var old = $(".mi.veil .m-sheet.rv"), top = old ? old.scrollTop : 0, el = old || sheetRaw(true); el.className = "m-sheet wide rv"; var ask = R.rows.filter(function (r) { return !r.n; }), ok = R.rows.filter(function (r) { return r.n; });
    if (!R.rows.length) { el.innerHTML = '<div class="m-sh"><h2>No open bag or shop found</h2><button type="button" class="m-x closer" aria-label="Close">×</button></div><p>' + (R.why && R.why.photo ? "A photo of the screen is too blurry. Take a screenshot instead." : R.why && R.why["too-small"] ? "The picture is too small. Use the screenshot as the game saved it." : "Open your inventory in the game, take a screenshot, and choose that.") + '</p><button type="button" class="btn pri wide" id="mi-ag">Choose another</button>'; label(el); $(".closer", el).onclick = close; $("#mi-ag", el).onclick = function () { READ = null; scanSheet(); }; return; }
    var tot = 0, nop = 0, nst = 0; ok.forEach(function (r) { var p = H.price(r.n, r.x); r.v = p && p.typ ? p.typ * r.q : null; if (r.v != null) tot += r.v; else if (isEq(r.n) && !(r.x && r.x.SLOTS != null)) nst++; else nop++; });
    var ix = function (r) { return R.rows.indexOf(r); }, pic = function (r) { return r.img ? '<img class="thumb" src="' + r.img + '" alt="From your picture">' : icon(r.n); };
    var line = function (r) { var i = ix(r), eq = isEq(r.n); return '<div class="row">' + pic(r) + '<span class="n"><b>' + esc(H.show(r.n)) + '</b><span class="sm mut">' + (eq ? (r.x && r.x.SLOTS != null ? statText(r.n, r.x) : '<button type="button" class="link" data-rs="' + i + '">Add stats</button>') : '<label class="rq">' + (isStar(r.n) ? "Sets " : "× ") + '<input type="text" inputmode="numeric" data-q="' + i + '" value="' + r.q + '" aria-label="How many ' + esc(H.show(r.n)) + '"' + (r.qs ? "" : ' class="m-chk"') + "></label>" + (r.qs ? "" : ' <b class="warn">check this number</b>')) + (r.ask ? " · listed at " + money(r.ask) : "") + '</span></span><span class="v">' + (r.v != null ? "<b>" + money(r.v) + "</b>" : '<span class="sm mut">' + (eq && !(r.x && r.x.SLOTS != null) ? "" : "No price yet") + "</span>") + '</span><button type="button" class="m-x" data-rm="' + i + '" aria-label="Leave out ' + esc(H.show(r.n)) + '">×</button></div>'; };
    var quest = function (r) { var i = ix(r), tier = r.alt.length > 1 && r.alt.every(function (n) { return /Scroll: /.test(n) && n.replace(/.*Scroll: /, "") === r.alt[0].replace(/.*Scroll: /, ""); }); return '<div class="m-ask q"><div class="qh">' + pic(r) + "<span>" + (r.guess ? "Is this right?" : r.alt.length ? (tier ? "Which " + esc(H.show(r.alt[0]).replace(/^.*Scroll /, "")) + " scroll?" : "Which one?") : "What is this?") + '</span><button type="button" class="m-x" data-rm="' + i + '" aria-label="Leave out">×</button></div><div class="m-chips">' + (r.guess ? [r.guess].concat(r.alt.filter(function (n) { return n !== r.guess; })).slice(0, 3) : r.alt.slice(0, 5)).map(function (n) { return '<button type="button" class="chip" data-pk="' + i + '" data-n="' + esc(n) + '">' + esc(tier ? H.show(n).replace(/ Scroll .*$/, "") : H.show(n)) + "</button>"; }).join("") + '<button type="button" class="chip" data-ot="' + i + '">Other…</button></div></div>'; };
    var out = [ask.length ? num(ask.length) + " to check" : "", nst ? num(nst) + (nst === 1 ? " needs stats" : " need stats") : "", nop ? num(nop) + " with no price yet" : ""].filter(Boolean), n = nItems(ok);
    el.innerHTML = '<div class="m-sh"><h2>' + plural(n, "item") + (ask.length ? ', <span class="warn">' + num(ask.length) + " to check</span>" : "") + '</h2><button type="button" class="m-x closer" aria-label="Close">×</button></div>' + (R.dup ? '<p class="m-ask">' + plural(R.dup, "slot") + (R.dup === 1 ? " was" : " were") + " in two pictures and " + (R.dup === 1 ? "is" : "are") + " counted once.</p>" : "") + (R.none ? '<p class="m-ask">' + plural(R.none, "picture") + " had no open bag or shop.</p>" : "") + ask.map(quest).join("") + '<div class="rows">' + ok.sort(function (a, b) { return (b.v == null ? -1 : b.v) - (a.v == null ? -1 : a.v); }).map(line).join("") + '</div><div class="m-rfoot"><div class="sum"><span class="mut">Worth about' + (out.length ? '<span class="sm blk">Not counted: ' + out.join(", ") + "</span>" : "") + '</span><b id="mi-rt">' + (money(Math.round(tot)) || "0") + '</b></div><div class="two"><button type="button" class="btn pri" id="mi-rs"' + (n ? "" : " disabled") + ">Save " + plural(n, "item") + '</button><button type="button" class="btn" id="mi-rd">Just looking</button></div>' + (R.res ? '<button type="button" class="link mid" id="mi-rm">Add more pictures</button><input type="file" accept="image/*" multiple hidden id="mi-rf">' : "") + "</div>";
    icons(el); label(el); el.scrollTop = top; $(".closer", el).onclick = $("#mi-rd", el).onclick = close; if (!old) focusSheet(); say(plural(n, "item") + ", " + ask.length + " to check, worth about " + (money(Math.round(tot)) || "0"));
    if ($("#mi-rm", el)) { $("#mi-rm", el).onclick = function () { $("#mi-rf", el).click(); }; $("#mi-rf", el).onchange = function () { readAll([].slice.call(this.files)); }; }
    $$("[data-rm]", el).forEach(function (b) { b.onclick = function () { R.rows.splice(+b.dataset.rm, 1); if (R.rows.length) review(); else close(); }; });
    $$("[data-pk]", el).forEach(function (b) { b.onclick = function () { var r = R.rows[+b.dataset.pk]; r.n = b.dataset.n; R.rows = stars(R.rows); review(); }; });
    $$("[data-q]", el).forEach(function (i) { i.onfocus = function () { i.select(); }; i.onchange = function () { var r = R.rows[+i.dataset.q], v = readQ(i); if (v >= 1) { r.q = v; r.qs = true; } review(); }; });
    $$("[data-ot]", el).forEach(function (b) { b.onclick = function () { var r = R.rows[+b.dataset.ot], box = b.closest(".m-ask"); box.innerHTML = '<div class="qh">' + pic(r) + '<input type="search" placeholder="Item name" aria-label="Item name" autocomplete="off"></div><div class="res"></div>'; var i = $("input", box); i.focus(); i.oninput = function () { fill($(".res", box), { t: i.value.trim(), q: r.q }, function (n) { r.n = n; R.rows = stars(R.rows); review(); }); }; }; });
    $$("[data-rs]", el).forEach(function (b) { b.onclick = function () { var r = R.rows[+b.dataset.rs], back = function () { shut(); READ = R; review(); }, take = function (x) { r.x = x; back(); }; if (r.x || r.hint) statSheet(r.n, r.x || r.hint, take, back); else popSheet(r.n, take, back); }; });
    $("#mi-rs", el).onclick = function () { var L = R.rows.filter(function (r) { return r.n; }), left = R.rows.length - L.length, k = nItems(L); L.forEach(function (r) { if (r.g) H.hide(r.g); }); close(); ST.tab = L.every(function (r) { return r.ask; }) ? "list" : "hold"; change(plural(k, "item") + " added" + (left ? ", " + num(left) + " left out" : ""), function (J) { L.forEach(function (r) { OPS.add(J, { n: r.n, q: r.q, p: null, x: r.x, ask: r.ask }); }); return J; }); };
  }

  /* ---------- wiring ---------- */
  function act(a) { if (a === "scan") scanSheet(); if (a === "add") pickSheet(); if (a === "csv") H.csv(); if (a === "aside") asideSheet(); if (a === "dup") dupSheet(); if (a === "all") { ST.all[ST.tab] = 1; render(); } if (a === "view") { ST.view = ST.view === "grid" ? "list" : "grid"; H.put("fm-items-view", ST.view); render(); } }
  function wire() {
    var q = $("#mi-q", ROOT), box = $("#mi-sugg", ROOT); q.oninput = suggest; $(".bar", ROOT).onsubmit = function (e) { e.preventDefault(); enter(box, parse(q.value)); };
    q.onkeydown = function (e) { if (e.key === "ArrowDown" && $(".row", box)) { e.preventDefault(); $(".row", box).focus(); } if (e.key === "Escape") { clear(); } };
    $$("[data-act]", ROOT).forEach(function (b) { b.onclick = function () { act(b.dataset.act); }; });
    $$("[data-tab]", ROOT).forEach(function (b, i, a) { b.onclick = function () { ST.tab = b.dataset.tab; ST.sel = null; render(); var n = $('[data-tab="' + ST.tab + '"]', ROOT); if (n) n.focus({ preventScroll: true }); }; b.onkeydown = function (e) { var d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (d) a[(i + d + a.length) % a.length].click(); }; });
    $$("[data-rng]", ROOT).forEach(function (b) { b.onclick = function () { ST.rng = +b.dataset.rng; render(); }; });
    $$("[data-w]", ROOT).forEach(function (b) { b.onclick = function () { change("Marked as " + b.dataset.w, function (L) { L.forEach(function (t) { if (!t.w) t.w = b.dataset.w; }); }); }; });
    $$(".m-card .row, .m-card .m-slot", ROOT).forEach(function (b) { if (b.dataset.k) b.onclick = function () { openItem(b.dataset.k); }; });
    var d = $(".m-more", ROOT), w = $("#mi-watch", ROOT), f = $("#mi-fee", ROOT); if (d) d.ontoggle = function () { ST.more = d.open; }; if (w) w.ontoggle = function () { ST.watch = w.open; if (w.open) H.watch($("#mi-watchin", ROOT)); };
    if (f) f.onchange = function () { var v = f.value.trim() === "" ? 0 : parseFloat(f.value); if (!(v >= 0 && v <= 50)) { f.setAttribute("aria-invalid", "true"); return; } H.fee(v); render(); };
  }
  document.addEventListener("pointerdown", function (e) { var s = ROOT && $("#mi-sugg", ROOT); if (s && !s.hidden && !e.target.closest(".bar")) s.hidden = true; });
  addEventListener("resize", function () { if (ROOT && H.on() && !$(".mi.veil") && ST.w !== innerWidth) { ST.w = innerWidth; changed(); } });

  window.FMItems = {
    init: function (h) { H = h; ROOT = document.getElementById("items-view"); ST.view = H.get("fm-items-view", "list"); ST.w = innerWidth; var m = /[?&#]view=(listed|sold)/.exec(location.href); if (m) ST.tab = m[1] === "listed" ? "list" : "sold"; },
    render: render, changed: changed, note: function () { note(); },
    add: function (n) { refs(); itemSheet({ n: n }); },
    // a link from the Player Market: the form opens filled in, nothing is saved until the player says so
    log: function (side, n, q, p) { if (!H.known(n)) { toast("Couldn't find " + n + "."); return; } if (side === "buy") return itemSheet({ n: n, q: q, p: p || null }); var g = groups(); var h = g.list.concat(g.hold).filter(function (z) { return z.n === n; }); if (h.length === 1 && h[0].q >= q) { soldSheet(h[0], p); var i = $("#mi-sq"); if (i) i.value = q; return; } soldSheet({ n: n, q: q, lots: h.length === 1 ? h[0].lots : [], x: null, p: null }, p); },
    // for the checks: what the page works from
    test: { base: function (n) { return H.base(n); }, price: function (n, x) { return H.price(n, x); }, groups: groups, totals: totals, series: series, step: step, parse: parse, sure: function (s) { var P = parse(s); return sure(look(P), P); }, xkey: xkey }
  };
})();
