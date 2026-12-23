// The front page, design C "Prices and deals" (owner's choice, Dec 22 2026): search, the price list and the best deals on
// one screen. The board (assets/board.js) still does the prices, search, filters and item card; this file adds the deals
// beside the list, one item's facts while its row is pointed at, the phone's Sort & filter sheet, and the keyboard paths.
// Styles: assets/front.css. Everything here is under <html class="fr">.
(function () {
  "use strict";
  var F = window.FMFRONT, $ = function (i) { return document.getElementById(i); }; if (!F) return;
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function btn(c, x, f) { var b = el("button", c, x); b.type = "button"; b.addEventListener("click", f); return b; }
  var PHONE = matchMedia("(max-width: 999px), (orientation: landscape) and (max-height: 600px) and (max-width: 1100px)");
  var D = function () { return window.fmD && fmD(); }, q = $("q"), firstRows = $("rows"), rows = firstRows.parentNode, NB = "\u00a0";
  function ago(t) { var m = Math.max(0, Math.round((Date.now() - t) / 6e4)); return m < 1 ? "just" + NB + "now" : m < 60 ? m + NB + "min" + NB + "ago" : m < 1440 ? Math.round(m / 60) + NB + "h" + NB + "ago" : Math.round(m / 1440) + NB + "d" + NB + "ago"; }
  function place(l) { return ((l.c ? "Ch " + l.c : "") + (l.r ? (l.c ? " · " : "") + String(l.r).replace(/^FM/, "FM ") : "")).replace(/ /g, NB); }
  // "Gloves Attack Scroll 60%": the rate is a small tag beside the name, as in the list
  function name(n) { var s = F.name(n), m = /^(.*Scroll) (\d+%|Chaos|Superior)$/.exec(s.replace(/: /, " ")), b = el("span", "fn", m ? m[1] : s); if (m) b.appendChild(el("span", "tg tier", m[2])); return b; }

  // members: the box of flips from the last 10 minutes sits at the top of the best deals on a computer, under the prices on a phone
  function flips() { var a = $("alert"), d = $("fdeals"); if (PHONE.matches ? a.parentNode === d : a.parentNode !== d) { if (PHONE.matches) document.querySelector(".wrap").insertBefore(a, document.querySelector(".wrap > .main")); else d.insertBefore(a, $("fdl")); } }
  flips(); PHONE.addEventListener("change", flips);

  // ---------- best deals: the site's own Best deals, the ones a player can still reach. Seen in the last 2 hours, with the
  // channel and room read, worth the most first, as on the Deals page. A seller's name that wasn't read is said in
  // words: the shop can be walked to without it. Equipment only once its stats can be shown
  var DL = null;
  function deals() {
    var L = F.rows(); if (!L || !DL) return null;
    return L.filter(function (r) {
      if (!(r.st === "up" || r.st === "recent") || !r.c || !r.r) return false;
      r.gain = DL._.est(r).net; if (!(r.gain > 0)) return false;   // no estimate on the Deals page: not one of the best here either
      if (r.eq) { r.say = DL._.stats(r); if (!r.say || !r.say.length || (r.k && r.say[0].t.indexOf(DL._.SN[r.k] + " ") !== 0)) return false; }   // the stat its price rests on has to be one we can show
      return true;
    }).sort(function (a, b) { return b.gain - a.gain || b.t - a.t; });
  }
  function under(r) { return Math.round((1 - r.p / r.typ) * 100) + "% under"; }
  function said(r) { return r.say ? r.say.map(function (x) { return x.t.replace(/ /g, NB); }).join(", ") : ""; }
  function noName(r) { return !r.s || r.s === "name not read"; }
  function dealRow(r) {
    var b = btn("fd", null, function () { F.open(r); }), t = el("span", "fd-t"); b.dataset.item = r.item; b.appendChild(F.icon(r.item));
    var a = el("span", "fd-1"); a.appendChild(name(r.item)); a.appendChild(F.money(r.p)); t.appendChild(a);
    if (r.say) t.appendChild(el("span", "fd-s", said(r))); else if (noName(r)) t.appendChild(el("span", "fd-s fd-u", "Seller" + "\u2019s name not read"));
    var c = el("span", "fd-2"); c.appendChild(el("span", null, place(r) + " · " + ago(r.seen) + (r.q > 1 ? " · " + r.q + NB + "in" + NB + "stock" : "") + (r.say && noName(r) ? " · name" + NB + "not" + NB + "read" : ""))); var g = el("span", "good", under(r)); if (PHONE.matches) g.appendChild(el("span", "ty", " typical")); c.appendChild(g); t.appendChild(c); b.appendChild(t);
    b.setAttribute("aria-label", F.name(r.item) + ", " + a.querySelector(".num").textContent + ", " + under(r) + " typical, " + (r.say ? said(r) + ", " : "") + (noName(r) ? "seller\u2019s name not read, " : "") + place(r) + ", seen " + ago(r.seen)); return b;
  }
  function waiting(n) { var w = el("div", "fr-wait"); w.setAttribute("aria-hidden", "true"); while (n--) w.appendChild(el("i")); return w; }
  var box = $("fdl"), strip = $("fstrip"), sig = "wait";   // the page arrives with both places saying they are loading
  function again() { drawDeals(); }
  // the list's own files didn't arrive: say so and offer another try, never "Loading" for good
  function noDeals() {
    var h = PHONE.matches ? strip : box, p = el("p", "fr-load", "Deals didn't load. "); sig = "wait"; box.textContent = ""; strip.textContent = "";
    p.appendChild(btn("fback", "Try again", function () { sig = ""; drawDeals(); asked = false; })); h.appendChild(p);
  }
  function drawDeals(force) {
    var L = deals(), ph = PHONE.matches; if (!L) { if (!sig || force) { sig = "wait"; box.textContent = ""; strip.textContent = ""; var h = ph ? strip : box; h.appendChild(el("p", "fr-load", ph ? "Loading the best deal" : "Loading deals")); h.appendChild(waiting(ph ? 1 : 9)); } return; }
    // drawn again only when something in it changed, so a pointer or a keyboard resting on a deal is left alone
    var s = [ph, innerHeight, innerWidth].concat(L.slice(0, 40).map(function (r) { return r.id + r.typ + ago(r.seen) + said(r); })).join("|"); if (s === sig && !force) return; sig = s;
    var was = document.activeElement, at = was && was.classList.contains("fd") ? was.dataset.item : ""; box.textContent = ""; strip.textContent = ""; strip.hidden = !L.length;
    if (ph) { if (L[0]) { var o = dealRow(L[0]); o.setAttribute("aria-label", "Best deal now: " + o.getAttribute("aria-label")); strip.appendChild(o); } }
    else {
      L.slice(0, 40).forEach(function (r) { box.appendChild(dealRow(r)); }); while (box.children.length > 3 && box.scrollHeight > box.clientHeight + 1) box.lastChild.remove();
      if (!L.length) box.appendChild(el("p", "fr-none", $("oldline").hidden ? "Nothing for sale well under its typical price right now." : "No fresh deals until new scans come in."));
      roving(box, ".fd");
    }
    if (at) { var b = [].filter.call(document.querySelectorAll(".fd"), function (x) { return x.dataset.item === at; })[0]; if (b) b.focus({ preventScroll: true }); }
  }

  // ---------- one item's facts in the deals' place while its row is pointed at or reached by keyboard: nothing covers the list
  var peek = $("fpeek"), on = "", pt = 0;
  function facts(i) {
    peek.textContent = ""; var h = el("div", "fp-h"); h.appendChild(F.icon(i.item)); var t = el("div"); t.appendChild(name(i.item)); t.appendChild(el("small", null, i.salesN + " sold in 7 days")); h.appendChild(t); peek.appendChild(h);
    var p = el("div", "fp-p"); p.appendChild(el("small", null, i.kind === "ask" ? "Asking price, no sales seen yet" : F.clean(i) ? "Typical price, no scrolls used" : "Typical price")); p.appendChild(F.money(i.typ)); peek.appendChild(p);
    if (i.lo && i.hi && i.hi > i.lo) { var g = el("p", "fp-r", "Most sell for "); g.appendChild(F.money(i.lo)); g.appendChild(document.createTextNode(" to ")); g.appendChild(F.money(i.hi)); peek.appendChild(g); }
    var s = el("div", "fp-s"); peek.appendChild(s); if (i.equip) return byStat(s, i);
    var b = (i.buy || []).filter(function (l) { return !l.so && !l.b && l.u > 0 && l.st !== "sold" && l.st !== "gone"; }).sort(function (x, y) { return x.u - y.u; }), known = b.filter(function (l) { return l.c && l.r; }); if (known.length > 2) b = known;
    s.appendChild(el("h3", null, b.length ? "Cheapest shops" : "Nobody is selling one right now")); b.slice(0, innerHeight > 860 ? 8 : 5).forEach(function (l) { var r = el("div", "fp-l"); r.appendChild(F.money(l.u)); var x = el("div"); x.appendChild(el("b", null, place(l) || "Place not read")); x.appendChild(el("small", null, F.seller(l) + " · " + ago(l.t))); r.appendChild(x); s.appendChild(r); });
  }
  // equipment: the lowest asking price for each value of its main stat, read by the item card's own model, which leaves
  // out readings that are not confirmed
  function byStat(host, i) {
    var B = window.FMEQB; if (!B) { host.appendChild(el("p", "fr-none", "Open the item for prices by stat.")); return; }
    B.model(i.item).then(function (m) {
      var g = {}; m.copies.forEach(function (c) { if (c.kind !== "ask" || c.fake || !c.read || c.read.value == null) return; var k = c.P + "|" + c.read.value, o = g[k] || (g[k] = { c: c, u: c.u, n: 0 }); o.n++; if (c.u < o.u) o.u = c.u; });
      var L = Object.keys(g).map(function (k) { return g[k]; }).filter(function (o) { o.d = window.EquipRoll.display(o.c.read); return o.d && !o.d.withheld; }).sort(function (a, b) { return b.d.value - a.d.value; });
      host.textContent = ""; host.appendChild(el("h3", null, L.length ? "Lowest asking price by stat" : "No copies for sale with stats we could read"));
      L.slice(0, innerHeight > 860 ? 10 : 7).forEach(function (o) { var r = el("div", "fp-l"); r.appendChild(el("b", null, (o.c.P === "MATT" ? "M.ATT" : o.c.P) + " " + o.d.value + (o.d.base_known && o.d.vs_base != null && o.d.vs_base !== "0" ? " (" + o.d.vs_base + ")" : ""))); var x = el("div"); x.appendChild(F.money(o.u)); x.appendChild(el("small", null, o.n + " for sale")); r.appendChild(x); host.appendChild(r); });
    }, function () {});
  }
  function look(n, wait) { if (PHONE.matches) return; on = n; clearTimeout(pt); pt = setTimeout(function () { var i = D() && D().byName[n]; if (!i || !D().snap || !i.typ) return; facts(i); peek.hidden = false; }, wait); }
  function away() { on = ""; clearTimeout(pt); peek.hidden = true; }
  // what a screen reader says when the arrow keys reach a row: the item, its price, its change and its sales
  function spoken(r) { var t = function (q) { var e = r.querySelector(q); return e ? e.textContent.trim() : ""; }, p = r.cells[1].querySelector(".num"), c = t(".col-chg"), n = t(".col-sales").replace(/\D/g, ""); return [F.name(r.dataset.item), p ? p.textContent.trim() + " mesos" + (r.cells[1].querySelector(".lgt") ? " unscrolled" : "") : "", /\d/.test(c) ? c + " in 24 hours" : "", n ? n + " sold in 7 days" : ""].filter(Boolean).join(", "); }
  rows.addEventListener("mouseover", function (e) { var r = e.target.closest("tr[data-item]"); if (r && r.dataset.item !== on && !document.documentElement.classList.contains("fm-scrolling")) look(r.dataset.item, peek.hidden ? 260 : 80); });
  rows.addEventListener("mouseleave", away);
  rows.addEventListener("focusin", function (e) { var r = e.target.closest("tr[data-item]"); if (!r) return; [].forEach.call(rows.querySelectorAll('tr[tabindex="0"]'), function (x) { if (x !== r) x.tabIndex = -1; }); r.tabIndex = 0; r.setAttribute("aria-label", spoken(r)); if (r.matches(":focus-visible")) look(r.dataset.item, 120); });
  rows.addEventListener("focusout", function (e) { if (!e.relatedTarget || !rows.contains(e.relatedTarget)) away(); });

  // ---------- keyboard: one Tab stop for the kinds, one for the list, one for the deals; arrow keys move inside them
  function move(L, from, k) { var i = L.indexOf(from), n = k === "Home" ? 0 : k === "End" ? L.length - 1 : k === "ArrowDown" || k === "ArrowRight" ? i + 1 : i - 1; return L[Math.max(0, Math.min(L.length - 1, n))]; }
  function roving(host, sel) { var L = [].slice.call(host.querySelectorAll(sel)); L.forEach(function (b, k) { b.tabIndex = k ? -1 : 0; }); }
  function arrows(host, sel, keys) { host.addEventListener("keydown", function (e) { var c = e.target.closest(sel); if (!c || e.target !== c || !keys.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return; e.preventDefault(); var L = [].slice.call(host.querySelectorAll(sel)).filter(function (x) { return x.offsetHeight; }), t = move(L, c, e.key); if (!t) return; L.forEach(function (x) { x.tabIndex = x === t ? 0 : -1; }); t.focus(); t.scrollIntoView({ block: "nearest" }); }); }
  arrows($("chips"), ".cchip", /^(ArrowLeft|ArrowRight|Home|End)$/); arrows(rows, "tr[data-item]", /^(ArrowDown|ArrowUp|Home|End)$/); arrows(box, ".fd", /^(ArrowDown|ArrowUp|Home|End)$/);

  // ---------- Sort & filter on phones, the order in words, and a tag for everything that shortens the list
  var SORTS = [["vol", -1, "Most mesos traded"], ["salesN", -1, "Most sold"], ["typ", -1, "Highest price"], ["typ", 1, "Lowest price"], ["chg", -1, "Rising most"], ["chg", 1, "Falling most"]], WORDS = { "salesN1": "Least sold", "best-1": "Highest cheapest shop", "best1": "Lowest cheapest shop" };
  function done() { if (PHONE.matches && !$("fbox").hidden) $("fbtn").click(); }
  SORTS.forEach(function (s) { var b = btn("fchip", s[2], function () { F.sort(s[0], s[1]); done(); }); b.dataset.s = s[0] + s[1]; $("fsort").querySelector(".fchips").appendChild(b); });
  var KIND = [["All", "All"]].concat(F.cats().slice(1).map(function (c) { return [c[0], c[0] === "Cash" ? "Cash Shop" : c[0]]; })); KIND.splice(5, 0, ["Stars", "Throwing stars"]);
  KIND.forEach(function (k) { var b = btn("fchip", k[1], function () { F.cat(k[0]); done(); }); b.dataset.k = k[0]; $("fkinds").querySelector(".fchips").appendChild(b); });
  function order() { var s = F.sort(), k = s[0] + s[1], o = SORTS.filter(function (x) { return x[0] + x[1] === k; })[0]; return (o ? o[2] : WORDS[k] || "Sorted") + " first"; }
  function words() {
    document.body.classList.toggle("fq", !!q.value.trim());
    var s = F.sort(), n = $("fby"), k = s[0] + s[1], base = k === "vol-1"; $("fnow").firstChild.textContent = order();
    n.textContent = ""; if (base) n.textContent = "· most mesos traded first"; else { var b = btn("fback", "Back to most traded", function () { F.sort("vol", -1); }); n.appendChild(b); }
    [].forEach.call(document.querySelectorAll("#fsort .fchip"), function (b2) { b2.setAttribute("aria-pressed", b2.dataset.s === k); }); [].forEach.call(document.querySelectorAll("#fkinds .fchip"), function (b2) { b2.setAttribute("aria-pressed", b2.dataset.k === F.cat()); });
    var tags = document.body.dataset.tab === "prices" ? F.tags().filter(function (t) { return t[0].indexOf("Search: "); }) : [], h = $("ftags"), wo = $("wonly").getAttribute("aria-pressed") === "true"; if (wo) tags.push(["Watchlist only", function () { $("wonly").click(); }]);
    // a kind whose own button is lit in the row above needs no tag
    if (!PHONE.matches || ["Scrolls", "Equips", "Weapons"].indexOf(F.cat()) >= 0) tags = tags.filter(function (t) { return F.cat() === "All" || t !== tags[0]; });
    h.textContent = ""; h.hidden = !tags.length; tags.forEach(function (t) { var b3 = btn("ftag", t[0], t[1]); b3.setAttribute("aria-label", "Remove " + t[0]); h.appendChild(b3); });
    var c = F.found(); $("fdone").textContent = c == null ? "Show prices" : "Show " + c.toLocaleString("en-US") + (c === 1 ? " price" : " prices");
    if (D() && $("fbtn")) $("fbtn").querySelector(".fbl").textContent = PHONE.matches ? innerWidth < 350 ? "Filter" : "Sort & filter" : "Filter";
  }
  new MutationObserver(words).observe($("count"), { childList: true, characterData: true, subtree: true });
  $("fdone").addEventListener("click", done); $("fstats").addEventListener("click", function () { $("fbtn").click(); F.stats(); });
  // the sheet takes the keyboard with it and gives it back
  new MutationObserver(function () { var f = $("fbox"), o = !f.hidden; document.body.classList.toggle("fsheet", o && PHONE.matches); if (o) { words(); var a = f.querySelector(PHONE.matches ? '#fsort [aria-pressed="true"]' : "select"); if (a) a.focus({ preventScroll: true }); f.scrollTop = 0; } else if (f.contains(document.activeElement) || document.activeElement === document.body) $("fbtn").focus({ preventScroll: true }); }).observe($("fbox"), { attributes: true, attributeFilter: ["hidden"] });
  $("fbox").addEventListener("keydown", function (e) { if (e.key === "Escape") { e.stopPropagation(); $("fbtn").click(); $("fbtn").focus(); } });

  // ---------- one search box for the whole site: items first, then monsters, quests and maps
  // the longest hint that fits between the glass and the box's edge, measured in the box's own letters
  var pen = document.createElement("canvas").getContext("2d");
  function hint() { var c = getComputedStyle(q), w = q.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - 4, t; pen.font = c.fontWeight + " " + c.fontSize + " " + c.fontFamily; t = ["Search any item, monster, quest or map", "Search items, quests, maps", "Search items", "Search"].filter(function (x) { return pen.measureText(x).width <= w; })[0] || "";   // only the glass, where not one word fits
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
  var last = null, lw = "", sw = "", asked = false;   // sw = the world whose prices were said last
  function tick() { var d = D(); if (!d || !d.snap) { if (F.world() !== lw) { lw = F.world(); drawDeals(true); } return; } if (!asked) { asked = true; F.deals().then(function (L) { DL = L; if (L) L._.refs().then(again, again); else noDeals(); }); } if (d !== last || F.world() !== lw) { last = d; if (sw && sw !== F.world()) told.textContent = "Now showing " + F.world() + " prices"; sw = lw = F.world(); away(); drawDeals(); old(); } }
  // scanning from this tab: the line that says so, and opens Stop, sits under the search box and never over the prices
  if ($("scanpill")) $("oldline").parentNode.insertBefore($("scanpill"), $("oldline"));
  // no new scans for half an hour: the page says how old its prices are, in words, on phones too
  function old() { var o = $("oldline"), t = +$("livepill").dataset.last || 0, d = D(), late = t && d && d.list.length && Date.now() - t > 18e5; if (o.hidden !== !late) { o.hidden = !late; drawDeals(true); } if (late) o.textContent = "Prices may be out of date. Last scan " + ago(t) + "."; }
  drawDeals(); setInterval(tick, 100); setInterval(function () { if (!document.hidden) { drawDeals(); old(); } }, 30000); new MutationObserver(old).observe($("livepill"), { attributes: true, attributeFilter: ["data-last"] }); addEventListener("resize", function () { words(); drawDeals(); }); words();
  // no prices after ten seconds: say so, and offer the one thing that helps
  // (asked of the loaded prices, never of the rows on screen: a search with no match has no rows either)
  function got() { var d = D(); return !!(d && d.list.length); }
  setTimeout(function () { var e = $("empty"); if (got() || !e) return; document.body.classList.add("noprices"); var back = setInterval(function () { if (got()) { clearInterval(back); document.body.classList.remove("noprices"); } }, 100); e.hidden = false; e.textContent = ""; e.appendChild(el("strong", null, "Prices aren't loading right now")); e.appendChild(document.createTextNode("Your connection or our price server may be down. This page keeps trying. ")); e.appendChild(btn("cta", "Try again", function () { location.reload(); })); keepTrying(); }, 10000);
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
