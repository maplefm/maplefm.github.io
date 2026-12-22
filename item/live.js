// Item pages are built once a day; this swaps in the board's current numbers when the page opens.
// Worlds (Nov 29 2026): the page shows the visitor's world, the one they picked on the board (fm-world, or ?w=).
// Each world's files follow one rule, so a new world needs only its name here and on the board: prices in
// summary-<world>-public.json (Windia: summary-public.json), records in records-<world>.json.
var FM_WORLDS = ["Windia", "Zenith"];
var FM_WORLD = (function () {
  try { var m = /[?&]w=([a-z]+)/i.exec(location.search), w = m ? m[1] : localStorage.getItem("fm-world") || ""; w = w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); return FM_WORLDS.indexOf(w) >= 0 ? w : "Windia"; } catch (e) { return "Windia"; }
})();
var FM_LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/";
function fmWorldFile(kind) { return FM_LIVE + (kind === "summary" ? (FM_WORLD === "Windia" ? "summary-public.json" : "summary-" + FM_WORLD.toLowerCase() + "-public.json") : kind + "-" + FM_WORLD.toLowerCase() + ".json"); }
(function () {
  var name = window.FM_ITEM; if (!name) return;
  function meso(n) {
    var f = function (x, d) { return x.toFixed(d).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""); };
    if (n >= 999.5e6) return f(Math.round(n * Math.pow(10, (2)) / 1e9) / Math.pow(10, (2)), 2) + "B";
    if (n >= 999.5e3) return f(Math.round(n * Math.pow(10, (n >= 9.995e6 ? 1 : 2)) / 1e6) / Math.pow(10, (n >= 9.995e6 ? 1 : 2)), n >= 9.995e6 ? 1 : 2) + "M";
    if (n >= 1e4) return f(Math.round(n * Math.pow(10, (n >= 99.95e3 ? 0 : 1)) / 1e3) / Math.pow(10, (n >= 99.95e3 ? 0 : 1)), n >= 99.95e3 ? 0 : 1) + "K";
    return n >= 10 ? Math.round(n).toLocaleString("en-US") : f(n, 2);
  }
  function full(n) { return n > 0 && n < 10 && Math.round(n) !== n ? meso(n) : Math.round(n || 0).toLocaleString("en-US"); }
  function set(id, v) { var e = document.getElementById(id); if (e && v) e.textContent = v; }
  var other = FM_WORLD !== "Windia";
  fetch(fmWorldFile("summary")).then(function (r) { return r.ok ? r.json() : null; }).then(function (s) {
    if (!s || !s.rows) return;
    var r = s.rows.filter(function (x) { return x && x.item === name; })[0];
    // another world with no price for this item yet: say so, and leave the page's Windia numbers labeled as Windia's
    if (!r || !r.typ) { if (other) set("upd", "No " + FM_WORLD + " price for this yet. The prices shown are Windia's."); return; }
    var rng = r.hi > r.lo && meso(r.lo) !== meso(r.hi) ? meso(r.lo) + " to " + meso(r.hi) : meso(r.typ), top = null;
    // the same headline as the live card and tools/itempages.py card_top: an equip whose typical is a clean copy's
    // leads with Clean at that typical; anything else with its plain typical (Dec 1 2026: the busiest grade led
    // before, so Crescent Polearm read 390K against a 15K clean card)
    if (r.equip && r.basis === "clean" && r.typ > 0) {
      var lo = r.lo || r.typ, hi = r.hi || r.typ; if (!(lo <= r.typ && r.typ <= hi)) lo = hi = r.typ;
      top = ["Clean", "sold", lo, hi, r.typ];
      rng = meso(lo) !== meso(hi) ? meso(lo) + " to " + meso(hi) : meso(r.typ);
    }
    var tv = r.typ;
    // a price the board isn't sure of (flagged, rough, a lead, under 3 sales) keeps its range and never shows one number
    var sure = !!top || (r.kind === "sale" && !r.check && r.conf !== "lead" && (r.salesN || 0) >= 3 && !(r.flags || []).some(function (f) { return /^Rough price/.test(f); }));
    set("rng", rng); if (sure) { set("typ", full(tv)); set("t2", meso(tv)); } set("sn", full(r.salesN)); set("ln", full(r.n));
    if (r.best) set("ba", meso(r.best));
    if (r.v2p && sure && !top) { set("la", meso(r.v2p[0])); set("gb", meso(r.v2p[1])); }
    set("upd", (other ? FM_WORLD + " prices, live" : "Live") + " as of " + new Date(s.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + "." + (other && /Price by grade|Typical price by day/.test(document.body.textContent) ? " The grade and daily tables are Windia's." : ""));
  }).catch(function () {});
})();
// A record sale (Nov 29 2026): the highest sale our scanners caught for this item, from the sales job's records file.
(function () {
  var name = window.FM_ITEM, big = document.querySelector(".big"); if (!name || !big) return;
  fetch(fmWorldFile("records")).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    var x = d && d[name]; if (!x || !(x.p > 0)) return;
    var f = function (n) { n = +n || 0; if (n > 0 && n < 10 && Math.round(n) !== n) return String(Math.round(n * 100) / 100); n = Math.round(n); var t = function (s) { return s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, ""); }; return n >= 999.5e6 ? t((Math.round(n * Math.pow(10, (2)) / 1e9) / Math.pow(10, (2))).toFixed(2)) + "B" : n >= 999.5e3 ? t((Math.round(n * Math.pow(10, (n >= 9.995e6 ? 1 : 2)) / 1e6) / Math.pow(10, (n >= 9.995e6 ? 1 : 2))).toFixed(n >= 9.995e6 ? 1 : 2)) + "M" : n >= 1e4 ? t((Math.round(n * Math.pow(10, (n >= 99.95e3 ? 0 : 1)) / 1e3) / Math.pow(10, (n >= 99.95e3 ? 0 : 1))).toFixed(n >= 99.95e3 ? 0 : 1)) + "K" : n.toLocaleString("en-US"); };
    var p = document.createElement("p"); p.className = "note rec";
    p.textContent = (FM_WORLD !== "Windia" ? FM_WORLD + " record sale: " : "Record sale: ") + f(x.p) + (x.q > 1 ? " each" : "") + " on " + new Date(x.t * 1000).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) + (x.by ? ", caught by " + x.by : "") + ".";
    big.parentNode.insertBefore(p, big.nextSibling);
  }).catch(function () {});
})();
// Watch this price: the same watchlist the board keeps (fm-watch in this browser, synced when signed in). The board
// shows it under ★ Watchlist. One tap here, no sign-in needed.
(function () {
  var name = window.FM_ITEM, wrap = document.querySelector(".ctaw"); if (!name || !wrap) return;
  var read = function (k) { try { return JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch (e) { return {}; } };
  var load = function () { return read("fm-watch"); };
  function sumOf(v) { var a = 5381, b = 52711; for (var i = 0; i < v.length; i++) { var c = v.charCodeAt(i); a = (a * 33) ^ c; b = (b * 31) ^ c; } return v.length + "." + (a >>> 0).toString(36) + "." + (b >>> 0).toString(36); }
  var b = document.createElement("button"); b.type = "button"; b.className = "watchbtn";
  var note = document.createElement("span"); note.className = "watchnote";
  var draw = function () { var on = !!load()[name]; b.textContent = on ? "★ Watching" : "☆ Watch this price"; b.setAttribute("aria-pressed", on); note.innerHTML = on ? 'Saved in this browser. Find it under ★ Watchlist on <a href="/">the price board</a>.' : ""; };
  b.addEventListener("click", function () {
    var w = load(); if (w[name]) delete w[name]; else w[name] = { t: Date.now() };
    // the board's own bookkeeping (assets/board.js, noteList): the list's sum, and what was taken off by hand
    var text = JSON.stringify(w), by = read("fm-lists-by"), gone = read("fm-gone"), off = gone["fm-watch"] || (gone["fm-watch"] = {});
    if (w[name]) delete off[name]; else off[name] = Math.floor(Date.now() / 864e5); by["fm-watch"] = [sumOf(text)];
    try { if (localStorage.getItem("fm-gone") != null || localStorage.getItem("fm-lists-by") != null) { localStorage.setItem("fm-gone", JSON.stringify(gone)); localStorage.setItem("fm-lists-by", JSON.stringify(by)); } localStorage.setItem("fm-watch", text); } catch (e) {}
    if (w[name]) try { navigator.sendBeacon("https://api.maplefm.gg/hit", new Blob([JSON.stringify({ p: "#watch:" + name.slice(0, 100), r: "", q: "" })], { type: "text/plain" })); } catch (e) {}
    draw();
  });
  wrap.appendChild(b); wrap.appendChild(note); draw();
})();
