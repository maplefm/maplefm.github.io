// The header on every page but the price board (that one has its own, board.js): the Live sign, the worlds, the account and
// the menu. The markup is built by tools/nav.py, the looks are in nav.css (.sn-one).
(function () {
  "use strict";
  var n = document.querySelector(".sn-one"); if (!n) return;
  var API = "https://api.maplefm.gg", RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/", MIN = 6e4;
  function $(id) { return document.getElementById(id); }
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  // what this tab keeps for the next page, so that a visit doesn't ask the server the same on every one
  function had(k) { try { return JSON.parse(sessionStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function have(k, v) { try { if (v) sessionStorage.setItem(k, JSON.stringify(v)); else sessionStorage.removeItem(k); } catch (e) {} }

  // ---------- the world, by the same rule as every price on the page: the page's own, this visit's address, the saved pick
  var own = document.querySelector("[data-fmworld]"), meta = document.querySelector('meta[name="fm-world"]'), W = n.querySelectorAll("[data-hw]"), WORLD = "Windia";
  for (var k = 0; k < W.length; k++) if (W[k].getAttribute("aria-pressed") === "true") WORLD = W[k].dataset.hw;
  if (own && own.dataset.fmworld) WORLD = own.dataset.fmworld;
  function mark() { [].forEach.call(W, function (b) { var on = b.dataset.hw === WORLD; b.setAttribute("aria-pressed", on); b.setAttribute("aria-label", on ? WORLD + " prices, showing now" : "Show " + b.dataset.hw + " prices"); }); }
  mark();
  function go(w) {
    if (w === WORLD) return;
    try { localStorage.setItem("fm-world", w); } catch (e) {}
    var kept = (get("fm-world") || "").toLowerCase() === w.toLowerCase(), u = new URL(location.href);
    if (window.fmWorldPick && window.fmWorldPick(w)) { window.fmWorldShown(w); return; }              // the page changes its own prices in place
    if (/^\/(windia|zenith)\/$/.test(u.pathname)) { location.href = "/" + w.toLowerCase() + "/"; return; }
    if (own || meta) { location.href = "/" + (kept ? "" : "?w=" + w.toLowerCase() + "&picked=1"); return; } // a page about one world: the other one's prices are on the board
    u.searchParams.delete("w"); if (!kept) u.searchParams.set("w", w.toLowerCase());
    if (u.href === location.href) location.reload(); else { location.href = u.href; if (u.hash) location.reload(); }
  }
  window.fmWorldShown = function (w) { if (w !== WORLD) { WORLD = w; mark(); ask(); } };   // the page has its own switch and used it
  [].forEach.call(W, function (b) { b.addEventListener("click", function () { go(b.dataset.hw); }); });

  // ---------- Live: a shop scan of this world in the last 30 minutes, by the server's clock. Never a guess: without both it says so
  var sign = $("hdlive"), tip = $("hdtip"), scan = 0, skew = null, skewAt = 0, off = 0, seq = 0, asked = 0, turn = 0, failed = false, quiet = false;
  // How far this device's clock is off is asked once and handed on from page to page for half an hour, but only while nobody can have
  // set the clock: not on the page before (its clock and its stopwatch still agree) nor between the two (one follows the other at once)
  var born = performance.timeOrigin;   // read once: in Safari it follows the device's clock
  function drift() { return Date.now() - born - performance.now(); }
  function moved() { return skew != null && Math.abs(drift() - off) > 2000; }
  (function () {
    var o = had("fm-hs"), t = Date.now(); have("fm-hs", null);
    if (o && t >= o.end && t - o.end < 15000 && t - o.at < 30 * MIN) { skew = o.k; skewAt = o.at; off = drift(); }
  })();
  window.addEventListener("pagehide", function () { have("fm-hs", skew == null || moved() ? null : { at: skewAt, k: skew, end: Date.now() }); });
  function clock() { return skew == null ? 0 : Date.now() + skew; }
  function ago(ms) { var m = Math.max(0, Math.round(ms / MIN)); return m < 1 ? "just now" : m < 60 ? m + (m === 1 ? " minute ago" : " minutes ago") : m < 60 * 48 ? Math.round(m / 60) + (Math.round(m / 60) === 1 ? " hour ago" : " hours ago") : Math.round(m / 1440) + " days ago"; }
  // quiet: the server answered that no shop scan came in lately, and nothing says how old the newest is. That is Delayed, not Loading
  function show() {
    var now = clock(), s = !scan || !now ? quiet ? "late" : "wait" : now - scan < 30 * MIN ? "live" : "late", word = s === "live" ? "Live" : s === "late" ? "Delayed" : "Loading";
    var why = s === "late" && !(scan && now) ? "No new shop scan in " + WORLD + " in the last few minutes." : s === "wait" ? (failed ? "This page can't tell how old the newest shop scan is." : "Looking for the newest shop scan.") : (s === "late" ? "No new shop scans in the last 30 minutes. " : "") + "Newest shop scan in " + WORLD + ": " + ago(now - scan) + ".";
    if (sign.dataset.s !== s) sign.dataset.s = s; var t = sign.lastElementChild; if (t.textContent !== word) t.textContent = word;
    sign.title = why; if (!tip.hidden && tip.textContent !== why) tip.textContent = why;
    clearTimeout(turn); if (s === "live") turn = setTimeout(show, Math.max(50, scan + 30 * MIN - now + 20));
  }
  function json(u, o) { return fetch(u, o).then(function (r) { if (!r.ok) throw 0; return r.json(); }); }
  // the newest shop scan in the listings of the last minutes: what the board itself looks at. Asked only when the small file is old
  function fresh(w) {
    var o = had("fm-hf-" + w); if (o && Date.now() - o.at < 2 * MIN && Date.now() >= o.at) return Promise.resolve(o.t);
    return json(API + "/data/fast" + (w === "Windia" ? "" : "?world=" + w.toLowerCase()), { cache: "no-cache" }).then(function (j) {
      var t = 0, top = (+j.at || clock()) + 2 * MIN;
      (j.docs || []).forEach(function (d) { if (d && d.src === "watcher-shop") (d.rows || []).forEach(function (r) { var x = (+r.t || 0) * 1e3; if (r.s && r.i && !r.so && r.k !== "b" && (w === "Windia" ? !r.w : r.w === w) && r.i !== "Club FM test item" && x > t && x <= top) t = x; }); });
      have("fm-hf-" + w, { at: Date.now(), t: t }); return t;
    });
  }
  function ask() {
    var my = ++seq, w = WORLD; asked = Date.now(); scan = 0; failed = quiet = false;
    var t0 = Date.now(), time = null; if (moved()) skew = null;
    if (skew == null || t0 < skewAt || t0 - skewAt > 30 * MIN) time = json(API + "/data/sig", { cache: "no-store" }).then(function (j) { if (+j.at > 0) { skewAt = Date.now(); skew = +j.at - (t0 + skewAt) / 2; off = drift(); } }).catch(function () {});
    var file = json(RAW + "scan-" + w.toLowerCase() + ".json?m=" + Math.floor(Date.now() / 3e5)).then(function (j) { return +j.scan || 0; }).catch(function () { return 0; });
    Promise.all([time, file]).then(function (a) {
      if (my !== seq) return; var t = a[1], now = clock(); if (now && t > now + 2 * MIN) t = 0;
      if (t && now && now - t < 20 * MIN) return t;
      return fresh(w).then(function (f) { if (my === seq) quiet = !t && !f; return Math.max(t, f); }, function () { return t; });
    }).then(function (t) { if (my !== seq) return; scan = t || 0; failed = !scan || !clock(); show(); });
  }
  function again() { if (!document.hidden && (moved() || Math.abs(Date.now() - asked) > 5 * MIN)) ask(); else show(); }
  setInterval(function () { if (!document.hidden) again(); }, MIN);
  document.addEventListener("visibilitychange", again); window.addEventListener("pageshow", function (e) { if (e.persisted) again(); });
  function tell(on) { if (on === !tip.hidden) return; tip.hidden = !on; sign.setAttribute("aria-expanded", on); if (on) { tip.textContent = ""; show(); tip.textContent = sign.title; } }
  sign.addEventListener("click", function () { tell(tip.hidden); }); sign.addEventListener("blur", function () { tell(false); });
  document.addEventListener("click", function (e) { if (!e.target.closest || !e.target.closest(".hd-lw")) tell(false); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") tell(false); });
  show(); ask();

  // ---------- the account: the name, the Club mark, and Admin only when the server says so. The name is kept for this tab so that the
  // next page shows it at once, but the server is asked on every page: someone may have signed in, out or as someone else since.
  // A name from before the last sign-out is never shown. Only where nobody ever signed in, nor pressed Sign in, does "nobody" hold for ten minutes
  var me = $("hdme"), KEY = "fm-hd", shown = null, whoN = 0, whoAt = 0;
  // signing in brings people back to the page they were on, where the server knows it
  var back = { "/quests.html": "quests", "/market.html": "market", "/shop.html": "shop", "/scan/": "scan", "/contribute.html": "earn" }[location.pathname] || "home", LOGIN = API + "/login?back=" + back;
  me.href = LOGIN;
  function paint(a) {
    var said = JSON.stringify(a); if (said === shown) return; shown = said;   // the same as before: nothing moves
    var x = $("hdadm"); if (x) x.remove(); me.textContent = ""; var s = document.createElement("span"); s.textContent = a ? a.name : "Sign in"; if (!a) { var g = document.createElement("span"); g.className = "hd-long"; g.textContent = " with Discord"; s.appendChild(g); }
    if (a && a.avatar) { var im = new Image(); im.src = a.avatar; im.alt = ""; me.appendChild(im); } me.appendChild(s);
    me.href = a ? "/contribute.html#earn" : LOGIN; me.dataset.in = a ? 1 : ""; me.title = a ? "Signed in as " + a.name + ". Opens your account page." : "Sign in with Discord";
    if (a && a.club) { var c = document.createElement("em"); c.textContent = "Club"; me.appendChild(c); }
    if (a && a.admin) { x = document.createElement("a"); x.id = "hdadm"; x.className = "hd-adm"; x.href = "/admin/"; x.textContent = "Admin"; me.parentNode.insertBefore(x, me); }
  }
  function outs() { return (get("fm-out-at") || "") + "|" + (get("fm-signed-out") || ""); }   // changes with every sign-out, in this tab or another
  function known() { return !!(get("fm-in") || get("fm-sync-who") || get("fm-tok") || get("fm-out-at") || get("fm-signed-out") || had(KEY) || /^https:\/\/(discord\.com|api\.maplefm\.gg)\//.test(document.referrer)); }
  function keep(a) { have(KEY, a ? { at: Date.now(), a: a } : null); have("fm-hn", a ? null : { at: Date.now() }); }
  function kept() {
    var o = had(KEY);
    return o && o.a && !get("fm-signed-out") && !(+get("fm-out-at") >= o.at) ? o.a : null;
  }
  function who() {
    var my = ++whoN, told = outs(), no = had("fm-hn"); whoAt = Date.now();
    if (no && !known() && whoAt >= no.at && whoAt - no.at < 10 * MIN) return;
    fetch(API + "/me", { credentials: "include", cache: "no-store" }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (m) {
      if (my !== whoN) return; if (m.signedIn && told !== outs()) { who(); return; }   // signed out while this answer was on its way
      var a = m.signedIn && m.account ? { name: String(m.account.name || ""), club: m.account.club === true, admin: m.account.admin === true, avatar: m.account.avatar || "" } : null;
      // other open tabs hear of a sign-in through these two notes
      if (a) { if (get("fm-in") !== "2") put("fm-in", "2"); if (get("fm-signed-out")) try { localStorage.removeItem("fm-signed-out"); } catch (e) {} }
      paint(a); keep(a);
    }).catch(function () {});
  }
  if (kept()) paint(kept()); who();
  function gone() { if (!kept()) { have(KEY, null); paint(null); } who(); }
  // every way to sign in is a link: from the press on, this browser is asked about on every page
  ["click", "auxclick"].forEach(function (k) { document.addEventListener(k, function (e) { var l = e.target.closest && e.target.closest('a[href*="/login"]'); if (l && l.href.indexOf(API + "/login") === 0 && get("fm-in") !== "2") put("fm-in", "1"); }, true); });
  window.addEventListener("storage", function (e) { if (/^fm-(out-at|signed-out|in|sync-who)$/.test(e.key || "") || e.key === null) gone(); });
  window.addEventListener("pageshow", function (e) { if (e.persisted) gone(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden && Date.now() - whoAt > 5 * MIN) who(); });

  // ---------- computers: the row with the search tucks itself under the header while someone scrolls down, and comes back as soon
  // as they scroll up. The page growing or shrinking above them moves it too, by no more than it grew: that is no scrolling. A picture
  // that comes in further down while they scroll doesn't hide that they scrolled
  (function () {
    var r = document.querySelector(".hd-2"), root = document.documentElement, y = scrollY, h = 0; if (!r) return;
    function put(s) { if (r.dataset.s === s) return; r.dataset.s = s; root.style.setProperty("--hd2", s === "up" ? r.offsetHeight + "px" : "0px"); }
    function look() {
      var d = scrollY - y, H = root.scrollHeight;
      if (scrollY <= 12) put(""); else if (r.dataset.s && (H - h) * d > 0 && Math.abs(d) <= Math.abs(H - h) + 2) { h = H; y = scrollY; return; } else if (d < -6) put("up"); else if (d > 6 && !r.contains(document.activeElement)) put("down"); else return;
      h = H; y = scrollY;
    }
    r.addEventListener("focusin", function () { if (scrollY > 12) put("up"); });
    r.classList.add("hd-f"); look(); window.addEventListener("scroll", look, { passive: true });
  })();

  // ---------- the menu: the same list as More on a phone (navback.js)
  var menu = $("hdmenu"); menu.addEventListener("click", function (e) { e.stopPropagation(); if (window.FMMORE) window.FMMORE(menu); });
})();
