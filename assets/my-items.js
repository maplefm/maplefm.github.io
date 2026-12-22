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
//    items that come in or go out are never shown as a gain or a loss: prices, items added and items gone are kept apart.
// It needs no service beyond the site's own files: no AI, no server of its own, no schedule.
(function () {
  "use strict";
  var H, ROOT, REF = null, REFP = null, DAY = 864e5;
  var ST = { tab: "hold", rng: 30, sel: null, pick: {}, all: {}, view: "list" }, UNDO, TT = 0, UK = null, DRAW = 0, NOTED = "";
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var num = function (n) { return Number(n).toLocaleString("en-US"); };
  function money(v, sign) { if (v == null) return ""; var a = H.short(Math.abs(v)); return (Math.round(v) < 0 ? "\u2212" : sign && Math.round(v) > 0 ? "+" : "") + a; }
  // The one rule for a price each: it is shown with as many digits as it takes for "how many times that" to come out as the
  // total shown beside it, and the price shown is the price used, listed and saved. 11 sets at 13,888,888 read "13.89M each,
  // 152.8M", never "13.9M each". The page's own totals are worked out to the meso.
  function each(v, q) { if (!(v > 0)) return v; var r = v, d; q = q || 1; for (d = v < 1e4 ? 4 : 3; d < 12; d++) { r = +v.toPrecision(d); if (H.short(r) === H.short(v) && H.short(r * q) === H.short(v * q)) return r; } return v; }
  // a price in short with nothing rounded away: 13.89M, 9.876543M
  function exact(v) { if (v == null) return ""; if (v < 1e4 && v !== Math.round(v)) return Number(v.toFixed(4)).toLocaleString("en-US", { maximumFractionDigits: 4 }); var a = Math.round(v), u = a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : a >= 1e4 ? [1e3, "K"] : null; return u ? String(+(a / u[0]).toFixed(9)) + u[1] : H.short(v); }
  // a price a player can set: whole mesos, except for things that cost next to nothing each (an arrow at 0.6)
  function meso(v) { return v < 10 ? Math.round(v * 100) / 100 : Math.round(v); }
  function eachText(v, q) { return exact(each(v, q)); }
  function signed(v, tot) { return '<b class="' + (Math.round(v) > 0 ? "up" : Math.round(v) < 0 ? "down" : "") + '">' + (tot ? part(v, tot, 1) : money(v, 1)) + "</b>"; }
  // the lines that lead from one total to the next carry one digit more than the total, so that adding them up gives the
  // total shown: at three digits each they could come to 133 beside a total of 132.9
  function part(v, tot, sign) { var a = Math.abs(tot), u = a >= 999.5e6 ? 1e6 : a >= 9.95e6 ? 1e4 : a >= 999.5e3 ? 1e3 : a >= 99.95e3 ? 100 : 1, r = Math.round(v / u) * u; if (v && Math.abs(v) < u * 100) r = +Math.round(v).toPrecision(3); return (r < 0 ? "\u2212" : sign && r > 0 ? "+" : "") + exact(Math.abs(r)); }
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
  // equipment we can't price yet, because a stat that sets its price, or the slots left, was never given
  function bare(g) { return isEq(g.n) && H.gaps(g.n, g.x).length > 0; }
  function qtyText(n, q) { return isStar(n) ? num(q) + (q === 1 ? " set" : " sets") : isEq(n) ? (q > 1 ? num(q) + " like this" : "") : "× " + num(q); }
  function named(n, q) { return (isStar(n) ? num(q) + (q === 1 ? " set of " : " sets of ") : q > 1 ? num(q) + " " : "") + H.show(n); }
  function icon(n, s) { return '<span class="m-ic' + (s ? " m-big" : "") + '" data-ic="' + esc(n) + '" aria-hidden="true"></span>'; }
  function icons(r) { $$("[data-ic]", r).forEach(function (s) { var im = new Image(); im.alt = ""; im.decoding = "async"; H.icon(im, s.getAttribute("data-ic")); s.removeAttribute("data-ic"); s.appendChild(im); }); }

  /* ---------- the journal: what is held, listed and sold comes from it, nowhere else ---------- */
  // Every change is made on the newest list and saved at once. Undo puts back only the entries it changed, and only where
  // nothing else has changed them since (another device, another tab).
  function change(msg, fn) {
    var J = JSON.stringify, was = {}, at = {}, L = H.trades().map(function (t, k) { was[t.id] = J(t); at[t.id] = k; return JSON.parse(was[t.id]); }), out = fn(L) || L, now = {}, diff = [];
    out.forEach(function (t) { now[t.id] = J(t); if (now[t.id] !== was[t.id]) diff.push([t.id, was[t.id] || null, now[t.id]]); }); Object.keys(was).forEach(function (id) { if (!now[id]) diff.push([id, was[id], null, at[id]]); });
    H.save(out); ST.q = null; keepUndo(diff.length ? { who: whose(), msg: msg, d: diff } : null); IDS = touched(diff); render(); if (lost()) refocus(AT); toast(H.room() || msg, !!diff.length); return diff.length;
  }
  // The last change can be undone after a refresh too: it is kept for this tab (sessionStorage), and only for the player who made it
  function whose() { try { return localStorage.getItem("fm-sync-who") || ""; } catch (e) { return ""; } }
  function keepUndo(u) { UNDO = u; try { if (u) sessionStorage.setItem("fm-items-undo", JSON.stringify(u)); else sessionStorage.removeItem("fm-items-undo"); } catch (e) {} }
  function lastUndo() { if (UNDO === undefined) { UNDO = null; try { UNDO = JSON.parse(sessionStorage.getItem("fm-items-undo")); } catch (e) {} } if (UNDO && (!Array.isArray(UNDO.d) || UNDO.who !== whose())) keepUndo(null); return UNDO; }
  function canon(t) { return JSON.stringify(t, function (k, v) { return v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v).sort().reduce(function (o, z) { o[z] = v[z]; return o; }, {}) : v; }); }
  // the entries a change was about, with the purchases behind a sale
  function touched(D) { return D.reduce(function (a, d) { return a.concat(d[0], (JSON.parse(d[1] || d[2]).of || []).map(function (f) { return f[0]; })); }, []); }
  function undo() {
    var U = lastUndo(); if (!U) return; var u = {}, kept = 0; U.d.forEach(function (d) { u[d[0]] = d; }); keepUndo(null);
    var L = H.trades().slice(), have = {}, out = []; L.forEach(function (t) { have[t.id] = 1; var d = u[t.id]; if (!d) return out.push(t); if (!d[2] || canon(JSON.parse(d[2])) !== canon(t)) { kept++; return out.push(t); } if (d[1]) out.push(JSON.parse(d[1])); });
    // what was removed goes back to its old place: of two purchases with one date, the first in the list is the older one
    U.d.forEach(function (d) { if (have[d[0]]) return; if (d[1] && !d[2]) out.splice(Math.min(d[3], out.length), 0, JSON.parse(d[1])); else kept++; });
    ST.q = null; IDS = touched(U.d); H.save(out); render(); AT = AT && AT.bar ? AT : null; hideToast(); if (kept) toast(kept === U.d.length ? "Not undone. It has changed since." : "Undone, except " + plural(kept, "entry") + " that changed since"); else say("Undone: " + U.msg);
  }
  var OPS = {
    add: function (L, o) { var t = { id: o.id || uid(), i: o.n, side: "buy", q: o.q, p: o.p == null ? null : o.p, t: o.t || Date.now(), w: o.w || H.world() }; if (o.x) t.x = o.x; if (o.ask) t.ask = o.ask; L.push(t); return L; },
    // the number shown is what is left; what was sold from this purchase stays part of it
    edit: function (L, id, sold, o) { L.forEach(function (t) { if (t.id !== id) return; t.q = o.q + sold; t.p = o.p; t.t = o.t; if (o.x) t.x = o.x; else delete t.x; }); return L; },
    remove: function (L, id, sold) { return L.filter(function (t) { if (t.id !== id) return true; if (!sold) return false; t.q = sold; delete t.ask; return true; }); },
    // listing some of a purchase splits it, so the rest stays in Holding with its own cost and date
    list: function (L, lots, q, ask) { var by = {}, left = q; L.forEach(function (t) { by[t.id] = t; }); lots.forEach(function (l) { var t = by[l.tr.id], k = Math.min(left, l.q); if (!t || !(k > 0)) return; left -= k; if (k === l.q) { t.ask = ask; return; } t.q -= k; var c = JSON.parse(JSON.stringify(t)); c.id = uid(); c.q = k; c.ask = ask; L.push(c); }); return L; },
    unlist: function (L, ids) { L.forEach(function (t) { if (ids.indexOf(t.id) >= 0) delete t.ask; }); return L; },
    // oldest purchase first (take), written on the sale, so nothing bought or added later changes what this one cost
    sell: function (L, g, q, p, t) { var of = take(g.lots, q).map(function (f) { return [f[0].tr.id, f[1]]; }); var s = { id: uid(), i: g.n, side: "sell", q: q, p: p, t: t || Date.now(), w: H.world(), of: of }; if (g.x) s.x = g.x; L.push(s); return L; },
    // the cost of one purchase; for a sale with no purchase behind (some of) it, the purchase it came from is written down with it.
    // Its id comes from the sale, so two devices doing this for one sale make one purchase, not two
    cost: function (L, id, p) { L.forEach(function (t) { if (t.id === id) t.p = p; }); return L; },
    costOf: function (L, c, p) { var id = "c" + c.tr.id, n = c.tr.q - c.took, b = { id: id, i: c.tr.i, side: "buy", q: n, p: p, t: c.tr.t - 1, w: c.tr.w || H.world() }; if (c.tr.x) b.x = c.tr.x; while (L.some(function (t) { return t.id === id; })) b.id = id += "+"; L.forEach(function (t) { if (t.id === c.tr.id) t.of = c.from.map(function (f) { return [f[0].tr.id, f[1]]; }).concat([[id, n]]); }); L.push(b); return L; }
  };
  function take(lots, q) { var left = q, T = []; lots.forEach(function (l) { var k = Math.min(left, l.q); if (k > 0) { T.push([l, k]); left -= k; } }); return T; }
  // "9 with no cost, 2 at 9.8M": which purchases a sale takes, oldest first
  function fromText(T, q) {
    var P = [], n = 0; T.forEach(function (f) { var z = P[P.length - 1]; n += f[1]; if (z && z[0] === f[0].p) z[1] += f[1]; else P.push([f[0].p, f[1]]); }); if (q > n) P.push([undefined, q - n]);
    var one = P.length === 1, more = P.length > 3 ? P.slice(3).reduce(function (a, z) { return a + z[1]; }, 0) : 0;
    return (one ? "" : "Oldest first: ") + P.slice(0, 3).map(function (z) { return z[0] === undefined ? (one ? "not in your items" : num(z[1]) + " not in your items") : z[0] == null ? (one ? "" : num(z[1]) + " with no cost") : one ? "paid " + eachText(z[0], z[1]) + (z[1] > 1 ? " each" : "") : num(z[1]) + " at " + eachText(z[0], z[1]); }).join(", ") + (more ? " and " + num(more) + " more" : "");
  }
  function gainFrom(T, ask, fee) { return T.reduce(function (s, f) { return s + (f[0].p == null ? 0 : (ask * (1 - fee) - f[0].p) * f[1]); }, 0); }
  function knownIn(T) { return T.reduce(function (s, f) { return s + (f[0].p != null ? f[1] : 0); }, 0); }
  // says how many there are now when some were already held: the new ones join that row
  function add(o) {
    var k = xkey(o.x), had = 0; groups().hold.forEach(function (g) { if (g.n === o.n && (!isEq(o.n) || (o.x && xkey(g.x) === k))) had += g.q; }); ST.tab = "hold";
    change(named(o.n, o.q) + " added" + (had ? ". You have " + num(had + o.q) + " now" : ""), function (L) { return OPS.add(L, o); });
  }
  function groups() {
    var led = H.ledger(), hold = {}, list = {}, G = { hold: [], list: [], sold: [], led: led };
    led.lots.forEach(function (l) { if (!(l.q > 0)) return; var tr = l.tr, on = tr.ask > 0, m = on ? list : hold, k = (on ? "l|" + tr.ask + "|" : "h|") + l.i + "|" + xkey(tr.x) + (isEq(l.i) && !tr.x ? "|" + tr.id : ""), g = m[k]; if (!g) G[on ? "list" : "hold"].push(g = m[k] = { k: k, st: on ? "list" : "hold", n: l.i, x: tr.x || null, ask: tr.ask || null, lots: [], q: 0 }); g.lots.push(l); g.q += l.q; });
    G.hold.concat(G.list).forEach(function (g) { g.p = H.price(g.n, g.x); g.v = g.p && g.p.typ ? g.p.typ * g.q : null; });
    G.sold = led.closed.map(function (c) { return { k: "s|" + c.tr.id, st: "sold", n: c.tr.i, x: c.tr.x || (c.from.length === 1 && c.from[0][0].tr.x) || null, q: c.tr.q, c: c, tr: c.tr }; }).sort(function (a, b) { return b.tr.t - a.tr.t; });
    var by = function (f) { return function (a, b) { var x = f(a), y = f(b); return (y == null ? -1 : y) - (x == null ? -1 : x) || (a.n < b.n ? -1 : a.n > b.n ? 1 : a.k < b.k ? -1 : 1); }; };
    G.hold.sort(by(function (g) { return g.v; })); G.list.sort(by(function (g) { return g.ask * g.q; })); return G;
  }
  function totals(G) {
    var t = { v: 0, un: 0, stats: 0, cost: 0, gain: 0, known: 0, gk: 0, q: 0, few: 0, quick: 0, pat: 0, real: 0, rk: 0, rn: G.sold.length, ask: 0 }, f = 1 - G.led.fee;
    G.hold.concat(G.list).forEach(function (g) {
      if (g.v == null) { t.un++; if (bare(g)) t.stats++; } else { t.v += g.v; t.quick += g.p.quick != null ? g.p.quick * g.q : g.v; t.pat += (g.p.pat || g.p.typ) * g.q; if (g.p.basis === "asking") t.ask++; if (g.p.quick == null || !g.p.pat) t.few++; }
      g.lots.forEach(function (l) { t.q += l.q; if (l.p == null) return; t.known += l.q; t.cost += l.p * l.q; if (g.v != null) { t.gk += l.q; t.gain += (g.p.typ * f - l.p) * l.q; } });
    });
    G.sold.forEach(function (s) { if (s.c.matched) { t.rk++; t.real += s.c.pl; } }); return t;
  }
  var feeWord = function (G) { return G.led.fee ? "after your " + Math.round(G.led.fee * 1000) / 10 + "% fee" : "before fees"; };

  /* ---------- the value line ---------- */
  // One note a day in this browser (fm-worth): the day, the total, and how much of the change since the note before came from
  // prices (dp), from items added, sold or removed (di), from items that got or lost a price (dn), and how much of di went out
  // (do). Today's note is worked out again from the last day's (prev) after every change, so a slip that was undone leaves
  // no trace, and buying is never a gain.
  function book() { var b = H.get("fm-worth", null); return b && b.v === 1 ? b : { v: 1 }; }
  function step(last, now) {
    var o = { dp: 0, di: 0, dn: 0, out: 0 }, ks = {}, at = {}, fix = {}; Object.keys(last).concat(Object.keys(now)).forEach(function (k) { ks[k] = 1; });
    // the same piece under other stats was put right, not sold and bought: that is neither in nor out
    Object.keys(last).forEach(function (k) { var c = last[k][2]; if (c) Object.keys(c).forEach(function (id) { at[id] = k; }); });
    Object.keys(now).forEach(function (k) { var c = now[k][2]; if (c) Object.keys(c).forEach(function (id) { var a = at[id], m; if (!a || a === k) return; m = Math.min(c[id], last[a][2][id]); fix[a] = (fix[a] || 0) + m; fix[k] = (fix[k] || 0) + m; o.dn += m * (now[k][0] - last[a][0]); }); });
    Object.keys(ks).forEach(function (k) {
      var a = last[k] || [0, 0], b = now[k] || [0, 0], p0 = a[0], p1 = b[0], q0 = a[1], q1 = b[1], f = fix[k] || 0; if (f) { if (last[k]) q0 = Math.max(0, q0 - f); if (now[k]) q1 = Math.max(0, q1 - f); } var m = Math.min(q0, q1);
      if (q0 && q1 && (!p0 || !p1)) { o.dn += q1 * p1 - q0 * p0; return; }
      o.dp += m * (p1 - p0); o.di += (q1 - q0) * (q1 > q0 ? p1 : p0); if (q1 < q0) o.out += (q1 - q0) * p0;
    }); return o;
  }
  // a day of the line in whole mesos: what is left after rounding goes to the price change, so a day before plus its moves is
  // that day to the meso, and so is any stretch of days
  function point(day, v, s, before) { var R = Math.round, e = [day, R(v), 0, R(s.di), R(s.dn), R(s.out)]; e[2] = before == null ? R(s.dp) : e[1] - before - e[3] - e[4]; return e; }
  function note(G) {
    if (!H.ready()) return; G = G || groups(); var all = G.hold.concat(G.list), b = book(), w = H.world(), W = b[w], none = !all.length && !G.sold.length; if (none && !W) return;
    var today = H.day(Date.now()), now = {}, v = 0;
    all.forEach(function (g) { var k = g.n + "|" + (g.x ? xkey(g.x) : ""), e = now[k] || (now[k] = isEq(g.n) ? [0, 0, {}] : [0, 0]); e[0] = g.v == null ? 0 : g.p.typ; e[1] += g.q; if (e[2]) g.lots.forEach(function (l) { e[2][l.tr.id] = l.q; }); if (g.v != null) v += g.v; });
    var sig = JSON.stringify(now), e = W && W.d[W.d.length - 1]; if (NOTED === w + today + sig && e && e[0] === today) return; NOTED = w + today + sig;
    // all of the first day the line is worked out again from the list, days before included: what is undone was never there
    if (!W || W.on === today) { if (none) { delete b[w]; H.put("fm-worth", b); return; } W = past(G); W = b[w] = { on: today, d: W.d, prev: null, last: W.end }; e = W.d[W.d.length - 1]; }
    if (!e || e[0] !== today) { W.prev = W.last; W.d.push(e = [today]); }
    var y = W.d[W.d.length - 2]; W.d[W.d.length - 1] = point(today, v, step(W.prev || {}, now), y ? y[1] : null); W.last = now; H.put("fm-worth", b);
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
      if (!ok) { prev = null; out = []; return; } if (!any && !out.length) return; out.push(point(d, v, step(prev || {}, now), out.length ? out[out.length - 1][1] : null)); prev = now;
    }); return { d: out, end: prev };
  }
  function series(days) { var W = book()[H.world()], d = W ? W.d : []; if (!days) return d; var from = H.day(Date.now() - days * DAY); var k = 0; while (k < d.length && d[k][0] < from) k++; if (k && (k === d.length || d[k][0] > from)) k--; return d.slice(k); }
  // what moved the line: prices, items that came in (a), items that went out (o), items whose price or stats were filled in (n)
  function moves(days) { var o = { p: 0, a: 0, o: 0, n: 0 }; series(days).forEach(function (e, k) { if (!k) return; o.p += e[2]; o.a += e[3] - (e[5] || 0); o.o += e[5] || 0; o.n += e[4] || 0; }); return o; }
  function chart(el, days, h) {
    var s = series(days), W = Math.max(280, el.clientWidth || 600), HH = h, L = 46, B = 22, T = 8;
    if (s.length < 2) { el.innerHTML = '<p class="mut line0">' + (s.length ? "The line starts tomorrow, with today's value as its first point." : "The line starts with your first priced item.") + "</p>"; return; }
    var mx = Math.max.apply(0, s.map(function (p) { return p[1]; })) || 1, st = Math.pow(10, Math.floor(Math.log(mx) / Math.LN10 + 1e-9)), stp = [0.2, 0.25, 0.5, 1, 2, 2.5, 5].map(function (k) { return k * st; }).filter(function (k) { return mx / k <= (h < 130 ? 2.1 : 3.6); })[0], top = Math.ceil(mx / stp - 1e-9) * stp, t0 = dayMs(s[0][0]), t1 = dayMs(s[s.length - 1][0]), e = s.length - 1;
    var X = function (i) { return L + (W - L - 8) * (dayMs(s[i][0]) - t0) / (t1 - t0); }, Y = function (v) { return T + (HH - T - B) * (1 - v / top); }, g = "", i;
    for (i = 0; i * stp <= top + 1; i++) g += '<line x1="' + L + '" x2="' + W + '" y1="' + Y(i * stp) + '" y2="' + Y(i * stp) + '" class="m-gl"/><text x="' + (L - 8) + '" y="' + (Y(i * stp) + 4) + '" text-anchor="end">' + (i ? H.short(i * stp) : "0") + "</text>";
    var xy = function (f) { return s.map(function (p, j) { return X(j).toFixed(1) + "," + Y(f(p, j)).toFixed(1); }).join(" "); }, pts = xy(function (p) { return p[1]; }), run = 0;
    var flat = s.map(function (p, j) { run = j ? run + p[3] + (p[4] || 0) : p[1]; return Math.max(0, run); }), moved = Math.abs(s[e][1] - flat[e]) > 0.5;   // the same items at the prices they came in at
    // days nobody looked have no point: then the days that have one are marked, so a straight stretch is not taken for a flat market
    var GAP = s.length < 40 && s.some(function (p, j) { return j && dayMs(p[0]) - dayMs(s[j - 1][0]) > 1.5 * DAY; }) ? s.map(function (p, j) { return '<circle class="m-pt" cx="' + X(j).toFixed(1) + '" cy="' + Y(p[1]).toFixed(1) + '" r="2.6"/>'; }).join("") : "";
    el.innerHTML = '<div class="ch"><svg viewBox="0 0 ' + W + " " + HH + '" role="img" aria-label="What your items were worth, from ' + money(s[0][1]) + " on " + dayText(t0) + " to " + money(s[e][1]) + " on " + dayText(t1) + (moved ? ". Without price changes it would be " + money(flat[e]) : "") + '">' + '<defs><linearGradient id="mi-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0"/><stop offset="1"/></linearGradient></defs>' + g + '<text x="' + L + '" y="' + (HH - 5) + '">' + dayText(t0) + '</text><text x="' + (W - 2) + '" y="' + (HH - 5) + '" text-anchor="end">' + dayText(t1) + '</text><polygon points="' + L + "," + Y(0) + " " + pts + " " + X(e) + "," + Y(0) + '"/>' + GAP + (moved ? '<polyline class="m-flat" points="' + xy(function (p, j) { return flat[j]; }) + '"/>' : "") + '<polyline points="' + pts + '"/><line class="cx" y1="' + T + '" y2="' + (HH - B) + '" opacity="0"/><circle cx="' + X(e) + '" cy="' + Y(s[e][1]) + '" r="4.5"/></svg><div class="m-tip" hidden></div></div>' + (moved ? '<div class="m-key sm mut"><span><i></i>Worth</span><span><i class="f"></i>If prices had not changed</span></div>' : "");
    var box = $(".ch", el), tip = $(".m-tip", el), cx = $(".cx", el), dot = $("circle:not(.m-pt)", el);
    var now = e; function at(ev) { var r = box.getBoundingClientRect(), x = (ev.clientX - r.left) * W / r.width, j = 0; s.forEach(function (_, k) { if (Math.abs(X(k) - x) < Math.abs(X(j) - x)) j = k; }); show(j); }
    function show(j) { now = j; var r = box.getBoundingClientRect(), p = s[j]; tip.hidden = false; tip.innerHTML = "<b>" + money(p[1]) + "</b> · " + dayText(dayMs(p[0])) + (j ? "<br>Prices " + money(p[2], 1) + (p[3] - (p[5] || 0) ? " · Added " + money(p[3] - (p[5] || 0), 1) : "") + (p[5] ? " · Gone " + money(p[5], 1) : "") + (p[4] ? "<br>Newly priced " + money(p[4], 1) : "") : ""); tip.style.left = Math.max(80, Math.min(r.width - 80, X(j) * r.width / W)) + "px"; cx.setAttribute("x1", X(j)); cx.setAttribute("x2", X(j)); cx.setAttribute("opacity", ".5"); dot.setAttribute("cx", X(j)); dot.setAttribute("cy", Y(p[1])); }
    function off() { now = e; tip.hidden = true; cx.setAttribute("opacity", "0"); dot.setAttribute("cx", X(e)); dot.setAttribute("cy", Y(s[e][1])); }
    box.addEventListener("pointermove", at); box.addEventListener("pointerdown", at); box.addEventListener("pointerleave", off);
    box.tabIndex = 0; box.setAttribute("role", "group"); box.setAttribute("aria-label", "Value line. Left and right arrow keys go day by day"); tip.setAttribute("aria-live", "polite"); box.onblur = off;
    box.onkeydown = function (ev) { var d = ev.key === "ArrowLeft" ? -1 : ev.key === "ArrowRight" ? 1 : 0; if (!d) return; ev.preventDefault(); show(tip.hidden ? now : Math.max(0, Math.min(e, now + d))); };
  }

  /* ---------- where the keyboard is ---------- */
  // The page is written afresh after every change, which used to throw the keyboard, and a screen reader, back to the top.
  // A control is remembered by what it is, and the same one gets the focus again. When it is gone (its item was sold, the
  // question was answered) the row of the item that changed gets it, else the row that took its place, else the tab above.
  // The typing bar only gets it back from someone at a keyboard: on a phone it would push the keys up over the page.
  var AT = null, IDS = [], KEYS = false, MARKS = ["data-k", "data-act", "data-tab", "data-rng", "data-w", "data-px", "data-do", "data-edit", "data-cost", "data-esale", "data-st"];
  document.addEventListener("keydown", function () { KEYS = true; }, true); document.addEventListener("pointerdown", function () { KEYS = false; }, true);
  function rowsK() { return $$(".row[data-k],.m-slot[data-k]", ROOT); }
  function markOf(e) {
    if (!e || !ROOT || e === ROOT || !ROOT.contains(e)) return null; if (e.closest(".bar")) return { bar: 1 };
    var b = e.closest("button,input,select,summary,a,[tabindex]"); if (!b || b === ROOT) return null;
    var side = b.closest("#mi-side"), a = MARKS.filter(function (n) { return b.hasAttribute(n); })[0], d = b.tagName === "SUMMARY" && b.parentNode, item = side ? side.getAttribute("data-item") : b.getAttribute("data-k");
    return { item: item, side: !!side, at: item ? rowsK().map(function (r) { return r.dataset.k; }).indexOf(item) : -1, sel: b.id ? "#" + b.id : a ? "[" + a + "=" + JSON.stringify(b.getAttribute(a)) + "]" : d ? "." + d.className.split(" ").pop() + ">summary" : b.className ? "." + b.className.split(" ")[0] : b.tagName };
  }
  function listen() {
    if (ROOT.fmAt) return; ROOT.fmAt = 1; ["focusin", "click"].forEach(function (ev) { ROOT.addEventListener(ev, function (e) { AT = markOf(e.target) || AT; }, true); });
    // Escape in the item beside the list goes back to its row
    ROOT.addEventListener("keydown", function (e) { var s = e.key === "Escape" && e.target.closest("#mi-side"); if (s) refocus({ item: s.getAttribute("data-item"), at: -1 }); });
  }
  function seen(e) { return e && !e.disabled && e.getClientRects().length ? e : null; }
  function refocus(m) {
    if (!ROOT || !H.on()) return; var side = $("#mi-side", ROOT), box = m && m.side ? (side && side.getAttribute("data-item") === m.item ? side : null) : ROOT, rows = rowsK(), G, k, e = null;
    if (m && m.bar) e = KEYS && $("#mi-q", ROOT); else if (m && m.sel && box) e = seen($(m.sel, box));
    if (!e && m && m.item) e = rows.filter(function (r) { return r.dataset.k === m.item; })[0];
    if (!e && IDS.length) { G = groups(); k = G.hold.concat(G.list, G.sold).filter(function (g) { return (g.lots || []).map(function (l) { return l.tr.id; }).concat(g.st === "sold" ? g.tr.id : []).some(function (id) { return IDS.indexOf(id) >= 0; }); }).map(function (g) { return g.k; }); e = rows.filter(function (r) { return k.indexOf(r.dataset.k) >= 0; })[0]; }
    if (!e && m && m.at >= 0) e = rows[Math.min(m.at, rows.length - 1)];
    e = e || $('[data-tab][aria-selected="true"]', ROOT) || (KEYS ? $("#mi-q", ROOT) : $("h1", ROOT)); if (!e) return;
    e.focus({ preventScroll: true }); if (KEYS && e.scrollIntoView) e.scrollIntoView({ block: "nearest" });
  }
  // the focus went with what was closed or taken away
  function lost() { var a = document.activeElement; return !a || a === document.body; }

  /* ---------- the page ---------- */
  var BAR = '<form class="bar" autocomplete="off"><div class="barin"><input type="search" id="mi-q" placeholder="Add items: 11 steely, 2 tobi" aria-label="Add items. Type how many first, for example 11 steely. Put a comma between items to add several" enterkeyhint="done" autocapitalize="off" spellcheck="false"><div class="m-sugg res" id="mi-sugg" hidden></div></div><button type="submit" class="btn pri">Add</button></form>';
  function render() { cancelAnimationFrame(DRAW); DRAW = 0; if (!ROOT || !H.on()) return; draw(); }
  function changed() { if (!ROOT || !H.on() || DRAW) return; DRAW = requestAnimationFrame(function () { DRAW = 0; if (H.on()) draw(); }); }
  function draw() {
    if (!REF) refs().then(changed);
    var keep = $("#mi-q", ROOT), typed = keep ? keep.value : "", had = keep && document.activeElement === keep, foc = had ? null : markOf(document.activeElement), ready = H.ready();
    if (ready && adopt()) return;
    var G = groups(), t = totals(G), any = G.hold.length + G.list.length + G.sold.length; if (ready) note(G);
    var g = G[ST.tab], wide = innerWidth > 1000, small = innerWidth < 700, graph = !!(any && ready && ST.graph !== "off"), cur = ST.sel && find(G, ST.sel); if (!cur) ST.sel = null; if (wide && !cur && g.length) cur = g[0];
    var rg = graph ? rngs() : "", pf = profits(G, t);   // on a phone the list comes before the profit, so what is owned is on the first screen
    ROOT.innerHTML = '<div class="m-top"><h1 tabindex="-1">My Items</h1>' + BAR + "</div>" + notices(G) + '<div class="grid' + (any ? "" : " one") + '"><div class="col">' + (any ? '<section class="m-card" aria-label="What your items are worth"><div class="m-hero' + (graph ? "" : " nog") + (rg.indexOf('data-rng="90"') > 0 ? " r4" : "") + '"><div class="hv"><span class="mut">Worth about</span><div class="m-big" id="mi-worth">' + (ready || t.v ? money(Math.round(t.v)) || "0" : "…") + '</div></div><div class="m-gt">' + (graph ? rg : spark()) + graphBtn(graph) + "</div>" + (graph ? '<div id="mi-ch"></div>' + movesBox() : "") + "</div>" + (small ? "" : pf) + unpriced(t) + "</section>" : "") +
      '<section class="m-card" aria-label="Your items">' + (any ? '<div class="tabs2">' + tabs(G) + (!small && ST.tab === "hold" && g.length > 3 ? viewBtn() : "") + (G.hold.length + G.list.length ? '<button type="button" class="btn vs" data-act="sale">' + (small ? "I sold…" : "Record a sale") + "</button>" : "") + "</div>" : "") + (ST.tab === "sold" && t.rk ? '<div class="sm mut colh">Profit ' + feeWord(G) + "</div>" : "") + (g.length ? items(g, cur) : none(any)) + foot(small && any && g.length > 3) + "</section>" + (small && pf ? '<section class="m-card m-pf" aria-label="Your profit">' + pf + "</section>" : "") + more(G, t) + watchBox() + "</div>" + (any && wide ? '<aside class="m-card m-panel" id="mi-side" aria-label="The item you picked"' + (cur ? ' data-item="' + esc(cur.k) + '"' : "") + ">" + (cur ? detail(cur, G) : '<p class="mut">Pick an item to see what to ask for it.</p>') + "</aside>" : "") + "</div>";
    ROOT.setAttribute("data-ready", ready ? "1" : "0");
    if ($("#mi-ch", ROOT)) chart($("#mi-ch", ROOT), ST.rng, innerHeight < 480 ? 92 : small ? innerHeight < 700 ? 72 : 92 : 156);
    icons(ROOT); wire(G); if (wide && cur) wireDetail($("#mi-side", ROOT), cur);
    var q = $("#mi-q", ROOT); if (typed) { q.value = typed; if (had) suggest(); } if (had) q.focus({ preventScroll: true });
    if (foc) refocus(foc);
    var wb = $("#mi-watch", ROOT); if (wb && wb.open) H.watch($("#mi-watchin", ROOT));
  }
  function foot(view) {
    var U = lastUndo(), h = (U ? '<button type="button" class="link" data-act="undo" aria-label="Undo last change: ' + esc(U.msg) + '">Undo last change</button>' : "") + (ST.tab === "hold" ? '<button type="button" class="link m-game" data-act="game">Add items you hovered in the game</button>' + (view ? '<button type="button" class="link" data-act="view">' + (ST.view === "grid" ? "Show as a list" : "Show as a grid") + "</button>" : "") : "");
    return h ? '<div class="m-foot">' + h + "</div>" : "";
  }
  function rngs() { var d = series(0); if (d.length < 2) return ""; var span = (Date.now() - dayMs(d[0][0])) / DAY, r = [[7, "7D", "7D, 7 days"], [30, "30D", "30D, 30 days"], [90, "90D", "90D, 90 days"], [0, "All", "All of it"]].filter(function (x) { return !x[0] || span > x[0] || x[0] === 7; }); if (span <= 7) return ""; if (!r.some(function (x) { return x[0] === ST.rng; })) ST.rng = 0; return '<div class="m-rng" role="group" aria-label="Period">' + r.map(function (x) { return '<button type="button" data-rng="' + x[0] + '" aria-label="' + x[2] + '" aria-pressed="' + (ST.rng === x[0]) + '">' + x[1] + "</button>"; }).join("") + "</div>"; }
  function graphBtn(on) { return '<button type="button" class="btn m-gb" data-act="graph" aria-expanded="' + on + '" aria-label="' + (on ? "Hide" : "Show") + ' graph"><span class="gw">' + (on ? "Hide graph" : "Graph") + '</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (on ? "M6 15l6-6 6 6" : "M4 17l5-6 4 3 7-8") + '"/></svg></button>'; }
  function spark() { var s = series(ST.rng), mx = Math.max.apply(0, s.map(function (p) { return p[1]; })) || 1; if (s.length < 2) return ""; var t0 = dayMs(s[0][0]), t1 = dayMs(s[s.length - 1][0]); return '<svg class="m-spark" viewBox="0 0 120 34" aria-hidden="true"><polyline points="' + s.map(function (p) { return (2 + 116 * (dayMs(p[0]) - t0) / (t1 - t0)).toFixed(1) + "," + (31 - 28 * p[1] / mx).toFixed(1); }).join(" ") + '"/></svg>'; }
  // why the line moved. Items that came in are not a gain and items that left are not a loss, so only prices are coloured
  function movesBox() { var S = series(ST.rng), small = innerWidth < 700; if (S.length < 2) return ""; var m = moves(ST.rng), T = S[S.length - 1][1], c = function (a, b, id) { return '<div><span class="sm mut">' + a + '</span><span id="' + id + '">' + b + "</span></div>"; }; return '<div class="mv' + (m.n ? " m4" : "") + '">' + (small ? "" : c("Worth on " + dayText(dayMs(S[0][0])), "<b>" + part(S[0][1], T) + "</b>", "mi-m0")) + c("Price changes", signed(m.p, T), "mi-mp") + c(small ? "Added" : "Items added", "<b>" + part(m.a, T, 1) + "</b>", "mi-ma") + c(small ? "Sold, removed" : "Sold or removed", "<b>" + part(m.o, T, 1) + "</b>", "mi-mo") + (m.n ? c("Newly priced", "<b>" + part(m.n, T, 1) + "</b>", "mi-mn") : "") + "</div>"; }
  // profit already made and profit there would be are never one number: the second is an estimate and says so
  function profits(G, t) {
    var none = "<b>–</b>", w = feeWord(G), nq = G.hold.concat(G.list).reduce(function (a, g) { return a + g.lots.reduce(function (b, l) { return b + (l.p == null ? l.q : 0); }, 0); }, 0), ns = G.sold.reduce(function (a, z) { return a + z.q - z.c.matched; }, 0), c = function (a, id, v, z) { return '<div><span class="sm mut">' + a + '</span><span id="' + id + '">' + v + '</span><span class="sm mut m-su">' + z + "</span></div>"; };
    if (!t.rk && !t.gk) return "";   // nothing sold and no cost given: no row of dashes
    return '<div class="stats2">' + c("Profit made", "mi-profit", t.rk ? signed(t.real) : none, t.rk ? plural(t.rk, "sale") + ", " + w : G.sold.length ? "no sale with a cost yet" : "no sales yet") + c("Profit if sold now", "mi-unreal", t.gk ? signed(t.gain) : none, t.gk ? "estimate, " + w : G.hold.length + G.list.length ? "no cost set" : "nothing held") + "</div>" +
      (nq || ns ? '<button type="button" class="m-note m-soft" id="mi-nc" data-act="nocost"><span>Not in the profit: ' + [ns ? num(ns) + " sold" : "", nq ? num(nq) + " held" : ""].filter(Boolean).join(" and ") + " with no cost</span></button>" : "");
  }
  function unpriced(t) { if (!t.un || !H.ready()) return ""; var o = t.un - t.stats; return '<button type="button" class="m-note" id="mi-un" data-act="unpriced"><span>' + [t.stats ? plural(t.stats, "item") + (t.stats === 1 ? " needs" : " need") + " stats" : "", o ? (t.stats ? num(o) : plural(o, "item")) + (o === 1 ? " has" : " have") + " no price yet" : ""].filter(Boolean).join(", ") + ". Not in the total.</span></button>"; }
  function more(G, t) {
    if (!G.hold.length && !G.list.length) return ""; var r = function (a, b) { return '<div class="lot"><span>' + a + "</span><b>" + b + "</b></div>"; }, m = moves(ST.rng), S = series(ST.rng), full = function (v, sign) { v = Math.round(v); return (v < 0 ? "\u2212" : sign && v > 0 ? "+" : "") + num(Math.abs(v)); };
    return '<details class="m-card m-more"' + (ST.more ? " open" : "") + '><summary>All the numbers</summary><div>' + r("If all sold at Quick prices", full(t.quick)) + r("If all sold at Typical prices", full(t.v)) + r("If all sold at Patient prices", full(t.pat)) + (t.known ? r("Paid for " + (t.known < t.q ? "the " + num(t.known) + " with a cost" : "all of it"), full(t.cost)) : r("Paid", '<span class="mut">no costs set</span>')) + (S.length > 1 ? '<h2 class="lab">From ' + dayText(dayMs(S[0][0])) + " to " + dayText(dayMs(S[S.length - 1][0])) + "</h2>" + r("Worth on " + dayText(dayMs(S[0][0])), full(S[0][1])) + r("Price changes", full(m.p, 1)) + r("Items added", full(m.a, 1)) + r("Items sold or removed", full(m.o, 1)) + (m.n ? r("Prices or stats filled in", full(m.n, 1)) : "") + r("Worth on " + dayText(dayMs(S[S.length - 1][0])), full(S[S.length - 1][1])) : "") + '<h2 class="lab">About the graph</h2><p class="sm mut" id="mi-about">It gets one point for each day you open Club FM in this browser. After days away, a straight line joins the two visits, and what changed in between counts on the day you are back. Something bought and sold on the same day counts as neither.</p><p class="sm mut">Each phone or computer draws its own graph, starting up to 7 days back. Your items, sales and profits are the same wherever you sign in.</p><p class="sm mut">' + (t.ask ? " " + plural(t.ask, "price") + (t.ask === 1 ? " comes" : " come") + " from asking prices, because no recent sale was seen." : "") + (t.few ? " An item with too few sales for a Quick or Patient price counts at Typical." : "") + '</p><div class="two"><label class="feel">Sale fee, % <input type="text" inputmode="decimal" id="mi-fee" value="' + (G.led.fee ? Math.round(G.led.fee * 1000) / 10 : "") + '" placeholder="none"></label><button type="button" class="btn m-sml" data-act="csv">Export CSV</button></div></div></details>';
  }
  function tabs(G) { return '<div class="m-seg" role="tablist" aria-label="Your items">' + [["hold", "Holding"], ["list", "Listed"], ["sold", "Sold"]].map(function (t) { return '<button type="button" role="tab" data-tab="' + t[0] + '" aria-selected="' + (ST.tab === t[0]) + '">' + t[1] + " <small>" + num(G[t[0]].length) + "</small></button>"; }).join("") + "</div>"; }
  function viewBtn() { var gr = ST.view === "grid"; return '<button type="button" class="btn vw" data-act="view" aria-label="' + (gr ? "Show as a list" : "Show as a grid") + '" title="' + (gr ? "List" : "Grid") + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (gr ? "M4 6h16M4 12h16M4 18h16" : "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z") + '"/></svg></button>'; }
  function items(g, cur) { var max = ST.all[ST.tab] ? g.length : 100, L = g.slice(0, max), k = cur && cur.k; return (ST.view === "grid" && ST.tab === "hold" ? '<div class="bag">' + L.map(function (r) { return slot(r, k); }).join("") + "</div>" : L.map(function (r) { return row(r, k); }).join("")) + (g.length > max ? '<button type="button" class="btn moreb" data-act="all">Show all ' + num(g.length) + "</button>" : ""); }
  function row(g, k) {
    var v, w = qtyText(g.n, g.q), s = [statText(g.n, g.x), w && '<b class="m-qty">' + w + "</b>"].filter(Boolean).join(" · ");
    if (g.st === "hold") { v = g.v == null ? '<span class="mut sm">' + (bare(g) ? "Add stats" : H.ready() ? "No price yet" : "…") + "</span>" : "<b>" + money(g.v) + "</b>" + trend(g.p); if (g.v != null && g.q > 1) s += " at " + eachText(g.p.typ, g.q); }
    else if (g.st === "list") { v = "<b>" + money(g.ask * g.q) + "</b>" + rank(g); if (g.q > 1) s += " at " + eachText(g.ask, g.q); }
    else { var c = g.c; s = [s + (g.q > 1 ? " at " + eachText(g.tr.p, g.q) : ""), dayText(g.tr.t)].filter(Boolean).join(" · "); v = "<b>" + money(g.tr.p * g.q) + "</b>" + (c.matched ? '<span class="sm ' + (c.pl >= 0 ? "up" : "down") + '">' + money(c.pl, 1) + (c.matched < g.q ? '<span class="mut"> on ' + num(c.matched) + " of " + num(g.q) + "</span>" : "") + "</span>" : '<span class="sm mut">cost not set</span>'); }
    return '<button type="button" class="row' + (g.k === k ? " m-sel" : "") + '" data-k="' + esc(g.k) + '">' + icon(g.n) + '<span class="n"><b>' + esc(H.show(g.n)) + '</b><span class="sm mut">' + s + '</span></span><span class="v">' + v + "</span></button>";
  }
  function slot(g, k) { var x = g.x ? statText(g.n, g.x, 1).split(" · ")[0] : ""; return '<button type="button" class="m-slot' + (g.k === k ? " m-sel" : "") + '" data-k="' + esc(g.k) + '"><span class="m-vh">' + esc(named(g.n, g.q) + (g.x ? ", " + statText(g.n, g.x, 1) : "") + ", " + (g.v == null ? "no price yet" : money(g.v))) + "</span>" + (g.q > 1 ? '<span class="q" aria-hidden="true">' + num(g.q) + "</span>" : "") + icon(g.n) + (x ? '<span class="sm mut" aria-hidden="true">' + esc(x) + "</span>" : "") + '<b aria-hidden="true">' + (g.v == null ? '<span class="mut">–</span>' : money(g.v)) + "</b></button>"; }
  // how the item's price moved, over the longest stretch the board can compare: 7 days, else 3, else 24 hours. The stretch is always said
  function trend(p) { var c = p && p.chg; if (!c || Math.abs(c[1]) < 0.01) return ""; var pc = Math.round(Math.abs(c[1]) * 100) + "%"; return '<span class="m-vh">' + (c[1] > 0 ? "up " : "down ") + pc + " in " + (c[0] === 1 ? "24 hours" : c[0] + " days") + '</span><span aria-hidden="true" class="sm ' + (c[1] > 0 ? "up" : "down") + '" title="Its price now against ' + (c[0] === 1 ? "a day" : c[0] + " days") + ' ago">' + (c[1] > 0 ? "▲" : "▼") + " " + pc + '<span class="mut"> ' + (c[0] === 1 ? "24h" : c[0] + "d") + "</span></span>"; }
  function rank(g) { if (!g.p || !g.p.low.length) return H.ready() ? '<span class="sm mut">no other shop seen</span>' : ""; var b = g.p.low.filter(function (z) { return z.u < g.ask; }).length; return '<span class="sm mut">' + (b ? num(b) + (b === 1 ? " shop" : " shops") + " cheaper" : "cheapest now") + "</span>"; }
  function none(any) { return '<div class="m-empty"><h2>' + (ST.tab === "list" ? "Nothing listed" : ST.tab === "sold" ? "No sales yet" : any ? "Nothing in Holding" : "What's in your bag?") + "</h2>" + (ST.tab === "hold" ? '<p class="mut">Type it above with how many you have, like <b class="nw">11 steely</b>. Several at once works too: <b class="blk">11 steely, 5 gfa 60, 300 power elixir</b></p>' : ST.tab === "list" ? '<p class="mut">Pick an item in Holding and choose what to ask.</p>' : "") + "</div>"; }
  function watchBox() { return '<details class="m-card m-watch" id="mi-watch"' + (ST.watch ? " open" : "") + '><summary>Watchlist and price alerts</summary><div id="mi-watchin"></div></details>'; }

  /* ---------- things that need the player's word ---------- */
  function asideId(e) { var o = e.mine || e.theirs || {}; return [e.k, e.at || 0, JSON.stringify(e.mine || null).length, JSON.stringify(e.theirs || null).length, o.id || o.i || ""].join("|"); }
  // the entry in the list that a set-aside one is about, if it is still there
  function asideNow(e) { var o = e.mine || e.theirs, id = e.k === "fm-sell" ? fromSell(o).id : o.id; return H.trades().filter(function (t) { return t.id === id; })[0] || null; }
  // removed here but changed elsewhere (mine is null), or lowered the same way on two devices (mine.was): only a question while the entry is still there
  function aside() { var done = H.get("fm-sync-left-done", []) || []; return (H.get("fm-sync-left", []) || []).filter(function (e) { return e && (e.mine || e.theirs) && (e.k === "fm-trades" || e.k === "fm-sell") && done.indexOf(asideId(e)) < 0 && ((e.mine && !twice(e)) || asideNow(e)); }); }
  function twice(e) { return !!(e.mine && e.theirs && e.mine.was > 0 && e.mine.q === e.theirs.q); }
  // the account did not take the last save: what that means, and the one thing to do about it
  var UNSAVED = { late: ["Your last change isn't in your account yet. It is kept in this browser.", "again", "Try again"], big: ["Your list is too long for your account to save. New changes are only in this browser.", "csv", "Export CSV"],
    full: ["This browser has no room left, so changes don't reach your account."], out: ["You were signed out. Your last change is only in this browser.", "reload", "Reload"], other: ["Someone else signed in on this browser.", "reload", "Reload"] }, UNS = "";
  function unsaved() { var k = H.unsaved(), u = UNSAVED[k]; if (k !== UNS) { UNS = k; if (u) say(u[0]); } return u ? '<div class="m-ask" id="mi-unsaved"><span>' + u[0] + "</span>" + (u[1] ? '<button type="button" class="btn m-sml" data-act="' + u[1] + '">' + u[2] + "</button>" : "") + "</div>" : ""; }
  function notices(G) {
    var h = "", a = aside(), nw = H.trades().filter(function (t) { return !t.w; }), dup = pending(), r = H.room(); if (r) h += '<div class="m-ask" role="alert"><span>' + esc(r) + "</span></div>"; h += unsaved();
    if (a.length) h += '<div class="m-ask"><span>' + plural(a.length, "entry") + " from this device didn't match your account, so " + (a.length === 1 ? "it was" : "they were") + ' set aside.</span><button type="button" class="btn m-sml" data-act="aside">Look</button></div>'.replace("entrys", "entries");
    if (nw.length && H.ready()) h += '<div class="m-ask"><span>Which world ' + (nw.length === 1 ? "is your older entry" : "are your " + num(nw.length) + " older entries") + ' from?</span><span class="two"><button type="button" class="btn m-sml" data-w="Windia">Windia</button><button type="button" class="btn m-sml" data-w="Zenith">Zenith</button></span></div>';
    if (dup.length && H.ready()) h += '<div class="m-ask"><span>' + plural(dup.length, "item") + " on your old sell list " + (dup.length === 1 ? "is" : "are") + ' already here.</span><button type="button" class="btn m-sml" data-act="dup">Look</button></div>';
    return h.replace(/entrys/g, "entries");
  }
  // Sell my items becomes part of this list. An item the journal doesn't have comes in with an unknown cost; its id and
  // contents are made from the saved entry alone, so two devices doing this make the same one. One that is already held is
  // never added by itself: it could be the same copies. The old list is left as it is, marked with how many came over.
  function pending() { if (H.room()) return []; var have = {}; H.trades().forEach(function (t) { have[t.i] = 1; }); return H.sell().filter(function (s) { return s && s.i && (s.q || 1) > (s.in || 0) && have[s.i]; }); }
  function sid(s) { var h = 5381; for (var i = 0; i < s.i.length; i++) h = ((h * 33) ^ s.i.charCodeAt(i)) >>> 0; return "s" + h.toString(36) + "-" + (s.in || 0); }
  function fromSell(s) { return { id: sid(s), i: s.i, side: "buy", q: (s.q || 1) - (s.in || 0), p: null, t: s.t || 1 }; }
  function adopt() {
    var L = H.trades(), late = H.room() ? [] : H.sell().filter(function (s) { return s && s.i && (s.q || 1) > (s.in || 0) && L.some(function (t) { return t.id === sid(s) && t.t === (s.t || 1) && t.q === (s.q || 1) - (s.in || 0); }); });
    if (late.length) { late.forEach(function (s) { s.in = s.q || 1; }); H.saveSell(); }   // came over while the browser was full, and could not be marked then
    var have = {}; L.forEach(function (t) { have[t.i] = 1; }); var S = H.sell().filter(function (s) { return s && s.i && (s.q || 1) > (s.in || 0) && !have[s.i]; }); if (!S.length) return false;
    var ids = {}; L.forEach(function (t) { ids[t.id] = 1; }); var add = S.map(fromSell).filter(function (t) { return !ids[t.id]; });
    // the old list is marked only once the new entries are saved: with a full browser they are gone at the next visit, and come in then
    H.save(L.concat(add)); if (!H.room()) { S.forEach(function (s) { s.in = s.q || 1; }); H.saveSell(); } setTimeout(function () { render(); toast(H.room() || plural(add.length, "item") + " from your sell list " + (add.length === 1 ? "is" : "are") + " here now"); }, 0); return true;
  }
  function dupSheet() {
    var el = sheet("Already here"), held = {}; H.ledger().lots.forEach(function (l) { held[l.i] = (held[l.i] || 0) + l.q; });
    body(el, '<p>Add these only if they are more copies, not the same ones.</p><div class="rows">' + pending().map(function (s, k) { return '<div class="row">' + icon(s.i) + '<span class="n"><b>' + esc(H.show(s.i)) + '</b><span class="sm mut">sell list ' + num((s.q || 1) - (s.in || 0)) + " · here " + num(held[s.i] || 0) + '</span></span><button type="button" class="btn m-sml" data-dy="' + k + '">Add</button><button type="button" class="btn m-sml" data-dn="' + k + '">Same ones</button></div>'; }).join("") + "</div>");
    var P = pending(), next = function () { if (pending().length) dupSheet(); else { close(); render(); } };
    $$("[data-dy]", el).forEach(function (b) { b.onclick = function () { var s = P[+b.dataset.dy], t = fromSell(s); t.w = H.world();
      // taken off the old list and put on it again, it has the id of the copies that came over the first time: these are more
      change(named(t.i, t.q) + " added", function (L) { while (L.some(function (z) { return z.id === t.id; })) t.id += "+"; return L.concat(t); }); if (!H.room()) { s.in = s.q || 1; H.saveSell(); } next(); }; });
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
      m = JSON.parse(JSON.stringify(e.mine)); if (e.k === "fm-sell") { left = m.q || 1; m = now ? JSON.parse(JSON.stringify(now)) : fromSell({ i: m.i, q: left, t: m.t }); m.q = left; if (!now) m.w = H.world(); }   // its cost and price stay
      put(e, "Put back", function (L) { return L.filter(function (t) { return t.id !== m.id; }).concat(m); }); }; });
    $$("[data-skip]", el).forEach(function (b) { b.onclick = function () { mark(A[+b.dataset.skip]); next(); }; });
  }

  /* ---------- one item ---------- */
  function find(G, k) { return G.hold.concat(G.list, G.sold).filter(function (g) { return g.k === k; })[0] || null; }
  function pct(a, b) { return Math.round((a / b - 1) * 100); }
  function strat(g, on) {
    var p = g.p, c = function (k, nm, v, o) { v = v ? meso(each(v, g.q)) : v; return '<button type="button" data-px="' + k + '" data-v="' + v + '" aria-pressed="' + (on === k) + '"' + (v ? "" : " disabled") + "><small>" + nm + "</small><b>" + (v ? exact(v) : "–") + "</b><small>" + o + "</small></button>"; }, same = p.quick != null && p.quick >= p.typ * 0.995;
    return '<div class="px">' + c("quick", "Quick", same ? p.typ : p.quick, same ? "same as Typical" : p.quick ? Math.abs(pct(p.quick, p.typ)) + "% less" : "too few sales") + c("typ", "Typical", p.typ, p.basis === "sold" ? "middle sale" : "middle ask") + c("pat", "Patient", p.pat, p.pat ? pct(p.pat, p.typ) + "% more" : "too few sales") + "</div>";
  }
  function priceOf(g) { var a = ST.pick[g.k]; if (a && a.v) return a; return { k: "typ", v: meso(each(g.p.typ, g.q)) }; }
  function market(g, ask, led) {
    var p = g.p, h = "", r = function (a, b) { return '<div class="lot"><span>' + a + "</span>" + b + "</div>"; };
    var q = askQn(g); if (ask && (g.q > 1 || led.fee)) h += '<div class="lot sum"><span id="mi-getl">' + getText(g, q) + '</span><b id="mi-get">' + money(Math.round(ask * q * (1 - led.fee))) + "</b></div>";
    h += '<div class="lot" id="mi-shops">' + shopsRow(g, ask) + "</div>";
    if (ask) { h += '<div class="lot" id="mi-gain">' + gainRow(g, ask, led, q) + "</div>"; }
    if (p.npc && p.npc >= p.typ * 0.9) h += r("An NPC shop pays", "<b>" + money(p.npc) + "</b>"); return '<div class="mk">' + h + "</div>";
  }
  // the shops up now against the price picked: when some ask less, that is said first, whichever of the three it is
  function shopsRow(g, ask) {
    var p = g.p, low = p.low[0]; if (!low) return '<span>Cheapest shop now</span><span class="mut">none seen</span>';
    var b = ask ? p.low.filter(function (z) { return z.u < ask; }).length : 0, d = p.typ ? pct(low.u, p.typ) : 0, sub = Math.abs(d) >= 2 ? '<span class="sm mut blk">' + (b ? "the cheapest is " : "") + Math.abs(d) + "% " + (d > 0 ? "over" : "under") + " recent " + (p.basis === "sold" ? "sales" : "asks") + "</span>" : "";
    return "<span>" + (b ? '<b class="warn">' + num(b) + (b === 1 ? " shop asks" : " shops ask") + " less than " + (g.st === "list" ? "you" : "this") + "</b>" : ask ? "You would be the cheapest" : "Cheapest shop now") + sub + "</span><span>" + (b ? "from " : ask ? "next " : "") + "<b>" + money(low.u) + "</b></span>";
  }
  // how many the price below is for: all of them unless the player says fewer
  function askQn(g) { return ST.q && ST.q.k === g.k && ST.q.q >= 1 && ST.q.q <= g.q ? ST.q.q : g.q; }
  function getText(g, q) { return g.q > 1 ? (q === g.q ? "All " : "") + num(q) + " at this price" : "After your fee"; }
  function gainRow(g, ask, led, q) { var T = take(g.lots, q); return "<span>Estimated profit " + feeWord({ led: led }) + '<span class="sm mut blk">' + fromText(T, q) + "</span></span>" + (knownIn(T) ? "<span>" + signed(gainFrom(T, ask, led.fee)) + "</span>" : '<span class="mut">cost not set</span>'); }
  function why(g) {
    var p = g.p, eq = isEq(g.n); return '<details class="m-why"><summary>How these prices are worked out</summary><p class="sm mut">' + (p.basis === "sold" ? (eq ? "From " + plural(p.n, "recent sale") + " of copies with these exact stats and slots left. " : "From " + (p.n ? plural(p.n, "recent sale") : "recent sales") + " on " + H.world() + ". ") + "Typical is the middle one." : "No recent sale was seen, so Typical is the middle asking price.") + " Quick is just under the cheapest shop, but never under the low end of recent sales or over Typical. " + (p.pat ? "Patient is what the best quarter of recent sales got (" + num(p.over) + " of " + num(p.n) + ")." : "Patient needs more sales than we have seen.") + (g.v != null && g.q > 1 ? " To the meso: " + num(Math.round(g.p.typ)) + " each, " + num(Math.round(g.v)) + " for all " + num(g.q) + "." : "") + " These are past prices, not a promise that yours will sell.</p></details>";
  }
  function lots(g) { return '<div class="lots">' + g.lots.map(function (l) { return '<div class="lot"><span>' + (g.q > 1 ? num(l.q) + " · " : "") + (l.p == null ? '<span class="mut">cost not set</span>' : "paid " + eachText(l.p, l.q) + (l.q > 1 ? " each" : "")) + (l.tr.t > 1e10 ? ' <span class="mut">· ' + dayText(l.t) + "</span>" : "") + '</span><button type="button" class="link" data-edit="' + esc(l.tr.id) + '" aria-label="' + (l.p == null ? "Add cost" : "Edit") + ", " + num(l.q) + ", " + (l.p == null ? "cost not set" : "paid " + eachText(l.p, l.q)) + '">' + (l.p == null ? "Add cost" : "Edit") + "</button></div>"; }).join("") + "</div>"; }
  // the purchases behind one sale. One with no cost can still be given it here
  function came(g) {
    var c = g.c, h = c.from.map(function (f) { var l = f[0]; return '<div class="lot"><span>' + (g.q > 1 ? num(f[1]) + " · " : "") + (l.p == null ? '<span class="mut">cost not set</span>' : "paid " + eachText(l.p, f[1]) + (f[1] > 1 ? " each" : "")) + (l.tr.t > 1e10 ? ' <span class="mut">· ' + dayText(l.t) + "</span>" : "") + "</span>" + (l.p == null ? '<button type="button" class="link" data-cost="' + esc(l.tr.id) + '">Add cost</button>' : "") + "</div>"; }).join("");
    if (c.took < g.q) h += '<div class="lot"><span>' + (g.q > 1 ? num(g.q - c.took) + " · " : "") + '<span class="mut">cost not set</span></span><button type="button" class="link" data-cost="">Add cost</button></div>'; return '<div class="lots">' + h + "</div>";
  }
  function head(g) { return '<div class="m-sh">' + icon(g.n, 1) + '<div class="n"><h2 tabindex="-1">' + esc(H.show(g.n)) + '</h2><span class="sm mut">' + [statText(g.n, g.x), qtyText(g.n, g.q)].filter(Boolean).join(" · ") + "</span>" + (g.st === "hold" ? " " + trend(g.p) : "") + '</div><button type="button" class="m-x closer" aria-label="Close">×</button></div>'; }
  function detail(g, G) {
    var h = head(g), led = G.led;
    if (g.st === "sold") { var c = g.c; return h + '<div class="sum"><span class="mut">Sold for' + (g.q > 1 ? " each" : "") + "</span><b>" + eachText(g.tr.p, g.q) + '</b></div>' + (g.q > 1 ? '<div class="lot"><span>All ' + num(g.q) + "</span><b>" + money(g.tr.p * g.q) + "</b></div>" : "") + '<div class="lot"><span>Profit made, ' + feeWord(G) + (c.matched && c.matched < g.q ? '<span class="sm mut blk">on the ' + num(c.matched) + " with a cost</span>" : "") + "</span>" + (c.matched ? signed(c.pl) : '<span class="mut">cost not set</span>') + '</div><div class="lot"><span>Sold</span><span>' + dayText(g.tr.t) + "</span></div>" + came(g) + '<div class="two"><button type="button" class="btn" data-esale="' + esc(g.tr.id) + '">Edit</button><button type="button" class="btn" data-do="unsell">Not sold after all</button></div>'; }
    if (!g.p || !g.p.typ) {
      var nost = bare(g); h += '<div class="nop">' + (nost ? "<p>Its price depends on its stats" + (g.x ? " and slots left" : "") + '.</p><button type="button" class="btn pri wide" data-do="stats">Add stats</button>' : !H.ready() ? "<p>Loading prices…</p>" : g.p && g.p.n ? "<p>" + (g.p.n === 1 ? "One like this sold for " + money(g.p.seen[0]) : "Two like this sold, for " + g.p.seen.map(function (v) { return money(v); }).join(" and ")) + ". That is too few to call a price.</p>" : "<p>No sale of " + (isEq(g.n) ? "a copy like this" : "this") + " was seen lately, so there is no fair price to show yet.</p>") + "</div>";
      if (g.p && g.p.low.length) h += '<div class="mk"><div class="lot"><span>Cheapest shop now</span><b>' + money(g.p.low[0].u) + "</b></div></div>";
      if (g.st === "hold" && !nost) h += askForm(g, null); if (g.st === "list") h += '<div class="lot"><span>You ask' + (g.q > 1 ? " for each" : "") + "</span><b>" + eachText(g.ask, g.q) + "</b></div>";
      return h + (g.st === "list" ? '<div class="two"><button type="button" class="btn pri" data-do="sold">I sold it</button><button type="button" class="btn" data-do="back">Stop listing</button></div>' : '<button type="button" class="btn wide" data-do="sold">I sold it</button>') + lots(g) + goto(g);
    }
    if (g.st === "hold") { var a = priceOf(g); return h + strat(g, a.k) + market(g, a.v, led) + askForm(g, a.v) + why(g) + lots(g) + goto(g); }
    return h + '<div class="sum"><span class="mut">You ask' + (g.q > 1 ? " for each" : "") + "</span><b>" + eachText(g.ask, g.q) + "</b></div>" + strat(g, null) + market(g, g.ask, led) + '<div class="two"><button type="button" class="btn pri" data-do="sold">I sold it</button><button type="button" class="btn" data-do="back">Stop listing</button></div>' + why(g) + lots(g) + goto(g);
  }
  function askForm(g, v) {
    var i = '<div><label class="lab" for="mi-ask">Your price' + (g.q > 1 ? " for each" : "") + '</label><input type="text" id="mi-ask" inputmode="decimal" autocomplete="off" value="' + (v ? exact(v) : "") + '" data-v="' + (v || "") + '" placeholder="11.3M"></div>';
    return '<div class="askf">' + (g.q > 1 ? '<div class="askr">' + i + qtyBox("mi-aq", askQn(g), isStar(g.n) ? "Sets" : "How many", g.q) + "</div>" : i) + '<p class="err" role="alert" hidden></p><div class="two"><button type="button" class="btn pri" data-do="list">List for sale</button><button type="button" class="btn" data-do="sold">I sold it</button></div><p class="sm mut">Listing is a note for you. Open your shop in the game.</p></div>';
  }
  function goto(g) { return '<button type="button" class="link" data-do="open">See it in Prices</button>'; }
  // a price typed as "11.3M" that still reads as the number it came from is that number, not 11,300,000
  function readPrice(i) { var t = i.value.trim(), v = +i.getAttribute("data-v"); if (!t) return null; if (v && t === exact(v)) return v; var p = /^\d?\.\d+$/.test(t) ? meso(+t) : H.parse(t); return p > 0 ? p : NaN; }
  var BADP = "Write the price like 9.8M or 9800000.";
  function fail(el, m, i) { var e = $(".err", el); e.textContent = m; e.hidden = false; if (i) { i.setAttribute("aria-invalid", "true"); i.focus(); } }
  function wireDetail(el, g, redo) {
    var again = redo || render, inp = $("#mi-ask", el), iq = $("#mi-aq", el) ? wireQ(el, "mi-aq", g.q, upd) : null;
    $$("[data-px]", el).forEach(function (b) { b.onclick = function () { var v = meso(+b.dataset.v); if (g.st === "list") { change("You ask " + exact(v) + " now", function (L) { return OPS.list(L, g.lots, g.q, v); }); ST.sel = g.k.replace(/^l\|\d+/, "l|" + v); again(); } else { ST.pick[g.k] = { k: b.dataset.px, v: v }; again(b.dataset.px); } var n = $('[data-px="' + b.dataset.px + '"]', redo ? el : $("#mi-side", ROOT)); if (n) n.focus({ preventScroll: true }); }; });
    function upd() {
      var v = readPrice(inp), led = H.ledger(), q; if (iq) { q = readQ(iq); ST.q = q >= 1 && q <= g.q ? { k: g.k, q: q } : null; } q = askQn(g); inp.removeAttribute("aria-invalid"); $(".askf .err", el).hidden = true;
      $$("[data-px]", el).forEach(function (b) { b.setAttribute("aria-pressed", v && meso(+b.dataset.v) === v ? "true" : "false"); });
      if ($("#mi-get", el)) { $("#mi-get", el).textContent = v ? money(Math.round(v * q * (1 - led.fee))) : "–"; $("#mi-getl", el).textContent = getText(g, q); } if ($("#mi-gain", el)) $("#mi-gain", el).innerHTML = gainRow(g, v || 0, led, q); if (!v && $("#mi-gain", el)) $("#mi-gain", el).lastChild.textContent = "–"; if (v) sums(el, ["#mi-getl", "#mi-get", "#mi-gain"]); if ($("#mi-shops", el)) $("#mi-shops", el).innerHTML = shopsRow(g, v > 0 ? v : 0);
    }
    if (inp) inp.oninput = upd;
    $$("[data-cost]", el).forEach(function (b) { b.onclick = function () { costSheet(g.n, b.dataset.cost, g.c); }; });
    $$("[data-edit]", el).forEach(function (b) { b.onclick = function () { var l = g.lots.filter(function (z) { return z.tr.id === b.dataset.edit; })[0]; if (l && l.p == null) costSheet(g.n, b.dataset.edit); else itemSheet({ edit: b.dataset.edit }); }; });
    $$("[data-esale]", el).forEach(function (b) { b.onclick = function () { saleSheet(g); }; });
    $$("[data-do]", el).forEach(function (b) { b.onclick = function () {
      var d = b.dataset.do, v = inp ? readPrice(inp) : null, q = iq ? readQ(iq) : g.q; if ((d === "list" || d === "sold") && !(q >= 1 && q <= g.q)) return fail($(".askf", el), "You have " + num(g.q) + ".", iq);
      if (d === "sold") return soldSheet(g, v > 0 ? v : g.ask || null, q); if (d === "open") { close(); H.open(g.n); return; }
      if (d === "stats") return statSheet(g.n, g.x, function (x) { close(); change("Stats saved", function (L) { var ids = g.lots.map(function (l) { return l.tr.id; }); L.forEach(function (t) { if (ids.indexOf(t.id) >= 0) t.x = x; }); }); });
      if (d === "list") { if (!(v > 0)) return fail($(".askf", el), v == null ? "What is your price" + (g.q > 1 ? " for each?" : "?") : BADP, inp); close(); ST.sel = null; change((g.q > 1 ? named(g.n, q) : H.show(g.n)) + " listed at " + exact(v), function (L) { return OPS.list(L, g.lots, q, v); }); return; }
      if (d === "back") { close(); ST.sel = null; change(H.show(g.n) + " is back in Holding", function (L) { return OPS.unlist(L, g.lots.map(function (l) { return l.tr.id; })); }); }
      if (d === "unsell") { close(); ST.sel = null; change("Back in Holding", function (L) { return L.filter(function (t) { return t.id !== g.tr.id; }); }); }
    }; });
    var c = $(".closer", el); if (c) c.onclick = function () { ST.sel = null; close(); render(); };
  }
  function openItem(k) { ST.sel = k; ST.q = null; if (innerWidth > 1000) { render(); var h2 = KEYS && $("#mi-side h2", ROOT); if (h2) h2.focus(); return; } var G = groups(); if (!find(G, k)) return; var el = sheetRaw(); (function draw() { var G2 = groups(), g = find(G2, ST.sel || k); if (!g) { close(); return; } el.innerHTML = detail(g, G2); el.classList.toggle("m-2", !!($(".px", el) && $(".askf", el))); icons(el); label(el); wireDetail(el, g, draw); })(); focusSheet(); }

  /* ---------- sheets ---------- */
  var LASTF = null;
  function sheetRaw() { shut(); hideToast(); step1(); if (!LASTF && !lost()) LASTF = document.activeElement; var v = document.createElement("div"); v.className = "mi veil"; v.innerHTML = '<div class="m-sheet" role="dialog" aria-modal="true"></div>'; document.body.appendChild(v); lift(); document.documentElement.classList.add("mi-open"); v.addEventListener("pointerdown", function (e) { if (e.target === v) { close(); if (ST.sel) { ST.sel = null; render(); } } }); return $(".m-sheet", v); }
  // a phone's keyboard lies over the page, not beside it: the window is kept in the part still seen, so its button never
  // hides behind the keys
  function lift() { var v = $(".mi.veil"), w = window.visualViewport; if (!v || !w || w.scale > 1.01) return; var up = innerHeight - w.height > 80; v.style.top = up ? w.offsetTop + "px" : ""; v.style.height = up ? w.height + "px" : ""; v.style.bottom = up ? "auto" : ""; v.classList.toggle("m-keys", up); if (up) { var a = document.activeElement; if (a && v.contains(a) && a.scrollIntoView) a.scrollIntoView({ block: "nearest" }); } }
  if (window.visualViewport) { visualViewport.addEventListener("resize", lift); visualViewport.addEventListener("scroll", lift); }
  function sheet(title, n) { var el = sheetRaw(); el.innerHTML = '<div class="m-sh">' + (n ? icon(n, 1) : "") + "<h2>" + esc(title) + '</h2><button type="button" class="m-x closer" aria-label="Close">×</button></div>'; $(".closer", el).onclick = close; label(el); icons(el); focusSheet(); return el; }
  function body(el, h) { el.insertAdjacentHTML("beforeend", h); icons(el); return el; }
  function label(el) { var h = $("h2", el); if (h) { h.id = "mi-st"; el.setAttribute("aria-labelledby", "mi-st"); } }
  function focusSheet() { var x = $(".mi.veil .closer"); if (x) x.focus({ preventScroll: true }); }
  function shut() { var v = $(".mi.veil"); if (v) v.remove(); document.documentElement.classList.remove("mi-open"); }
  // the phone's Back button closes an open sheet instead of leaving the page: a sheet puts one step in the history, and closing it any other way takes that step back out
  var BACKING = false, mine = function () { return !!(history.state && history.state.fmitems); };
  function step1() { if (!mine()) try { history.pushState({ fmitems: 1 }, ""); } catch (e) {} }
  function unstep() { setTimeout(function () { if (!$(".mi.veil") && mine()) { BACKING = true; history.back(); } }, 0); }
  window.addEventListener("popstate", function () {
    var open = $(".mi.veil"); if (BACKING) { BACKING = false; if (open) step1(); return; }
    if (open && !mine()) { close(); if (ST.sel) { ST.sel = null; render(); } }
  });
  function close() { shut(); unstep(); if (LASTF && document.contains(LASTF) && !ROOT.contains(LASTF)) LASTF.focus({ preventScroll: true }); else if (H.on()) refocus(AT); LASTF = null; }
  document.addEventListener("keydown", function (e) {
    var s = $(".mi.veil .m-sheet"); if (!s) return; if (e.key === "Escape") { e.stopPropagation(); close(); if (ST.sel) { ST.sel = null; render(); } }
    if (e.key === "Tab") { var f = $$("button:not(:disabled),input,summary,select", s).filter(function (n) { return n.offsetParent; }); if (!f.length) return; if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); } }
  });
  function toast(m, un) { hideToast(); var t = document.createElement("div"); t.className = "mi toast"; t.innerHTML = "<span>" + esc(m) + "</span>" + (un ? '<button type="button" id="mi-undo">Undo</button>' : ""); document.body.appendChild(t); if (un) { $("#mi-undo").onclick = undo; UK = undoKey(); document.addEventListener("keydown", UK, true); } say(m); TT = setTimeout(function wait() { if (t.contains(document.activeElement)) TT = setTimeout(wait, 3000); else hideToast(); }, 9000); }
  // the message is the last thing in the page, so with the keyboard Undo comes right after the control the player is on:
  // one Tab to it, Shift and Tab back, or Tab again and on from where they were
  function undoKey() {
    var from = null, met = false;
    return function (e) {
      if (e.key !== "Tab" || e.ctrlKey || e.altKey || e.metaKey) return;
      var u = $("#mi-undo"), a = document.activeElement; if (!u) return;
      if (a === u) { if (from && from.isConnected) from.focus({ preventScroll: true }); else refocus(AT); if (e.shiftKey) e.preventDefault(); return; }
      if (met || e.shiftKey || $(".mi.veil")) return;
      met = true; from = a && a !== document.body ? a : null; e.preventDefault(); u.focus();
    };
  }
  function hideToast() { clearTimeout(TT); if (UK) document.removeEventListener("keydown", UK, true); UK = null; var had = false; $$(".mi.toast").forEach(function (t) { had = had || t.contains(document.activeElement); t.remove(); }); if (had && !$(".mi.veil")) refocus(AT); }
  // the line a screen reader hears. It has to be on the page before its words are, and changes even when the words don't
  function live() { var l = $("#mi-live"); if (!l) { l = document.createElement("div"); l.id = "mi-live"; l.setAttribute("role", "status"); l.setAttribute("aria-live", "polite"); document.body.appendChild(l); } return l; }
  function say(m) { var l = live(); l.textContent = l.textContent === m ? m + "\u00a0" : m; }
  var HT = 0;
  // a sum that follows what is typed is read out once the typing stops
  function words(e) { var w = e ? document.createTreeWalker(e, NodeFilter.SHOW_TEXT) : null, T = []; while (w && w.nextNode()) if (w.currentNode.data.trim()) T.push(w.currentNode.data.trim()); return T.join(", "); }
  function sums(el, ids) { clearTimeout(HT); HT = setTimeout(function () { if (document.contains(el)) say(ids.map(function (i) { return words($(i, el)); }).filter(Boolean).join(". ").replace("Save sale · ", "Total ")); }, 900); }
  function hear(box) {
    clearTimeout(HT); HT = setTimeout(function () {
      if (box.hidden || !document.contains(box)) return; var R = $$(".row", box), all = $("#mi-all", box), f = R[0] && $(".n b", R[0]).textContent;
      say(all ? all.textContent : !R.length ? "No item with that name" : R.length === 1 ? f + ", " + $(".v", R[0]).textContent : num(R.length) + " items match. First: " + f);
    }, 700);
  }
  function qtyBox(id, q, lab, max) { return '<div class="m-qb"><label class="lab" for="' + id + '">' + lab + (max ? "<span>of " + num(max) + "</span>" : "") + '</label><div class="step"><button type="button" class="btn" data-st="-1" aria-label="One fewer">−</button><input type="text" inputmode="numeric" id="' + id + '" value="' + (q || "") + '" autocomplete="off"><button type="button" class="btn" data-st="1" aria-label="One more">+</button></div></div>'; }
  function readQ(i) { var t = i.value.trim(); return /^\d{1,3}(,\d{3})+$|^\d+$/.test(t) ? +t.replace(/,/g, "") : NaN; }
  function wireQ(el, id, max, on) { var i = $("#" + id, el); $$(".step [data-st]", el).forEach(function (b) { b.onclick = function () { var v = (readQ(i) || 0) + +b.dataset.st; i.value = Math.max(1, max ? Math.min(max, v) : v); if (on) on(); }; }); i.onfocus = function () { i.select(); }; if (on) i.oninput = on; return i; }
  function dateVal(t) { return t > 1e10 ? H.day(t) : ""; }
  function dateOf(v, old) { if (!v) return old || Date.now(); if (old && H.day(old) === v) return old; if (v === H.day(Date.now())) return Date.now(); return dayMs(v); }
  function price(id, lab, v, opt) { return '<div><label class="lab" for="' + id + '">' + lab + (opt ? "<span>optional</span>" : "") + '</label><input type="text" id="' + id + '" inputmode="decimal" autocomplete="off" value="' + (v != null ? exact(v) : "") + '" data-v="' + (v != null ? v : "") + '" placeholder="' + (opt ? "Not set" : "11.3M") + '"></div>'; }

  // One form to add and to edit. The item, once picked, is never swapped for another one.
  function itemSheet(o) {
    var L = H.ledger(), lot = o.edit ? L.lots.filter(function (l) { return l.tr.id === o.edit; })[0] : null; if (o.edit && !lot) return; var n = lot ? lot.i : o.n; if (!n) return;
    var x = lot ? lot.tr.x || null : o.x || null, q = lot ? lot.q : o.q === undefined ? 1 : o.q, p = lot ? lot.p : o.p == null ? null : o.p, sold = lot ? lot.tr.q - lot.q : 0, eq = isEq(n), star = isStar(n), day = lot ? dateVal(lot.t) : H.day(Date.now()), el, F = null;
    if (eq && !REF && !o.go) { refs().then(function () { itemSheet(Object.assign({}, o, { go: 1 })); }); return; }
    function form() {
      el = sheet(H.show(n), n);
      if (eq) F = statFields(n, x, o.clean);
      body(el, (F ? F.html : "") + qtyBox("mi-n", q, star ? "How many sets?" : "How many?") + (o.ask ? '<p class="askq">' + esc(o.ask) + "</p>" : "") +
        '<div class="two">' + price("mi-c", "Paid" + (eq && q === 1 ? "" : " for each"), p, 1) + '<div><label class="lab" for="mi-d">Date<span>optional</span></label><input type="date" id="mi-d" max="' + H.day(Date.now()) + '" value="' + day + '"></div></div><div class="sum"><span class="mut" id="mi-each"></span><b id="mi-tot"></b></div><p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-save"></button>' + (lot ? '<button type="button" class="btn wide" id="mi-del">Remove</button>' : ""));
      if (!eq) el.classList.add("m-2s");
      var iq = wireQ(el, "mi-n", 0, upd), ic = $("#mi-c", el), id = $("#mi-d", el), save = $("#mi-save", el);
      function upd() { var v = readQ(iq), sx = F ? F.read(el) : { x: null }, P = eq && !sx.x ? null : H.price(n, sx.x), ty = P && P.typ; $("#mi-each", el).textContent = !(v > 0) ? "" : ty ? (star ? qtyText(n, v || 0) : num(v || 0)) + " × " + eachText(ty, v) : eq && (!sx.x || H.gaps(n, sx.x).length) ? (sx.x ? "" : "No price without its stats") : P && P.n ? "Too few sales like it for a price" : H.ready() ? "No price yet" : "Loading prices…"; $("#mi-tot", el).textContent = ty && v ? money(ty * v) : ""; save.textContent = lot ? "Save" : "Add" + (star && v > 0 ? " " + qtyText(n, v) : v > 1 ? " " + num(v) : ""); save.disabled = !(v > 0); $(".err", el).hidden = true; return v; }
      if (F) F.wire(el, upd);
      save.onclick = function () {
        var v = upd(), c = readPrice(ic); if (!(v > 0)) return; if (c !== c) return fail(el, "Write the price like 9.8M or 9800000, or leave it empty.", ic); if (F) { var sx = F.read(el); if (sx.err) return fail(el, sx.err, sx.at); x = sx.x; } var t = dateOf(id.value, lot && lot.t); close();
        if (lot) change("Saved", function (L2) { return OPS.edit(L2, lot.tr.id, sold, { q: v, p: c, t: t, x: x }); }); else add({ n: n, q: v, p: c, t: t, x: x });
      };
      if ($("#mi-del", el)) $("#mi-del", el).onclick = function () { close(); ST.sel = null; change(named(n, lot.q) + " removed", function (L2) { return OPS.remove(L2, lot.tr.id, sold); }); };
      iq.onkeydown = ic.onkeydown = id.onkeydown = function (ev) { if (ev.key === "Enter") { ev.preventDefault(); if (!save.disabled) save.click(); } }; if (F) $$(".three input", el).forEach(function (z) { z.onkeydown = iq.onkeydown; }); upd(); var fi = F && !lot ? F.first(el) : null; (fi || iq).focus();
    }
    form();
  }
  function soldSheet(g, ask, q0) {
    ask = ask || (g.p && g.p.typ ? meso(each(g.p.typ, g.q)) : null); var led = H.ledger();
    var el = body(sheet("Record your sale", g.n), '<p class="m-nm">' + esc(H.show(g.n)) + (g.x ? ' <span class="mut sm">' + statText(g.n, g.x) + "</span>" : "") + "</p>" + (g.q > 1 ? qtyBox("mi-sq", q0 || g.q, isStar(g.n) ? "Sets sold" : "How many?", g.q) : "") + '<div class="two">' + price("mi-sp", "Sold for" + (g.q > 1 ? " each" : ""), ask) + '<div><label class="lab" for="mi-sd">Date</label><input type="date" id="mi-sd" max="' + H.day(Date.now()) + '" value="' + H.day(Date.now()) + '"></div></div><div class="lot" id="mi-sg"></div><p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-ss">Save sale</button><p class="sm mut">Only you see your sales.</p>');
    if (g.q > 1) el.classList.add("m-2s"); var i = g.q > 1 ? wireQ(el, "mi-sq", g.q, tot) : null, ip = $("#mi-sp", el), go = $("#mi-ss", el);
    function tot() {
      var q = i ? readQ(i) : 1, v = readPrice(ip), fine = q >= 1 && q <= g.q && v > 0, T = fine ? take(g.lots, q) : [];
      go.textContent = "Save sale" + (q > 1 && fine ? " · " + money(v * q) : ""); $(".err", el).hidden = true;
      $("#mi-sg", el).innerHTML = "<span>Profit " + feeWord({ led: led }) + (fine ? '<span class="sm mut blk">' + fromText(T, q) + "</span>" : "") + "</span>" + (!fine ? "<span>–</span>" : knownIn(T) ? "<span>" + signed(gainFrom(T, v, led.fee)) + "</span>" : '<span class="mut">cost not set</span>'); if (fine) sums(el, ["#mi-ss", "#mi-sg"]);
    }
    ip.oninput = tot; tot(); clearTimeout(HT); (i || ip).focus(); if (!i) ip.select();
    go.onclick = function () { var q = i ? readQ(i) : 1, v = readPrice(ip); if (!(q >= 1 && q <= g.q)) return fail(el, "You have " + num(g.q) + ".", i); if (!(v > 0)) return fail(el, BADP, ip); var t = dateOf($("#mi-sd", el).value); close(); if (innerWidth <= 1000) ST.sel = null; change(named(g.n, q) + " sold", function (L) { return OPS.sell(L, g, q, v, t); }); };
    $$("input", el).forEach(function (z) { z.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); go.click(); } }; });
  }
  // one field for the cost that is missing, of a purchase still held or already sold (id), or of a sale with no purchase (c)
  function costSheet(n, id, c) {
    var l = id && H.ledger().lots.filter(function (z) { return z.tr.id === id; })[0], q = l ? l.tr.q : c ? c.tr.q - c.took : 0; if (!q) return;
    var el = body(sheet("What did you pay?", n), '<p class="m-nm">' + esc(named(n, q)) + (l && l.tr.t > 1e10 ? ' <span class="mut sm">' + dayText(l.t) + "</span>" : "") + "</p>" + price("mi-c", "Paid" + (q > 1 ? " for each" : ""), null) + '<p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-save">Save</button>' + (l && l.q > 0 ? '<button type="button" class="link" id="mi-all2">Change how many, or remove</button>' : "")), i = $("#mi-c", el);
    $("#mi-save", el).onclick = function () { var v = readPrice(i); if (!(v > 0)) return fail(el, BADP, i); close(); change("Cost saved", function (L) { return l ? OPS.cost(L, id, v) : OPS.costOf(L, c, v); }); };
    if ($("#mi-all2", el)) $("#mi-all2", el).onclick = function () { itemSheet({ edit: id }); }; i.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); $("#mi-save", el).click(); } }; i.focus();
  }
  // what the total and the profit leave out, one tap from being put right
  function leftSheet(what) {
    var G = groups(), A = what === "price" ? G.hold.concat(G.list).filter(function (g) { return g.v == null; }).sort(function (a, b) { return bare(b) - bare(a); }) : [], C = [];
    if (what === "cost") { G.hold.concat(G.list).forEach(function (g) { g.lots.forEach(function (l) { if (l.p == null) C.push({ n: g.n, x: g.x, q: l.q, id: l.tr.id, t: l.t, w: "held" }); }); }); G.sold.forEach(function (g) { g.c.from.forEach(function (f) { if (f[0].p == null) C.push({ n: g.n, x: g.x, q: f[1], id: f[0].tr.id, t: g.tr.t, w: "sold" }); }); if (g.c.took < g.q) C.push({ n: g.n, x: g.x, q: g.q - g.c.took, id: "", c: g.c, t: g.tr.t, w: "sold" }); }); }
    if (A.length === 1) { ST.tab = A[0].st; return openItem(A[0].k); } if (C.length === 1) return costSheet(C[0].n, C[0].id, C[0].c); if (!A.length && !C.length) return;
    var el = body(sheet(what === "price" ? "Not in the total" : "Not in the profit"), '<div class="rows">' + (A.length ? A.map(function (g) { return row(g); }) : C.map(function (z, k) { return '<button type="button" class="row" data-l="' + k + '">' + icon(z.n) + '<span class="n"><b>' + esc(H.show(z.n)) + '</b><span class="sm mut">' + [statText(z.n, z.x), qtyText(z.n, z.q), z.w + (z.t > 1e10 && z.w === "sold" ? " " + dayText(z.t) : "")].filter(Boolean).join(" · ") + '</span></span><span class="v"><span class="blue sm">Add cost</span></span></button>'; })).join("") + "</div>");
    $$(".row", el).forEach(function (b, k) { b.onclick = function () { if (A.length) { ST.tab = A[k].st; openItem(A[k].k); if (innerWidth > 1000) close(); } else costSheet(C[k].n, C[k].id, C[k].c); }; });
  }
  // a sale logged from the market: it comes from the copies held, the listed ones first. Copies with different stats are
  // different items, so the player says which one it was.
  function logSale(n, q, p) {
    var G = groups(), h = G.list.concat(G.hold).filter(function (z) { return z.n === n; }), by = {}, C = [];
    h.forEach(function (g) { var k = isEq(n) ? xkey(g.x) || g.k : ""; if (!by[k]) C.push(by[k] = { n: n, q: 0, lots: [], x: g.x, p: g.p, ask: null }); by[k].q += g.q; by[k].lots = by[k].lots.concat(g.lots); by[k].ask = by[k].ask || g.ask; });
    function sell(g) { soldSheet(Object.assign({}, g, { q: Math.max(g.q, q) }), p); var i = $("#mi-sq"); if (i) { i.value = q; i.oninput(); } }
    if (C.length < 2) return sell(C[0] || { n: n, q: q, lots: [], x: null, p: null });
    var el = body(sheet("Which one did you sell?", n), '<div class="rows">' + C.map(function (g, i) { return '<button type="button" class="row" data-c="' + i + '"><span class="n"><b>' + (g.x ? statText(n, g.x) : "No stats given") + "</b>" + (g.ask ? '<span class="sm mut">Listed at ' + money(g.ask) + "</span>" : "") + "</span></button>"; }).join("") + '<button type="button" class="row" data-c="-1"><span class="n"><b>Another one, not in My Items</b></span></button></div>');
    $$("[data-c]", el).forEach(function (b) { b.onclick = function () { sell(C[+b.dataset.c] || { n: n, q: q, lots: [], x: null, p: null }); }; }); $("[data-c]", el).focus();
  }
  // "Record a sale": what is listed comes first, then what is held, as in the lists
  function pickSale() {
    var G = groups(), A = G.list.concat(G.hold), one = A.every(function (g) { return g.n === A[0].n && xkey(g.x) === xkey(A[0].x) && !(isEq(g.n) && !g.x); });
    // one kind of item, held or listed or both: there is nothing to pick
    if (A.length === 1) return soldSheet(A[0], A[0].ask || null); if (A.length && one) return logSale(A[0].n, A.reduce(function (a, g) { return a + g.q; }, 0), A[0].ask || null);
    var el = body(sheet("What did you sell?"), (A.length > 8 ? '<input type="search" id="mi-pf" placeholder="Find it in your items" aria-label="Find it in your items" autocomplete="off">' : "") + '<div class="rows"></div><p class="sm mut">Typing “sold 4 steely 14m” in the bar does the same.</p>'), box = $(".rows", el), f = $("#mi-pf", el);
    function list() { var w = f ? f.value.toLowerCase().trim().split(/\s+/) : [], M = A.filter(function (g) { var a = " " + H.show(g.n).toLowerCase() + " " + g.n.toLowerCase(); return w.every(function (z) { return a.indexOf(z) >= 0; }); }); box.innerHTML = M.map(function (g) { return row(g).replace('class="row"', 'class="row" data-s="' + A.indexOf(g) + '"'); }).join("") || '<p class="mut pad">Nothing you own has that name.</p>'; icons(box); $$("[data-s]", box).forEach(function (b) { b.onclick = function () { var g = A[+b.dataset.s]; soldSheet(g, g.ask || null); }; }); }
    if (f) { f.oninput = list; f.onkeydown = function (e) { if (e.key === "Enter") { var b = $("[data-s]", box); if (b) b.click(); } }; } list(); if (f && matchMedia("(pointer:fine)").matches) f.focus();
  }
  // "sold 4 steely 14m": what is sold is looked for among the player's own items first. Saved at once only when nothing is in
  // doubt (one kind of copy, enough of them, a price that is clearly for each); otherwise the sale form opens filled in
  function soldText(s) { var m = /^\s*(?:i\s+)?(?:sold|sell)\s+(\S.*)$/i.exec(s || ""); return m ? m[1] : null; }
  function owned(P) { var G = groups(), have = {}; G.list.concat(G.hold).forEach(function (g) { have[g.n] = (have[g.n] || 0) + g.q; }); var L = seek(P.t, 60), M = L.filter(function (r) { return have[r.n]; }); return { L: (M.length ? M : L).slice(0, 6), have: have, n: M.length === 1 ? M[0].n : M.length ? sure(M, P) : null, any: M.length > 0 }; }
  function sellTyped(n, P) {
    var G = groups(), q = qOf(n, P), h = G.list.concat(G.hold).filter(function (z) { return z.n === n; }), all = h.reduce(function (a, g) { return a + g.q; }, 0); clear();
    if (h.length === 1 && P.p > 0 && q >= 1 && q <= all && !(P.amb && q > 1)) { ST.sel = null; change(named(n, q) + " sold", function (L) { return OPS.sell(L, h[0], q, P.p, Date.now()); }); return; }
    logSale(n, q >= 1 ? q : 1, P.p || (h[0] && h[0].ask) || null);
  }
  function fillSale(box, P) {
    var O = owned(P); box.innerHTML = (O.L.length ? '<p class="sm mut pad">' + (O.any ? "Record a sale" : "Not in your items. Record a sale anyway?") + "</p>" : "") + O.L.map(function (r) { var q = qOf(r.n, P); return '<button type="button" class="row" data-n="' + esc(r.n) + '">' + icon(r.n) + '<span class="n"><b>' + esc(H.show(r.n)) + '</b><span class="sm mut">' + (O.have[r.n] ? "You have " + num(O.have[r.n]) : "") + '</span></span><span class="v"><b>' + num(q) + " sold</b>" + (P.p ? '<span class="sm mut">' + (P.amb && q > 1 ? "" : "at ") + exact(P.p) + "</span>" : "") + "</span></button>"; }).join("") || '<p class="mut pad">No item with that name.</p>';
    icons(box); box.hidden = false; $$(".row", box).forEach(function (b, i, a) { b.onclick = function () { sellTyped(b.dataset.n, P); }; b.onkeydown = function (e) { if (e.key === "ArrowDown" && a[i + 1]) { e.preventDefault(); a[i + 1].focus(); } if (e.key === "ArrowUp") { e.preventDefault(); (a[i - 1] || $("#mi-q")).focus(); } }; }); return O;
  }
  function saleSheet(g) {
    var tr = g.tr, el = body(sheet("Edit sale", g.n), '<p class="m-nm">' + esc(named(g.n, tr.q)) + '</p><div class="two">' + price("mi-sp", "Sold for" + (tr.q > 1 ? " each" : ""), tr.p) + '<div><label class="lab" for="mi-sd">Date</label><input type="date" id="mi-sd" max="' + H.day(Date.now()) + '" value="' + dateVal(tr.t) + '"></div></div><p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-ss">Save</button>'), ip = $("#mi-sp", el);
    $("#mi-ss", el).onclick = function () { var v = readPrice(ip), d = $("#mi-sd", el).value; if (!(v > 0)) return fail(el, BADP, ip); close(); change("Saved", function (L) { L.forEach(function (t) { if (t.id === tr.id) { t.p = v; t.t = dateOf(d, tr.t); } }); }); };
  }
  // Which stats to ask for: the ones that set this item's price, from the shared model, and every one its base gives it.
  // Nothing is filled in for the player: base stats can roll, so each one is either typed or said to be the same as base.
  function askKeys(n) { var r = REF && REF[n], pr = (r && r.presentation) || {}, b = Object.assign({}, H.base(n), r && r.base), need = H.gaps(n, null).filter(function (k) { return k !== "SLOTS"; }), k = (pr.headline || ["ATT"]).concat(pr.show || [], need); return { need: need, keys: k.filter(function (s, i) { return SN[s] && k.indexOf(s) === i; }), base: b, slots: r ? r.slots : b.SLOTS }; }
  function statFields(n, x, clean) {
    var K = askKeys(n), rest = K.need.filter(function (k) { return k !== K.keys[0]; }), ff = function (k, lab, v, ph, nt) { return '<div><label class="lab" for="mi-x' + k + '">' + lab + (nt ? "<span>" + nt + "</span>" : "") + '</label><input type="text" inputmode="numeric" autocomplete="off" id="mi-x' + k + '" value="' + (v == null ? "" : v) + '" placeholder="' + ph + '"></div>'; }, at = function (el, k) { return $("#mi-x" + k, el); };
    return {
      html: '<div class="three">' + K.keys.map(function (k) { var b = K.need.indexOf(k) >= 0; return ff(k, SN[k], x && x[k], b ? "" : "none", b ? "base " + K.base[k] : ""); }).join("") + ff("SLOTS", "Slots left", x && x.SLOTS != null ? x.SLOTS : clean ? K.slots : null, "", K.slots ? "of " + K.slots : "") + "</div>" + (rest.length ? '<button type="button" class="link" id="mi-xb">' + esc(rest.map(function (k) { return SN[k]; }).join(", ")) + (rest.length === 1 ? " is" : " are") + " the same as base</button>" : "") + '<p class="sm m-xt" aria-live="polite"></p>',
      // x: the stats given, null when none were; err: what is wrong or missing, once some were
      read: function (el) {
        var o = {}, any = false, bad = null, need = null; K.keys.concat("SLOTS").forEach(function (k) { var i = at(el, k), t = i.value.trim(); if (t === "") { if (k === "SLOTS" || K.need.indexOf(k) >= 0) need = need || k; return; } any = true; if (!/^\d{1,5}$/.test(t)) { bad = bad || i; return; } if (+t || K.base[k] > 0 || k === "SLOTS") o[k] = +t; });
        if (!any) return { x: null }; if (bad) return { x: null, err: "Use whole numbers.", at: bad }; if (K.slots && o.SLOTS > K.slots) return { x: null, err: "It has " + K.slots + " slots at most.", at: at(el, "SLOTS") };
        if (need) return { x: o, err: need === "SLOTS" ? "How many slots are left? It changes the price." : "Fill in " + SN[need] + " too. It changes the price.", at: at(el, need) }; return { x: o };
      },
      wire: function (el, on0) { var me = this, on = function () { var o = me.read(el); $(".m-xt", el).innerHTML = o.x ? statText(n, o.x) : ""; on0(); }; on(); $$(".three input", el).forEach(function (i) { i.onfocus = function () { i.select(); }; i.oninput = function () { i.removeAttribute("aria-invalid"); on(); }; }); var b = $("#mi-xb", el); if (b) b.onclick = function () { rest.forEach(function (k) { var i = at(el, k); if (i.value.trim() === "") i.value = K.base[k]; }); on(); var f = K.keys.concat("SLOTS").map(function (k) { return at(el, k); }).filter(function (i) { return i.value.trim() === ""; })[0]; if (f) f.focus(); }; },
      first: function (el) { var L = K.keys.slice(0, 1).concat(K.need, "SLOTS").map(function (k) { return at(el, k); }).filter(function (i) { return i.value.trim() === ""; }); return x && L.length ? L[0] : x ? null : at(el, K.keys[0]); }
    };
  }
  function statSheet(n, x, ok, back, clean) {
    if (!REF) { refs().then(function () { if (REF) statSheet(n, x, ok, back, clean); else (back || close)(); }); return; }
    var F = statFields(n, x, clean), el = sheet(H.show(n), n); if (back) $(".closer", el).onclick = back;
    body(el, F.html + '<p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-xs">Use these stats</button>'); F.wire(el, function () { $(".err", el).hidden = true; });
    var go = $("#mi-xs", el); go.onclick = function () { var r = F.read(el); if (r.err || !r.x) return fail(el, r.err || "Fill in at least the stats that set its price.", r.at || F.first(el)); ok(r.x); };
    $$("input", el).forEach(function (i) { i.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); go.click(); } }; }); (F.first(el) || $("input", el)).focus();
  }

  /* ---------- the typing bar ---------- */
  var SW = [["CRITDMG", "crit(?:ical)? ?(?:damage|dmg)|cdmg"], ["CRIT", "crit(?:ical)?(?: ?rate)?"], ["MATT", "m\\.?att(?:ack)?|matk|magic ?att(?:ack)?"], ["ATT", "w?\\.?att(?:ack)?|w?atk"], ["STR", "str"], ["DEX", "dex"], ["INT", "int"], ["LUK", "luk"], ["ACC", "acc(?:uracy)?"], ["AVOID", "avoid"], ["SPEED", "speed"], ["JUMP", "jump"], ["HP", "hp"], ["MP", "mp"]];
  // "11 steely", "3 sets of steely", "steely x11", "100 power elixirs", "10 att work gloves", "work gloves 10 att 0 slots",
  // "11 steely @ 9.8m". A number that belongs to the item's own name ("Vaulter 2000") stays there. What was typed is only
  // ever read here; the player sees the item and the number it stands for before anything is saved.
  function parse(s) {
    var P = { q: null, t: String(s || "").trim().replace(/\s+/g, " "), x: null, p: null, sets: false, raw: "", clean: false }, m; P.raw = P.t; if (!P.t) return P;
    if ((m = /\s*(?:@|\bpaid|\bfor)\s*(\d[\d,.]*\s*[kmb]?)(?:\s*(?:each|ea))?$/i.exec(P.t)) && H.parse(m[1]) > 0) { P.p = H.parse(m[1]); P.amb = !/@|each|ea$/i.test(m[0]); P.t = P.t.slice(0, m.index).trim(); }
    else if ((m = /^(.*[a-z].*?)\s+(\d[\d,.]*\s*[kmb])(\s*(?:each|ea))?$/i.exec(P.t)) && !whole(P.t) && H.parse(m[2]) > 0) { P.p = H.parse(m[2]); P.amb = !m[3]; P.t = m[1].trim(); }   // "11 steely 9.8m"
    if (whole(P.t)) return P;
    if (!/scroll|%/i.test(P.t)) {
      if (/\s/.test(P.t) && /(^|\s)clean(?=\s|$)/i.test(P.t)) { P.clean = true; P.t = P.t.replace(/(^|\s)clean(?=\s|$)/i, " ").replace(/\s+/g, " ").trim(); }   // the player's own word for "every slot left"
      if ((m = /(?:^|\s)(\d{1,2}|no)\s*slots?(?:\s*left)?(?=\s|$)/i.exec(P.t))) { P.x = { SLOTS: /no/i.test(m[1]) ? 0 : +m[1] }; P.t = P.t.replace(m[0], " ").trim(); }
      SW.forEach(function (w) { var r = new RegExp("(?:^|\\s)\\+?(\\d{1,3})\\s*(?:" + w[1] + ")(?=\\s|$)", "i").exec(P.t); if (r && P.t.replace(r[0], " ").trim()) { (P.x = P.x || {})[w[0]] = +r[1]; if (P.sq == null) P.sq = +r[1]; P.t = P.t.replace(r[0], " ").replace(/\s+/g, " ").trim(); } });
    }
    if ((m = /^(\d[\d,]*)\s*(?:x\s+|\u00d7\s*)?(sets?\s+(?:of\s+)?|of\s+)?(?=\D)(.+)$/i.exec(P.t)) && !/^\d+\s*%/.test(P.t) && !/^'s/.test(m[3])) { P.q = +m[1].replace(/,/g, ""); P.sets = /^set/i.test(m[2] || ""); P.t = m[3].trim(); }
    else if ((m = /^(\D.*?)\s*(?:[x\u00d7]\s*(\d[\d,]*)|\s(\d[\d,]*)\s*sets?)$/i.exec(P.t))) { P.q = +(m[2] || m[3]).replace(/,/g, ""); P.sets = !!m[3]; P.t = m[1].trim(); }
    if (/[a-z]\d/i.test(P.t) && !seek(P.t, 1).length) P.t = P.t.replace(/([a-z])(\d)/gi, "$1 $2");   // "gfa60"
    if (P.q == null && !P.x && (m = /^(\D*[a-z]\D*?)\s+(\d[\d,]*)$/i.exec(P.t))) {   // "tobi 2": how many, unless a name found has that number ("gfa 60")
      var of = seek(m[1], 60).map(function (r) { return r.n; }), nr = new RegExp("(^|\\D)" + m[2] + "(\\D|$)"); if (of.length && !of.some(function (n) { return nr.test(n) || nr.test(H.show(n)); })) { P.q = +m[2].replace(/,/g, ""); P.t = m[1].trim(); }
    }
    return P;
  }
  // the site's own search, asked once for each thing typed
  var FOUND = {}; function seek(t, max) { var k = max + "|" + t; if (!FOUND[k]) { var L = H.search(t, max); if (!H.ready()) return L; FOUND[k] = L; } return FOUND[k].slice(); }
  // every item's name in small letters, kept for a long list; by: the item a full name stands for
  var NAMES = null;
  function names() { if (NAMES) return NAMES; var N = { all: [], by: {} }; H.names().forEach(function (n) { var k = n.toLowerCase(); N.all.push(k); N.by[H.show(n).toLowerCase()] = n; }); H.names().forEach(function (n) { N.by[n.toLowerCase()] = n; }); if (H.ready()) NAMES = N; return N; }
  function whole(t) { if (!/\d/.test(t)) return false; var l = t.toLowerCase(); return l.length > 3 && !/^\d+$/.test(l) && names().all.some(function (n) { return n === l || (/^\d/.test(l) && /[a-z]{2}/.test(l) && n.indexOf(l) === 0) || (l.length > 6 && n.indexOf(l) === 0 && /\d$/.test(l)); }); }
  function look(P) { if (!/[a-z]/i.test(P.t)) return []; var L = seek(P.t, 12); if (!L.length && / /.test(P.t) === false && /s$/i.test(P.t)) L = seek(P.t.slice(0, -1), 12); if (!L.length && /s$/i.test(P.t)) L = seek(P.t.replace(/s$/i, ""), 12); if (P.x && P.x.SLOTS !== undefined || (P.x && P.sq != null)) { var e = L.filter(function (r) { return isEq(r.n); }); if (e.length) L = e; } return L.slice(0, 6); }
  // sure only when it is the item's name, or the only item whose name has every word typed
  function sure(L, P) { if (!L.length) return null; var t = P.t.toLowerCase(), f = L[0], nm = [f.n.toLowerCase(), H.show(f.n).toLowerCase()]; if (nm.indexOf(t) >= 0 || nm.indexOf(t.replace(/s$/, "")) >= 0) return f.n; var w = t.split(" "), has = function (r) { var a = " " + r.n.toLowerCase() + " " + H.show(r.n).toLowerCase(); return w.every(function (z) { return a.indexOf(" " + z) >= 0 || a.indexOf(" " + z.replace(/s$/, "")) >= 0; }); }, all = seek(P.t, 30).filter(has); return all.length === 1 && all[0].n === f.n ? f.n : null; }
  // the one item a short name stands for ("gfa 60"); a guess at a misspelling is always the player's to pick
  function only(L, P) { return sure(L, P) || (L.length === 1 && !P.x && L[0].score >= 450 && L[0].why !== "close match" && seek(P.t, 30).length === 1 ? L[0].n : null); }
  function qOf(n, P) { return P.q != null ? P.q : P.x && !isEq(n) && P.sq != null ? P.sq : 1; }
  function fill(box, P, on) {
    var L = P.t ? look(P) : []; box.innerHTML = L.map(function (r) { var n = r.n, eq = isEq(n), q = qOf(n, P), p = eq ? null : H.price(n), s = eq ? [P.x ? statText(n, P.x) : "", q > 1 ? num(q) + " of them" : ""].filter(Boolean).join(" · ") : q > 1 || isStar(n) ? qtyText(n, q) : ""; return '<button type="button" class="row" data-n="' + esc(n) + '">' + icon(n) + '<span class="n"><b>' + esc(H.show(n)) + "</b>" + (s ? '<span class="sm mut">' + s + "</span>" : "") + '</span><span class="v">' + (p && p.typ ? "<b>" + money(p.typ * q) + "</b>" : '<span class="sm mut">' + (eq ? "by stats" : "no price yet") + "</span>") + "</span></button>"; }).join("") || (P.t.length > 1 && /[a-z]/i.test(P.t) ? '<p class="mut pad">No item with that name.</p>' : "");
    icons(box); box.hidden = !box.innerHTML; $$(".row", box).forEach(function (b, i, a) { b.onclick = function () { on(b.dataset.n); }; b.onkeydown = function (e) { if (e.key === "ArrowDown" && a[i + 1]) { e.preventDefault(); a[i + 1].focus(); } if (e.key === "ArrowUp") { e.preventDefault(); (a[i - 1] || $("#mi-q") || a[i]).focus(); } }; });
  }
  // what to ask when the number typed can't be taken as it stands
  function askQ(n, P) {
    var q = qOf(n, P), star = isStar(n); if (!(q > 0) || q > 1e9) return "How many?"; if (P.sets && !star && !isEq(n)) return H.show(n) + " doesn't come in sets. How many do you have?";
    return star && q >= 100 && !P.sets ? "Is " + num(q) + " the number of sets? One set is one slot in your bag, however many are left in it." : "";
  }
  // adds at once only when nothing is in doubt; otherwise the form opens with what was understood filled in
  function choose(n, P) {
    var eq = isEq(n), q = qOf(n, P), o = { n: n, q: q, p: P.p, x: eq ? P.x : null, clean: P.clean }, ask = askQ(n, P); clear();
    if (ask) { o.q = null; o.ask = ask; return itemSheet(o); }
    if (eq || (P.amb && q > 1)) return itemSheet(o);   // "for 5k": each, or all of them? the form says each
    add(o); var i = $("#mi-q", ROOT); if (i) i.focus({ preventScroll: true });
  }
  function clear() { clearTimeout(FT); var i = ROOT && $("#mi-q", ROOT); if (i) { i.value = ""; $("#mi-sugg", ROOT).hidden = true; } }
  function enter(box, P) { var L = look(P), n = only(L, P); if (n) choose(n, P); else if ($(".row", box)) $(".row", box).focus(); }

  // Several items typed or pasted at once: "11 steely, 5 gfa 60, 300 power elixir". Stats and a price after a comma stay
  // with the item before them.
  var MORE = new RegExp("^(?:\\+?\\d{1,3}\\s*(?:" + SW.map(function (w) { return w[1]; }).join("|") + ")|(?:\\d{1,2}|no)\\s*slots?(?:\\s*left)?|clean|(?:@|paid|for)\\s*\\d[\\d.,]*\\s*[kmb]?(?:\\s*(?:each|ea))?|\\d[\\d.,]*\\s*[kmb](?:\\s*(?:each|ea))?)$", "i");
  function parts(s) {
    var out = []; String(s || "").replace(/(\d),(?=\d{3}(?!\d))/g, "$1").split(/[,;\n]+/).forEach(function (t) {
      t = t.replace(/\s+/g, " ").replace(/^ ?(?:and |& |[-*\u2022] )/i, "").trim(); if (!t) return; if (out.length && MORE.test(t)) { out[out.length - 1] += " " + t; return; }
      if (/ (?:and|&) /i.test(t) && !look(parse(t)).length) t.split(/ (?:and|&) /i).forEach(function (u) { if (u.trim()) out.push(u.trim()); }); else out.push(t);
    }); return out;
  }
  // every item is read, however long the list; one that was read stays read while the rest is typed
  var READ = {}, RW = "";
  function line(t) {
    var c = READ[t]; if (!c) { var P = parse(t), e = names().by[P.t.toLowerCase()], L = e ? [{ n: e }] : look(P); c = { P: P, L: L, n: e || only(L, P) }; if (H.ready()) READ[t] = c; }
    return pickLine({ t: t, P: c.P, L: c.L }, c.n);
  }
  function pickLine(r, n) { r.n = n; r.ask = n ? askQ(n, r.P) : ""; r.q = !n || r.ask ? null : qOf(n, r.P); r.x = n && isEq(n) ? r.P.x : null; r.sure = !!n && !r.ask && !isEq(n) && !(r.P.amb && r.q > 1); return r; }
  function needs(r) { return isEq(r.n) && (!r.x || H.gaps(r.n, r.x).length > 0); }
  function worth(r) { var p = r.n && !needs(r) ? H.price(r.n, r.x) : null; return p && p.typ && r.q > 0 ? p.typ * r.q : null; }
  function lineEnd(r) { var v = worth(r); return '<span class="v">' + (v != null ? "<b>" + money(v) + "</b>" : '<span class="sm mut">' + (!r.n || !(r.q > 0) ? "" : needs(r) ? "" : "no price yet") + "</span>") + "</span>"; }
  function addAll(R) { clear(); ST.tab = "hold"; change(plural(R.length, "item") + " added", function (J) { R.forEach(function (r) { OPS.add(J, { n: r.n, q: r.q, p: r.P.p, x: r.x }); }); return J; }); }
  // a long list is read a little at a time, so the page never stands still; Enter reads the rest at once
  var FT = 0;
  function fillAll(box, T, now) {
    clearTimeout(FT); var s = performance.now(), k = 0; while (k < T.length && (now || performance.now() - s < 40)) line(T[k++]);
    if (k < T.length) { box.innerHTML = '<p class="mut pad">Reading ' + num(k) + " of " + num(T.length) + "\u2026</p>"; box.hidden = false; FT = setTimeout(function () { if (document.contains(box)) fillAll(box, T); }, 0); return; }
    var R = T.map(line), ok = R.every(function (r) { return r.sure; }), show = R.length > 5 ? R.slice(0, 4) : R;
    box.innerHTML = show.map(function (r) { return '<div class="row">' + (r.n ? icon(r.n) : '<span class="m-ic"></span>') + '<span class="n"><b>' + esc(r.n ? H.show(r.n) : r.t) + "</b>" + '<span class="sm mut">' + (!r.n ? (r.L.length ? "Which one?" : "Not found") : r.ask ? "How many?" : isEq(r.n) ? statText(r.n, r.x) || "Needs its stats" : qtyText(r.n, r.q)) + "</span></span>" + lineEnd(r) + "</div>"; }).join("") + (R.length > show.length ? '<p class="mut pad">and ' + (R.length - show.length) + " more</p>" : "") + '<button type="button" class="btn pri wide" id="mi-all">' + (ok ? "Add " : "Check ") + plural(R.length, "item") + "</button>";
    icons(box); box.hidden = false; $("#mi-all", box).onclick = function () { if (ok) { addAll(R); var i = $("#mi-q", ROOT); if (i) i.focus({ preventScroll: true }); } else bagSheet(R.filter(function (r) { return !r.sure; }).concat(R.filter(function (r) { return r.sure; }))); };   // what needs an answer first
  }
  // Only what was understood is filled in. An unclear name, number or stat is asked for, never guessed.
  function bagSheet(R) {
    var el = body(sheet("Check " + plural(R.length, "item")), '<div class="gl"></div><p class="err" role="alert" hidden></p><button type="button" class="btn pri wide" id="mi-as"></button>'), box = $(".gl", el), go = $("#mi-as", el);
    function foot() { var t = 0; R.forEach(function (r) { t += worth(r) || 0; }); go.textContent = "Add " + plural(R.length, "item") + (t ? " · " + money(t) : ""); }
    function list(at) {
      if (!R.length) return close();
      box.innerHTML = '<div class="rows">' + R.map(function (r, i) {
        var nm = r.n ? H.show(r.n) : r.t, eq = r.n && isEq(r.n), more = r.P.p != null && r.n ? ' <span class="nw">Paid ' + money(r.P.p) + (r.q === 1 ? "" : " each") + "</span>" : "";
        return '<div class="row">' + (r.n ? icon(r.n) : "") + '<span class="n">' + (r.n ? "<b>" + esc(nm) + "</b>" : r.L.length ? '<label class="lab" for="mi-w' + i + '">Which “' + esc(r.t) + '”?</label><select id="mi-w' + i + '" data-w="' + i + '"><option value="">Choose</option>' + r.L.map(function (z) { return '<option value="' + esc(z.n) + '">' + esc(H.show(z.n)) + "</option>"; }).join("") + "</select>" : '<label class="lab" for="mi-t' + i + '">No item with this name</label><input type="text" id="mi-t' + i + '" data-t="' + i + '" value="' + esc(r.t) + '" autocomplete="off">') +
          (!r.n ? "" : (r.ask ? '<span class="sm askq blk">' + esc(r.ask) + "</span>" : "") + '<span class="sm mut">' + (eq ? (r.x ? statText(r.n, r.x) + " " : "") + '<button type="button" class="link" data-x="' + i + '" aria-label="' + (!r.x ? "Add its stats" : needs(r) ? "Finish its stats" : "Change") + ", " + esc(nm) + '">' + (!r.x ? "Add its stats" : needs(r) ? "Finish its stats" : "Change") + "</button>" + (r.q > 1 ? " " + num(r.q) + " like this" : "") : '<label class="rq">' + (isStar(r.n) ? "Sets " : "× ") + '<input type="text" inputmode="numeric" data-q="' + i + '" value="' + (r.q || "") + '" aria-label="How many ' + esc(nm) + '"></label>') + more + "</span>") + "</span>" + lineEnd(r) + '<button type="button" class="m-x" data-rm="' + i + '" aria-label="Leave out ' + esc(nm) + '">×</button></div>';
      }).join("") + "</div>"; icons(box); foot(); $(".err", el).hidden = true;
      $$("[data-rm]", box).forEach(function (b) { b.onclick = function () { R.splice(+b.dataset.rm, 1); list(); var n = $$("[data-rm]", box)[Math.min(+b.dataset.rm, R.length - 1)]; if (n) n.focus(); }; });
      $$("[data-q]", box).forEach(function (i) { i.onfocus = function () { i.select(); }; i.oninput = function () { var r = R[+i.dataset.q], v = readQ(i); r.q = v >= 1 && v <= 1e9 ? v : null; var c = i.closest(".row").querySelector(".v"); c.outerHTML = lineEnd(r); foot(); }; });
      $$("[data-w]", box).forEach(function (w) { w.onchange = function () { if (w.value) { pickLine(R[+w.dataset.w], w.value); list(+w.dataset.w); } }; });
      $$("[data-t]", box).forEach(function (t) { t.onchange = function () { if (t.value.trim() && t.value !== R[+t.dataset.t].t) { R[+t.dataset.t] = line(t.value); list(+t.dataset.t); } }; });
      $$("[data-x]", box).forEach(function (b) { b.onclick = function () { var r = R[+b.dataset.x]; statSheet(r.n, r.x, function (x) { r.x = x; bagSheet(R); }, function () { bagSheet(R); }, r.P.clean); }; });
      if (at != null) { var f = $$("input,select,[data-x]", $$(".row", box)[at])[0]; if (f) f.focus(); }
    }
    go.onclick = function () {
      var bad = null; R.some(function (r, i) { if (r.n && r.q > 0) return false; bad = [!r.n ? (r.L.length ? "Choose which item “" + r.t + "” is." : "Write another name for “" + r.t + "”, or leave it out.") : "How many " + H.show(r.n) + "?", $("select,input", $$(".row", box)[i])]; return true; });
      if (bad) return fail(el, bad[0], bad[1]); close(); addAll(R);
    };
    list();
  }
  function fresh() { if (RW !== H.world()) { RW = H.world(); READ = {}; FOUND = {}; NAMES = null; } }
  function suggest() { clearTimeout(FT); fresh(); var box = $("#mi-sugg", ROOT), so = soldText($("#mi-q", ROOT).value), T = parts(so || $("#mi-q", ROOT).value); hear(box); if (so) { if (T.length > 1) { box.innerHTML = '<p class="mut pad">One sale at a time, please.</p>'; box.hidden = false; } else fillSale(box, parse(T[0])); return; } if (T.length > 1) return fillAll(box, T); var P = parse(T[0]); fill(box, P, function (n) { choose(n, P); }); }

  /* ---------- items hovered in the game (FM Watcher), as Sell my items had them ---------- */
  function gameSheet() {
    var S = H.sources(), el = body(sheet("Items you hovered in the game"), '<div class="two"><label class="feel">Read by <select id="mi-src">' + S.map(function (s) { return '<option value="' + esc(s.v) + '"' + (s.on ? " selected" : "") + ">" + esc(s.t) + "</option>"; }).join("") + '</select></label><button type="button" class="btn" id="mi-game">Get them</button></div><p class="mut">Hover each item for a second with FM Watcher running. They arrive within minutes.</p><div class="gl"></div>'), box = $(".gl", el), R = [];
    function list() {
      if (!R.length) { box.innerHTML = '<p class="err">No hovered items yet.</p>'; return; }
      box.innerHTML = '<div class="rows">' + R.map(function (r, i) { var p = H.price(r.n, r.x), t = statText(r.n, r.x); return '<div class="row">' + icon(r.n) + '<span class="n"><b>' + esc(H.show(r.n)) + '</b><span class="sm mut">' + (isEq(r.n) ? t || "no stats read" : '<label class="rq">' + (isStar(r.n) ? "Sets " : "× ") + '<input type="text" inputmode="numeric" data-q="' + i + '" value="' + r.q + '" aria-label="How many ' + esc(H.show(r.n)) + '"></label>') + '</span></span><span class="v">' + (p && p.typ ? "<b>" + money(p.typ * r.q) + "</b>" : '<span class="sm mut">No price yet</span>') + '</span><button type="button" class="m-x" data-rm="' + i + '" aria-label="Leave out ' + esc(H.show(r.n)) + '">×</button></div>'; }).join("") + '</div><button type="button" class="btn pri wide" id="mi-gs">Add ' + plural(R.length, "item") + "</button>"; icons(box);
      $$("[data-rm]", box).forEach(function (b) { b.onclick = function () { R.splice(+b.dataset.rm, 1); list(); var n = $$("[data-rm]", box)[Math.min(+b.dataset.rm, R.length - 1)]; if (n) n.focus(); else focusSheet(); }; }); $$("[data-q]", box).forEach(function (i) { i.onfocus = function () { i.select(); }; i.onchange = function () { var v = readQ(i); if (v >= 1) R[+i.dataset.q].q = v; list(); }; });
      $("#mi-gs", box).onclick = function () { var L = R; L.forEach(function (r) { H.hide(r.g); }); close(); ST.tab = "hold"; change(plural(L.length, "item") + " added", function (J) { L.forEach(function (r) { OPS.add(J, { n: r.n, q: r.q, p: null, x: r.x }); }); return J; }); };
    }
    $("#mi-game", el).onclick = function () { H.source($("#mi-src", el).value).then(function () { R = H.game().map(function (z) { var x = null; if (z.x && isEq(z.n)) { x = {}; STATS.concat("SLOTS").forEach(function (k) { if (typeof z.x[k] === "number") x[k] = z.x[k]; }); if (!Object.keys(x).length) x = null; } return { n: z.n, q: 1, x: x, g: z.g }; }); list(); }); };
  }

  /* ---------- wiring ---------- */
  function act(a) { if (a === "game") gameSheet(); if (a === "sale") pickSale(); if (a === "graph") { ST.graph = ST.graph === "off" ? "on" : "off"; H.put("fm-items-graph", ST.graph); render(); var gb = $(".m-gb", ROOT); if (gb) gb.focus({ preventScroll: true }); } if (a === "unpriced") leftSheet("price"); if (a === "nocost") leftSheet("cost"); if (a === "undo") undo(); if (a === "csv") H.csv(); if (a === "again") H.again(); if (a === "reload") location.reload(); if (a === "aside") asideSheet(); if (a === "dup") dupSheet(); if (a === "all") { ST.all[ST.tab] = 1; render(); var r1 = rowsK()[100]; if (r1) r1.focus({ preventScroll: true }); } if (a === "view") { ST.view = ST.view === "grid" ? "list" : "grid"; H.put("fm-items-view", ST.view); render(); } }
  function wire() {
    var q = $("#mi-q", ROOT), box = $("#mi-sugg", ROOT); live(); q.oninput = suggest; $(".bar", ROOT).onsubmit = function (e) { e.preventDefault(); fresh(); var so = soldText(q.value), T = parts(so || q.value); if (so) { if (T.length > 1) return suggest(); var P = parse(T[0]), O = fillSale(box, P); if (O.n) sellTyped(O.n, P); else if ($(".row", box)) $(".row", box).focus(); return; } if (T.length > 1) { fillAll(box, T, 1); $("#mi-all", box).click(); } else enter(box, parse(T[0])); };
    q.onpaste = function (e) { var t = e.clipboardData && e.clipboardData.getData("text"); if (!t || !/\n/.test(t.trim())) return; e.preventDefault(); q.setRangeText(t.trim().replace(/\s*\n\s*/g, ", "), q.selectionStart, q.selectionEnd, "end"); suggest(); };   // a list copied from somewhere: one item a line
    q.onkeydown = function (e) { var f = $("#mi-all", box) || $(".row", box); if (e.key === "ArrowDown" && f) { e.preventDefault(); f.focus(); } if (e.key === "Escape") { clear(); } };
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
    init: function (h) { H = h; UNDO = undefined; NOTED = ""; ROOT = document.getElementById("items-view"); ST.view = H.get("fm-items-view", "list"); ST.graph = H.get("fm-items-graph", "on"); listen(); ST.w = innerWidth; var m = /[?&#]view=(listed|sold)/.exec(location.href); if (m) ST.tab = m[1] === "listed" ? "list" : "sold"; },
    render: render, changed: changed, note: function () { note(); },
    add: function (n) { refs(); itemSheet({ n: n }); },
    // a link from the Player Market: the form opens filled in, nothing is saved until the player says so
    log: function (side, n, q, p) { if (!H.known(n)) { toast("Couldn't find " + n + "."); return; } if (side === "buy") return itemSheet({ n: n, q: q, p: p || null }); logSale(n, q, p); },
    // for the checks: what the page works from
    test: { money: money, eachText: eachText, base: function (n) { return H.base(n); }, price: function (n, x) { return H.price(n, x); }, groups: groups, totals: totals, series: series, step: step, ops: OPS, change: change, undo: undo, host: function () { return H; }, parse: parse, sure: function (s) { var P = parse(s); return sure(look(P), P); }, xkey: xkey }
  };
})();
