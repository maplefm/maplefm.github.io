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
  function ago(t) { var m = Math.max(0, Math.round((Date.now() - t) / 6e4)); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; }
  var TIER = { Lesser: "100%", Intermediate: "60%", Greater: "10%", Chaos: "Chaos", Superior: "Superior" };
  function split(n) { var m = /^(.*Scroll): (\w+)$/.exec(n); return m && TIER[m[2]] ? [m[1], TIER[m[2]]] : [n, ""]; }
  function full(n) { var s = split(n); return s[1] ? s[0] + " " + s[1] : n; }
  var IDS = {}, waiting = []; fetch(document.currentScript.src.replace(/front\.js.*/, "icons.json")).then(function (r) { return r.json(); }).then(function (j) { IDS = j; waiting.forEach(function (f) { f(); }); waiting = null; });
  function icon(n, s) { var b = el("span", "fi"), i = new Image(); i.alt = ""; var set = function () { var id = IDS[n.toLowerCase()]; if (id) i.src = "/i/" + id + ".png"; }; var tries = 0; i.onerror = function () { if (!tries++ && IDS[n.toLowerCase()]) i.src = "https://maplestory.io/api/MCW/1/item/" + IDS[n.toLowerCase()] + "/icon"; else i.remove(); }; if (waiting) waiting.push(set); else set(); if (s === 2) b.classList.add("big"); b.appendChild(i); return b; }
  function name(n) { var s = split(n), b = el("span", "fn"); b.appendChild(document.createTextNode(s[0])); if (s[1]) b.appendChild(el("span", "ft", s[1])); return b; }
  function chg(v) { if (v === -9) v = null; var up = v > 0, e = el("span", "fc " + (v == null || Math.abs(v) < .005 ? "flat" : up ? "up" : "down")); e.textContent = v == null ? "–" : Math.abs(v) < .005 ? "0%" : (up ? "▲ " : "▼ ") + Math.abs(Math.round(v * 100)) + "%"; return e; }
  function place(l) { return (l.c ? "Ch " + l.c : "") + (l.r ? (l.c ? " · " : "") + String(l.r).replace(/^FM/, "FM ") : ""); }
  function who(l) { return (l.stream && l.ns) || l.nu ? "name not read" : l.s; }
  function count() { var e = document.querySelector("#chips .all em"), q = document.getElementById("q"), n = e ? +e.textContent : D().list.length; if (!COUNT || !(q && q.value.trim())) COUNT = n; return COUNT; }
  var COUNT = 0;
  // the kind picked on Prices must not quietly shorten Deals: its page would show 19 where the button said 95
  function allKinds() { var a = document.querySelector("#chips .cchip.all"); if (a && a.getAttribute("aria-pressed") !== "true") a.click(); }
  document.addEventListener("click", function (e) { if (e.target.closest && e.target.closest('[data-nb="deals"], #tab-deals')) allKinds(); }, true);
  function D() { return window.fmD && fmD(); }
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
  function signText() { var s = $("signtxt"); if (s && /^Sign in with Discord$/.test(s.textContent)) { s.textContent = "Sign in"; } } signText(); new MutationObserver(signText).observe($("signtxt"), { childList: true });
  // labels on the kind buttons (the site draws icons with counts)
  var KN = ["All", "Scrolls", "Weapons", "Equips", "Stars", "Use", "Etc", "Cash", "Other"];
  function kinds() { [].forEach.call(document.querySelectorAll("#chips .cchip"), function (c, i) { if (!c.querySelector(".kl")) c.appendChild(el("span", "kl", KN[i] || "")); }); if (KSEL) KSEL.value = String(Math.max(0, [].findIndex.call(document.querySelectorAll("#chips .cchip"), function (c) { return c.getAttribute("aria-pressed") === "true"; }))); }
  var KSEL = null; new MutationObserver(kinds).observe($("chips"), { childList: true }); 
  function kindSelect() {
    var p = el("span", "selpill fkind"); KSEL = el("select"); KSEL.id = "fkind"; KSEL.setAttribute("aria-label", "Kind of item");
    KN.forEach(function (k, i) { var o = el("option", null, i ? k === "Cash" ? "Cash Shop" : k : "All kinds"); o.value = i; KSEL.appendChild(o); });
    KSEL.addEventListener("change", function () { var c = document.querySelectorAll("#chips .cchip")[+KSEL.value]; if (c) c.click(); setTab("vol"); }); p.appendChild(KSEL); return p;
  }
  // phones have no column heads to press, so sorting gets its own list
  var SORT = null; function sortSelect() {
    var p = el("span", "selpill fsort"), O = [["vol-", "Most traded"], ["typ-", "Highest price"], ["typ+", "Lowest price"], ["chg-", "Rising most"], ["chg+", "Falling most"], ["salesN-", "Most sold"]]; SORT = el("select"); SORT.setAttribute("aria-label", "Sort prices by");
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
  // Enter right after fast typing or a paste waits for the list instead of doing nothing
  var typed = 0; q.addEventListener("input", function () { typed = Date.now(); });
  q.addEventListener("keydown", function (e) { if (e.key !== "Enter" || !e.isTrusted || !q.value.trim() || Date.now() - typed > 130) return; e.preventDefault(); e.stopImmediatePropagation(); setTimeout(function () { q.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }, 140); }, true);
  // one way to write a scroll: "Gloves Attack Scroll" with its rate beside it, Chaos too
  function chaos() { [].forEach.call(document.querySelectorAll("#rows .nm b"), function (b) { var m = /^(.*Scroll): (Chaos|Superior)$/.exec(b.textContent); if (m) { b.textContent = m[1]; b.parentNode.appendChild(el("span", "tg tier", m[2])); } }); } new MutationObserver(chaos).observe($("rows"), { childList: true });
  // best deals: the site's Best Deals rule (15% or more under typical, enough data), only those seen in the last 2 hours
  var STAT = { CRIT: "Crit", ACC: "ACC", AVOID: "AVOID" };
  function deals() {
    var out = []; D().list.forEach(function (i) {
      if (i.n < 5 || !(i.deal >= .15) || i.kind === "ask") return;
      if (i.equip) { var r = i.rd && i.rd[0]; if (r && r.l && r.p && r.typ && r.g != null) out.push({ item: i.item, p: r.p, typ: r.typ, l: r.l, roll: (STAT[r.k] || r.k) + " " + r.v + (r.g ? " (" + (r.g > 0 ? "+" : "−") + Math.abs(r.g) + ")" : "") + (r.slots != null ? ", " + r.slots + (r.slots === 1 ? " slot" : " slots") + " left" : "") }); }
      else if (i.bestL && i.typ - i.best >= 100) out.push({ item: i.item, p: i.best, typ: i.typ, l: i.bestL });
    }); out.forEach(function (d) { d.q = d.l.q > 1 ? d.l.q : 1; d.off = 1 - d.p / d.typ; d.gain = (d.typ * .95 - d.p) * d.q; }); return out.filter(function (d) { return d.gain > 0 && Date.now() - d.l.t <= 2 * H; }).sort(function (a, b) { return b.gain - a.gain; });
  }
  function dealRow(d) {
    var r = el("div", "fr-row fr-deal"); r.setAttribute("role", "button"); r.dataset.item = d.item; r.appendChild(icon(d.item, 32)); var t = el("div", "fr-t"); t.appendChild(name(d.item)); if (d.roll) t.appendChild(el("small", "st", d.roll)); t.appendChild(el("small", null, place(d.l) + " · " + ago(d.l.t))); r.appendChild(t);
    var p = el("div", "fr-p"); p.appendChild(money(d.p)); var gd = el("small", "good", Math.round(d.off * 100) + "% under"); gd.appendChild(el("i", null, " typical")); p.appendChild(gd); r.appendChild(p); rowKeys(r, function () { openItem(d.item); }); return r;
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
  function heading() { var h = el("div", "fhead"), t = el("h2"); t.innerHTML = "<b></b> <span>Free Market prices</span>"; t.firstChild.textContent = world(); h.appendChild(t); h.appendChild(el("p", "fcap", "Typical Free Market prices")); return h; }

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
      var tr = el("p", "fa-try"); tr.appendChild(el("span", null, "Try")); ["Work Gloves 10 ATT", "GFA 60", "Steely"].forEach(function (x) { tr.appendChild(act(el("button", null, x), function () { q.value = x; q.focus(); q.dispatchEvent(new Event("input", { bubbles: true })); })); }); s.appendChild(tr);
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
        function tiles(t, names, n) { var b = el("div", "fa-b"); b.appendChild(el("h3", null, t)); var c = el("div", "fa-tiles"); names.filter(function (x, i, a) { return a.indexOf(x) === i && d.byName[x] && d.byName[x].typ; }).slice(0, n).forEach(function (n2) { var i = d.byName[n2], e = el("button", "fa-tile"); e.dataset.item = n2; e.appendChild(icon(n2, 40)); var tx = el("span", "fa-x"); tx.appendChild(name(n2)); var p = el("span", "fa-p"); p.appendChild(money(i.typ)); p.appendChild(chg(i.chg)); if (i.equip) p.appendChild(el("small", null, "clean")); else if (i.kind === "ask") p.appendChild(el("small", null, "asking")); tx.appendChild(p); e.appendChild(tx); act(e, function () { openItem(n2); }); c.appendChild(e); }); b.appendChild(c); g.appendChild(b); }
        if (rec.length) tiles("Your last look-ups", rec, desk.matches ? 4 : 2);
        tiles("Most traded in " + world() + ", typical price", top8.filter(function (n) { return rec.indexOf(n) < 0; }), rec.length ? desk.matches ? 4 : 2 : desk.matches ? 8 : 4);
        all.textContent = "See all " + count().toLocaleString("en-US") + " prices"; dl.textContent = deals().length + " deals right now";
      };
      drawA(); setInterval(drawA, 30000);
    },
    b: function () {
      if (desk.matches) { var rail = el("nav", "fb-rail"); rail.setAttribute("aria-label", "Club FM"); rail.appendChild(top.querySelector(".brand")); rail.appendChild(links); document.body.appendChild(rail); top.insertBefore(hs, top.firstChild); }
      var bar = el("div", "fb-bar"), tabs = el("div", "fb-tabs"); tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", "Which prices");
      var T = [["vol", "All prices"], ["up", "Rising"], ["down", "Falling"], ["sold", "Just sold"]], alt = el("div", "fb-alt"); alt.hidden = true;
      T.forEach(function (t) { var b = act(el("button", null, t[1]), function () { setTab(t[0]); }); b.setAttribute("role", "tab"); b.dataset.t = t[0]; tabs.appendChild(b); });
      if (desk.matches) top.insertBefore(heading(), top.firstChild); bar.appendChild(tabs); bar.appendChild(kindSelect()); if (!desk.matches) bar.appendChild(sortSelect()); bar.appendChild(document.querySelector(".fwrap")); if (!desk.matches) { bar.appendChild(el("p", "fcap", "Typical price and 24 h change")); SORT.addEventListener("change", function () { setTab("vol"); }); } list.insertBefore(bar, tools); pv.appendChild(alt);
      var cur = "vol"; setTab = function (k) { cur = k; [].forEach.call(tabs.children, function (b) { b.setAttribute("aria-selected", b.dataset.t === k ? "true" : "false"); }); var box = pv.querySelector(".tbox"); box.hidden = k !== "vol"; alt.hidden = k === "vol"; document.body.classList.toggle("fb-altd", k !== "vol"); drawAlt(); }; 
      function visible() { var kc = [null, ["Scrolls"], ["Weapons"], ["Equips"], ["Stars"], ["Use"], ["Etc"], ["Cash"], ["Other", "Chairs"]][+KSEL.value]; return function (i) { return !kc || kc.indexOf(i.cat) >= 0 || (kc[0] === "Other" && KN.indexOf(i.cat) < 0); }; }
      function drawAlt() {
        if (cur === "vol") return; var d = D(), ok = visible(); alt.textContent = "";
        if (cur === "sold") { alt.appendChild(el("p", "fr-sub", "The newest sales our scanners saw, at the price paid.")); soldRows(60).forEach(function (x) { if (ok(d.byName[x[1].i])) { rowKeys(x[0], function () { choose(x[1].i); }); alt.appendChild(x[0]); } }); return; }
        var up = cur === "up"; alt.appendChild(el("p", "fr-sub", "The last 24 hours against the day before. Items with 10 or more sales in 7 days; equipment is left out, because its price depends on the stats."));
        var a = d.list.filter(function (i) { return ok(i) && !i.equip && i.salesN >= 10 && i.typ >= 1e4 && i.kind === "sale" && i.chg !== -9 && (up ? i.chg > .01 : i.chg < -.01); }).sort(function (x, y) { return up ? y.chg - x.chg : x.chg - y.chg; }).slice(0, 40);
        a.forEach(function (i) { var r = el("div", "fr-row"); r.setAttribute("role", "button"); r.dataset.item = i.item; r.appendChild(icon(i.item, 32)); var t = el("div", "fr-t"); t.appendChild(name(i.item)); t.appendChild(el("small", null, i.salesN + " sold in 7 days" + (i.equip ? " · clean" : ""))); r.appendChild(t); var p = el("div", "fr-p"); p.appendChild(money(i.typ)); r.appendChild(p); var c = chg(i.chg); r.appendChild(c); rowKeys(r, function () { choose(i.item); }); alt.appendChild(r); });
        if (!a.length) alt.appendChild(el("p", "fr-none", "Nothing of this kind moved much today."));
      }
      // the item panel: price, trend and the cheapest shops without leaving the list
      var pane = el("aside", "fb-pane"); pane.setAttribute("aria-label", "Selected item"); pane.setAttribute("aria-live", "polite"); main.appendChild(pane); var sel = "";
      function choose(n) { if (!desk.matches) return openItem(n); sel = n; mark(); drawPane(); }
      function mark() { [].forEach.call(document.querySelectorAll("#rows tr[data-item], .fb-alt [data-item]"), function (r) { r.classList.toggle("fb-on", r.dataset.item === sel); }); }
      main.addEventListener("click", function (e) { var r = e.target.closest("#rows tr[data-item]"); if (!r || !desk.matches || e.target.closest(".star")) return; e.stopPropagation(); e.preventDefault(); choose(r.dataset.item); }, true);
      main.addEventListener("keydown", function (e) { var r = e.target.closest && e.target.closest("#rows tr[data-item]"); if (!r || !desk.matches || e.key !== "Enter") return; e.stopPropagation(); e.preventDefault(); choose(r.dataset.item); }, true);
      new MutationObserver(mark).observe($("rows"), { childList: true });
      function chart(i) {
        var a = (i.daily || []).filter(function (x) { return x[1] > 0; }); if (a.length < 3) return el("p", "fr-none", "Not enough sales days for a chart yet.");
        var W = 340, Hh = 112, L = 4, T0 = 16, B = 24, xs = a.map(function (x) { return x[0]; }), ys = a.map(function (x) { return x[1]; }), lo = Math.min.apply(0, ys), hi = Math.max.apply(0, ys), x = function (t) { return L + (t - xs[0]) / (xs[xs.length - 1] - xs[0]) * (W - 2 * L - 4); }, y = function (v) { return T0 + (hi === lo ? .5 : (hi - v) / (hi - lo)) * (Hh - T0 - B); };
        var pts = a.map(function (p) { return x(p[0]).toFixed(1) + "," + y(p[1]).toFixed(1); }), S = '<svg viewBox="0 0 ' + W + " " + Hh + '" role="img" aria-label="Typical price per day, from ' + meso(ys[0]) + " to " + meso(ys[ys.length - 1]) + '"><path class="ar" d="M' + pts.join("L") + "L" + x(xs[xs.length - 1]) + "," + (Hh - B) + "L" + L + "," + (Hh - B) + 'Z"/><polyline points="' + pts.join(" ") + '"/><circle r="4" cx="' + x(xs[xs.length - 1]) + '" cy="' + y(ys[ys.length - 1]) + '"/>';
        var hiI = ys.indexOf(hi), loI = ys.indexOf(lo), anc = function (k) { return k < 1 ? "start" : k > ys.length - 2 ? "end" : "middle"; };
        S += '<text x="' + x(xs[hiI]) + '" y="' + (y(hi) - 6) + '" text-anchor="' + anc(hiI) + '">' + meso(hi) + "</text>"; if (lo !== hi) S += '<text x="' + x(xs[loI]) + '" y="' + (y(lo) + 14) + '" text-anchor="' + anc(loI) + '">' + meso(lo) + "</text>";
        var w = el("div", "fb-ch"); w.innerHTML = S + "</svg>"; var f = el("div", "fb-cd"); f.appendChild(el("span", null, Math.max(1, Math.round((Date.now() - xs[0]) / DAY)) + " days ago")); f.appendChild(el("span", null, "daily middle, shops and sales")); f.appendChild(el("span", null, "today")); w.appendChild(f); return w;
      }
      function drawPane() {
        var d = D(), i = d && d.byName[sel]; if (!i) return; pane.textContent = "";
        var h = el("div", "fb-h"); h.appendChild(icon(i.item, 2)); var t = el("div"); t.appendChild(name(i.item)); t.lastChild.setAttribute("role", "heading"); t.lastChild.setAttribute("aria-level", "2"); t.appendChild(el("small", null, (i.cat === "Cash" ? "Cash Shop" : i.cat) + " · " + i.salesN + " sold in 7 days")); h.appendChild(t); pane.appendChild(h);
        var p = el("div", "fb-price"); p.appendChild(el("small", null, i.kind === "ask" ? "Asking price, no sales seen yet" : i.equip ? "Typical price, clean copy" : "Typical price")); var pr = el("div"); if (i.typ) pr.appendChild(money(i.typ)); pr.appendChild(chg(i.chg)); pr.appendChild(el("span", "fb-d", "vs yesterday")); p.appendChild(pr);
        if (i.lo && i.hi && i.hi > i.lo) { var rg = el("p", null, "Most sell for "); rg.appendChild(money(i.lo)); rg.appendChild(document.createTextNode(" to ")); rg.appendChild(money(i.hi)); p.appendChild(rg); } pane.appendChild(p); if (!i.equip) pane.appendChild(chart(i));
        var b = (i.buy || []).filter(function (l) { return !l.so && !l.b && l.u > 0; }).slice().sort(function (x, y) { return x.u - y.u; }); var known = b.filter(function (l) { return l.c && l.r; }); if (known.length > 2) b = known;
        if (i.equip) { var eq = el("div", "fb-eq"); eq.appendChild(el("p", null, "This is for a clean copy. Better stats cost more, and " + b.length + " copies are for sale.")); pane.appendChild(eq); }
        else { var s = el("div", "fb-shops"); s.appendChild(el("h3", null, "Cheapest for sale now")); b.slice(0, innerHeight > 1000 ? 7 : innerHeight > 860 ? 5 : 3).forEach(function (l) { var r = el("div", "fb-shop"); r.appendChild(money(l.u)); var x = el("div"); x.appendChild(el("b", null, place(l) || "Place not read")); x.appendChild(el("small", null, who(l) + " · seen " + ago(l.t))); r.appendChild(x); s.appendChild(r); }); if (!b.length) s.appendChild(el("p", "fr-none", "Nobody is selling one right now.")); pane.appendChild(s); }
        pane.appendChild(act(el("button", "fr-btn pri", i.equip ? "See prices by stats and shops" : "See all shops and sales"), function () { openItem(i.item); }));
      }
      setTab("vol"); var t0 = setInterval(function () { var r = document.querySelector("#rows tr[data-item]"); if (r && D() && D().snap) { clearInterval(t0); sel = r.dataset.item; mark(); drawPane(); } }, 200); setInterval(function () { if (sel) drawPane(); }, 30000);
    },
    c: function () {
      oneRow();
      var hd = heading(); list.insertBefore(hd, tools); if (!desk.matches) { hd.appendChild(sortSelect()); hd.appendChild(document.querySelector(".fwrap")); }
      if (desk.matches) {
        var side = el("aside", "fc-side"); side.setAttribute("aria-label", "Deals and sales"); main.appendChild(side); list.insertBefore(hs, list.firstChild);
        var bd = box("fc-deals", "Best deals now", "", "", null), all = act(el("button", "fr-link"), function () { navTo("deals"); }); bd.querySelector(".fr-h").appendChild(all); side.appendChild(bd); var bs = box("fc-sold", "Just sold", "", "", null); side.appendChild(bs);
        var draw = function () { var a = deals(); bd.list.textContent = ""; a.slice(0, 5).forEach(function (d) { bd.list.appendChild(dealRow(d)); }); all.textContent = "All " + a.length; all.setAttribute("aria-label", "All " + a.length + " deals"); bs.list.textContent = ""; soldRows(8).forEach(function (x) { rowKeys(x[0], function () { openItem(x[1].i); }); bs.list.appendChild(x[0]); }); }; draw(); setInterval(draw, 30000);
      } else {
        var strip = act(el("button", "fc-strip"), function () { navTo("deals"); }); list.insertBefore(strip, pv);
        var ds = function () { var a = deals(), d = a[0]; strip.textContent = ""; strip.hidden = !d; if (!d) return; strip.appendChild(icon(d.item)); var t = el("span", "fc-x"), l1 = el("span", "fc-1"), l2 = el("span", "fc-2"); l1.appendChild(el("small", null, "Best deal now")); l1.appendChild(el("span", "fc-all", "All " + a.length + " deals ›")); l2.appendChild(name(d.item)); l2.appendChild(money(d.p)); l2.appendChild(el("small", "good", Math.round(d.off * 100) + "% under")); t.appendChild(l1); t.appendChild(l2); strip.appendChild(t); }; ds(); setInterval(ds, 30000);
      }
    }
  };
  // until prices arrive: grey rows, and after eight seconds an honest message instead of "waiting for the first scan"
  var LD = el("div", "fr-load"); LD.setAttribute("role", "status"); LD.setAttribute("aria-label", "Loading prices"); for (var li = 0; li < 12; li++) LD.appendChild(el("i")); document.body.appendChild(LD);
  setTimeout(function () { if (R.classList.contains("fr-ready")) return; LD.textContent = ""; LD.className = "fr-load bad"; LD.removeAttribute("aria-label"); LD.appendChild(el("b", null, "Prices aren't loading right now")); LD.appendChild(el("p", null, "Your connection or our price server may be down. This page keeps trying.")); LD.appendChild(act(el("button", "fr-btn", "Try again"), function () { location.reload(); })); }, 8000);
  var go = setInterval(function () { if (!D() || !D().snap || !document.querySelector("#rows tr")) return; clearInterval(go); LD.remove(); R.classList.add("fr-ready"); build[V](); [].forEach.call(document.querySelectorAll("footer a"), function (a) { if (a.textContent.trim() === "Price board") a.textContent = "All prices"; }); kinds(); chaos(); if (window.FMFIT) FMFIT(); window.dispatchEvent(new Event("resize")); }, 50);
})();
