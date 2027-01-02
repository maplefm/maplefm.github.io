// Mega Deals and Best deals: one list, sortable by every column, with typed budgets and min and max filters
// One table, with number filters and a budget. Fetched the first time a
// deals tab opens, so the board's first load never carries it. The board hands over plain rows; nothing here asks the
// server for anything, so what a visitor may see is decided before this file runs.
//
// The money words, used the same way everywhere:
//   typical       what copies like this one usually sell for (the board's own number)
//   gross margin  typical minus the price
//   est. profit   what may be left after a resale a little under typical. How far under comes from the board
//                 (H.value), which may also say how sure it is and how long a sale takes. No reliable valuation: no profit.
//   fees          no sale fee is confirmed for Classic World (Dec 22 2026) and an unknown fee is never treated as zero:
//                 the profit is called "before fees" until the player enters their own fee, then "after your X% fee"
//   return        that profit as a share of what you pay
// All of them are estimates and the page says so.
(function () {
  "use strict";
  var H = null, VIEWS = {};
  function E(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function btn(c, x, f) { var b = E("button", c, x); b.type = "button"; if (f) b.addEventListener("click", f); return b; }
  function trim(n, d) { return n.toFixed(d).replace(/\.?0+$/, ""); }
  function M(v) { var a = Math.abs(v), s = v < 0 ? "\u2212" : ""; return s + (a >= 999.95e6 ? trim(a / 1e9, a >= 1e10 ? 1 : 2) + "B" : a >= 999.95e3 ? trim(a / 1e6, a >= 1e7 ? 1 : 2) + "M" : a >= 1e4 ? trim(a / 1e3, 1) + "K" : Math.round(a).toLocaleString("en-US")); }
  // an estimate is said to three figures: "780K", not "780.1K"
  function M3(v) { var a = Math.abs(v), d = a >= 100 ? Math.pow(10, Math.floor(Math.log(a) / Math.LN10) - 2) : 1; return M(Math.round(v / d) * d); }
  // "500K", "15M", "1.5B", "1,200,000" are amounts; an empty box is no limit; anything else is not a number
  function amount(s) {
    s = String(s == null ? "" : s).trim().toLowerCase().replace(/[,\s]/g, ""); if (!s) return null;
    var m = /^(\d+(?:\.\d+)?|\.\d+)(k|m|b|mil|bil|%)?$/.exec(s); if (!m) return NaN;
    return Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6, mil: 1e6, b: 1e9, bil: 1e9 }[m[2]] || 1) * 100) / 100;
  }
  function span(ms) { var m = Math.max(0, Math.round(ms / 6e4)); return m < 1 ? "just now" : m < 60 ? m + "m ago" : m < 2880 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago"; }
  function room(r) { var m = /FM\s*(\d+)/i.exec(r.r || ""); return r.c ? r.c * 100 + (m ? +m[1] : 99) : 1e9; }

  // ---------- equipment stats, read by the same shared model as the equipment card: "ATT 36 (+2)", then slots left.
  // An unconfirmed odd reading is withheld by the model and never written here.
  var SN = { ATT: "ATT", MATT: "M.ATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", ACC: "ACC", AVOID: "AVD", SPEED: "Speed", JUMP: "Jump", HP: "HP", MP: "MP", WDEF: "W.DEF", MDEF: "M.DEF", CRIT: "Crit", CRITDMG: "Crit dmg" }, MAIN = ["STR", "DEX", "INT", "LUK"], REF = null, REF_P = null;
  function refs() {
    if (!REF_P) REF_P = H.roll().then(function (j) { if (!j) return; REF = {}; (j.items || []).forEach(function (it) { REF[it.name] = it; }); Object.keys(VIEWS).forEach(function (k) { draw(VIEWS[k]); }); }, function () {});
    return REF_P;
  }
  function statsOf(r) {
    var x = r.x, rg = REF && REF[r.item]; if (!x || !rg || !window.EquipRoll) return null;
    var st = {}; Object.keys(x).forEach(function (k) { if (k[0] !== "_" && SN[k] && typeof x[k] === "number") st[k] = x[k]; });
    var pres = window.EquipRoll.shown(rg), head = pres.headline, left = x.SLOTS === undefined ? null : x.SLOTS, out = [], slots = null;
    // a cape or a pair of earrings sells on whichever main stat the copy has, so the highest one speaks for it
    var mains = head.filter(function (k) { return MAIN.indexOf(k) >= 0 && st[k]; }).sort(function (a, b) { return st[b] - st[a]; });
    // the stat this deal's typical price rests on comes first, whatever the item is usually known for
    (r.k && r.k !== "MDEF" && st[r.k] != null ? [r.k] : []).concat(head.filter(function (k) { return MAIN.indexOf(k) < 0 || k === mains[0]; }), pres.show || []).filter(function (k, n, a) { return SN[k] && a.indexOf(k) === n && (k === r.k || (pres.hide || []).indexOf(k) < 0); }).forEach(function (k) {
      if (st[k] == null || out.length > 2) return; var o = window.EquipRoll.split(rg, { slotsLeft: left, stats: st, confirmed: r.sure ? true : undefined }, k); if (o.cls === "invalid-input") return;
      var d = window.EquipRoll.display(o); if (d.withheld) return; if (d.slots_text) slots = d.slots_text; if (out.length && d.vs_base === "0") return;   // a second stat only when it differs from the base
      out.push({ t: SN[k] + " " + d.value + (d.base_known && d.vs_base != null ? " (" + (d.vs_base === "0" ? "Base" : d.vs_base) + ")" : ""), tone: d.base_known ? d.tone : "neutral" }); });
    if (slots) out.push({ t: slots, tone: "mut" }); return out;
  }

  // ---------- the numbers behind one row
  function work(r, S, fee) {
    var units = S.budget ? Math.min(r.q, Math.floor(S.budget / r.p)) : r.q, vv = (H && H.value && H.value(r)) || {}, cut = vv.cut == null ? null : vv.cut, back = cut == null ? null : r.typ * (1 - cut) * (1 - (fee || 0) / 100);
    return { r: r, units: units, cut: cut, no: vv.no || "", conf: vv.conf, speed: vv.speed, rank: vv.rank == null ? null : vv.rank, gross: (r.typ - r.p) * units, back: back, net: back == null ? null : (back - r.p) * units, ret: back == null ? null : (back - r.p) / r.p, off: 1 - r.p / r.typ };
  }
  // up: seen in the last 15 minutes. recent: in the last 2 hours. maybe: longer ago. The rest can't be bought.
  function can(st) { return st === "up" || st === "recent"; }
  function dead(st) { return !can(st) && st !== "maybe"; }
  var SAY = { up: "Seen ", recent: "Seen ", maybe: "Last seen ", reported: "Reported sold", mine: "You reported it sold", gone: "Gone", sold: "Sold " };
  var SPOKEN = { up: "seen for sale ", recent: "seen for sale ", maybe: "may be gone, last seen ", reported: "players reported it sold", mine: "you reported it sold", gone: "gone from the shop", sold: "sale confirmed " };
  function when(r, spoken) { var w = (spoken ? SPOKEN : SAY)[r.st]; return r.st === "reported" || r.st === "mine" || r.st === "gone" ? w : w + span(Date.now() - r.seen); }

  //         key: [column, phone button, first direction, words for each direction]
  var KEY = {
    net: ["Est. profit", "Est. profit", -1, "Highest profit", "Lowest profit"], ret: ["Return", "Return", -1, "Highest return", "Lowest return"],
    off: ["Under typical", "% under", -1, "Biggest % under typical", "Smallest % under typical"], p: ["Price", "Price", 1, "Dearest", "Cheapest"],
    t: ["Posted", "Newest", -1, "Newest", "Oldest"], seen: ["Last seen", "Last seen", -1, "Seen most recently", "Seen longest ago"],
    typ: ["Typical", "Typical", -1, "Highest typical", "Lowest typical"], q: ["Qty", "Quantity", -1, "Most in stock", "Fewest in stock"],
    item: ["Item", "Name", 1, "Name, Z to A", "Name, A to Z"], where: ["Where", "Location", 1, "Location, last channel first", "Location, Ch 1 first"]
  };
  var COLS = ["item", "p", "net", "ret", "off", "typ", "q", "where", "t", "seen"], PLAIN = ["item", "typ", "q", "where"];
  // the orders in Sort & filter: these as buttons, every other one in the list beside them. On a computer the column heads that
  // matter for a deal sort by a press too; PLAIN ones are read, not pressed, so the page has fewer things to press
  var QUICK = [["net", -1], ["ret", -1], ["off", -1], ["p", 1], ["t", -1], ["seen", -1]];
  function orderWord(k, dir) { return KEY[k][dir < 0 ? 3 : 4]; }
  function big(t) { return t.replace(/(^| )([a-z])(?=\w)/g, function (m, a, b, i, all) { return /^(to|in) /.test(all.slice(i + a.length)) ? m : a + b.toUpperCase(); }); }   // the words on a button; the same words in a sentence stay small
  function order(S) { var t = orderWord(S.k, S.dir); return t.indexOf(",") > 0 ? t : t + " first"; }
  // the four number filters: [setting, label, how it reads]
  var RANGE = [["p", "Price", M], ["net", "Est. profit", M], ["ret", "Return", function (v) { return v + "%"; }], ["off", "Under typical", function (v) { return v + "%"; }]];
  var AGE = [[0, "Any Time"], [10, "10m"], [60, "1h"], [360, "6h"]];
  var STEPS = [1e4, 2.5e4, 5e4, 1e5, 2.5e5, 5e5, 1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8, 5e8, 1e9, 0];
  // an unknown fee is never zero: say whether one was taken off
  function feeWord(short) { var f = H.fee(); return f ? "after " + (short ? "" : "your ") + f + "% fee" : "before fees"; }
  function fresh() { return { k: "net", dir: -1, all: false, budget: 0, age: 0, f: {} }; }
  function saved(kind) { var S = fresh(), o = null; try { o = (JSON.parse(localStorage.getItem("fm-deals") || "{}") || {})[kind]; } catch (e) {}
    if (o && KEY[o.k]) { S.k = o.k; S.dir = o.dir === 1 ? 1 : -1; S.all = o.all === true; S.budget = o.budget > 0 ? +o.budget : 0; S.age = AGE.some(function (a) { return a[0] === o.age; }) ? o.age : 0;
      RANGE.forEach(function (x) { var v = o.f && o.f[x[0]]; if (Array.isArray(v)) { var a = [v[0], v[1]].map(function (n) { return typeof n === "number" && isFinite(n) ? n : null; }); if (a[0] != null || a[1] != null) S.f[x[0]] = a; } }); }
    return S; }
  function keep(V) { try { var o = JSON.parse(localStorage.getItem("fm-deals") || "{}") || {}; o[V.kind] = V.S; localStorage.setItem("fm-deals", JSON.stringify(o)); } catch (e) {} }

  function val(w, k) { var r = w.r; return k === "net" || k === "ret" || k === "off" ? w[k] : k === "item" ? r.name.toLowerCase() : k === "where" ? room(r) : r[k]; }
  function inside(w, S) {
    if (S.budget && w.units < 1) return false;
    if (S.age && Date.now() - w.r.t > S.age * 6e4) return false;
    return RANGE.every(function (x) { var a = S.f[x[0]]; if (!a) return true; var v = x[0] === "p" ? w.r.p : x[0] === "net" ? w.net : w[x[0]] == null ? null : w[x[0]] * 100; if (v == null) return false; if (x[0] === "ret" || x[0] === "off") v = Math.round(v * 10) / 10; return (a[0] == null || v >= a[0]) && (a[1] == null || v <= a[1]); });
  }
  function sorted(L, S) {
    return L.sort(function (a, b) { var x = val(a, S.k), y = val(b, S.k), c = typeof x === "string" ? x.localeCompare(y) : (x || 0) - (y || 0); if ((x == null) !== (y == null)) return x == null ? 1 : -1; return S.dir * c || b.net - a.net || b.r.t - a.r.t; });
  }
  function pickRows(V) {
    var S = V.S, fee = H.fee(), L = V.rows.map(function (r) { return work(r, S, fee); }), F = L.filter(function (w) { return inside(w, S); });
    var on = sorted(F.filter(function (w) { return can(w.r.st); }), S), offs = sorted(F.filter(function (w) { return w.r.st === "maybe"; }), S).concat(sorted(F.filter(function (w) { return dead(w.r.st); }), S)), pin = on.filter(function (w) { return w.r.pin; })[0];
    if (pin) { on.splice(on.indexOf(pin), 1); on.unshift(pin); }
    return { on: on, off: offs };
  }

  // ---------- drawing: the controls are built once, only the list is redrawn, so typing and focus are never lost
  function build(V) {
    var h = V.host; h.textContent = ""; h.classList.add("dls");
    var bar = E("div", "dl-bar");
    V.fb = btn("dl-fb", "Sort & Filter", function () { V.open = !V.open; if (V.open) paint(V); else draw(V); if (V.open && V.tools) putTools(V); }); V.fb.setAttribute("aria-controls", "dl-fp-" + V.kind); bar.appendChild(V.fb);
    V.info = E("div", "dl-info"); bar.insertBefore(V.info, V.fb); h.appendChild(bar);
    // Escape closes the box, as on Prices: only while the keyboard is in it, or nowhere, and no shop map or item window is open over the list
    document.addEventListener("keydown", function (e) { var a = document.activeElement; if (e.key !== "Escape" || !V.open || !h.offsetHeight || document.querySelector(".pinpop") || document.body.classList.contains("sheet")) return; if (a !== V.fb && a !== document.body && !V.fp.contains(a)) return; V.open = false; draw(V); V.fb.focus({ preventScroll: true }); });
    V.fp = panel(V); V.fp.id = "dl-fp-" + V.kind; h.appendChild(V.fp);
    var t = E("table", "dl-t"), th = E("thead"), tr = E("tr"); V.heads = {};
    COLS.forEach(function (k) { var c = E("th", "c-" + k), b = btn("", "", function () { sortBy(V, k); }); c.scope = "col"; b.dataset.k = k; if (PLAIN.indexOf(k) < 0) c.appendChild(b); c.appendChild(E("span", "dl-hd")); V.heads[k] = c; tr.appendChild(c); });
    var x = E("th", "c-x"); x.appendChild(E("span", "dl-sr", "Details")); tr.appendChild(x); th.appendChild(tr); t.appendChild(th);
    V.tb = E("tbody"); V.tb.id = V.kind === "mega" ? "mega-rows" : "deal-rows"; t.appendChild(V.tb); h.appendChild(t);
    // more rows as the end of the list comes near; the button is there for a browser that can't watch for it, and for the keyboard
    V.next = btn("dl-next", "Show More Deals", function () { more(V); }); V.next.hidden = true; h.appendChild(V.next);
    if (window.IntersectionObserver) { V.io = new IntersectionObserver(function (L) { if (L[L.length - 1].isIntersecting && !V.next.hidden) { more(V); V.io.unobserve(V.next); V.io.observe(V.next); } }, { rootMargin: "900px 0px" }); V.io.observe(V.next); }
    V.none = E("div", "empty dl-none"); V.none.hidden = true; h.appendChild(V.none);
    V.past = E("div", "dl-past"); V.past.hidden = true; h.appendChild(V.past);   // on a narrow phone the way to older and sold deals stands after the ones for sale, so more of those fit the first screen
    V.out = E("div", "dl-out"); V.out.hidden = true; h.appendChild(V.out);   // after the last deal, or under "No deals match"
    // the layout follows the width there is and the size text is set to
    V.probe = E("span", "dl-probe", "M"); V.probe.setAttribute("aria-hidden", "true"); h.appendChild(V.probe);
    if (window.ResizeObserver) { var due = 0; V.ro = new ResizeObserver(function () { if (!due) due = requestAnimationFrame(function () { due = 0; layout(V); }); });   // next frame: changing the layout inside the callback makes Safari report a loop
      V.ro.observe(h); } else window.addEventListener("resize", function () { layout(V); });
    window.addEventListener("scroll", function () { spot(V); }, { passive: true });
    V.say = E("div", "dl-sr"); V.say.setAttribute("role", "status"); h.appendChild(V.say);
  }
  function layout(V) {
    var w = V.host.clientWidth; if (!w) { V.at = null; return; } var k = Math.max(1, (parseFloat(getComputedStyle(V.probe).fontSize) || 16) / 16), n = w / k, c = n >= 1186 ? "dl-w3" : n >= 720 ? "dl-w2" : n >= 600 ? "dl-w1 dl-mid" : "dl-w1" + (n < 262 ? " dl-w0" : n < 330 ? " dl-nr" : "") + (n < 372 ? " dl-sm" : "");
    if (V.k !== k) { V.k = k; V.late = true; V.host.style.setProperty("--k", k.toFixed(2)); }   // the place and seller column grows with the text
    if (V.lay !== c) ["dl-w0", "dl-nr", "dl-sm", "dl-mid", "dl-w1", "dl-w2", "dl-w3"].forEach(function (x) { V.host.classList.toggle(x, (" " + c + " ").indexOf(" " + x + " ") >= 0); });
    if (V.lay !== c || V.wide !== w || V.late) { V.lay = c; names(V); }
    if (V.wide && V.wide !== w) { stay(V); if (H.held) H.held(); } V.wide = w;   // the list's own width: Safari gives a wrong window width for a moment while a phone folds
  }
  // folding a phone or turning it makes every row higher or lower. The opened deal, or else the first one in sight, stays where
  // it was: noted at every step of scrolling, because a phone can be folded while the list still glides, put back once the rows have their new height
  function note(V) { clearTimeout(V.nt); V.nt = setTimeout(function () { spot(V); }, 120); }   // after a redraw, once the rows have settled
  function spot(V) {
    if (!V.host.clientWidth || V.wide !== V.host.clientWidth) return; var b = V.tb.getBoundingClientRect(), H = window.innerHeight, x = b.left + b.width / 2, tr = null, y, e;
    var ex = V.exp && rowOf(V, V.exp), r = ex && ex.getBoundingClientRect(); if (r && r.bottom > 0 && r.top < H - 60) tr = ex;
    if (!tr && b.top > 0) { V.at = null; return; }   // the list's own start is in sight: nothing to hold. An item window over the list leaves the note as it was
    for (y = 8; !tr && y < H; y += 12) { e = document.elementFromPoint(x, y); e = e && e.closest && e.closest("tr[data-item]"); if (e && V.tb.contains(e)) { r = e.getBoundingClientRect(); if (r.top < y - 13 && e.nextSibling && e.nextSibling.dataset.item) e = e.nextSibling; tr = e; } }
    if (tr) V.at = { id: tr.dataset.id, y: tr.getBoundingClientRect().top }; }
  function rowOf(V, id) { return [].filter.call(V.tb.children, function (e) { return e.dataset.id === id; })[0]; }
  function stay(V) {
    var a = V.at, tr = a && rowOf(V, a.id); if (!tr) return; var H = window.innerHeight, y = tr.getBoundingClientRect().top;
    if (!window.scrollY && y < H / 2) return;   // at the top of the page and still in sight
    window.scrollBy({ top: y - Math.max(0, Math.min(a.y, H / 2)), behavior: "instant" });
  }
  function box(label, ph, get, set) {
    var i = E("input"); i.type = "text"; i.inputMode = "text"; i.autocomplete = "off"; i.autocapitalize = "characters"; i.spellcheck = false; i.placeholder = ph; i.setAttribute("aria-label", label); i.enterKeyHint = "done";
    i.fill = function () { if (document.activeElement !== i) { i.value = get(); i.removeAttribute("aria-invalid"); } };
    // read as you type; what isn't a number is marked and never used
    i.addEventListener("input", function () { var v = amount(i.value); if (v !== v) i.setAttribute("aria-invalid", "true"); else { i.removeAttribute("aria-invalid"); set(v); } });
    i.addEventListener("keydown", function (e) { if (e.key === "Enter") i.blur(); });
    i.addEventListener("blur", function () { if (amount(i.value) === amount(i.value)) { i.value = get(); i.removeAttribute("aria-invalid"); } });
    return i;
  }
  // the board's own kind, class and watchlist controls stand under the orders
  function putTools(V) { V.fp.insertBefore(V.tools, V.so.nextSibling); }
  // choosing an order closes the box, so the sorted list is what you see next. The list of further orders stays open for the arrow keys
  function pick(V, k, dir, shut) { V.S.k = k; V.S.dir = dir; keep(V); if (shut) V.open = false; redo(V); if (shut) V.fb.focus({ preventScroll: true }); }
  function sorts(V) {
    var g = V.so = E("div", "dl-g dl-so"), op = E("div", "dl-op"); g.setAttribute("role", "group"); g.setAttribute("aria-label", "Sort by"); g.appendChild(E("b", null, "Sort by"));
    QUICK.forEach(function (q) { var b = btn("", q[0] === "off" ? "Biggest % Under" : big(orderWord(q[0], q[1])), function () { pick(V, q[0], q[1], true); }); b.dataset.k = q[0]; b.dataset.o = q.join(":"); op.appendChild(b); });
    var sel = V.sel = E("select"), o0 = E("option", null, "More Ways to Sort"); sel.setAttribute("aria-label", "More Ways to Sort"); o0.value = ""; sel.appendChild(o0);
    COLS.slice(1).concat("item").forEach(function (k) { var d = KEY[k][2]; [d, -d].forEach(function (dir) { if (QUICK.some(function (q) { return q[0] === k && q[1] === dir; })) return; var o = E("option", null, big(orderWord(k, dir))); o.value = k + ":" + dir; sel.appendChild(o); }); });
    sel.addEventListener("change", function () { var v = sel.value.split(":"); if (v[1]) pick(V, v[0], +v[1], window.matchMedia && matchMedia("(pointer: coarse)").matches); else paint(V); });
    op.appendChild(sel); g.appendChild(op); return g;
  }
  function panel(V) {
    var f = E("div", "dl-fp"), S = V.S; V.inputs = []; f.appendChild(sorts(V));
    var g = E("div", "dl-g"), top = E("div", "dl-l"); top.appendChild(E("b", null, "My budget")); g.appendChild(top);
    var bi = box("My budget in mesos, for example 500K, 15M or 1.5B", "Any, 15M, 1.5B", function () { return V.S.budget ? M(V.S.budget) : ""; }, function (v) { V.S.budget = v || 0; changed(V); }); bi.dataset.f = "budget";
    var sl = E("input"); sl.type = "range"; sl.min = 0; sl.max = STEPS.length - 1; sl.step = 1; sl.setAttribute("aria-label", "My budget");
    sl.fill = function () { var at = STEPS.length - 1; if (V.S.budget) for (at = 0; at < STEPS.length - 2 && STEPS[at] < V.S.budget; at++); sl.value = at; sl.setAttribute("aria-valuetext", V.S.budget ? M(V.S.budget) + " mesos" : "Any amount"); };
    sl.addEventListener("input", function () { V.S.budget = STEPS[+sl.value]; bi.value = V.S.budget ? M(V.S.budget) : ""; changed(V); });
    var bl = E("div", "dl-bud"); bl.appendChild(bi); bl.appendChild(sl); g.appendChild(bl); f.appendChild(g); V.inputs.push(bi, sl);
    var rg = E("div", "dl-g dl-rg"); RANGE.forEach(function (x) {
      var l = E("div", "dl-r"); l.appendChild(E("span", null, x[1]));
      [0, 1].forEach(function (n) { var i = box((n ? "Highest " : "Lowest ") + x[1].toLowerCase(), n ? "Max" : "Min", function () { var a = V.S.f[x[0]]; return a && a[n] != null ? x[2](a[n]) : ""; }, function (v) { var a = V.S.f[x[0]] || [null, null]; a[n] = v; if (a[0] == null && a[1] == null) delete V.S.f[x[0]]; else V.S.f[x[0]] = a; changed(V); }); i.dataset.f = x[0] + n; V.inputs.push(i); l.appendChild(i); });
      rg.appendChild(l); }); f.appendChild(rg);
    var ag = E("div", "dl-g"); ag.appendChild(E("b", "dl-l", V.kind === "mega" ? "Posted in the last" : "Seen in the last")); var op = E("div", "dl-op"); V.ages = AGE.map(function (a) { var b = btn("", a[1], function () { V.S.age = a[0]; changed(V); }); b.dataset.age = a[0]; op.appendChild(b); return b; }); ag.appendChild(op); f.appendChild(ag);
    var fe = E("label", "dl-g dl-fee"); fe.appendChild(E("b", null, "Sale fee")); var fi = E("input"); fi.type = "text"; fi.inputMode = "decimal"; fi.setAttribute("aria-label", "Sale fee percent"); fi.fill = function () { if (document.activeElement !== fi) fi.value = H.fee() ? H.fee() + "%" : ""; }; fi.placeholder = "Not set";
    fi.addEventListener("input", function () { var v = amount(fi.value); if (v !== v) { fi.setAttribute("aria-invalid", "true"); return; } fi.removeAttribute("aria-invalid"); H.setFee(Math.max(0, Math.min(50, v || 0))); draw(V); }); fe.appendChild(fi); fe.appendChild(E("small", null, "No fee is confirmed yet, so profits are shown before fees. Enter yours to take it off.")); f.appendChild(fe); V.inputs.push(fi);
    V.oldb = btn("dl-oldb", "", function () { older(V, true); }); f.appendChild(V.oldb);   // a long list has its own button far down
    return f;
  }
  function changed(V) { keep(V); redo(V); }
  function sortBy(V, k) { var S = V.S; if (S.k === k) S.dir = -S.dir; else { S.k = k; S.dir = KEY[k][2]; } keep(V); redo(V); }
  function clear(V) { var S = V.S; S.budget = 0; S.age = 0; S.f = {}; if (H.clearTools && V.tools) H.clearTools(); keep(V); redo(V); }
  function chips(V) {
    var S = V.S, a = (V.tags || []).slice(), add = function (t, f) { a.push([t, f]); };   // what the board's own controls leave out comes first
    if (S.budget) add("Budget " + M(S.budget), function () { S.budget = 0; });
    RANGE.forEach(function (x) { var v = S.f[x[0]]; if (v) add(x[1] + " " + (v[0] != null && v[1] != null ? x[2](v[0]) + " to " + x[2](v[1]) : v[0] != null ? x[2](v[0]) + " or more" : "up to " + x[2](v[1])), function () { delete S.f[x[0]]; }); });
    if (S.age) add((V.kind === "mega" ? "Posted" : "Seen") + " in the last " + AGE.filter(function (g) { return g[0] === S.age; })[0][1], function () { S.age = 0; });
    return a;
  }
  // the sort buttons, column heads, filter button and boxes show what is set
  function paint(V) {
    var S = V.S, ar = S.dir < 0 ? " \u2193" : " \u2191", n = chips(V).length;
    var q = 0; [].forEach.call(V.so.querySelectorAll("button"), function (b, i) { var on = QUICK[i][0] === S.k && QUICK[i][1] === S.dir; if (on) q = 1; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    V.sel.value = q ? "" : S.k + ":" + S.dir; V.sel.classList.toggle("on", !q);
    COLS.forEach(function (k) { var c = V.heads[k], on = k === S.k && !V.few, b = c.querySelector("button"); [b, c.lastChild].forEach(function (e, n) { if (!e) return; e.hidden = !!b && !n === !!V.few; e.textContent = KEY[k][0] + (on ? ar : ""); if (k === "net" || k === "ret") e.appendChild(E("small", null, feeWord())); }); c.classList.toggle("on", on); if (on) c.setAttribute("aria-sort", S.dir < 0 ? "descending" : "ascending"); else c.removeAttribute("aria-sort"); });
    V.fb.textContent = "Sort & Filter" + (n ? " (" + n + ")" : ""); V.fb.classList.toggle("on", !!n || !!V.open); V.fb.setAttribute("aria-expanded", !!V.open); V.fp.hidden = !V.open;
    V.inputs.forEach(function (i) { i.fill(); }); V.ages.forEach(function (b) { var on = +b.dataset.age === S.age; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  }
  function td(c, kid) { var t = E("td", "c-" + c); if (kid != null) t.appendChild(typeof kid === "string" ? document.createTextNode(kid) : kid); return t; }
  function mz(v, plus, f) { return E("span", "num mz", (plus && v > 0 ? "+" : "") + (f || M)(v)); }
  function row(V, w) {
    var r = w.r, gone = dead(r.st), tr = E("tr", (gone ? "dl-dead " : "") + "dl-" + r.st + (r.pin ? " pinned" : "")); tr.dataset.item = r.item; tr.dataset.id = r.id; tr.tabIndex = 0;
    var it = E("div", "dl-it"), ic = E("span", "dl-ic"), im = H.icon(r.item); if (im) ic.appendChild(im); it.appendChild(ic);
    var nm = E("div", "dl-nm"), b = E("b", null, r.name + (r.q > 1 ? " \u00d7" + r.q.toLocaleString("en-US") : "")); nm.appendChild(b);
    if (r.eq || r.roll) { var ss = E("small", "dl-ss"); stats(r, ss); nm.appendChild(ss); }
    if (r.pin) nm.appendChild(E("small", "dl-tag", "From your alert")); if (r.ask) nm.appendChild(E("small", "dl-tag", "vs asking prices"));
    it.appendChild(nm); tr.appendChild(td("item", it));
    var p = E("span"); p.appendChild(mz(r.p)); if (r.q > 1) p.appendChild(E("small", null, " each")); tr.appendChild(td("p", p));
    var n = td("net", w.net == null ? E("small", null, "No estimate") : mz(w.net, true, M3)); if (w.net == null) n.title = w.no; else if (gone) n.insertBefore(E("small", null, "was "), n.firstChild); else n.appendChild(E("i", "dl-ph", " est.")); if (w.net != null) n.appendChild(E("i", "dl-fw dl-f2", feeWord(true))); n.classList.toggle("dn", w.net != null && w.net <= 0); tr.appendChild(n);
    var rt = E("b", null, w.ret == null ? "" : (w.ret > 0 ? "+" : w.ret < 0 ? "\u2212" : "") + Math.abs(Math.round(w.ret * 100)) + "%"); var rw = E("span"); rw.appendChild(rt); if (w.ret != null) rw.appendChild(E("i", "dl-ph dl-fw dl-f1", " " + feeWord(true))), rw.appendChild(E("i", "dl-ph dl-rw", " return")); tr.appendChild(td("ret", rw));
    var of = E("span", "dl-off", Math.abs(Math.round(w.off * 100)) + "%"); of.appendChild(E("i", w.off < 0 ? "" : "dl-ph", w.off < 0 ? " over" : " under")); of.appendChild(E("i", "dl-ph dl-ty", " " + M(r.typ))); tr.appendChild(td("off", of));
    tr.appendChild(td("typ", mz(r.typ))); tr.appendChild(td("q", r.q.toLocaleString("en-US")));
    var wh = E("div", "dl-wh"); wh.appendChild(H.pin(r)); wh.appendChild(E("span", "dl-s" + (!r.s || /^name not read$/i.test(r.s) ? " dl-s0" : ""), r.s || "Name not read")); tr.appendChild(td("where", wh));
    tr.appendChild(td("t", "")); var sn = td("seen", E("span", "dl-st")), tv = H.tv && H.tv(r); if (tv) { sn.appendChild(tv); tr.classList.add("dl-tv"); } tr.appendChild(sn);   // read from a stream: the broadcast at that moment
    var x = btn("dl-x", "", function (e) { e.stopPropagation(); V.exp = V.exp === r.id ? null : r.id; draw(V); var a = V.tb.querySelector('tr[data-id="' + r.id + '"] .dl-x'); if (a) a.focus({ preventScroll: true }); }); x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'; x.setAttribute("aria-label", "How the profit for " + r.name + " is worked out"); x.setAttribute("aria-expanded", V.exp === r.id); tr.appendChild(td("x", x));
    clock(tr, w);
    var open = function (e) { if (e.target.closest && e.target.closest("button, a, .pin, .pinpop")) return; H.open(r); };
    tr.addEventListener("click", open); if (H.tip && V.exp !== r.id) H.tip(it, r);   // over the item only: on the row it covered the prices and the open details
    return tr;
  }
  // the parts of a row that change by the minute
  function clock(tr, w) {
    var r = w.r, set = function (e, t) { if (e.textContent !== t) e.textContent = t; }; set(tr.querySelector(".c-t"), span(Date.now() - r.t)); set(tr.querySelector(".dl-st"), when(r));
    tr.setAttribute("aria-label", r.name + ", " + M(r.p) + " mesos" + (r.q > 1 ? " each" : "") + ", " + (dead(r.st) ? "no longer available, was " : can(r.st) ? "" : "may be gone, ") + (w.net == null ? "no profit estimate" : "estimated profit " + feeWord() + " " + M(w.net)) + ", " + Math.abs(Math.round(w.off * 100)) + (w.off < 0 ? "% over typical, " : "% under typical, ") + when(r, true));
  }
  // everything else a row shows: while this stays the same the row on the page is kept as it is
  function face(V, w) {
    var r = w.r, L = statsOf(r); return JSON.stringify([r.st, !!r.pin, r.q, r.name, r.roll, !!r.ask, r.p, r.typ, w.net, w.ret, w.no, feeWord(), w.off, r.s, r.c, r.r, r.l ? r.l.t : 0, r.l && r.l.stream ? r.l.v || 1 : 0, r.x ? !!REF : 0, L && L.map(function (s) { return [s.t, s.tone]; }), V.exp === r.id]);
  }
  function stats(r, box) {
    var L = statsOf(r); if (r.x && !REF) refs(); box.textContent = "";
    if (!L) { box.textContent = r.x && !REF ? "\u00a0" : r.roll || "Stats not read"; return; }
    if (!L.length) { box.textContent = "Stats not read"; return; }
    L.forEach(function (s, n) { if (n) box.appendChild(document.createTextNode(" ")); box.appendChild(E("span", s.tone ? "dl-" + s.tone : "", s.t)); });
  }
  function detail(V, w) {
    var r = w.r, tr = E("tr", "dl-xr"), t = E("td"), dl = E("dl"); t.colSpan = COLS.length + 1; var fee = H.fee();
    [["You pay", M(r.p * w.units) + (w.units > 1 || r.q > 1 ? " (" + w.units.toLocaleString("en-US") + (w.units < r.q ? " of " + r.q.toLocaleString("en-US") : "") + ")" : "")], ["Typical", M(r.typ) + (r.q > 1 ? " each" : "")], ["Gross margin", (w.gross > 0 ? "+" : "") + M(w.gross)],
      w.net == null ? null : ["Resale estimate", M(w.back) + (r.q > 1 ? " each" : "") + " (" + (w.cut ? trim(w.cut * 100, 1) + "% under typical" : "at typical") + (fee ? ", less your " + fee + "% fee" : "") + ")"], w.net == null ? null : ["Estimated profit " + feeWord(), (w.net > 0 ? "+" : "") + M(w.net)], w.net == null ? null : ["Return", Math.round(w.ret * 100) + "%"], w.conf ? ["How sure", w.conf] : null, w.speed ? ["Usually sells in", w.speed] : null, ["Seller", r.s || "Name not read", 1], ["Typical rests on", r.ev || (r.ask ? "asking prices" : "recent sales")], ["Posted", span(Date.now() - r.t)]]
      .filter(Boolean).forEach(function (x) { var d = E("div", x[2] ? "dl-nx" : ""); d.appendChild(E("dt", null, x[0])); d.appendChild(E("dd", null, x[1])); dl.appendChild(d); });
    t.appendChild(dl); t.appendChild(E("p", null, w.net == null ? w.no : "An estimate if resold at " + M(w.back) + ", not a promise. Prices move and it may take time to sell.")); tr.appendChild(t); return tr;
  }
  var PAGE = 60;
  function nodes(V, from, to, kept) {
    var out = []; for (var i = from; i < to; i++) { var w = V.todo[i]; if (!w.r) { out.push(w); continue; }
      var k = face(V, w), tr = kept && kept[w.r.id]; if (tr && tr.face === k) { clock(tr, w); delete kept[w.r.id]; } else { tr = row(V, w); tr.face = k; } out.push(tr); if (V.exp === w.r.id) out.push(detail(V, w)); }
    V.drawn = to; V.next.hidden = to >= V.todo.length; return out;
  }
  function more(V) { var fr = document.createDocumentFragment(), L = nodes(V, V.drawn, Math.min(V.todo.length, V.drawn + PAGE)); L.forEach(function (e) { fr.appendChild(e); }); V.tb.appendChild(fr); names(V, L); }
  // rows that still say the same stay where they are, so a refresh far down a long list doesn't stall the page
  function place(V, n) {
    var tb = V.tb, kept = {}, L, cur; [].forEach.call(tb.children, function (e) { if (e.dataset.id) kept[e.dataset.id] = e; });
    L = nodes(V, 0, Math.min(V.todo.length, n), kept); L.forEach(function (e) { e.stay = true; });
    [].slice.call(tb.children).forEach(function (e) { if (!e.stay) tb.removeChild(e); }); cur = tb.firstChild;
    L.forEach(function (e) { e.stay = false; if (e === cur) cur = cur.nextSibling; else tb.insertBefore(e, cur); }); names(V);
  }
  // a seller's name is never broken in two, nor run into "Seen", while there is room for it: on a narrow phone it then stands above "Seen", both beside the place
  // Beside a long price ("136.4K each") "under" and "before fees" go to a second line: one used to lie on the other
  function names(V, L) {   // L: the rows just added, or all of them
    L = L || V.tb.children;
    [].forEach.call(L, function (e) { e.classList.remove("dl-tw"); });
    var R = [].filter.call(L, function (e) { var s = e.dataset.id && e.querySelector(".dl-s:not(.dl-s0)"); if (s) e.classList.remove("dl-lg"); return s && s.textContent.length > 7; }), two = function (e) { var s = e.querySelector(".dl-s"); return s.offsetHeight > parseFloat(getComputedStyle(s).fontSize) * 1.7; };
    V.late = !V.host.clientWidth; if (V.late || !/dl-w[12]/.test(V.lay)) return;
    [].filter.call(L, function (e) { var o = e.dataset.id && e.querySelector(".c-off"); return o && o.scrollWidth > o.clientWidth && e.querySelector(".c-ret").offsetWidth; }).forEach(function (e) { e.classList.add("dl-tw"); });
    if (!/dl-w1/.test(V.lay) || /dl-mid|dl-w0/.test(V.lay)) return;
    R = R.filter(function (e) { var t = e.querySelector(".dl-st"); return two(e) || t && e.querySelector(".dl-s").getBoundingClientRect().right > t.getBoundingClientRect().left - 4; }); R.forEach(function (e) { e.classList.add("dl-lg"); }); R.filter(two).forEach(function (e) { e.classList.remove("dl-lg"); });
  }
  // older and sold deals, shown or hidden. From the end of the list the keyboard goes on to the first of them, where the button stood
  function older(V, end) {
    var S = V.S, box = V.open; S.all = !S.all; if (end) V.open = false; keep(V); var n = V.todo.length; if (end) { V.drawn = Math.max(V.drawn, n + 2); draw(V); } else redo(V);
    var e = end && V.tb.querySelector(".dl-div") && V.tb.querySelector(".dl-div").nextSibling; if (e && box) e.previousSibling.scrollIntoView({ block: "start", behavior: "instant" }); if (e) e.focus({ preventScroll: true }); else (V.info.querySelector(".dl-all") || V.fb).focus({ preventScroll: true });
  }
  // a new order or filter starts again from the first page
  function redo(V) { V.drawn = 0; draw(V); }
  function draw(V) {
    var S = V.S, R = pickRows(V), old = S.all ? R.off : [], tb = V.tb, a = document.activeElement, was = a && a.tagName === "TR" && tb.contains(a) ? a.dataset.id : null; if (!V.lay) layout(V);
    // one or two deals need no sorting. Never taken away while it has the focus, nor while a filter is being set: they would jump under the finger. New words in the search, or closing the filters, decide again
    var words = (V.look && V.look[2]) || "", typed = words !== V.words; V.words = words;
    if ((!V.open || typed) && !(a && a.closest && a.closest(".dl-so, .dl-t thead") && V.host.contains(a))) V.few = R.on.length + old.length < 3; paint(V); tb.className = "dl-by-" + S.k;
    // the whole list, in order; a busy day holds over a thousand deals, so only the first PAGE are drawn and more() adds the rest on the way down
    var todo = R.on.slice();
    [["Not seen in the last 2 hours", function (w) { return !dead(w.r.st); }], ["Sold or gone", function (w) { return dead(w.r.st); }]].forEach(function (g) {
      var L = old.filter(g[1]); if (!L.length) return; var d = E("tr", "dl-div"), c = E("th", null, g[0] + " (" + L.length + ")"); c.colSpan = COLS.length + 1; c.scope = "rowgroup"; d.appendChild(c); todo.push(d); todo = todo.concat(L); });
    var n = Math.max(PAGE, V.drawn || 0), hold = V.exp ? todo.findIndex(function (w) { return w.r && w.r.id === V.exp; }) + 1 : 0; V.todo = todo; place(V, Math.max(n, hold)); if (was && document.activeElement !== a) { var f = tb.querySelector('tr[data-id="' + was + '"]'); if (f) f.focus({ preventScroll: true }); }
    // one line: how many can be bought now, the way to the rest, and the filters that are on
    var hid = V.rows.length - R.on.length - R.off.length, C = chips(V), inf = V.info, held = a && inf.contains(a) ? a.getAttribute("aria-label") || "." + a.classList[0] : ""; inf.textContent = "";   // held: the button there that has the focus, which the rebuilt line gives back
    if (V.rows.length) {
      inf.appendChild(E("span", "dl-n", R.on.length + (R.on.length === 1 ? " deal" : " deals") + " available now")); if (!V.few) inf.appendChild(E("span", "dl-ord", order(S))); if (H.fee()) inf.appendChild(E("span", "dl-fw", "Est. profit " + feeWord()));   // your own fee is said here too; "before fees" already stands in every row

      if (R.off.length) inf.appendChild(btn("dl-all" + (S.all ? "" : " dl-show"), S.all ? "Hide older and sold" : "Show " + R.off.length + " older or sold", function () { older(V); }));
    }
    V.past.textContent = ""; V.past.hidden = S.all || !R.off.length; if (!V.past.hidden) V.past.appendChild(btn("dl-again", "Show " + R.off.length + " older or sold", function () { older(V, true); }));
    V.oldb.hidden = V.past.hidden; V.oldb.textContent = "Show " + R.off.length + " older or sold";
    C.forEach(function (c) { var b = btn("dl-chip", c[0] + " \u2715", function () { c[1](); keep(V); redo(V); V.fb.focus({ preventScroll: true }); }); b.setAttribute("aria-label", "Remove filter: " + c[0]); inf.appendChild(b); });
    if (C.length) inf.appendChild(btn("dl-clr", "Clear All", function () { clear(V); V.fb.focus({ preventScroll: true }); }));
    if (held && document.activeElement !== a) { var h = Array.prototype.find.call(inf.querySelectorAll("button"), function (e) { return held.charAt(0) === "." ? e.classList.contains(held.slice(1)) : e.getAttribute("aria-label") === held; }); if (h) h.focus({ preventScroll: true }); }
    inf.hidden = !V.rows.length && !C.length; V.so.hidden = !V.rows.length || V.few; V.fb.hidden = !V.rows.length && !V.tools; if (V.fb.hidden) V.fp.hidden = true;   // nothing to sort or filter yet
    var none = !R.on.length && !old.length; V.none.hidden = !none; tb.parentNode.hidden = none;
    var find = V.look && V.look[2], why = !V.rows.length && V.why, cut = !why && C.length && (hid || !V.rows.length && V.tags && V.tags.length);   // filters are why nothing shows
    var lost = none && !why && !cut && find && !V.rows.length ? "No deals match \u201c" + (find.length > 40 ? find.slice(0, 39) + "\u2026" : find) + "\u201d" : "";   // or the words in the search box are
    V.out.textContent = ""; V.out.hidden = !find; if (find) V.out.appendChild(btn("dl-look", V.look[0], V.look[1]));
    if (none) { V.none.textContent = ""; var ms = why ? why : cut ? null : lost ? [lost, "Nothing on this list has these words right now."] : V.msg, st = E("strong", null, ms && !V.rows.length ? ms[0] : cut ? "No deals match your filters" : "Nothing available right now"); V.none.appendChild(st);
      V.none.appendChild(document.createTextNode(ms && !V.rows.length ? ms[1] || "" : cut ? (S.budget ? "Raise your budget or clear a filter." : "Clear a filter to see more.") : "New deals show here as soon as a scanner finds them."));
      if (ms && ms[2] && !V.rows.length) V.none.appendChild(btn("dl-again", "Try again", ms[2])); }
    V.say.textContent = V.rows.length ? R.on.length + (R.on.length === 1 ? " deal" : " deals") + " available" + (V.few ? "" : ", " + order(S).toLowerCase()) : why ? why[0] : cut ? "No deals match your filters" : lost ? "No deals match" : "";
    note(V); V.shown = { on: R.on, off: old }; if (H.count) H.count(V.kind, !V.rows.length ? null : R.on.length, V.rows.length);
  }
  window.FMDEALS = {
    init: function (h) { H = h; },
    // kind: mega or best. rows: see board.js dealRow(). opt.msg: what to say when there are none. opt.tools: the board's
    // own kind, class and watchlist controls, shown inside Sort & filter. opt.tags: what those controls leave out, [words, undo]. opt.look: the search shortens the deals, and this is the way to every price for the same words, [button, go, words]
    render: function (kind, host, rows, opt) {
      var V = VIEWS[kind]; opt = opt || {};
      if (!V || V.host !== host) { V = VIEWS[kind] = { kind: kind, host: host, S: saved(kind), open: false, exp: null, rows: [] }; build(V); }
      // two scanners reading one deal at the same moment can record it twice: one row for it
      var had = {}; V.rows = rows.filter(function (r) { if (!(r.p > 0 && r.typ > 0) || had[r.id]) return false; return had[r.id] = true; }); V.msg = opt.msg; V.tools = opt.tools || null; V.tags = opt.tags || []; V.look = opt.look || null; V.why = opt.why || null;
      if (V.tools && V.tools.parentNode !== V.fp) putTools(V);
      draw(V);
    },
    _: { est: function (r) { return work(r, { budget: 0 }, H.fee()); }, stats: statsOf, refs: refs, SN: SN, amount: amount, work: work, M: M, can: can, views: VIEWS, val: val, KEY: KEY }
  };
})();
