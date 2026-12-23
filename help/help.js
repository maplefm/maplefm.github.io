// Help search: filters the rows on this page as you type. No network call.
// Small words ("is", "my") are ignored for finding rows, and one wrong letter in a longer word still matches ("twich").
// The menu has no search box on this page, so this box also searches the site: a "Search the site for …" link
// follows the results, and Enter opens the site search with the words when no help row matches.
// Rows whose title holds the words come first, their group moves to the top, and the row Enter opens is marked.
// ?q=word opens the page already searched, and the address follows the box without adding Back steps.
(function () {
  var q = document.getElementById("hq"), none = document.getElementById("none"), nq = document.getElementById("nq");
  var rows = [].slice.call(document.querySelectorAll(".hg li")), BEST = null;
  var box = document.getElementById("groups"), groups = [].slice.call(box.children), count = document.getElementById("hcount");
  var home = rows.map(function (li) { return li.parentNode; });
  var hpl = document.getElementById("hpl");   // this page has no menu search: the same box also searches the rest of the site
  // the site's own search (assets/sitesearch.js: items with prices, quests, maps, monsters) opens with the words in it;
  // without that script the link still goes to the price list's search
  hpl.addEventListener("click", function (e) { if (typeof window.fmSiteSearch === "function") { e.preventDefault(); window.fmSiteSearch(q.value.trim()); } });
  // the word "Clear" at the end of the box is the site's shared one (assets/nav.css .fmclr, emptied by assets/sitesearch.js); emptied here too, so it works even if that script didn't load
  q.parentNode.querySelector(".fmclr").addEventListener("click", function () { q.value = ""; run(true); q.focus(); });
  var SMALL = /^(a|an|the|is|it|its|i|im|my|me|do|does|did|to|of|for|on|in|at|can|what|whats|when|where|why|how|get|got|you|your|are|be|and|or|this|that|with|about)$/;
  var toks = rows.map(function (li) { return li.getAttribute("data-k").split(/[^a-z0-9!/-]+/).filter(Boolean); });
  function norm(s) { return (s || "").toLowerCase().replace(/[^a-z0-9!/ -]+/g, " ").replace(/\s+/g, " ").trim(); }
  function near(a, b) {   // at most one letter added, dropped or changed
    if (Math.abs(a.length - b.length) > 1) return false;
    var i = 0, j = 0, d = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++d > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return d + (a.length - i) + (b.length - j) <= 1;
  }
  function hit(w, ts, k) {
    if (k.indexOf(w) >= 0) return true;
    return w.length >= 4 && ts.some(function (t) { return t.length >= 4 && near(w, t); });
  }
  // title score: a typed word that is a whole word of the title counts 3 (a small word 1);
  // a longer word that starts a title word ("scan" in "scanning") counts 2. Small words never match a start.
  var titles = rows.map(function (li) { return norm(li.querySelector("b").textContent).split(" "); });
  function tscore(i, all) {
    return all.reduce(function (n, w) {
      var t = titles[i], small = SMALL.test(w);
      if (t.indexOf(w) >= 0) return n + (small ? 1 : 3);
      if (!small && w.length >= 3 && t.some(function (x) { return x.indexOf(w) === 0; })) return n + 2;
      return n;
    }, 0);
  }
  function words() {
    var all = norm(q.value).split(" ").filter(Boolean), big = all.filter(function (w) { return !SMALL.test(w); });
    return big.length ? big : all;
  }
  function run(push) {
    var ws = words(), all = norm(q.value).split(" ").filter(Boolean), shown = 0, score = [];
    rows.forEach(function (li, i) {
      var deep = li.hasAttribute("data-deep"), k = li.getAttribute("data-k");
      var ok = ws.length ? ws.every(function (w) { return hit(w, toks[i], k); }) : !deep;
      li.hidden = !ok; if (ok) shown++;
      li.classList.remove("enter");
      score[i] = ok && ws.length ? tscore(i, all) : -1;
    });
    // best row: highest title score, ties to the first in page order; its group moves to the top
    var bi = -1;
    rows.forEach(function (li, i) { if (!li.hidden && (bi < 0 || score[i] > score[bi])) bi = i; });
    BEST = ws.length && bi >= 0 ? rows[bi] : null;
    // reorder the page itself (not only its look), so Tab and screen readers meet rows in the order shown:
    // in each group, title matches first, best first; the best row's group goes to the top
    home.forEach(function (ul) {
      var mine = rows.map(function (li, i) { return i; }).filter(function (i) { return home[i] === ul; });
      mine.sort(function (a, b) { return (rows[b] === BEST) - (rows[a] === BEST) || Math.max(score[b], 0) - Math.max(score[a], 0) || a - b; });
      mine.forEach(function (i) { ul.appendChild(rows[i]); });
    });
    var gs = groups.slice().sort(function (a, b) { return (BEST && b.contains(BEST)) - (BEST && a.contains(BEST)) || groups.indexOf(a) - groups.indexOf(b); });
    gs.forEach(function (g) { box.appendChild(g); g.hidden = !g.querySelector("li:not([hidden])"); });
    var typed = q.value.trim();
    hpl.href = typed ? "/?q=" + encodeURIComponent(typed) : "/";
    hpl.textContent = typed ? "Search the site for “" + typed + "”" : "Search the site";
    count.textContent = ws.length ? (shown ? shown + (shown === 1 ? " answer" : " answers") + " found" + (BEST ? ". Enter opens " + BEST.querySelector("b").textContent : "") : "No help answer found. Enter searches items, quests, maps and monsters for " + typed) : "";
    if (BEST) BEST.classList.add("enter");
    none.hidden = !(ws.length && !shown); nq.textContent = q.value.trim();
    if (push) {
      var u = new URL(location.href);
      if (q.value.trim()) u.searchParams.set("q", q.value.trim()); else u.searchParams.delete("q");
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    }
  }
  var start = new URLSearchParams(location.search).get("q");
  if (start) q.value = start;
  q.addEventListener("input", function () { run(true); });
  q.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); if (!q.value.trim()) return; var a = BEST ? BEST.querySelector("a") : document.querySelector(".hg li:not([hidden]) a"); (a || hpl).click(); }
    if (e.key === "Escape" && q.value) { q.value = ""; run(true); }
  });
  // Back restores what was typed; the list must match it
  window.addEventListener("pageshow", function () { run(false); });
  run(false);
})();
