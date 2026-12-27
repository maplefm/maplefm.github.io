// Rows that scroll sideways show it: a soft fade and an arrow on each side that has more. Tap or click an arrow to
// scroll, or swipe. Works for the menu, tab rows, chip rows and wide tables, including rows the page builds later.
(function () {
  var SEL = ".sitenav .sn-links,.playbar,.tabs,.chips,.seg,.tbox,.tbl,.scroll";
  function arrow(side, el) {
    var a = document.createElement("span");
    a.className = "hsb hs" + side; a.setAttribute("role", "button"); a.setAttribute("aria-label", side === "l" ? "Scroll left" : "Scroll right");
    var i = document.createElement("i"); i.textContent = side === "l" ? "‹" : "›"; a.appendChild(i);
    a.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); el.scrollBy({ left: (side === "l" ? -1 : 1) * Math.max(140, el.clientWidth * 0.7), behavior: "smooth" }); });
    // with a mouse, resting on an arrow slides the row that way until the pointer leaves (owner, Dec 3 2026)
    if (window.matchMedia && matchMedia("(hover: hover) and (pointer: fine)").matches) {
      var raf = 0, last = 0;
      var step = function (t) { var dt = last ? Math.min(48, t - last) : 16; last = t; el.scrollLeft += (side === "l" ? -1 : 1) * dt * 0.45; raf = requestAnimationFrame(step); };
      a.addEventListener("mouseenter", function () { if (!raf) { last = 0; raf = requestAnimationFrame(step); } });
      a.addEventListener("mouseleave", function () { cancelAnimationFrame(raf); raf = 0; });
    }
    return a;
  }
  function update(el) { show(el, el.scrollWidth - el.clientWidth, el.scrollLeft); }
  function show(el, max, x) {
    el.classList.toggle("hs-on", max > 4); if (max > 4 && !el.hasAttribute("tabindex")) { el.tabIndex = 0; el.__ht = 1; } else if (max <= 4 && el.__ht) { el.removeAttribute("tabindex"); el.__ht = 0; }   // the arrow keys can move it too; a row that fits is no stop
    el.classList.toggle("hs-l", max > 4 && x > 4);
    el.classList.toggle("hs-r", max > 4 && max - x > 4);
  }
  // the fade under an arrow takes the colour actually behind the row, so no text ever shows through around the arrow
  function solid(c) { var m = /rgba?\(([^)]+)\)/.exec(c || ""); if (!m) return c && c !== "transparent" ? c : null; var p = m[1].split(","); return p.length < 4 || +p[3] >= 0.85 ? "rgb(" + p.slice(0, 3).join(",") + ")" : null; }
  function bgOf(el) { for (var x = el; x && x.nodeType === 1; x = x.parentElement) { var c = solid(getComputedStyle(x).backgroundColor); if (c) return c; } return "#fff"; }
  // what a row needs is read for every row first and written after: a write between two reads made the browser work the
  // whole page's style and layout out again, once per row, each time the price list grew (Dec 22 2026)
  // a row that is hidden for a moment (the phone menu while an item is open) reports no display at all: keep what it was
  function look(el) {
    var cs = getComputedStyle(el), flex = el.__hs ? el.classList.contains("hsf") : /flex/.test(cs.display), head = !flex && el.querySelector("thead th, thead tr, thead");
    return { flex: flex, v: { "--hsbg": (head && solid(getComputedStyle(head).backgroundColor)) || bgOf(el), "--hspl": cs.paddingLeft, "--hspr": cs.paddingRight } };   // a sticky arrow stops at the row's padding; push it out to the real edge so no text peeks out beyond it
  }
  function setup(el, l) {
    var flex = l.flex; for (var k in l.v) if (el.style.getPropertyValue(k) !== l.v[k]) el.style.setProperty(k, l.v[k]);
    // the page may rebuild a row (new tabs, new chips): put the arrows back
    if (flex) {
      if (!el.querySelector(":scope > .hsl")) el.insertBefore(arrow("l", el), el.firstChild);
      if (el.lastElementChild && !el.lastElementChild.classList.contains("hsr")) { var old = el.querySelector(":scope > .hsr"); if (old) old.remove(); el.appendChild(arrow("r", el)); }
    } else if (!el.querySelector(":scope > .hsrail")) {
      var rail = document.createElement("div"); rail.className = "hsrail"; rail.appendChild(arrow("l", el)); rail.appendChild(arrow("r", el));
      el.insertBefore(rail, el.firstChild);
    }
    if (!el.__hs) {
      el.__hs = 1; el.classList.add(flex ? "hsf" : "hsk");
      // at most once a frame: reading the widths on every scroll event forced a layout each time (speed plan, Nov 28 2026)
      var q = 0; el.addEventListener("scroll", function () { if (!q) { q = 1; requestAnimationFrame(function () { q = 0; update(el); }); } }, { passive: true });
      if (window.ResizeObserver) new ResizeObserver(function () { if (!q) { q = 1; requestAnimationFrame(function () { q = 0; update(el); }); } }).observe(el);   // next frame: Safari reports a loop when the callback itself changes the layout
    }
  }
  var t = 0;
  function scan() {
    t = 0; var all = [].slice.call(document.querySelectorAll(SEL)), seen = all.map(look); all.forEach(function (el, i) { setup(el, seen[i]); });
    var size = all.map(function (el) { return [el.scrollWidth - el.clientWidth, el.scrollLeft]; }); all.forEach(function (el, i) { show(el, size[i][0], size[i][1]); });
  }
  function later() { if (!t) t = setTimeout(scan, 120); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scan); else scan();
  window.addEventListener("load", scan);
  window.addEventListener("resize", later);
  new MutationObserver(function (ms) {
    for (var i = 0; i < ms.length; i++) { var n = ms[i].target; if (n.nodeType === 1 && !(n.classList && (n.classList.contains("hsb") || n.classList.contains("hsrail")))) { later(); return; } }
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
// Search hints: an input with data-ph="long|shorter|short" shows the longest hint that fits its box, so a phone never cuts one off mid-word
(function () {
  var cx = document.createElement("canvas").getContext("2d");
  function fit() {
    var ins = document.querySelectorAll("input[data-ph]");
    for (var i = 0; i < ins.length; i++) {
      var q = ins[i]; if (!q.clientWidth) continue; var cs = getComputedStyle(q); cx.font = cs.font;
      var room = q.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - (q.type === "search" ? 24 : 6), opts = q.getAttribute("data-ph").split("|"), pick = opts[opts.length - 1];
      for (var k = 0; k < opts.length; k++) if (cx.measureText(opts[k]).width <= room) { pick = opts[k]; break; }
      if (q.placeholder !== pick) q.placeholder = pick;
    }
  }
  window.fitPh = fit;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fit); else fit();
  addEventListener("resize", fit); if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
})();
// On a phone zoomed far in, nav.css sets each row of a list with columns as lines under each other. Said here, it stays a table for screen readers
(function () {
  var q = window.matchMedia && matchMedia("(max-width: 300px)"), R = { TABLE: "table", TBODY: "rowgroup", TR: "row", TH: "columnheader", TD: "cell" };
  function say() { if (q.matches) [].forEach.call(document.querySelectorAll("main.zoomfit table.rows,main.zoomfit table.rows *"), function (e) { if (R[e.tagName] && !e.hasAttribute("role")) e.setAttribute("role", R[e.tagName]); }); }
  if (!q) return; if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", say); else say();
  if (q.addEventListener) q.addEventListener("change", say); addEventListener("load", say);
})();
