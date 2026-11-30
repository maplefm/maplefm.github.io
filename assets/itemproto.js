// Item page prototypes (Part 2 of the Nov 29 2026 prompt). Test branch only: nothing here is merged or live.
// Built from the board's own parts (window.fmProto: its listing rows, price ladder and live data) so what shows is
// real: real sellers, prices, rolls, rooms and sales. Three layouts:
//   ?proto=A  stat family first: family chips, an amount row, price sorting
//   ?proto=B  grouped by grade: the Price by grade tiles, each opening its own listings and sales
//   ?proto=C  "what are you after": one family and a minimum amount, with that family's price by amount beside it
//   ?proto=card  the board's card with the "Prices by stat" button and "Open full page" link
// Use: /?proto=A&item=Emerald%20Earrings[&w=zenith]
(function () {
  var P = window.fmProto, sp = new URLSearchParams(location.search), MODE = (sp.get("proto") || "A").toUpperCase(), NAME = sp.get("item") || "Emerald Earrings";
  var FAM = {   // one colour and one shape per stat, always with its name beside it (never colour alone)
    STR: ["Strength", "sq"], DEX: ["Dexterity", "tri"], INT: ["Intelligence", "dia"], LUK: ["Luck", "clv"], ATT: ["Attack", "swd"], MATT: ["Magic attack", "star"],
    CRIT: ["Crit rate", "bolt"], CRITDMG: ["Crit damage", "bolt"], ACC: ["Accuracy", "eye"], AVOID: ["Avoid", "wing"], HP: ["HP", "heart"], MP: ["MP", "drop"],
    DEF: ["Defense", "shield"], MDEF: ["Magic defense", "shield"], SPEED: ["Speed", "wing"], JUMP: ["Jump", "wing"], TOTAL: ["All stats", "star"], CLEAN: ["Clean", "ring"], NOGAIN: ["Slots used, no gain", "ring"]
  };
  var SHAPE = { sq: "M3 3h10v10H3z", tri: "M8 2l6 11H2z", dia: "M8 1l6 7-6 7-6-7z", clv: "M8 2a3 3 0 0 1 3 3 3 3 0 0 1 0 6 3 3 0 0 1-6 0 3 3 0 0 1 0-6 3 3 0 0 1 3-3z", swd: "M12 1h3v3L7 12l-3-3zM2 11l3 3-2 1-2-2z",
    star: "M8 1l2 5h5l-4 3 2 6-5-4-5 4 2-6-4-3h5z", bolt: "M9 1L3 9h4l-1 6 6-8H8z", eye: "M1 8c2-4 12-4 14 0-2 4-12 4-14 0zm7-2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", wing: "M2 12c3-8 9-10 12-10-1 6-5 10-12 10z",
    heart: "M8 14L2 8a3.5 3.5 0 0 1 6-4 3.5 3.5 0 0 1 6 4z", drop: "M8 1c3 5 5 7 5 9a5 5 0 0 1-10 0c0-2 2-4 5-9z", shield: "M8 1l6 2v5c0 4-3 6-6 7-3-1-6-3-6-7V3z", ring: "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zm0 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6z" };
  function $(id) { return document.getElementById(id); }
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function M(n) { return P.short(n); }
  function famKey(k) { return FAM[k] ? k : "TOTAL"; }
  function icon(k) { var s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "fi"); var p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", SHAPE[FAM[famKey(k)][1]]); s.appendChild(p); return s; }
  function badge(k, txt) { var b = el("span", "fbadge f-" + famKey(k)); b.appendChild(icon(k)); b.appendChild(document.createTextNode(txt)); return b; }
  function when(t) { var d = new Date(t); return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); }

  // ---- data: every listing and sale of the item, each with its stat family and amount from the board's own grades
  function model(i) {
    var LD = i.equip ? P.ladderOf(i) : null, fams = [], fam = {};
    function info(l) {
      if (!LD) return null;
      var out = [];
      LD.stats.forEach(function (k) {
        (LD.views[k] || []).forEach(function (g) {
          var hit = g.sold.indexOf(l) >= 0 || g.asks.indexOf(l) >= 0; if (!hit) return;
          if (/^C\|$/.test(g.id)) out.push({ k: "CLEAN", n: 0, g: g, name: "Clean" });
          else if (/^C\|/.test(g.id)) out.push({ k: "CLEAN", n: 0, g: g, name: g.name, nat: true });
          else if (g.id === "S|0") out.push({ k: "NOGAIN", n: 0, g: g, name: "Slots used, no gain" });
          else {
            var m = /^S\|([A-Z]+)\|(\d+)/.exec(g.id) || /^W[CS]\|(\d+)/.exec(g.id), part = (g.parts || []).filter(function (pt) { return pt.sold.indexOf(l) >= 0 || pt.asks.indexOf(l) >= 0; })[0];
            if (/^W/.test(g.id)) { out.push({ k: LD.key, n: Number(m[1]), g: g, name: g.name, wep: /^WC/.test(g.id) ? "clean" : "scrolled" }); if (/^WC/.test(g.id)) out.push({ k: "CLEAN", n: 0, g: g, name: g.name, nat: true }); }
            else out.push({ k: m[1], n: part ? part.sv - 10 : Number(m[2]), g: g, name: part ? part.name : g.name });
          }
        });
      });
      var seen = {}; out = out.filter(function (o) { var key = o.k + o.n + o.name; if (seen[key]) return false; seen[key] = 1; return true; });
      return out;
    }
    var seenS = {}, buy = (i.buy || []).filter(function (x) { if (x.st === "gone" || x.st === "sold") return false; if (seenS[x.s + "|" + x.u]) return false; seenS[x.s + "|" + x.u] = 1; return true; });
    var rows = buy.map(function (x) { return { x: x, f: info(x) || [] }; }), sales = (i.sales || []).map(function (x) { return { x: x, f: info(x) || [] }; });
    if (LD) {
      LD.stats.forEach(function (k) { if (fams.indexOf(k) < 0) fams.push(k); });
      fams.forEach(function (k) {
        var gs = (LD.views[k] || []).filter(function (g) { return !/^C\||^S\|0$/.test(g.id); }), sold = gs.filter(function (g) { return g.basis === "sold"; });
        var src = sold.length ? sold : gs.filter(function (g) { return g.basis === "asking"; });
        fam[k] = { grades: gs, lo: src.length ? Math.min.apply(null, src.map(function (g) { return g.lo; })) : 0, hi: src.length ? Math.max.apply(null, src.map(function (g) { return g.hi; })) : 0, basis: sold.length ? "sold" : src.length ? "asking" : "none",
          n: rows.filter(function (r) { return r.f.some(function (o) { return o.k === k; }); }).length, ns: sales.filter(function (r) { return r.f.some(function (o) { return o.k === k; }); }).length };
      });
    }
    // the copy's main stat: the family its grade sells for most (the ladder's own order), its amount
    rows.concat(sales).forEach(function (r) { var o = r.f.filter(function (o) { return o.k !== "CLEAN" && o.k !== "NOGAIN"; }).sort(function (a, b) { return fams.indexOf(a.k) - fams.indexOf(b.k); })[0] || r.f[0]; r.main = o || null; });
    return { i: i, LD: LD, fams: fams, fam: fam, rows: rows, sales: sales };
  }
  // a deal: well under the typical for its own grade (or the item, with no grades) right now
  function dealOf(m, r) {
    var g = r.main && r.main.g, ref = g && g.basis === "sold" ? g.mid : !m.LD && m.i.typ && m.i.kind === "sale" ? m.i.typ : 0;
    // the board's own set-asides stay out (a listing 4x off its grade is a misread or a troll ask), and so does
    // anything over 85% under, the Mega Deals rule
    if (g && g.okAsks && g.okAsks.indexOf(r.x) < 0) return null;
    var off = ref ? 1 - r.x.u / ref : 0;
    return ref && off >= 0.25 && off <= 0.85 && !r.x.chat ? { off: off, ref: ref, g: g } : null;
  }
  function mainText(o) { if (!o) return ""; if (o.k === "CLEAN") return o.nat ? o.name : "Clean"; if (o.k === "NOGAIN") return "No gain"; if (o.wep) return o.name; return "+" + o.n + " " + P.ladName(o.k); }

  // ---- the shop list: first 10 in the chosen sort, "Show all N shops" in place, the filters across every shop
  var ST = { fam: "ALL", amt: "any", exact: 2, sort: "low", all: false, tile: null, salesAll: false };
  function pass(r) {
    if (ST.tile) return r.f.some(function (o) { return o.g === ST.tile; });
    if (ST.fam === "ALL") return true;
    if (ST.fam === "CLEAN") return r.f.some(function (o) { return o.k === "CLEAN"; });
    var o = r.f.filter(function (o) { return o.k === ST.fam; })[0]; if (!o) return false;
    return ST.amt === "any" || (ST.amt === "12" && o.n >= 1 && o.n <= 2) || (ST.amt === "3" && o.n >= 3) || (ST.amt === "min" && o.n >= ST.exact) || (ST.amt === "exact" && o.n === ST.exact);
  }
  function sorted(list) {
    var f = ST.sort === "high" ? function (a, b) { return b.x.u - a.x.u; } : ST.sort === "new" ? function (a, b) { return P.pubT(b.x) - P.pubT(a.x); } : function (a, b) { return a.x.u - b.x.u; };
    return list.slice().sort(f);
  }
  function rowEl(m, r, mode) {
    var li = P.row(m.i, r.x, mode);
    // one main stat badge; the full roll is the row's own hover (tap on a phone) as the game shows it
    [].forEach.call(li.querySelectorAll(".lgt, .xs, .tg.unread, .tg.roll, .slt"), function (e) { e.remove(); });
    var nb = li.querySelector(".lshop b, .lshop .sn, .lshop > *");
    if (r.main) { var b = badge(r.main.k === "CLEAN" || r.main.k === "NOGAIN" ? r.main.k : r.main.k, mainText(r.main)); b.title = r.f.map(function (o) { return o.name; }).join(" · ") + (r.x.x ? "\n" + statLine(r.x.x) : ""); (nb && nb.parentNode || li).insertBefore(b, nb ? nb.nextSibling : null); }
    var d = mode === "buy" && dealOf(m, r); if (d) { li.classList.add("pdeal"); var t = el("span", "pdealtag", "Deal · " + Math.round(d.off * 100) + "% under"); li.querySelector(".p").appendChild(t); }
    return li;
  }
  function statLine(x) { return Object.keys(x).filter(function (k) { return !/^_|_b$/.test(k) && typeof x[k] === "number" && k !== "UP"; }).map(function (k) { return (k === "SLOTS" ? "Slots left" : P.ladName(k)) + " " + x[k]; }).join(" · "); }
  function shopList(m, box) {
    box.textContent = "";
    var list = sorted(m.rows.filter(pass)), shown = ST.all ? list : list.slice(0, 10);
    var head = el("div", "phead"); head.appendChild(el("h3", null, "Where to buy")); head.appendChild(el("small", null, list.length ? list.length.toLocaleString("en-US") + (list.length === 1 ? " shop" : " shops") + (list.length !== m.rows.length ? " of " + m.rows.length.toLocaleString("en-US") : "") : "none match"));
    var sel = el("select", "psort"); sel.setAttribute("aria-label", "Sort shops"); [["low", "Lowest price"], ["high", "Highest price"], ["new", "Newest"]].forEach(function (o) { var op = el("option", null, o[1]); op.value = o[0]; if (ST.sort === o[0]) op.selected = true; sel.appendChild(op); });
    sel.addEventListener("change", function () { ST.sort = sel.value; draw(); }); head.appendChild(sel); box.appendChild(head);
    // the deal callout: the best deal in what's shown right now
    var deals = list.map(function (r) { return [r, dealOf(m, r)]; }).filter(function (a) { return a[1]; }).sort(function (a, b) { return b[1].off - a[1].off; });
    if (deals.length) {
      var d = deals[0], c = el("div", "pcallout"); c.appendChild(el("b", null, "Deal right now"));
      c.appendChild(document.createTextNode(" " + d[0].x.s + " has one " + (d[0].main && d[0].main.k !== "CLEAN" ? mainText(d[0].main) + " " : "") + "at " + M(d[0].x.u) + ", " + Math.round(d[1].off * 100) + "% under the typical " + M(d[1].ref) + (d[1].g ? " for " + d[1].g.name : "") + ". " + where(d[0].x)));
      box.appendChild(c);
    }
    var hd = el("div", "lhead lhbuy"); ["Price", "Stock", "Shop", "Where", "Seen"].forEach(function (t) { hd.appendChild(el("span", null, t)); }); box.appendChild(hd);
    var ls = el("div", "list lbuy"); shown.forEach(function (r) { ls.appendChild(rowEl(m, r, "buy")); }); box.appendChild(ls);
    if (!list.length) box.appendChild(el("p", "pnone", m.rows.length ? "No shop has one of these up right now." : "No listings seen lately."));
    if (list.length > 10) { var mb = el("button", "pmore", ST.all ? "Show the first 10" : "Show all " + list.length.toLocaleString("en-US") + " shops"); mb.type = "button"; mb.addEventListener("click", function () { ST.all = !ST.all; draw(); }); box.appendChild(mb); }
  }
  function where(x) { return x.c || /^FM\d+$/.test(x.r || "") ? "Ch " + (x.c || "?") + " · FM " + String(x.r || "").replace(/^FM/, "") : ""; }
  function salesList(m, box) {
    box.textContent = "";
    var list = m.sales.filter(pass).sort(function (a, b) { return b.x.t - a.x.t; }), shown = ST.salesAll ? list : list.slice(0, 8);
    var head = el("div", "phead"); head.appendChild(el("h3", null, "Recent sales")); head.appendChild(el("small", null, list.length ? list.length + " seen" : "none seen")); box.appendChild(head);
    var ls = el("div", "list lsales"); shown.forEach(function (r) { ls.appendChild(rowEl(m, r, "sales")); }); box.appendChild(ls);
    if (!list.length) box.appendChild(el("p", "pnone", "No sales of these seen yet."));
    if (list.length > 8) { var b = el("button", "pmore", ST.salesAll ? "Show fewer" : "Show all " + list.length + " sales"); b.type = "button"; b.addEventListener("click", function () { ST.salesAll = !ST.salesAll; draw(); }); box.appendChild(b); }
  }

  // ---- filters, per prototype
  function chip(label, on, fn, k, count) {
    var b = el("button", "pchip" + (on ? " on" : "") + (k ? " f-" + famKey(k) : "")); b.type = "button"; b.setAttribute("aria-pressed", on ? "true" : "false");
    if (k) b.appendChild(icon(k)); b.appendChild(document.createTextNode(label)); if (count != null) b.appendChild(el("small", null, String(count)));
    b.addEventListener("click", fn); return b;
  }
  function famChips(m, box) {
    var r = el("div", "pchips"); r.setAttribute("role", "group"); r.setAttribute("aria-label", "Stat family");
    r.appendChild(chip("All", ST.fam === "ALL", function () { ST.fam = "ALL"; ST.all = false; draw(); }, null, m.rows.length));
    var nClean = m.rows.filter(function (x) { return x.f.some(function (o) { return o.k === "CLEAN"; }); }).length;
    r.appendChild(chip("Clean", ST.fam === "CLEAN", function () { ST.fam = "CLEAN"; ST.all = false; draw(); }, "CLEAN", nClean));
    m.fams.forEach(function (k) { if (!m.fam[k].n && !m.fam[k].ns) return; r.appendChild(chip(P.ladName(k), ST.fam === k, function () { ST.fam = k; ST.all = false; draw(); }, k, m.fam[k].n)); });
    box.appendChild(r);
  }
  function amtRow(m, box, kinds) {
    if (ST.fam === "ALL" || ST.fam === "CLEAN") return;
    var r = el("div", "pchips pamt"); r.setAttribute("role", "group"); r.setAttribute("aria-label", "Amount");
    var amounts = {}; m.rows.concat(m.sales).forEach(function (x) { x.f.forEach(function (o) { if (o.k === ST.fam) amounts[o.n] = 1; }); });
    (kinds || [["any", "Any"], ["12", "+1 to 2"], ["3", "+3 or more"]]).forEach(function (a) { r.appendChild(chip(a[1], ST.amt === a[0], function () { ST.amt = a[0]; ST.all = false; draw(); })); });
    var ex = el("label", "pexact"), on = ST.amt === "exact" || ST.amt === "min"; ex.appendChild(document.createTextNode(kinds ? "At least +" : "Exact +"));
    var s = el("select"); Object.keys(amounts).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) { var o = el("option", null, String(n)); o.value = n; if (on && ST.exact === n) o.selected = true; s.appendChild(o); });
    s.addEventListener("change", function () { ST.amt = kinds ? "min" : "exact"; ST.exact = Number(s.value); ST.all = false; draw(); });
    if (!on) { var o0 = el("option", null, "–"); o0.value = ""; o0.selected = true; s.insertBefore(o0, s.firstChild); }
    ex.appendChild(s); r.appendChild(ex); box.appendChild(r);
  }
  // desktop: Price by grade as a side panel, one row per family with its price range and count; a tap filters
  function famPanel(m, box) {
    var p = el("aside", "ppside"); p.appendChild(el("h3", null, "Price by stat"));
    var basis = m.fams.some(function (k) { return m.fam[k].basis === "sold"; }) ? "From real sales" : "From asking prices (too few sales yet)";
    p.appendChild(el("small", "pbasis", basis));
    var every = (m.LD && m.LD.views[m.LD.pick] || []).filter(function (g) { return /^C\||^S\|0$/.test(g.id); });
    if (every.length) { p.appendChild(el("h4", null, "Every copy")); every.forEach(function (g) { p.appendChild(panelRow(g.id === "S|0" ? "NOGAIN" : "CLEAN", g.name, g.lo, g.hi, g.basis, g.use ? g.use.length : 0, ST.fam === "CLEAN" && !ST.tile, function () { ST.fam = "CLEAN"; ST.tile = null; ST.all = false; draw(); })); }); }
    if (m.fams.length) { p.appendChild(el("h4", null, "Scrolled for")); m.fams.forEach(function (k) { var f = m.fam[k]; p.appendChild(panelRow(k, P.ladName(k), f.lo, f.hi, f.basis, f.ns, ST.fam === k, function () { ST.fam = k; ST.amt = "any"; ST.tile = null; ST.all = false; draw(); }, f.n)); }); }
    box.appendChild(p);
  }
  function panelRow(k, name, lo, hi, basis, ns, on, fn, nl) {
    var b = el("button", "prow f-" + famKey(k) + (on ? " on" : "")); b.type = "button"; b.setAttribute("aria-pressed", on ? "true" : "false");
    b.appendChild(icon(k)); var t = el("span", "prn"); t.appendChild(el("b", null, name)); t.appendChild(el("small", null, basis === "sold" ? ns + " sold" : basis === "asking" ? "asking only" : basis === "few" ? "only 1 seen" : "none seen")); b.appendChild(t);
    b.appendChild(el("span", "prp", lo ? (M(lo) === M(hi) ? M(lo) : M(lo) + "–" + M(hi)) : "–"));
    if (nl != null) b.appendChild(el("small", "prc", nl + " up"));
    b.addEventListener("click", fn); return b;
  }
  // B: the grade tiles, each opening in place into its own listings and sales
  function tiles(m, box) {
    var LD = m.LD; if (!LD) return;
    var t = el("div", "ptabs"); t.setAttribute("role", "tablist");
    var cur = ST.fam === "ALL" || ST.fam === "CLEAN" ? LD.pick : ST.fam;
    LD.stats.forEach(function (k) { t.appendChild(chip(P.ladName(k), cur === k, function () { ST.fam = k; ST.tile = null; draw(); }, k)); });
    box.appendChild(t);
    var every = (LD.views[cur] || []).filter(function (g) { return /^C\||^S\|0$/.test(g.id); }), own = (LD.views[cur] || []).filter(function (g) { return !/^C\||^S\|0$/.test(g.id); });
    [["Every copy", every], ["Scrolled for " + P.ladName(cur), own]].forEach(function (sec) {
      if (!sec[1].length) return; box.appendChild(el("h4", "ptileh", sec[0]));
      var g0 = el("div", "ptiles");
      sec[1].forEach(function (g) {
        var k = /^C\|/.test(g.id) ? "CLEAN" : g.id === "S|0" ? "NOGAIN" : cur, on = ST.tile === g;
        var b = el("button", "ptile f-" + famKey(k) + (on ? " on" : "")); b.type = "button"; b.setAttribute("aria-expanded", on ? "true" : "false");
        var hd = el("span", "ptn"); hd.appendChild(icon(k)); hd.appendChild(document.createTextNode(g.name)); b.appendChild(hd);
        b.appendChild(el("b", null, g.lo ? (M(g.lo) === M(g.hi) ? M(g.lo) : M(g.lo) + " – " + M(g.hi)) : "No price yet"));
        b.appendChild(el("small", g.basis === "sold" ? null : "pthin", g.basis === "sold" ? g.use.length + " sold" : g.basis === "asking" ? "asking, " + g.okAsks.length + " listed" : g.basis === "few" ? "only 1 " + (g.one === "sold" ? "sold" : "listed") : "none seen"));
        b.appendChild(el("small", "ptup", g.asks.length + " up now"));
        b.addEventListener("click", function () { ST.tile = on ? null : g; ST.all = false; draw(); });
        g0.appendChild(b);
      });
      box.appendChild(g0);
    });
  }
  // C: one family, at least +N, and that family's price by amount beside it
  function ladderSide(m, box) {
    var p = el("aside", "ppside");
    if (ST.fam === "ALL" || ST.fam === "CLEAN" || !m.fam[ST.fam]) { famPanel(m, box); return; }
    var k = ST.fam; p.appendChild(el("h3", null, P.ladName(k) + " by amount")); p.appendChild(el("small", "pbasis", "Typical from real sales; asking prices only where sales are too few"));
    var by = {};
    m.sales.concat(m.rows).forEach(function (r) { r.f.forEach(function (o) { if (o.k !== k) return; var b = by[o.n] || (by[o.n] = { sold: [], up: [] }); (m.sales.indexOf(r) >= 0 ? b.sold : b.up).push(r.x.u); }); });
    var tb = el("table", "pladder"), th = el("tr"); ["Amount", "Typical", "Cheapest up"].forEach(function (t) { th.appendChild(el("th", null, t)); }); tb.appendChild(th);
    Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
      var b = by[n], s = b.sold.slice().sort(function (a, c) { return a - c; }), tr = el("tr"), on = (ST.amt === "min" && n >= ST.exact);
      if (on) tr.className = "on";
      var c0 = el("td"); c0.appendChild(badge(k, "+" + n + " " + P.ladName(k))); tr.appendChild(c0);
      tr.appendChild(el("td", null, s.length >= 3 ? M(s[Math.floor(s.length / 2)]) + " · " + s.length + " sold" : s.length ? M(s[0]) + (s.length > 1 ? "–" + M(s[s.length - 1]) : "") + " · only " + s.length + " sold" : b.up.length ? "asking " + M(Math.min.apply(null, b.up)) : "–"));
      tr.appendChild(el("td", null, b.up.length ? M(Math.min.apply(null, b.up)) + " · " + b.up.length + " up" : "none up"));
      tr.addEventListener("click", function () { ST.amt = "min"; ST.exact = n; ST.all = false; draw(); }); tr.tabIndex = 0;
      tb.appendChild(tr);
    });
    p.appendChild(tb);
    p.appendChild(el("small", "pnote", "A copy scrolled for two stats counts under each. Tap a row for that amount or more."));
    box.appendChild(p);
  }

  // ---- the page
  var m = null, card = null, root = null;
  function header(i) {
    var h = el("header", "ptop");
    var back = el("a", "pback", "← Back to the board"); back.href = "/" + (P.world() !== "Windia" ? "?w=" + P.world().toLowerCase() : "") + "#item=" + encodeURIComponent(i.item);
    back.addEventListener("click", function (e) { if (history.length > 1 && /maplefm\.gg/.test(document.referrer)) { e.preventDefault(); history.back(); } });
    h.appendChild(back);
    var live = el("span", "plive"); live.appendChild(el("i", "dot")); live.appendChild(document.createTextNode((P.world() !== "Windia" ? P.world() + " prices · " : "") + "Live as of " + when(P.D().snapAt || Date.now())));
    h.appendChild(live);
    var sh = el("button", "pshare", "Share"); sh.type = "button";
    sh.addEventListener("click", function () {
      var u = "https://maplefm.gg/item/" + P.showName(i.item).toLowerCase().replace(/%/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") + "/" + (P.world() !== "Windia" ? "?w=" + P.world().toLowerCase() : "");
      var done = function () { sh.textContent = "Link copied"; setTimeout(function () { sh.textContent = "Share"; }, 2000); };
      try { navigator.clipboard.writeText(u).then(done, function () { prompt0(u); }); } catch (e) { prompt0(u); }
    });
    h.appendChild(sh);
    return h;
  }
  function prompt0(u) { var t = el("input", "pcopy"); t.value = u; t.readOnly = true; root.querySelector(".ptop").appendChild(t); t.select(); }
  function cardParts() {
    // the board's own card header and price strip, with one line of context under each number
    var ih = card.querySelector(".ih").cloneNode(true);
    [].forEach.call(ih.querySelectorAll(".hsv"), function (c) {
      var t = c.getAttribute("title") || "", dt = c.querySelector("dt"), line = "";
      if (/Cheapest/.test(dt.textContent)) { var mm = /^(.*?), CH (\d+), Free Market (\d+)/.exec(t); line = mm ? mm[1] + " · Ch " + mm[2] + " · FM " + mm[3] : ""; }
      else if (/Typical/.test(dt.textContent)) { var n0 = /last (\d+) sales/.exec(t); line = n0 ? "from " + n0[1] + " sales" : /asking/i.test(t) ? "from asking prices" : ""; }
      else if (/Last sold/.test(dt.textContent)) { var s0 = /^(.*?), CH/.exec(t); line = s0 ? "by " + s0[1] : ""; }
      else if (/24h/.test(dt.textContent)) line = "vs the day before";
      if (line) c.appendChild(el("small", "hctx", line));
    });
    return ih;
  }
  // ---- round 2 (Nov 30 2026): only the site's own parts. The header Adam liked, the card's Price by grade box, and
  // every list in the same rows as Where to buy, bold, nothing greyed or folded away.
  //   D  the card, unfolded: grades, then Where to buy, Recent sales and the chart, all open
  //   E  side by side: Where to buy and Recent sales next to each other (a Buy / Sold switch on a phone)
  //   F  one timeline: listings and sales together, newest first, so the market reads as it moves
  function grade() { var g = P.ladSel(m.i); if (g) return g; var L = m.LD; return L && L.top && (L.views[L.pick] || []).indexOf(L.top) >= 0 ? L.top : null; }
  function inGrade(g, x) { return !g || g.sold.indexOf(x) >= 0 || g.asks.indexOf(x) >= 0; }
  function stdList(title, list, mode, key, sub) {
    var sec = el("section", "pstd"), head = el("div", "phead"); head.appendChild(el("h3", null, title)); head.appendChild(el("small", null, sub || (list.length ? list.length.toLocaleString("en-US") + (mode === "buy" ? (list.length === 1 ? " shop" : " shops") : " seen") : mode === "buy" ? "none up now" : "none seen")));
    sec.appendChild(head);
    if (!list.length) { sec.appendChild(el("p", "pnone", mode === "buy" ? "No shop has one up right now." : "No sales seen yet.")); return sec; }
    var hd = el("div", "lhead " + (mode === "buy" ? "lhbuy" : "lhsales")); (mode === "buy" ? ["Price", "Stock", "Shop", "Where", "Seen"] : ["Price", "Stock", "Seller", "Where", "Sold"]).forEach(function (t) { hd.appendChild(el("span", "lsort", t)); }); sec.appendChild(hd);
    var ls = el("div", "list " + (mode === "buy" ? "lbuy" : "lsales")), all = ST[key], shown = all ? list : list.slice(0, 10);
    shown.forEach(function (x) { var li = P.row(m.i, x, mode); if (mode === "mix" || x.so) li.classList.add("psold"); ls.appendChild(li); }); sec.appendChild(ls);
    if (list.length > 10) { var b = el("button", "pmore", all ? "Show the first 10" : "Show all " + list.length.toLocaleString("en-US") + (mode === "buy" ? " shops" : " sales")); b.type = "button"; b.addEventListener("click", function () { ST[key] = !ST[key]; draw2(); }); sec.appendChild(b); }
    return sec;
  }
  // ---- round 3 (Nov 30 2026): three ways to lay out Price by grade, on the D page
  //   G1 one table: every grade a row (price, sold, up now, cheapest now), Every copy first, then each stat
  //   G2 one line per stat: the stat's amounts as steps left to right, each with its price
  //   G3 a grid: stats down the side, amounts across the top, the price where they meet
  function med(a) { a = a.slice().sort(function (x, y) { return x - y; }); return a.length ? a[Math.floor((a.length - 1) / 2)] : 0; }
  function rangeTxt(g) { return g.lo ? (M(g.lo) === M(g.hi) ? M(g.lo) : M(g.lo) + " – " + M(g.hi)) : "–"; }
  function basisTxt(g) { return g.basis === "sold" ? g.use.length + " sold" : g.basis === "asking" ? "asking, " + g.okAsks.length + " listed" : g.basis === "few" ? (g.one === "sold" ? "only 1 sold" : "only 1 listed") : "none yet"; }
  function sets(L) {
    var pick = L.views[L.pick] || [], every = pick.filter(function (g) { return /^C\||^S\|0$|^WC\|/.test(g.id); });
    var by = L.stats.map(function (k) { return { k: k, gs: (L.views[k] || []).filter(function (g) { return !/^C\||^S\|0$|^WC\|/.test(g.id); }) }; }).filter(function (o) { return o.gs.length; });
    return { every: every, by: by };
  }
  function pickSel(label, arr) { ST.sel = ST.sel && ST.sel.label === label ? null : { label: label, set: arr }; ST.every = false; draw2(); }
  function selOn(label) { return ST.sel && ST.sel.label === label; }
  function gradeSec(i, L) {
    var sec = el("section", "pstd pgr " + MODE), S = sets(L), h = el("div", "phead"); h.appendChild(el("h3", null, "Price by grade")); h.appendChild(el("small", null, "from real sales; tap one to see those copies below")); sec.appendChild(h);
    var label = function (k) { return P.ladName(k); };
    if (MODE === "G1") {
      var t = el("table", "gtab"), th = el("tr"); ["Grade", "Sells for", "Sold", "Up now", "Cheapest now"].forEach(function (x) { th.appendChild(el("th", null, x)); }); t.appendChild(th);
      var add = function (g) { var tr = el("tr", selOn(g.id) ? "on" : ""); tr.tabIndex = 0; var c0 = el("td"); c0.appendChild(el("b", null, g.name)); tr.appendChild(c0); tr.appendChild(el("td", "gp", rangeTxt(g))); tr.appendChild(el("td", null, g.basis === "sold" ? String(g.use.length) : g.basis === "few" && g.one === "sold" ? "1" : "–")); tr.appendChild(el("td", null, String((g.okAsks || g.asks).length))); var ch = (g.okAsks || g.asks).slice().sort(function (a, b) { return a.u - b.u; })[0]; tr.appendChild(el("td", "gp", ch ? M(ch.u) : "–")); if (g.basis !== "sold") tr.children[1].appendChild(el("small", "gthin", g.basis === "asking" ? " asking" : g.basis === "few" ? " one seen" : "")); tr.addEventListener("click", function () { pickSel(g.id, g.sold.concat(g.asks)); }); t.appendChild(tr); };
      var sh = function (txt) { var tr = el("tr", "gsh"); var td = el("td", null, txt); td.colSpan = 5; tr.appendChild(td); t.appendChild(tr); };
      if (S.every.length) { sh(L.wep ? "Clean" : "Every copy"); S.every.forEach(add); }
      S.by.forEach(function (o) { sh(L.wep ? "Scrolled" : "Scrolled for " + label(o.k)); o.gs.forEach(add); });
      var wrapT = el("div", "gtabw"); wrapT.appendChild(t); sec.appendChild(wrapT);
    }
    if (MODE === "G2") {
      var line = function (title, gs) { var r = el("div", "gline"); r.appendChild(el("b", "gll", title)); var st = el("div", "gsteps"); gs.forEach(function (g) { var b = el("button", "gstep" + (selOn(g.id) ? " on" : "")); b.type = "button"; b.appendChild(el("span", "gsn", /^C\||^S\|0$|^W/.test(g.id) ? g.name : g.name.replace(/ (LUK|INT|STR|DEX|ATT|MATT|crit damage|crit rate|M\.DEF|DEF|ACC|AVOID|HP|MP|speed|jump)( or more)?$/i, function (m0, k, more) { return more ? " or more" : ""; }))); b.appendChild(el("span", "gsp", g.lo ? (g.basis === "sold" ? M(g.mid || g.lo) : M(g.lo)) : "–")); b.appendChild(el("span", "gsc", basisTxt(g))); b.addEventListener("click", function () { pickSel(g.id, g.sold.concat(g.asks)); }); st.appendChild(b); }); r.appendChild(st); sec.appendChild(r); };
      if (S.every.length) line(L.wep ? "Clean" : "Every copy", S.every);
      S.by.forEach(function (o) { line(L.wep ? "Scrolled" : label(o.k), o.gs); });
    }
    if (MODE === "G3") {
      if (L.wep) { MODE = "G1"; var r0 = gradeSec(i, L); MODE = "G3"; return r0; }
      // each stat's amounts from the grades' own parts ("+3 LUK or more" holds +3, +4, +5...), priced from their sales
      var cols = {}, cells = {};
      S.by.forEach(function (o) { o.gs.forEach(function (g) { (g.parts || [{ sv: g.sv, name: g.name, sold: g.sold, asks: g.asks }]).forEach(function (pt) { var n = pt.sv - 10; if (!(n > 0)) return; var c = n >= 6 ? 6 : n; cols[c] = 1; var key = o.k + "|" + c, cur = cells[key] || (cells[key] = { sold: [], asks: [] }); cur.sold = cur.sold.concat(pt.sold.filter(function (l) { return !g.odd || g.odd.indexOf(l) < 0; })); cur.asks = cur.asks.concat(pt.asks); }); }); });
      var cs = Object.keys(cols).map(Number).sort(function (a, b) { return a - b; });
      var t3 = el("table", "gtab gmx"), h3 = el("tr"); h3.appendChild(el("th", null, "")); cs.forEach(function (c) { h3.appendChild(el("th", null, c >= 6 ? "+6 or more" : "+" + c)); }); t3.appendChild(h3);
      S.by.forEach(function (o) {
        var tr = el("tr"); var c0 = el("td"); c0.appendChild(el("b", null, label(o.k))); tr.appendChild(c0);
        cs.forEach(function (c) {
          var cell = cells[o.k + "|" + c], td = el("td", "gcell");
          if (!cell || !(cell.sold.length + cell.asks.length)) { td.textContent = "–"; td.className = "gcell none"; tr.appendChild(td); return; }
          var lab = o.k + "|" + c; if (selOn(lab)) td.className += " on";
          var su = cell.sold.map(function (l) { return l.u; });
          td.appendChild(el("b", null, su.length ? M(med(su)) : M(Math.min.apply(null, cell.asks.map(function (l) { return l.u; }))))); td.appendChild(el("small", su.length >= 3 ? null : "gthin", su.length >= 3 ? su.length + " sold" : su.length ? "only " + su.length + " sold" : "asking"));
          td.tabIndex = 0; td.addEventListener("click", function () { pickSel(lab, cell.sold.concat(cell.asks)); }); tr.appendChild(td);
        });
        t3.appendChild(tr);
      });
      if (S.every.length) {
        var ev = el("div", "gevery"); ev.appendChild(el("b", "gll", "Every copy"));
        S.every.forEach(function (g) { var b = el("button", "gstep" + (selOn(g.id) ? " on" : "")); b.type = "button"; b.appendChild(el("span", "gsn", g.name)); b.appendChild(el("span", "gsp", rangeTxt(g))); b.appendChild(el("span", "gsc", basisTxt(g))); b.addEventListener("click", function () { pickSel(g.id, g.sold.concat(g.asks)); }); ev.appendChild(b); });
        sec.appendChild(ev);
      }
      var w3 = el("div", "gtabw"); w3.appendChild(t3); sec.appendChild(w3);
      sec.appendChild(el("p", "gnote", "Each box is the middle sale price for that stat and amount, with sales 4 times off the rest left out. Fewer than 3 sales says so. A copy scrolled for two stats counts in both rows."));
    }
    if (ST.sel) { var nt = el("p", "pfor"); nt.appendChild(document.createTextNode("Showing one grade below. ")); var a = el("button", "plink", "Show every copy"); a.type = "button"; a.addEventListener("click", function () { ST.sel = null; draw2(); }); nt.appendChild(a); sec.appendChild(nt); }
    return sec;
  }
  // ---- round 4 (Nov 30 2026): one line per stat, every TOTAL value the copies have, left to right, nothing merged.
  // "10 LUK" means the earring shows 10 LUK. Weapons go by their attack number, clean and scrolled on their own lines.
  function totalsSec(i, L) {
    var sec = el("section", "pstd pgr G4"), h = el("div", "phead"); h.appendChild(el("h3", null, "Price by stat")); h.appendChild(el("small", null, "every stat total our sales show; tap one to see those copies below")); sec.appendChild(h);
    var noOdd = function (g) { return function (l) { return !g.odd || g.odd.indexOf(l) < 0; }; };
    var line = function (title, steps, note) {
      var r = el("div", "gline g4"); var lt = el("div", "g4l"); lt.appendChild(el("b", "gll", title)); if (note) lt.appendChild(el("small", "g4n", note)); r.appendChild(lt);
      var st = el("div", "gsteps g4s");
      steps.forEach(function (o) {
        var b = el("button", "gstep" + (selOn(o.id) ? " on" : "")); b.type = "button";
        b.appendChild(el("span", "gsn", o.label));
        var su = o.sold.map(function (l) { return l.u; }), au = o.asks.map(function (l) { return l.u; });
        b.appendChild(el("span", "gsp", su.length ? M(med(su)) : au.length ? M(Math.min.apply(null, au)) : "–"));
        b.appendChild(el("span", su.length >= 3 ? "gsc" : "gsc gthin", su.length >= 3 ? su.length + " sold" : su.length ? "only " + su.length + " sold" : "asking"));
        b.appendChild(el("span", "gsc", au.length ? au.length + " up · from " + M(Math.min.apply(null, au)) : "none up"));
        b.addEventListener("click", function () { pickSel(o.id, o.sold.concat(o.asks)); });
        st.appendChild(b);
      });
      r.appendChild(st); sec.appendChild(r);
    };
    // group copies by their total of stat k
    var byTotal = function (gs, k, prefix) {
      var at = {};
      gs.forEach(function (g) { var ok = noOdd(g); g.sold.filter(ok).forEach(function (l) { var v = l.x && l.x[k]; if (typeof v !== "number") return; (at[v] || (at[v] = { sold: [], asks: [] })).sold.push(l); }); (g.okAsks || g.asks).forEach(function (l) { var v = l.x && l.x[k]; if (typeof v !== "number") return; (at[v] || (at[v] = { sold: [], asks: [] })).asks.push(l); }); });
      return Object.keys(at).map(Number).sort(function (a, b) { return a - b; }).map(function (v) { return { id: prefix + "|" + k + "|" + v, label: v + " " + P.ladName(k), sold: at[v].sold, asks: at[v].asks }; });
    };
    var all = []; L.stats.forEach(function (k) { (L.views[k] || []).forEach(function (g) { if (all.indexOf(g) < 0) all.push(g); }); });
    if (L.wep) {
      var k = L.key, wc = all.filter(function (g) { return /^WC\|/.test(g.id); }), ws = all.filter(function (g) { return /^WS\|/.test(g.id); });
      if (wc.length) line("Clean", byTotal(wc, k, "wc"), "no scrolls used");
      if (ws.length) line("Scrolled", byTotal(ws, k, "ws"), "slots used");
    } else {
      // Clean: the plain copy, then the item's own stat at each total it comes in (crit damage 2, 3...)
      var cg = all.filter(function (g) { return /^C\|/.test(g.id); }), plain = cg.filter(function (g) { return g.id === "C|"; })[0];
      var steps = []; if (plain) steps.push({ id: plain.id, label: "Base stats", sold: plain.sold.filter(noOdd(plain)), asks: plain.okAsks || plain.asks });
      var ck = {}; cg.forEach(function (g) { var m0 = /^C\|([A-Z]+)\+/.exec(g.id); if (m0) (ck[m0[1]] || (ck[m0[1]] = [])).push(g); });
      Object.keys(ck).forEach(function (k2) { steps = steps.concat(byTotal(ck[k2], k2, "c")); });
      if (steps.length) line("Clean", steps, "no scrolls used");
      L.stats.forEach(function (k2) { var gs = (L.views[k2] || []).filter(function (g) { return g.id.indexOf("S|" + k2 + "|") === 0; }); var st = byTotal(gs, k2, "s"); if (st.length) line(P.ladName(k2), st, "scrolled"); });
      var ng = all.filter(function (g) { return g.id === "S|0"; })[0];
      if (ng) line("Scrolls failed", [{ id: ng.id, label: "No stat gained", sold: ng.sold.filter(noOdd(ng)), asks: ng.okAsks || ng.asks }], "slots used, nothing added");
    }
    if (ST.sel) { var nt = el("p", "pfor"); nt.appendChild(document.createTextNode("Showing one stat line below. ")); var a = el("button", "plink", "Show every copy"); a.type = "button"; a.addEventListener("click", function () { ST.sel = null; draw2(); }); nt.appendChild(a); sec.appendChild(nt); }
    return sec;
  }
  function draw2() {
    var i = m.i, wrap = root.querySelector(".pbody"); wrap.textContent = ""; wrap.className = "pbody p2 p2" + MODE;
    if (/^G/.test(MODE)) {
      if (i.equip && m.LD) wrap.appendChild(MODE === "G4" ? totalsSec(i, m.LD) : gradeSec(i, m.LD));
      var inSel = function (x) { return !ST.sel || ST.sel.set.indexOf(x) >= 0; };
      var seen0 = {}, buy0 = (i.buy || []).filter(function (x) { if (x.st === "gone" || x.st === "sold") return false; var k = x.s + "|" + x.u; if (seen0[k]) return false; seen0[k] = 1; return inSel(x); }).sort(function (a, b) { return a.u - b.u; });
      var sales0 = (i.sales || []).filter(inSel).sort(function (a, b) { return b.t - a.t; });
      wrap.appendChild(stdList("Where to buy", buy0, "buy", "allB")); wrap.appendChild(stdList("Recent sales", sales0, "sales", "allS"));
      return;
    }
    var g = i.equip ? grade() : null;
    if (i.equip && m.LD) {
      var lb = el("section", "pstd pgrades"), box = P.ladder(i); if (box) lb.appendChild(box);
      // a tap on a grade (or a stat) re-draws the lists below for that grade
      lb.addEventListener("click", function (e) { if (e.target.closest(".lg, .lstats button")) setTimeout(draw2, 30); });
      if (g) { var note = el("p", "pfor"); note.appendChild(document.createTextNode("Showing ")); note.appendChild(el("b", null, g.name)); note.appendChild(document.createTextNode(" below. ")); var all = el("button", "plink", "Show every copy"); all.type = "button"; all.addEventListener("click", function () { ST.every = !ST.every; draw2(); }); if (ST.every) { note.textContent = ""; note.appendChild(document.createTextNode("Showing every copy below. ")); all.textContent = "Show " + g.name + " only"; } note.appendChild(all); lb.appendChild(note); }
      wrap.appendChild(lb);
    } else if (i.equip) wrap.appendChild(el("p", "pplain", (P.world() !== "Windia" ? P.world() + " has" : "We have") + " no grade prices for this yet: too few sales with stats read. Every listing is below, with its stats on hover."));
    var gg = ST.every ? null : g;
    var seenS = {}, buy = (i.buy || []).filter(function (x) { if (x.st === "gone" || x.st === "sold") return false; var k = x.s + "|" + x.u; if (seenS[k]) return false; seenS[k] = 1; return inGrade(gg, x); }).sort(function (a, b) { return a.u - b.u; });
    var sales = (i.sales || []).filter(function (x) { return inGrade(gg, x); }).sort(function (a, b) { return b.t - a.t; });
    if (MODE === "D") { wrap.appendChild(stdList("Where to buy", buy, "buy", "allB")); wrap.appendChild(stdList("Recent sales", sales, "sales", "allS")); }
    if (MODE === "E") {
      var two = el("div", "ptwo"), tabs = el("div", "ptabs2"); ["buy", "sold"].forEach(function (k) { var b = el("button", "pbtn" + (ST.side === k || (!ST.side && k === "buy") ? " on" : ""), k === "buy" ? "Where to buy · " + buy.length : "Recent sales · " + sales.length); b.type = "button"; b.addEventListener("click", function () { ST.side = k; draw2(); }); tabs.appendChild(b); });
      wrap.appendChild(tabs); two.setAttribute("data-side", ST.side || "buy");
      two.appendChild(stdList("Where to buy", buy, "buy", "allB")); two.appendChild(stdList("Recent sales", sales, "sales", "allS")); wrap.appendChild(two);
    }
    if (MODE === "F") {
      var mix = buy.map(function (x) { return { x: x, t: P.pubT(x) }; }).concat(sales.map(function (x) { return { x: x, t: x.t }; })).sort(function (a, b) { return b.t - a.t; });
      var sec = el("section", "pstd"), head = el("div", "phead"); head.appendChild(el("h3", null, "The market for it")); head.appendChild(el("small", null, buy.length + " up now · " + sales.length + " sales seen · newest first")); sec.appendChild(head);
      var hd = el("div", "lhead lhbuy"); ["Price", "Stock", "Shop", "Where", "Seen"].forEach(function (t) { hd.appendChild(el("span", "lsort", t)); }); sec.appendChild(hd);
      var ls = el("div", "list lbuy"), shown = ST.allM ? mix : mix.slice(0, 15);
      shown.forEach(function (o) { var sold = sales.indexOf(o.x) >= 0, li = P.row(m.i, o.x, sold ? "sales" : "buy"); var tag = el("span", "ptag " + (sold ? "sold" : "up"), sold ? "Sold" : "Listed"); var pc = li.querySelector(".p"); if (pc) pc.appendChild(tag); ls.appendChild(li); });
      sec.appendChild(ls);
      if (mix.length > 15) { var mb = el("button", "pmore", ST.allM ? "Show fewer" : "Show all " + mix.length.toLocaleString("en-US")); mb.type = "button"; mb.addEventListener("click", function () { ST.allM = !ST.allM; draw2(); }); sec.appendChild(mb); }
      wrap.appendChild(sec);
    }
    ["histw"].forEach(function (c) { var f = card.querySelector("." + c); if (f) { var cl = f.cloneNode(true); cl.classList.add("open"); var bd = cl.querySelector(".cfbody"); if (bd) bd.hidden = false; var bt = cl.querySelector(".cfb"); if (bt) bt.disabled = true; wrap.appendChild(cl); } });
  }
  function draw() {
    if (/^([DEF]|G[1234])$/.test(MODE)) return draw2();
    var i = m.i, wrap = root.querySelector(".pbody"); wrap.textContent = "";
    var main = el("div", "pmain"), side = null;
    var noGrades = i.equip && (!m.LD || !m.fams.length || !m.fams.some(function (k) { return m.fam[k].basis === "sold" || m.fam[k].basis === "asking"; }));
    if (i.equip && noGrades) main.appendChild(el("p", "pplain", (P.world() !== "Windia" ? P.world() + " has" : "We have") + " no grade prices for this yet: too few sales with stats read. Every listing is below, with its stats on hover."));
    if (i.equip && !noGrades) {
      var fl = el("div", "pfilters");
      if (MODE === "A") { famChips(m, fl); amtRow(m, fl); }
      if (MODE === "B") tiles(m, fl);
      if (MODE === "C") { var q = el("div", "pask"); q.appendChild(el("b", null, "What are you after?")); fl.appendChild(q); famChips(m, fl); amtRow(m, fl, [["any", "Any amount"]]); }
      main.appendChild(fl);
      if (MODE === "A" || MODE === "C") { side = el("div", "psidewrap"); (MODE === "A" ? famPanel : ladderSide)(m, side); }
    }
    var wtb = el("section", "pwtb"); shopList(m, wtb); main.appendChild(wtb);
    var sl = el("section", "psales"); salesList(m, sl); main.appendChild(sl);
    ["histw", "morew"].forEach(function (c) { var f = card.querySelector("." + c); if (f) { var cl = f.cloneNode(true); cl.classList.add("open"); var bd = cl.querySelector(".cfbody"); if (bd && c === "histw") bd.hidden = false; var bt = cl.querySelector(".cfb"); if (bt) bt.addEventListener("click", function () { var b = cl.querySelector(".cfbody"); if (b) b.hidden = !b.hidden; }); main.appendChild(cl); } });
    wrap.appendChild(main); if (side) wrap.appendChild(side);
    wrap.classList.toggle("hasside", !!side);
  }
  function build() {
    var D = P.D(), i = D && D.byName[NAME]; if (!i) { document.body.appendChild(el("p", "pnone", "No " + NAME + " on this board.")); return; }
    P.pick(NAME);
    var tries = 0, t = setInterval(function () {
      card = $("ip"); if (!card || !card.querySelector(".ih") || !card.querySelector(".histw")) { if (++tries < 80) return; }
      clearInterval(t);
      // open Price history in the card once so its chart is there to carry over
      var hb = card.querySelector(".histw .cfb"); if (hb && !card.querySelector(".histw.open")) { hb.click(); }
      setTimeout(function () {
        card = $("ip");
        if (MODE === "CARD") { var mw = sp.get("open") && card.querySelector(".morew:not(.open) .cfb"); if (mw) { mw.click(); return setTimeout(function () { card = $("ip"); cardMode(i); }, 900); } return cardMode(i); }
        m = model(i);
        root = el("div", "ppage ip"); root.id = "ppage"; root.setAttribute("data-proto", MODE);
        root.appendChild(header(i));
        var hdr = el("div", "phdr"); hdr.appendChild(cardParts()); root.appendChild(hdr);
        root.appendChild(el("div", "pbody"));
        document.body.classList.add("protoon"); document.body.appendChild(root);
        draw(); window.scrollTo(0, 0); window.FM_PROTO_READY = true;
      }, 900);
    }, 150);
  }
  // the card itself: the "Prices by stat" button in the gap between the item info and the price strip (styled like the
  // search bar's "By stats" button; full width under the strip on a phone) and the "Open full page" link
  function cardMode(i) {
    var ih = card.querySelector(".ih"), strip = ih && ih.querySelector(".hstat");
    if (ih && i.equip) {
      var by = document.querySelector("#advbtn, .advbtn, button[aria-controls*='adv']"), b = by ? by.cloneNode(true) : el("button", "pbtn");
      b.removeAttribute("id"); b.classList.add("pbystat"); b.type = "button"; var sv = b.querySelector("svg"); b.textContent = ""; if (sv) b.appendChild(sv); b.appendChild(document.createTextNode(" Prices by stat"));
      b.setAttribute("aria-expanded", sp.get("open") ? "true" : "false");
      ih.insertBefore(b, strip);
      if (sp.get("open")) { var mb = card.querySelector(".morew .cfbody"); if (mb) mb.hidden = false; var g = card.querySelector(".gladder"); if (g) { b.lastChild.textContent = " Hide prices by stat"; card.insertBefore(g, ih.nextSibling); } }
    }
    var a = el("a", "pfull", "Open full page →"); a.href = "/?proto=A&item=" + encodeURIComponent(i.item); (ih.querySelector("div") || ih).appendChild(a);
    window.FM_PROTO_READY = true;
  }
  var css = el("style"); css.textContent = [
    ":root{--fSTR:#c0392b;--fDEX:#1e8449;--fINT:#1f5fbf;--fLUK:#7d3cb5;--fATT:#c25a00;--fMATT:#0f7c86;--fCRIT:#a07000;--fCRITDMG:#a07000;--fACC:#5d6d7e;--fAVOID:#2e7d6b;--fHP:#c2185b;--fMP:#1565c0;--fDEF:#6d4c41;--fMDEF:#5c6bc0;--fSPEED:#00838f;--fJUMP:#558b2f;--fTOTAL:#8e24aa;--fCLEAN:#4a6b2a;--fNOGAIN:#7a6a55}",
    ":root[data-theme=dark]{--fSTR:#ff8a7a;--fDEX:#6fd28a;--fINT:#86b4ff;--fLUK:#c9a0ff;--fATT:#ffad5c;--fMATT:#5fd6e0;--fCRIT:#f0c75e;--fCRITDMG:#f0c75e;--fACC:#b0bec5;--fAVOID:#7fd8c2;--fHP:#ff8fb8;--fMP:#8fc1ff;--fDEF:#d7b59e;--fMDEF:#a9b4ff;--fSPEED:#7fe0ea;--fJUMP:#b5dd8a;--fTOTAL:#e3a3f0;--fCLEAN:#b6d88f;--fNOGAIN:#cdbca5}",
    "body.protoon>*:not(#ppage):not(#gtip):not(script):not(style){display:none!important}",
    ".ppage{max-width:1240px;margin:0 auto;padding:14px max(16px,env(safe-area-inset-right)) 40px max(16px,env(safe-area-inset-left));color:var(--ink)}",
    ".ptop{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px}.pback{font-weight:800;color:var(--ink);background:var(--panel);border:var(--bw) solid var(--wood);border-radius:999px;padding:8px 16px;text-decoration:none;box-shadow:var(--shadow-sm);min-height:40px;display:inline-flex;align-items:center}",
    ".plive{font-size:.86rem;color:var(--muted);display:inline-flex;align-items:center;gap:6px}.plive .dot{width:8px;height:8px;border-radius:50%;background:var(--up)}",
    ".pshare{margin-left:auto;font:inherit;font-weight:800;background:var(--panel);color:var(--ink);border:var(--bw) solid var(--wood);border-radius:999px;padding:8px 16px;min-height:40px;cursor:pointer}.pcopy{width:100%;font:inherit;padding:6px}",
    ".phdr .ih{background:var(--panel);border:var(--bw) solid var(--wood);border-radius:14px;padding:14px;box-shadow:var(--shadow)}.hsv .hctx{display:block;font-size:.74rem;color:var(--muted);font-weight:700;margin-top:2px}",
    ".pbody{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;margin-top:14px}@media(min-width:1000px){.pbody.hasside{grid-template-columns:minmax(0,1fr) 340px}.ppsidewrap{order:2}}",
    "@media(max-width:999px){.ppsidewrap{order:-1}}",
    ".pmain>section,.pmain>.cfold,.pfilters,.ppside{background:var(--panel);border:var(--bw) solid var(--wood);border-radius:14px;padding:12px 14px;box-shadow:var(--shadow-sm);margin-bottom:14px}",
    ".ppside{position:sticky;top:12px}.ppside h3,.phead h3{margin:0;font-family:var(--display);font-size:1.15rem}.ppside h4,.ptileh{margin:12px 0 6px;font-size:.76rem;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}",
    ".pbasis,.pnote{display:block;color:var(--muted);font-size:.78rem;margin-top:2px}",
    ".phead{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}.phead small{color:var(--muted)}.psort{margin-left:auto;font:inherit;border:1.5px solid var(--line2);border-radius:8px;padding:5px 8px;background:var(--panel);color:var(--ink)}",
    ".pchips{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0}.pamt{margin-top:8px}.pchip{font:inherit;font-weight:800;display:inline-flex;align-items:center;gap:6px;border:1.5px solid var(--line2);background:var(--panel);color:var(--ink);border-radius:999px;padding:6px 12px;min-height:36px;cursor:pointer}",
    ".pchip small{font-weight:700;color:var(--muted)}.pchip.on{background:var(--ink);color:var(--panel);border-color:var(--ink)}.pchip.on small{color:inherit;opacity:.8}.pchip .fi{width:14px;height:14px}",
    ".pchip.on[class*=f-]{background:var(--fc);border-color:var(--fc);color:#fff}:root[data-theme=dark] .pchip.on[class*=f-]{color:#1a1208}",
    ".pexact{display:inline-flex;align-items:center;gap:6px;font-weight:800;margin-left:4px}.pexact select{font:inherit;border:1.5px solid var(--line2);border-radius:8px;padding:4px 6px;background:var(--panel);color:var(--ink)}",
    ".pask{font-family:var(--display);font-size:1.05rem;margin-bottom:4px}",
    "[class*=' f-'],[class^='f-']{--fc:var(--fTOTAL)}.f-STR{--fc:var(--fSTR)}.f-DEX{--fc:var(--fDEX)}.f-INT{--fc:var(--fINT)}.f-LUK{--fc:var(--fLUK)}.f-ATT{--fc:var(--fATT)}.f-MATT{--fc:var(--fMATT)}.f-CRIT{--fc:var(--fCRIT)}.f-CRITDMG{--fc:var(--fCRITDMG)}.f-ACC{--fc:var(--fACC)}.f-AVOID{--fc:var(--fAVOID)}.f-HP{--fc:var(--fHP)}.f-MP{--fc:var(--fMP)}.f-DEF{--fc:var(--fDEF)}.f-MDEF{--fc:var(--fMDEF)}.f-SPEED{--fc:var(--fSPEED)}.f-JUMP{--fc:var(--fJUMP)}.f-TOTAL{--fc:var(--fTOTAL)}.f-CLEAN{--fc:var(--fCLEAN)}.f-NOGAIN{--fc:var(--fNOGAIN)}",
    ".fi{width:13px;height:13px;fill:var(--fc);flex:none}.pchip.on .fi{fill:currentColor}",
    ".fbadge{align-self:flex-start;width:fit-content;display:inline-flex;align-items:center;gap:4px;font-size:.78rem;font-weight:800;border:1.5px solid var(--fc);color:var(--fc);border-radius:6px;padding:1px 6px;margin-left:6px;white-space:nowrap;cursor:help}",
    ".prow{display:grid;grid-template-columns:16px minmax(0,1fr) auto;grid-template-rows:auto auto;column-gap:8px;width:100%;text-align:left;font:inherit;color:var(--ink);background:transparent;border:0;border-left:4px solid var(--fc);border-radius:6px;padding:7px 8px;margin:4px 0;cursor:pointer}",
    ".prow:hover,.prow.on{background:var(--sel)}.prow .fi{grid-row:1/3;align-self:center;width:15px;height:15px}.prn b{display:block}.prn small,.prc{color:var(--muted);font-size:.76rem}.prp{font-weight:800;align-self:center}.prc{grid-column:3;text-align:right}",
    ".ptabs{display:flex;flex-wrap:wrap;gap:6px}.ptiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px}",
    ".ptile{font:inherit;color:var(--ink);text-align:left;background:var(--panel);border:1.5px solid var(--line2);border-left:5px solid var(--fc);border-radius:10px;padding:9px 11px;cursor:pointer;display:flex;flex-direction:column;gap:2px}",
    ".ptile.on{background:var(--sel);border-color:var(--fc)}.ptn{display:flex;align-items:center;gap:6px;font-weight:800;font-size:.84rem}.ptile b{font-size:1.05rem}.ptile small{color:var(--muted);font-size:.76rem}.ptile .pthin{color:var(--ask)}",
    ".pladder{width:100%;border-collapse:collapse;margin-top:8px;font-size:.86rem}.pladder th{text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);padding:4px}.pladder td{padding:6px 4px;border-top:1px solid var(--line)}.pladder tr{cursor:pointer}.pladder tr.on td{background:var(--sel)}",
    ".pcallout{background:var(--up-soft);border:1.5px solid var(--up);border-radius:10px;padding:9px 12px;margin:6px 0 10px;font-size:.9rem}.pcallout b{color:var(--up);margin-right:4px}",
    ".li.pdeal{box-shadow:inset 4px 0 0 var(--up)}.pdealtag{display:block;font-size:.7rem;font-weight:800;color:var(--up)}",
    ".pmore{display:block;width:100%;margin-top:8px;font:inherit;font-weight:800;padding:10px;border-radius:10px;border:1.5px dashed var(--line2);background:transparent;color:var(--ink);cursor:pointer}",
    ".pnone,.pplain{color:var(--muted);font-weight:700}.pplain{background:var(--panel);border:var(--bw) solid var(--wood);border-radius:14px;padding:12px 14px}",
    ".p2 .pstd,.p2>.cfold{background:var(--panel);border:var(--bw) solid var(--wood);border-radius:14px;padding:12px 14px;box-shadow:var(--shadow-sm);margin-bottom:14px}",
    ".p2 .gladder{margin:0}.p2 .gladder .lgsel{display:none}.pfor{margin:10px 0 0;font-weight:700}.plink{font:inherit;font-weight:800;background:none;border:0;color:var(--accent,var(--wood));text-decoration:underline;cursor:pointer;padding:0}",
    ".ptabs2{display:none;gap:8px;margin-bottom:10px}.ptabs2 .pbtn{flex:1;font:inherit;font-weight:800;padding:10px;border-radius:10px;border:1.5px solid var(--line2);background:var(--panel);color:var(--ink)}.ptabs2 .pbtn.on{background:var(--ink);color:var(--panel);border-color:var(--ink)}",
    "@media(min-width:1100px){.ppage[data-proto=E]{max-width:1600px}.ptwo{display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:start}}",
    "@media(max-width:1099px){.ptabs2{display:flex}.ptwo[data-side=buy] .pstd:nth-child(2),.ptwo[data-side=sold] .pstd:nth-child(1){display:none}}",
    ".ptag{display:inline-block;margin-left:6px;font-size:.7rem;font-weight:800;border-radius:6px;padding:1px 6px;vertical-align:middle}.ptag.up{background:var(--up-soft);color:var(--up)}.ptag.sold{background:var(--ink);color:var(--panel)}",
    ".gtabw{overflow-x:auto}.gtab{width:100%;border-collapse:collapse;font-size:.95rem}.gtab th{text-align:left;font-size:.72rem;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);padding:6px 10px;background:var(--panel2);white-space:nowrap}",
    ".gtab td{padding:9px 10px;border-top:1px solid var(--line);white-space:nowrap}.gtab tr:not(.gsh){cursor:pointer}.gtab tr:not(.gsh):hover td{background:var(--sel)}.gtab tr.on td{background:var(--sel);box-shadow:inset 0 2px 0 var(--accent,var(--wood)),inset 0 -2px 0 var(--accent,var(--wood))}",
    ".gtab .gp{font-weight:800;font-family:var(--display)}.gthin{color:var(--ask);font-weight:700;margin-left:4px}.gsh td{font-weight:800;font-size:.8rem;text-transform:uppercase;letter-spacing:.05em;color:var(--ink);padding-top:14px;border-top:0}",
    ".gline,.gevery{display:grid;grid-template-columns:130px minmax(0,1fr);gap:10px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}.gevery{border-top:0;margin-bottom:8px;grid-template-columns:130px repeat(auto-fit,minmax(150px,max-content))}.gll{font-size:1rem}",
    ".gsteps{display:flex;gap:8px;flex-wrap:wrap}.gstep{font:inherit;color:var(--ink);text-align:left;background:var(--panel);border:1.5px solid var(--line2);border-radius:10px;padding:7px 11px;cursor:pointer;display:grid;min-width:110px}.gstep.on{border-color:var(--accent,var(--wood));background:var(--sel)}",
    ".gsn{font-weight:800;font-size:.85rem}.gsp{font-weight:800;font-family:var(--display);font-size:1.05rem}.gsc{font-size:.75rem;color:var(--muted);font-weight:700}",
    ".gmx td.gcell{text-align:center;cursor:pointer}.gmx td.gcell b{display:block;font-family:var(--display)}.gmx td.gcell small{color:var(--muted);font-weight:700}.gmx td.none{color:var(--muted);cursor:default}.gmx td.on{background:var(--sel);box-shadow:inset 0 0 0 2px var(--accent,var(--wood))}.gnote{color:var(--muted);font-size:.85rem;margin:8px 0 0}",
    "@media(max-width:600px){.gline{grid-template-columns:1fr}.gevery{grid-template-columns:1fr 1fr}.gevery .gll{grid-column:1/-1}.gsteps .gstep{min-width:0;flex:1 1 28%}.gtab td,.gtab th{padding:7px 6px}}",
    ".g4{grid-template-columns:150px minmax(0,1fr)}.g4l{display:grid}.g4n{color:var(--muted);font-size:.78rem;font-weight:700}.g4s{flex-wrap:nowrap;overflow-x:auto;padding-bottom:6px;scroll-snap-type:x proximity}.g4s .gstep{flex:none;min-width:118px;scroll-snap-align:start}",
    "@media(max-width:600px){.g4{grid-template-columns:1fr}.g4s .gstep{flex:none;min-width:112px}}",
    ".pbystat{margin:0 8px;align-self:center}.pfull{display:inline-block;margin-top:6px;font-weight:800}@media(max-width:600px){.ih .pbystat{order:9;width:100%;margin:8px 0 0}}",
    "@media(prefers-reduced-motion:reduce){.ppage *{transition:none!important;animation:none!important}}"
  ].join("\n");
  document.head.appendChild(css);
  var w0 = setInterval(function () { var D = P && P.D(); if (D && D.byName && D.byName[NAME] && !D.preview && D.list.length > 20) { clearInterval(w0); build(); } }, 300);
})();
