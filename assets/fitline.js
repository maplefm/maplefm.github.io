// Names stay on one line (owner, Dec 3 2026). In a list table the name column doesn't wrap. When the table would be
// wider than its box, all its names shrink together, a half pixel at a time, down to 80% of their size but never under 12 px, so the rows
// still match. Only a name that won't fit even then goes to a second line. Names are never cut short.
(function () {
  function over(t, W) { return t.scrollWidth > W + 1; }
  function fitTable(t) {
    var P = t.parentElement, ps = getComputedStyle(P), W = P.clientWidth - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight), cells = [].slice.call(t.querySelectorAll("tr > td:first-child"));
    if (!cells.length) return;
    cells.forEach(function (td) { td.style.fontSize = ""; td.style.whiteSpace = ""; });
    t.classList.remove("one"); var h0 = t.offsetHeight;
    t.classList.add("one");
    if (!over(t, W) && t.offsetHeight <= h0 + 2) return;
    var base = parseFloat(getComputedStyle(cells[0]).fontSize), s = base, min = Math.min(base, Math.max(12, base * 0.8));   // never under 12 px
    while (over(t, W) && s - 0.5 >= min) { s -= 0.5; cells.forEach(function (td) { td.style.fontSize = s + "px"; }); }
    for (var n = 0; n < cells.length && over(t, W); n++) {        // still too wide: the longest names wrap, one by one
      var wide = null, ww = -1;
      cells.forEach(function (td) { if (td.style.whiteSpace !== "normal" && td.scrollWidth > ww) { ww = td.scrollWidth; wide = td; } });
      if (!wide) break; wide.style.whiteSpace = "normal";
    }
    // still too wide, or the other columns got squeezed onto more lines than before: put the table back the way it was
    if (over(t, W) || t.offsetHeight > h0 + 2) { t.classList.remove("one"); cells.forEach(function (td) { td.style.fontSize = ""; td.style.whiteSpace = ""; }); }
  }
  function fit() { [].forEach.call(document.querySelectorAll("main table.rows"), function (t) { if (!t.parentElement || !t.parentElement.clientWidth) return; t.classList.add("fitting"); fitTable(t); t.classList.remove("fitting"); }); }   // "fitting": Safari's tap area over the row is not part of a name's width (item/world.css)
  fit();
  var tm, w = window.innerWidth;
  window.addEventListener("resize", function () { if (window.innerWidth === w) return; w = window.innerWidth; clearTimeout(tm); tm = setTimeout(fit, 120); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  window.addEventListener("load", fit);                                          // pictures that arrive late change widths
  // a tab that was hidden has no width until it opens: fit again after a tap
  document.addEventListener("click", function () { setTimeout(fit, 0); });
})();
