// Help search: filters the rows on this page as you type. No network call.
// ?q=word opens the page already searched, and the address follows the box without adding Back steps.
(function () {
  var q = document.getElementById("hq"), none = document.getElementById("none"), nq = document.getElementById("nq"), more = document.getElementById("more");
  var rows = [].slice.call(document.querySelectorAll(".hg li"));
  function norm(s) { return (s || "").toLowerCase().replace(/[^a-z0-9!/ ]+/g, " ").replace(/\s+/g, " ").trim(); }
  function run(push) {
    var words = norm(q.value).split(" ").filter(Boolean), shown = 0, deepShown = 0;
    rows.forEach(function (li) {
      var deep = li.hasAttribute("data-deep"), k = li.getAttribute("data-k");
      var ok = words.length ? words.every(function (w) { return k.indexOf(w) >= 0; }) : !deep;
      li.hidden = !ok; if (ok) { shown++; if (deep) deepShown++; }
    });
    [].forEach.call(document.querySelectorAll(".hg"), function (g) { g.hidden = !g.querySelector("li:not([hidden])"); });
    none.hidden = !(words.length && !shown); nq.textContent = q.value.trim();
    if (push) {
      var u = new URL(location.href);
      if (words.length) u.searchParams.set("q", q.value.trim()); else u.searchParams.delete("q");
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    }
  }
  var start = new URLSearchParams(location.search).get("q");
  if (start) q.value = start;
  q.addEventListener("input", function () { run(true); });
  q.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { var a = document.querySelector(".hg li:not([hidden]) a"); if (a) { e.preventDefault(); a.click(); } }
    if (e.key === "Escape" && q.value) { q.value = ""; run(true); }
  });
  // Back restores what was typed; the list must match it
  window.addEventListener("pageshow", function () { run(false); });
  run(false);
})();
