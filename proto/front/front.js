// Front page designs A, B and C (review prototypes, not linked from the site and not loaded by it).
// They sit on top of the real page, so search, sorting, filters, the item card and Back are the site's own code.
// <html data-front="a|b|c"> picks the design; front.css draws it.
(function () {
  "use strict";
  var R = document.documentElement, V = R.getAttribute("data-front") || (/[?&]front=([abc])/.exec(location.search) || [])[1] || "c";
  R.setAttribute("data-front", V); R.classList.add("fr");
  var $ = function (i) { return document.getElementById(i); }, H = 36e5, DAY = 864e5;
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function meso(n) {
    var f = function (x, d) { return x.toFixed(d).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""); };
    if (n >= 999.5e6) return f(n / 1e9, 2) + "B"; if (n >= 999.5e3) return f(n / 1e6, n >= 9.95e6 ? 1 : 2) + "M";
    if (n >= 1e4) return f(n / 1e3, n >= 99.95e3 ? 0 : 1) + "K"; return n >= 10 ? Math.round(n).toLocaleString("en-US") : f(n, 2);
  }
  function money(n, c) { return el("span", "num mz" + (c ? " " + c : ""), meso(n)); }
  function ago(t) { var m = Math.max(0, Math.round((Date.now() - t) / 6e4)); return m < 1 ? "just now" : m < 60 ? m + "\u00a0min\u00a0ago" : m < 1440 ? Math.round(m / 60) + "\u00a0h\u00a0ago" : Math.round(m / 1440) + "\u00a0d\u00a0ago"; }
  var TIER = { Lesser: "100%", Intermediate: "60%", Greater: "10%", Chaos: "Chaos", Superior: "Superior" };
  function split(n) { var m = /^(.*Scroll): (\w+)$/.exec(n); return m && TIER[m[2]] ? [m[1], TIER[m[2]]] : [n, ""]; }
  function full(n) { var s = split(n); return s[1] ? s[0] + " " + s[1] : n; }
  var IDS = {}, waiting = []; fetch(document.currentScript.src.replace(/front\.js.*/, "icons.json")).then(function (r) { return r.json(); }).then(function (j) { IDS = j; waiting.forEach(function (f) { f(); }); waiting = null; });
  function icon(n, s) { var b = el("span", "fi"), i = new Image(); i.alt = ""; var set = function () { var id = IDS[n.toLowerCase()]; if (id) i.src = "/i/" + id + ".png"; }; var tries = 0; i.onerror = function () { if (!tries++ && IDS[n.toLowerCase()]) i.src = "https://maplestory.io/api/MCW/1/item/" + IDS[n.toLowerCase()] + "/icon"; else i.remove(); }; if (waiting) waiting.push(set); else set(); if (s === 2) b.classList.add("big"); b.appendChild(i); return b; }
  function name(n) { var s = split(n), b = el("span", "fn"); b.appendChild(document.createTextNode(s[0])); if (s[1]) b.appendChild(el("span", "ft", s[1])); return b; }
  function chg(v) { if (v === -9) v = null; var up = v > 0, e = el("span", "fc " + (v == null || Math.abs(v) < .005 ? "flat" : up ? "up" : "down")); e.textContent = v == null ? "–" : Math.abs(v) < .005 ? "0%" : (up ? "▲ " : "▼ ") + Math.abs(Math.round(v * 100)) + "%"; return e; }
  function place(l) { return ((l.c ? "Ch " + l.c : "") + (l.r ? (l.c ? " · " : "") + String(l.r).replace(/^FM/, "FM ") : "")).replace(/ /g, "\u00a0"); }
  function who(l) { return (l.stream && l.ns) || l.nu ? "name not read" : l.s; }
  function count() { var e = document.querySelector("#chips .all em"), q = document.getElementById("q"), n = e ? +e.textContent : D().list.length; if (!COUNT || !(q && q.value.trim())) COUNT = n; return COUNT; }
  var COUNT = 0;
  // the kind picked on Prices must not quietly shorten Deals: its page would show 19 where the button said 95
  function allKinds() { var a = document.querySelector("#chips .cchip.all"); if (a && a.getAttribute("aria-pressed") !== "true") a.click(); }
  document.addEventListener("click", function (e) { if (e.target.closest && e.target.closest('[data-nb="deals"], #tab-deals')) allKinds(); }, true);
  function D() { return window.fmD && fmD(); }
  // the site shows typical prices first and the shops a moment later: whole() is true once the shops are in too
  function whole() { return !!(D() && D().snap); }
  function wait(n) { var w = el("div", "fr-wait"); w.setAttribute("aria-hidden", "true"); while (n--) w.appendChild(el("i")); return w; }
  function openItem(n) { var h = "#item=" + encodeURIComponent(n); if (location.hash === h) window.dispatchEvent(new HashChangeEvent("hashchange")); else location.hash = h; }
  function act(e, f, label) { e.addEventListener("click", f); if (label) e.setAttribute("aria-label", label); return e; }
  function rowKeys(e, f) { e.tabIndex = 0; e.addEventListener("click", f); e.addEventListener("keydown", function (k) { if (k.key === "Enter" || k.key === " ") { k.preventDefault(); f(k); } }); }
  var desk = matchMedia("not all and (max-width: 999px)");

  // ---------- the parts every design shares
  var top = document.querySelector("header.top"), links = document.querySelector(".sitenav .sn-links"), hs = $("hsearch"), main = document.querySelector(".main"), list = main.querySelector("section.window"), tools = list.querySelector(".tools"), pv = $("prices-view");
  var q = $("q"); 
  var PH = desk.matches ? innerWidth < 1280 ? "Search items, quests, maps" : V === "a" ? "Any item, scroll, monster, quest or map" : "Search items, monsters, quests or maps" : V === "a" ? "Item, monster, quest or map" : "Search"; function ph() { if (q.placeholder !== PH) q.placeholder = PH; } ph(); new MutationObserver(ph).observe(q, { attributes: true, attributeFilter: ["placeholder"] });
  // the search box can move out of the old front block and keep its look
  var hw = el("div", "hero v2 hsw"); hs.parentNode.insertBefore(hw, hs); hw.appendChild(hs); hs = hw;
  var world = function () { var b = document.querySelector('#worldsw [aria-pressed="true"]'); return b ? b.dataset.world : "Windia"; };
  // the class picker and the watchlist go inside Filter: one button in place of three
  var fbox = $("fbox"), fb0 = el("div", "ffirst"); fb0.appendChild(el("h4", null, "Class and watchlist")); fb0.appendChild($("cls").closest(".selpill")); fb0.appendChild($("wonly")); fbox.insertBefore(fb0, fbox.firstChild);
  $("fbtn").appendChild(el("span", "fbl", "Filter"));
  // "Sales" says over how long
  function soldHead() { var b = document.querySelector('thead [data-k="salesN"]'), w = $("win"); if (b && w) b.textContent = { "1": "Sold, 24 h", "7": "Sold, 7 days", "30": "Sold, 30 days" }[w.value] || "Sold"; } soldHead(); $("win").addEventListener("change", soldHead);
  var tb = document.querySelector('thead [data-k="typ"]'); if (tb) tb.textContent = "Typical price";
  var th7 = document.querySelector("thead .col-trend"); if (th7) { var tb7 = th7.querySelector("button") || th7; tb7.textContent = "7-day trend"; }
  function signText() { var s = $("signtxt"); if (s && /^Sign in with Discord$/.test(s.textContent)) { s.textContent = "Sign in"; } } signText(); new MutationObserver(signText).observe($("signtxt"), { childList: true });
  if (!desk.matches) { $("advbtn").classList.add("wtxt"); $("advbtn").appendChild(el("span", "stx", "Stats")); }
  // labels on the kind buttons (the site draws icons with counts)
  var KN = ["All", "Scrolls", "Weapons", "Equips", "Stars", "Use", "Etc", "Cash", "Other"];
  // the site leaves out kinds with nothing to show, so a button is known by its own name, never by its place in the row
  function kindOf(c) { if (c.classList.contains("all")) return 0; var t = c.title.split(":")[0].trim().toLowerCase(), i = KN.findIndex(function (k) { return k.toLowerCase() === t; }); if (i < 1) i = KN.findIndex(function (k) { return k !== "All" && t.indexOf(k.toLowerCase().replace(/s$/, "")) >= 0; }); return i > 0 ? i : KN.length - 1; }
  function kinds() {
    var on = 0, have = {}; [].forEach.call(document.querySelectorAll("#chips .cchip"), function (c) { var i = kindOf(c); have[i] = 1; if (c.getAttribute("aria-pressed") === "true") on = i; if (!c.querySelector(".kl")) c.appendChild(el("span", "kl", KN[i])); });
    if (KSEL) { [].forEach.call(KSEL.options, function (o) { o.disabled = !have[+o.value]; }); KSEL.value = String(on); }
  }
  var KSEL = null; new MutationObserver(kinds).observe($("chips"), { childList: true }); 
  function kindSelect() {
    var p = el("span", "selpill fkind"); KSEL = el("select"); KSEL.id = "fkind"; KSEL.setAttribute("aria-label", "Kind of item");
    KN.forEach(function (k, i) { var o = el("option", null, i ? k === "Cash" ? "Cash Shop" : k : "All kinds"); o.value = i; KSEL.appendChild(o); });
    KSEL.addEventListener("change", function () { var c = [].filter.call(document.querySelectorAll("#chips .cchip"), function (b) { return kindOf(b) === +KSEL.value; })[0]; if (c) c.click(); setTab("vol"); }); p.appendChild(KSEL); return p;
  }
  // phones have no column heads to press, so sorting gets its own list
  var SORT = null; function sortSelect() {
    var p = el("span", "selpill fsort"), O = [["vol-", "Mesos traded"], ["typ-", "Highest price"], ["typ+", "Lowest price"], ["chg-", "Rising most"], ["chg+", "Falling most"], ["salesN-", "Number sold"]]; SORT = el("select"); SORT.setAttribute("aria-label", "Sort prices by");
    O.forEach(function (o) { var x = el("option", null, o[1]); x.value = o[0]; SORT.appendChild(x); });
    SORT.addEventListener("change", function () { var k = SORT.value.slice(0, -1), want = SORT.value.slice(-1) === "+" ? "ascending" : "descending", b = document.querySelector('thead [data-k="' + k + '"]'), n = 0; while (n++ < 3 && b.closest("th").getAttribute("aria-sort") !== want) b.click(); }); p.appendChild(SORT); return p;
  }
  // one search box for the whole site: items first, then monsters, quests and maps
  var SS = null, sugg = $("sugg");
  function more() {
    var v = q.value.trim().toLowerCase(); if (sugg.hidden || v.length < 2) return;
    if (!SS) { SS = fetch("/data/sitesearch.json").then(function (r) { return r.json(); }).then(function (j) { SS = j; more(); }).catch(function () {}); return; } if (SS.then) return;
    var out = []; [["m", "Monster", "/monster/"], ["q", "Quest", "/quest/"], ["p", "Map", "/map/"]].forEach(function (k) { var a = (SS[k[0]] || []).filter(function (r) { return String(r[0]).toLowerCase().indexOf(v) >= 0; }).sort(function (x, y) { return x[0].toLowerCase().indexOf(v) - y[0].toLowerCase().indexOf(v) || x[0].length - y[0].length; }).slice(0, 2); a.forEach(function (r) { out.push([k[1], r[0], k[2] + r[1] + "/", k[0] === "m" || k[0] === "q" ? (r[2] ? "Lv " + r[2] : "") : ""]); }); });
    var old = sugg.querySelector(".fmore"); if (old) old.remove(); if (!out.length) return;
    var b = el("div", "fmore"); b.appendChild(el("div", "sh", "Elsewhere on Club FM"));
    out.forEach(function (o) { var a = el("a"); a.href = o[2]; a.appendChild(el("span", "sn", o[1])); a.appendChild(el("small", null, o[0] + (o[3] ? " · " + o[3] : ""))); a.addEventListener("mousedown", function (e) { e.preventDefault(); }); b.appendChild(a); }); sugg.appendChild(b);
  }
  new MutationObserver(function (m) { if (m.some(function (x) { return [].some.call(x.addedNodes, function (n) { return n.className !== "fmore"; }); })) more(); }).observe(sugg, { childList: true });
  // look-ups kept on this device, for the search-first design's "Pick up where you left off"
  function recents() { try { return JSON.parse(localStorage.getItem("fm-front-recent") || "[]"); } catch (e) { return []; } }
  window.addEventListener("hashchange", keep); var ip = $("side"); if (ip) new MutationObserver(keep).observe(ip, { childList: true, subtree: true });
  var lastKept = ""; function keep() { var m = /item=([^&]+)/.exec(location.hash); if (!m) return; var n = decodeURIComponent(m[1]); if (n === lastKept || !D() || !D().byName[n]) return; lastKept = n; try { localStorage.setItem("fm-front-recent", JSON.stringify([n].concat(recents().filter(function (x) { return x !== n; })).slice(0, 8))); } catch (e) {} if (V === "a") drawA(); }

  // the cheapest shop first when an item opens (today it opens on the last one seen)
  if (ip) new MutationObserver(function () { var s2 = ip.querySelector("#ip select"); if (!s2 || s2.dataset.fr) return; var o = [].find.call(s2.options, function (x) { return /lowest price/i.test(x.text); }); if (!o) return; s2.dataset.fr = "1"; if (s2.value !== o.value) setTimeout(function () { s2.value = o.value; s2.dispatchEvent(new Event("change", { bubbles: true })); }, 0); }).observe(ip, { childList: true, subtree: true });
  // Enter searches the words in the box, never a list still showing for the letters before. The site redraws its list at
  // once when the box gets a focus event, so asking for that first makes the list match the words, however slow the phone is
  // Back from an item found by searching returns to the front page, not to a list still narrowed to that one item.
  // An item pressed in the list of results keeps the search, so Back returns to the results.
  var found = false; $("sugg").addEventListener("click", function () { found = true; }, true); document.addEventListener("click", function (e) { if (e.target.closest && e.target.closest("#rows")) found = false; }, true);
  q.addEventListener("keydown", function (e) { if (e.key === "Enter") found = true; }, true);
  addEventListener("popstate", function () { if (!found || /item=/.test(location.hash)) return; found = false; if (q.value) { q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true })); q.blur(); } });
  var arrows = false, wantEnter = 0; q.addEventListener("input", function () { arrows = false; clearInterval(wantEnter); });
  q.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { arrows = true; return; } if (e.key !== "Enter" || arrows || !q.value.trim()) return;
    if (D() && D().list && D().list.length) { q.dispatchEvent(new Event("focus")); return; }
    e.preventDefault(); e.stopImmediatePropagation(); clearInterval(wantEnter); wantEnter = setInterval(function () { if (!D() || !D().list || !D().list.length) return; clearInterval(wantEnter); q.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }, 60);
  }, true);
  // one way to write a scroll: "Gloves Attack Scroll" with its rate beside it, Chaos too
  function chaos() { [].forEach.call(document.querySelectorAll("#rows .nm b"), function (b) { var m = /^(.*Scroll): (Chaos|Superior)$/.exec(b.textContent); if (m) { b.textContent = m[1]; b.parentNode.appendChild(el("span", "tg tier", m[2])); } });
    // the site's one-word tag for a price that no sale backs up, said in words
    [].forEach.call(document.querySelectorAll("#rows .tg.ask"), function (t) { if (t.textContent.trim() === "Ask") { t.textContent = "asking price"; t.title = "No sale seen yet. This is what sellers ask."; } }); } new MutationObserver(chaos).observe($("rows"), { childList: true });
  // best deals: the site's Best Deals rule (15% or more under typical, enough data), only those seen in the last 2 hours
  function deals() {
    if (!whole()) return []; var out = []; D().list.forEach(function (i) {
      if (i.n < 5 || !(i.deal >= .15) || i.kind === "ask") return;
      if (i.equip) { var r = i.rd && i.rd[0]; if (r && r.l && r.p && r.typ && r.g != null) out.push({ item: i.item, p: r.p, typ: r.typ, l: r.l, eq: true, k: r.k, g: r.g }); }
      else if (i.bestL && i.typ - i.best >= 100) out.push({ item: i.item, p: i.best, typ: i.typ, l: i.bestL });
    }); out.forEach(function (d) { d.q = d.l.q > 1 ? d.l.q : 1; d.off = 1 - d.p / d.typ; d.gain = (d.typ * .95 - d.p) * d.q; }); return out.filter(function (d) { return d.gain > 0 && Date.now() - d.l.t <= 2 * H; }).sort(function (a, b) { return b.gain - a.gain; });
  }
  // a price far under the next shop from a seller whose name was not read may be a misread: it stays in Deals and in the
  // list of shops, with a caution, and is never the one we put forward
  function unsure(l) { return !!(l && ((l.stream && l.ns) || l.nu || !l.s)); }
  // an equipment deal is put forward only when the item card's own model publishes that copy's stats
  var CK = {}, CB = [], ckOn = 0;
  function ckey(d) { return d.item + "|" + d.p + "|" + d.l.t; }
  function check(L) {
    if (ckOn) return; var B = window.FMEQB, need = L.filter(function (d) { return d.eq && CK[ckey(d)] === undefined; }).slice(0, 24); if (!need.length) return; ckOn = 1;
    if (!B) { setTimeout(function () { ckOn = 0; check(L); }, 500); return; }
    Promise.all(need.map(function (d) { return B.model(d.item).then(function (m) {
      var ask = m.copies.filter(function (x) { return x.kind === "ask" && !x.fake && x.read && x.read.value != null; }), num = function (x) { return String(x).replace(/\D/g, ""); };
      var c = ask.filter(function (x) { return x.u === d.p && String(x.ch) === String(d.l.c) && num(x.room) === num(d.l.r); })[0]; CK[ckey(d)] = "";
      // the usual price is that of a never scrolled copy, so only a never scrolled one can be under it
      if (!c || c.cond !== "clean" || c.left == null) return;
      var S = Object.keys(c.sec), val = function (x, k) { return x.sec[k] && x.sec[k].value != null ? x.sec[k].value : null; };
      // the stat the usual price was worked out for has to be one the card shows
      if (d.g && d.k !== c.P && S.indexOf(d.k) < 0) return;
      // not the best when a copy at least as good is listed for less or the same
      if (ask.some(function (x) { return x !== c && x.P === c.P && x.u < c.u && x.left != null && x.left >= c.left && x.read.value >= c.read.value && S.every(function (k) { return val(x, k) != null && val(x, k) >= val(c, k); }); })) return;
      var say = function (k, rd) { var v = window.EquipRoll.display(rd); return !v || v.withheld ? null : { t: (k === "MATT" ? "M.ATT" : k === "CRIT" ? "Crit" : k) + " " + v.value + (v.base_known && v.vs_base != null && v.vs_base !== "0" ? " (" + v.vs_base + ")" : ""), off: v.base_known && v.vs_base !== "0" }; };
      var a = say(c.P, c.read); if (!a) return; var more = S.map(function (k) { return say(k, c.sec[k]); }).filter(function (x) { return x && x.off; }).map(function (x) { return x.t; });
      CK[ckey(d)] = [a.t].concat(more).join(", ") + ", " + c.left + (c.left === 1 ? " slot" : " slots") + " left";
    }, function () { CK[ckey(d)] = ""; }); })).then(function () { ckOn = 0; CB.forEach(function (f) { f(); }); });
  }
  // pressing an equipment deal opens the item with that copy's stats picked, so its shop is the first in the list
  function openDeal(d) {
    openItem(d.item); if (!d.eq) return; var n = 0, num = function (x) { return String(x).replace(/\D/g, ""); };
    var t = setInterval(function () {
      if (n++ > 100) return clearInterval(t); var B = window.FMEQB, m = B && B.current(), R = m && m.name === d.item && B.rows(); if (!R || !document.querySelector("#ip [data-row]")) return;
      var row = R.filter(function (o) { return o.asks.some(function (c) { return c.u === d.p && String(c.ch) === String(d.l.c) && num(c.room) === num(d.l.r); }); })[0];
      if (!row) { clearInterval(t); return; } if (B.state().sel === row.k) { clearInterval(t); return; }
      var find = function () { return [].filter.call(document.querySelectorAll("#ip [data-row]"), function (e) { return e.getAttribute("data-row") === row.k; })[0]; }, e = find();
      if (!e) { var all = document.querySelector('#ip [data-act="rows"]'); if (all) all.click(); e = find(); } if (e) { e.click(); clearInterval(t); e = find(); if (e && !desk.matches) e.scrollIntoView({ block: "center" }); }
    }, 60);
  }
  function featured() {
    var L = deals().filter(function (d) { return !unsure(d.l) && d.l.c && d.l.r; }); check(L);
    return L.filter(function (d) { if (!d.eq) return !(D().byName[d.item].buy || []).some(function (l) { return !l.so && !l.b && l.u > 0 && l.u < d.p; }); d.roll = CK[ckey(d)]; return !!d.roll; });
  }
  function dealRow(d) {
    var r = el("div", "fr-row fr-deal"); r.setAttribute("role", "button"); r.dataset.item = d.item; r.appendChild(icon(d.item, 32)); var t = el("div", "fr-t"); t.appendChild(name(d.item)); if (d.roll) t.appendChild(el("small", "st", d.roll)); t.appendChild(el("small", null, place(d.l) + " · " + ago(d.l.t))); r.appendChild(t);
    var p = el("div", "fr-p"); p.appendChild(money(d.p)); var gd = el("small", "good", Math.round(d.off * 100) + "% under"); gd.appendChild(el("i", null, " typical")); p.appendChild(gd); r.appendChild(p); rowKeys(r, function () { openDeal(d); }); return r;
  }
  function soldRows(n, cls) {
    var seen = {};   // the newest sale of each item, so a shop selling out one stack does not fill the list
    return D().sales.slice().sort(function (a, b) { return b.t - a.t; }).filter(function (l) { if (!D().byName[l.i] || seen[l.i]) return false; return seen[l.i] = 1; }).slice(0, n).map(function (l) {
      var r = el("div", "fr-row fr-sold" + (cls ? " " + cls : "")); r.setAttribute("role", "button"); r.dataset.item = l.i; r.appendChild(icon(l.i, 32)); var t = el("div", "fr-t"); t.appendChild(name(l.i)); t.appendChild(el("small", null, place(l) + " · " + ago(l.t))); r.appendChild(t);
      var p = el("div", "fr-p"); p.appendChild(money(l.p)); if (l.q > 1) p.appendChild(el("small", null, "for " + l.q)); r.appendChild(p); return [r, l];
    });
  }
  function box(cls, title, sub, link, go) { var b = el("section", "fr-box " + cls), h = el("div", "fr-h"); h.appendChild(el("h2", null, title)); if (link) h.appendChild(act(el("button", "fr-link", link), go)); b.appendChild(h); if (sub) b.appendChild(el("p", "fr-sub", sub)); var l = el("div", "fr-l"); b.appendChild(l); b.list = l; return b; }
  function navTo(k) { var a = document.querySelector('.nb [data-nb="' + k + '"]'); if (k === "deals") { allKinds(); if (window.FMNAV) FMNAV("deals", function () { scrollTo(0, 0); }); } else if (a) a.click(); }
  function heading() { var h = el("div", "fhead"), t = el("h2"); t.innerHTML = "<b></b> <span>Free Market prices</span>"; t.firstChild.textContent = world(); h.appendChild(t); h.appendChild(el("p", "fcap", V === "b" ? "MapleStory Classic prices" : desk.matches ? "" : "MapleStory Classic, from player shops")); return h; }
  // what the order is, in words: the column it follows is not always on screen
  var BY = { vol: ["Most mesos traded first", ""], typ: ["Highest price first", "Lowest price first"], chg: ["Rising most first", "Falling most first"], salesN: ["Most sold first", "Least sold first"], item: ["Z to A", "A to Z"], best: ["Dearest cheapest shop first", "Cheapest shop first"], trend: ["Rising week first", "Falling week first"] };
  function order() { var h = document.querySelector('#prices-view thead th[aria-sort="ascending"], #prices-view thead th[aria-sort="descending"]'), b = h && h.querySelector("[data-k]"), o = b && BY[b.dataset.k]; return o ? o[h.getAttribute("aria-sort") === "ascending" ? 1 : 0] : ""; }
  function onOrder(f) { f(); new MutationObserver(f).observe(document.querySelector("#prices-view thead"), { subtree: true, attributes: true, attributeFilter: ["aria-sort"] }); }
  function mascot(c) { var a = el("span", "fa-art " + (c || "")); a.setAttribute("aria-hidden", "true"); return a; }

  // one item's facts, in the order people ask for them: price, usual range, the week, the cheapest shops
  function chart(i) {
    // sales only: the site's own daily line mixes in asking prices
    var by = {}; (i.sales || []).forEach(function (l) { if (!(l.u > 0) || (i.typ && (l.u < i.typ / 5 || l.u > i.typ * 5))) return; var d = new Date(l.t); d.setHours(12, 0, 0, 0); (by[+d] || (by[+d] = [])).push(l.u); });
    var a = Object.keys(by).map(Number).sort(function (x, y) { return x - y; }).map(function (d) { var v = by[d].sort(function (x, y) { return x - y; }); return [d, v[Math.floor((v.length - 1) / 2)]]; }).slice(-8); if (a.length < 3) return el("p", "fr-none", "Too few days with sales for a chart.");
    var W = 340, Hh = 112, L = 4, T0 = 16, B = 24, xs = a.map(function (x) { return x[0]; }), ys = a.map(function (x) { return x[1]; }), lo = Math.min.apply(0, ys), hi = Math.max.apply(0, ys), md = (lo + hi) / 2, bot = Math.min(lo, md * .7), topv = Math.max(hi, md * 1.3), x = function (t) { return L + (t - xs[0]) / (xs[xs.length - 1] - xs[0]) * (W - 2 * L - 4); }, y = function (v) { return T0 + (topv - v) / (topv - bot) * (Hh - T0 - B); };
    var pts = a.map(function (p) { return x(p[0]).toFixed(1) + "," + y(p[1]).toFixed(1); }), S = '<svg viewBox="0 0 ' + W + " " + Hh + '" role="img" aria-label="Typical price per day, from ' + meso(ys[0]) + " to " + meso(ys[ys.length - 1]) + '"><path class="ar" d="M' + pts.join("L") + "L" + x(xs[xs.length - 1]) + "," + (Hh - B) + "L" + L + "," + (Hh - B) + 'Z"/><polyline points="' + pts.join(" ") + '"/><circle r="4" cx="' + x(xs[xs.length - 1]) + '" cy="' + y(ys[ys.length - 1]) + '"/>';
    var hiI = ys.indexOf(hi), loI = ys.indexOf(lo), anc = function (k) { return k < 1 ? "start" : k > ys.length - 2 ? "end" : "middle"; };
    S += '<text x="' + x(xs[hiI]) + '" y="' + (y(hi) - 6) + '" text-anchor="' + anc(hiI) + '">' + meso(hi) + "</text>"; if (lo !== hi) S += '<text x="' + x(xs[loI]) + '" y="' + (y(lo) + 14) + '" text-anchor="' + anc(loI) + '">' + meso(lo) + "</text>";
    var w = el("div", "fb-ch"); w.innerHTML = S + "</svg>"; var f = el("div", "fb-cd"); f.appendChild(el("span", null, Math.max(1, Math.round((Date.now() - xs[0]) / DAY)) + " days ago")); f.appendChild(el("span", null, "middle of the sales each day")); f.appendChild(el("span", null, "today")); w.appendChild(f); return w;
  }
  function facts(pane, i, shops, button) {
    pane.textContent = ""; pane.dataset.item = i.item;
    var h = el("div", "fb-h"); h.appendChild(icon(i.item, 2)); var t = el("div"); t.appendChild(name(i.item)); t.lastChild.setAttribute("role", "heading"); t.lastChild.setAttribute("aria-level", "2"); t.appendChild(el("small", null, (i.cat === "Cash" ? "Cash Shop" : i.cat) + " · " + i.salesN + " sold in 7 days")); h.appendChild(t); pane.appendChild(h);
    var p = el("div", "fb-price"); p.appendChild(el("small", null, i.kind === "ask" ? "Asking price, no sales seen yet" : i.equip ? "Typical price, never scrolled" : "Typical price")); var pr = el("div"); if (i.typ) pr.appendChild(money(i.typ)); pr.appendChild(chg(i.chg)); pr.appendChild(el("span", "fb-d", "in 24 h")); p.appendChild(pr);
    if (i.lo && i.hi && i.hi > i.lo) { var rg = el("p", null, "Most sell for "); rg.appendChild(money(i.lo)); rg.appendChild(document.createTextNode(" to ")); rg.appendChild(money(i.hi)); p.appendChild(rg); } pane.appendChild(p); if (!whole()) { pane.appendChild(wait(6)); return; } if (!i.equip) pane.appendChild(chart(i));
    var b = (i.buy || []).filter(function (l) { return !l.so && !l.b && l.u > 0; }).slice().sort(function (x, y) { return x.u - y.u; }); var known = b.filter(function (l) { return l.c && l.r; }); if (known.length > 2) b = known;
    if (i.equip) { var eq = el("div", "fb-eq"); pane.appendChild(eq); byStat(eq, i, shops + 3); }
    else { var s = el("div", "fb-shops"); s.appendChild(el("h3", null, "Cheapest shops")); b.slice(0, shops).forEach(function (l, k) { var r = el("div", "fb-shop"), odd = unsure(l) && b[k + 1] && l.u < b[k + 1].u * .75; r.appendChild(money(l.u)); var x = el("div"); x.appendChild(el("b", null, place(l) || "Place not read")); x.appendChild(el("small", null, who(l) + " · seen " + ago(l.t))); if (odd) x.appendChild(el("small", "warn", "Far under the rest: check it in the shop")); r.appendChild(x); s.appendChild(r); }); if (!b.length) s.appendChild(el("p", "fr-none", "Nobody is selling one right now.")); pane.appendChild(s); }
    if (button) pane.appendChild(act(el("button", "fr-btn pri", i.equip ? "All stats and shops" : "All shops and sales"), function () { openItem(i.item); }));
  }
  // equipment: the lowest asking price for each value of its main stat, read by the item card's own model, which leaves
  // out readings that are not confirmed
  function byStat(host, i, n) {
    var B = window.FMEQB; if (!B) { host.appendChild(el("p", null, "Loading prices by stats…")); setTimeout(function () { if (host.isConnected) { host.textContent = ""; byStat(host, i, n); } }, 400); return; }
    B.model(i.item).then(function (m) {
      var g = {}; m.copies.forEach(function (c) { if (c.kind !== "ask" || !c.read || c.read.value == null) return; var k = c.P + "|" + c.read.value, o = g[k] || (g[k] = { c: c, u: c.u, n: 0 }); o.n++; if (c.u < o.u) o.u = c.u; });
      var L = Object.keys(g).map(function (k) { return g[k]; }).sort(function (a, b) { return b.c.read.value - a.c.read.value; }); if (!L.length) { host.appendChild(el("p", null, "No copies for sale with stats we could read.")); return; }
      host.appendChild(el("h3", null, "Lowest asking price by stat")); L.slice(0, n).forEach(function (o) { var d = window.EquipRoll.display(o.c.read), r = el("div", "fb-shop"), x = el("div"); r.appendChild(el("b", null, (o.c.P === "MATT" ? "M.ATT" : o.c.P) + " " + d.value + (d.base_known && d.vs_base != null && d.vs_base !== "0" ? " (" + d.vs_base + ")" : ""))); x.appendChild(money(o.u)); x.appendChild(el("small", null, o.n + (o.n === 1 ? " for sale" : " for sale"))); r.appendChild(x); host.appendChild(r); });
    }).catch(function () { host.appendChild(el("p", null, "Prices by stats are on the item card.")); });
  }

  // the computer header is one row: logo, the site's pages, the world, sign in, menu
  function oneRow() { if (!desk.matches) return; top.insertBefore(links, top.querySelector(".top-right")); }

  var setTab = function () {}, drawA = function () {};
  var build = {
    a: function () {
      oneRow(); document.body.classList.add("fa-home");
      var s = el("section", "fa"), art = el("span", "fa-art"); art.setAttribute("aria-hidden", "true");
      var h = el("div", "fa-t"); h.appendChild(art); var hh = el("div"); hh.appendChild(el("h2", null, "What’s it worth?")); hh.appendChild(el("p", null, "Free Market prices for MapleStory Classic, read from player shops.")); h.appendChild(hh); s.appendChild(h);
      var w = el("div", "fa-s"); s.appendChild(w);
      // on the search page the world and the search box sit together; everywhere else they go back to the bar at the top
      var tr0 = top.querySelector(".top-right"), ws = $("worldsw"), hsAt = document.createComment("search"); hs.parentNode.insertBefore(hsAt, hs);
      var place2 = function () { var B = document.body, home = desk.matches || (B.classList.contains("fa-home") && B.dataset.tab === "prices" && !B.classList.contains("sheet")); if (!desk.matches) { PH = home ? "Item, monster, quest or map" : "Search"; ph(); } if (home && ws.parentNode !== w) { w.appendChild(ws); w.appendChild(hs); } else if (!home && ws.parentNode === w) { tr0.insertBefore(ws, tr0.firstChild); hsAt.parentNode.insertBefore(hs, hsAt); } }; place2(); new MutationObserver(place2).observe(document.body, { attributes: true, attributeFilter: ["class", "data-tab"] });
      var tr = el("p", "fa-try"); tr.appendChild(el("span", null, "Try")); ["Work Gloves", "GFA 60", "Steely"].forEach(function (x) { tr.appendChild(act(el("button", null, x), function () { q.value = x; q.focus(); q.dispatchEvent(new Event("input", { bubbles: true })); })); }); s.appendChild(tr);
      var g = el("div", "fa-g"); s.appendChild(g); var foot = el("div", "fa-f"); s.appendChild(foot);
      var all = act(el("button", "fr-btn"), function () { showList(); }); foot.appendChild(all); var dl = act(el("button", "fr-btn"), function () { navTo("deals"); }); foot.appendChild(dl);
      document.querySelector(".wrap").insertBefore(s, main);
      var back = act(el("button", "fr-link fa-back", "‹ Search page"), function () { history.back(); }); var bl = el("div", "fa-bar"); bl.appendChild(back); if (!desk.matches) bl.appendChild(sortSelect()); list.insertBefore(bl, list.firstChild);
      function showList(noPush) { document.body.classList.remove("fa-home"); if (!noPush) history.pushState({ fa: 1 }, "", location.href.split("#")[0] + "#prices"); scrollTo(0, 0); }
      addEventListener("popstate", function () { document.body.classList.toggle("fa-home", !/#(prices|deals|sell|positions)/.test(location.hash)); });
      if (/#prices/.test(location.hash)) showList(true);
      drawA = function () {
        var d = D(); if (!d) return; g.textContent = "";
        var rec = recents().filter(function (n) { return d.byName[n] && d.byName[n].typ; }), pk = [].map.call(document.querySelectorAll("#picks .pk"), function (x) { return x.dataset.item; }), top8 = d.list.slice().sort(function (a, b) { return (b.vol || 0) - (a.vol || 0); }).map(function (i) { return i.item; });
        function tiles(t, names, n) { var b = el("div", "fa-b"); b.appendChild(el("h3", null, t)); if (/^Most/.test(t)) b.lastChild.appendChild(el("small", null, "Typical price and 24 h change")); var c = el("div", "fa-tiles"); names.filter(function (x, i, a) { return a.indexOf(x) === i && d.byName[x] && d.byName[x].typ; }).slice(0, n).forEach(function (n2) { var i = d.byName[n2], e = el("button", "fa-tile"); e.dataset.item = n2; e.appendChild(icon(n2, 40)); var tx = el("span", "fa-x"); tx.appendChild(name(n2)); var p = el("span", "fa-p"); p.appendChild(money(i.typ)); p.appendChild(chg(i.chg)); if (i.equip) p.appendChild(el("small", null, "clean")); else if (i.kind === "ask") p.appendChild(el("small", null, "asking")); tx.appendChild(p); e.appendChild(tx); act(e, function () { openItem(n2); }); c.appendChild(e); }); b.appendChild(c); g.appendChild(b); }
        function dealTiles() { if (!whole()) { var wb = el("div", "fa-b"); wb.appendChild(el("h3", null, "Under the usual price now")); wb.appendChild(wait(2)); g.appendChild(wb); return; } var a = featured().slice(0, desk.matches ? 4 : 2); if (!a.length) return; var b = el("div", "fa-b"); b.appendChild(el("h3", null, "Under the usual price now")); var c = el("div", "fa-tiles"); a.forEach(function (x) { var e = el("button", "fa-tile"); e.dataset.deal = x.item; e.appendChild(icon(x.item, 40)); var t = el("span", "fa-x"); t.appendChild(name(x.item)); var p = el("span", "fa-p"); p.appendChild(money(x.p)); p.appendChild(el("span", "fc up", Math.round(x.off * 100) + "% under")); t.appendChild(p); t.appendChild(el("small", "fa-w", (x.roll ? x.roll + " · " : "") + place(x.l) + " · " + ago(x.l.t))); e.appendChild(t); act(e, function () { openDeal(x); }); c.appendChild(e); }); b.appendChild(c); g.appendChild(b); }
        if (rec.length) tiles("Your last look-ups", rec, desk.matches ? 4 : 2);
        tiles("Most mesos traded in " + world(), top8.filter(function (n) { return rec.indexOf(n) < 0; }), rec.length ? 4 : desk.matches ? 8 : 6); dealTiles();
        all.textContent = whole() ? "See all " + count().toLocaleString("en-US") + " prices" : "See all prices"; dl.textContent = whole() ? "All " + deals().length + " deals" : "All deals";
      };
      CB.push(function () { drawA(); }); drawA(); setInterval(drawA, 30000);
    },
    b: function () {
      if (desk.matches) { var rail = el("nav", "fb-rail"); rail.setAttribute("aria-label", "Club FM"); rail.appendChild(top.querySelector(".brand")); rail.appendChild(links); document.body.insertBefore(rail, document.body.firstChild); top.insertBefore(hs, top.firstChild); }
      var bar = el("div", "fb-bar"), tabs = el("div", "fb-tabs"); tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", "Which prices");
      var T = [["vol", "All prices"], ["up", "Rising"], ["down", "Falling"], ["sold", "Newest sales"]], alt = el("div", "fb-alt"); alt.hidden = true;
      T.forEach(function (t) { var b = act(el("button", null, t[1]), function () { setTab(t[0]); }); b.setAttribute("role", "tab"); b.dataset.t = t[0]; tabs.appendChild(b); });
      if (desk.matches) top.insertBefore(heading(), top.firstChild); bar.appendChild(tabs); bar.appendChild(kindSelect()); if (!desk.matches) bar.appendChild(sortSelect()); bar.appendChild(document.querySelector(".fwrap")); if (!desk.matches) { bar.appendChild(el("p", "fcap", "MapleStory Classic prices, 24 h change")); SORT.addEventListener("change", function () { setTab("vol"); }); } list.insertBefore(bar, tools); pv.appendChild(alt);
      var cur = "vol"; setTab = function (k) { cur = k; [].forEach.call(tabs.children, function (b) { b.setAttribute("aria-selected", b.dataset.t === k ? "true" : "false"); }); var box = pv.querySelector(".tbox"); box.hidden = k !== "vol"; alt.hidden = k === "vol"; document.body.classList.toggle("fb-altd", k !== "vol"); if (SORT) SORT.parentNode.hidden = k !== "vol"; drawAlt(); }; 
      function visible() { var kc = [null, ["Scrolls"], ["Weapons"], ["Equips"], ["Stars"], ["Use"], ["Etc"], ["Cash"], ["Other", "Chairs"]][+KSEL.value]; return function (i) { return !kc || kc.indexOf(i.cat) >= 0 || (kc[0] === "Other" && KN.indexOf(i.cat) < 0); }; }
      function drawAlt() {
        if (cur === "vol") return; var d = D(), ok = visible(); alt.textContent = "";
        if (cur === "sold") { alt.appendChild(el("p", "fr-sub", "A listing gone between two scans counts as sold. The time is when a scan noticed; the price is what the shop asked.")); soldRows(60).forEach(function (x) { if (ok(d.byName[x[1].i])) { rowKeys(x[0], function () { choose(x[1].i); }); alt.appendChild(x[0]); } }); return; }
        var up = cur === "up"; alt.appendChild(el("p", "fr-sub", "The last 24 hours against the day before. Items with 10 or more sales in 7 days; equipment is left out, because its price depends on the stats."));
        var a = d.list.filter(function (i) { return ok(i) && !i.equip && i.salesN >= 10 && i.typ >= 1e4 && i.kind === "sale" && i.chg !== -9 && (up ? i.chg > .01 : i.chg < -.01); }).sort(function (x, y) { return up ? y.chg - x.chg : x.chg - y.chg; }).slice(0, 40);
        a.forEach(function (i) { var r = el("div", "fr-row"); r.setAttribute("role", "button"); r.dataset.item = i.item; r.appendChild(icon(i.item, 32)); var t = el("div", "fr-t"); t.appendChild(name(i.item)); t.appendChild(el("small", null, i.salesN + " sold in 7 days" + (i.equip ? " · clean" : ""))); r.appendChild(t); var p = el("div", "fr-p"); p.appendChild(money(i.typ)); r.appendChild(p); var c = chg(i.chg); r.appendChild(c); rowKeys(r, function () { choose(i.item); }); alt.appendChild(r); });
        if (!a.length) alt.appendChild(el("p", "fr-none", "Nothing of this kind moved much today."));
      }
      // the item panel: price, trend and the cheapest shops without leaving the list
      var pane = el("aside", "fb-pane"); pane.setAttribute("aria-label", "Selected item"); pane.setAttribute("aria-live", "polite"); main.appendChild(pane); var sel = "";
      function choose(n) { if (!desk.matches) return openItem(n); if (n === sel) return; history.pushState({ fbrow: n }, "", location.pathname + location.search + "#look=" + encodeURIComponent(n)); sel = n; mark(); drawPane(); }
      // each picked row is a step: Back returns to the one before, and the address can be shared
      var firstSel = ""; addEventListener("popstate", function () { var m = /#look=([^&]+)/.exec(location.hash), n = m ? decodeURIComponent(m[1]) : !location.hash ? firstSel : ""; if (n && D() && D().byName[n]) { sel = n; mark(); drawPane(); } });
      function mark() { [].forEach.call(document.querySelectorAll("#rows tr[data-item], .fb-alt [data-item]"), function (r) { r.classList.toggle("fb-on", r.dataset.item === sel); }); }
      main.addEventListener("click", function (e) { var r = e.target.closest("#rows tr[data-item]"); if (!r || !desk.matches || e.target.closest(".star")) return; e.stopPropagation(); e.preventDefault(); choose(r.dataset.item); }, true);
      main.addEventListener("keydown", function (e) { var r = e.target.closest && e.target.closest("#rows tr[data-item]"); if (!r || !desk.matches || e.key !== "Enter") return; e.stopPropagation(); e.preventDefault(); choose(r.dataset.item); }, true);
      new MutationObserver(function () {   // while searching, the panel shows the first result, not the item from before
        if (q.value.trim() && sel && cur === "vol" && desk.matches) { var R = document.querySelectorAll("#rows tr[data-item]"); if (R.length && ![].some.call(R, function (x) { return x.dataset.item === sel; })) { sel = R[0].dataset.item; drawPane(); } }
        mark();
      }).observe($("rows"), { childList: true });
      function drawPane() { var i = D() && D().byName[sel]; if (i) facts(pane, i, innerHeight > 1000 ? 7 : innerHeight > 860 ? 5 : 3, true); }
      if (!desk.matches && /#look=/.test(location.hash)) { var ln = decodeURIComponent(/#look=([^&]+)/.exec(location.hash)[1]); history.replaceState(null, "", location.pathname + location.search); openItem(ln); }
      setTab("vol"); var t0 = setInterval(function () { var r = document.querySelector("#rows tr[data-item]"); if (r && D()) { clearInterval(t0); firstSel = r.dataset.item; var m0 = /#look=([^&]+)/.exec(location.hash), n0 = m0 && decodeURIComponent(m0[1]); sel = n0 && D().byName[n0] ? n0 : firstSel; mark(); drawPane(); } }, 60); CB.push(function () { if (!sel) return; if (D() && !D().byName[sel]) { var r0 = document.querySelector("#rows tr[data-item]"); if (!r0) return; sel = firstSel = r0.dataset.item; } mark(); drawPane(); if (cur !== "vol") setTab(cur); }); setInterval(function () { if (sel) drawPane(); }, 30000);
    },
    c: function () {
      oneRow();
      var hd = heading(); list.insertBefore(hd, tools);
      if (desk.matches) {
        hd.insertBefore(mascot("sm"), hd.firstChild); var cap = hd.querySelector(".fcap"); onOrder(function () { cap.textContent = "MapleStory Classic prices, read from player shops. " + (order() ? order() + ". " : "") + "“Clean” means never scrolled."; });
        var side = el("aside", "fc-side"); side.setAttribute("aria-label", "Best deals"); main.appendChild(side); list.insertBefore(hs, list.firstChild);
        var bd = box("fc-deals", "Best deals now", "", "", null), all = act(el("button", "fr-link"), function () { navTo("deals"); }); bd.querySelector(".fr-h").appendChild(all); side.appendChild(bd);
        var draw = function () { bd.list.textContent = ""; if (!whole()) { bd.list.appendChild(wait(10)); all.textContent = "All deals"; return; } var a = featured(), n = deals().length; a.slice(0, 14).forEach(function (d) { bd.list.appendChild(dealRow(d)); }); while (bd.list.children.length > 3 && bd.list.scrollHeight > bd.list.clientHeight + 1) bd.list.lastChild.remove(); all.textContent = "All " + n; all.setAttribute("aria-label", "All " + n + " deals"); }; CB.push(draw); draw(); setInterval(draw, 30000); addEventListener("resize", draw);
        // resting on a row shows that item's facts in the side column, so nothing in the list is covered
        var peek = el("div", "fr-box fc-peek"); peek.hidden = true; peek.setAttribute("aria-hidden", "true"); side.appendChild(peek); var on = "", pt = 0;
        $("rows").addEventListener("mouseover", function (e) { var r = e.target.closest("tr[data-item]"); if (!r || r.dataset.item === on) return; on = r.dataset.item; clearTimeout(pt); pt = setTimeout(function () { var i = D().byName[on]; if (!i) return; facts(peek, i, innerHeight > 1000 ? 9 : innerHeight > 860 ? 7 : 4, false); peek.hidden = false; }, peek.hidden ? 280 : 90); });
        $("rows").addEventListener("mouseleave", function () { on = ""; clearTimeout(pt); pt = setTimeout(function () { peek.hidden = true; }, 160); });
      } else {
        hd.appendChild(sortSelect()); hd.appendChild(document.querySelector(".fwrap"));
        var strip = el("div", "fc-strip"); list.insertBefore(strip, pv); var note = el("p", "fc-note"); note.appendChild(el("span", null, "Clean = never scrolled")); note.appendChild(el("span", null, "Typical price, 24 h change")); list.insertBefore(note, pv);
        var ds = function () {
          if (!whole()) { strip.textContent = ""; strip.appendChild(wait(1)); return; } var d = featured()[0], n = deals().length; strip.textContent = ""; strip.hidden = !d; if (!d) return;
          var b = act(el("button", "fc-one"), function () { openDeal(d); }); b.appendChild(icon(d.item)); var t = el("span", "fc-x"), l1 = el("span", "fc-1"), l2 = el("span", "fc-2"); l1.appendChild(name(d.item)); l1.appendChild(money(d.p)); l2.appendChild(el("small", "good", Math.round(d.off * 100) + "% under")); l2.appendChild(el("small", null, (d.roll ? d.roll.split(", ").slice(0, -1).join(", ") + " · " : "") + place(d.l) + " · " + ago(d.l.t))); t.appendChild(l1); t.appendChild(l2); b.appendChild(t); b.setAttribute("aria-label", "Best deal now: " + full(d.item) + ", " + meso(d.p) + ", " + Math.round(d.off * 100) + "% under typical, " + place(d.l)); strip.appendChild(b);
          var a = act(el("button", "fc-all"), function () { navTo("deals"); }, "All " + n + " deals"); a.appendChild(el("b", null, "All " + n)); a.appendChild(el("span", null, "deals")); strip.appendChild(a);
        }; CB.push(ds); ds(); setInterval(ds, 30000);
      }
    }
  };
  // until prices arrive: grey rows, and after eight seconds an honest message instead of "waiting for the first scan"
  var LD = el("div", "fr-load"); LD.setAttribute("role", "status"); LD.setAttribute("aria-label", "Loading prices"); for (var li = 0; li < 12; li++) LD.appendChild(el("i")); document.body.appendChild(LD);
  setTimeout(function () { if (R.classList.contains("fr-ready")) return; LD.textContent = ""; LD.className = "fr-load bad"; LD.removeAttribute("aria-label"); LD.appendChild(el("b", null, "Prices aren't loading right now")); LD.appendChild(el("p", null, "Your connection or our price server may be down. This page keeps trying.")); LD.appendChild(act(el("button", "fr-btn", "Try again"), function () { location.reload(); })); }, 8000);
  var go = setInterval(function () { if (!D() || !(D().snap || D().preview) || !document.querySelector("#rows tr[data-item]")) return; clearInterval(go); // everything we add is drawn again the moment the site's data or the world changes, never on a timer alone
    var lastD = null, lastW = "", lastF = null; setInterval(function () { var d = D(), w = world(), f = whole(); if (d === lastD && w === lastW && f === lastF) return; lastD = d; lastW = w; lastF = f; [].forEach.call(document.querySelectorAll(".fhead h2 b"), function (b) { b.textContent = w; }); CB.forEach(function (f) { f(); }); }, 100); LD.remove(); R.classList.add("fr-ready"); build[V](); [].forEach.call(document.querySelectorAll("footer a"), function (a) { if (a.textContent.trim() === "Price board") a.textContent = "All prices"; }); var tl = document.querySelector("nav.toplinks"); if (tl && V !== "a") { var dt = el("details", "fr-top"); dt.appendChild(el("summary", null, "Item pages people open most")); tl.parentNode.insertBefore(dt, tl); dt.appendChild(tl); } kinds(); chaos(); if (window.FMFIT) FMFIT(); window.dispatchEvent(new Event("resize")); }, 50);
})();
