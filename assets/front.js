// The front page: search, the price list and the best deals on
// one screen. The board (assets/board.js) still does the prices, search, filters and item card; this file adds the deals
// beside the list, one item's facts while its row is pointed at, the phone's Sort & filter sheet, and the keyboard paths.
// Styles: assets/front.css. Everything here is under <html class="fr">.
(function () {
  "use strict";
  var F = window.FMFRONT, $ = function (i) { return document.getElementById(i); }; if (!F) return;
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function btn(c, x, f) { var b = el("button", c, x); b.type = "button"; b.addEventListener("click", f); return b; }
  var PHONE = matchMedia("(max-width: 999px), (orientation: landscape) and (max-height: 640px) and (max-width: 1100px)");
  // the best deals stand beside the prices or nowhere: phones have them on the Deals page only. A phone
  // that opens like a book is wide enough for both when it is held sideways (iPhone Duo: 951 x 585, assets/front.css "opened phone")
  var BOOK = matchMedia("(min-width: 860px) and (max-width: 1100px) and (min-height: 480px) and (orientation: landscape)");
  function beside() { return !PHONE.matches || BOOK.matches && !document.documentElement.classList.contains("tx"); }
  var D = function () { return window.fmD && fmD(); }, q = $("q"), firstRows = $("rows"), rows = firstRows.parentNode, NB = "\u00a0";
  function ago(t) { var m = Math.max(0, Math.round((Date.now() - t) / 6e4)); return m < 1 ? "just" + NB + "now" : m < 60 ? m + NB + "min" + NB + "ago" : m < 1440 ? Math.round(m / 60) + NB + "h" + NB + "ago" : Math.round(m / 1440) + NB + "d" + NB + "ago"; }
  function place(l) { return ((l.c ? "Ch " + l.c : "") + (l.r ? (l.c ? " · " : "") + String(l.r).replace(/^FM/, "FM ") : "")).replace(/ /g, NB); }
  // "Gloves Attack Scroll 60%": the rate is a small tag beside the name, as in the list
  function name(n) { var s = F.name(n), m = /^(.*Scroll) (\d+%|Chaos|Superior)$/.exec(s.replace(/: /, " ")), b = el("span", "fn", m ? m[1] : s); if (m) b.appendChild(el("span", "tg tier", m[2])); return b; }

  // members: the box of flips from the last 10 minutes sits at the top of the best deals on a computer, under the prices on a phone
  function flips() { var a = $("alert"), d = $("fdeals"); if (PHONE.matches ? a.parentNode === d : a.parentNode !== d) { if (PHONE.matches) document.querySelector(".wrap").insertBefore(a, document.querySelector(".wrap > .main")); else d.insertBefore(a, $("fdl")); } }
  flips(); PHONE.addEventListener("change", flips);
  // larger text on a phone (Safari's "aA", Android's text size): how many times larger, asked of a piece of text itself, because
  // nothing else says it. On Prices the line under the name goes first, then the name, then the word on the world button (tx-n, tx-w); on
  // the other pages the search stands beside the worlds, so the word goes sooner (tx-i). Both worlds and
  // the search always stay in reach. tx-2, tx-1 and tx-s: how little fits on a line, less each time; tx-3: a wider screen whose letters no longer fit an item's list side by side. tx-d: the computer's layout with larger letters; tx-4: there too, when the deals no longer fit beside the prices. At the usual size nothing here changes anything
  var probe = el("span", "txp", "M"); probe.setAttribute("aria-hidden", "true"); document.body.appendChild(probe);
  var SIDE = matchMedia("(min-width: 480px) and (max-width: 1100px) and (max-height: 640px) and (orientation: landscape)");
  function text() {
    var R = document.documentElement, C = R.classList, k = Math.max(parseFloat(getComputedStyle(probe).fontSize) || 16, probe.offsetHeight) / 16, w = R.clientWidth, on = k > 1.05 && PHONE.matches;
    ["tx", "tx-n", "tx-w", "tx-i"].forEach(function (c) { C.toggle(c, on && c === "tx"); }); [["tx-2", 300], ["tx-1", 215], ["tx-s", 150]].forEach(function (c) { C.toggle(c[0], on && w / k < c[1]); }); C.toggle("tx-3", w > 640 && k > 1.2); var wide = !PHONE.matches; C.toggle("tx-d", wide && k > 1.05); C.toggle("tx-4", wide && w / k < 640); if (k > 1.05) R.style.setProperty("--tk", k.toFixed(3)); else R.style.removeProperty("--tk"); if (!on) return;
    R.style.setProperty("--tk", k.toFixed(3)); R.style.setProperty("--tb", Math.min(k, 2, Math.max(1, w / 275)).toFixed(3));   // twice at most: the bar is no taller
    var W = $("worldsw"), room = w - 24, h = document.querySelector(".top .brand h1"), g = document.createRange(); g.selectNodeContents(h);
    var live = document.querySelector(".top .livew"), sign = live && live.getClientRects().length ? Math.ceil(live.getBoundingClientRect().width) + 8 : 0;   // Live or Delayed, left of the worlds
    var full = W.offsetWidth + sign, one = W.querySelector('button[aria-pressed="true"]'), small = full - (one ? one.offsetWidth - 44 : 0), tight = full > room - 150;
    if (tight) C.add("tx-i"); if (52 + full > room) C.add("tx-w");
    if (h.offsetHeight && 52 + g.getBoundingClientRect().width + (52 + full > room ? small : full) > room) C.add("tx-n");
    R.style.setProperty("--ww", (tight ? small : full) - sign + "px"); R.style.setProperty("--lw", sign + "px");
    if (!SIDE.matches) return;
    // held sideways the name, the search and the worlds share one row: the name gives way first, then the world's word, and the search keeps room for its own word
    var nb = document.querySelector(".nb"), nm = g.getBoundingClientRect().width, left = w - (nb ? nb.offsetWidth : 0) - 89 - (150 + 40 * k);
    C.toggle("tx-n", nm + full > left); C.toggle("tx-w", full > left);
    R.style.setProperty("--sl", Math.ceil((nm + full > left ? 60 : 67 + nm)) + "px"); R.style.setProperty("--sr", Math.ceil((full > left ? small : full) + 22) + "px"); R.style.setProperty("--tb", Math.min(k, 1.15).toFixed(3));
  }
  // the header gets its room while the page is still loading: the browser must not take that for a reason to scroll it out of sight
  if (!window.scrollY && PHONE.matches) { document.documentElement.style.overflowAnchor = "none"; window.addEventListener("load", function () { setTimeout(function () { document.documentElement.style.overflowAnchor = ""; }, 1000); }); }
  text(); window.addEventListener("resize", text); PHONE.addEventListener("change", text); if (window.ResizeObserver) { var tq = 0, RO = new ResizeObserver(function () { if (probe.offsetHeight < 17 && !document.documentElement.classList.contains("tx")) text(); else if (!tq) tq = requestAnimationFrame(function () { tq = 0; text(); }); });   // larger letters: next frame, because the bar below watches its own names too
    RO.observe(probe); if (document.querySelector(".top .livew")) RO.observe(document.querySelector(".top .livew")); } if (document.fonts && document.fonts.ready) document.fonts.ready.then(text);

  // ---------- best deals: the site's own Best deals, the ones a player can still reach. Seen in the last 2 hours, with the
  // channel and room read, worth the most first, as on the Deals page. A seller's name that wasn't read is said in
  // words: the shop can be walked to without it. Equipment only once its stats can be shown
  var DL = null, LEAST = 1e4;   // the box says "10K profit or more"
  function deals() {
    var L = F.rows(); if (!L || !DL) return null;
    return L.filter(function (r) {
      if (!(r.st === "up" || r.st === "recent") || !r.c || !r.r) return false;
      r.gain = DL._.est(r).net; if (!(r.gain >= LEAST)) return false;   // no estimate on the Deals page: not one of the best here either
      if (r.eq) { r.say = DL._.stats(r); if (!r.say || !r.say.length || (r.k && r.say[0].t.indexOf(DL._.SN[r.k] + " ") !== 0)) return false; }   // the stat its price rests on has to be one we can show
      return true;
    }).sort(function (a, b) { return b.gain - a.gain || b.t - a.t; });
  }
  function under(r) { return Math.round((1 - r.p / r.typ) * 100) + "% under"; }
  function said(r) { return r.say ? r.say.map(function (x) { return x.t.replace(/ /g, NB); }).join(", ") : ""; }
  function noName(r) { return !r.s || r.s === "name not read"; }
  // name and price, then the shop's place and the profit. Its stats, its age and a seller's name that wasn't read are said aloud, in
  // the title, and in the item's window that a press opens
  function dealRow(r) {
    var b = btn("fd", null, function () { F.open(r); }), t = el("span", "fd-t"), more = [said(r), "seen " + ago(r.seen), noName(r) ? "seller\u2019s name not read" : ""].filter(Boolean).join(", "); b.dataset.item = r.item; b.appendChild(F.icon(r.item));
    var a = el("span", "fd-1"); a.appendChild(name(r.item)); a.appendChild(F.money(r.p)); t.appendChild(a);
    var c = el("span", "fd-2"); c.appendChild(el("span", "fd-pl", place(r).replace(NB + "\u00b7", ",").replace(" \u00b7", ","))); var g = el("span", "good"); g.appendChild(el("span", "mz", "+" + F.money(r.gain).textContent)); g.appendChild(el("span", "fd-pr", r.q > 1 ? " for" + NB + "all" + NB + r.q : " profit"));
    g.appendChild(el("span", "sr", (r.q > 1 ? " profit" : "") + ", " + under(r) + " typical, " + more)); c.appendChild(g); t.appendChild(c); b.appendChild(t); b.title = under(r) + " typical, " + more.replace(/\u00a0/g, " ");
    [a.firstChild, a.lastChild, c.firstChild].forEach(function (x) { if (x) x.appendChild(el("span", "sr", ", ")); });   // read aloud with a pause between the parts
    return b;
  }
  function waiting(n) { var w = el("div", "fr-wait"); w.setAttribute("aria-hidden", "true"); while (n--) w.appendChild(el("i")); return w; }
  var box = $("fdl"), sig = "wait";   // the page arrives with the box saying it is loading
  function again() { drawDeals(); }
  // the list's own files didn't arrive: say so and offer another try, never "Loading" for good
  function noDeals() {
    var p = el("p", "fr-load", "Deals didn't load. "); sig = "wait"; box.textContent = "";
    p.appendChild(btn("fback", "Try again", function () { if (!full(D())) return location.reload(); sig = ""; drawDeals(); asked = false; })); box.appendChild(p);
  }
  // the board with its shops and sales. The quick first prices have none, so there are no deals in them
  function full(d) { return !!d && !d.preview && !!(d.snap || d.list.length); }
  function drawDeals(force) {
    if (!beside()) return; var L = deals(); if (!L) { if (gaveUp) return noDeals(); if (!sig || force) { sig = "wait"; box.textContent = ""; box.appendChild(el("p", "fr-load", "Loading deals")); box.appendChild(waiting(9)); } return; }
    // drawn again only when something in it changed, so a pointer or a keyboard resting on a deal is left alone
    var s = [box.clientHeight, box.clientWidth].concat(L.slice(0, 40).map(function (r) { return r.id + r.typ + ago(r.seen) + said(r); })).join("|"); if (s === sig && !force) return; sig = s;
    var was = document.activeElement, at = was && was.classList.contains("fd") ? was.dataset.item : ""; box.textContent = "";
    L.slice(0, 40).forEach(function (r) { box.appendChild(dealRow(r)); }); while (box.children.length > 3 && box.scrollHeight > box.clientHeight + 1) box.lastChild.remove();
    if (!L.length) box.appendChild(el("p", "fr-none", $("oldline").hidden ? "No deal with 10K profit or more right now." : "No fresh deals until new scans come in."));
    roving(box, ".fd");
    if (at) { var b = [].filter.call(document.querySelectorAll(".fd"), function (x) { return x.dataset.item === at; })[0]; if (b) b.focus({ preventScroll: true }); }
  }

  // one quiet line under the best deals: members see new ones sooner. Not shown to members (html.onetab is set before the
  // first drawing, so it neither pops in nor out)
  [].forEach.call(document.querySelectorAll(".fmega button"), function (b) { b.addEventListener("click", F.how); });

  // ---------- one item's facts in the deals' place while its row is pointed at or reached by keyboard: nothing covers the list
  var peek = $("fpeek"), on = "", pt = 0;
  function facts(i) {
    peek.textContent = ""; var h = el("div", "fp-h"); h.appendChild(F.icon(i.item)); var t = el("div"); t.appendChild(name(i.item)); t.appendChild(el("small", null, (i.equip ? F.cleanSold(i) + " clean sale" + (F.cleanSold(i) === 1 ? "" : "s") + " seen" : i.salesN + " seen sold") + (span() ? " \u00b7 " + span() : "") + PART)); h.appendChild(t); peek.appendChild(h);
    var p = el("div", "fp-p"); p.appendChild(el("small", null, F.askTyp(i) ? (i.salesN ? "Asking price, too few sales yet" : "Asking price, no sales seen yet") : F.few(i) ? "From " + F.few(i) + (F.few(i) === 1 ? " sale" : " sales") + ", too few to be sure" : F.clean(i) ? "Typical price, no scrolls used" : "Typical price")); p.appendChild(F.money(i.typ)); peek.appendChild(p);
    if (i.lo && i.hi && i.hi > i.lo) { var g = el("p", "fp-r", (F.askTyp(i) ? "Most ask " : F.few(i) ? "Sold for " : "Most sell for ")); g.appendChild(F.money(i.lo)); g.appendChild(document.createTextNode(" to ")); g.appendChild(F.money(i.hi)); peek.appendChild(g); }
    var ch = F.chart(i, Math.max(260, peek.clientWidth - 32 || $("fdeals").clientWidth - 34)); if (ch) { var fc = el("div", "fp-g"); fc.appendChild(ch); peek.appendChild(fc); }
    var s = el("div", "fp-s"); peek.appendChild(s); if (i.equip) return byStat(s, i);
    var b = (i.buy || []).filter(function (l) { return !l.so && !l.b && l.u > 0 && l.st !== "sold" && l.st !== "gone"; }).sort(function (x, y) { return F.rowPrice(i, x) - F.rowPrice(i, y); }), known = b.filter(function (l) { return l.c && l.r; }); if (known.length > 2) b = known;
    s.appendChild(el("h3", null, b.length ? "Cheapest shops" : "Nobody is selling one right now")); b.slice(0, innerHeight > 860 ? 8 : 5).forEach(function (l) { var r = el("div", "fp-l"); r.appendChild(F.money(F.rowPrice(i, l))); var x = el("div"); x.appendChild(el("b", null, place(l) || "Place not read")); x.appendChild(el("small", null, F.seller(l) + " · " + ago(l.t))); r.appendChild(x); s.appendChild(r); });
  }
  // equipment: the lowest asking price for each value of its main stat, read by the item card's own model, which leaves
  // out readings that are not confirmed
  function byStat(host, i) {
    var B = window.FMEQB; if (!B) { host.appendChild(el("p", "fr-none", "Open the item for prices by stat.")); return; }
    B.model(i.item).then(function (m) {
      var g = {}; m.copies.forEach(function (c) { if (c.kind !== "ask" || c.fake || !c.read || c.read.value == null) return; var k = c.P + "|" + c.read.value, o = g[k] || (g[k] = { c: c, u: c.u, n: 0 }); o.n++; if (c.u < o.u) o.u = c.u; });
      var L = Object.keys(g).map(function (k) { return g[k]; }).filter(function (o) { o.d = window.EquipRoll.display(o.c.read); return o.d && !o.d.withheld; }).sort(function (a, b) { return b.d.value - a.d.value; });
      host.textContent = ""; host.appendChild(el("h3", null, L.length ? "Lowest asking price by stat" : "No copies for sale with stats we could read"));
      L.slice(0, innerHeight > 860 ? 10 : 7).forEach(function (o) { var r = el("div", "fp-l"); r.appendChild(el("b", null, (o.c.P === "MATT" ? "M.ATT" : o.c.P) + " " + o.d.value + (o.d.base_known && o.d.vs_base != null && o.d.vs_base !== "0" ? " (" + o.d.vs_base + ")" : ""))); var x = el("div"); x.appendChild(F.money(o.u)); x.appendChild(el("small", null, o.n + " for sale")); r.appendChild(x); host.appendChild(r); }); fits();
    }, function () {});
  }
  // only whole lines: the shops or stats that don't fit under the chart are left out
  function fits() { var L = peek.querySelectorAll(".fp-l"), k = L.length; while (k > 2 && peek.scrollHeight > peek.clientHeight + 1) L[--k].remove(); }
  function look(n, wait) { if (PHONE.matches) return; on = n; clearTimeout(pt); pt = setTimeout(function () { var i = D() && D().byName[n]; if (!i || !D().snap || !i.typ) return; facts(i); peek.hidden = false; fits(); }, wait); }
  function away() { on = ""; clearTimeout(pt); peek.hidden = true; }
  // what a screen reader says when the arrow keys reach a row: the item, its price, its change and its sales
  function spoken(r) { var t = function (q) { var e = r.querySelector(q); return e ? e.textContent.trim() : ""; }, p = r.cells[1].querySelector(".num"), cb = r.querySelector(".chb .pct"), c = cb ? cb.textContent : "", n = t(".col-sales").replace(/\D/g, ""); return [F.name(r.dataset.item), p ? p.textContent.trim() + " mesos" + (r.cells[1].querySelector(".lgt") ? " clean" : "") : "", /\d/.test(c) ? c + " in " + days(F.gap()) : t(".chn").toLowerCase(), n ? n + " seen sold" + (span() ? ", " + span().replace("Last", "last") : "") + ", partial data" : ""].filter(Boolean).join(", "); }
  rows.addEventListener("mouseover", function (e) { var r = e.target.closest("tr[data-item]"); if (r && r.dataset.item !== on && !document.documentElement.classList.contains("fm-scrolling")) look(r.dataset.item, peek.hidden ? 260 : 80); });
  rows.addEventListener("mouseleave", away);
  rows.addEventListener("focusin", function (e) { var r = e.target.closest("tr[data-item]"); if (!r) return; [].forEach.call(rows.querySelectorAll('tr[tabindex="0"]'), function (x) { if (x !== r) x.tabIndex = -1; }); [].forEach.call(rows.querySelectorAll('.chb[tabindex="0"]'), function (x) { x.tabIndex = -1; }); r.tabIndex = 0; var xb = r.querySelector(".chb"); if (xb) xb.tabIndex = 0; r.setAttribute("aria-label", spoken(r)); if (r.matches(":focus-visible")) look(r.dataset.item, 120); });
  rows.addEventListener("focusout", function (e) { if (!e.relatedTarget || !rows.contains(e.relatedTarget)) away(); });

  // ---------- keyboard: one Tab stop for the kinds, one for the list, one for the deals; arrow keys move inside them
  function move(L, from, k) { var i = L.indexOf(from), n = k === "Home" ? 0 : k === "End" ? L.length - 1 : k === "ArrowDown" || k === "ArrowRight" ? i + 1 : i - 1; return L[Math.max(0, Math.min(L.length - 1, n))]; }
  function roving(host, sel) { var L = [].slice.call(host.querySelectorAll(sel)); L.forEach(function (b, k) { b.tabIndex = k ? -1 : 0; }); }
  function arrows(host, sel, keys) { host.addEventListener("keydown", function (e) { var c = e.target.closest(sel); if (!c || e.target !== c || !keys.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return; e.preventDefault(); var L = [].slice.call(host.querySelectorAll(sel)).filter(function (x) { return x.offsetHeight; }), t = move(L, c, e.key); if (!t) return; L.forEach(function (x) { x.tabIndex = x === t ? 0 : -1; }); t.focus(); t.scrollIntoView({ block: "nearest" }); }); }
  arrows($("chips"), ".cchip", /^(ArrowLeft|ArrowRight|Home|End)$/); arrows(rows, "tr[data-item]", /^(ArrowDown|ArrowUp|Home|End)$/); arrows(box, ".fd", /^(ArrowDown|ArrowUp|Home|End)$/);

  // ---------- Sort & filter on phones, the order in words, and a tag for everything that shortens the list
  var SORTS = [["vol", -1, "Total Mesos Asked"], ["salesN", -1, "Most Seen Sold"], ["salesN", 1, "Least Seen Sold"], ["typ", -1, "Highest Price"], ["typ", 1, "Lowest Price"], ["chg", -1, "Rising Most"], ["chg", 1, "Falling Most"]], WORDS = { "best-1": "Highest cheapest shop", "best1": "Lowest cheapest shop" };
  // these orders rest on what the scans saw sold: the line over the list says the period, and that it is not every sale
  var COUNTED = /^(vol|salesN)-?1$/;
  // the coin stands for the word "mesos", read aloud as the word
  function coin(e, t) { t.split("mesos").forEach(function (x, k) { if (k) { var c = el("span", "coin"); c.setAttribute("role", "img"); c.setAttribute("aria-label", "mesos"); e.appendChild(c); } if (x) e.appendChild(document.createTextNode(x)); }); return e; }
  function days(g) { return g + (g > 1 ? " days" : " day"); }
  function done() { if (PHONE.matches && !$("fbox").hidden) $("fbtn").click(); }
  SORTS.forEach(function (s) { var b = btn("fchip", null, function () { F.sort(s[0], s[1]); if (!$("fbox").hidden) $("fbtn").click(); }); coin(b, s[2].replace("Mesos", "mesos")); b.dataset.s = s[0] + s[1]; $("fsort").querySelector(".fchips").appendChild(b); });
  var KIND = [["All", "All"]].concat(F.cats().slice(1).map(function (c) { return [c[0], c[0] === "Cash" ? "NX" : c[0]]; })); KIND.splice(5, 0, ["Stars", "Throwing Stars"]);
  KIND.forEach(function (k) { var b = btn("fchip", k[1], function () { F.cat(k[0]); done(); }); b.dataset.k = k[0]; $("fkinds").querySelector(".fchips").appendChild(b); });
  // the days the sales on the page really cover: "Last 7 days" only when the first one is from the start of those 7 days and the newest
  // from the last day, else their dates. "" before any price is there and while the first quick prices, which carry no sales, are up
  var SPAN = { d: null, t: "" }, PART = " \u00b7 Partial data";
  function span() {
    var d = D(); if (!d || d.preview || !d.list.length) return ""; if (SPAN.d === d && Date.now() - SPAN.at < 6e4) return SPAN.t;
    var a = Infinity, z = 0, now = Date.now(), H = 36e5; d.list.forEach(function (i) { (i.sales || []).forEach(function (x) { if (x.t > now) return; if (x.t < a) a = x.t; if (x.t > z) z = x.t; }); });
    var M = function (t) { return new Date(t).toLocaleDateString("en-US", { month: "short" }); }, N = function (t) { return new Date(t).getDate(); };
    SPAN = { d: d, at: now, t: !z ? "No sales seen" : now - a >= 156 * H && now - z <= 24 * H ? "Last 7 days" : M(a) === M(z) && N(a) === N(z) ? M(a) + " " + N(a) : M(a) + " " + N(a) + " to " + M(z) + " " + N(z) };
    return SPAN.t;
  }
  function order() { var s = F.sort(), k = s[0] + s[1], o = SORTS.filter(function (x) { return x[0] + x[1] === k; })[0], w = o ? o[2] : WORDS[k] || ""; return w ? "Sorted by " + w.toLowerCase() : "Sorted"; }
  // each part is one piece, so a narrow line breaks between them. The period keeps its room until it is known, and gives it up when the full prices don't come
  function basis(e, k) { var c = COUNTED.test(k), t = span(); e.appendChild(coin(el("span"), order() + (c ? "," : ""))); if (!c) return; [[(t || "Last 7 days").replace(/^(Last|No) /, function (x) { return x.toLowerCase(); }) + ",", t ? "" : "wait"], ["partial data", ""]].slice(t || !gaveUp ? 0 : 1).forEach(function (x) { e.appendChild(document.createTextNode(" ")); e.appendChild(el("span", x[1], x[0])); }); }
  // the explanation and the rows say no period before it is known
  function period() {
    var t = span(), x = !t || t === "No sales seen" ? "" : t, d = x === "Last 7 days", said = (x ? x + ", from" : "From") + " our scans."; [].forEach.call(document.querySelectorAll(".fsold > span"), function (e) { if (e.textContent !== said) e.textContent = said; });
    var c = document.querySelector("#prices-view th .sold-d"), w = d || !t && !gaveUp ? ", 7 days" : x ? ", " + x : ""; if (c) { if (c.textContent !== w) c.textContent = w; c.classList.toggle("wait", !t && !gaveUp); }
  }
  function words() {
    document.body.classList.toggle("fq", !!q.value.trim());
    switched(); shelf(); var hd = $("pth"), ht = F.cat() === "All" ? "All Prices" : KIND.filter(function (x) { return x[0] === F.cat(); }).map(function (x) { return x[1]; })[0] || "Prices"; if (hd.textContent !== ht) hd.textContent = ht;
    var s = F.sort(), n = $("fby"), k = s[0] + s[1], base = k === "vol-1"; var fn = $("fnow").firstElementChild; fn.textContent = ""; basis(fn, k); fn.parentNode.classList.toggle("ct", COUNTED.test(k)); period();
    var back = n.querySelector(".fback"), held = back && back === document.activeElement;   // new prices write these words again: the button stays the same one, so the keyboard and a press under way keep it
    if (base) { n.textContent = ""; basis(n, k); if (held) $("fbtn").focus({ preventScroll: true }); } else if (!back) { n.textContent = ""; n.appendChild(coin(btn("fback", null, function () { F.sort("vol", -1); }), "Back to Total mesos Asked")); }
    [].forEach.call(document.querySelectorAll("#fsort .fchip"), function (b2) { b2.setAttribute("aria-pressed", b2.dataset.s === k); }); [].forEach.call(document.querySelectorAll("#fkinds .fchip"), function (b2) { b2.setAttribute("aria-pressed", b2.dataset.k === F.cat()); });
    var tags = document.body.dataset.tab === "prices" ? F.tags().filter(function (t) { return t[0].indexOf("Search: "); }) : [], h = $("ftags"), wo = $("wonly").getAttribute("aria-pressed") === "true"; if (wo) tags.push(["Watchlist only", function () { $("wonly").click(); }]);
    // a kind whose own button is lit in the row above needs no tag
    if (["Stars", "Other"].indexOf(F.cat()) < 0) tags = tags.filter(function (t) { return F.cat() === "All" || t !== tags[0]; });
    var L = [].slice.call(h.children), names = function (x) { return x.map(function (t) { return t.textContent || t[0]; }).join("\n"); }; if (names(L) !== names(tags)) {
      var at = L.indexOf(document.activeElement); h.textContent = ""; h.hidden = !tags.length; tags.forEach(function (t) { var b3 = btn("ftag", t[0], t[1]); b3.setAttribute("aria-label", "Remove " + t[0]); h.appendChild(b3); });
      if (at >= 0) (h.children[Math.min(at, tags.length - 1)] || $("fbtn")).focus({ preventScroll: true }); }   // one taken away: the keyboard goes on from the next
    var c = F.found(); $("fdone").textContent = c == null ? "Show prices" : "Show " + c.toLocaleString("en-US") + (c === 1 ? " price" : " prices");
    if (D() && $("fbtn")) $("fbtn").querySelector(".fbl").textContent = innerWidth < 350 ? "Filter" : "Sort & Filter";
  }
  // ---------- the days a change is taken over: one choice for every item, kept in this browser. It stands beside Sort & Filter on a
  // phone and over the table on a computer. Zenith has sales enough for 7 days only, so there it is a word, not a choice
  var per = $("per"), one = document.documentElement.classList;
  function perPlace() { var to = PHONE.matches ? $("fbtn").parentNode : null; if (to) { if (per.nextElementSibling !== to) to.parentNode.insertBefore(per, to); } else if (per.parentNode !== $("ptop")) $("ptop").appendChild(per); }
  perPlace(); PHONE.addEventListener("change", perPlace);
  per.addEventListener("click", function (e) { var b = e.target.closest("button[data-g]"); if (b && +b.dataset.g !== F.gap()) { F.gap(+b.dataset.g); told.textContent = "Change over " + days(F.gap()); } });
  function switched() {
    one.toggle("one-per", F.world() === "Zenith"); one.toggle("no-chg", !F.days()); var g = F.gap();
    [].forEach.call(per.querySelectorAll("button"), function (b) { b.setAttribute("aria-pressed", +b.dataset.g === g); });
  }
  // one row at a time opens under itself: the two days, their prices and the way into the item
  var openOn = "", SHORT = function (t) { return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); };
  function shelf() {
    var was = rows.querySelector("tr.xr"), r = openOn && rows.querySelector('tr[data-item="' + CSS.escape(openOn) + '"]'), b = r && r.querySelector(".chb"), i = b && D() && D().byName[openOn], c = i && F.change(i);
    [].forEach.call(rows.querySelectorAll('.chb[aria-expanded="true"]'), function (x) { if (x !== b) x.setAttribute("aria-expanded", "false"); }); [].forEach.call(rows.querySelectorAll("tr.xo"), function (x) { if (x !== r) x.classList.remove("xo"); });
    if (!c || c.v == null) { if (was) was.remove(); return; }
    b.setAttribute("aria-expanded", "true"); r.classList.add("xo"); var sig2 = [openOn, c.a, c.b, c.g, c.to].join("|"); if (was && was.dataset.sig === sig2 && was.previousElementSibling === r) return;
    var held = was && was.contains(document.activeElement); if (was) was.remove();
    var tr = el("tr", "xr"), td = el("td"), h = el("div", "xd"), part = function (t, v) { var p = el("span", "xp"); p.appendChild(el("small", null, t)); p.appendChild(el("span", "sr", ": ")); p.appendChild(v); p.appendChild(el("span", "sr", ", ")); h.appendChild(p); }, to = el("span", "xt", "\u203a"), p = Math.round(c.v * 100);
    tr.dataset.sig = sig2; td.colSpan = 6; part(SHORT(c.from), F.money(c.a)); to.setAttribute("aria-hidden", "true"); h.appendChild(to); part(SHORT(c.to), F.money(c.b)); part("Change", el("span", "pct " + (p > 0 ? "up" : p < 0 ? "down" : "flat"), (p > 0 ? "+" : p < 0 ? "\u2212" : "") + Math.abs(p) + "%"));
    h.title = "The middle sale of each day, midnight to midnight Eastern"; var o = btn("xopen", "Open Item", function (e) { e.stopPropagation(); F.item(openOn); }); h.appendChild(o); td.appendChild(h); tr.appendChild(td); r.after(tr); if (held) o.focus({ preventScroll: true });
  }
  rows.addEventListener("click", function (e) { var b = e.target.closest(".chb"); if (b) { e.stopPropagation(); var n = b.closest("tr").dataset.item; openOn = openOn === n ? "" : n; shelf(); } else if (e.target.closest("tr.xr")) { if (!e.target.closest(".xopen")) e.stopPropagation(); } }, true);
  rows.addEventListener("keydown", function (e) { var r = e.target.closest("tr[data-item]"), b = r && e.target === r && r.querySelector(".chb"); if (!b || e.key !== "ArrowRight" && e.key !== "ArrowLeft") return; e.preventDefault(); if ((e.key === "ArrowRight") !== (openOn === r.dataset.item)) b.click(); });
  // the kinds slide on a narrow screen: drawn again, the row stays where it was, and a chosen kind is in sight
  (function () {
    var c = $("chips"), x = 0, mine = false; c.addEventListener("scroll", function () { if (!mine) x = c.scrollLeft; }, { passive: true });
    new MutationObserver(function () { mine = true; c.scrollLeft = x; var b = c.querySelector('.cchip[aria-pressed="true"]:not(.all)'); if (b && c.scrollWidth > c.clientWidth) { var l = b.offsetLeft - c.offsetLeft, r = l + b.offsetWidth; if (l < c.scrollLeft + 12) c.scrollLeft = l - 24; else if (r > c.scrollLeft + c.clientWidth - 40) c.scrollLeft = r - c.clientWidth + 40; } x = c.scrollLeft; requestAnimationFrame(function () { mine = false; }); }).observe(c, { childList: true });
  })();
  // a new order redraws the rows, but often leaves the count as it was, and older Chrome (up to 133) reports nothing when the same
  // text is written again: so the rows are watched too
  var redrawn = new MutationObserver(words); redrawn.observe($("count"), { childList: true, characterData: true, subtree: true }); redrawn.observe(firstRows, { childList: true });
  $("fdone").addEventListener("click", done); $("fstats").addEventListener("click", function () { $("fbtn").click(); F.stats(); });
  // the sheet takes the keyboard with it and gives it back
  new MutationObserver(function () { var f = $("fbox"), o = !f.hidden; document.body.classList.toggle("fsheet", o && PHONE.matches); if (o) { words(); var a = f.querySelector("#fsort [aria-pressed='true']") || f.querySelector("select"); if (a) a.focus({ preventScroll: true }); f.scrollTop = 0; } else if (f.contains(document.activeElement) || document.activeElement === document.body) $("fbtn").focus({ preventScroll: true }); }).observe($("fbox"), { attributes: true, attributeFilter: ["hidden"] });
  $("fbox").addEventListener("keydown", function (e) { if (e.key === "Escape") { e.stopPropagation(); $("fbtn").click(); $("fbtn").focus(); } });

  // ---------- one search box for the whole site: items first, then monsters, quests and maps
  // the longest hint that fits between the glass and the box's edge, measured in the box's own letters
  var pen = document.createElement("canvas").getContext("2d");
  function hint() { var c = getComputedStyle(q), w = q.offsetWidth - 2 - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - 4, t; pen.font = c.fontWeight + " " + c.fontSize + " " + c.fontFamily; t = ["Search any item, monster, quest or map", "Search items, quests, maps", "Search items", "Search"].filter(function (x) { return pen.measureText(x).width <= w; })[0] || "";   // only the glass, where not one word fits
     if (q.placeholder !== t) q.placeholder = t; }
  hint(); if (window.ResizeObserver) { var hq = 0; new ResizeObserver(function () { if (!hq) hq = requestAnimationFrame(function () { hq = 0; hint(); }); }).observe(q); }   // next frame: changing the hint inside the callback makes Safari report a loop
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(hint); new MutationObserver(hint).observe(q, { attributes: true, attributeFilter: ["placeholder"] });
  var SS = null, sugg = $("sugg");
  function more() {
    var v = q.value.trim().toLowerCase(); if (sugg.hidden || v.length < 2) return;
    if (!SS) { SS = fetch("/data/sitesearch.json").then(function (r) { return r.json(); }).then(function (j) { SS = j; more(); }).catch(function () {}); return; } if (SS.then) return;
    var out = []; [["m", "Monster", "/monster/"], ["q", "Quest", "/quest/"], ["p", "Map", "/map/"]].forEach(function (k) {
      var at = function (r) { return String(r[0]).toLowerCase().indexOf(v); };
      (SS[k[0]] || []).filter(function (r) { return at(r) >= 0; }).sort(function (x, y) { return at(x) - at(y) || x[0].length - y[0].length; }).slice(0, 2).forEach(function (r) { out.push([k[1], r[0], k[2] + r[1] + "/", k[0] !== "p" && r[2] ? " · Lv " + r[2] : ""]); });
    });
    var old = sugg.querySelector(".fmore"); if (old) old.remove(); if (!out.length) return;
    var b = el("div", "fmore"); b.setAttribute("role", "group"); b.setAttribute("aria-label", "Elsewhere on Club FM"); b.appendChild(el("div", "sh", "Elsewhere on Club FM"));
    out.forEach(function (o, k) { var a = el("a"); a.href = o[2]; a.id = "sm" + k; a.setAttribute("role", "option"); a.setAttribute("aria-selected", "false"); a.tabIndex = -1; a.appendChild(el("span", "sn", o[1])); a.appendChild(el("small", null, o[0] + o[3])); a.addEventListener("mousedown", function (e) { e.preventDefault(); }); b.appendChild(a); }); sugg.appendChild(b);
  }
  new MutationObserver(function (m) { if (m.some(function (x) { return [].some.call(x.addedNodes, function (n) { return n.className !== "fmore"; }); })) more(); }).observe(sugg, { childList: true });
  // a screen reader is told what the letters found, once the typing rests: the list itself is only seen
  var told = el("p", "sr"), tellT = 0; told.id = "ssay"; told.setAttribute("role", "status"); document.querySelector(".hsearch").appendChild(told);
  function tell() {
    clearTimeout(tellT); tellT = setTimeout(function () {
      if (sugg.hidden) { told.textContent = ""; return; } var S = sugg.querySelectorAll(".so"), n = S.length + sugg.querySelectorAll(".fmore a").length, one = S[0] || sugg.querySelector(".fmore a");
      var pr = one && one.querySelector(".sp"), t = !n ? "Nothing found" : n + (n === 1 ? " result. " : " results. First: ") + one.querySelector(".sn").textContent + (pr ? ", " + pr.textContent : ""); if (told.textContent !== t) told.textContent = t;
    }, 700);
  }
  new MutationObserver(tell).observe(sugg, { childList: true, attributes: true, attributeFilter: ["hidden"] });
  // the list of matches hangs under the search box wherever the box is on the page
  function under2() { document.querySelector(".hsearch").style.setProperty("--sgt", Math.round(document.querySelector(".hsearch .search").getBoundingClientRect().bottom + 4) + "px"); }
  q.addEventListener("focus", under2); q.addEventListener("input", under2); addEventListener("scroll", function () { if (!sugg.hidden) under2(); }, { passive: true }); addEventListener("resize", under2);
  // Enter finds the words in the box, never a list still showing for the letters before; pressed before the prices are in,
  // it waits for them. The board draws its matches at once when the box gets a focus event
  var arrowed = false, want = 0, far = -1; q.addEventListener("input", function () { arrowed = false; far = -1; clearInterval(want); });
  // the arrow keys go on past the last item into the monsters, quests and maps under it
  function reach(n, L) { far = n; L.forEach(function (a, k) { a.setAttribute("aria-selected", k === n ? "true" : "false"); if (k === n) { a.scrollIntoView({ block: "nearest" }); q.setAttribute("aria-activedescendant", a.id); } }); }
  q.addEventListener("keydown", function (e) {
    var L = sugg.hidden ? [] : [].slice.call(sugg.querySelectorAll(".fmore a")), S = [].slice.call(sugg.querySelectorAll(".so")), end = S[S.length - 1], stop = function () { e.preventDefault(); e.stopImmediatePropagation(); };
    if (L.length && e.key === "ArrowDown" && (far >= 0 || !S.length || end.getAttribute("aria-selected") === "true")) { stop(); if (end) end.setAttribute("aria-selected", "false"); return reach(Math.min(far + 1, L.length - 1), L); }
    if (L.length && e.key === "ArrowUp" && far >= 0) { stop(); if (!far && end) { reach(-1, L); end.setAttribute("aria-selected", "true"); q.setAttribute("aria-activedescendant", end.id); return; } return reach(Math.max(0, far - 1), L); }
    if (L.length && e.key === "Enter" && (far >= 0 || !S.length)) { stop(); return L[Math.max(0, far)].click(); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { arrowed = true; return; } if (e.key !== "Enter" || arrowed || !q.value.trim()) return;
    if (D() && D().list && D().list.length) { q.dispatchEvent(new Event("focus")); return; }
    e.preventDefault(); e.stopImmediatePropagation(); clearInterval(want); want = setInterval(function () { if (!D() || !D().list || !D().list.length) return; clearInterval(want); q.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }, 60);
  }, true);

  // the one tip per visit (earning, the watchlist, Discord): at the foot of the best deals on a computer, under the prices on
  // a phone. It used to float over the prices
  var tip = null; function tipPlace() { if (tip) { (PHONE.matches ? document.querySelector(".main > section.window") : $("fdeals")).appendChild(tip); drawDeals(true); } }
  window.FMTIP = function (c) { tip = c; tipPlace(); c.addEventListener("click", function () { setTimeout(function () { if (!c.isConnected) { tip = null; drawDeals(true); } }, 0); }); };
  PHONE.addEventListener("change", tipPlace);

  // ---------- keeping up: the deals follow the data and the world, a moment after they change
  var last = null, lw = "", sw = "", asked = false, since = 0, gaveUp = false;   // since = when the wait for this world's deals began; sw = the world whose prices were said last
  function tick() { var d = D(); if (!full(d)) { if (F.world() !== lw) { if (lw) since = performance.now(); gaveUp = false; lw = F.world(); drawDeals(true); words(); } if (!gaveUp && performance.now() - since > 1e4) { gaveUp = true; noDeals(); old(); words(); } return; } gaveUp = false; if (!asked && beside()) { asked = true; F.deals().then(function (L) { DL = L; if (L) L._.refs().then(again, again); else noDeals(); }); } if (d !== last || F.world() !== lw) { last = d; if (sw && sw !== F.world()) told.textContent = "Now showing " + F.world() + " prices"; sw = lw = F.world(); away(); drawDeals(); old(); } }
  // scanning from this tab: the line that says so, and opens Stop, sits under the search box and never over the prices
  if ($("scanpill")) $("oldline").parentNode.insertBefore($("scanpill"), $("oldline"));
  // no new scans for half an hour: the page says how old its prices are, in words, on phones too
  // (the same rule as the header's sign on the other pages: board.js livePill)
  // Read aloud once, when it comes and when its reason or the world changes, not at every minute its age moves on
  var oldSay = el("p", "sr"), oldWhy = ""; oldSay.setAttribute("role", "status"); $("oldline").after(oldSay);
  // where the order is said, so that no price moves when it comes
  $("oldline").className = ""; $("fnow").children[1].before($("oldline"));
  // Only the newest prices that never came take a line of their own. Everything else is said by the sign beside the worlds
  // The same when only the quick first prices came and nothing newer after ten seconds. How old they are is said only by
  // the server's clock: this device's own can be wrong
  function old() {
    // The quick first prices are made every few minutes, so after a break their newest scan can be an hour old while new ones are in
    // already: the line waits for the whole board, or for the ten seconds after which the page stops counting on it
    var o = $("oldline"), b = $("livepill"), d = D(), t = d && d.preview && !gaveUp ? 0 : +b.dataset.last || 0, now = F.now(), at = d && d.preview ? Math.min(d.at, d.kpi && +d.kpi.scan || d.at) : 0, stuck = !t && at && gaveUp && (!now || now - at >= 30 * 6e4), late = (t || stuck) && d && d.list.length;
    // "Loading" with an age is an old scan being asked about again (the whole board just came, or the page is back). A line that already
    // says so stays, its age moving on: gone and back a moment later, it pushed the whole page up and down
    if (!late && d && d.list.length && !o.hidden && b.dataset.say === "Loading" && b.dataset.age && /[23]$/.test(oldWhy) && oldWhy.slice(0, -1) === F.world()) { o.textContent = "Prices may be out of date. " + b.dataset.age; return; }
    if (o.hidden !== !late) { o.hidden = !late; drawDeals(true); }
    if (late) o.textContent = stuck ? "The newest prices haven't loaded." : (b.dataset.cut ? "This page can't reach the newest scans. " : "Prices may be out of date. ") + b.dataset.age;
    if (late && stuck && now) o.appendChild(el("span", "sr", " These are from " + F.longAgo(now - at) + "."));   // seen in the sign's own words, read aloud here
    // beside the deals' own Try again there is no need for another; a phone has no deals here, so the line itself offers it
    if (late && stuck && !beside()) { o.appendChild(document.createTextNode(" ")); o.appendChild(btn("fback", "Try again", function () { location.reload(); })); }
    o.classList.toggle("fail", !!(late && stuck && !beside()));
    var why = !late ? "" : F.world() + (stuck ? 1 : b.dataset.cut ? 2 : 3); if (why !== oldWhy) { oldWhy = why; oldSay.textContent = late ? [].slice.call(o.childNodes).filter(function (n) { return n.nodeName !== "BUTTON"; }).map(function (n) { return n.textContent; }).join("").trim() : ""; }
  }
  // signed out: what a member saw here goes with it, also from the parts that are out of sight (board.js memberOut)
  F.out = function () { away(); peek.textContent = told.textContent = ""; sugg.textContent = ""; sugg.hidden = true; q.setAttribute("aria-expanded", "false"); box.textContent = ""; sig = ""; drawDeals(); };
  drawDeals(); setInterval(tick, 100); setInterval(function () { if (!document.hidden) F.after(function () { drawDeals(); old(); }); }, 30000); new MutationObserver(old).observe($("livepill"), { attributes: true, attributeFilter: ["data-last", "data-cut", "data-age"] }); addEventListener("resize", function () { words(); drawDeals(); }); words();
  // Folding or turning the phone lays the rows out again, some taller, some shorter: the row on top of the list stays on top. A phone
  // scrolls the page, a computer (and a tablet held sideways) the list's own box, so the row is carried over between the two.
  // Only a new width counts, because the height changes whenever the browser's bars shrink
  (function () {
    var top = null, gap = 0, wide = innerWidth, again = 0, turned = false, box = rows.closest(".tbox"), body = document.body;
    Object.defineProperty(window, "fmKeepsPlace", { get: function () { return /^(prices|deals|mega)$/.test(body.dataset.tab); } });   // the deals keep theirs in assets/deals.js, everything else in assets/navback.js
    function away() { return body.dataset.tab !== "prices" || body.classList.contains("sheet") || body.classList.contains("bigcard"); }
    function inBox() { return box.scrollHeight > box.clientHeight + 99; }
    function line() { return inBox() ? box.getBoundingClientRect().top + (rows.tHead ? rows.tHead.offsetHeight : 0) : 70; }
    function note() {
      if (again || turned || wide !== innerWidth || away()) return;
      var R = rows.querySelectorAll("tr[data-item]"), y = line(), a = 0, b = R.length; while (a < b) { var m = a + b >> 1; if (R[m].getBoundingClientRect().bottom <= y) a = m + 1; else b = m; }
      top = a && R[a] ? R[a].dataset.item : null;   // by name: new prices draw new rows
      if (top) gap = Math.min(0, R[a].getBoundingClientRect().top - y);
    }
    function at() { return inBox() ? box.scrollTop : scrollY; }
    function putBack() {
      var e = top && rows.querySelector('tr[data-item="' + CSS.escape(top) + '"]'); if (!e || !e.offsetHeight) return;
      if (inBox() && box.getBoundingClientRect().top < 0) window.scrollTo({ top: 0, behavior: "instant" });
      var off = e.getBoundingClientRect().top - line() - gap; if (Math.abs(off) < 2) return;
      if (inBox()) box.scrollTop += off; else window.scrollBy({ top: off, behavior: "instant" });
    }
    // the popular row above the list is drawn again 0.15 s after a new width, so the row is put back twice. A finger on the list,
    // or a list that glides on by itself, ends it
    function keep() {
      clearTimeout(again); again = setTimeout(function () { again = 0; }, 350);
      requestAnimationFrame(function () { putBack(); var was = at(); if (!again) return; clearTimeout(again); again = setTimeout(function () { if (Math.abs(at() - was) < 120) putBack(); again = 0; }, 350); });
    }
    addEventListener("scroll", function (e) { if (e.target === document || e.target === box) note(); }, { passive: true, capture: true });
    addEventListener("resize", function () { if (wide === innerWidth) return; wide = innerWidth; if (away()) turned = true; else keep(); });
    // turned with an item open or on another tab: the row is put back when the list is seen again
    new MutationObserver(function () { if (turned && !away()) { turned = false; keep(); } }).observe(body, { attributes: true, attributeFilter: ["class", "data-tab"] });
    ["touchstart", "wheel", "keydown"].forEach(function (n) { addEventListener(n, function () { if (again) { clearTimeout(again); again = 0; note(); } }, { passive: true }); });
  })();
  // no prices after ten seconds: say so, and offer the one thing that helps
  // (asked of the loaded prices, never of the rows on screen: a search with no match has no rows either)
  function got() { var d = D(); return !!(d && d.list.length); }
  // A server that answers with an empty list is said at once: there is nothing to wait for. It does so for a world nobody has
  // scanned and also while it can't reach its own store of prices: board.js (livePill) knows which, and when prices last came in
  var spoke = false; setTimeout(speak, 10000); new MutationObserver(function () { if ($("livepill").dataset.say === "No prices") speak(); }).observe($("livepill"), { attributes: true, attributeFilter: ["data-say"] });
  function speak() {
    var e = $("empty"), head = null, text = null; if (spoke || got() || !e) return; spoke = true;
    function say() {
      var b = $("livepill"), none = b.dataset.say === "No prices", yet = none && / yet\.$/.test(b.title), up = (/Last successful update: [^.]+\./.exec(b.title) || [""])[0];
      var h = none ? "No " + F.world() + " prices " + (yet ? "yet" : "right now") : "Prices aren't loading right now";
      var t = (yet ? "Prices show here as players scan its Free Market." : none ? "This page tries again every minute." : "Your connection or our price server may be down. This page keeps trying.") + (up ? " " + up : "") + " ";
      if (!head || !head.isConnected) {   // the board writes there too
        e.hidden = false; e.textContent = ""; head = e.appendChild(el("strong")); text = e.appendChild(document.createTextNode("")); e.appendChild(btn("cta", "Try again", function () { location.reload(); }));
      }
      if (head.textContent !== h) head.textContent = h; if (text.data !== t) text.data = t;   // the button stays, and a keyboard on it
    }
    document.body.classList.add("noprices"); say(); var own = new MutationObserver(function () { if (!got()) say(); }); own.observe(e, { childList: true });   // before the board's own words are seen
    var back = setInterval(function () { if (got()) { clearInterval(back); own.disconnect(); document.body.classList.remove("noprices"); } else say(); }, 100); keepTrying();
  }
  // what the page says it does: a small file is asked for every 20 seconds, and once the site and the prices both answer the
  // page loads again, as the button does. Not while someone is typing or the tab is out of sight, and further apart each time
  // it didn't help, up to 5 minutes
  function keepTrying() {
    var n = 0; try { n = +sessionStorage.getItem("fm-again") || 0; } catch (e) {}
    var from = Date.now() + (n ? Math.min(300, 20 * Math.pow(2, n)) * 1000 : 0), t = setInterval(function () {
      if (got()) { clearInterval(t); try { sessionStorage.removeItem("fm-again"); } catch (e) {} return; }
      if (document.hidden || q.value || Date.now() < from) return;
      Promise.all(["https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/lifetime-public.json", "/robots.txt"].map(function (u) { return fetch(u, { cache: "no-store" }).then(function (r) { if (!r.ok) throw 0; }); }))
        .then(function () { if (got() || q.value) return; clearInterval(t); try { sessionStorage.setItem("fm-again", n + 1); } catch (e) {} location.reload(); }, function () {});
    }, 20000);
  }
})();
