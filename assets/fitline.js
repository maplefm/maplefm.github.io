// Names stay on one line (owner, Dec 3 2026). In a list table the name column doesn't wrap. When the table would be
// wider than its box, all its names shrink together, a half pixel at a time, down to 80% of their size but never under 12 px, so the rows
// still match. Only a name that won't fit even then goes to a second line. Names are never cut short.
//
// Measuring a table makes the browser lay it out again. This used to measure after every single name, table by table,
// and once more for the whole page after every tap, which
// held long quest and crafting pages up (Dec 22 2026). Now every table takes a step together (all the changes, then all the measuring), the number of names
// to wrap is worked out and then checked, and a table nobody touched is not fitted twice. The outcome is the same to the letter:
// tests/fitline-same.cjs holds it to the old way.
(function () {
  function put(cells, k, v) { for (var i = 0; i < cells.length; i++) if (cells[i].style[k] !== v) cells[i].style[k] = v; }
  function over(j) { return j.t.scrollWidth > j.W + 1; }
  function plain(j) { j.t.classList.remove("one"); put(j.cells, "fontSize", ""); put(j.cells, "whiteSpace", ""); }
  function size(j) { put(j.cells, "fontSize", j.s - j.n * 0.5 + "px"); }
  function wrap(j) { for (var i = 0; i < j.cells.length; i++) { var v = i < j.n ? "normal" : ""; if (j.cells[i].style.whiteSpace !== v) j.cells[i].style.whiteSpace = v; } }
  // the smallest n that fits, by halving: lo is known to be too wide, hi known to fit. Leaves each table at its hi
  function halve(live, set) {
    for (var open = live; (open = open.filter(function (j) { return j.hi - j.lo > 1; })).length;) {
      open.forEach(function (j) { j.n = (j.lo + j.hi) >> 1; set(j); });
      open.forEach(function (j) { if (over(j)) j.lo = j.n; else j.hi = j.n; });
    }
    live.forEach(function (j) { if (j.n !== j.hi) { j.n = j.hi; set(j); } });
  }
  // how many names have to wrap, from the width of each name on its own: nearly always right, and checked either way
  function guess(j) {
    var r = document.createRange(), ws = j.cells.map(function (td) { r.selectNodeContents(td); return r.getBoundingClientRect().width; });
    var room = Math.max.apply(null, ws) - (j.t.scrollWidth - j.W - 1), n = ws.length; while (n > 1 && ws[n - 1] <= room) n--;
    j.lo = 0; j.hi = ws.length + 1; j.n = n;
  }
  // names of unequal width (a cell across two columns, a folded row): the widest wraps first, one by one
  function oneByOne(j) {
    for (var n = 0; n < j.cells.length && over(j); n++) {
      var wide = null, ww = -1;
      j.cells.forEach(function (td) { if (td.style.whiteSpace !== "normal" && td.scrollWidth > ww) { ww = td.scrollWidth; wide = td; } });
      if (!wide) break; wide.style.whiteSpace = "normal";
    }
  }
  // "fitting": in Safari the tap area over a row is not part of a name's width, and measuring with it takes many seconds on
  // a long list (item/world.css). Off before the first measuring, back on at the end whatever happens
  function fitAll(tables) {
    tables.forEach(function (t) { t.classList.add("fitting"); });
    try { fitThem(tables); } finally { tables.forEach(function (t) { t.classList.remove("fitting"); }); }
  }
  function fitThem(tables) {
    var jobs = [], live;
    tables.forEach(function (t) {
      var P = t.parentElement, ps = getComputedStyle(P), j = { t: t, W: P.clientWidth - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight), cells: [].slice.call(t.querySelectorAll("tr > td:first-child")) };
      if (j.cells.length) jobs.push(j);
    });
    if (!jobs.length) return;
    jobs.forEach(function (j) { if (j.t.parentElement.style.overflowX) j.t.parentElement.style.overflowX = ""; });
    jobs.forEach(plain);
    jobs.forEach(function (j) { j.h0 = j.t.offsetHeight; });
    jobs.forEach(function (j) { j.t.classList.add("one"); });
    jobs = jobs.filter(function (j) { j.over = over(j); return j.over || j.t.offsetHeight > j.h0 + 2; });
    jobs.forEach(function (j) { j.s = parseFloat(getComputedStyle(j.cells[0]).fontSize); j.min = Math.min(j.s, Math.max(12, j.s * 0.8)); });
    // smaller names, in half pixels: the smallest size first, since a table that is too wide even then needs no other
    // size tried; otherwise the largest one that fits. lo is a step known to be too wide, hi one that fits
    live = jobs.filter(function (j) { j.lo = 0; j.hi = Math.floor((j.s - j.min) / 0.5 + 1e-6); j.n = j.hi; return j.over && j.hi > 0; });
    live.forEach(size);
    live = live.filter(function (j) { return !(j.over = over(j)); });
    halve(live, size);
    // still too wide: names wrap from the top until the table fits
    live = jobs.filter(function (j) { return j.over; });
    live.forEach(function (j) { var w = j.cells[0].scrollWidth; j.even = j.cells.every(function (td) { return td.scrollWidth === w; }); if (j.even) guess(j); });
    live.filter(function (j) { return !j.even; }).forEach(oneByOne);
    live = live.filter(function (j) { return j.even; });
    live.forEach(wrap);
    live.forEach(function (j) { if (over(j)) { j.lo = j.n; j.n = j.cells.length; } else { j.hi = j.n; j.n = Math.max(1, j.n - 1); } });
    live = live.filter(function (j) { return j.hi - j.lo > 1 || j.hi > j.cells.length && j.lo < j.cells.length; });
    live.forEach(wrap);
    live.forEach(function (j) { if (over(j)) j.lo = j.n; else j.hi = j.n; });
    halve(live.filter(function (j) { return j.hi <= j.cells.length; }), wrap);     // the rest: every name wrapped and still too wide
    // still too wide, or the other columns got squeezed onto more lines than before: put the table back the way it was
    jobs.filter(function (j) { return over(j) || j.t.offsetHeight > j.h0 + 2; }).forEach(plain);
    // with very large text even that is wider than its box: the box scrolls, the page doesn't
    jobs.filter(over).forEach(function (j) { j.t.parentElement.style.overflowX = "auto"; });
  }

  // a table is fitted again only when its box changed width, or something in it did (rows added or folded, a new price,
  // a picture arriving). `seen` holds the widths each one was last fitted at
  var seen = window.WeakMap ? new WeakMap() : null, mo = null;
  function touched(n) { var e = n && (n.nodeType === 1 ? n : n.parentElement), t = e && e.closest && e.closest("table.rows"); if (t && seen) seen.delete(t); }
  if (seen && window.MutationObserver) mo = new MutationObserver(function (ms) { ms.forEach(function (m) { if (m.attributeName !== "class" || !m.target.matches("table.rows")) touched(m.target); }); });
  // the room its pictures take up: one that arrives late, or not at all, changes it
  function pics(t) { return [].map.call(t.querySelectorAll("img"), function (i) { return i.offsetWidth + "x" + i.offsetHeight; }).join(); }
  function fit(all) {
    var todo = [].filter.call(document.querySelectorAll("main table.rows"), function (t) {
      var w = t.parentElement ? t.parentElement.clientWidth : 0; if (!w) return false;
      if (all !== true && mo && seen.get(t) === w + "|" + pics(t)) return false;
      if (mo) { if (!seen.has(t)) mo.observe(t, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "hidden", "open"] }); }
      return true;
    });
    if (!todo.length) return;
    fitAll(todo);
    if (mo) todo.forEach(function (t) { seen.set(t, t.parentElement.clientWidth + "|" + pics(t)); });
  }
  function again() { fit(true); }
  again();
  var tm, w = window.innerWidth;
  window.addEventListener("resize", function () { if (window.innerWidth === w) return; w = window.innerWidth; clearTimeout(tm); tm = setTimeout(again, 120); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { fit(document.fonts.size > 0); });
  window.addEventListener("load", fit);                                          // pictures that arrive late change widths
  // a tab that was hidden has no width until it opens: fit again after a tap
  document.addEventListener("click", function () { setTimeout(fit, 0); });
})();
