// Item prices index: search, category chips, sorting, and today's prices pulled live over the baked copy.
(function () {
  "use strict";
  var q = document.getElementById("q"), sort = document.getElementById("sort"), none = document.getElementById("none"), CAT = "", SHOW = 12, open = {}, KEPT = "";
  // the category and the lists opened with Show all stay with this visit of the page: coming back from an item finds them again
  try { var was0 = (history.state || {}).items; if (was0) { CAT = was0.cat || ""; (was0.open || []).forEach(function (c) { open[c] = 1; }); } } catch (e) {}
  var cats = [].slice.call(document.querySelectorAll(".cat")), chips = [].slice.call(document.querySelectorAll(".cc"));
  function trim0(x) { return x.indexOf(".") < 0 ? x : x.replace(/0+$/, "").replace(/\.$/, ""); }
  function meso(n) { n = +n || 0; if (n >= 999.5e6) return trim0((Math.round(n / 1e7) / 100).toFixed(2)) + "B"; if (n >= 999.5e3) return trim0((n >= 9.995e6 ? Math.round(n / 1e5) / 10 : Math.round(n / 1e4) / 100).toFixed(n >= 9.995e6 ? 1 : 2)) + "M"; if (n >= 1e4) return trim0((n >= 99.95e3 ? Math.round(n / 1e3) : Math.round(n / 100) / 10).toFixed(n >= 99.95e3 ? 0 : 1)) + "K"; return n >= 10 || n === Math.round(n) ? Math.round(n).toLocaleString("en-US") : trim0(n.toFixed(2)); }
  // chat shortcuts (GFA, WG, WLR), initials and scroll percents, like the board's search
  var ABBR = {}, STOP = { of: 1, the: 1, a: 1, "for": 1, scroll: 1 };
  fetch("/data/abbr.json?v=2").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j) { ABBR = j; if (q.value.trim()) draw(); } }).catch(function () {});
  function match(n, v) {
    if (!v) return true;
    var pct = "", q = v.replace(/(^|\s)(100|60|10|30|70)\s*%?(?=\s|$)/, function (m, a, p) { pct = p + "%"; return " "; }).replace(/\s+/g, " ").trim();
    if (pct && !q) return n.indexOf(pct) >= 0;
    if (pct && n.slice(-pct.length - 1) !== " " + pct) return false;
    var base = pct ? n.slice(0, -pct.length - 1) : n.replace(/ (100|60|10|30|70)%$/, ""), nq = q.replace(/[^a-z0-9]/g, "");
    if (ABBR[nq]) return ABBR[nq].toLowerCase() === base;
    var ini = base.split(/[^a-z0-9]+/).filter(function (w) { return w && !STOP[w]; }).map(function (w) { return w[0]; }).join("");
    if (nq.length >= 2 && ini === nq) return true;
    return q.split(" ").every(function (w) { return n.indexOf(w) >= 0; });
  }
  function key(a, k) { return k === "a" ? a.dataset.n : k === "p" ? -a.dataset.p : k === "m" ? -Math.abs(+a.dataset.m) : -a.dataset.v; }
  function kept() { return JSON.stringify([q.value.trim(), CAT, Object.keys(open)]); }
  function draw() {
    var v = q.value.trim().toLowerCase(), k = sort.value, shown = 0, words = v.split(/\s+/).filter(Boolean);
    // a search with nothing in the picked category looks in all of them, so a match elsewhere is never said not to exist
    var in1 = function (c) { return [].some.call(c.querySelectorAll(".it"), function (a) { return match(a.dataset.n, v); }); }, cat = CAT;
    if (v && CAT && !cats.some(function (c) { return c.dataset.c === CAT && in1(c); }) && cats.some(in1)) cat = "";
    chips.forEach(function (x) { x.classList.toggle("on", x.dataset.c === cat); x.setAttribute("aria-pressed", x.dataset.c === cat); });
    cats.forEach(function (c) {
      var box = c.querySelector(".its"), its = [].slice.call(box.children), more = c.querySelector(".more");
      // only what changes is touched: not every item on every key
      var was = its.slice(); its.sort(function (a, b) { var x = key(a, k), y = key(b, k); return x < y ? -1 : x > y ? 1 : 0; });
      if (its.some(function (a, i) { return a !== was[i]; })) { var all = document.createDocumentFragment(); its.forEach(function (a) { all.appendChild(a); }); box.appendChild(all); }
      var hits = its.filter(function (a) { return match(a.dataset.n, v); }), cap = v || open[c.dataset.c] || cat ? 1e9 : SHOW, on = 0;
      its.forEach(function (a) { var h = hits[on] !== a || on >= cap; if (hits[on] === a) on++; if (a.hidden !== h) a.hidden = h; });
      c.hidden = !hits.length || (cat && c.dataset.c !== cat); if (!c.hidden) shown += hits.length;
      more.hidden = hits.length <= cap; more.textContent = "Show all " + hits.length;
    });
    none.hidden = shown > 0; document.getElementById("board").href = "/" + (v ? "#q=" + encodeURIComponent(q.value.trim()) : "");
    // written only when it changed: prices that arrive while an item is open leave that item's address alone
    var keep = kept();
    if (keep !== KEPT) try { KEPT = keep; history.replaceState(Object.assign({}, history.state, { items: { cat: CAT, open: Object.keys(open) } }), "", v ? "#q=" + encodeURIComponent(q.value.trim()) : location.pathname); } catch (e) {}
  }
  cats.forEach(function (c) { c.querySelector(".more").addEventListener("click", function () { open[c.dataset.c] = 1; draw(); }); });
  chips.forEach(function (b) { b.addEventListener("click", function () { CAT = b.dataset.c; draw(); }); });
  q.addEventListener("input", draw); sort.addEventListener("change", draw);
  var m = /^#q=(.+)$/.exec(location.hash); if (m) q.value = decodeURIComponent(m[1]);
  KEPT = kept(); draw();
  // today's numbers: the page is rebuilt daily, the board updates every few minutes
  var DATA = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/", M5 = "?m=" + Math.floor(Date.now() / 3e5);
  fetch(DATA + "prices-windia.json" + M5).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) { if (!j || !j.rows) throw 0; return j; }).catch(function () { return fetch(DATA + "summary-public.json" + M5).then(function (r) { return r.ok ? r.json() : null; }); }).then(function (s) {
    if (!s || !s.rows) return; var by = {}; s.rows.forEach(function (r) { if (r && r.item) by[r.item] = r; });
    [].forEach.call(document.querySelectorAll(".it"), function (a) {
      var r = by[a.dataset.k]; if (!r || !r.typ) return; a.dataset.p = Math.round(r.typ); a.dataset.v = Math.round(r.vol || 0); a.querySelector(".pr").textContent = meso(r.typ);
      var mv = (r.mv || [])[0], e = a.querySelector(".mv"); a.dataset.m = typeof mv === "number" ? mv : 0;
      if (typeof mv === "number" && Math.abs(mv) >= 0.01) { e.className = "mv " + (mv > 0 ? "up" : "down"); e.textContent = (mv > 0 ? "▲" : "▼") + Math.abs(Math.round(mv * 100)) + "%"; } else { e.className = "mv"; e.textContent = ""; }
    });
    if (s.at) { var mins = Math.round((Date.now() - s.at) / 6e4); document.getElementById("upd").textContent = "updated " + (mins < 2 ? "just now" : mins < 90 ? mins + " min ago" : new Date(s.at).toLocaleString()); }
    draw();
  }).catch(function () {});
})();
