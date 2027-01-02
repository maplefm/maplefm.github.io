// Item pages are built once a day; this swaps in the board's current numbers when the page opens.
// Worlds (Nov 29 2026): the page shows the visitor's world, the one they picked on the board (fm-world, or ?w=).
// Each world's files follow one rule, so a new world needs only its name here and on the board: prices in
// prices-<world>.json (cut from summary-<world>-public.json, which is read instead when it is missing), records in
// records-<world>.json.
var FM_WORLDS = ["Windia", "Zenith"];
function fmWorldNow() {
  try { var m = /[?&]w=([a-z]+)/i.exec(location.search), w = m ? m[1] : localStorage.getItem("fm-world") || ""; w = w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); return FM_WORLDS.indexOf(w) >= 0 ? w : "Windia"; } catch (e) { return "Windia"; }
}
var FM_WORLD = fmWorldNow();
// the other world picked on the board since this page opened (Back to it, or another tab): the page starts over in it
(function () {
  var again = function () { if (fmWorldNow() !== FM_WORLD) location.reload(); };
  addEventListener("pageshow", function (e) { if (e.persisted) again(); });
  addEventListener("storage", function (e) { if (e.key === "fm-world") again(); });
})();
var FM_LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/";
function fmWorldFile(kind) { return FM_LIVE + (kind === "summary" ? (FM_WORLD === "Windia" ? "summary-public.json" : "summary-" + FM_WORLD.toLowerCase() + "-public.json") : kind + "-" + FM_WORLD.toLowerCase() + ".json"); }
(function () {
  var name = window.FM_ITEM; if (!name) return;
  function meso(n) {
    var f = function (x, d) { return x.toFixed(d).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""); };
    if (n >= 999.5e6) return f(Math.round(n / 1e7) / 100, 2) + "B";
    if (n >= 999.5e3) return f(n >= 9.995e6 ? Math.round(n / 1e5) / 10 : Math.round(n / 1e4) / 100, n >= 9.995e6 ? 1 : 2) + "M";
    if (n >= 1e4) return f(n >= 99.95e3 ? Math.round(n / 1e3) : Math.round(n / 100) / 10, n >= 99.95e3 ? 0 : 1) + "K";
    return n >= 10 ? Math.round(n).toLocaleString("en-US") : f(n, 2);
  }
  function full(n) { return n > 0 && n < 10 && Math.round(n) !== n ? meso(n) : Math.round(n || 0).toLocaleString("en-US"); }
  function rowsOf(kind) { return fetch(fmWorldFile(kind)).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) { if (!j || !j.rows) throw 0; return j; }); }
  function prices() { return rowsOf("prices").catch(function () { return rowsOf("summary"); }); }      // the small file, else the big one, of the same world
  // the sales beside the price: equipment counts its clean copies only, as tools/itempages.py seen_n
  function cleanOnly(r) { return !!r.equip && r.cleanN != null; }
  function set(id, v) { var e = document.getElementById(id); if (e && v) e.textContent = v; }
  if (FM_WORLD !== "Windia") { otherWorld(); return; }
  prices().then(function (s) {
    if (!s || !s.rows) return;
    var r = s.rows.filter(function (x) { return x && x.item === name; })[0];
    if (!r || !r.typ) return;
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
    set("rng", rng); if (sure) { set("typ", full(tv)); set("t2", meso(tv)); } set("sn", full(cleanOnly(r) ? r.cleanN : r.salesN)); var snl = document.getElementById("sn"); snl = snl && snl.previousElementSibling; if (snl) snl.textContent = cleanOnly(r) ? "Clean sales seen" : "Sales seen"; set("ln", full(r.n));
    if (r.best) set("ba", meso(r.best));
    if (r.v2p && sure && !top) advice(document.querySelector(".v2p"), r.v2p);
    set("upd", "Live as of " + stamp(s.at) + ".");
  }).catch(function () {});
  // List at, or the NPC when it pays as much or more (the third number)
  function advice(p, v) {
    if (!p) return;
    var la = document.createElement("b"), gb = document.createElement("b"); la.className = gb.className = "mz"; la.id = "la"; gb.id = "gb"; la.textContent = meso(v[2] || v[0]); gb.textContent = meso(v[1]);
    p.textContent = ""; [v[2] ? "Sell to an NPC for " : "List at ", la, " \u00b7 Good buy under ", gb].forEach(function (x) { p.appendChild(typeof x === "string" ? document.createTextNode(x) : x); });
  }
  function stamp(t) { return new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }

  // Another world (Dec 22 2026). The page is built from Windia's numbers. Every number that belongs to
  // Windia comes off first, before anything is fetched, and only this world's own numbers go in. What can't be had is said, never
  // filled in from Windia. What an NPC pays, drops, quests, crafting and base stats are the same in every world.
  // Runs before assets/pagetabs.js, so a phone gets no tab for a part that was taken off.
  function otherWorld() {
    var W = FM_WORLD, lay = document.querySelector(".lay-item"), head = lay && lay.querySelector("section.head"), upd = document.getElementById("upd");
    if (!head) return;
    var all = function (q, box) { return [].slice.call((box || head).querySelectorAll(q)); }, off = function (e) { if (e && e.parentNode) e.parentNode.removeChild(e); };
    var title = (head.querySelector("h1") || {}).textContent || name + " price", big = head.querySelector(".big"), sub = head.querySelector(".sub"), cta = head.querySelector("a.cta"), grid = head.querySelector(".grid");
    var note = all("p.note").filter(function (e) { return e.id !== "owl" && !/\b(v2p|rec)\b/.test(e.className); })[0], how = note && note.querySelector('a[href^="/how-it-works"]');
    document.title = title + " in " + W + " · Club FM";
    if (sub) sub.textContent = sub.textContent.replace("· Windia ·", "· " + W + " ·");
    if (cta) cta.setAttribute("href", "/?w=" + W.toLowerCase() + "#item=" + encodeURIComponent(name));
    all(".ans, .v2p").forEach(off);
    // the bullets are Windia's prices and sales; the one that says where it drops stays
    all(".sum li").forEach(function (e) { if (!/^(Drops from|Best measured drop)/.test(e.textContent)) off(e); });
    all(".sum").forEach(function (e) { if (!e.children.length) off(e); });
    ["t2", "sn", "ln", "ba"].forEach(function (id) { var e = document.getElementById(id); if (e) off(e.parentNode); });
    all('section[data-tab="Zenith"], section[data-tab="Stacks"], section[data-tab="History"], section[data-tab="Grades"]', lay).forEach(off);
    all(".faq h3", lay).forEach(function (e) { if (/^How much is /.test(e.textContent)) { off(e.nextElementSibling); off(e); } });
    all(".faq", lay).forEach(function (e) { if (!e.querySelector("h3")) off(e); });
    all(".rel a", lay).forEach(function (e) { var z = e.querySelector(".mz"); if (z) z.remove(); var t = e.lastChild, i = t && t.nodeType === 3 ? t.data.lastIndexOf(" · ") : -1; if (i > 0) t.data = t.data.slice(0, i); });
    all('section[data-tab="More"] h2', lay).forEach(function (e) { e.textContent = e.textContent.replace(/ prices$/, " items"); });
    all(".col", lay).forEach(function (e) { if (!e.children.length) off(e); });
    lay.className = lay.className.replace(/\bn\d\b/, "n" + lay.querySelectorAll(".col").length);
    function span(id, v) { var e = document.createElement("span"); e.className = "mz"; e.id = id; e.textContent = v; return e; }
    function put(e, parts) { e.textContent = ""; parts.forEach(function (x) { e.appendChild(typeof x === "string" ? document.createTextNode(x) : x); }); }
    function say(top, text, foot) { if (big) put(big, [top]); if (note) put(note, [text]); if (upd) { upd.textContent = foot ? foot + " " : ""; var a = document.createElement("a"); a.href = "?w=windia"; a.setAttribute("data-nocard", ""); a.textContent = "See Windia's price"; upd.appendChild(a); } gridDone(); }
    function gridDone() { if (grid) grid.style.display = grid.children.length ? "" : "none"; }
    function cell(label, v, id, before) { var d = document.createElement("div"), s = document.createElement("span"), b = document.createElement("b"); s.textContent = label; b.id = id; if (/^\d.*[\dKMB]$|^\d$/.test(v) && id !== "sn" && id !== "ln") b.className = "mz"; b.textContent = v; d.appendChild(s); d.appendChild(b); grid.insertBefore(d, before); }
    say("…", "Loading " + W + "'s price.");
    // Windia's numbers are off: the page can be seen (tools/itempages.py OTHER_WORLD hid it until here)
    off(document.getElementById("owl")); document.documentElement.classList.remove("fm-ow");
    prices().then(function (s) {
      if (!s || !s.rows || (s.world && s.world !== W)) throw 0;
      var r = s.rows.filter(function (x) { return x && x.item === name; })[0], live = W + " prices, live as of " + stamp(s.at) + ".";
      if (!r || !r.typ) { say("No " + W + " price yet", "It fills in as players scan " + W + ".", live); return; }
      // the same rules as tools/itempages.py: card_top, firm and asked
      var clean = !!(r.equip && r.basis === "clean"), lo = r.lo || r.typ, hi = r.hi || r.typ, flags = r.flags || [];
      if (clean && !(lo <= r.typ && r.typ <= hi)) lo = hi = r.typ;
      var sure = clean || (r.kind === "sale" && !r.check && r.conf !== "lead" && (r.salesN || 0) >= 3 && !flags.some(function (f) { return /^Rough price/.test(f); }));
      var v2 = sure && !clean && r.v2p && r.v2p[0] && r.v2p[1] ? r.v2p : null, label = clean ? "Typical clean" : v2 ? "Sells for" : "Typical";
      var asks = r.kind !== "sale" || /^(asknow|ask|asks)$/.test(r.basis || ""), conf = { verified: "Verified", watched: "Watched", lead: "Lead" }[r.conf];
      say(span("rng", hi > lo && meso(lo) !== meso(hi) ? meso(lo) + " to " + meso(hi) : meso(r.typ)), "", live);
      if (clean && big) { var sm = document.createElement("small"); sm.textContent = "Clean"; big.appendChild(sm); }
      if (note) put(note, (sure ? [label + " ", span("typ", full(r.typ)), (asks && !clean ? ", from asking prices" : "") + (conf ? " · " + conf : "")] : ["No sure typical yet, the range is what was seen"]).concat(how ? [" · ", how] : []));
      if (v2 && note) { var p = document.createElement("p"); p.className = "note v2p"; advice(p, v2); note.parentNode.insertBefore(p, note.nextSibling); }
      if (grid) {
        var first = grid.firstElementChild;
        cell(clean ? "Typical, clean" : label, sure ? meso(r.typ) : "not sure yet", "t2", first); cell(cleanOnly(r) ? "Clean sales seen" : "Sales seen", full(cleanOnly(r) ? r.cleanN : r.salesN), "sn", first); cell("Listings seen", full(r.n), "ln", first);
        if (r.best) cell("Cheapest ask now", meso(r.best), "ba", first);
        gridDone();
      }
    }).catch(function () { say(W + "'s price didn't load", "Reload the page to try again, or open the live card."); });
  }
})();
// A record sale (Nov 29 2026): the highest sale our scanners caught for this item, from the sales job's records file.
(function () {
  var name = window.FM_ITEM, big = document.querySelector(".big"); if (!name || !big) return;
  fetch(fmWorldFile("records")).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    var x = d && d[name]; if (!x || !(x.p > 0)) return;
    var f = function (n) { n = +n || 0; if (n > 0 && n < 10 && Math.round(n) !== n) return String(Math.round(n * 100) / 100); n = Math.round(n); var t = function (s) { return s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, ""); }; return n >= 999.5e6 ? t((Math.round(n / 1e7) / 100).toFixed(2)) + "B" : n >= 999.5e3 ? t((n >= 9.995e6 ? Math.round(n / 1e5) / 10 : Math.round(n / 1e4) / 100).toFixed(n >= 9.995e6 ? 1 : 2)) + "M" : n >= 1e4 ? t((n >= 99.95e3 ? Math.round(n / 1e3) : Math.round(n / 100) / 10).toFixed(n >= 99.95e3 ? 0 : 1)) + "K" : n.toLocaleString("en-US"); };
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
