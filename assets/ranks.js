// Scanner Ranks (/ranks/): who caught the most sales, the 12 ranks and what each one needs, and the visitor's own place.
// Everything comes from the ledger (data/ranks.json on the live branch, tools/ranks.py): sales, shops and rows per name
// and day. The header is the site's own (tools/nav.py). Names come from players: they are only ever set as text.
(function () {
  "use strict";
  // the same ranks as the price board and Discord (assets/board.js TIERS; tests/ranks-page.cjs compares them)
  var TIERS = [[100000, "Mythic", "#d13f8f"], [50000, "Titan", "#1fa3a3"], [25000, "Immortal", "#4b3ad1"], [10000, "Legend", "#c2447f"], [5000, "Monarch", "#8a5cf0"], [2500, "Royal", "#6d3fd1"], [1000, "Tycoon", "#2f62d6"], [400, "Broker", "#17935f"], [150, "Trader", "#c99512"], [50, "Merchant", "#7b8799"], [10, "Apprentice", "#a9703c"], [0, "Scout", "#a79fbd"]];
  var PERK = { Titan: "Unlocks Mega Deals", Broker: "Pay unlocks at 500 credits" };
  var RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/ranks.json", API = "https://api.maplefm.gg", DAY = 864e5, MIN = 6e4;
  var $ = function (id) { return document.getElementById(id); }, fmt = function (n) { return Number(n || 0).toLocaleString("en-US"); };
  var LED = null, ALL = { players: [], streams: [] }, KIND = location.hash === "#streams" ? "streams" : "players", MORE = 0, Q = "", OPEN = "", RANK = "", ACC, SUPP = Object.create(null), GOT = 0;     // names are keys here: "constructor" is a name like any other
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function add(p) { for (var k = 1; k < arguments.length; k++) if (arguments[k] != null) p.appendChild(typeof arguments[k] === "string" ? document.createTextNode(arguments[k]) : arguments[k]); return p; }
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function n(x, one, many) { return fmt(x) + " " + (x === 1 ? one : many); }
  function low(s) { return String(s == null ? "" : s).toLowerCase(); }
  function first() { return KIND === "players" ? (innerWidth > 1000 ? 12 : 10) : 12; }

  // ---------- the ledger
  function etDay(t) { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t)); }
  function dayName(d) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" }); }
  function tierAt(s) { for (var k = 0; k < TIERS.length; k++) if (s >= TIERS[k][0]) return k; return TIERS.length - 1; }
  function count(j) {
    var str = Object.create(null), wk = etDay(Date.now() - 7 * DAY), since = "", out = { players: [], streams: [] };
    (j.stream || []).forEach(function (x) { str[low(x)] = 1; });
    Object.keys(j.who).forEach(function (name) {
      var w = { name: name, sales: 0, shops: 0, days: 0, week: 0, last: "", world: Object.prototype.hasOwnProperty.call(j.world || {}, name) ? j.world[name] : "" }, d = j.who[name];
      Object.keys(d).forEach(function (day) { w.sales += d[day][0]; w.shops += d[day][1]; w.days++; if (day > wk) w.week += d[day][0]; if (day > w.last) w.last = day; if (!since || day < since) since = day; });
      w.stream = !!str[low(name)]; w.tier = tierAt(w.sales);
      if (w.stream) out.streams.push(w);
      else if (w.sales > 0 && !/^guest(-[0-9a-f]{4})?$/i.test(name)) out.players.push(w);     // a guest's scans have no character name yet
    });
    ["players", "streams"].forEach(function (k) { out[k].sort(function (a, b) { return b.sales - a.sales || b.shops - a.shops || (low(a.name) < low(b.name) ? -1 : 1); }).forEach(function (w, i) { w.rank = i + 1; }); });
    out.since = since; return out;
  }
  function ago(t) { var m = Math.max(0, Math.round((Date.now() - t) / MIN)); return m < 2 ? "just now" : m < 60 ? m + " minutes ago" : m < 2880 ? n(Math.round(m / 60), "hour", "hours") + " ago" : n(Math.round(m / 1440), "day", "days") + " ago"; }

  // ---------- pictures: a scanner's own character from classicrank.com, by the price board's rule (board.js photoPick): the
  // name in the world its scans come from, never a stream's, and none where that site's picture is known to be wrong
  var NOPIC = { maya: 1 }, PHOTOS = Object.create(null), WAIT = Object.create(null), ASK = [], TIMER = 0;
  try { Object.assign(PHOTOS, JSON.parse(get("fm-photos2") || "{}")); } catch (e) {}
  function pick(list, w) { var k = low(w.name), c = list.filter(function (c) { return c && c.photo && low(c.name) === k && (w.world === "both" || c.world === (w.world || "windia")); }); return c.length === 1 ? String(c[0].photo) : ""; }
  function flush() {
    TIMER = 0; var ws = ASK.splice(0, 20); if (!ws.length) return;
    fetch("https://classicrank.com/api/v1/characters?names=" + encodeURIComponent(ws.map(function (w) { return w.name; }).join(",")) + "&fields=world,name,photo").then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) {
      if (!j || !Array.isArray(j.data)) throw 0;
      ws.forEach(function (w) { var k = low(w.name); PHOTOS[k] = { u: pick(j.data, w), t: Date.now() }; (WAIT[k] || []).forEach(function (f) { f(PHOTOS[k].u); }); delete WAIT[k]; });
      try { localStorage.setItem("fm-photos2", JSON.stringify(PHOTOS)); } catch (e) {}
    }).catch(function () { ws.forEach(function (w) { delete WAIT[low(w.name)]; }); });      // no answer: the figure stays, asked again next time
    if (ASK.length) TIMER = setTimeout(flush, 2500);
  }
  function photo(w, f) {
    var k = low(w.name), c = PHOTOS[k]; if (w.stream || NOPIC[k] || !/^[A-Za-z0-9]{3,13}$/.test(w.name)) return;
    if (c && Date.now() - c.t < DAY) { if (c.u) f(c.u); return; }
    if (!WAIT[k]) { WAIT[k] = []; ASK.push(w); } WAIT[k].push(f); if (!TIMER) TIMER = setTimeout(flush, 200);
  }
  // no picture: a plain little figure of our own, or a screen for a stream
  var FIG = [["h", "M6 1h4v1H6zM4 2h8v1H4zM3 3h10v1H3zM2 4h12v1H2zM2 5h4v1H2zM7 5h3v1H7zM11 5h3v1H11zM2 6h2v1H2zM12 6h2v1H12zM2 7h1v1H2zM13 7h1v1H13zM2 8h1v1H2zM13 8h1v1H13z"], ["f", "M6 5h1v1H6zM10 5h1v1H10zM4 6h8v1H4zM3 7h2v1H3zM6 7h4v1H6zM11 7h2v1H11zM3 8h2v1H3zM6 8h4v1H6zM11 8h2v1H11zM3 9h10v1H3zM4 10h8v1H4zM3 13h1v1H3zM12 13h1v1H12z"], ["b", "M4 11h8v1H4zM3 12h10v1H3zM4 13h8v1H4zM4 14h8v1H4zM4 15h3v1H4zM9 15h3v1H9zM5 7h1v1H5zM10 7h1v1H10zM5 8h1v1H5zM10 8h1v1H10z"]], TV = [["h", "M1 3h14v9H1zM5 13h6v1H5z"]];
  function face(w, c) {
    var a = el("span", "pc" + (c ? " " + c : "")); a.setAttribute("aria-hidden", "true");
    a.innerHTML = '<svg viewBox="0 0 16 16" shape-rendering="crispEdges">' + (w.stream ? TV : FIG).map(function (p) { return '<path class="' + p[0] + '" d="' + p[1] + '"/>'; }).join("") + "</svg>";
    photo(w, function (u) { if (!/^https:\/\//.test(u)) return; var im = new Image(); im.alt = ""; im.width = im.height = 96; im.onload = function () { a.textContent = ""; a.appendChild(im); }; im.src = u; });
    return a;
  }
  function gem(k) { var s = el("span", "tg"), i = el("i"); i.style.background = TIERS[k][2]; return add(s, i, TIERS[k][1]); }
  function heart(w) { var s = SUPP[low(w.name)]; if (!s) return null; var h = el("span", "hrt", "♥"); h.setAttribute("role", "img"); h.title = "Supports Club FM on Ko-fi" + (s.tier ? ": " + s.tier + " tier" : "") + (s.lifetime ? " · lifetime supporter" : ""); h.setAttribute("aria-label", h.title); return h; }

  // ---------- your place: the character on the signed-in account, else the name picked with This Is Me. That name is one of the
  // settings the price board keeps in the account (board.js SYNC_KEYS), so it goes there with the next visit to the board
  function find(x) { x = low(x); return x ? ALL.players.concat(ALL.streams).filter(function (w) { return low(w.name) === x; })[0] || null : null; }
  var KNOWN = !!get("fm-sync-who") && !get("fm-signed-out");       // someone was signed in here: a place may still come
  // who you are, or are not: an empty name and not none, so that the board takes it out of the account too
  function iAm(name) { try { localStorage.setItem("fm-me", name); } catch (e) {} OPEN = ""; draw(); var y = $("you"); if (y.hidden) y = $("k-" + KIND); y.scrollIntoView({ block: "center" }); setTimeout(function () { y.focus({ preventScroll: true }); }, 100); }      // the pressed button is gone: the keyboard goes where the answer is
  function own() { return ACC ? find(ACC.ign) || ACC.twitch && (find(ACC.twitch.login) || find(ACC.twitch.name)) || null : null; }
  function mine() { return own() || find(get("fm-me")); }
  function left(w) { return w.tier ? [fmt(TIERS[w.tier - 1][0] - w.sales) + (TIERS[w.tier - 1][0] - w.sales === 1 ? " more sale" : " more sales"), " to " + TIERS[w.tier - 1][1] + "."] : ["Top rank reached.", ""]; }
  function you() {
    var box = $("you"), w = mine(); box.hidden = !w && KIND === "streams" && !(ACC === undefined && KNOWN);       // no place to show: the streams start higher
    if (ACC === undefined && !w) return;       // the account hasn't answered: the space stays, nothing jumps
    box.textContent = ""; box.className = "cd yo" + (w ? "" : " so");
    if (!w) {
      var t = el("div"), go = el("a", "go", ACC ? "Start Scanning" : "Sign In"); go.href = ACC ? "/contribute.html#setup" : API + "/login?back=earn";
      if (!ACC) go.addEventListener("click", function () { try { sessionStorage.setItem("fm-after", String(Date.now())); } catch (e) {} });
      add(t, el("h2", "", ACC ? "You're not on the list yet" : "Where are you?"), el("p", "m", ACC ? "Your first sale caught puts you here. Already on it? Press your name, then This Is Me." : "Sign in to see your place and what is left to your next rank.")); add(box, t, go); return;
    }
    var mid = el("div"), h = el("h2"), st = el("div", "steps"), p = el("p", "m"), l = left(w), side = el("div", "no");
    add(h, el("span", "nm", w.name), el("span", "me-t", "You"), gem(w.tier));
    st.setAttribute("role", "img"); st.setAttribute("aria-label", "Rank " + (12 - w.tier) + " of 12");
    for (var k = 11; k >= 0; k--) st.appendChild(el("i", (k >= w.tier ? "f" : "") + (TIERS[k][1] === "Titan" && !w.stream ? " t" : "")));
    add(p, el("b", "pn", "#" + fmt(w.rank) + " of " + fmt(ALL[w.stream ? "streams" : "players"].length) + ". "), el("b", "", l[0]), l[1] + (w.stream ? "" : w.sales >= 50000 ? own() ? " Mega Deals are unlocked." : " Titan unlocks Mega Deals." : " Mega Deals unlock at Titan, 50,000."));
    add(mid, h, st, p); add(side, el("b", "", "#" + fmt(w.rank)), el("span", "m", "of " + n(ALL[w.stream ? "streams" : "players"].length, w.stream ? "stream" : "player", w.stream ? "streams" : "players")));
    add(box, face(w), mid, side);
  }

  // ---------- the list
  function row(w, me) {
    var li = el("li"), on = OPEN === w.name, b = el("button", "r" + (w === me ? " me" : "") + (w.rank < 4 ? " top" : "")); b.type = "button"; b.setAttribute("aria-expanded", on); b.dataset.n = w.name;
    var po = el("span", "po"); if (w.rank === 1) { var im = new Image(); im.src = "/assets/superstar@4x.png"; im.alt = "1"; im.width = im.height = 30; po.appendChild(im); } else po.textContent = fmt(w.rank);
    var nm = el("span", "who"), top = el("span", "l1"), tot = el("span", "tot"), mid = el("span", "mid"); add(top, el("b", "", w.name), heart(w), w === me ? el("span", "sr", " (you)") : null); add(nm, top, gem(w.tier));
    add(tot, el("b", "", fmt(w.sales)), el("span", "sr", " sales")); if (w.week) { var up = el("small", "up", "+" + fmt(w.week)); up.appendChild(el("span", "wk", " in 7 days")); tot.appendChild(up); }
    add(b, po, face(w), add(mid, nm, tot)); li.appendChild(b);
    b.addEventListener("click", function () { OPEN = on ? "" : w.name; list(); var x = [].filter.call(document.querySelectorAll("#list .r"), function (e) { return e.dataset.n === w.name; })[0]; if (x) x.focus({ preventScroll: true }); });
    if (on) {
      var d = el("div", "det"), bs = el("div", "bs"), l = left(w), t = el("p"); add(t, el("b", "", l[0]), l[1]); d.appendChild(t);
      d.appendChild(el("p", "m", n(w.shops, "shop", "shops") + " visited on " + n(w.days, "day", "days") + ". Last scan " + dayName(w.last) + "." + (w.stream ? "" : w.world === "both" ? " Scans in both worlds." : " Scans in " + (w.world === "zenith" ? "Zenith" : "Windia") + ".")));
      if (w.stream && /^[A-Za-z0-9_]{3,25}$/.test(w.name)) { var tw = el("a", "bt", "Watch on Twitch"); tw.href = "https://www.twitch.tv/" + encodeURIComponent(w.name); tw.target = "_blank"; tw.rel = "noopener"; bs.appendChild(tw); }
      if (!own()) { var m = el("button", "bt", w === me ? "Not Me" : "This Is Me"); m.type = "button"; m.addEventListener("click", function () { iAm(w === me ? "" : w.name); }); bs.appendChild(m); }
      if (bs.firstChild) d.appendChild(bs);
      li.appendChild(d);
    }
    return li;
  }
  function list() {
    var all = ALL[KIND], me = mine(), f = first(), q = low(Q).trim(), hits = q ? all.filter(function (w) { return low(w.name).indexOf(q) > -1; }) : all, cap = q ? 30 : KIND === "players" && MORE ? all.length : f + MORE * 50, ul = $("list"), foot = $("foot");
    $("clear").hidden = !Q; $("find").hidden = !(KIND === "streams" || MORE || q);
    ul.textContent = ""; foot.textContent = "";
    var rows = hits.slice(0, cap); if (!q && me && all.indexOf(me) >= cap) rows.push(me);
    rows.forEach(function (w) { ul.appendChild(row(w, me)); });
    $("said").textContent = q ? n(hits.length, "name", "names") + " found" : "";
    if (!hits.length) foot.appendChild(el("p", "m", q ? "No " + (KIND === "streams" ? "stream" : "player") + " with that name has caught a sale yet." : "Nobody yet."));
    else if (q ? hits.length > cap : all.length > cap) {
      if (q) foot.appendChild(el("p", "m", "Showing " + cap + " of " + fmt(hits.length) + ". Type more of the name."));
      else { var b = el("button", "bt", KIND === "players" ? "Show All " + fmt(all.length) : "Show 50 More"); b.type = "button"; b.addEventListener("click", function () { var at = ul.children.length; MORE++; list(); var x = ul.children[Math.min(at, ul.children.length - 1)]; if (x) x.firstChild.focus({ preventScroll: true }); setTimeout(function () { $("said").textContent = "Showing " + fmt(ul.children.length) + " of " + fmt(all.length); }, 100); }); foot.appendChild(b); if (KIND === "streams") foot.appendChild(el("span", "m", fmt(Math.min(cap, all.length)) + " of " + fmt(all.length))); }
    }
    foot.hidden = !foot.firstChild;
  }
  // ---------- the 12 ranks: what each needs, who stands there. Press one to read all the names
  function ladder() {
    var box = $("ladder"), me = mine(); box.textContent = "";
    TIERS.forEach(function (t, k) {
      var on = ALL[KIND].filter(function (w) { return w.tier === k; }), li = el("li"), open = RANK === t[1], b = el(on.length ? "button" : "div", "k" + (me && me.stream === (KIND === "streams") && me.tier === k ? " me" : "") + (t[1] === "Titan" && KIND === "players" ? " gd" : "")), a = el("span"), fs = el("span", "fs");
      add(a, gem(k), el("small", "", t[0] ? fmt(t[0]) + " sales" : KIND === "players" ? "Your first sale" : "Start"), PERK[t[1]] && KIND === "players" ? el("em", "", PERK[t[1]]) : null);
      if (KIND === "players") on.slice(0, 3).forEach(function (w) { fs.appendChild(face(w)); });
      var c = el("span", "ct", fmt(on.length)); add(fs, c, el("span", "sr", on.length === 1 ? (KIND === "players" ? " player" : " stream") : " " + KIND)); add(b, a, fs); li.appendChild(b);
      if (on.length) {
        b.type = "button"; b.title = on.slice(0, 12).map(function (w) { return w.name; }).join(", ") + (on.length > 12 ? " and " + fmt(on.length - 12) + " more" : ""); b.setAttribute("aria-expanded", open);
        b.addEventListener("click", function () { RANK = open ? "" : t[1]; ladder(); $("ladder").children[k].firstChild.focus({ preventScroll: true }); });
        if (open) li.appendChild(el("p", "names", b.title));
      }
      box.appendChild(li);
    });
  }
  function kinds() { ["players", "streams"].forEach(function (k) { var b = $("k-" + k); b.setAttribute("aria-pressed", k === KIND); b.lastElementChild.textContent = LED ? fmt(ALL[k].length) : ""; }); }
  function draw() { if (!LED) return; kinds(); you(); list(); ladder(); when(); }
  function when() { if (LED) $("when").textContent = "Sales caught in both worlds since " + dayName(ALL.since) + ". Updated " + ago(Date.parse(LED.updated)) + "."; }
  function load() {
    GOT = Date.now();
    return fetch(RAW, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) {
      if (!j || !j.who || !Object.keys(j.who).length) throw 0;
      var same = LED && LED.updated === j.updated; LED = j; document.body.classList.remove("late"); if (same) { when(); return; }
      ALL = count(j); document.body.classList.remove("wait"); draw();
    }).catch(function () { if (!LED) document.body.classList.add("late"); });
  }
  ["players", "streams"].forEach(function (k) { $("k-" + k).addEventListener("click", function () { if (KIND === k) return; KIND = k; MORE = 0; Q = $("q").value = ""; OPEN = RANK = ""; try { history.replaceState(null, "", k === "streams" ? "#streams" : location.pathname + location.search); } catch (e) {} draw(); }); });
  $("q").addEventListener("input", function () { Q = this.value; OPEN = ""; list(); });
  $("clear").addEventListener("click", function () { Q = $("q").value = ""; list(); $("q").focus(); });
  $("find").addEventListener("submit", function (e) { e.preventDefault(); $("q").blur(); });
  $("again").addEventListener("click", function () { document.body.classList.remove("late"); load(); });
  window.fmWorldPick = function (w) { return w === "Windia" || w === "Zenith"; };     // the ranks count both worlds: the header's pick is kept, the page stays
  setInterval(function () { if (document.hidden) return; if (Date.now() - GOT > 5 * MIN) load(); else when(); }, MIN);
  document.addEventListener("visibilitychange", function () { if (!document.hidden && Date.now() - GOT > 5 * MIN) load(); });
  var wide = innerWidth > 1000; addEventListener("resize", function () { if (wide === innerWidth > 1000) return; wide = !wide; if (LED) list(); });
  kinds(); $("you").hidden = KIND === "streams" && !KNOWN && !get("fm-me"); load();
  fetch(API + "/me", { credentials: "include", cache: "no-store" }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (m) { ACC = m.signedIn && m.account ? m.account : null; }).catch(function () { ACC = null; }).then(draw);
  fetch(API + "/public/supporters").then(function (r) { return r.ok ? r.json() : []; }).then(function (l) { (l || []).forEach(function (x) { if (x && x.ign) SUPP[low(x.ign)] = x; }); if (LED) list(); }).catch(function () {});
})();
