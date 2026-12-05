// the item card popup on every page (assets/quickcard.js): loaded once, by whichever of the site-wide scripts runs first
(function () { if (window.FM_QCL || /[?&]card=1(&|$)/.test(location.search)) return; window.FM_QCL = 1; var s = document.createElement("script"); s.src = "/assets/quickcard.js?v=2"; s.async = true; document.head.appendChild(s); })();
// Visit counter: the page, the site you came from and the partner tag. No cookies, no IP stored (see How it works).
(function () {
  // automated browsers (crawlers that run pages, test tools) say so in navigator.webdriver; pages nobody is looking at
  // (rendered in the background) wait until they're actually on screen, and only count after a second there
  // Google search loads its top results ahead of the click (prerendering): such a page is counted when the person
  // actually opens it. Chrome signals that with "prerenderingchange", not always "visibilitychange"; waiting on the
  // second alone dropped most Google visits from Nov 1.
  if (navigator.webdriver) return;
  // the partner tag is read now, as the page opens: the board tidies the address once an item's card is open, and the
  // visit is only counted a second later, so every link to an item (Discord posts, partner sites) lost its tag (Dec 5 2026)
  var TAG0 = (location.search.match(/[?&]ref=([\w-]{1,24})/) || [])[1] || window.FM_REF || "";
  if (/[?&]card=1(&|$)/.test(location.search)) return;   // an item card in the popup over another page: that page counted the visit
  var ready = function () { return document.visibilityState === "visible" && !document.prerendering; };
  var started = false, go = function () { if (started) return; started = true; setTimeout(send, 1000); };
  var on = function () { if (ready()) { document.removeEventListener("visibilitychange", on); document.removeEventListener("prerenderingchange", on); go(); } };
  if (ready()) go();
  else { document.addEventListener("visibilitychange", on); document.addEventListener("prerenderingchange", on); }
  // How long real visits wait (speed plan, Nov 28 2026): the page kind, phone or desktop, and four numbers in ms,
  // sent once when the visit ends. No page address, no search, nothing about the person.
  (function () {
    if (document.prerendering) return;
    var worst = 0, sentS = false;
    try { new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { if (e.interactionId && e.duration > worst) worst = e.duration; }); }).observe({ type: "event", durationThreshold: 40, buffered: true }); } catch (e) {}
    var lcp = 0; try { new PerformanceObserver(function (l) { var es = l.getEntries(); if (es.length) lcp = es[es.length - 1].startTime; }).observe({ type: "largest-contentful-paint", buffered: true }); } catch (e) {}
    function kind() { var p = location.pathname; return p === "/" || p === "/index.html" ? "board" : /^\/item\//.test(p) ? "item" : /^\/quest\//.test(p) ? "quest" : /^\/(map|maps)\//.test(p) || p === "/map.html" ? "map" : /^\/monster/.test(p) ? "monster" : /^\/market/.test(p) ? "market" : "other"; }
    function speed() {
      if (sentS) return; sentS = true;
      try {
        var n = performance.getEntriesByType("navigation")[0] || {}, f = performance.getEntriesByName("first-contentful-paint")[0];
        var t0 = window.FM_T0 || {}, dv = matchMedia("(pointer: coarse)").matches || innerWidth <= 700 ? "m" : "d";
        var d = JSON.stringify({ k: kind(), dv: dv, fcp: f ? Math.round(f.startTime) : null, lcp: lcp ? Math.round(lcp) : null, load: n.loadEventEnd ? Math.round(n.loadEventEnd) : null, inp: worst ? Math.round(worst) : 0, board: t0.live || null });
        if (navigator.sendBeacon) navigator.sendBeacon("https://api.maplefm.gg/speed", new Blob([d], { type: "text/plain" }));
      } catch (e) {}
    }
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") speed(); });
    addEventListener("pagehide", speed);
  })();
  function send() {
  if (!ready()) { started = false; on(); if (!started) { document.addEventListener("visibilitychange", on); document.addEventListener("prerenderingchange", on); } return; }
  try {
    var ref = "";
    try { ref = document.referrer ? new URL(document.referrer).hostname : ""; } catch (e) {}
    var t0 = TAG0 || window.FM_REF || "", m = t0 ? [0, t0] : location.search.match(/[?&]ref=([\w-]{1,24})/);
    // returning or new: the day this browser first opened the site stays in its own storage; only 0 or 1 is sent
    var ret = null, today = new Date().toISOString().slice(0, 10);
    // (a browser without the mark is new: the board itself saves fm- settings in its first second, so looking for
    // other fm- keys, as the first version did for visitors from before Oct 27, called every new board visitor returning)
    try { var f = localStorage.getItem("fm-first"); if (!f) { f = today; localStorage.setItem("fm-first", f); } ret = f < today ? 1 : 0; } catch (e) {}
    var d = JSON.stringify({ p: location.pathname.slice(0, 120), r: ref.slice(0, 80), q: m ? m[1] : "", ret: ret });
    var u = "https://api.maplefm.gg/hit";
    if (navigator.sendBeacon) navigator.sendBeacon(u, new Blob([d], { type: "text/plain" }));
    else fetch(u, { method: "POST", body: d, keepalive: true, mode: "no-cors" });
  } catch (e) {}
  }
})();
